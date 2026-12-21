// Browser-safe: the help-request form fields (used by the member UI and the server whitelist).
import type { RequestType } from '@/lib/program/config';

export type FieldSpec = { key: string; label: string; max: number; required?: boolean; url?: boolean; options?: string[] };

export const REQUEST_FIELDS: Record<RequestType, FieldSpec[]> = {
  hiring: [
    { key: 'position', label: 'Posisi', max: 80, required: true },
    { key: 'count', label: 'Jumlah orang', max: 10 },
    { key: 'work_type', label: 'Jenis kerja', max: 40, options: ['Full-time', 'Part-time', 'Harian / freelance'] },
    { key: 'salary', label: 'Gaji / upah', max: 80, required: true },
    { key: 'schedule', label: 'Jam kerja', max: 120 },
    { key: 'location', label: 'Lokasi kerja', max: 120, required: true },
    { key: 'requirements', label: 'Syarat & tugas', max: 1500, required: true },
    { key: 'start', label: 'Mulai kerja', max: 60 },
    { key: 'contact', label: 'Kontak pelamar (WA / email)', max: 120, required: true },
  ],
  promo: [
    { key: 'instagram', label: 'Akun Instagram / TikTok', max: 120, required: true },
    { key: 'followers', label: 'Kira-kira jumlah pengikut', max: 40 },
    { key: 'audience', label: 'Siapa pengikut Anda', max: 300 },
    { key: 'offer', label: 'Yang ingin dipromosikan', max: 600, required: true },
    { key: 'partner_wish', label: 'Ingin berpasangan dengan usaha seperti apa', max: 300 },
  ],
  funding: [
    { key: 'purpose', label: 'Dana untuk apa', max: 600, required: true },
    { key: 'amount', label: 'Perkiraan kebutuhan dana', max: 80, required: true },
    { key: 'monthly_revenue', label: 'Omzet rata-rata per bulan', max: 80, required: true },
    { key: 'records', label: 'Pencatatan keuangan', max: 80, options: ['Rapi (pakai JetNote / aplikasi)', 'Ada tapi manual', 'Belum ada'] },
    { key: 'traction', label: 'Bukti usaha jalan (pelanggan tetap, cabang, dll.)', max: 1000 },
    { key: 'deal', label: 'Bentuk kerja sama yang diharapkan', max: 300 },
    { key: 'deck_url', label: 'Link proposal / deck (opsional)', max: 500, url: true },
  ],
  other: [
    { key: 'topic', label: 'Topik', max: 40, options: ['Supplier', 'Karyawan', 'Keuangan & pajak', 'Izin usaha', 'Promosi', 'JetNote Pos', 'Saran untuk program', 'Lainnya'] },
    { key: 'subject', label: 'Judul', max: 120, required: true },
    { key: 'message', label: 'Pertanyaan / permintaan', max: 3000, required: true },
    { key: 'tried', label: 'Yang sudah dicoba', max: 1000 },
    { key: 'urgency', label: 'Seberapa mendesak', max: 20, options: ['Biasa', 'Minggu ini', 'Mendesak'] },
  ],
};
