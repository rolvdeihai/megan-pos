// Who is calling an API route: the owner, or a staff member of that owner.
// Permissions are always re-read from the database, never trusted from the cookie.
import type { NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { ownerCookiePayload, staffCookiePayload } from '@/lib/session';
import { getEmployeePermissionsForAuth } from '@/lib/rbac-server';
import { hasPermission, type PermissionCode } from '@/lib/permissions';

export type Actor = {
  ownerId: string;
  employeeId: string | null;
  isOwner: boolean;
};

async function ownerIsActive(ownerId: string): Promise<boolean> {
  const { data } = await supabaseAdmin.from('users').select('is_active').eq('id', ownerId).maybeSingle();
  return Boolean(data) && data!.is_active !== false;
}

export async function getActor(request: NextRequest): Promise<Actor | null> {
  const actor = await getActorUnchecked(request);
  if (!actor) return null;
  return (await ownerIsActive(actor.ownerId)) ? actor : null;
}

async function getActorUnchecked(request: NextRequest): Promise<Actor | null> {
  const ownerCookie = request.cookies.get('megan_pos_auth');
  if (ownerCookie?.value) {
    const authData = (await ownerCookiePayload(ownerCookie.value));
    if (authData?.userId) return { ownerId: authData.userId, employeeId: null, isOwner: true };
  }
  const staffCookie = request.cookies.get('megan_pos_staff');
  if (staffCookie?.value) {
    const authData = (await staffCookiePayload(staffCookie.value));
    if (authData?.originalUserId && authData.userId) {
      return { ownerId: authData.originalUserId, employeeId: authData.userId, isOwner: false };
    }
  }
  return null;
}

/** Same as getActor, for server actions and server components (no request object). */
export async function getActorFromCookies(): Promise<Actor | null> {
  const store = await cookies();
  let actor: Actor | null = null;
  const owner = await ownerCookiePayload(store.get('megan_pos_auth')?.value);
  if (owner?.userId) actor = { ownerId: owner.userId, employeeId: null, isOwner: true };
  else {
    const staff = await staffCookiePayload(store.get('megan_pos_staff')?.value);
    if (staff?.originalUserId && staff.userId) {
      actor = { ownerId: staff.originalUserId, employeeId: staff.userId, isOwner: false };
    }
  }
  if (!actor) return null;
  return (await ownerIsActive(actor.ownerId)) ? actor : null;
}

/** Resolve the actor and check one permission. Owners pass every check. */
export async function getActorWithPermission(
  request: NextRequest,
  permission: PermissionCode
): Promise<Actor | null> {
  const actor = await getActor(request);
  if (!actor) return null;
  if (actor.isOwner) return actor;

  const { data: employee } = await supabaseAdmin
    .from('employees')
    .select('id, user_id, role, role_id, is_active')
    .eq('id', actor.employeeId)
    .maybeSingle();

  if (!employee || !employee.is_active || employee.user_id !== actor.ownerId) return null;

  const permissions = await getEmployeePermissionsForAuth({
    role_id: employee.role_id ?? null,
    role: employee.role ?? null,
  });
  return hasPermission(permissions, permission) ? actor : null;
}
