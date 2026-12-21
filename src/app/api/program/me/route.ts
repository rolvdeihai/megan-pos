// The member's own program data: status, profile, matched opportunities, classes.
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import {
  BUSINESS_TYPES,
  CATALOG_TYPES,
  cleanText,
  profileMissing,
  type CatalogType,
  type ParticipantProfile,
} from '@/lib/program/config';
import { topMatches, type CatalogItem } from '@/lib/program/matching';
import { requireMember } from '@/lib/program/member';
import { getProgramSettings } from '@/lib/program/server';

export async function GET() {
  const member = await requireMember();
  if (member instanceof NextResponse) return member;
  const { participant } = member;

  const [settings, catalog, lessons, log] = await Promise.all([
    getProgramSettings(),
    supabaseAdmin.from('program_catalog').select('*').eq('is_active', true),
    supabaseAdmin
      .from('program_lessons')
      .select('id, title, summary, body, url, sort_order')
      .eq('is_active', true)
      .order('sort_order')
      .order('created_at'),
    supabaseAdmin
      .from('program_email_log')
      .select('subject, kind, status, sent_at')
      .eq('participant_id', participant.id)
      .order('sent_at', { ascending: false })
      .limit(20),
  ]);

  const profile = (participant.profile || {}) as ParticipantProfile;
  const opportunities = topMatches((catalog.data || []) as CatalogItem[], profile, 12);

  return NextResponse.json({
    participant: {
      id: participant.id,
      email: participant.email,
      status: participant.status,
      subscribed_at: participant.subscribed_at,
      expires_at: participant.expires_at,
      email_opt_out: participant.email_opt_out,
      emails_sent: participant.emails_sent,
      profile,
      profile_missing: profileMissing(profile),
    },
    community_url: settings.community_url || process.env.PROGRAM_COMMUNITY_URL || null,
    opportunities,
    lessons: lessons.data || [],
    emails: log.data || [],
  });
}

const TEXT_FIELDS: Record<string, number> = {
  business_name: 80,
  city: 60,
  instagram: 60,
  whatsapp: 20,
  stage: 60,
  omzet: 60,
  goal: 600,
  model: 1000,
  plan: 600,
};

export async function PUT(request: NextRequest) {
  const member = await requireMember();
  if (member instanceof NextResponse) return member;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Data tidak valid' }, { status: 400 });

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };

  if (body.profile && typeof body.profile === 'object') {
    const src = body.profile as Record<string, unknown>;
    const profile: ParticipantProfile = { ...(member.participant.profile as ParticipantProfile) };
    for (const [key, max] of Object.entries(TEXT_FIELDS)) {
      if (key in src) (profile as Record<string, unknown>)[key] = cleanText(src[key], max);
    }
    if ('business_type' in src) {
      const t = cleanText(src.business_type, 60);
      profile.business_type = (BUSINESS_TYPES as readonly string[]).includes(t) ? t : '';
    }
    if ('challenges' in src && Array.isArray(src.challenges)) {
      profile.challenges = src.challenges.map((c) => cleanText(c, 60)).filter(Boolean).slice(0, 5);
    }
    if ('wants' in src && Array.isArray(src.wants)) {
      profile.wants = src.wants.filter((w): w is CatalogType => (CATALOG_TYPES as readonly string[]).includes(String(w)));
    }
    if ('event_format' in src) {
      profile.event_format = ['both', 'online', 'offline'].includes(String(src.event_format)) ? (src.event_format as ParticipantProfile['event_format']) : 'both';
    }
    if ('funding' in src) {
      profile.funding = ['yes', 'maybe', 'no'].includes(String(src.funding)) ? (src.funding as ParticipantProfile['funding']) : undefined;
    }
    update.profile = profile;
    if (!profileMissing(profile).length && !member.participant.profile_completed_at) {
      update.profile_completed_at = new Date().toISOString();
    }
  }

  if ('email_opt_out' in body) update.email_opt_out = Boolean(body.email_opt_out);

  const { error } = await supabaseAdmin.from('program_participants').update(update).eq('id', member.participant.id);
  if (error) return NextResponse.json({ error: 'Gagal menyimpan' }, { status: 500 });
  return NextResponse.json({ ok: true });
}
