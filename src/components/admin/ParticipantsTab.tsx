'use client';

import { useEffect, useState } from 'react';
import { PARTICIPANT_STATUS_LABELS, type ParticipantStatus } from '@/lib/program/config';
import { Badge, Button, Card, Empty, Field, Tabs, api, formatDate, inputClass, statusTone, useToast } from './ui';

type Participant = {
  id: string;
  email: string;
  status: ParticipantStatus;
  source: string;
  paid_at: string | null;
  payment_note: string | null;
  subscribed_at: string;
  expires_at: string | null;
  profile: Record<string, any>;
  profile_missing: string[];
  emails_sent: number;
  last_email_on: string | null;
  email_opt_out: boolean;
  admin_notes: string | null;
  pending_requests: number;
  users: { id: string; full_name: string | null; restaurant_name: string | null; restaurant_slug: string | null; is_active: boolean } | null;
};

export default function ParticipantsTab() {
  const toast = useToast();
  const [status, setStatus] = useState<ParticipantStatus | ''>('active');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Participant[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = () =>
    api<{ participants: Participant[] }>(`/api/admin/participants?${new URLSearchParams({ status, q })}`)
      .then((d) => setItems(d.participants))
      .catch((e) => toast('err', e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs
          value={status}
          onChange={setStatus}
          items={[
            { id: 'active', label: 'Aktif' },
            { id: 'paused', label: 'Dijeda' },
            { id: 'alumni', label: 'Alumni' },
            { id: 'canceled', label: 'Batal' },
            { id: 'deactivated', label: 'Nonaktif' },
            { id: '', label: 'Semua' },
          ]}
        />
        <form
          className="ml-auto flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            load();
          }}
        >
          <input className={inputClass} placeholder="Cari email" value={q} onChange={(e) => setQ(e.target.value)} />
          <Button type="submit" variant="secondary">
            Cari
          </Button>
        </form>
        <Button onClick={() => setAdding((v) => !v)}>{adding ? 'Tutup' : '+ Tambah anggota'}</Button>
      </div>

      {adding && (
        <AddParticipant
          onDone={() => {
            setAdding(false);
            load();
          }}
        />
      )}

      {!items ? (
        <p className="text-sm text-slate-400">Memuat…</p>
      ) : !items.length ? (
        <Empty>Belum ada anggota di sini.</Empty>
      ) : (
        items.map((p) => <ParticipantCard key={p.id} p={p} open={open === p.id} onToggle={() => setOpen(open === p.id ? null : p.id)} onChanged={load} />)
      )}
    </div>
  );
}

