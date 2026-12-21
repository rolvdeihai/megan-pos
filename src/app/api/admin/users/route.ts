// Admin → Pengguna: JetNote owner accounts. Never returns password_hash.
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { dbError, readJson, requireAdmin } from '@/lib/admin';
import { clampInt, cleanText } from '@/lib/program/config';

const COLUMNS =
  'id, email, full_name, phone, restaurant_name, restaurant_slug, subscription_tier, subscription_end_date, role, is_active, is_verified, created_at';
const PAGE_SIZE = 25;

export async function GET(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const params = request.nextUrl.searchParams;
  const q = cleanText(params.get('q'), 80).replace(/[%,()]/g, ' ');
  const role = params.get('role') || '';
  const active = params.get('active') || '';
  const page = clampInt(params.get('page'), 1, 10000, 1);

  let query = supabaseAdmin
    .from('users')
    .select(COLUMNS, { count: 'exact' })
    .order('created_at', { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (q) query = query.or(`email.ilike.%${q}%,full_name.ilike.%${q}%,restaurant_name.ilike.%${q}%,restaurant_slug.ilike.%${q}%`);
  if (role === 'admin' || role === 'user') query = query.eq('role', role);
  if (active === 'yes') query = query.eq('is_active', true);
  if (active === 'no') query = query.eq('is_active', false);

  const { data, error, count } = await query;
  if (error) return dbError(error);
  return NextResponse.json({ users: data || [], total: count || 0, page, pageSize: PAGE_SIZE });
}

/** PATCH { id, full_name?, role?, is_active? } */
export async function PATCH(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request);
  const id = typeof body?.id === 'string' ? body.id : '';
  if (!body || !id) return NextResponse.json({ error: 'id diperlukan' }, { status: 400 });

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if ('full_name' in body) update.full_name = cleanText(body.full_name, 120);
  if ('role' in body) {
    if (!['admin', 'user'].includes(String(body.role))) return NextResponse.json({ error: 'Role tidak dikenal' }, { status: 400 });
    update.role = body.role;
  }
  if ('is_active' in body) update.is_active = Boolean(body.is_active);

  // An admin cannot lock themselves out
  if (id === admin.id && (update.role === 'user' || update.is_active === false)) {
    return NextResponse.json({ error: 'Anda tidak bisa menurunkan atau menonaktifkan akun Anda sendiri.' }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin.from('users').update(update).eq('id', id).select(COLUMNS).maybeSingle();
  if (error) return dbError(error);
  if (!data) return NextResponse.json({ error: 'Pengguna tidak ditemukan' }, { status: 404 });
  return NextResponse.json({ user: data });
}
