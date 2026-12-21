// One-click-safe unsubscribe: GET only shows a confirmation form (email link
// scanners prefetch GET links); POST does the change.
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const page = (title: string, body: string, status = 200) =>
  new NextResponse(
    `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>
<body style="font-family:Arial,sans-serif;background:#f1f5f9;margin:0;padding:40px 16px"><div style="max-width:440px;margin:0 auto;background:#fff;border-radius:16px;padding:28px;color:#0f172a">
<h1 style="font-size:20px;margin:0 0 12px">${title}</h1>${body}</div></body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  );

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token') || '';
  if (!UUID.test(token)) return page('Link tidak valid', '<p>Link berhenti langganan ini tidak valid.</p>', 400);
  return page(
    'Berhenti terima email harian?',
    `<p style="color:#475569;line-height:1.6">Anda tidak akan lagi menerima email harian Full Support Program (kelas dan info peluang). Balasan untuk permintaan Anda tetap dikirim. Anda bisa menyalakannya lagi dari area anggota.</p>
<form method="post"><input type="hidden" name="token" value="${token}"><button style="background:#dc2626;color:#fff;border:0;border-radius:10px;padding:11px 18px;font-weight:600;cursor:pointer">Ya, berhenti</button></form>`
  );
}

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const token = String(form?.get('token') || request.nextUrl.searchParams.get('token') || '');
  if (!UUID.test(token)) return page('Link tidak valid', '<p>Link berhenti langganan ini tidak valid.</p>', 400);
  const { data } = await supabaseAdmin
    .from('program_participants')
    .update({ email_opt_out: true, updated_at: new Date().toISOString() })
    .eq('unsubscribe_token', token)
    .select('id')
    .maybeSingle();
  if (!data) return page('Link tidak valid', '<p>Link berhenti langganan ini tidak valid.</p>', 404);
  return page('Sudah berhenti', '<p style="color:#475569;line-height:1.6">Anda tidak akan menerima email harian lagi. Untuk menyalakannya kembali, buka area anggota di dashboard JetNote.</p>');
}
