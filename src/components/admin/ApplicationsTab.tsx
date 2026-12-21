'use client';

import { useEffect, useState } from 'react';
import { APPLICATION_STATUS_LABELS, SERVICE_LABELS, type ApplicationStatus } from '@/lib/program/config';
import { Badge, Button, Card, Empty, Field, Tabs, api, formatDate, inputClass, statusTone, useToast } from './ui';

type Application = {
  id: string;
  status: ApplicationStatus;
  name: string;
  business_name: string;
  email: string;
  whatsapp: string;
  city: string | null;
  instagram: string | null;
  referred_by: string | null;
  answers: Record<string, any>;
  recommended: string[];
  readiness: number | null;
  admin_notes: string | null;
  decision_message: string | null;
  decision_email_sent: boolean | null;
  created_at: string;
  reviewed_at: string | null;
};

const waLink = (wa: string) => {
  const digits = wa.replace(/\D/g, '');
  return `https://wa.me/${digits.startsWith('0') ? `62${digits.slice(1)}` : digits}`;
};

export default function ApplicationsTab() {
  const toast = useToast();
  const [status, setStatus] = useState<ApplicationStatus | ''>('pending');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Application[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = () => {
    const params = new URLSearchParams({ status, q });
    api<{ applications: Application[] }>(`/api/admin/applications?${params}`)
      .then((d) => setItems(d.applications))
      .catch((e) => toast('err', e.message));
  };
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
            { id: 'pending', label: 'Baru' },
            { id: 'accepted', label: 'Menunggu bayar' },
            { id: 'enrolled', label: 'Sudah anggota' },
            { id: 'rejected', label: 'Ditolak' },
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
          <input className={inputClass} placeholder="Cari nama, usaha, email, kota" value={q} onChange={(e) => setQ(e.target.value)} />
          <Button type="submit" variant="secondary">
            Cari
          </Button>
        </form>
      </div>

      {!items ? (
        <p className="text-sm text-slate-400">Memuat…</p>
      ) : !items.length ? (
        <Empty>Tidak ada pengajuan di sini.</Empty>
      ) : (
        items.map((app) => (
          <ApplicationCard key={app.id} app={app} open={open === app.id} onToggle={() => setOpen(open === app.id ? null : app.id)} onChanged={load} />
        ))
      )}
    </div>
  );
}

function ApplicationCard({ app, open, onToggle, onChanged }: { app: Application; open: boolean; onToggle: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [message, setMessage] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [notes, setNotes] = useState(app.admin_notes || '');
  const [sendEmail, setSendEmail] = useState(true);
  const [busy, setBusy] = useState(false);

  const act = async (action: 'accept' | 'reject' | 'enroll' | 'note') => {
    if (action === 'reject' && !confirm(`Tolak pengajuan ${app.business_name}?`)) return;
    setBusy(true);
    try {
      const r = await api('/api/admin/applications', {
        method: 'PATCH',
        body: { id: app.id, action, message, paymentNote, admin_notes: notes, sendEmail },
      });
      const emailNote = r.emailSent === false ? ' (email GAGAL terkirim)' : r.emailSent ? ' · email terkirim' : '';
      toast(r.emailSent === false ? 'err' : 'ok', { accept: 'Diterima', reject: 'Ditolak', enroll: 'Jadi anggota', note: 'Catatan disimpan' }[action] + emailNote);
      onChanged();
    } catch (e: any) {
      toast('err', e.message);
    } finally {
      setBusy(false);
    }
  };

  const a = app.answers || {};
  return (
    <Card>
      <button type="button" onClick={onToggle} className="flex w-full flex-wrap items-center gap-3 text-left">
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-slate-900">
            {app.business_name} <span className="font-normal text-slate-500">· {app.name}</span>
          </div>
          <div className="text-xs text-slate-500">
            {[a.type, app.city, a.stage, a.omzet].filter(Boolean).join(' · ')} · {formatDate(app.created_at, true)}
          </div>
        </div>
        {app.readiness != null && <Badge tone={app.readiness >= 8 ? 'green' : app.readiness >= 5 ? 'blue' : 'slate'}>Investasi {app.readiness}/11</Badge>}
        <Badge tone={statusTone(app.status)}>{APPLICATION_STATUS_LABELS[app.status]}</Badge>
      </button>

      {open && (
        <div className="mt-4 space-y-4 border-t border-slate-100 pt-4 text-sm">
          <div className="grid gap-3 sm:grid-cols-2">
            <Info label="Email" value={app.email} />
            <Info label="WhatsApp" value={app.whatsapp} href={waLink(app.whatsapp)} />
            <Info label="Instagram" value={app.instagram} />
            <Info label="Diajak oleh" value={app.referred_by} />
            <Info label="Tantangan" value={(a.pain || []).join(', ')} />
            <Info label="Target 12 bulan" value={a.plan} />
            <Info label="Dukungan paling cocok" value={(app.recommended || []).map((k) => SERVICE_LABELS[k] || k).join(', ')} />
          </div>
          <Info label="Model bisnis" value={a.model} block />
          <Info label="Rencana & kebutuhan" value={a.goal} block />
          {app.decision_message && <Info label="Pesan keputusan" value={app.decision_message} block />}

          <Field label="Catatan internal">
            <textarea className={inputClass} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <Button variant="secondary" small onClick={() => act('note')} disabled={busy}>
            Simpan catatan
          </Button>

          {app.status !== 'enrolled' && (
            <div className="space-y-3 rounded-xl bg-slate-50 p-3">
              <Field label="Pesan tambahan di email (opsional)">
                <textarea className={inputClass} rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />
              </Field>
              {app.status !== 'rejected' && (
                <Field label="Catatan pembayaran (saat menandai sudah bayar)" hint="Contoh: transfer BCA 21/12, Rp149.000">
                  <input className={inputClass} value={paymentNote} onChange={(e) => setPaymentNote(e.target.value)} />
                </Field>
              )}
              <label className="flex items-center gap-2 text-slate-700">
                <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
                Kirim email ke pendaftar
              </label>
              <div className="flex flex-wrap gap-2">
                {app.status === 'pending' && (
                  <Button onClick={() => act('accept')} disabled={busy}>
                    Terima (kirim cara bayar)
                  </Button>
                )}
                {app.status !== 'rejected' && (
                  <Button onClick={() => act('enroll')} disabled={busy} variant={app.status === 'accepted' ? 'primary' : 'secondary'}>
                    Sudah bayar → jadikan anggota
                  </Button>
                )}
                {app.status !== 'rejected' && (
                  <Button onClick={() => act('reject')} disabled={busy} variant="danger">
                    Tolak
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function Info({ label, value, href, block }: { label: string; value?: string | null; href?: string; block?: boolean }) {
  if (!value) return null;
  return (
    <div className={block ? '' : 'min-w-0'}>
      <div className="text-xs text-slate-500">{label}</div>
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">
          {value}
        </a>
      ) : (
        <div className="whitespace-pre-wrap break-words text-slate-800">{value}</div>
      )}
    </div>
  );
}
