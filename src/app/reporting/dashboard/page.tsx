'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { addDays, endOfMonth, endOfWeek, endOfYear, format, startOfMonth, startOfWeek, startOfYear, subMonths, subWeeks, subYears, addMonths, addWeeks, addYears } from 'date-fns'
import { ReportingNav } from '@/components/reporting/ReportingNav'
import { AdminSubpageHeader } from '@/components/layout/AdminSubpageHeader'
import { MissingTipDistributionNotice } from '@/components/reporting/MissingTipDistributionNotice'
import { useClockRecords, useEodReports, useEmployees, usePayrollRuns } from '@/components/reporting/useReportingData'
import { useAppSettings } from '@/components/useAppSettings'
import {
  historicalPayroll, historicalRevenue, monthlyTrendValues, nonOverlappingPayroll, nonOverlappingSales, periodRows,
  type HistoricalAdjustments,
} from '@/lib/historicalDashboardTotals'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { supabase } from '@/lib/supabase'
import { CashBalanceEntry, Employee, EodReport, PayrollRun, PayrollRunItem, TipDistribution } from '@/lib/types'
import { getPayrollPaymentBreakdown } from '@/lib/payroll'
import { getClockWorkDepartment, getEffectiveClockHours } from '@/lib/clockUtils'
import { summarizeLegacyPayroll, type LegacyPayrollDay } from '@/lib/legacyDashboardPayroll'
import { exportDashboardToPdf } from '@/lib/dashboardPdf'
import { ArrowDownRight, ArrowUpRight, Banknote, CalendarDays, CreditCard, DollarSign, Download, ReceiptText, Truck, Wallet } from 'lucide-react'

type DashboardHistoricalData = HistoricalAdjustments & { legacy_payroll?: LegacyPayrollDay[]; legacy_error?: string }

type DashboardPeriod = 'weekly' | 'monthly' | 'yearly' | 'custom'

type MetricKey =
  | 'net'
  | 'collectedTip'
  | 'tipOut'
  | 'payrollOut'
  | 'totalPayrollOut'
  | 'cashPayrollOut'
  | 'checkPayrollOut'
  | 'achPayrollOut'
  | 'unknownPayrollOut'
  | 'tax'
  | 'cashFlow'
  | 'cash'
  | 'card'
  | 'delivery'

type MetricTotals = Record<MetricKey, number>

type YearlyChartKey = MetricKey | 'gross' | 'houseTip' | 'kitchenPayroll'
  | 'serverPayroll' | 'managerPayroll' | 'commission' | 'payrollRatio' | 'totalPayrollRatio'

type SeriesPoint = {
  label: string
  date: string
  value: number
  closed?: boolean
}

const CLOSED_DAYS_STORAGE_KEY = 'foh-dashboard-reporting-closed-days'
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function formatCurrency(value: number) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value)
}

function formatPercent(value: number | null) {
  if (value === null) return 'No prior data'
  const prefix = value > 0 ? '+' : ''
  return `${prefix}${value.toFixed(1)}%`
}

function toDate(date: string) {
  return new Date(`${date}T12:00:00`)
}

function toDateKey(date: Date) {
  return format(date, 'yyyy-MM-dd')
}

function getDashboardRange(period: DashboardPeriod, refDate: Date, customStart: string, customEnd: string): [string, string] {
  if (period === 'custom' && customStart && customEnd) {
    return customStart <= customEnd ? [customStart, customEnd] : [customEnd, customStart]
  }

  if (period === 'weekly') {
    return [
      toDateKey(startOfWeek(refDate, { weekStartsOn: 1 })),
      toDateKey(endOfWeek(refDate, { weekStartsOn: 1 })),
    ]
  }

  if (period === 'yearly') {
    return [toDateKey(startOfYear(refDate)), toDateKey(endOfYear(refDate))]
  }

  return [toDateKey(startOfMonth(refDate)), toDateKey(endOfMonth(refDate))]
}

function getDashboardLabel(period: DashboardPeriod, refDate: Date, startDate: string, endDate: string) {
  if (period === 'custom') {
    return startDate === endDate
      ? format(toDate(startDate), 'MMM d, yyyy')
      : `${format(toDate(startDate), 'MMM d, yyyy')} - ${format(toDate(endDate), 'MMM d, yyyy')}`
  }
  if (period === 'weekly') return `Week of ${format(toDate(startDate), 'MMM d, yyyy')}`
  if (period === 'yearly') return format(refDate, 'yyyy')
  return format(refDate, 'MMMM yyyy')
}

function formatDepartmentKey(department: string) {
  return department
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, letter => letter.toUpperCase())
}

function shiftDashboardDate(period: DashboardPeriod, refDate: Date, direction: 'prev' | 'next') {
  if (period === 'custom') return refDate
  if (period === 'weekly') return direction === 'prev' ? subWeeks(refDate, 1) : addWeeks(refDate, 1)
  if (period === 'yearly') return direction === 'prev' ? subYears(refDate, 1) : addYears(refDate, 1)
  return direction === 'prev' ? subMonths(refDate, 1) : addMonths(refDate, 1)
}

function getDatesBetween(startDate: string, endDate: string) {
  const dates: string[] = []
  for (let cursor = toDate(startDate); toDateKey(cursor) <= endDate; cursor = addDays(cursor, 1)) {
    dates.push(toDateKey(cursor))
  }
  return dates
}

function getPreviousRange(startDate: string, endDate: string): [string, string] {
  const days = getDatesBetween(startDate, endDate).length
  const previousEnd = addDays(toDate(startDate), -1)
  const previousStart = addDays(previousEnd, -(days - 1))
  return [toDateKey(previousStart), toDateKey(previousEnd)]
}

function getNetRevenue(report: EodReport) {
  return Number(report.revenue_total ?? 0) - Number(report.sales_tax ?? 0) - Number(report.tip_total ?? 0)
}

function getCardRevenue(report: EodReport) {
  return Math.max(0, Number(report.batch_total ?? 0) - Number(report.delivery_order_amount ?? 0))
}

function sumTipDistributions(reports: Array<EodReport & { tip_distributions?: TipDistribution[] }>) {
  return reports.reduce((sum, report) => (
    sum + (report.tip_distributions ?? []).reduce((tipSum, distribution) => tipSum + Number(distribution.net_tip ?? 0), 0)
  ), 0)
}

function summarizePayrollRuns(runs: Array<PayrollRun & { payroll_run_items?: PayrollRunItem[] }>) {
  return runs.reduce(
    (summary, run) => {
      const items = run.payroll_run_items ?? []
      const runTipOut = items.reduce((sum, item) => sum + Number(item.tips ?? 0), 0)
      const runItemPayrollOut = items.reduce((sum, item) => sum + Number(item.payout_amount ?? 0), 0)
      const runTotalPayrollOut = runItemPayrollOut > 0 ? runItemPayrollOut : getPayrollRunTotal(run)
      const paymentBreakdowns = items.map(item => getPayrollPaymentBreakdown({
        payment_method: item.payment_method,
        commission_payment_method: item.commission_payment_method,
        commission: Number(item.commission ?? 0),
        net_pay: Number(item.net_pay ?? item.payout_amount ?? 0),
        payment_allocations: item.payment_allocations,
      }))
      const cashPayrollOut = items.length > 0
        ? paymentBreakdowns.reduce((sum, breakdown) => sum + breakdown.cash, 0)
        : Number(run.total_cash ?? 0)
      const checkPayrollOut = items.length > 0
        ? paymentBreakdowns.reduce((sum, breakdown) => sum + breakdown.check, 0)
        : Number(run.total_check ?? 0)
      const achPayrollOut = items.length > 0
        ? paymentBreakdowns.reduce((sum, breakdown) => sum + breakdown.ach, 0)
        : Number(run.total_ach ?? 0)
      const unknownPayrollOut = items.filter(item => !item.payment_method).reduce((sum, item) => sum + Number(item.payout_amount ?? 0), 0)

      return {
        tipOut: summary.tipOut + runTipOut,
        payrollOut: summary.payrollOut + Math.max(0, runTotalPayrollOut - runTipOut),
        totalPayrollOut: summary.totalPayrollOut + runTotalPayrollOut,
        cashPayrollOut: summary.cashPayrollOut + cashPayrollOut,
        checkPayrollOut: summary.checkPayrollOut + checkPayrollOut,
        achPayrollOut: summary.achPayrollOut + achPayrollOut,
        unknownPayrollOut: summary.unknownPayrollOut + unknownPayrollOut,
      }
    },
    {
      tipOut: 0,
      payrollOut: 0,
      totalPayrollOut: 0,
      cashPayrollOut: 0,
      checkPayrollOut: 0,
      achPayrollOut: 0,
      unknownPayrollOut: 0,
    }
  )
}

function sumReports(
  reports: Array<EodReport & { tip_distributions?: TipDistribution[] }>,
  cashEntries: CashBalanceEntry[],
  payrollSummary: ReturnType<typeof summarizePayrollRuns>,
  estimatedWageSpend: number,
  hasSavedPayroll: boolean
): MetricTotals {
  const actualTipOut = hasSavedPayroll ? payrollSummary.tipOut : sumTipDistributions(reports)
  const payrollOut = hasSavedPayroll ? payrollSummary.payrollOut : estimatedWageSpend
  const totalPayrollOut = hasSavedPayroll ? payrollSummary.totalPayrollOut : estimatedWageSpend + actualTipOut
  const base = reports.reduce<MetricTotals>((sum, report) => ({
    net: sum.net + getNetRevenue(report),
    collectedTip: sum.collectedTip + Number(report.tip_total ?? 0),
    tipOut: actualTipOut,
    payrollOut,
    totalPayrollOut,
    cashPayrollOut: payrollSummary.cashPayrollOut,
    checkPayrollOut: payrollSummary.checkPayrollOut,
    achPayrollOut: payrollSummary.achPayrollOut,
    unknownPayrollOut: payrollSummary.unknownPayrollOut,
    tax: sum.tax + Number(report.sales_tax ?? 0),
    cashFlow: sum.cashFlow,
    cash: sum.cash + Number(report.cash_total ?? 0),
    card: sum.card + getCardRevenue(report),
    delivery: sum.delivery + Number(report.delivery_order_amount ?? 0),
  }), {
    net: 0,
    collectedTip: 0,
    tipOut: actualTipOut,
    payrollOut,
    totalPayrollOut,
    cashPayrollOut: payrollSummary.cashPayrollOut,
    checkPayrollOut: payrollSummary.checkPayrollOut,
    achPayrollOut: payrollSummary.achPayrollOut,
    unknownPayrollOut: payrollSummary.unknownPayrollOut,
    tax: 0,
    cashFlow: 0,
    cash: 0,
    card: 0,
    delivery: 0,
  })

  const cashFlow = cashEntries.reduce((sum, entry) => (
    sum + (entry.entry_type === 'cash_in' ? Number(entry.amount ?? 0) : Number(entry.amount ?? 0) * -1)
  ), 0)

  return { ...base, cashFlow }
}

