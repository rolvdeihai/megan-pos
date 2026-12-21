// Applications from the /full-support-program landing page.
import { NextRequest, NextResponse, after } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { appUrl } from '@/lib/email-transport';
import { SERVICE_LABELS, cleanText, clampInt, isEmail } from '@/lib/program/config';
import { button, paragraph, quote } from '@/lib/program/email-layout';
import { sendNotice } from '@/lib/program/emails';
import { ilikeExact, normalizeEmail, programAdminEmails } from '@/lib/program/server';

const ANSWER_FIELDS: Record<string, number> = { type: 60, stage: 60, omzet: 60, plan: 80, model: 1000, goal: 600 };

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Data tidak valid' }, { status: 400 });

  // Honeypot: real visitors never fill this hidden field
  if (cleanText(body.website, 100)) return NextResponse.json({ ok: true });

  const name = cleanText(body.name, 80);
  const businessName = cleanText(body.biz, 80);
  const city = cleanText(body.city, 60);
  const whatsapp = cleanText(body.wa, 20);
  const email = cleanText(body.email, 254);
  if (!name || !businessName || !city) return NextResponse.json({ error: 'Isi nama, nama usaha, dan kota.' }, { status: 400 });
  if (whatsapp.replace(/\D/g, '').length < 9) return NextResponse.json({ error: 'Nomor WhatsApp belum lengkap.' }, { status: 400 });
  if (!isEmail(email)) return NextResponse.json({ error: 'Alamat email belum benar.' }, { status: 400 });

  const answers: Record<string, unknown> = {};
  for (const [key, max] of Object.entries(ANSWER_FIELDS)) {
    const v = cleanText(body[key], max);
    if (v) answers[key] = v;
  }
  answers.pain = (Array.isArray(body.pain) ? body.pain : []).map((p: unknown) => cleanText(p, 60)).filter(Boolean).slice(0, 3);
  if (cleanText(answers.model, 1000).length < 15) {
    return NextResponse.json({ error: 'Ceritakan usaha Anda sedikit lagi.' }, { status: 400 });
  }
  const recommended = (Array.isArray(body.recommended) ? body.recommended : [])
    .map((k: unknown) => cleanText(k, 20))
    .filter((k: string) => k in SERVICE_LABELS)
    .slice(0, 4);

  const normalized = normalizeEmail(email);

  // One open application per email at a time
  const { data: open } = await supabaseAdmin
    .from('program_applications')
    .select('id, status')
    .ilike('email', ilikeExact(normalized))
    .in('status', ['pending', 'accepted'])
    .limit(1);
  if (open?.length) {
    return NextResponse.json({ ok: true, duplicate: true, message: 'Pengajuan dengan email ini sudah kami terima dan sedang ditinjau.' });
  }

  const { data: application, error } = await supabaseAdmin
    .from('program_applications')
    .insert({
      name,
      business_name: businessName,
      email: normalized,
      whatsapp,
      city,
      instagram: cleanText(body.ig, 60) || null,
      referred_by: cleanText(body.ref, 80) || null,
      answers,
      recommended,
      readiness: body.readiness == null ? null : clampInt(body.readiness, 0, 11, 0),
    })
    .select('id')
    .single();
  if (error || !application) {
    console.error('[program] apply', error);
    return NextResponse.json({ error: 'Pengajuan gagal disimpan. Coba lagi sebentar.' }, { status: 500 });
  }

  // Respond now; emails go out after the response
  after(async () => {
    const summary = [
      `Nama: ${name}`,
      `Usaha: ${businessName} (${answers.type || '-'})`,
      `Kota: ${city}`,
      `WhatsApp: ${whatsapp}`,
      `Email: ${normalized}`,
      `Lama berjalan: ${answers.stage || '-'} · Omzet: ${answers.omzet || '-'}`,
      `Target 12 bulan: ${answers.plan || '-'}`,
      `Diajak oleh: ${cleanText(body.ref, 80) || '-'}`,
    ].join('\n');
    const admins = await programAdminEmails();
    await Promise.all([
      ...admins.map((to) =>
        sendNotice({
          to,
          subject: `[Full Support] Pengajuan baru: ${businessName}`,
          greeting: 'Halo tim,',
          blocks: [quote(summary), button('Tinjau pengajuan', `${appUrl()}/admin?tab=applications`)],
        })
      ),
      sendNotice({
        to: normalized,
        subject: 'Pengajuan Full Support Program diterima',
        greeting: `Halo ${name},`,
        blocks: [
          paragraph(`Terima kasih sudah mengajukan ${businessName} ke JetNote Full Support Program.`),
          paragraph('Tim kami akan meninjau jawaban Anda dan menghubungi lewat WhatsApp dalam 3 hari kerja untuk obrolan singkat 15 menit.'),
        ],
      }),
    ]).catch((err) => console.error('[program] apply emails', err));
  });

  return NextResponse.json({ ok: true });
}
