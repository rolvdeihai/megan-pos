'use client';

import { useEffect, useState } from 'react';
import { REQUEST_TYPES, REQUEST_TYPE_LABELS, type RequestDecision, type RequestType } from '@/lib/program/config';
import { REQUEST_FIELDS } from '@/lib/program/request-fields';
import { Badge, Button, Card, Empty, Field, Tabs, api, formatDate, inputClass, statusTone, useToast } from './ui';

type Req = {
  id: string;
  type: RequestType;
  status: string;
  details: Record<string, string>;
  admin_message: string | null;
  decision_email_sent: boolean | null;
  reviewed_at: string | null;
  created_at: string;
  program_participants: { id: string; email: string; profile: Record<string, any> } | null;
};
type Messages = Record<RequestType, Record<RequestDecision, string>>;

const STATUS_LABELS: Record<string, string> = { pending: 'Menunggu', approved: 'Disetujui', rejected: 'Ditolak', withdrawn: 'Dibatalkan' };

export default function RequestsTab() {
  const toast = useToast();
  const [status, setStatus] = useState('pending');
  const [type, setType] = useState<RequestType | ''>('');
  const [items, setItems] = useState<Req[] | null>(null);
  const [messages, setMessages] = useState<Messages | null>(null);
  const [editing, setEditing] = useState(false);

  const load = () =>
    api<{ requests: Req[]; messages: Messages }>(`/api/admin/requests?${new URLSearchParams({ status, type })}`)
      .then((d) => {
        setItems(d.requests);
        setMessages(d.messages);
      })
      .catch((e) => toast('err', e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, type]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs
          value={status}
          onChange={setStatus}
          items={[
            { id: 'pending', label: 'Menunggu' },
            { id: 'approved', label: 'Disetujui' },
            { id: 'rejected', label: 'Ditolak' },
            { id: 'withdrawn', label: 'Dibatalkan' },
            { id: '', label: 'Semua' },
          ]}
        />
        <select className={`${inputClass} w-auto`} value={type} onChange={(e) => setType(e.target.value as RequestType | '')}>
          <option value="">Semua jenis</option>
          {REQUEST_TYPES.map((t) => (
            <option key={t} value={t}>
              {REQUEST_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        <div className="ml-auto">
          <Button variant="secondary" onClick={() => setEditing((v) => !v)}>
            {editing ? 'Tutup' : 'Teks balasan default'}
          </Button>
        </div>
      </div>

      {editing && messages && <DefaultMessages messages={messages} onSaved={(m) => setMessages(m)} />}

      {!items || !messages ? (
        <p className="text-sm text-slate-400">Memuat…</p>
      ) : !items.length ? (
        <Empty>Tidak ada permintaan di sini.</Empty>
      ) : (
        items.map((r) => <RequestCard key={r.id} r={r} messages={messages} onChanged={load} />)
      )}
    </div>
  );
}

function RequestCard({ r, messages, onChanged }: { r: Req; messages: Messages; onChanged: () => void }) {
  const toast = useToast();
  const [decision, setDecision] = useState<RequestDecision>('approved');
  const [message, setMessage] = useState(messages[r.type].approved);
  const [sendEmail, setSendEmail] = useState(true);
  const [busy, setBusy] = useState(false);

  const choose = (d: RequestDecision) => {
    setDecision(d);
    setMessage(messages[r.type][d]);
  };

  const decide = async () => {
    setBusy(true);
    try {
      const res = await api('/api/admin/requests', { method: 'PATCH', body: { id: r.id, decision, message, sendEmail } });
      toast(res.emailSent === false ? 'err' : 'ok', `${decision === 'approved' ? 'Disetujui' : 'Ditolak'}${res.emailSent === false ? ' (email GAGAL)' : res.emailSent ? ' · email terkirim' : ''}`);
      onChanged();
    } catch (e: any) {
      toast('err', e.message);
    } finally {
      setBusy(false);
    }
  };

  const p = r.program_participants;
  const fields = REQUEST_FIELDS[r.type];
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-slate-900">
            {REQUEST_TYPE_LABELS[r.type]} <span className="font-normal text-slate-500">· {p?.profile?.business_name || p?.email || '-'}</span>
          </div>
          <div className="text-xs text-slate-500">
            {p?.email} · {formatDate(r.created_at, true)}
          </div>
        </div>
        <Badge tone={statusTone(r.status)}>{STATUS_LABELS[r.status] || r.status}</Badge>
      </div>

      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        {fields
          .filter((f) => r.details[f.key])
          .map((f) => (
            <div key={f.key} className={f.max > 300 ? 'sm:col-span-2' : ''}>
              <dt className="text-xs text-slate-500">{f.label}</dt>
              <dd className="whitespace-pre-wrap break-words text-slate-800">
                {f.url ? (
                  <a href={r.details[f.key]} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">
                    {r.details[f.key]}
                  </a>
                ) : (
                  r.details[f.key]
                )}
              </dd>
            </div>
          ))}
      </dl>

      {r.status === 'pending' ? (
        <div className="mt-4 space-y-3 rounded-xl bg-slate-50 p-3 text-sm">
          <div className="flex gap-2">
            <Button small variant={decision === 'approved' ? 'primary' : 'secondary'} onClick={() => choose('approved')}>
              Setujui
            </Button>
            <Button small variant={decision === 'rejected' ? 'danger' : 'secondary'} onClick={() => choose('rejected')}>
              Tolak
            </Button>
          </div>
          <Field label="Pesan ke anggota">
            <textarea className={inputClass} rows={4} value={message} onChange={(e) => setMessage(e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-slate-700">
            <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
            Kirim lewat email
          </label>
          <Button onClick={decide} disabled={busy} variant={decision === 'approved' ? 'primary' : 'danger'}>
            {busy ? 'Menyimpan…' : decision === 'approved' ? 'Simpan: disetujui' : 'Simpan: ditolak'}
          </Button>
        </div>
      ) : (
        r.admin_message && (
          <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm whitespace-pre-wrap text-slate-600">
            {r.admin_message}
            <span className="mt-1 block text-xs text-slate-400">
              {formatDate(r.reviewed_at, true)} · {r.decision_email_sent ? 'email terkirim' : r.decision_email_sent === false ? 'email gagal' : 'tanpa email'}
            </span>
          </p>
        )
      )}
    </Card>
  );
}

function DefaultMessages({ messages, onSaved }: { messages: Messages; onSaved: (m: Messages) => void }) {
  const toast = useToast();
  const [draft, setDraft] = useState<Messages>(messages);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api('/api/admin/requests', { method: 'PATCH', body: { messages: draft } });
      onSaved(r.messages);
      toast('ok', 'Teks default disimpan');
    } catch (e: any) {
      toast('err', e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <p className="mb-3 text-xs text-slate-500">Teks yang terisi otomatis saat menyetujui atau menolak. Kosongkan untuk kembali ke teks bawaan.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {REQUEST_TYPES.flatMap((t) =>
          (['approved', 'rejected'] as RequestDecision[]).map((d) => (
            <Field key={`${t}-${d}`} label={`${REQUEST_TYPE_LABELS[t]} · ${d === 'approved' ? 'disetujui' : 'ditolak'}`}>
              <textarea
                className={inputClass}
                rows={3}
                value={draft[t][d]}
                onChange={(e) => setDraft({ ...draft, [t]: { ...draft[t], [d]: e.target.value } })}
              />
            </Field>
          ))
        )}
      </div>
      <div className="mt-3">
        <Button onClick={save} disabled={busy}>
          Simpan
        </Button>
      </div>
    </Card>
  );
}
