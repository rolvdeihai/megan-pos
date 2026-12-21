// Admin → Pengajuan: review landing-page applications, accept, mark paid (enroll), reject.
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { dbError, readJson, requireAdmin } from '@/lib/admin';
import { appUrl } from '@/lib/email-transport';
import { cleanText } from '@/lib/program/config';
import { button, paragraph, quote } from '@/lib/program/email-layout';
import { sendNotice } from '@/lib/program/emails';
import { enrollParticipant, getProgramSettings } from '@/lib/program/server';

const formatIdr = (n: number) => `Rp${n.toLocaleString('id-ID')}`;

export async function GET(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const status = request.nextUrl.searchParams.get('status') || '';
  const q = cleanText(request.nextUrl.searchParams.get('q'), 80).replace(/[%,()]/g, ' ');

  let query = supabaseAdmin.from('program_applications').select('*').order('created_at', { ascending: false }).limit(200);
  if (['pending', 'accepted', 'rejected', 'enrolled'].includes(status)) query = query.eq('status', status);
  if (q) query = query.or(`name.ilike.%${q}%,business_name.ilike.%${q}%,email.ilike.%${q}%,city.ilike.%${q}%`);
  const { data, error } = await query;
  if (error) return dbError(error);
  return NextResponse.json({ applications: data || [] });
}

/**
 * PATCH { id, action, message?, sendEmail?, paymentNote?, admin_notes? }
 *   accept  → status accepted, email with payment instructions
 *   reject  → status rejected, email with the message
 *   enroll  → payment received: create/reactivate the member, welcome email
 *   note    → save admin_notes only
 */
export async function PATCH(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request);
  const id = typeof body?.id === 'string' ? body.id : '';
  const action = String(body?.action || '');
  if (!id || !['accept', 'reject', 'enroll', 'note'].includes(action)) {
    return NextResponse.json({ error: 'id dan action diperlukan' }, { status: 400 });
  }

  const { data: app, error: loadError } = await supabaseAdmin.from('program_applications').select('*').eq('id', id).maybeSingle();
  if (loadError) return dbError(loadError);
  if (!app) return NextResponse.json({ error: 'Pengajuan tidak ditemukan' }, { status: 404 });

  const now = new Date().toISOString();
  const sendEmail = body?.sendEmail !== false;
  const message = cleanText(body?.message, 3000);

  if (action === 'note') {
    const { error } = await supabaseAdmin
      .from('program_applications')
      .update({ admin_notes: cleanText(body?.admin_notes, 3000) || null, updated_at: now })
      .eq('id', id);
    return error ? dbError(error) : NextResponse.json({ ok: true });
  }

  if (action === 'enroll') {
    if (app.status === 'rejected') return NextResponse.json({ error: 'Pengajuan ini sudah ditolak' }, { status: 409 });
    const participant = await enrollParticipant({
      email: app.email,
      source: 'application',
      applicationId: app.id,
      paidAt: now,
      paymentNote: cleanText(body?.paymentNote, 300) || null,
      profile: {
        business_name: app.business_name,
        business_type: app.answers?.type || '',
        city: app.city || '',
        whatsapp: app.whatsapp,
        instagram: app.instagram || '',
        stage: app.answers?.stage || '',
        omzet: app.answers?.omzet || '',
        challenges: app.answers?.pain || [],
        goal: app.answers?.plan || '',
        model: app.answers?.model || '',
        plan: app.answers?.goal || '',
      },
    });
    let emailSent: boolean | null = null;
    if (sendEmail) {
      const hasAccount = Boolean(participant.user_id);
      emailSent = await sendNotice({
        to: app.email,
        participantId: participant.id,
        subject: 'Selamat! Anda resmi anggota Full Support Program',
        greeting: `Halo ${app.name},`,
        blocks: [
          paragraph(`Pembayaran untuk ${app.business_name} sudah kami terima. Mulai hari ini Anda resmi anggota JetNote Full Support Program.`),
          paragraph(
            hasAccount
              ? 'Login ke JetNote dengan email ini. Menu "Full Support" di dashboard berisi profil usaha, peluang, kelas, dan form untuk minta bantuan.'
              : `Buat akun JetNote dengan email ini (${app.email}). Setelah login, menu "Full Support" muncul di dashboard berisi profil usaha, peluang, kelas, dan form untuk minta bantuan. Akun yang sama juga untuk JetNote Pos.`
          ),
          button(hasAccount ? 'Login ke JetNote' : 'Buat akun JetNote', `${appUrl()}/${hasAccount ? 'login' : 'register'}`),
          ...(message ? [quote(message)] : []),
        ],
      });
    }
    const { error } = await supabaseAdmin
      .from('program_applications')
      .update({ status: 'enrolled', reviewed_at: now, reviewed_by: admin.id, user_id: participant.user_id, updated_at: now })
      .eq('id', id);
    if (error) return dbError(error);
    return NextResponse.json({ ok: true, participantId: participant.id, emailSent });
  }

  if (app.status === 'enrolled') return NextResponse.json({ error: 'Pengajuan ini sudah jadi anggota' }, { status: 409 });

  const settings = await getProgramSettings();
  let emailSent: boolean | null = null;
  if (action === 'accept') {
    if (sendEmail) {
      const instructions =
        settings.payment_instructions ||
        'Tim kami akan mengirim cara pembayaran lewat WhatsApp. Setelah pembayaran kami terima, akses anggota langsung dibuka.';
      emailSent = await sendNotice({
        to: app.email,
        subject: `${app.business_name} diterima di Full Support Program`,
        greeting: `Halo ${app.name},`,
        blocks: [
          paragraph(`Kabar baik: ${app.business_name} cocok untuk Full Support Program. Biaya keanggotaan ${formatIdr(settings.price_idr)} untuk ${settings.membership_days} hari pertama, komunitas tetap terbuka seumur hidup.`),
          ...(message ? [quote(message)] : []),
          paragraph('Cara bayar:'),
          quote(instructions),
        ],
      });
    }
  } else if (sendEmail) {
    emailSent = await sendNotice({
      to: app.email,
      subject: 'Kabar pengajuan Full Support Program',
      greeting: `Halo ${app.name},`,
      blocks: [
        paragraph(`Terima kasih sudah mengajukan ${app.business_name}. Untuk batch ini kami belum bisa menerima pengajuan Anda.`),
        ...(message ? [quote(message)] : []),
        paragraph('Anda tetap bisa memakai JetNote Pos dan mengajukan lagi di batch berikutnya.'),
      ],
    });
  }

  const { error } = await supabaseAdmin
    .from('program_applications')
    .update({
      status: action === 'accept' ? 'accepted' : 'rejected',
      decision_message: message || null,
      decision_email_sent: emailSent,
      reviewed_at: now,
      reviewed_by: admin.id,
      updated_at: now,
    })
    .eq('id', id);
  if (error) return dbError(error);
  return NextResponse.json({ ok: true, emailSent });
}
