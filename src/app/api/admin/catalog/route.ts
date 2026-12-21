// Admin → Katalog: bazar, investor events, classes, communities (hand-curated).
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { dbError, readJson, requireAdmin } from '@/lib/admin';
import { CATALOG_TYPES, cleanText, cleanUrl } from '@/lib/program/config';
import { catalogStatusFields } from '@/lib/program/server';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateOrNull = (v: unknown) => (typeof v === 'string' && DATE.test(v) ? v : null);

function fieldsFrom(body: Record<string, unknown>, partial: boolean): { fields: Record<string, unknown>; error?: string } {
  const f: Record<string, unknown> = {};
  const has = (k: string) => !partial || k in body;
  if (has('type')) {
    if (!(CATALOG_TYPES as readonly string[]).includes(String(body.type))) return { fields: f, error: 'Jenis tidak dikenal' };
    f.type = body.type;
  }
  if (has('title')) {
    f.title = cleanText(body.title, 200);
    if (!f.title) return { fields: f, error: 'Judul wajib diisi' };
  }
  if (has('url')) {
    f.url = cleanUrl(body.url);
    if (!f.url) return { fields: f, error: 'Link pendaftaran tidak valid' };
  }
  if (has('description')) f.description = cleanText(body.description, 1000) || null;
  if (has('category')) f.category = cleanText(body.category, 60) || 'general';
  if (has('location')) f.location = cleanText(body.location, 120) || null;
  if (has('provider')) f.provider = cleanText(body.provider, 120) || null;
  if (has('is_online')) f.is_online = Boolean(body.is_online);
  if (has('is_free')) f.is_free = body.is_free !== false;
  if (has('event_date')) f.event_date = dateOrNull(body.event_date);
  if (has('registration_deadline')) f.registration_deadline = dateOrNull(body.registration_deadline);
  return { fields: f };
}

export async function GET(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const status = request.nextUrl.searchParams.get('status') || 'fresh';
  const [{ data, error }, counts] = await Promise.all([
    supabaseAdmin
      .from('program_catalog')
      .select('*')
      .eq('status', ['fresh', 'expired', 'hidden'].includes(status) ? status : 'fresh')
      .order('event_date', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(500),
    Promise.all(
      ['fresh', 'expired', 'hidden'].map(async (s) => {
        const { count } = await supabaseAdmin.from('program_catalog').select('id', { count: 'exact', head: true }).eq('status', s);
        return [s, count || 0] as const;
      })
    ),
  ]);
  if (error) return dbError(error);
  return NextResponse.json({ items: data || [], counts: Object.fromEntries(counts) });
}

export async function POST(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: 'Data tidak valid' }, { status: 400 });
  const { fields, error: invalid } = fieldsFrom(body, false);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  const { data, error } = await supabaseAdmin
    .from('program_catalog')
    .insert({ ...fields, ...catalogStatusFields('fresh') })
    .select('*')
    .single();
  if (error) {
    if (error.code === '23505') return NextResponse.json({ error: 'Link ini sudah ada di katalog' }, { status: 409 });
    return dbError(error);
  }
  return NextResponse.json({ item: data });
}

/** PATCH { id, ...fields } | { id, status: 'fresh'|'expired'|'hidden' } */
export async function PATCH(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request);
  const id = typeof body?.id === 'string' ? body.id : '';
  if (!body || !id) return NextResponse.json({ error: 'id diperlukan' }, { status: 400 });

  const { fields, error: invalid } = fieldsFrom(body, true);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  const update: Record<string, unknown> = { ...fields, updated_at: new Date().toISOString() };
  if ('status' in body) {
    if (!['fresh', 'expired', 'hidden'].includes(String(body.status))) return NextResponse.json({ error: 'Status tidak dikenal' }, { status: 400 });
    Object.assign(update, catalogStatusFields(body.status as 'fresh' | 'expired' | 'hidden'));
  }
  const { data, error } = await supabaseAdmin.from('program_catalog').update(update).eq('id', id).select('*').maybeSingle();
  if (error) {
    if (error.code === '23505') return NextResponse.json({ error: 'Link ini sudah ada di katalog' }, { status: 409 });
    return dbError(error);
  }
  if (!data) return NextResponse.json({ error: 'Item tidak ditemukan' }, { status: 404 });
  return NextResponse.json({ item: data });
}

export async function DELETE(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const id = request.nextUrl.searchParams.get('id') || '';
  if (!id) return NextResponse.json({ error: 'id diperlukan' }, { status: 400 });
  const { error } = await supabaseAdmin.from('program_catalog').delete().eq('id', id);
  if (error) return dbError(error);
  return NextResponse.json({ ok: true });
}
