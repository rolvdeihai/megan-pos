// Full Support Program: shared constants and types (safe to import in the browser).

export const PROGRAM_NAME = 'Full Support Program';
export const PROGRAM_LANDING_PATH = '/full-support-program';
export const MEMBER_AREA_PATH = '/dashboard/support';

// ─── Catalog (opportunities pushed to members) ─────────────────────────────
export const CATALOG_TYPES = ['bazaar', 'investor_event', 'course', 'community', 'other'] as const;
export type CatalogType = (typeof CATALOG_TYPES)[number];
export const CATALOG_TYPE_LABELS: Record<CatalogType, string> = {
  bazaar: 'Bazar & pop-up',
  investor_event: 'Event investor',
  course: 'Kelas',
  community: 'Komunitas',
  other: 'Lainnya',
};
export type CatalogStatus = 'fresh' | 'expired' | 'hidden';

// ─── Help requests ─────────────────────────────────────────────────────────
export const REQUEST_TYPES = ['hiring', 'promo', 'funding', 'other'] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];
export const REQUEST_TYPE_LABELS: Record<RequestType, string> = {
  hiring: 'Bantuan cari karyawan',
  promo: 'Promosi bareng anggota',
  funding: 'Jalur investasi',
  other: 'Tanya tim',
};
export const REQUEST_PENDING_LIMITS: Record<RequestType, number> = { hiring: 5, promo: 3, funding: 2, other: 15 };
export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';
export type RequestDecision = 'approved' | 'rejected';

export const DEFAULT_DECISION_MESSAGES: Record<RequestType, Record<RequestDecision, string>> = {
  hiring: {
    approved: 'Lowongan Anda sudah kami terima dan akan kami sebarkan ke jaringan JetNote dan grup anggota. Kandidat yang tertarik akan menghubungi Anda langsung.',
    rejected: 'Lowongan ini belum bisa kami sebarkan. Silakan lengkapi detailnya (posisi, gaji, jam kerja) lalu ajukan lagi.',
  },
  promo: {
    approved: 'Usaha Anda masuk putaran promosi bareng berikutnya. Tim kami akan mengabari pasangan promosi dan jadwalnya lewat WhatsApp.',
    rejected: 'Untuk putaran ini kami belum menemukan pasangan promosi yang cocok. Kami simpan pengajuan Anda untuk putaran berikutnya.',
  },
  funding: {
    approved: 'Terima kasih. Kami ingin membahas usaha Anda lebih dalam. Tim kami akan menghubungi Anda untuk menjadwalkan sesi pendalaman.',
    rejected: 'Untuk saat ini usaha Anda belum masuk jalur investasi. Fokus dulu merapikan laporan keuangan dan pelanggan setia, lalu ajukan lagi.',
  },
  other: {
    approved: 'Pertanyaan Anda sudah kami jawab. Balasan lengkapnya ada di bawah.',
    rejected: 'Kami belum bisa membantu permintaan ini. Penjelasannya ada di bawah.',
  },
};

// ─── Member profile (drives matching and the "complete your profile" nudge) ─
export const BUSINESS_TYPES = [
  'Restoran',
  'Kafe / kedai kopi',
  'Warung / kaki lima',
  'Bakery / dessert',
  'Katering / cloud kitchen',
  'Rumahan / frozen food',
] as const;

export type ParticipantProfile = {
  business_name?: string;
  business_type?: string;
  city?: string;
  instagram?: string;
  whatsapp?: string;
  stage?: string;
  omzet?: string;
  challenges?: string[];
  goal?: string;
  model?: string;
  plan?: string;
  wants?: CatalogType[];          // opportunity types they want; empty = all
  event_format?: 'both' | 'online' | 'offline';
  funding?: 'yes' | 'maybe' | 'no';
};

export const REQUIRED_PROFILE_FIELDS: (keyof ParticipantProfile)[] = ['business_name', 'business_type', 'city', 'model'];

export function profileMissing(profile: ParticipantProfile | null | undefined): string[] {
  const p = profile || {};
  return REQUIRED_PROFILE_FIELDS.filter((k) => {
    const v = p[k];
    return Array.isArray(v) ? v.length === 0 : !String(v ?? '').trim();
  }) as string[];
}

export type ParticipantStatus = 'active' | 'paused' | 'alumni' | 'canceled' | 'deactivated';
export const PARTICIPANT_STATUS_LABELS: Record<ParticipantStatus, string> = {
  active: 'Aktif',
  paused: 'Dijeda',
  alumni: 'Alumni',
  canceled: 'Berhenti',
  deactivated: 'Dinonaktifkan',
};

/** Statuses that can open the member area. Alumni keep the community and history. */
export const MEMBER_AREA_STATUSES: ParticipantStatus[] = ['active', 'paused', 'alumni'];

export type ApplicationStatus = 'pending' | 'accepted' | 'rejected' | 'enrolled';
export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  pending: 'Baru',
  accepted: 'Diterima, menunggu bayar',
  rejected: 'Ditolak',
  enrolled: 'Sudah jadi anggota',
};

export const SERVICE_LABELS: Record<string, string> = {
  promo: 'Promosi bareng anggota',
  bazaar: 'Info bazar & pop-up',
  job: 'Bantuan cari karyawan',
  events: 'Info event investor',
  invest: 'Jalur investasi JetNote',
  community: 'Komunitas saling bantu',
  edu: 'Kelas praktis F&B + JetNote Pos',
};

export const isEmail = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

export const cleanText = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';

export const cleanUrl = (v: unknown): string | null => {
  const s = cleanText(v, 500);
  if (!s) return null;
  const withScheme = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
};

export const clampInt = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