function getPayrollRunTotal(run: Pick<PayrollRun, 'total_cash' | 'total_check' | 'total_ach'>) {
  return Number(run.total_cash ?? 0) + Number(run.total_check ?? 0) + Number(run.total_ach ?? 0)
}

function isPaidPayrollRun(run: PayrollRun & { payroll_run_items?: PayrollRunItem[] }) {
  return getPayrollRunTotal(run) > 0 || (run.payroll_run_items ?? []).some(item => Number(item.payout_amount ?? 0) > 0)
}

function getPayrollDepartmentGroup(department: string | null | undefined) {
  const value = (department ?? '').toLowerCase()
  if (value.includes('kitchen') || value.includes('cook') || value.includes('boh')) return 'kitchen'
  if (value.includes('server') || value.includes('foh')) return 'server'
  if (value.includes('manager') || value.includes('owner')) return 'manager'
  return 'other'
}

function getMetricChange(current: number, previous: number) {
  if (previous === 0) return current === 0 ? 0 : null
  return ((current - previous) / Math.abs(previous)) * 100
}

function loadClosedDays() {
  if (typeof window === 'undefined') return [1]
  try {
    const stored = window.localStorage.getItem(CLOSED_DAYS_STORAGE_KEY)
    if (!stored) return [1]
    const parsed = JSON.parse(stored)
    return Array.isArray(parsed)
      ? parsed.filter((value): value is number => Number.isInteger(value) && value >= 0 && value <= 6)
      : [1]
  } catch {
    return [1]
  }
}

function getBucketKey(date: string, period: DashboardPeriod, rangeLength: number) {
  if (period === 'yearly' || rangeLength > 90) return format(toDate(date), 'yyyy-MM')
  return date
}

function getBucketLabel(bucketKey: string, period: DashboardPeriod, rangeLength: number) {
  if (period === 'yearly' || rangeLength > 90) return format(toDate(`${bucketKey}-01`), 'MMM')
  if (rangeLength > 14) return format(toDate(bucketKey), 'MMM d')
  return format(toDate(bucketKey), 'EEE d')
}

function buildSeries(
  dates: string[],
  reportsByDate: Map<string, EodReport & { tip_distributions?: TipDistribution[] }>,
  closedDays: number[],
  period: DashboardPeriod,
  valueGetter: (report: EodReport & { tip_distributions?: TipDistribution[] }) => number
) {
  const rangeLength = dates.length
  const bucketMap = new Map<string, SeriesPoint>()

  for (const date of dates) {
    const bucketKey = getBucketKey(date, period, rangeLength)
    const current = bucketMap.get(bucketKey) ?? {
      label: getBucketLabel(bucketKey, period, rangeLength),
      date: bucketKey,
      value: 0,
      closed: true,
    }
    const report = reportsByDate.get(date)
    current.value += report ? valueGetter(report) : 0
    current.closed = current.closed && closedDays.includes(toDate(date).getDay())
    bucketMap.set(bucketKey, current)
  }

  return [...bucketMap.values()]
}

function buildPayrollRunSeries(
  runs: Array<PayrollRun & { payroll_run_items?: PayrollRunItem[] }>,
  valueGetter: (summary: ReturnType<typeof summarizePayrollRuns>) => number
) {
  return runs.map(run => ({
    label: run.pay_date,
    date: run.pay_date,
    value: valueGetter(summarizePayrollRuns([run])),
    closed: false,
  }))
}

function mergeLegacyPayrollSeries(points: SeriesPoint[], days: LegacyPayrollDay[], key: 'tipOut' | 'payrollOut' | 'totalPayrollOut'): SeriesPoint[] {
  const byDate = new Map<string, SeriesPoint>()
  for (const point of [...points, ...days.map(day => ({ date: day.date, label: day.date, value: day[key], closed: false }))]) {
    byDate.set(point.date, { ...point, value: (byDate.get(point.date)?.value ?? 0) + point.value })
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
}

function toMonthlySeries(points: Array<{ date: string; value: number }>): SeriesPoint[] {
  return points.map(point => ({
    ...point,
    label: format(toDate(`${point.date}-01`), 'MMM'),
    closed: false,
  }))
}

function monthlyRatioSeries(numerator: SeriesPoint[], denominator: SeriesPoint[]): SeriesPoint[] {
  const amounts = new Map(numerator.map(point => [point.date, point.value]))
  return denominator.filter(point => point.value > 0).map(point => ({
    ...point,
    value: ((amounts.get(point.date) ?? 0) / point.value) * 100,
  }))
}

function Sparkline({ points, color = '#2563eb' }: { points: SeriesPoint[]; color?: string }) {
  const visible = points.filter(p => !(p.closed && p.value === 0))
  const values = visible.map(p => p.value)
  const max = Math.max(...values, 1)
  const min = Math.min(...values, 0)
  const range = max - min || 1
  const svgWidth = 220
  const svgHeight = 76
  const padLeft = 36
  const padRight = 4
  const padTop = 4
  const padBottom = 14
  const innerWidth = svgWidth - padLeft - padRight
  const innerHeight = svgHeight - padTop - padBottom

  const toX = (index: number) => padLeft + (values.length <= 1 ? innerWidth / 2 : (index / (values.length - 1)) * innerWidth)
  const toY = (value: number) => padTop + innerHeight - ((value - min) / range) * innerHeight
  const coords = values.map((value, index) => `${toX(index).toFixed(1)},${toY(value).toFixed(1)}`)
  const fmtY = (v: number) => {
    if (Math.abs(v) >= 1000) return `${v < 0 ? '-' : ''}$${(Math.abs(v) / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1)}k`
    return `${v < 0 ? '-' : ''}$${Math.abs(Math.round(v))}`
  }

  return (
    <svg viewBox={`0 0 ${svgWidth} ${svgHeight}`} className="h-20 w-full overflow-visible" aria-hidden="true">
      {[max, (max + min) / 2, min].map((gv, i) => {
        const y = toY(gv)
        return (
          <g key={i}>
            <line x1={padLeft} x2={svgWidth - padRight} y1={y} y2={y} stroke="#f1f5f9" strokeWidth="1" />
            <text x={padLeft - 3} y={y + 3.5} textAnchor="end" fontSize="9" fill="#94a3b8">{fmtY(gv)}</text>
          </g>
        )
      })}
      {values.length > 1 && (
        <polyline points={coords.join(' ')} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      )}
      {visible.length > 0 && (
        <>
          <text x={toX(0)} y={svgHeight} textAnchor="start" fontSize="9" fill="#94a3b8">{visible[0].label}</text>
          {visible.length > 1 && (
            <text x={toX(visible.length - 1)} y={svgHeight} textAnchor="end" fontSize="9" fill="#94a3b8">{visible[visible.length - 1].label}</text>
          )}
        </>
      )}
    </svg>
  )
}

function MainTrendChart({ points, average, monthly, label, color, formatValue = 'currency' }: {
  points: SeriesPoint[]
  average: number
  monthly: boolean
  label: string
  color: string
  formatValue?: 'currency' | 'percent'
}) {
  const visible = points.filter(p => !(p.closed && p.value === 0))
  const values = visible.map(point => point.value)
  const max = Math.max(...values, average, 1)
  const min = Math.min(0, ...values, average)
  const range = max - min || 1
  const width = 720
  const height = 260
  const padLeft = 54
  const padRight = 12
  const padY = 24
  const innerWidth = width - padLeft - padRight
  const innerHeight = height - padY * 2
  const coords = values.map((value, index) => {
    const x = padLeft + (values.length <= 1 ? 0 : (index / (values.length - 1)) * innerWidth)
    const y = padY + innerHeight - ((value - min) / range) * innerHeight
    return { x, y }
  })
  const path = coords.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ')
  const zeroY = padY + innerHeight - ((0 - min) / range) * innerHeight
  const areaPath = coords.length > 0
    ? `${path} L ${coords[coords.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} L ${coords[0].x.toFixed(1)} ${zeroY.toFixed(1)} Z`
    : ''
  const avgY = padY + innerHeight - ((average - min) / range) * innerHeight
  const fmtK = (v: number) => formatValue === 'percent'
    ? `${v.toFixed(0)}%`
    : Math.abs(v) >= 1000 ? `${v < 0 ? '-' : ''}$${(Math.abs(v) / 1000).toFixed(1)}k` : `${v < 0 ? '-' : ''}$${Math.round(Math.abs(v))}`

  return (
    <div className="rounded-xl border bg-white p-4" data-pdf-section="trend">
      {monthly && <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-slate-900">{label} by month</p>
        <p className="text-xs text-muted-foreground" data-pdf-exclude>Select a data card to change this chart</p>
      </div>}
      <svg viewBox={`0 0 ${width} ${height}`} className="h-72 w-full" role="img" aria-label={`${monthly ? 'Monthly' : 'Daily'} ${label} chart`}>
        <defs>
          <linearGradient id="netTrendFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={color} stopOpacity="0.03" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map(tick => {
          const y = padY + innerHeight * tick
          return (
            <g key={tick}>
              <line x1={padLeft} x2={width - padRight} y1={y} y2={y} stroke="#e5e7eb" strokeWidth="1" />
              <text x={padLeft - 6} y={y + 4} textAnchor="end" fontSize="11" fill="#94a3b8">{fmtK(max - range * tick)}</text>
            </g>
          )
        })}
        {areaPath && <path d={areaPath} fill="url(#netTrendFill)" />}
        {path && <path d={path} fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />}
        <line x1={padLeft} x2={width - padRight} y1={avgY} y2={avgY} stroke="#f59e0b" strokeDasharray="8 8" strokeWidth="3" />
        {coords.map((point, index) => (
          <circle key={`${visible[index]?.date}-${index}`} cx={point.x} cy={point.y} r="4" fill={color} />
        ))}
        {visible.map((point, index) => {
          if (visible.length > 18 && index % Math.ceil(visible.length / 18) !== 0) return null
          const x = padLeft + (visible.length <= 1 ? 0 : (index / (visible.length - 1)) * innerWidth)
          const label = point.date.length === 10 && visible.length > 14
            ? format(toDate(point.date), 'd')
            : point.label
          return (
            <text key={point.date} x={x} y={height - 4} textAnchor="middle" fontSize="11" fill="#64748b">
              {label}
            </text>
          )
        })}
      </svg>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-2"><span className="h-2 w-8 rounded-full" style={{ backgroundColor: color }} />{monthly ? 'Monthly' : 'Daily'} {label}</span>
        <span className="inline-flex items-center gap-2"><span className="h-0.5 w-8 border-t-2 border-dashed border-amber-500" />{monthly ? 'Monthly' : 'Daily'} average</span>
      </div>
    </div>
  )
}

