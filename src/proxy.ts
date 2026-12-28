import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { parseAppSessionValue, APP_SESSION_COOKIE } from '@/lib/appAuth'
import { isValidAdminSession, ADMIN_SESSION_COOKIE } from '@/lib/adminSession'

function getHomePathForRole(role: string) {
  return role === 'manager' ? '/admin' : '/schedule'
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  // The development preview only serves synthetic closeouts. Do not use any connected API.
  if (process.env.VERCEL_GIT_COMMIT_REF === 'dev/restaurant-eod' || process.env.EOD_DEMO_ONLY === '1') {
    if (pathname.startsWith('/api/')) return new NextResponse(null, {status:403})
    if (pathname === '/eod-test' || ['/forms/i9.pdf','/forms/w4-2026.pdf'].includes(pathname))return NextResponse.next()
    return NextResponse.redirect(new URL('/eod-test',request.url))
  }
  if (pathname.startsWith('/api/')) return NextResponse.next()
  const session = parseAppSessionValue(request.cookies.get(APP_SESSION_COOKIE)?.value)
  const hasAdminSession = isValidAdminSession(request.cookies.get(ADMIN_SESSION_COOKIE)?.value)

  if (pathname.startsWith('/onboarding/')) return NextResponse.next()

  if (pathname === '/login') {
    if (!session && !hasAdminSession) return NextResponse.next()
    return NextResponse.redirect(new URL(session ? getHomePathForRole(session.role) : '/admin', request.url))
  }

  if (session || hasAdminSession) {
    return NextResponse.next()
  }

  const loginUrl = new URL('/login', request.url)
  loginUrl.searchParams.set('next', pathname)
  return NextResponse.redirect(loginUrl)
}

export const config = {
  matcher: [
    '/',
    '/api/:path*',
    '/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
}
