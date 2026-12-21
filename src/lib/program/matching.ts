// Deterministic, explainable matching of catalog items to a member's profile.
// No LLM: every point comes from a rule below.
import type { CatalogType, ParticipantProfile } from '@/lib/program/config';

export type CatalogItem = {
  id: string;
  type: CatalogType;
  title: string;
  description: string | null;
  url: string;
  category: string;
  location: string | null;
  is_online: boolean;
  event_date: string | null;
  registration_deadline: string | null;
  provider: string | null;
  is_free: boolean;
  created_at: string;
};

const STOP = new Set('dan yang di ke dari untuk dengan ini itu atau juga ada saya kami anda usaha bisnis the and for with'.split(' '));

const words = (s: string | null | undefined) =>
  String(s || '')
    .toLowerCase()
    .split(/[^a-z0-9à-ÿ]+/i)
    .filter((w) => w.length > 2 && !STOP.has(w));

const norm = (s: string | null | undefined) => String(s || '').trim().toLowerCase();

export function scoreItem(item: CatalogItem, profile: ParticipantProfile, today = new Date()): number {
  const todayIso = today.toISOString().slice(0, 10);
  if ((item.event_date && item.event_date < todayIso) || (item.registration_deadline && item.registration_deadline < todayIso)) {
    return -Infinity;
  }

  let score = 0;
  const category = norm(item.category);
  const businessType = norm(profile.business_type);
  if (category === 'general' || !category) score += 1;
  else if (businessType && (category === businessType || businessType.includes(category) || category.includes(businessType))) score += 4;
  else score -= 1;

  if (profile.wants?.length) score += profile.wants.includes(item.type) ? 3 : -3;

  if (item.type === 'investor_event') {
    if (profile.funding === 'yes') score += 2;
    else if (profile.funding === 'no') score -= 3;
  }

  const isEvent = item.type === 'bazaar' || item.type === 'investor_event';
  if (isEvent) {
    const city = norm(profile.city);
    const loc = norm(item.location);
    if (item.is_online) score += profile.event_format === 'offline' ? -2 : 1;
    else if (city && loc && (loc.includes(city) || city.includes(loc))) score += profile.event_format === 'online' ? 0 : 3;
    else if (loc) score -= 4; // in person, somewhere else
  }

  // keyword overlap with what they told us about the business
  const mine = new Set([...words(profile.model), ...words(profile.goal), ...words(profile.plan), ...(profile.challenges || []).flatMap(words), ...words(profile.business_type)]);
  if (mine.size) {
    const overlap = new Set(words(`${item.title} ${item.description || ''}`).filter((w) => mine.has(w)));
    score += Math.min(5, overlap.size * 0.6);
  }

  if (item.event_date) {
    const days = (new Date(item.event_date).getTime() - today.getTime()) / 86_400_000;
    if (days >= 0 && days <= 21) score += 1;
  }
  if (item.is_free) score += 0.3;
  return score;
}

/** Best k items, never already-sent ones and never irrelevant filler; at most ceil(k/2) per type. */
export function topMatches(items: CatalogItem[], profile: ParticipantProfile, k: number, excludeIds: Set<string> = new Set()): CatalogItem[] {
  const scored = items
    .filter((i) => !excludeIds.has(i.id))
    .map((item) => ({ item, score: scoreItem(item, profile) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);

  const cap = Math.ceil(k / 2);
  const perType = new Map<string, number>();
  const picked: CatalogItem[] = [];
  const leftover: CatalogItem[] = [];
  for (const { item } of scored) {
    const n = perType.get(item.type) || 0;
    if (picked.length < k && n < cap) {
      picked.push(item);
      perType.set(item.type, n + 1);
    } else {
      leftover.push(item);
    }
  }
  for (const item of leftover) {
    if (picked.length >= k) break;
    picked.push(item);
  }
  return picked;
}
