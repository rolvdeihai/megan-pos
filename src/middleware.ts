import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getLegacyRolePermissions, getRequiredPermissionForPath, hasPermission } from '@/lib/permissions';
import { OWNER_COOKIE, STAFF_COOKIE, readOwnerSession, readStaffSession } from '@/lib/session';

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // Sessions are signed JWTs; anything that fails verification (tampered,
  // expired, or an old unsigned cookie) counts as logged out and is cleared.
  const ownerSession = await readOwnerSession(request.cookies);
  const staffSession = ownerSession ? null : await readStaffSession(request.cookies);
  const hasValidOwnerSession = Boolean(ownerSession);
  const hasInvalidOwnerCookie = Boolean(request.cookies.get(OWNER_COOKIE)?.value) && !hasValidOwnerSession;
  const hasInvalidStaffCookie = Boolean(request.cookies.get(STAFF_COOKIE)?.value) && !staffSession && !hasValidOwnerSession;

  const withCookieCleanup = (response: NextResponse) => {
    if (hasInvalidOwnerCookie) {
      response.cookies.delete(OWNER_COOKIE);
    }
    if (hasInvalidStaffCookie) {
      response.cookies.delete(STAFF_COOKIE);
    }
    return response;
  };

  // Public paths yang tidak perlu auth
  const publicPaths = [
    '/login',
    '/register',
    '/',
    '/api/auth/login',
    '/api/auth/logout',
    '/api/auth/me',
    '/api/auth/current',
    '/api/staff/login',
    '/api/staff/logout',
    '/api/staff/session',
  ];

  const isPublicPath = publicPaths.some((path) => pathname.startsWith(path));

  // Path staff login (misal: /resto-slug/staff-login)
  const staffLoginPath = /^\/[^\/]+\/staff-login$/;

  // Owner-only routes (non-dashboard)
  const ownerOnlyRoutes = ['/setup-restaurant', '/admin'];

  // Allow staff login page
  if (staffLoginPath.test(pathname)) {
    return NextResponse.next();
  }

  // Check dashboard routes (allow both owner and staff)
  if (pathname.startsWith('/dashboard')) {
    // Jika tidak ada sesi yang valid sama sekali
    if (!hasValidOwnerSession && !staffSession) {
      const loginUrl = new URL('/login', request.url);
      loginUrl.searchParams.set('redirect', pathname);
      return withCookieCleanup(NextResponse.redirect(loginUrl));
    }

    // Owner always has full access
    if (hasValidOwnerSession) {
      return withCookieCleanup(NextResponse.next());
    }

    // Staff permission check
    const requiredPermission = getRequiredPermissionForPath(pathname);
    if (!requiredPermission) {
      return withCookieCleanup(NextResponse.next());
    }

    const hasPermissionsField = Array.isArray(staffSession?.permissions) && (staffSession?.permissions?.length || 0) > 0;
    const staffPermissions = hasPermissionsField
      ? (staffSession?.permissions as string[])
      : getLegacyRolePermissions(staffSession?.role);
    if (hasPermission(staffPermissions, requiredPermission)) {
      return withCookieCleanup(NextResponse.next());
    }

    return withCookieCleanup(NextResponse.redirect(new URL('/dashboard', request.url)));
  }

  // Check owner-only routes (non-dashboard)
  const isOwnerOnlyRoute = ownerOnlyRoutes.some((route) => pathname.startsWith(route));

  if (isOwnerOnlyRoute) {
    if (!hasValidOwnerSession) {
      const loginUrl = new URL('/login', request.url);
      loginUrl.searchParams.set('redirect', pathname);
      return withCookieCleanup(NextResponse.redirect(loginUrl));
    }
  }

  // Untuk rute lain yang dilindungi (selain dashboard) hanya untuk owner
  if (!hasValidOwnerSession && !isPublicPath) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('redirect', pathname);
    return withCookieCleanup(NextResponse.redirect(loginUrl));
  }

  // Jika sudah login sebagai owner tapi akses login/register page
  if (hasValidOwnerSession && (pathname === '/login' || pathname === '/register')) {
    return withCookieCleanup(NextResponse.redirect(new URL('/dashboard', request.url)));
  }

  return withCookieCleanup(NextResponse.next());
}

// Matcher harus eksplisit
export const config = {
  matcher: [
    '/dashboard/:path*',
    '/setup-restaurant/:path*',
    '/admin',
    '/admin/:path*',
    '/products/:path*',
    '/orders/:path*',
    '/settings/:path*',
    '/login',
    '/register',
    '/:slug/staff-login',
  ],
};
