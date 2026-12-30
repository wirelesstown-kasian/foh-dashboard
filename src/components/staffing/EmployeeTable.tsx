'use client'

import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react'
import { SendLegalDocuments } from '@/components/staffing/SendLegalDocuments'
import { StaffLegalDocuments } from '@/components/staffing/StaffLegalDocuments'
import { Employee, EmployeeRole, PaymentMethod } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Archive, ArchiveRestore, Eye, Plus, Pencil, Gift, Check, ChevronDown, AlertTriangle } from 'lucide-react'
import { format } from 'date-fns'
import { isBirthdayToday } from '@/lib/dateUtils'
import { getRoleColorTheme, getRoleLabel } from '@/lib/organization'
import { useAppSettings } from '@/components/useAppSettings'
import { getEmployeeScheduleDepartments } from '@/lib/employeeSelect'
import { DEFAULT_PAYMENT_METHOD } from '@/lib/payroll'

interface FormState {
  first_name: string
  last_name: string
  phone: string
  email: string
  address: string
  role: EmployeeRole | ''
  primary_department: string
  schedule_departments: string[]
  hourly_wage: string
  tip_cap_enabled: boolean
  guaranteed_hourly: string
  guaranteed_enabled: boolean
  tip_pool_hourly_rate: string
  tip_eligible: boolean
  meal_break_alert_enabled: boolean
  meal_break_threshold_hours: string
  commission_enabled: boolean
  commission_note: string
  payment_method: PaymentMethod | ''
  birth_date: string
  pin: string
  login_enabled: 'enabled' | 'disabled'
  login_password: string
}

type SortOption = 'name_asc' | 'name_desc' | 'role' | 'birthday' | 'newest'
type DepartmentFilter = string

const EMPTY_FORM: FormState = {
  first_name: '',
  last_name: '',
  phone: '',
  email: '',
  address: '',
  role: '',
  primary_department: '',
  schedule_departments: [],
  hourly_wage: '',
  tip_cap_enabled: false,
  guaranteed_hourly: '',
  guaranteed_enabled: false,
  tip_pool_hourly_rate: '',
  tip_eligible: false,
  meal_break_alert_enabled: true,
  meal_break_threshold_hours: '7.5',
  commission_enabled: false,
  commission_note: '',
  payment_method: '',
  birth_date: '',
  pin: '',
  login_enabled: 'disabled',
  login_password: '',
}

function getPaymentMethodLabel(paymentMethod: PaymentMethod | null | undefined) {
  if (paymentMethod === 'ach') return 'ACH'
  if (paymentMethod === 'check') return 'Check'
  if (paymentMethod === 'cash') return 'Cash'
  return 'Select'
}

function formatPay(value: number | null) {
  return value !== null ? `$${value.toFixed(2)}` : '—'
}

function splitEmployeeName(name: string) {
  const parts = name.trim().split(/\s+/)
  return {
    first_name: parts[0] ?? '',
    last_name: parts.slice(1).join(' '),
  }
}

function getFullName(form: Pick<FormState, 'first_name' | 'last_name'>) {
  return [form.first_name, form.last_name].map(value => value.trim()).filter(Boolean).join(' ')
}

function getDepartmentSummary(selectedDepartments: string[], departmentDefinitions: { key: string; label: string }[]) {
  if (selectedDepartments.length === 0) return 'Select departments'
  if (selectedDepartments.length === 1) {
    return departmentDefinitions.find(department => department.key === selectedDepartments[0])?.label ?? selectedDepartments[0]
  }
  return `${selectedDepartments.length} departments`
}

function hasNonServerDepartment(selectedDepartments: string[]) {
  return selectedDepartments.some(department => department !== 'server')
}

