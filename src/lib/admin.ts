// Admin guard for /api/admin/* and the /admin page. Admin = an owner account
// with users.role = 'admin' and is_active = true.
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { readOwnerSession } from '@/lib/session';

export type AdminUser = { id: string; email: string; full_name: string | null };

export async function getAdminUser(): Promise<AdminUser | null> {
  const session = await readOwnerSession(await cookies());
  if (!session) return null;
  const { data } = await supabaseAdmin
    .from('users')
    .select('id, email, full_name, role, is_active')
    .eq('id', session.userId)
    .maybeSingle();
  if (!data || data.role !== 'admin' || data.is_active === false) return null;
  return { id: data.id, email: data.email, full_name: data.full_name };
}

/** First line of every admin handler: `const admin = await requireAdmin(); if (admin instanceof NextResponse) return admin;` */
export async function requireAdmin(): Promise<AdminUser | NextResponse> {
  const session = await readOwnerSession(await cookies());
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const admin = await getAdminUser();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return admin;
}

export function dbError(error: { message?: string } | null, fallback = 'Database error') {
  console.error('[admin]', error);
  return NextResponse.json({ error: error?.message || fallback }, { status: 500 });
}

export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const body = await request.json().catch(() => null);
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}
