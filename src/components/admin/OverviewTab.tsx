'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, Card, Field, api, formatDate, inputClass, statusTone, useToast } from './ui';

type Overview = {
  stats: Record<string, number>;
  settings: Record<string, any>;
  mailers: number;
  cronConfigured: boolean;
  log: { id: string; email: string; kind: string; subject: string; status: string; error: string | null; sent_at: string }[];
};

const STAT_LABELS: [string, string][] = [
  ['pendingApplications', 'Pengajuan baru'],
  ['awaitingPayment', 'Menunggu bayar'],
  ['activeMembers', 'Anggota aktif'],
  ['alumni', 'Alumni'],
  ['pendingRequests', 'Permintaan baru'],
  ['freshCatalog', 'Peluang aktif'],
  ['lessons', 'Kelas aktif'],
  ['users', 'Akun JetNote'],
];

export default function OverviewTab() {
  const toast = useToast();
  const [data, setData] = useState<Overview | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);

  const load = () =>
    api<Overview>('/api/admin/overview')
      .then((d) => {
        setData(d);
        setForm(d.settings);
      })
      .catch((e) => toast('err', e.message));

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      const { settings } = await api('/api/admin/overview', {
        method: 'PUT',
        body: {
          paused: form.paused,
          community_url: form.community_url || '',
          community_intro_emails: form.community_intro_emails,
          lesson_every_days: form.lesson_every_days,
          digest_every_days: form.digest_every_days,
          top_k: form.top_k,
          membership_days: form.membership_days,
          price_idr: form.price_idr,
          payment_instructions: form.payment_instructions || '',
        },
      });
      setForm(settings);
      toast('ok', 'Pengaturan disimpan');
    } catch (e: any) {
      toast('err', e.message);
    } finally {
      setSaving(false);
    }
  };

  const runDaily = async () => {
    setRunning(true);
    try {
      const { totals } = await api('/api/admin/overview', { method: 'POST', body: { action: 'send_daily' } });
      toast(
        totals.paused ? 'info' : 'ok',
        totals.paused
          ? 'Email harian sedang dijeda.'
          : `Terkirim ${totals.sent}, gagal ${totals.failed}, dilewati ${totals.skipped}${totals.remaining ? ' (masih ada sisa, jalankan lagi)' : ''}`
      );
      load();
    } catch (e: any) {
      toast('err', e.message);
    } finally {
      setRunning(false);
    }
  };

  if (!data) return <p className="text-sm text-slate-400">Memuat…</p>;
  const set = (k: string, v: unknown) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {STAT_LABELS.map(([key, label]) => (
          <Card key={key}>
            <div className="text-xs text-slate-500">{label}</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900">{data.stats[key] ?? 0}</div>
          </Card>
        ))}
      </div>

      {(!data.mailers || !data.cronConfigured) && (
        <Card className="border-amber-200 bg-amber-50">
          <p className="text-sm text-amber-800">
            {!data.mailers && 'Belum ada mailer Apps Script (GAS_PROGRAM_EMAIL_URLS / GOOGLE_APPS_SCRIPT_EMAIL_URL), jadi email program tidak bisa terkirim. '}
            {!data.cronConfigured && 'PROGRAM_CRON_SECRET belum diatur, jadi trigger harian dari Apps Script akan ditolak.'}
          </p>
        </Card>
      )}

      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-slate-900">Email harian</h3>
            <p className="text-xs text-slate-500">
              Terakhir jalan: {formatDate(data.settings.last_daily_run_at, true)} · {data.mailers} mailer Apps Script
            </p>
          </div>
          <Button onClick={runDaily} disabled={running}>
            {running ? 'Mengirim…' : 'Kirim email hari ini sekarang'}
          </Button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2">
            <input type="checkbox" checked={Boolean(form.paused)} onChange={(e) => set('paused', e.target.checked)} />
            Jeda semua email harian
          </label>
          <Field label="Link komunitas (grup WhatsApp)">
            <input className={inputClass} value={form.community_url || ''} onChange={(e) => set('community_url', e.target.value)} placeholder="https://chat.whatsapp.com/…" />
          </Field>
          <Field label="Undangan komunitas di N email pertama">
            <input type="number" className={inputClass} value={form.community_intro_emails ?? 3} onChange={(e) => set('community_intro_emails', e.target.value)} />
          </Field>
          <Field label="Kelas tiap … hari">
            <input type="number" className={inputClass} value={form.lesson_every_days ?? 2} onChange={(e) => set('lesson_every_days', e.target.value)} />
          </Field>
          <Field label="Rekap peluang tiap … hari">
            <input type="number" className={inputClass} value={form.digest_every_days ?? 7} onChange={(e) => set('digest_every_days', e.target.value)} />
          </Field>
          <Field label="Jumlah peluang per rekap">
            <input type="number" className={inputClass} value={form.top_k ?? 5} onChange={(e) => set('top_k', e.target.value)} />
          </Field>
          <Field label="Lama keanggotaan (hari)">
            <input type="number" className={inputClass} value={form.membership_days ?? 90} onChange={(e) => set('membership_days', e.target.value)} />
          </Field>
          <Field label="Biaya keanggotaan (Rp)">
            <input type="number" className={inputClass} value={form.price_idr ?? 149000} onChange={(e) => set('price_idr', e.target.value)} />
          </Field>
          <Field label="Cara bayar (dikirim saat pengajuan diterima)" hint="Contoh: Transfer BCA 123… a.n. …, lalu kirim bukti ke WhatsApp …">
            <textarea className={inputClass} rows={3} value={form.payment_instructions || ''} onChange={(e) => set('payment_instructions', e.target.value)} />
          </Field>
        </div>
        <div className="mt-4">
          <Button onClick={save} disabled={saving}>
            {saving ? 'Menyimpan…' : 'Simpan pengaturan'}
          </Button>
        </div>
      </Card>

      <Card>
        <h3 className="mb-3 font-semibold text-slate-900">50 email terakhir</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="py-2 pr-3">Waktu</th>
                <th className="py-2 pr-3">Ke</th>
                <th className="py-2 pr-3">Jenis</th>
                <th className="py-2 pr-3">Subjek</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {data.log.map((row) => (
                <tr key={row.id} className="border-t border-slate-100 align-top">
                  <td className="py-2 pr-3 whitespace-nowrap text-slate-500">{formatDate(row.sent_at, true)}</td>
                  <td className="py-2 pr-3">{row.email}</td>
                  <td className="py-2 pr-3">{row.kind}</td>
                  <td className="py-2 pr-3">{row.subject}</td>
                  <td className="py-2">
                    <Badge tone={statusTone(row.status)}>{row.status}</Badge>
                    {row.error && <div className="mt-1 max-w-xs text-xs text-red-600">{row.error}</div>}
                  </td>
                </tr>
              ))}
              {!data.log.length && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-400">
                    Belum ada email.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