function ToggleRow({
  checked,
  onCheckedChange,
  label,
  description,
  children,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  label: string
  description: string
  children: ReactNode
}) {
  return (
    <div className="min-w-0 rounded-lg border bg-background px-3 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Label className="text-sm font-medium">{label}</Label>
          <p className="mt-1 text-xs text-muted-foreground">{description}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          onClick={() => onCheckedChange(!checked)}
          className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition-colors ${
            checked ? 'border-primary bg-primary' : 'border-input bg-muted'
          }`}
        >
          <span
            className={`absolute top-0.5 h-[18px] w-[18px] rounded-full bg-white shadow-sm transition-transform ${
              checked ? 'left-5' : 'left-0.5'
            }`}
          />
          <span className="sr-only">{checked ? `Disable ${label}` : `Enable ${label}`}</span>
        </button>
      </div>
      {checked && <div className="mt-3 min-w-0 space-y-1">{children}</div>}
    </div>
  )
}

export function EmployeeTable({ initialEmployeeId }: { initialEmployeeId?: string } = {}) {
  const { roleDefinitions, departmentDefinitions } = useAppSettings()
  const openedEmployeeId = useRef<string | undefined>(undefined)
  const [employees, setEmployees] = useState<Employee[]>([])
  const [loading, setLoading] = useState(true)
  const [payrollOpen, setPayrollOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<Employee | null>(null)
  const [onboardingProfile, setOnboardingProfile] = useState<{ application_case_id: string | null; documents: Array<{ id: string; kind: string; file_name: string }> } | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [resetPinMode, setResetPinMode] = useState(false)
  const [departmentDropdownOpen, setDepartmentDropdownOpen] = useState(false)
  const [filterRole, setFilterRole] = useState<string>('all')
  const [filterDepartment, setFilterDepartment] = useState<DepartmentFilter>('all')
  const [sortBy, setSortBy] = useState<SortOption>('name_asc')
  const [status, setStatus] = useState<'active' | 'archived' | 'all'>('active')
  const [search, setSearch] = useState('')
  const [reactivateTarget, setReactivateTarget] = useState<Employee | null>(null)
  const [reactivatePin, setReactivatePin] = useState('')
  const [reactivateError, setReactivateError] = useState<string | null>(null)
  const [reactivating, setReactivating] = useState(false)
  const [archivingId, setArchivingId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const viewingArchived = editTarget?.is_active === false

  useEffect(() => {
    if (!editTarget) { setOnboardingProfile(null); return }
    let cancelled = false
    fetch(`/api/onboarding/profile?employee_id=${encodeURIComponent(editTarget.id)}`, { cache: 'no-store' })
      .then(res => res.ok ? res.json() : null)
      .then(profile => { if (!cancelled) setOnboardingProfile(profile) })
      .catch(() => { if (!cancelled) setOnboardingProfile(null) })
    return () => { cancelled = true }
  }, [editTarget])

  const openEdit = useCallback((emp: Employee) => {
    setSaveError(null)
    const scheduleDepartments = getEmployeeScheduleDepartments(emp)
    const nameParts = splitEmployeeName(emp.name)
    setOnboardingProfile(null)
    setPayrollOpen(false)
    setEditTarget(emp)
    setForm({
      first_name: nameParts.first_name,
      last_name: nameParts.last_name,
      phone: emp.phone ?? '',
      email: emp.email ?? '',
      address: emp.address ?? '',
      role: emp.role,
      primary_department: scheduleDepartments[0] ?? emp.primary_department ?? 'foh',
      schedule_departments: scheduleDepartments,
      hourly_wage: emp.hourly_wage?.toFixed(2) ?? '',
      tip_cap_enabled: emp.tip_pool_hourly_rate !== null,
      guaranteed_hourly: emp.guaranteed_hourly?.toFixed(2) ?? '',
      guaranteed_enabled: emp.guaranteed_hourly !== null,
      tip_pool_hourly_rate: emp.tip_pool_hourly_rate?.toFixed(2) ?? '',
      tip_eligible: emp.tip_eligible === true,
      meal_break_alert_enabled: emp.meal_break_threshold_hours !== null,
      meal_break_threshold_hours: String(emp.meal_break_threshold_hours ?? 7.5),
      commission_enabled: emp.commission_enabled === true,
      commission_note: emp.commission_note ?? '',
      payment_method: emp.payment_method ?? DEFAULT_PAYMENT_METHOD,
      birth_date: emp.birth_date ?? '',
      pin: '',
      login_enabled: emp.login_enabled ? 'enabled' : 'disabled',
      login_password: '',
    })
    setResetPinMode(false)
    setDepartmentDropdownOpen(false)
    setDialogOpen(true)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const employeesRes = await fetch('/api/employees?status=all', { cache: 'no-store' })
      const employeeData = (await employeesRes.json().catch(() => ({}))) as { employees?: Employee[]; error?: string }
      if (!employeesRes.ok) {
        setSaveError(employeeData.error ?? 'Failed to load employees')
        setEmployees([])
        return
      }
      setEmployees(employeeData.employees ?? [])
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Failed to load employees')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!initialEmployeeId || openedEmployeeId.current === initialEmployeeId) return
    const timer = window.setTimeout(() => {
      const employee = employees.find(item => item.id === initialEmployeeId)
      if (employee) {
        openedEmployeeId.current = initialEmployeeId
        openEdit(employee)
      }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [initialEmployeeId, employees, openEdit])

  const openAdd = () => {
    setPayrollOpen(true)
    setSaveError(null)
    setEditTarget(null)
    setResetPinMode(true)
    setDepartmentDropdownOpen(false)
    setForm(EMPTY_FORM)
    setDialogOpen(true)
  }


  const handleSave = async () => {
    if (viewingArchived) return
    const name = getFullName(form)
    if (!name) return
    if (!form.role) {
      setSaveError('Select a role')
      return
    }
    if (form.schedule_departments.length === 0) {
      setSaveError('Select at least one schedule department')
      return
    }
    if (!form.payment_method) {
      setSaveError('Select cash, check, or ACH payment method')
      return
    }
    if (form.tip_cap_enabled && !form.tip_pool_hourly_rate.trim()) {
      setSaveError('Tip cap amount is required when Tip Cap is on')
      return
    }
    if (form.guaranteed_enabled && !form.guaranteed_hourly.trim()) {
      setSaveError('Guaranteed pay amount is required when Guaranteed Pay is on')
      return
    }
    const mealBreakThreshold = Number(form.meal_break_threshold_hours)
    if (form.meal_break_alert_enabled && (!form.meal_break_threshold_hours.trim() || Number.isNaN(mealBreakThreshold) || mealBreakThreshold <= 0)) {
      setSaveError('Meal break alert hours must be greater than 0')
      return
    }
    if ((!editTarget || resetPinMode) && !/^\d{4}$/.test(form.pin)) {
      setSaveError('PIN must be 4 digits')
      return
    }
    setSaving(true)
    setSaveError(null)
    try {
      if (editTarget) {
        const res = await fetch('/api/employees', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: editTarget.id,
            ...form,
            name,
            primary_department: form.schedule_departments[0] ?? form.primary_department,
            guaranteed_hourly: form.guaranteed_enabled ? form.guaranteed_hourly : '',
            tip_pool_hourly_rate: form.tip_cap_enabled ? form.tip_pool_hourly_rate : '',
            meal_break_threshold_hours: form.meal_break_alert_enabled ? form.meal_break_threshold_hours : null,
            pin: resetPinMode ? form.pin : '',
            login_enabled: form.login_enabled === 'enabled',
          }),
        })
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        if (!res.ok) { setSaveError(data.error ?? 'Failed to update employee'); return }
      } else {
        const res = await fetch('/api/employees', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...form,
            name,
            primary_department: form.schedule_departments[0] ?? form.primary_department,
            guaranteed_hourly: form.guaranteed_enabled ? form.guaranteed_hourly : '',
            tip_pool_hourly_rate: form.tip_cap_enabled ? form.tip_pool_hourly_rate : '',
            meal_break_threshold_hours: form.meal_break_alert_enabled ? form.meal_break_threshold_hours : null,
            login_enabled: form.login_enabled === 'enabled',
          }),
        })
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        if (!res.ok) { setSaveError(data.error ?? 'Failed to create employee'); return }
      }
      await load()
      setDialogOpen(false)
    } finally {
      setSaving(false)
    }
  }

  const handleArchive = async (emp: Employee) => {
    if (!confirm(`Archive ${emp.name}? Financial history will be kept.`)) return
    setArchivingId(emp.id)
    setSaveError(null)
    setNotice(null)
    try {
      const response = await fetch(`/api/employees?id=${encodeURIComponent(emp.id)}`, { method: 'DELETE' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'Failed to archive employee')
      setNotice(`${emp.name} was archived. Their profile is available under Archived.`)
      await load()
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Failed to archive employee')
    } finally {
      setArchivingId(null)
    }
  }

  const handleReactivate = async () => {
    if (!reactivateTarget || !/^\d{4}$/.test(reactivatePin)) return
    setReactivating(true)
    setReactivateError(null)
    setSaveError(null)
    setNotice(null)
    try {
      const response = await fetch('/api/employees', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reactivate', id: reactivateTarget.id, pin: reactivatePin }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'Failed to reactivate employee')
      setNotice(`${reactivateTarget.name} is active again. App login is off; enable it in Edit Employee if needed.`)
      setReactivateTarget(null)
      setStatus('active')
      await load()
    } catch (error) {
      setReactivateError(error instanceof Error ? error.message : 'Failed to reactivate employee')
    } finally {
      setReactivating(false)
    }
  }

  const filtered = employees.filter(employee => {
    const statusMatches = status === 'all' || (status === 'active' ? employee.is_active : !employee.is_active)
    const query = search.trim().toLowerCase()
    const searchMatches = !query || [employee.name, employee.email, employee.phone].some(value => value?.toLowerCase().includes(query))
    const roleMatches = filterRole === 'all' || employee.role === filterRole
    const departmentMatches = filterDepartment === 'all' || getEmployeeScheduleDepartments(employee).includes(filterDepartment)
    return statusMatches && searchMatches && roleMatches && departmentMatches
  })
  const sorted = [...filtered].sort((a, b) => {
    switch (sortBy) {
      case 'name_desc':
        return b.name.localeCompare(a.name)
      case 'role':
        return getRoleLabel(a.role, roleDefinitions).localeCompare(getRoleLabel(b.role, roleDefinitions)) || a.name.localeCompare(b.name)
      case 'birthday': {
        const aValue = a.birth_date ?? '9999-12-31'
        const bValue = b.birth_date ?? '9999-12-31'
        return aValue.localeCompare(bValue) || a.name.localeCompare(b.name)
      }
      case 'newest':
        return b.created_at.localeCompare(a.created_at)
      case 'name_asc':
      default:
        return a.name.localeCompare(b.name)
    }
  })
  const canSaveEmployee = Boolean(getFullName(form)) &&
    (!editTarget || !resetPinMode || /^\d{4}$/.test(form.pin)) &&
    (Boolean(editTarget) || /^\d{4}$/.test(form.pin)) &&
    Boolean(form.role) &&
    form.schedule_departments.length > 0 &&
    Boolean(form.payment_method) &&
    (!form.tip_cap_enabled || Boolean(form.tip_pool_hourly_rate.trim())) &&
    (!form.guaranteed_enabled || Boolean(form.guaranteed_hourly.trim())) &&
    (!form.meal_break_alert_enabled || (Boolean(form.meal_break_threshold_hours.trim()) && Number(form.meal_break_threshold_hours) > 0))

  const toggleScheduleDepartment = (department: string) => {
    setForm(currentForm => {
      const hasDepartment = currentForm.schedule_departments.includes(department)
      const nextDepartments = hasDepartment
        ? currentForm.schedule_departments.filter(item => item !== department)
        : [...currentForm.schedule_departments, department]
      const normalizedDepartments = nextDepartments.length > 0 ? nextDepartments : currentForm.schedule_departments
      return {
        ...currentForm,
        schedule_departments: normalizedDepartments,
        primary_department: normalizedDepartments[0] ?? currentForm.primary_department,
        tip_eligible: currentForm.tip_eligible || (!hasDepartment && department === 'server'),
      }
    })
  }

  const showTipEligibilityWarning = form.tip_eligible && hasNonServerDepartment(form.schedule_departments)

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" aria-label="Employee status">
          {(['active', 'archived', 'all'] as const).map(value => (
            <Button key={value} variant={status === value ? 'default' : 'outline'} size="sm"
              aria-pressed={status === value} onClick={() => setStatus(value)}>
              {value === 'active' ? 'Active' : value === 'archived' ? 'Archived' : 'All'}
              {' '}({employees.filter(employee => value === 'all' || (value === 'active' ? employee.is_active : !employee.is_active)).length})
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <Input className="w-56" aria-label="Search employees" placeholder="Search name, email, phone" value={search} onChange={event => setSearch(event.target.value)} />
          <Select value={filterDepartment} onValueChange={(v: string | null) => v && setFilterDepartment(v)}>
            <SelectTrigger className="w-36">
              <span className={filterDepartment === 'all' ? 'text-muted-foreground' : ''}>
                {filterDepartment === 'all'
                  ? 'All Dept.'
                  : departmentDefinitions.find(department => department.key === filterDepartment)?.label ?? filterDepartment}
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Departments</SelectItem>
              {departmentDefinitions.map(department => (
                <SelectItem key={department.key} value={department.key}>{department.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={filterRole} onValueChange={(v: string | null) => v && setFilterRole(v)}>
            <SelectTrigger className="w-36">
              <span className={filterRole === 'all' ? 'text-muted-foreground' : ''}>
                {filterRole === 'all' ? 'All Roles' : getRoleLabel(filterRole, roleDefinitions)}
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Roles</SelectItem>
              {roleDefinitions.map(r => (
                <SelectItem key={r.key} value={r.key}>{r.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={sortBy} onValueChange={(v: string | null) => v && setSortBy(v as SortOption)}>
            <SelectTrigger className="w-40">
              <span>
                {sortBy === 'name_asc' && 'Name A-Z'}
                {sortBy === 'name_desc' && 'Name Z-A'}
                {sortBy === 'role' && 'Role'}
                {sortBy === 'birthday' && 'Birthday'}
                {sortBy === 'newest' && 'Newest'}
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="name_asc">Name A-Z</SelectItem>
              <SelectItem value="name_desc">Name Z-A</SelectItem>
              <SelectItem value="role">Role</SelectItem>
              <SelectItem value="birthday">Birthday</SelectItem>
              <SelectItem value="newest">Newest</SelectItem>
            </SelectContent>
          </Select>
          <Button onClick={openAdd}>
            <Plus className="w-4 h-4 mr-2" /> Add Employee
          </Button>
        </div>
      </div>

      {notice && <p role="status" className="mb-4 rounded-md border bg-muted px-3 py-2 text-sm">{notice}</p>}
      {saveError && !dialogOpen && <p role="alert" className="mb-4 text-sm text-red-600">{saveError}</p>}
      {status === 'archived' && <p className="mb-4 text-sm text-muted-foreground">Review archived employee profiles or reactivate them with their saved settings.</p>}

      {loading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        <Table className="min-w-[1000px] table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead className="w-32">Name</TableHead>
              <TableHead className="w-24">Role</TableHead>
              <TableHead className="w-28">Phone</TableHead>
              <TableHead className="w-36">Email</TableHead>
              <TableHead className="w-24">Hourly</TableHead>
              <TableHead className="w-28">Guaranteed</TableHead>
              <TableHead className="w-24">Tip Cap</TableHead>
              <TableHead className="w-20">Tips</TableHead>
              <TableHead className="w-20">Payroll</TableHead>
              <TableHead className="w-28">Birthday</TableHead>
              <TableHead className="w-40 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map(emp => (
                <TableRow key={emp.id}>
                  <TableCell className="font-medium">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate">{emp.name}</span>
                      {isBirthdayToday(emp.birth_date) && (
                        <Gift className="w-4 h-4 shrink-0 text-pink-500" />
                      )}
                    </span>
                    {!emp.is_active && <Badge variant="outline" className="mt-1">Archived</Badge>}
                  </TableCell>
                  <TableCell>
                    <span className="rounded-full px-2 py-0.5 text-xs font-medium" style={getRoleColorTheme(emp.role, roleDefinitions).badgeStyle}>
                      {getRoleLabel(emp.role, roleDefinitions)}
                    </span>
                  </TableCell>
                  <TableCell className="truncate">{emp.phone ?? '—'}</TableCell>
                  <TableCell className="truncate text-xs text-muted-foreground">{emp.email ?? '—'}</TableCell>
                  <TableCell>{formatPay(emp.hourly_wage)}</TableCell>
                  <TableCell>{emp.guaranteed_hourly !== null ? `${formatPay(emp.guaranteed_hourly)} on` : 'Off'}</TableCell>
                  <TableCell>{emp.tip_pool_hourly_rate !== null ? `${formatPay(emp.tip_pool_hourly_rate)} on` : 'Off'}</TableCell>
                  <TableCell>
                    <span className="inline-flex items-center gap-1.5">
                      <Badge variant={emp.tip_eligible ? 'default' : 'outline'}>
                        {emp.tip_eligible ? 'Eligible' : 'Off'}
                      </Badge>
                      {emp.tip_eligible && hasNonServerDepartment(getEmployeeScheduleDepartments(emp)) && (
                        <AlertTriangle className="size-3.5 text-amber-500" aria-label="Non-server department selected" />
                      )}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={emp.payment_method ? 'outline' : 'destructive'}>
                      {getPaymentMethodLabel(emp.payment_method)}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {emp.birth_date ? format(new Date(emp.birth_date + 'T00:00:00'), 'MMM d, yyyy') : '—'}
                  </TableCell>
                  <TableCell className="w-40 pr-2">
                    <div className="flex justify-end gap-1">
                      <Button size="icon-sm" variant="ghost" className="h-7 w-7" onClick={() => openEdit(emp)} title={emp.is_active ? 'Edit employee' : 'View archived profile'} aria-label={`${emp.is_active ? 'Edit' : 'View profile for'} ${emp.name}`}>
                        {emp.is_active ? <Pencil className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </Button>
                      {emp.is_active ? <Button size="icon-sm" variant="ghost" className="h-7 w-7 text-red-500 hover:text-red-700" disabled={archivingId !== null} onClick={() => handleArchive(emp)} title="Archive employee" aria-label={`Archive ${emp.name}`}>
                        <Archive className="w-4 h-4" />
                      </Button> : <Button size="sm" variant="outline" onClick={() => { setReactivateTarget(emp); setReactivatePin(emp.pin_code ?? ''); setReactivateError(null) }}>
                        <ArchiveRestore className="w-4 h-4" /> Reactivate
                      </Button>}
                    </div>
                  </TableCell>
                </TableRow>
            ))}
            {sorted.length === 0 && (
              <TableRow>
                <TableCell colSpan={11} className="text-center text-muted-foreground py-8">
                  No employees found
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      )}

      <Dialog open={dialogOpen} onOpenChange={v => { if (!v) { setDialogOpen(false); setDepartmentDropdownOpen(false) } }}>
        <DialogContent className="flex max-h-[94vh] w-[calc(100vw-1.5rem)] !max-w-6xl flex-col overflow-hidden p-6">
          <DialogHeader>
            <DialogTitle>{viewingArchived ? 'Archived Employee Profile' : editTarget ? 'Edit Employee' : 'Add Employee'}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 overflow-y-auto pr-1">
            {viewingArchived && <p className="text-sm text-muted-foreground">This profile is archived. Reactivate the employee from the Archived list to make changes.</p>}
            <fieldset disabled={viewingArchived} className="min-w-0 space-y-4">
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <Label>First Name *</Label>
                <Input value={form.first_name} onChange={e => setForm(f => ({ ...f, first_name: e.target.value }))} placeholder="First name" />
              </div>
              <div>
                <Label>Last Name</Label>
                <Input value={form.last_name} onChange={e => setForm(f => ({ ...f, last_name: e.target.value }))} placeholder="Last name" />
              </div>
              <div>
                <Label>Phone Number</Label>
                <Input value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="(555) 000-0000" />
              </div>
              <div>
                <Label>Email</Label>
                <Input type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} placeholder="name@email.com" />
              </div>
              <div>
                <Label>Birthday</Label>
                <Input type="date" value={form.birth_date} onChange={e => setForm(f => ({ ...f, birth_date: e.target.value }))} />
              </div>
              <div className="md:col-span-2">
                <Label>Address</Label>
                <Input value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} placeholder="Street, city, state" />
              </div>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <div className="relative">
                <Label>Department *</Label>
                <button
                  type="button"
                  className="flex h-8 w-full items-center justify-between gap-2 rounded-lg border border-input bg-transparent px-2.5 py-1 text-left text-sm"
                  onClick={() => setDepartmentDropdownOpen(open => !open)}
                >
                  <span className={form.schedule_departments.length === 0 ? 'text-muted-foreground' : ''}>
                    {getDepartmentSummary(form.schedule_departments, departmentDefinitions)}
                  </span>
                  <ChevronDown className="size-4 text-muted-foreground" />
                </button>
                {departmentDropdownOpen && (
                  <div className="absolute z-50 mt-1 w-full rounded-lg border bg-popover p-1.5 text-sm shadow-md">
                    {departmentDefinitions.map(definition => {
                      const checked = form.schedule_departments.includes(definition.key)
                      return (
                        <button
                          key={definition.key}
                          type="button"
                          onClick={() => toggleScheduleDepartment(definition.key)}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted"
                        >
                          <span className={`flex size-4 items-center justify-center rounded border ${
                            checked ? 'border-slate-950 bg-slate-950 text-white' : 'border-slate-300 text-transparent'
                          }`}>
                            <Check className="size-3" />
                          </span>
                          <span>{definition.label}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
              <div>
                <Label>Role *</Label>
                <Select value={form.role || undefined} onValueChange={(v: string | null) => v && setForm(f => ({ ...f, role: v as EmployeeRole }))}>
                  <SelectTrigger className="w-full">
                    <span className={form.role ? '' : 'text-muted-foreground'}>{form.role ? getRoleLabel(form.role, roleDefinitions) : 'Select role'}</span>
                  </SelectTrigger>
                  <SelectContent>
                    {roleDefinitions.map(r => (
                      <SelectItem key={r.key} value={r.key}>{r.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-end">
                <Button
                  type="button"
                  className="w-full justify-between"
                  variant="outline"
                  aria-expanded={payrollOpen || viewingArchived}
                  aria-controls="staff-payroll"
                  onClick={() => setPayrollOpen(open => !open)}
                >
                  Payroll Settings{!form.payment_method && ' *'}
                  <ChevronDown className={payrollOpen ? 'rotate-180' : ''} />
                </Button>
              </div>
            </div>
            {(!form.payment_method || (form.tip_cap_enabled && !form.tip_pool_hourly_rate.trim()) ||
              (form.guaranteed_enabled && !form.guaranteed_hourly.trim())) && !payrollOpen && (
              <p className="text-sm text-amber-800">Complete the required fields in Payroll Settings.</p>
            )}
            <section id="staff-payroll" hidden={!payrollOpen && !viewingArchived} className="space-y-3 rounded-lg border bg-slate-50 p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label>Paid By *</Label>
                  <Select value={form.payment_method || undefined} onValueChange={(v: string | null) => v && setForm(f => ({ ...f, payment_method: v as PaymentMethod }))}>
                    <SelectTrigger className="w-full">
                      <span className={form.payment_method ? '' : 'text-muted-foreground'}>{getPaymentMethodLabel(form.payment_method || null)}</span>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="cash">Cash</SelectItem>
                      <SelectItem value="check">Check</SelectItem>
                      <SelectItem value="ach">ACH</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Hourly Wage</Label>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-medium text-muted-foreground">$</span>
                    <Input
                      className="pl-7"
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.hourly_wage}
                      onChange={e => setForm(f => ({ ...f, hourly_wage: e.target.value }))}
                      placeholder="0.00"
                    />
                  </div>
                </div>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <ToggleRow
                  checked={form.tip_eligible}
                  onCheckedChange={checked => setForm(f => ({ ...f, tip_eligible: checked }))}
                  label="Tip Eligible"
                  description="Allows tip distribution only for qualifying clocked-in departments."
                >
                  {showTipEligibilityWarning && (
                    <div className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                      <span>Non-server departments are selected. Only Server clock-ins qualify for tip distribution.</span>
                    </div>
                  )}
                </ToggleRow>

                <ToggleRow
                  checked={form.tip_cap_enabled}
                  onCheckedChange={checked => setForm(f => ({ ...f, tip_cap_enabled: checked, tip_pool_hourly_rate: checked ? f.tip_pool_hourly_rate : '' }))}
                  label="Tip Cap"
                  description="Cap tip payout per hour."
                >
                  <Label>Dollar Amount *</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.tip_pool_hourly_rate}
                    onChange={e => setForm(f => ({ ...f, tip_pool_hourly_rate: e.target.value }))}
                    placeholder="0.00"
                  />
                </ToggleRow>

                <ToggleRow
                  checked={form.guaranteed_enabled}
                  onCheckedChange={checked => setForm(f => ({ ...f, guaranteed_enabled: checked, guaranteed_hourly: checked ? f.guaranteed_hourly : '' }))}
                  label="Guaranteed Pay"
                  description="Minimum hourly target."
                >
                  <Label>Dollar Amount *</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.guaranteed_hourly}
                    onChange={e => setForm(f => ({ ...f, guaranteed_hourly: e.target.value }))}
                    placeholder="0.00"
                  />
                </ToggleRow>

                <ToggleRow
                  checked={form.commission_enabled}
                  onCheckedChange={checked => setForm(f => ({ ...f, commission_enabled: checked, commission_note: checked ? f.commission_note : '' }))}
                  label="Commission"
                  description="Optional commission tracking."
                >
                  <Label>Commission Note</Label>
                  <Input
                    value={form.commission_note}
                    onChange={e => setForm(f => ({ ...f, commission_note: e.target.value }))}
                    placeholder="Optional commission detail"
                  />
                </ToggleRow>
              </div>

            </section>
            <div>
              <ToggleRow
                checked={form.meal_break_alert_enabled}
                onCheckedChange={checked => setForm(f => ({ ...f, meal_break_alert_enabled: checked }))}
                label="Meal Break Alert"
                description="Per-day warning in clock and wage reports when a shift reaches this length without a 30 minute meal break."
              >
                <Label>Alert Hours</Label>
                <Input
                  type="number"
                  step="0.25"
                  min="0.25"
                  value={form.meal_break_threshold_hours}
                  onChange={e => setForm(f => ({ ...f, meal_break_threshold_hours: e.target.value }))}
                  placeholder="7.5"
                />
              </ToggleRow>
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between gap-3">
                <Label>PIN</Label>
                <div className="flex items-center gap-2">
                  {editTarget && !resetPinMode && (
                    <Button type="button" variant="outline" size="sm" onClick={() => { setResetPinMode(true); setForm(f => ({ ...f, pin: '' })) }}>
                      Reset PIN
                    </Button>
                  )}
                </div>
              </div>
              {editTarget && !resetPinMode ? (
                <div className={`rounded-lg border bg-slate-50 px-3 py-2 text-sm text-slate-700 ${
                  editTarget.pin_code ? 'font-mono tracking-widest' : ''
                }`}>
                  {editTarget.pin_code ? editTarget.pin_code : 'PIN was saved before visible PIN tracking. Reset PIN to make it visible here.'}
                </div>
              ) : (
                <Input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={form.pin}
                  onChange={e => setForm(f => ({ ...f, pin: e.target.value.replace(/\D/g, '').slice(0, 4) }))}
                  placeholder="1234"
                  className="font-mono text-center tracking-widest"
                />
              )}
            </div>
            </fieldset>
            {dialogOpen && editTarget && (
              <StaffLegalDocuments key={editTarget.id} employeeId={editTarget.id}>
                {!viewingArchived && (
                  <SendLegalDocuments
                    employeeId={editTarget.id}
                    name={editTarget.name}
                    email={editTarget.email?.trim() ?? ''}
                    unsaved={form.email.trim() !== (editTarget.email?.trim() ?? '') ||
                      form.schedule_departments.join(',') !== getEmployeeScheduleDepartments(editTarget).join(',')}
                  />
                )}
              </StaffLegalDocuments>
            )}
            {editTarget && onboardingProfile && (onboardingProfile.application_case_id || onboardingProfile.documents.length > 0) && <div className="rounded-lg border bg-slate-50 p-3 text-sm"><p className="font-medium">Onboarding records</p>{onboardingProfile.application_case_id && <a className="text-blue-700 underline" target="_blank" rel="noreferrer" href={`/api/onboarding/file?application_case_id=${onboardingProfile.application_case_id}`}>Open initial application PDF</a>}<div className="mt-1 flex flex-wrap gap-3">{onboardingProfile.documents.map(doc => <a key={doc.id} className="text-xs text-blue-700 underline" target="_blank" rel="noreferrer" href={`/api/onboarding/file?document_id=${doc.id}`}>{doc.kind.toUpperCase()}: {doc.file_name}</a>)}</div></div>}
            {saveError && (
              <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">
                {saveError}
              </p>
            )}
            <div className="flex gap-2 pt-2">
              <Button variant="outline" className="flex-1" onClick={() => { setDialogOpen(false); setSaveError(null) }}>{viewingArchived ? 'Close' : 'Cancel'}</Button>
              {!viewingArchived && <Button
                className="flex-1"
                onClick={handleSave}
                disabled={saving || !canSaveEmployee}
              >
                {saving ? 'Saving…' : editTarget ? 'Save Changes' : 'Add Employee'}
              </Button>}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={reactivateTarget !== null} onOpenChange={open => { if (!open && !reactivating) setReactivateTarget(null) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Reactivate {reactivateTarget?.name}</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">Restore their saved role, departments, and pay settings. App login stays off until you enable it in Edit Employee.</p>
          <div className="space-y-2">
            <Label htmlFor="reactivate-pin">4-digit PIN</Label>
            <Input id="reactivate-pin" inputMode="numeric" autoComplete="off" maxLength={4} value={reactivatePin}
              disabled={reactivating} onChange={event => setReactivatePin(event.target.value.replace(/\D/g, '').slice(0, 4))} />
            <p className="text-xs text-muted-foreground">Confirm or replace their PIN. It must be different from every active employee’s PIN.</p>
          </div>
          {reactivateError && <p role="alert" className="text-sm text-red-600">{reactivateError}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={reactivating} onClick={() => setReactivateTarget(null)}>Cancel</Button>
            <Button disabled={reactivating || !/^\d{4}$/.test(reactivatePin)} onClick={handleReactivate}>{reactivating ? 'Reactivating…' : 'Reactivate Employee'}</Button>
          </div>
        </DialogContent>
      </Dialog>

    </div>
  )
}