function MetricCard({
  label,
  value,
  change,
  points,
  color,
  icon: Icon,
  onSelect,
  selected = false,
}: {
  label: string
  value: number
  change: number | null
  points: SeriesPoint[]
  color: string
  icon: React.ComponentType<{ className?: string }>
  onSelect?: () => void
  selected?: boolean
}) {
  const isPositive = change !== null && change > 0
  const isNegative = change !== null && change < 0
  const content = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase text-muted-foreground">{label}</p>
          <p className="mt-1 text-2xl font-semibold text-slate-950">{formatCurrency(value)}</p>
        </div>
        <div className="rounded-lg bg-slate-100 p-2">
          <Icon className="h-4 w-4 text-slate-700" />
        </div>
      </div>
      <div className="mt-3">
        <Sparkline points={points} color={color} />
      </div>
      <div className="mt-2 flex items-center justify-between text-xs">
        <span className="text-muted-foreground">vs previous range</span>
        <span className={`inline-flex items-center gap-1 font-medium ${isPositive ? 'text-emerald-700' : isNegative ? 'text-red-700' : 'text-muted-foreground'}`}>
          {isPositive && <ArrowUpRight className="h-3.5 w-3.5" />}
          {isNegative && <ArrowDownRight className="h-3.5 w-3.5" />}
          {formatPercent(change)}
        </span>
      </div>
    </>
  )
  const className = `w-full rounded-xl border bg-white p-4 text-left ${onSelect
    ? `cursor-pointer transition-colors hover:border-blue-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${selected ? 'border-blue-500 ring-2 ring-blue-200' : ''}`
    : ''}`
  return onSelect
    ? <button type="button" onClick={onSelect} aria-pressed={selected} className={className}>{content}</button>
    : <div className={className}>{content}</div>
}

function MixBar({ label, value, total, color, onSelect, selected = false }: {
  label: string; value: number; total: number; color: string; onSelect?: () => void; selected?: boolean
}) {
  const percent = total > 0 ? Math.max(3, (value / total) * 100) : 0
  const content = (
    <>
      <div className="mb-1 flex items-center justify-between text-sm">
        <span className="font-medium text-slate-800">{label}</span>
        <span className="text-muted-foreground">{formatCurrency(value)}</span>
      </div>
      <div className="h-3 overflow-hidden rounded-full bg-slate-100">
        <div className="h-full rounded-full" style={{ width: `${percent}%`, backgroundColor: color }} />
      </div>
    </>
  )
  return onSelect
    ? <button type="button" onClick={onSelect} aria-pressed={selected} className={`w-full rounded-md p-1 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${selected ? 'bg-blue-50 ring-1 ring-blue-300' : ''}`}>{content}</button>
    : <div>{content}</div>
}