function AddParticipant({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ email: '', businessName: '', paymentNote: '', markPaid: true, sendWelcome: true });
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api('/api/admin/participants', { method: 'POST', body: form });
      toast(r.emailSent === false ? 'err' : 'ok', `Anggota ditambahkan${r.emailSent === false ? ' (email sambutan GAGAL)' : ''}`);
      onDone();
    } catch (err: any) {
      toast('err', err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-3">
        <Field label="Email (sama dengan akun JetNote)">
          <input required type="email" className={inputClass} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label="Nama usaha (opsional)">
          <input className={inputClass} value={form.businessName} onChange={(e) => setForm({ ...form, businessName: e.target.value })} />
        </Field>
        <Field label="Catatan pembayaran">
          <input className={inputClass} value={form.paymentNote} onChange={(e) => setForm({ ...form, paymentNote: e.target.value })} />
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={form.markPaid} onChange={(e) => setForm({ ...form, markPaid: e.target.checked })} />
          Sudah bayar
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={form.sendWelcome} onChange={(e) => setForm({ ...form, sendWelcome: e.target.checked })} />
          Kirim email sambutan
        </label>
        <div>
          <Button type="submit" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Tambah'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function ParticipantCard({ p, open, onToggle, onChanged }: { p: Participant; open: boolean; onToggle: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [notes, setNotes] = useState(p.admin_notes || '');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ subject: string; htmlBody: string } | null | undefined>(undefined);
  const [log, setLog] = useState<any[]>([]);

  const patch = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    try {
      await api('/api/admin/participants', { method: 'PATCH', body: { id: p.id, ...body } });
      toast('ok', done);
      onChanged();
    } catch (e: any) {
      toast('err', e.message);
    } finally {
      setBusy(false);
    }
  };

  const loadPreview = async () => {
    try {
      const d = await api(`/api/admin/participants/send?id=${p.id}`);
      setPreview(d.preview);
      setLog(d.log);
    } catch (e: any) {
      toast('err', e.message);
    }
  };

  const sendNow = async () => {
    setBusy(true);
    try {
      const r = await api('/api/admin/participants/send', { method: 'POST', body: { id: p.id } });
      toast(r.outcome === 'sent' ? 'ok' : 'info', r.outcome === 'sent' ? 'Email terkirim' : 'Tidak ada yang perlu dikirim / dilewati');
      loadPreview();
      onChanged();
    } catch (e: any) {
      toast('err', e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    if (!confirm(`Hapus ${p.email} dari program? Riwayat email dan permintaannya ikut terhapus. Tidak bisa dibatalkan.`)) return;
    api(`/api/admin/participants?id=${p.id}`, { method: 'DELETE' })
      .then(() => {
        toast('ok', 'Anggota dihapus');
        onChanged();
      })
      .catch((e) => toast('err', e.message));
  };

  const name = p.profile?.business_name || p.users?.restaurant_name || p.email;
  return (
    <Card>
      <button type="button" onClick={onToggle} className="flex w-full flex-wrap items-center gap-3 text-left">
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-slate-900">
            {name} <span className="font-normal text-slate-500">· {p.email}</span>
          </div>
          <div className="text-xs text-slate-500">
            Sampai {formatDate(p.expires_at)} · {p.emails_sent} email · {p.users ? 'punya akun' : 'belum punya akun'}
          </div>
        </div>
        {p.pending_requests > 0 && <Badge tone="amber">{p.pending_requests} permintaan</Badge>}
        {p.profile_missing.length > 0 && <Badge tone="slate">Profil belum lengkap</Badge>}
        {p.email_opt_out && <Badge tone="slate">Email off</Badge>}
        <Badge tone={statusTone(p.status)}>{PARTICIPANT_STATUS_LABELS[p.status]}</Badge>
      </button>

      {open && (
        <div className="mt-4 space-y-4 border-t border-slate-100 pt-4 text-sm">
          <div className="grid gap-2 text-slate-700 sm:grid-cols-3">
            <div>Sumber: {p.source === 'application' ? 'Pengajuan' : 'Manual'}</div>
            <div>Bayar: {formatDate(p.paid_at)} {p.payment_note && `(${p.payment_note})`}</div>
            <div>Email terakhir: {p.last_email_on || '-'}</div>
            <div>Jenis: {p.profile?.business_type || '-'}</div>
            <div>Kota: {p.profile?.city || '-'}</div>
            <div>WA: {p.profile?.whatsapp || '-'}</div>
          </div>
          {p.profile?.model && <p className="whitespace-pre-wrap text-slate-600">{p.profile.model}</p>}

          <div className="flex flex-wrap gap-2">
            <select
              className={`${inputClass} w-auto`}
              value={p.status}
              disabled={busy}
              onChange={(e) => patch({ status: e.target.value }, 'Status diubah')}
            >
              {Object.entries(PARTICIPANT_STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <Button variant="secondary" onClick={() => patch({ extend_days: 90 }, 'Diperpanjang 90 hari')} disabled={busy}>
              Perpanjang 90 hari
            </Button>
            <Button variant="secondary" onClick={() => patch({ email_opt_out: !p.email_opt_out }, p.email_opt_out ? 'Email harian dinyalakan' : 'Email harian dimatikan')} disabled={busy}>
              {p.email_opt_out ? 'Nyalakan email harian' : 'Matikan email harian'}
            </Button>
            <Button variant="secondary" onClick={loadPreview}>
              Lihat email berikutnya
            </Button>
            <Button onClick={sendNow} disabled={busy}>
              Kirim sekarang
            </Button>
            <Button variant="danger" onClick={remove}>
              Hapus
            </Button>
          </div>

          <Field label="Catatan internal">
            <textarea className={inputClass} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <Button variant="secondary" small onClick={() => patch({ admin_notes: notes }, 'Catatan disimpan')} disabled={busy}>
            Simpan catatan
          </Button>

          {preview !== undefined && (
            <div className="space-y-3">
              {preview ? (
                <>
                  <div className="font-medium text-slate-800">Subjek: {preview.subject}</div>
                  <iframe title="Pratinjau email" sandbox="" srcDoc={preview.htmlBody} className="h-[480px] w-full rounded-xl border border-slate-200 bg-white" />
                </>
              ) : (
                <Empty>Belum ada yang perlu dikirim ke anggota ini.</Empty>
              )}
              {log.length > 0 && (
                <ul className="space-y-1 text-xs text-slate-600">
                  {log.map((l) => (
                    <li key={l.id}>
                      {formatDate(l.sent_at, true)} · {l.kind} · <Badge tone={statusTone(l.status)}>{l.status}</Badge> {l.subject}
                      {l.error && <span className="text-red-600"> · {l.error}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
