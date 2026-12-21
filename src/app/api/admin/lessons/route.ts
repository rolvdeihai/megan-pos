// Admin → Kelas: the drip lessons sent in rotation (sort_order).
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { dbError, readJson, requireAdmin } from '@/lib/admin';
import { clampInt, cleanText, cleanUrl } from '@/lib/program/config';

function fieldsFrom(body: Record<string, unknown>, partial: boolean): { fields: Record<string, unknown>; error?: string } {
  const f: Record<string, unknown> = {};
  const has = (k: string) => !partial || k in body;
  if (has('title')) {
    f.title = cleanText(body.title, 200);
    if (!f.title) return { fields: f, error: 'Judul wajib diisi' };
  }
  if (has('summary')) f.summary = cleanText(body.summary, 600) || null;
  if (has('body')) f.body = cleanText(body.body, 8000) || null;
  if (has('url')) {
    const raw = cleanText(body.url, 500);
    f.url = raw ? cleanUrl(raw) : null;
    if (raw && !f.url) return { fields: f, error: 'Link materi tidak valid' };
  }
  if ('is_active' in body) f.is_active = Boolean(body.is_active);
  if ('sort_order' in body) f.sort_order = clampInt(body.sort_order, 0, 100000, 0);
  return { fields: f };
}

export async function GET() {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const { data, error } = await supabaseAdmin.from('program_lessons').select('*').order('sort_order').order('created_at');
  if (error) return dbError(error);
  return NextResponse.json({ lessons: data || [] });
}

export async function POST(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: 'Data tidak valid' }, { status: 400 });
  const { fields, error: invalid } = fieldsFrom(body, false);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

  // New lessons go to the end of the rotation
  const { data: last } = await supabaseAdmin.from('program_lessons').select('sort_order').order('sort_order', { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await supabaseAdmin
    .from('program_lessons')
    .insert({ ...fields, sort_order: (last?.sort_order ?? -1) + 1 })
    .select('*')
    .single();
  if (error) return dbError(error);
  return NextResponse.json({ lesson: data });
}

export async function PATCH(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request);
  const id = typeof body?.id === 'string' ? body.id : '';
  if (!body || !id) return NextResponse.json({ error: 'id diperlukan' }, { status: 400 });
  const { fields, error: invalid } = fieldsFrom(body, true);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  const { data, error } = await supabaseAdmin
    .from('program_lessons')
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*')
    .maybeSingle();
  if (error) return dbError(error);
  if (!data) return NextResponse.json({ error: 'Kelas tidak ditemukan' }, { status: 404 });
  return NextResponse.json({ lesson: data });
}

export async function DELETE(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const id = request.nextUrl.searchParams.get('id') || '';
  if (!id) return NextResponse.json({ error: 'id diperlukan' }, { status: 400 });
  const { error } = await supabaseAdmin.from('program_lessons').delete().eq('id', id);
  if (error) return dbError(error);
  return NextResponse.json({ ok: true });
}