export default function ReportingDashboardPage() {
  const dashboardRef = useRef<HTMLDivElement>(null)
  const { eodReports, loading: eodLoading, error: eodError } = useEodReports()
  const { clockRecords } = useClockRecords()
  const employees = useEmployees()
  const { departmentDefinitions } = useAppSettings()
  const [period, setPeriod] = useState<DashboardPeriod>('monthly')
  const [refDate, setRefDate] = useState(new Date())
  const [selectedYearlyChart, setSelectedYearlyChart] = useState<YearlyChartKey>('net')
  const yearlyChartRef = useRef<HTMLDivElement>(null)
  const selectYearlyChart = (key: YearlyChartKey) => {
    setSelectedYearlyChart(key)
    window.requestAnimationFrame(() => yearlyChartRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
  }
  const [customStart, setCustomStart] = useState('')
  const [customEnd, setCustomEnd] = useState('')
  const [closedDays, setClosedDays] = useState<number[]>(loadClosedDays)
  const [cashEntries, setCashEntries] = useState<CashBalanceEntry[]>([])
  const [historical, setHistorical] = useState<DashboardHistoricalData | null>(null)
  const [historicalError, setHistoricalError] = useState<string | null>(null)
  const [cashLoading, setCashLoading] = useState(true)
  const [cashError, setCashError] = useState<string | null>(null)

  useEffect(() => {
    let mounted = true
    void fetch('/api/historical-adjustments', { cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error(response.status === 401
          ? 'Sign in with a manager email account to include the imported 2026 totals.'
          : 'Imported 2026 totals could not be loaded.')
        return response.json() as Promise<{ data: DashboardHistoricalData | null }>
      })
      .then(result => {
        if (!result.data) throw new Error('Imported 2026 totals are missing.')
        if (mounted) setHistorical(result.data)
      })
      .catch((error: unknown) => { if (mounted) setHistoricalError(error instanceof Error ? error.message : 'Imported totals could not be loaded.') })
    return () => { mounted = false }
  }, [])

  const [startDate, endDate] = useMemo(
    () => getDashboardRange(period, refDate, customStart, customEnd),
    [customEnd, customStart, period, refDate]
  )
  const [previousStartDate, previousEndDate] = useMemo(
    () => getPreviousRange(startDate, endDate),
    [endDate, startDate]
  )
  const dateLabel = useMemo(
    () => getDashboardLabel(period, refDate, startDate, endDate),
    [endDate, period, refDate, startDate]
  )
  const todayKey = toDateKey(new Date())
  const currentYearStart = toDateKey(startOfYear(new Date()))
  const currentYearEnd = toDateKey(endOfYear(new Date()))
  const payrollFetchStart = previousStartDate < currentYearStart ? previousStartDate : currentYearStart
  const payrollFetchEnd = endDate > currentYearEnd ? endDate : currentYearEnd
  const { payrollRuns, loading: payrollLoading, error: payrollError } = usePayrollRuns({ startDate: payrollFetchStart, endDate: payrollFetchEnd })

  const importedSales = useMemo(() => nonOverlappingSales(historical?.sales ?? [], eodReports), [eodReports, historical])
  const importedPayroll = useMemo(() => nonOverlappingPayroll(
    historical?.payroll ?? [], payrollRuns.filter(isPaidPayrollRun),
  ), [historical, payrollRuns])
  const importedPayrollConflicts = (historical?.payroll.length ?? 0) - importedPayroll.length

  useEffect(() => {
    window.localStorage.setItem(CLOSED_DAYS_STORAGE_KEY, JSON.stringify(closedDays))
  }, [closedDays])

  useEffect(() => {
    let mounted = true
    setCashLoading(true)
    void (async () => {
      try {
        const res = await supabase
          .from('cash_balance_entries')
          .select('*')
          .gte('entry_date', previousStartDate)
          .lte('entry_date', endDate)
          .order('entry_date', { ascending: true })
        if (res.error) throw new Error('Cash entries could not be loaded. Cash In / Out totals are incomplete.')
        if (!mounted) return
        setCashEntries((res.data ?? []) as CashBalanceEntry[])
        setCashError(null)
      } catch (error) {
        if (mounted) setCashError(error instanceof Error ? error.message : 'Cash entries could not be loaded.')
      } finally {
        if (mounted) setCashLoading(false)
      }
    })()
    return () => {
      mounted = false
    }
  }, [endDate, previousStartDate])

  const currentReports = useMemo(
    () => eodReports.filter(report => report.session_date >= startDate && report.session_date <= endDate),
    [eodReports, endDate, startDate]
  )
  const dailyDepartmentColumns = useMemo(() => {
    const employeesById = new Map(employees.map(employee => [employee.id, employee]))
    const labels = new Map(departmentDefinitions.map(definition => [definition.key.toLowerCase(), definition.label]))
    const keys = new Set(departmentDefinitions.map(definition => definition.key.toLowerCase()))

    for (const record of clockRecords) {
      if (record.session_date < startDate || record.session_date > endDate) continue
      const employee = employeesById.get(record.employee_id) ?? ((Array.isArray(record.employee) ? record.employee[0] : record.employee) as Employee | undefined)
      const department = getClockWorkDepartment(record, employee).trim().toLowerCase()
      if (department) keys.add(department)
    }

    return [...keys].map(key => ({ key, label: labels.get(key) ?? formatDepartmentKey(key) }))
  }, [clockRecords, departmentDefinitions, employees, endDate, startDate])

  const dailyOperationsRows = useMemo(() => {
    const employeesById = new Map(employees.map(employee => [employee.id, employee]))
    const reportsByDate = new Map(currentReports.map(report => [report.session_date, report]))
    const clocksByDate = new Map<string, typeof clockRecords>()

    for (const record of clockRecords) {
      if (record.session_date < startDate || record.session_date > endDate) continue
      const records = clocksByDate.get(record.session_date) ?? []
      records.push(record)
      clocksByDate.set(record.session_date, records)
    }

    const dates = Array.from(new Set([...reportsByDate.keys(), ...clocksByDate.keys()])).sort((left, right) => right.localeCompare(left))
    return dates.map(date => {
      const report = reportsByDate.get(date)
      const records = clocksByDate.get(date) ?? []
      const staffing = new Map(dailyDepartmentColumns.map(column => [column.key, { employees: new Set<string>(), hours: 0 }]))
      let estimatedPayroll = 0

      for (const record of records) {
        const employee = employeesById.get(record.employee_id) ?? ((Array.isArray(record.employee) ? record.employee[0] : record.employee) as Employee | undefined)
        const hours = getEffectiveClockHours(record)
        if (hours <= 0) continue
        const department = getClockWorkDepartment(record, employee).trim().toLowerCase() || 'unassigned'
        const departmentStaffing = staffing.get(department) ?? { employees: new Set<string>(), hours: 0 }
        departmentStaffing.employees.add(record.employee_id)
        departmentStaffing.hours += hours
        staffing.set(department, departmentStaffing)
        estimatedPayroll += hours * Number(employee?.hourly_wage ?? 0)
      }

      const tipsPaid = (report?.tip_distributions ?? []).reduce((sum, distribution) => sum + Number(distribution.net_tip ?? 0), 0)
      const netSales = report ? getNetRevenue(report) : 0
      return {
        date,
        gross: Number(report?.revenue_total ?? 0),
        tax: Number(report?.sales_tax ?? 0),
        netSales,
        collectedTips: Number(report?.tip_total ?? 0),
        tipsPaid,
        departmentStaffing: dailyDepartmentColumns.map(column => {
          const value = staffing.get(column.key)
          return { key: column.key, staffCount: value?.employees.size ?? 0, hours: value?.hours ?? 0 }
        }),
        estimatedPayroll,
        laborRate: netSales > 0 ? estimatedPayroll / netSales : null,
        afterLabor: netSales - estimatedPayroll,
      }
    })
  }, [clockRecords, currentReports, dailyDepartmentColumns, employees, endDate, startDate])
  const previousReports = useMemo(
    () => eodReports.filter(report => report.session_date >= previousStartDate && report.session_date <= previousEndDate),
    [eodReports, previousEndDate, previousStartDate]
  )
  const currentCashEntries = useMemo(
    () => cashEntries.filter(entry => entry.entry_date >= startDate && entry.entry_date <= endDate),
    [cashEntries, endDate, startDate]
  )
  const previousCashEntries = useMemo(
    () => cashEntries.filter(entry => entry.entry_date >= previousStartDate && entry.entry_date <= previousEndDate),
    [cashEntries, previousEndDate, previousStartDate]
  )
  // Payout Summary is the source of truth. Include every saved paid payout in the
  // selected pay-date range, including a paid run whose pay date is still upcoming.
  const currentPayrollRuns = useMemo(
    () => payrollRuns.filter(run => run.pay_date >= startDate && run.pay_date <= endDate && isPaidPayrollRun(run)),
    [endDate, payrollRuns, startDate]
  )
  const previousPayrollRuns = useMemo(
    () => payrollRuns.filter(run => run.pay_date >= previousStartDate && run.pay_date <= previousEndDate && isPaidPayrollRun(run)),
    [payrollRuns, previousEndDate, previousStartDate]
  )
  const currentImportedSales = useMemo(() => periodRows(importedSales, startDate, endDate), [endDate, importedSales, startDate])
  const previousImportedSales = useMemo(() => periodRows(importedSales, previousStartDate, previousEndDate), [importedSales, previousEndDate, previousStartDate])
  const currentImportedPayroll = useMemo(() => periodRows(importedPayroll, startDate, endDate), [endDate, importedPayroll, startDate])
  const previousImportedPayroll = useMemo(() => periodRows(importedPayroll, previousStartDate, previousEndDate), [importedPayroll, previousEndDate, previousStartDate])
  const legacyPayroll = useMemo(() => historical?.legacy_payroll ?? [], [historical])
  const currentLegacyPayroll = useMemo(() => legacyPayroll.filter(day => day.date >= startDate && day.date <= endDate), [legacyPayroll, startDate, endDate])
  const previousLegacyPayroll = useMemo(() => legacyPayroll.filter(day => day.date >= previousStartDate && day.date <= previousEndDate), [legacyPayroll, previousStartDate, previousEndDate])
  const currentLegacyTotals = useMemo(() => summarizeLegacyPayroll(currentLegacyPayroll), [currentLegacyPayroll])
  const previousLegacyTotals = useMemo(() => summarizeLegacyPayroll(previousLegacyPayroll), [previousLegacyPayroll])
  const hasCurrentSavedPayroll = currentPayrollRuns.length > 0 || currentImportedPayroll.length > 0 || currentLegacyPayroll.length > 0
  const currentImportedRevenueTotals = useMemo(() => historicalRevenue(currentImportedSales), [currentImportedSales])
  const previousImportedRevenueTotals = useMemo(() => historicalRevenue(previousImportedSales), [previousImportedSales])
  const currentImportedPayrollTotals = useMemo(() => historicalPayroll(currentImportedPayroll), [currentImportedPayroll])
  const previousImportedPayrollTotals = useMemo(() => historicalPayroll(previousImportedPayroll), [previousImportedPayroll])

  const currentPayrollSummary = useMemo(() => {
    const saved = summarizePayrollRuns(currentPayrollRuns)
    return {
      ...saved,
      tipOut: saved.tipOut + currentImportedPayrollTotals.tipOut + currentLegacyTotals.tipOut,
      payrollOut: saved.payrollOut + currentImportedPayrollTotals.payrollOut + currentLegacyTotals.payrollOut,
      totalPayrollOut: saved.totalPayrollOut + currentImportedPayrollTotals.totalPayrollOut + currentLegacyTotals.totalPayrollOut,
      cashPayrollOut: saved.cashPayrollOut + currentImportedPayrollTotals.cashPayrollOut,
      checkPayrollOut: saved.checkPayrollOut + currentImportedPayrollTotals.checkPayrollOut,
    }
  }, [currentImportedPayrollTotals, currentPayrollRuns, currentLegacyTotals])
  const previousPayrollSummary = useMemo(() => {
    const saved = summarizePayrollRuns(previousPayrollRuns)
    return {
      ...saved,
      tipOut: saved.tipOut + previousImportedPayrollTotals.tipOut + previousLegacyTotals.tipOut,
      payrollOut: saved.payrollOut + previousImportedPayrollTotals.payrollOut + previousLegacyTotals.payrollOut,
      totalPayrollOut: saved.totalPayrollOut + previousImportedPayrollTotals.totalPayrollOut + previousLegacyTotals.totalPayrollOut,
      cashPayrollOut: saved.cashPayrollOut + previousImportedPayrollTotals.cashPayrollOut,
      checkPayrollOut: saved.checkPayrollOut + previousImportedPayrollTotals.checkPayrollOut,
    }
  }, [previousImportedPayrollTotals, previousPayrollRuns, previousLegacyTotals])
  const overviewYearDate = useMemo(
    () => period === 'custom' && customStart ? toDate(customStart) : refDate,
    [customStart, period, refDate],
  )
  const yearlyMonthlyOverview = useMemo(() => {
    const yearStart = startOfYear(overviewYearDate)

    return Array.from({ length: 12 }, (_, index) => {
      const monthDate = addMonths(yearStart, index)
      const monthStart = toDateKey(startOfMonth(monthDate))
      const monthEnd = toDateKey(endOfMonth(monthDate))
      const monthReports = eodReports.filter(report => report.session_date >= monthStart && report.session_date <= monthEnd)
      const monthPayrollRuns = payrollRuns.filter(run => run.pay_date >= monthStart && run.pay_date <= monthEnd && isPaidPayrollRun(run))
      const monthClockRecords = clockRecords.filter(record => record.session_date >= monthStart && record.session_date <= monthEnd)
      const monthPayrollSummary = summarizePayrollRuns(monthPayrollRuns)
      const monthImportedSales = periodRows(importedSales, monthStart, monthEnd)
      const monthImportedPayroll = periodRows(importedPayroll, monthStart, monthEnd)
      const importedRevenue = historicalRevenue(monthImportedSales)
      const importedPay = historicalPayroll(monthImportedPayroll)
      const legacyPay = summarizeLegacyPayroll(legacyPayroll.filter(day => day.date >= monthStart && day.date <= monthEnd))
      const revenue = monthReports.reduce((sum, report) => sum + getNetRevenue(report), 0) + importedRevenue.net

      return {
        key: format(monthDate, 'yyyy-MM'),
        label: format(monthDate, 'MMM'),
        hasData: monthReports.length > 0 || monthPayrollRuns.length > 0 || monthClockRecords.length > 0
          || monthImportedSales.length > 0 || monthImportedPayroll.length > 0,
        revenue,
        payroll: monthPayrollSummary.totalPayrollOut + importedPay.totalPayrollOut + legacyPay.totalPayrollOut,
        source: legacyPay.totalPayrollOut > 0 ? 'Incl. legacy' : monthImportedSales.length + monthImportedPayroll.length > 0
          ? monthReports.length + monthPayrollRuns.length > 0 ? 'Saved + import' : 'Imported'
          : 'Paid out',
      }
    }).filter(month => month.hasData)
  }, [clockRecords, eodReports, importedPayroll, importedSales, overviewYearDate, payrollRuns, legacyPayroll])
  const payrollByDepartment = useMemo(() => {
    const map = new Map<string, number>()
    for (const run of currentPayrollRuns) {
      for (const item of run.payroll_run_items ?? []) {
        const department = getPayrollDepartmentGroup(item.department)
        map.set(department, (map.get(department) ?? 0) + Number(item.payout_amount ?? 0))
      }
    }
    for (const [department, amount] of Object.entries({
      server: currentImportedPayrollTotals.server,
      kitchen: currentImportedPayrollTotals.kitchen,
      manager: currentImportedPayrollTotals.manager,
    })) {
      if (amount > 0) map.set(department, (map.get(department) ?? 0) + amount)
    }
    for (const day of currentLegacyPayroll) {
      const department = day.department ?? 'server'
      map.set(department, (map.get(department) ?? 0) + day.totalPayrollOut)
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1])
  }, [currentImportedPayrollTotals, currentPayrollRuns, currentLegacyPayroll])
  const payrollHoursByDepartment = useMemo(() => {
    const employeesById = new Map(employees.map(employee => [employee.id, employee]))
    const hours = new Map<string, number>()

    for (const record of clockRecords) {
      if (record.session_date < startDate || record.session_date > endDate) continue
      const employee = employeesById.get(record.employee_id) ?? ((Array.isArray(record.employee) ? record.employee[0] : record.employee) as Employee | undefined)
      const department = getPayrollDepartmentGroup(getClockWorkDepartment(record, employee))
      hours.set(department, (hours.get(department) ?? 0) + getEffectiveClockHours(record))
    }

    return hours
  }, [clockRecords, employees, endDate, startDate])
  const payrollPanel = useMemo(() => {
    const totals = {
      kitchen: 0,
      server: 0,
      manager: 0,
      other: 0,
      tipOut: 0,
      commission: 0,
      payroll: 0,
      payrollWithTip: 0,
    }

    for (const run of currentPayrollRuns) {
      for (const item of run.payroll_run_items ?? []) {
        const payout = Number(item.payout_amount ?? 0)
        const tips = Number(item.tips ?? 0)
        const commission = Number(item.commission ?? 0)
        const wageOnly = Math.max(0, payout - tips)
        const departmentWages = Math.max(0, wageOnly - commission)
        totals.commission += commission
        totals[getPayrollDepartmentGroup(item.department)] += departmentWages
        totals.tipOut += tips
        totals.payroll += departmentWages + commission
        totals.payrollWithTip += departmentWages + commission + tips
      }
    }

    for (const day of currentLegacyPayroll) totals[day.department ?? 'server'] += day.payrollOut
    totals.server += currentImportedPayrollTotals.serverWages
    totals.kitchen += currentImportedPayrollTotals.kitchen
    totals.manager += currentImportedPayrollTotals.manager
    totals.tipOut += currentImportedPayrollTotals.tipOut + currentLegacyTotals.tipOut
    totals.payroll += currentImportedPayrollTotals.payrollOut + currentLegacyTotals.payrollOut
    totals.payrollWithTip += currentImportedPayrollTotals.totalPayrollOut + currentLegacyTotals.totalPayrollOut

    return totals
  }, [currentImportedPayrollTotals, currentPayrollRuns, currentLegacyTotals, currentLegacyPayroll])

  const currentTotals = useMemo(() => {
    const saved = sumReports(currentReports, currentCashEntries, currentPayrollSummary, 0, true)
    return {
      ...saved,
      net: saved.net + currentImportedRevenueTotals.net,
      collectedTip: saved.collectedTip + currentImportedRevenueTotals.collectedTip,
      tax: saved.tax + currentImportedRevenueTotals.tax,
      cash: saved.cash + currentImportedRevenueTotals.cash,
      card: saved.card + currentImportedRevenueTotals.card,
      delivery: saved.delivery + currentImportedRevenueTotals.delivery,
    }
  }, [currentCashEntries, currentImportedRevenueTotals, currentPayrollSummary, currentReports])
  const currentGrossRevenue = useMemo(
    () => currentReports.reduce((sum, report) => sum + Number(report.revenue_total ?? 0), 0) + currentImportedRevenueTotals.gross,
    [currentImportedRevenueTotals, currentReports]
  )
  const previousTotals = useMemo(() => {
    const saved = sumReports(previousReports, previousCashEntries, previousPayrollSummary, 0, true)
    return {
      ...saved,
      net: saved.net + previousImportedRevenueTotals.net,
      collectedTip: saved.collectedTip + previousImportedRevenueTotals.collectedTip,
      tax: saved.tax + previousImportedRevenueTotals.tax,
      cash: saved.cash + previousImportedRevenueTotals.cash,
      card: saved.card + previousImportedRevenueTotals.card,
      delivery: saved.delivery + previousImportedRevenueTotals.delivery,
    }
  }, [previousCashEntries, previousImportedRevenueTotals, previousPayrollSummary, previousReports])
  const reportsByDate = useMemo(
    () => new Map(currentReports.map(report => [report.session_date, report])),
    [currentReports]
  )
  const currentDates = useMemo(() => getDatesBetween(startDate, endDate), [endDate, startDate])
  const openDates = useMemo(
    () => currentDates.filter(date => !closedDays.includes(toDate(date).getDay())),
    [closedDays, currentDates]
  )
  const reportedOpenDates = useMemo(
    () => openDates.filter(date => reportsByDate.has(date) && date <= todayKey),
    [openDates, reportsByDate, todayKey]
  )
  const shouldProject = startDate <= todayKey && todayKey <= endDate && reportedOpenDates.length > 0
  const reportedNetRevenue = reportedOpenDates.reduce((sum, date) => sum + getNetRevenue(reportsByDate.get(date)!), 0)
  const dailyAverage = reportedOpenDates.length > 0 ? reportedNetRevenue / reportedOpenDates.length : 0
  const projectedNetRevenue = shouldProject ? dailyAverage * openDates.length : currentTotals.net
  const projectionLift = projectedNetRevenue - currentTotals.net

  const yearlySalesSeries = useMemo(() => {
    if (period !== 'yearly') return null
    const saved = currentReports.map(report => ({
      date: report.session_date,
      net: getNetRevenue(report),
      gross: Number(report.revenue_total ?? 0),
      collectedTip: Number(report.tip_total ?? 0),
      tax: Number(report.sales_tax ?? 0),
      cash: Number(report.cash_total ?? 0),
      card: getCardRevenue(report),
      delivery: Number(report.delivery_order_amount ?? 0),
    }))
    const imported = currentImportedSales.map(row => ({ ...row, totals: historicalRevenue([row]) }))
    type SaleMetric = 'net' | 'gross' | 'collectedTip' | 'tax' | 'cash' | 'card' | 'delivery'
    const seriesFor = (key: SaleMetric) => toMonthlySeries(monthlyTrendValues(
      saved.map(point => ({ date: point.date, value: point[key] })),
      imported.map(row => ({ start_date: row.start_date, end_date: row.end_date, value: row.totals[key] })),
    ))
    return {
      net: seriesFor('net'), gross: seriesFor('gross'), collectedTip: seriesFor('collectedTip'), tax: seriesFor('tax'),
      cash: seriesFor('cash'), card: seriesFor('card'), delivery: seriesFor('delivery'),
    }
  }, [currentImportedSales, currentReports, period])

  const yearlyPayrollSeries = useMemo(() => {
    if (period !== 'yearly') return null
    const saved = currentPayrollRuns.map(run => ({ date: run.pay_date, totals: summarizePayrollRuns([run]) }))
    const imported = currentImportedPayroll.map(row => ({
      ...row,
      totals: { ...historicalPayroll([row]), achPayrollOut: 0, unknownPayrollOut: 0 },
    }))
    type PayrollMetric = 'tipOut' | 'payrollOut' | 'totalPayrollOut' | 'cashPayrollOut'
      | 'checkPayrollOut' | 'achPayrollOut' | 'unknownPayrollOut'
    const seriesFor = (key: PayrollMetric) => toMonthlySeries(monthlyTrendValues(
      [...saved.map(run => ({ date: run.date, value: run.totals[key] })),
        ...currentLegacyPayroll.map(day => ({ date: day.date, value: key === 'tipOut' || key === 'payrollOut' || key === 'totalPayrollOut' ? day[key] : 0 }))],
      imported.map(row => ({ start_date: row.start_date, end_date: row.end_date, value: row.totals[key] })),
    ))
    const savedDepartments = currentPayrollRuns.flatMap(run => (run.payroll_run_items ?? []).map(item => {
      const payout = Number(item.payout_amount ?? 0)
      const tips = Number(item.tips ?? 0)
      const commission = Number(item.commission ?? 0)
      const wages = Math.max(0, Math.max(0, payout - tips) - commission)
      const department = getPayrollDepartmentGroup(item.department)
      return {
        date: run.pay_date,
        kitchen: department === 'kitchen' ? wages : 0,
        server: department === 'server' ? wages : 0,
        manager: department === 'manager' ? wages : 0,
        commission,
      }
    }))
    const departmentSeriesFor = (key: 'kitchen' | 'server' | 'manager' | 'commission') => toMonthlySeries(monthlyTrendValues(
      [...savedDepartments.map(item => ({ date: item.date, value: item[key] })),
        ...currentLegacyPayroll.map(day => ({ date: day.date, value: key === (day.department ?? 'server') ? day.payrollOut : 0 }))],
      imported.map(row => ({
        start_date: row.start_date,
        end_date: row.end_date,
        value: key === 'server' ? row.totals.serverWages : key === 'commission' ? 0 : row.totals[key],
      })),
    ))
    return {
      tipOut: seriesFor('tipOut'), payrollOut: seriesFor('payrollOut'),
      totalPayrollOut: seriesFor('totalPayrollOut'), cashPayrollOut: seriesFor('cashPayrollOut'),
      checkPayrollOut: seriesFor('checkPayrollOut'), achPayrollOut: seriesFor('achPayrollOut'),
      unknownPayrollOut: seriesFor('unknownPayrollOut'),
      kitchenPayroll: departmentSeriesFor('kitchen'), serverPayroll: departmentSeriesFor('server'),
      managerPayroll: departmentSeriesFor('manager'), commission: departmentSeriesFor('commission'),
    }
  }, [currentImportedPayroll, currentPayrollRuns, currentLegacyPayroll, period])

  const netSeries = useMemo(
    () => yearlySalesSeries?.net ?? buildSeries(currentDates, reportsByDate, closedDays, period, getNetRevenue),
    [closedDays, currentDates, period, reportsByDate, yearlySalesSeries]
  )
  const collectedTipSeries = useMemo(
    () => yearlySalesSeries?.collectedTip ?? buildSeries(currentDates, reportsByDate, closedDays, period, report => Number(report.tip_total ?? 0)),
    [closedDays, currentDates, period, reportsByDate, yearlySalesSeries]
  )
  const tipOutSeries = useMemo(
    () => yearlyPayrollSeries?.tipOut ?? mergeLegacyPayrollSeries(buildPayrollRunSeries(currentPayrollRuns, summary => summary.tipOut), currentLegacyPayroll, 'tipOut'),
    [currentPayrollRuns, currentLegacyPayroll, yearlyPayrollSeries]
  )
  const taxSeries = useMemo(
    () => yearlySalesSeries?.tax ?? buildSeries(currentDates, reportsByDate, closedDays, period, report => Number(report.sales_tax ?? 0)),
    [closedDays, currentDates, period, reportsByDate, yearlySalesSeries]
  )
  const cashSeries = useMemo(
    () => yearlySalesSeries?.cash ?? buildSeries(currentDates, reportsByDate, closedDays, period, report => Number(report.cash_total ?? 0)),
    [closedDays, currentDates, period, reportsByDate, yearlySalesSeries]
  )
  const cardSeries = useMemo(
    () => yearlySalesSeries?.card ?? buildSeries(currentDates, reportsByDate, closedDays, period, getCardRevenue),
    [closedDays, currentDates, period, reportsByDate, yearlySalesSeries]
  )
  const deliverySeries = useMemo(
    () => yearlySalesSeries?.delivery ?? buildSeries(currentDates, reportsByDate, closedDays, period, report => Number(report.delivery_order_amount ?? 0)),
    [closedDays, currentDates, period, reportsByDate, yearlySalesSeries]
  )
  const payrollOutSeries = useMemo(() => {
    return yearlyPayrollSeries?.payrollOut ?? mergeLegacyPayrollSeries(buildPayrollRunSeries(currentPayrollRuns, summary => summary.payrollOut), currentLegacyPayroll, 'payrollOut')
  }, [currentPayrollRuns, currentLegacyPayroll, yearlyPayrollSeries])
  const totalPayrollOutSeries = useMemo(() => {
    return yearlyPayrollSeries?.totalPayrollOut ?? mergeLegacyPayrollSeries(buildPayrollRunSeries(currentPayrollRuns, summary => summary.totalPayrollOut), currentLegacyPayroll, 'totalPayrollOut')
  }, [currentPayrollRuns, currentLegacyPayroll, yearlyPayrollSeries])
  const cashPayrollOutSeries = useMemo(
    () => yearlyPayrollSeries?.cashPayrollOut ?? buildPayrollRunSeries(currentPayrollRuns, summary => summary.cashPayrollOut),
    [currentPayrollRuns, yearlyPayrollSeries]
  )
  const checkPayrollOutSeries = useMemo(
    () => yearlyPayrollSeries?.checkPayrollOut ?? buildPayrollRunSeries(currentPayrollRuns, summary => summary.checkPayrollOut),
    [currentPayrollRuns, yearlyPayrollSeries]
  )
  const achPayrollOutSeries = useMemo(
    () => yearlyPayrollSeries?.achPayrollOut ?? buildPayrollRunSeries(currentPayrollRuns, summary => summary.achPayrollOut),
    [currentPayrollRuns, yearlyPayrollSeries]
  )
  const unknownPayrollOutSeries = useMemo(
    () => yearlyPayrollSeries?.unknownPayrollOut ?? buildPayrollRunSeries(currentPayrollRuns, summary => summary.unknownPayrollOut),
    [currentPayrollRuns, yearlyPayrollSeries]
  )
  const cashFlowSeries = useMemo(() => {
    if (period === 'yearly') return toMonthlySeries(monthlyTrendValues(
      currentCashEntries.map(entry => ({
        date: entry.entry_date,
        value: entry.entry_type === 'cash_in' ? Number(entry.amount ?? 0) : -Number(entry.amount ?? 0),
      })),
      [],
    ))
    const rangeLength = currentDates.length
    const bucketMap = new Map<string, SeriesPoint>()
    for (const date of currentDates) {
      const bucketKey = getBucketKey(date, period, rangeLength)
      const current = bucketMap.get(bucketKey) ?? {
        label: getBucketLabel(bucketKey, period, rangeLength),
        date: bucketKey,
        value: 0,
        closed: true,
      }
      current.value += currentCashEntries
        .filter(entry => entry.entry_date === date)
        .reduce((sum, entry) => sum + (entry.entry_type === 'cash_in' ? Number(entry.amount ?? 0) : Number(entry.amount ?? 0) * -1), 0)
      current.closed = current.closed && closedDays.includes(toDate(date).getDay())
      bucketMap.set(bucketKey, current)
    }
    return [...bucketMap.values()]
  }, [closedDays, currentCashEntries, currentDates, period])

  const metricCards = [
    { key: 'cash' as const, label: 'Cash Sales', value: currentTotals.cash, previous: previousTotals.cash, points: cashSeries, color: '#0f766e', icon: Banknote },
    { key: 'card' as const, label: 'Credit Card', value: currentTotals.card, previous: previousTotals.card, points: cardSeries, color: '#2563eb', icon: CreditCard },
    { key: 'delivery' as const, label: 'Delivery', value: currentTotals.delivery, previous: previousTotals.delivery, points: deliverySeries, color: '#f97316', icon: Truck },
    { key: 'tax' as const, label: 'Tax', value: currentTotals.tax, previous: previousTotals.tax, points: taxSeries, color: '#dc2626', icon: ReceiptText },
    { key: 'collectedTip' as const, label: 'Collected Tip', value: currentTotals.collectedTip, previous: previousTotals.collectedTip, points: collectedTipSeries, color: '#16a34a', icon: DollarSign },
    { key: 'tipOut' as const, label: 'Tip Out', value: currentTotals.tipOut, previous: previousTotals.tipOut, points: tipOutSeries, color: '#059669', icon: DollarSign },
    { key: 'payrollOut' as const, label: 'Payroll Out', value: currentTotals.payrollOut, previous: previousTotals.payrollOut, points: payrollOutSeries, color: '#7c3aed', icon: Wallet },
    { key: 'totalPayrollOut' as const, label: 'Total Payroll Out', value: currentTotals.totalPayrollOut, previous: previousTotals.totalPayrollOut, points: totalPayrollOutSeries, color: '#6d28d9', icon: Wallet },
    { key: 'cashPayrollOut' as const, label: 'Cash Payroll Out', value: currentTotals.cashPayrollOut, previous: previousTotals.cashPayrollOut, points: cashPayrollOutSeries, color: '#0f766e', icon: Banknote },
    { key: 'checkPayrollOut' as const, label: 'Check Payroll Out', value: currentTotals.checkPayrollOut, previous: previousTotals.checkPayrollOut, points: checkPayrollOutSeries, color: '#475569', icon: ReceiptText },
    { key: 'achPayrollOut' as const, label: 'ACH Payroll', value: currentTotals.achPayrollOut, previous: previousTotals.achPayrollOut, points: achPayrollOutSeries, color: '#2563eb', icon: CreditCard },
    { key: 'unknownPayrollOut' as const, label: 'Unknown Payroll', value: currentTotals.unknownPayrollOut, previous: previousTotals.unknownPayrollOut, points: unknownPayrollOutSeries, color: '#b45309', icon: ReceiptText },
    { key: 'cashFlow' as const, label: 'Cash In / Out', value: currentTotals.cashFlow, previous: previousTotals.cashFlow, points: cashFlowSeries, color: '#0891b2', icon: Banknote },
  ]
  const mixTotal = currentTotals.cash + currentTotals.card + currentTotals.delivery
  const payrollRatio = currentTotals.net > 0 ? (currentTotals.payrollOut / currentTotals.net) * 100 : null
  const netSalesWithTips = currentTotals.net + currentTotals.collectedTip
  const totalPayrollRatio = netSalesWithTips > 0 ? (currentTotals.totalPayrollOut / netSalesWithTips) * 100 : null
  const houseCollectedTip = currentTotals.collectedTip * 0.15

  const chartOptions: Record<YearlyChartKey, {
    label: string; points: SeriesPoint[]; color: string; formatValue?: 'currency' | 'percent'
  }> = {
    net: { label: 'Net Revenue', points: netSeries, color: '#2563eb' },
    gross: { label: 'Gross Revenue', points: yearlySalesSeries?.gross ?? [], color: '#059669' },
    cash: { label: 'Cash Sales', points: cashSeries, color: '#0f766e' },
    card: { label: 'Credit Card', points: cardSeries, color: '#2563eb' },
    delivery: { label: 'Delivery', points: deliverySeries, color: '#f97316' },
    tax: { label: 'Tax', points: taxSeries, color: '#dc2626' },
    collectedTip: { label: 'Collected Tips', points: collectedTipSeries, color: '#16a34a' },
    houseTip: { label: 'House Tip (15%)', points: collectedTipSeries.map(point => ({ ...point, value: point.value * 0.15 })), color: '#65a30d' },
    tipOut: { label: 'Tips Paid Out', points: tipOutSeries, color: '#059669' },
    kitchenPayroll: { label: 'Kitchen Payroll', points: yearlyPayrollSeries?.kitchenPayroll ?? [], color: '#7c3aed' },
    serverPayroll: { label: 'Server Payroll', points: yearlyPayrollSeries?.serverPayroll ?? [], color: '#8b5cf6' },
    managerPayroll: { label: 'Manager Payroll', points: yearlyPayrollSeries?.managerPayroll ?? [], color: '#a855f7' },
    commission: { label: 'Commission Paid', points: yearlyPayrollSeries?.commission ?? [], color: '#9333ea' },
    payrollOut: { label: 'Payroll Out', points: payrollOutSeries, color: '#7c3aed' },
    totalPayrollOut: { label: 'Total Payroll Out', points: totalPayrollOutSeries, color: '#6d28d9' },
    cashPayrollOut: { label: 'Cash Payroll Out', points: cashPayrollOutSeries, color: '#0f766e' },
    checkPayrollOut: { label: 'Check Payroll Out', points: checkPayrollOutSeries, color: '#475569' },
    achPayrollOut: { label: 'ACH Payroll', points: achPayrollOutSeries, color: '#2563eb' },
    unknownPayrollOut: { label: 'Unknown Payroll', points: unknownPayrollOutSeries, color: '#b45309' },
    cashFlow: { label: 'Cash In / Out', points: cashFlowSeries, color: '#0891b2' },
    payrollRatio: { label: 'Payroll / Net Sales', points: monthlyRatioSeries(payrollOutSeries, netSeries), color: '#0f172a', formatValue: 'percent' },
    totalPayrollRatio: {
      label: 'Total Payroll / (Net Sales + Tips)',
      points: monthlyRatioSeries(totalPayrollOutSeries, netSeries.map(point => ({
        ...point,
        value: point.value + (collectedTipSeries.find(tip => tip.date === point.date)?.value ?? 0),
      }))),
      color: '#1d4ed8',
      formatValue: 'percent',
    },
  }
  const activeChart = period === 'yearly' ? chartOptions[selectedYearlyChart] : chartOptions.net
  const trendAverage = period === 'yearly' && activeChart.points.length > 0
    ? activeChart.points.reduce((sum, point) => sum + point.value, 0) / activeChart.points.length
    : dailyAverage

  return (
    <div className="p-6" ref={dashboardRef}>
      <div data-pdf-exclude>
      <AdminSubpageHeader
        title="Reporting Dashboard"
        subtitle="Revenue trends, forecast pace, and operating signals."
        backHref="/admin"
        backLabel="Back to Admin Board"
        rightSlot={<Button variant="outline" disabled={payrollLoading || eodLoading || cashLoading || (!historical && !historicalError)} title="Print or save the current dashboard as a PDF" onClick={() => {
          if (dashboardRef.current) exportDashboardToPdf(dashboardRef.current, {
            label: dateLabel, startDate, endDate, previousStartDate, previousEndDate,
            closedDays: closedDays.map(day => DAY_LABELS[day]), chartLabel: activeChart.label,
          })
        }}><Download className="h-4 w-4" /> Export PDF</Button>}
      />
      <ReportingNav />
      </div>

      <MissingTipDistributionNotice reports={eodReports} startDate={startDate} endDate={endDate} />
      {historicalError && <p className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{historicalError} Dashboard totals below are incomplete.</p>}
      {historical?.legacy_error && <p role="alert" className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{historical.legacy_error}</p>}
      {eodError && <p role="alert" className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{eodError}</p>}
      {cashError && <p role="alert" className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{cashError}</p>}
      {importedPayrollConflicts > 0 && <p role="alert" className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{importedPayrollConflicts} overlapping payroll period(s) excluded pending reconciliation.</p>}
      <div className="mb-5 rounded-xl border bg-white p-4" data-pdf-exclude>
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex h-9 overflow-hidden rounded-lg border bg-background">
            {([
              ['weekly', 'Weekly'],
              ['monthly', 'Monthly'],
              ['yearly', 'Yearly'],
              ['custom', 'Custom'],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setPeriod(value)}
                className={`px-3 text-sm font-medium transition-colors ${
                  period === value
                    ? 'bg-slate-950 text-white'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {period === 'custom' ? (
            <div className="flex flex-wrap items-center gap-2">
              <Input type="date" value={customStart} onChange={event => setCustomStart(event.target.value)} className="h-9 w-40" />
              <span className="text-sm text-muted-foreground">to</span>
              <Input type="date" value={customEnd} onChange={event => setCustomEnd(event.target.value)} className="h-9 w-40" />
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setRefDate(shiftDashboardDate(period, refDate, 'prev'))}>Prev</Button>
              <span className="min-w-48 text-center text-sm font-medium">{dateLabel}</span>
              <Button variant="outline" size="sm" onClick={() => setRefDate(shiftDashboardDate(period, refDate, 'next'))}>Next</Button>
            </div>
          )}

          <Button variant="outline" size="sm" onClick={() => setRefDate(new Date())}>Current</Button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Label className="mr-2 text-xs uppercase text-muted-foreground">Closed days</Label>
          {DAY_LABELS.map((label, dayIndex) => {
            const active = closedDays.includes(dayIndex)
            return (
              <button
                key={label}
                type="button"
                onClick={() => setClosedDays(current => (
                  active ? current.filter(day => day !== dayIndex) : [...current, dayIndex].sort()
                ))}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-slate-950 bg-slate-950 text-white'
                    : 'bg-white text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {label}
              </button>
            )
          })}
        </div>
        {historical && <p className="mt-3 text-xs text-muted-foreground">
          2026 totals include the imported missing-period sales and payroll amounts when the selected range covers their full source period.
          Yearly charts use the same monthly imported totals. Day and week charts show dated EOD, payout, and legacy earnings records.
        </p>}
      </div>

      {legacyPayroll.length > 0 && <div className="mb-5 rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-950" data-pdf-section="legacy-payroll">
        Payroll includes legacy FOH earnings from Wage Report for work before saved payroll began, using current wage settings and saved or recalculated EOD tips.
        {currentLegacyTotals.totalPayrollOut > 0 && <> This range includes <strong>{formatCurrency(currentLegacyTotals.totalPayrollOut)}</strong> in legacy estimates ({formatCurrency(currentLegacyTotals.payrollOut)} wages + {formatCurrency(currentLegacyTotals.tipOut)} tips).</>}
        {' '}Legacy estimates use work dates; saved payouts use pay dates. Cash, check, and ACH totals show recorded payments only.
      </div>}

      <div className="mb-5 rounded-xl border bg-white p-4" data-pdf-section="overview">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium uppercase text-muted-foreground">Monthly Overview</p>
            <h2 className="text-lg font-semibold text-slate-950">{format(overviewYearDate, 'yyyy')} revenue and payroll</h2>
          </div>
          <Badge variant="outline">Rev / Payroll</Badge>
        </div>
        {period === 'yearly' && <p className="mb-3 text-xs text-muted-foreground" data-pdf-exclude>Select a month to open its monthly dashboard.</p>}
        {yearlyMonthlyOverview.length > 0 ? (
          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6" data-pdf-grid="overview">
            {yearlyMonthlyOverview.map(month => (
              <button
                key={month.key}
                type="button"
                disabled={period !== 'yearly'}
                onClick={() => { setRefDate(toDate(`${month.key}-01`)); setPeriod('monthly') }}
                aria-label={`Open ${format(toDate(`${month.key}-01`), 'MMMM yyyy')} monthly dashboard`}
                className="rounded-lg border bg-slate-50 px-2.5 py-2 text-left enabled:cursor-pointer enabled:hover:border-blue-400 enabled:hover:bg-blue-50 enabled:focus-visible:outline-none enabled:focus-visible:ring-2 enabled:focus-visible:ring-blue-500"
              >
                <div className="flex items-center justify-between gap-2 leading-none">
                  <span className="text-xs font-semibold text-slate-900">{month.label}</span>
                  <span className="text-[9px] uppercase text-slate-400">{month.source}</span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] leading-tight">
                  <div>
                    <div className="text-slate-400">Rev</div>
                    <div className="font-semibold text-slate-900">{formatCurrency(month.revenue)}</div>
                  </div>
                  <div>
                    <div className="text-slate-400">Payroll</div>
                    <div className="font-semibold text-violet-700">{formatCurrency(month.payroll)}</div>
                  </div>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="rounded-lg border bg-slate-50 px-3 py-3 text-sm text-muted-foreground">
            No dashboard data is available for this year yet.
          </div>
        )}
      </div>

      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(360px,400px)]" data-pdf-layout="main">
        <div className="min-w-0">
          <div className="mb-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4" data-pdf-grid="summary">
            <button type="button" disabled={period !== 'yearly'} onClick={() => selectYearlyChart('net')}
              aria-pressed={period === 'yearly' && selectedYearlyChart === 'net'}
              className={`rounded-xl border bg-white p-4 text-left enabled:cursor-pointer enabled:hover:border-blue-400 enabled:focus-visible:outline-none enabled:focus-visible:ring-2 enabled:focus-visible:ring-blue-500 ${period === 'yearly' && selectedYearlyChart === 'net' ? 'border-blue-500 ring-2 ring-blue-200' : ''}`}>
              <p className="text-xs font-medium uppercase text-muted-foreground">Actual Net Revenue</p>
              <p className="mt-1 text-3xl font-semibold text-slate-950">{formatCurrency(currentTotals.net)}</p>
              <p className="mt-2 text-xs text-muted-foreground">{currentReports.length} EOD reports + {currentImportedSales.length} imported period totals</p>
            </button>
            <button type="button" disabled={period !== 'yearly'} onClick={() => selectYearlyChart('gross')}
              aria-pressed={period === 'yearly' && selectedYearlyChart === 'gross'}
              className={`rounded-xl border bg-white p-4 text-left enabled:cursor-pointer enabled:hover:border-blue-400 enabled:focus-visible:outline-none enabled:focus-visible:ring-2 enabled:focus-visible:ring-blue-500 ${period === 'yearly' && selectedYearlyChart === 'gross' ? 'border-blue-500 ring-2 ring-blue-200' : ''}`}>
              <p className="text-xs font-medium uppercase text-muted-foreground">Gross Revenue</p>
              <p className="mt-1 text-3xl font-semibold text-emerald-700">{new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(currentGrossRevenue)}</p>
              <p className="mt-2 text-xs text-muted-foreground">Net revenue + sales tax + tips collected</p><p className="mt-1 text-xs text-muted-foreground">{currentReports.length} EOD reports · latest {currentReports.map(report => report.session_date).sort().at(-1) ?? 'none'} · Tax {formatCurrency(currentTotals.tax)} · Tips {formatCurrency(currentTotals.collectedTip)}</p>
            </button>
            <div className="rounded-xl border bg-white p-4">
              <p className="text-xs font-medium uppercase text-muted-foreground">Projected Close</p>
              <p className="mt-1 text-3xl font-semibold text-blue-700">{formatCurrency(projectedNetRevenue)}</p>
              <p className="mt-2 text-xs text-muted-foreground">{formatCurrency(projectionLift)} remaining projection</p>
            </div>
            <div className="rounded-xl border bg-white p-4">
              <p className="text-xs font-medium uppercase text-muted-foreground">Average Reported Day</p>
              <p className="mt-1 text-3xl font-semibold text-slate-950">{reportedOpenDates.length > 0 ? formatCurrency(dailyAverage) : '—'}</p>
              <p className="mt-2 text-xs text-muted-foreground">{reportedOpenDates.length} reported / {openDates.length} open days</p>
            </div>
          </div>
          <div ref={yearlyChartRef}>
            <MainTrendChart
              points={activeChart.points}
              average={trendAverage}
              monthly={period === 'yearly'}
              label={activeChart.label}
              color={activeChart.color}
              formatValue={activeChart.formatValue}
            />
          </div>
          <div className="mt-5 rounded-xl border bg-white p-4" data-pdf-section="daily-operations">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="text-xs font-medium uppercase text-muted-foreground">Daily Operations</p>
                <h2 className="text-lg font-semibold text-slate-950">Sales, tips, staffing, and labor by business day</h2>
              </div>
              <p className="max-w-xl text-right text-xs text-muted-foreground">
                Payroll is an estimate from clocked hours and each employee&apos;s hourly wage. Finalized payroll remains reported by pay date.
              </p>
            </div>
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full min-w-[1080px] text-sm">
                <thead className="border-y bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Date</th>
                    <th className="px-3 py-2 text-right">Gross</th>
                    <th className="px-3 py-2 text-right">Tax</th>
                    <th className="px-3 py-2 text-right">Net Sales</th>
                    <th className="px-3 py-2 text-right">Tips Collected</th>
                    <th className="px-3 py-2 text-right">Tip Out</th>
                    {dailyDepartmentColumns.map(column => (
                      <th key={column.key} className="px-3 py-2 text-right">{column.label} Staff / Hrs</th>
                    ))}
                    <th className="px-3 py-2 text-right">Est. Payroll</th>
                    <th className="px-3 py-2 text-right">Labor %</th>
                    <th className="px-3 py-2 text-right">After Labor</th>
                  </tr>
                </thead>
                <tbody>
                  {dailyOperationsRows.map(row => (
                    <tr key={row.date} className="border-b last:border-0">
                      <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-900">{format(toDate(row.date), 'EEE, MMM d')}</td>
                      <td className="px-3 py-2 text-right">{formatCurrency(row.gross)}</td>
                      <td className="px-3 py-2 text-right text-slate-500">{formatCurrency(row.tax)}</td>
                      <td className="px-3 py-2 text-right font-semibold text-emerald-700">{formatCurrency(row.netSales)}</td>
                      <td className="px-3 py-2 text-right">{formatCurrency(row.collectedTips)}</td>
                      <td className="px-3 py-2 text-right text-teal-700">{formatCurrency(row.tipsPaid)}</td>
                      {row.departmentStaffing.map(department => (
                        <td key={department.key} className="px-3 py-2 text-right">{department.staffCount} / {department.hours.toFixed(1)}h</td>
                      ))}
                      <td className="px-3 py-2 text-right font-semibold text-violet-700">{formatCurrency(row.estimatedPayroll)}</td>
                      <td className="px-3 py-2 text-right">{row.laborRate === null ? '—' : `${(row.laborRate * 100).toFixed(1)}%`}</td>
                      <td className="px-3 py-2 text-right font-semibold text-slate-950">{formatCurrency(row.afterLabor)}</td>
                    </tr>
                  ))}
                  {dailyOperationsRows.length === 0 && (
                    <tr><td colSpan={9 + dailyDepartmentColumns.length} className="px-3 py-6 text-center text-muted-foreground">No EOD or clock data is available for this period.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="min-w-0 rounded-xl border bg-white p-4" data-pdf-section="mix">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium uppercase text-muted-foreground">Revenue Mix</p>
              <h2 className="text-lg font-semibold text-slate-950">{dateLabel}</h2>
            </div>
            <Badge variant="outline" className="border-blue-200 bg-blue-50 text-blue-700">
              Trend View
            </Badge>
          </div>
          <div className="space-y-5">
            <MixBar label="Cash" value={currentTotals.cash} total={mixTotal} color="#0f766e"
              onSelect={period === 'yearly' ? () => selectYearlyChart('cash') : undefined}
              selected={period === 'yearly' && selectedYearlyChart === 'cash'} />
            <MixBar label="Credit Card" value={currentTotals.card} total={mixTotal} color="#2563eb"
              onSelect={period === 'yearly' ? () => selectYearlyChart('card') : undefined}
              selected={period === 'yearly' && selectedYearlyChart === 'card'} />
            <MixBar label="Delivery" value={currentTotals.delivery} total={mixTotal} color="#f97316"
              onSelect={period === 'yearly' ? () => selectYearlyChart('delivery') : undefined}
              selected={period === 'yearly' && selectedYearlyChart === 'delivery'} />
          </div>
          <div className="mt-5 border-t pt-5" data-pdf-section="departments">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium uppercase text-muted-foreground">Payroll by Department</p>
                <h2 className="text-base font-semibold text-slate-950">Payroll and combined hours</h2>
              </div>
              <Badge variant="outline">{currentLegacyTotals.totalPayrollOut > 0 ? 'Includes legacy estimate' : 'Saved + imported'}</Badge>
            </div>
            {hasCurrentSavedPayroll && payrollByDepartment.length > 0 ? (
              <div className="grid gap-2 sm:grid-cols-2" data-pdf-grid="departments">
                {payrollByDepartment.map(([dept, amount]) => (
                  <div key={dept} className="rounded-lg border bg-slate-50 p-3">
                    <div className="text-xs font-medium uppercase text-slate-500">{dept}</div>
                    <div className="mt-1 text-xl font-bold text-slate-950">{formatCurrency(amount)}</div>
                    <div className="mt-1 text-xs text-muted-foreground">{(payrollHoursByDepartment.get(dept) ?? 0).toFixed(1)} combined hrs</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No saved payout or imported payroll total is recorded in this range.</p>
            )}
          </div>
          <div className="mt-5 grid gap-2 sm:grid-cols-2" data-pdf-grid="mix">
            {([
              { label: 'Total Tips Collected (gross)', value: currentTotals.collectedTip, note: `EOD and imported business periods: ${dateLabel}`, chartKey: 'collectedTip' },
              { label: 'House Tip (15%)', value: houseCollectedTip, chartKey: 'houseTip' },
              { label: 'Tips Paid Out', value: currentTotals.tipOut, note: `Saved pay dates and imported business periods: ${dateLabel}`, chartKey: 'tipOut' },
              { label: 'Kitchen Payroll (excl. tips)', value: payrollPanel.kitchen, chartKey: 'kitchenPayroll' },
              { label: 'Server Payroll (excl. tips)', value: payrollPanel.server, chartKey: 'serverPayroll' },
              { label: 'Manager Payroll (excl. tips)', value: payrollPanel.manager, chartKey: 'managerPayroll' },
              { label: 'Commission Paid', value: payrollPanel.commission, chartKey: 'commission' },
              { label: 'Total Payroll (excl. tips)', value: currentTotals.payrollOut, chartKey: 'payrollOut' },
              { label: 'Total Payroll (incl. tips)', value: currentTotals.totalPayrollOut, chartKey: 'totalPayrollOut' },
            ] as Array<{ label: string; value: number; note?: string; chartKey: YearlyChartKey }>).map(({ label, value, note, chartKey }) => (
              <button key={label} type="button" disabled={period !== 'yearly'} onClick={() => selectYearlyChart(chartKey)}
                aria-pressed={period === 'yearly' && selectedYearlyChart === chartKey}
                className={`rounded-lg border bg-white px-3 py-2 text-left enabled:cursor-pointer enabled:hover:border-blue-400 enabled:focus-visible:outline-none enabled:focus-visible:ring-2 enabled:focus-visible:ring-blue-500 ${period === 'yearly' && selectedYearlyChart === chartKey ? 'border-blue-500 ring-2 ring-blue-200' : ''}`}>
                <div className="text-[10px] font-medium uppercase text-muted-foreground">{label}</div>
                <div className="mt-0.5 text-lg font-bold text-slate-950">{formatCurrency(value)}</div>
                {note && <div className="mt-0.5 text-[10px] text-muted-foreground">{note}</div>}
              </button>
            ))}
            <button type="button" disabled={period !== 'yearly'} onClick={() => selectYearlyChart('payrollRatio')}
              aria-pressed={period === 'yearly' && selectedYearlyChart === 'payrollRatio'}
              className={`rounded-lg border bg-slate-950 px-3 py-2 text-left text-white enabled:cursor-pointer enabled:hover:border-blue-400 enabled:focus-visible:outline-none enabled:focus-visible:ring-2 enabled:focus-visible:ring-blue-500 ${period === 'yearly' && selectedYearlyChart === 'payrollRatio' ? 'border-blue-400 ring-2 ring-blue-200' : ''}`}>
              <div className="text-xs font-medium text-slate-300">Payroll / Net Sales</div>
              <div className="text-xs text-slate-300">Excluding tips</div>
              <div className="mt-1 text-2xl font-bold">{payrollRatio === null ? '—' : `${payrollRatio.toFixed(1)}%`}</div>
              <div className="mt-1 text-xs text-slate-300">{formatCurrency(currentTotals.payrollOut)} ÷ {formatCurrency(currentTotals.net)}</div>
            </button>
            <button type="button" disabled={period !== 'yearly'} onClick={() => selectYearlyChart('totalPayrollRatio')}
              aria-pressed={period === 'yearly' && selectedYearlyChart === 'totalPayrollRatio'}
              className={`rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-left text-blue-950 enabled:cursor-pointer enabled:hover:border-blue-400 enabled:focus-visible:outline-none enabled:focus-visible:ring-2 enabled:focus-visible:ring-blue-500 ${period === 'yearly' && selectedYearlyChart === 'totalPayrollRatio' ? 'border-blue-500 ring-2 ring-blue-200' : ''}`}>
              <div className="text-xs font-medium">Total Payroll (including tips) / (Net Sales + Total Tips)</div>
              <div className="text-xs text-blue-800">Payroll includes tips paid out; sales include tips collected</div>
              <div className="mt-1 text-2xl font-bold">{totalPayrollRatio === null ? '—' : `${totalPayrollRatio.toFixed(1)}%`}</div>
              <div className="mt-1 text-xs text-blue-800">{formatCurrency(currentTotals.totalPayrollOut)} ÷ ({formatCurrency(currentTotals.net)} + {formatCurrency(currentTotals.collectedTip)}) × 100</div>
            </button>
          </div>
          <div className="mt-3 space-y-2 text-xs text-muted-foreground">
            <p>Collected tips use EOD and imported business periods. Saved tip payouts use pay dates; imported tips use sheet periods; legacy tip estimates use work dates.</p>
            <p>{payrollLoading
              ? 'Loading paid payroll summaries...'
              : payrollError
                ? `Payroll payout data could not be loaded: ${payrollError}`
                : hasCurrentSavedPayroll
                  ? 'Saved payouts use pay dates; imports use sheet dates; legacy estimates use work dates.'
                  : 'No saved payout or imported payroll total is recorded for this range.'}</p>
            <p>Payroll cards include saved payouts, imported totals, and uncovered legacy FOH earnings from Wage Report. Newer unsaved worksheet estimates are excluded.</p>
            {currentTotals.net <= 0 && <p>Payroll / Net Sales is unavailable when net sales are zero or negative.</p>}
            {netSalesWithTips <= 0 && <p>Total Payroll / (Net Sales + Total Tips) is unavailable when net sales plus collected tips are zero or negative.</p>}
          </div>
          <div className="mt-6 rounded-lg border bg-slate-50 p-3">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
              <CalendarDays className="h-4 w-4 text-slate-600" />
              {period === 'yearly' ? 'Year pace' : period === 'monthly' ? 'Month pace' : period === 'weekly' ? 'Week pace' : 'Range pace'}
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              {formatCurrency(currentTotals.net)} actual net, paced toward {formatCurrency(projectedNetRevenue)} using closed-day settings.
            </p>
          </div>
        </div>
      </div>

      <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4" data-pdf-grid="metrics">
        {metricCards.map(card => (
          <MetricCard
            key={card.key}
            label={card.label}
            value={card.value}
            change={getMetricChange(card.value, card.previous)}
            points={card.points}
            color={card.color}
            icon={card.icon}
            onSelect={period === 'yearly' ? () => selectYearlyChart(card.key) : undefined}
            selected={period === 'yearly' && selectedYearlyChart === card.key}
          />
        ))}
      </div>

    </div>
  )
}
