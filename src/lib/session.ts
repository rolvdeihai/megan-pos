// Signed login sessions. The two session cookies hold a JWT signed with a
// server secret, so they can't be edited or forged in the browser. Works in
// the Edge runtime (middleware) and in Node API routes.
import { SignJWT, jwtVerify } from 'jose';

export const OWNER_COOKIE = 'megan_pos_auth';
export const STAFF_COOKIE = 'megan_pos_staff';
export const SESSION_MAX_AGE = 60 * 60 * 24 * 7; // 7 hari

export type OwnerSession = {
  typ: 'owner';
  userId: string;
  email?: string;
};

export type StaffSession = {
  typ: 'staff';
  userId: string; // employee id
  originalUserId: string; // owner id
  restaurantSlug?: string | null;
  role?: string | null;
  roleId?: string | null;
  roleName?: string | null;
  // Snapshot at login, used only for page routing in middleware. API routes
  // re-read permissions from the database.
  permissions?: string[];
};

export type Session = OwnerSession | StaffSession;

function sessionKey(): Uint8Array {
  // AUTH_SECRET is preferred. Without it, fall back to the service role key,
  // which is already a server-only secret, so sessions stay unforgeable.
  const secret = process.env.AUTH_SECRET || (process.env.SUPABASE_SERVICE_ROLE_KEY ? `${process.env.SUPABASE_SERVICE_ROLE_KEY}:megan-pos-session` : '');
  if (!secret) throw new Error('AUTH_SECRET (or SUPABASE_SERVICE_ROLE_KEY) must be set to sign sessions');
  return new TextEncoder().encode(secret);
}

export async function signSession(session: Session): Promise<string> {
  return new SignJWT({ ...session })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE}s`)
    .setAudience('megan-pos-session')
    .sign(sessionKey());
}

export async function verifySession(token: string | undefined | null): Promise<Session | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, sessionKey(), {
      algorithms: ['HS256'],
      audience: 'megan-pos-session',
    });
    if (payload.typ === 'owner' && typeof payload.userId === 'string') {
      return payload as unknown as OwnerSession;
    }
    if (payload.typ === 'staff' && typeof payload.userId === 'string' && typeof payload.originalUserId === 'string') {
      return payload as unknown as StaffSession;
    }
    return null;
  } catch {
    // expired, tampered, or an old unsigned JSON cookie
    return null;
  }
}

export const sessionCookieOptions = {
  httpOnly: true,
  path: '/',
  maxAge: SESSION_MAX_AGE,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
};

type CookieReader = { get(name: string): { value: string } | undefined };

export async function readOwnerSession(cookies: CookieReader): Promise<OwnerSession | null> {
  const session = await verifySession(cookies.get(OWNER_COOKIE)?.value);
  return session?.typ === 'owner' ? session : null;
}

export async function readStaffSession(cookies: CookieReader): Promise<StaffSession | null> {
  const session = await verifySession(cookies.get(STAFF_COOKIE)?.value);
  return session?.typ === 'staff' ? session : null;
}

/** Owner session first (matches the old behaviour), then staff. */
export async function readSession(cookies: CookieReader): Promise<Session | null> {
  return (await readOwnerSession(cookies)) || (await readStaffSession(cookies));
}

// ---------------------------------------------------------------------------
// Supabase access token for the browser client. Signed with the project's
// legacy JWT secret so PostgREST/Realtime accept it as role "authenticated";
// RLS policies read owner_id / employee_id / permissions from its claims.
// ---------------------------------------------------------------------------
export const SUPABASE_TOKEN_TTL = 60 * 60; // 1 jam

export async function signSupabaseToken(claims: {
  ownerId: string;
  employeeId: string | null;
  userType: 'owner' | 'staff';
  permissions: string[];
}): Promise<{ token: string; expiresAt: number }> {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret) throw new Error('SUPABASE_JWT_SECRET is not set');
  const expiresAt = Math.floor(Date.now() / 1000) + SUPABASE_TOKEN_TTL;
  const token = await new SignJWT({
    role: 'authenticated',
    owner_id: claims.ownerId,
    employee_id: claims.employeeId,
    user_type: claims.userType,
    permissions: claims.permissions,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.employeeId || claims.ownerId)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(new TextEncoder().encode(secret));
  return { token, expiresAt };
}

// Drop-in replacements for the old `parseJsonCookie(cookie.value)` reads.
// Each accepts only its own session type: a staff token placed in the owner
// cookie is rejected.
export type CookiePayload = {
  userId?: string;
  originalUserId?: string;
  email?: string;
  role?: string | null;
  roleId?: string | null;
  roleName?: string | null;
  restaurantSlug?: string | null;
  permissions?: string[];
};

export async function ownerCookiePayload(value: string | undefined | null): Promise<CookiePayload | null> {
  const session = await verifySession(value);
  return session?.typ === 'owner' ? session : null;
}

export async function staffCookiePayload(value: string | undefined | null): Promise<CookiePayload | null> {
  const session = await verifySession(value);
  return session?.typ === 'staff' ? session : null;
}
