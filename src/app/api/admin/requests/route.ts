// Admin → Permintaan: review member help requests; edit default decision texts.
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { dbError, readJson, requireAdmin } from '@/lib/admin';
import { DEFAULT_DECISION_MESSAGES, REQUEST_TYPES, cleanText, type RequestDecision, type RequestType } from '@/lib/program/config';
import { getDecisionMessages, sendRequestDecision } from '@/lib/program/requests';

export async function GET(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const status = request.nextUrl.searchParams.get('status') || '';
  const type = request.nextUrl.searchParams.get('type') || '';

  let query = supabaseAdmin
    .from('program_requests')
    .select('*, program_participants(id, email, profile)')
    .order('created_at', { ascending: false })
    .limit(300);
  if (['pending', 'approved', 'rejected', 'withdrawn'].includes(status)) query = query.eq('status', status);
  if ((REQUEST_TYPES as readonly string[]).includes(type)) query = query.eq('type', type);
  const [{ data, error }, messages] = await Promise.all([query, getDecisionMessages()]);
  if (error) return dbError(error);
  return NextResponse.json({ requests: data || [], messages, defaults: DEFAULT_DECISION_MESSAGES });
}

/**
 * PATCH { id, decision: 'approved'|'rejected', message?, sendEmail? }
 * PATCH { messages: {type: {approved?, rejected?}} } → save default texts (only overrides are stored)
 */
export async function PATCH(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: 'Data tidak valid' }, { status: 400 });

  if (body.messages && typeof body.messages === 'object') {
    const src = body.messages as Record<string, Record<string, unknown>>;
    const overrides: Record<string, Record<string, string>> = {};
    for (const type of REQUEST_TYPES) {
      for (const decision of ['approved', 'rejected'] as RequestDecision[]) {
        const text = cleanText(src[type]?.[decision], 3000);
        if (text && text !== DEFAULT_DECISION_MESSAGES[type][decision]) {
          (overrides[type] ||= {})[decision] = text;
        }
      }
    }
    const { error } = await supabaseAdmin
      .from('program_settings')
      .update({ request_messages: overrides, updated_at: new Date().toISOString() })
      .eq('id', 1);
    if (error) return dbError(error);
    return NextResponse.json({ messages: await getDecisionMessages() });
  }

  const id = typeof body.id === 'string' ? body.id : '';
  const decision = String(body.decision || '') as RequestDecision;
  if (!id || !['approved', 'rejected'].includes(decision)) {
    return NextResponse.json({ error: 'id dan decision diperlukan' }, { status: 400 });
  }

  const { data: req, error: loadError } = await supabaseAdmin
    .from('program_requests')
    .select('*, program_participants(id, email)')
    .eq('id', id)
    .maybeSingle();
  if (loadError) return dbError(loadError);
  if (!req) return NextResponse.json({ error: 'Permintaan tidak ditemukan' }, { status: 404 });
  if (req.status === 'withdrawn') return NextResponse.json({ error: 'Permintaan ini sudah dibatalkan anggota' }, { status: 409 });

  const type = req.type as RequestType;
  const message = cleanText(body.message, 3000) || (await getDecisionMessages())[type][decision];
  let emailSent: boolean | null = null;
  const participant = req.program_participants as { id: string; email: string } | null;
  if (body.sendEmail !== false && participant?.email) {
    emailSent = await sendRequestDecision({ to: participant.email, participantId: participant.id, type, decision, message });
  }

  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from('program_requests')
    .update({ status: decision, admin_message: message, reviewed_at: now, reviewed_by: admin.id, decision_email_sent: emailSent, updated_at: now })
    .eq('id', id)
    .select('*')
    .single();
  if (error) return dbError(error);
  return NextResponse.json({ request: data, emailSent });
}
