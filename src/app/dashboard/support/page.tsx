'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/components/auth/AuthProvider';
import {
  BUSINESS_TYPES,
  CATALOG_TYPES,
  CATALOG_TYPE_LABELS,
  PARTICIPANT_STATUS_LABELS,
  REQUEST_TYPES,
  REQUEST_TYPE_LABELS,
  type CatalogType,
  type ParticipantProfile,
  type ParticipantStatus,
  type RequestType,
} from '@/lib/program/config';
import { REQUEST_FIELDS } from '@/lib/program/request-fields';
import { Badge, Button, Card, Empty, Field, ToastProvider, api, formatDate, inputClass, statusTone, useToast } from '@/components/admin/ui';

type Me = {
  participant: {
    id: string;
    email: string;
    status: ParticipantStatus;
    subscribed_at: string;
    expires_at: string | null;
    email_opt_out: boolean;
    emails_sent: number;
    profile: ParticipantProfile;
    profile_missing: string[];
  };
  community_url: string | null;
  opportunities: {
    id: string;
    type: CatalogType;
    title: string;
    description: string | null;
    url: string;
    location: string | null;
    is_online: boolean;
    event_date: string | null;
    registration_deadline: string | null;
    provider: string | null;
    is_free: boolean;
  }[];
  lessons: { id: string; title: string; summary: string | null; body: string | null; url: string | null }[];
  emails: { subject: string; kind: string; status: string; sent_at: string }[];
};
type Req = { id: string; type: RequestType; status: string; details: Record<string, string>; admin_message: string | null; reviewed_at: string | null; created_at: string };

const TABS = [
  { id: 'start', label: 'Mulai' },
  { id: 'profile', label: 'Profil usaha' },
  { id: 'opportunities', label: 'Peluang' },
  { id: 'lessons', label: 'Kelas' },
  { id: 'requests', label: 'Minta bantuan' },
  { id: 'email', label: 'Email' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const REQUEST_STATUS_LABELS: Record<string, string> = { pending: 'Sedang ditinjau', approved: 'Disetujui', rejected: 'Belum bisa', withdrawn: 'Dibatalkan' };
const PROFILE_FIELD_LABELS: Record<string, string> = { business_name: 'nama usaha', business_type: 'jenis usaha', city: 'kota', model: 'cerita usaha' };

export default function SupportPage() {
  return (
    <ToastProvider>
      <Suspense>
        <SupportArea />
      </Suspense>
    </ToastProvider>
  );
}

function SupportArea() {
  const { user } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const requested = params.get('tab');
  const tab: TabId = TABS.some((t) => t.id === requested) ? (requested as TabId) : 'start';
  const go = (id: TabId) => router.replace(id === 'start' ? pathname : `${pathname}?tab=${id}`, { scroll: false });

  const [me, setMe] = useState<Me | null>(null);
  const [denied, setDenied] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/program/me', { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setDenied(data.error || 'Tidak bisa memuat area anggota.');
      return;
    }
    setMe(data);
  }, []);
  useEffect(() => {
    load().catch((e) => toast('err', e.message));
  }, [load, toast]);

  if (user?.user_type === 'staff') {
    return <NotMember text="Area Full Support Program hanya untuk akun pemilik usaha." />;
  }
  if (denied) return <NotMember text={denied} />;
  if (!me) return <p className="p-6 text-sm text-slate-400">Memuat…</p>;

  const p = me.participant;
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-bold text-slate-900">Full Support Program</h1>
          <p className="text-sm text-slate-500">
            {p.profile.business_name || user?.restaurant_name || p.email} · aktif sampai {formatDate(p.expires_at)}
          </p>
        </div>
        <Badge tone={statusTone(p.status)}>{PARTICIPANT_STATUS_LABELS[p.status]}</Badge>
      </div>

      {p.status !== 'active' && (
        <Card className="border-amber-200 bg-amber-50 text-sm text-amber-800">
          {p.status === 'alumni'
            ? 'Masa 3 bulan Anda sudah selesai. Komunitas dan kelas tetap bisa diakses; untuk permintaan bantuan baru, hubungi tim JetNote untuk memperpanjang.'
            : 'Keanggotaan Anda sedang dijeda. Hubungi tim JetNote untuk mengaktifkan lagi.'}
        </Card>
      )}

      <nav className="flex gap-1 overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => go(t.id)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium whitespace-nowrap transition ${
              tab === t.id ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {tab === 'start' && <StartTab me={me} go={go} />}
      {tab === 'profile' && <ProfileTab me={me} onSaved={load} />}
      {tab === 'opportunities' && <OpportunitiesTab me={me} go={go} />}
      {tab === 'lessons' && <LessonsTab me={me} />}
      {tab === 'requests' && <RequestsTab active={p.status === 'active'} />}
      {tab === 'email' && <EmailTab me={me} onSaved={load} />}
    </div>
  );
}

function NotMember({ text }: { text: string }) {
  return (
    <div className="mx-auto max-w-xl p-6">
      <Card>
        <h1 className="text-xl font-bold text-slate-900">Full Support Program</h1>
        <p className="mt-2 text-sm text-slate-600">{text}</p>
        <p className="mt-2 text-sm text-slate-600">
          Program 3 bulan untuk usaha F&B: promosi bareng, bazar, bantuan rekrut, event investor, kelas, dan komunitas. Sudah bayar? Pastikan Anda login
          dengan email yang sama dengan pengajuan.
        </p>
        <a href="/full-support-program" className="mt-4 inline-block rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
          Lihat program & ajukan
        </a>
      </Card>
    </div>
  );
}

function StartTab({ me, go }: { me: Me; go: (t: TabId) => void }) {
  const p = me.participant;
  const steps = [
    { done: !p.profile_missing.length, title: 'Lengkapi profil usaha', text: 'Supaya peluang dan bantuan yang kami kirim cocok dengan usaha Anda.', tab: 'profile' as TabId },
    { done: false, title: 'Gabung komunitas', text: 'Grup pemilik usaha F&B JetNote: tanya jawab, info bazar, dan kolaborasi.', href: me.community_url },
    { done: false, title: 'Lihat peluang minggu ini', text: `${me.opportunities.length} bazar, event, dan kelas yang cocok untuk Anda.`, tab: 'opportunities' as TabId },
    { done: false, title: 'Minta bantuan', text: 'Cari karyawan, promosi bareng, jalur investasi, atau tanya apa saja.', tab: 'requests' as TabId },
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {steps.map((s) => (
        <Card key={s.title}>
          <div className="flex items-start gap-3">
            <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${s.done ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
              {s.done ? '✓' : '•'}
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-slate-900">{s.title}</div>
              <p className="mt-1 text-sm text-slate-600">{s.text}</p>
              <div className="mt-3">
                {'href' in s ? (
                  s.href ? (
                    <a href={s.href} target="_blank" rel="noreferrer" className="text-sm font-medium text-blue-600 hover:underline">
                      Buka grup komunitas ↗
                    </a>
                  ) : (
                    <span className="text-xs text-slate-400">Link komunitas segera dikirim lewat email.</span>
                  )
                ) : (
                  <Button small variant="secondary" onClick={() => go(s.tab!)}>
                    Buka
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}

const CHALLENGES = ['Sepi pembeli', 'Promosi', 'Cari karyawan', 'Modal', 'Pencatatan keuangan', 'Harga bahan baku', 'Operasional'];

function ProfileTab({ me, onSaved }: { me: Me; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [form, setForm] = useState<ParticipantProfile>({ ...me.participant.profile });
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof ParticipantProfile>(k: K, v: ParticipantProfile[K]) => setForm((f) => ({ ...f, [k]: v }));
  const toggle = <T extends string>(list: T[] | undefined, v: T) => (list?.includes(v) ? list.filter((x) => x !== v) : [...(list || []), v]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/api/program/me', { method: 'PUT', body: { profile: form } });
      toast('ok', 'Profil disimpan');
      await onSaved();
    } catch (err: any) {
      toast('err', err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      {me.participant.profile_missing.length > 0 && (
        <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          Belum diisi: {me.participant.profile_missing.map((k) => PROFILE_FIELD_LABELS[k] || k).join(', ')}.
        </p>
      )}
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
        <Field label="Nama usaha *">
          <input className={inputClass} value={form.business_name || ''} onChange={(e) => set('business_name', e.target.value)} maxLength={80} />
        </Field>
        <Field label="Jenis usaha *">
          <select className={inputClass} value={form.business_type || ''} onChange={(e) => set('business_type', e.target.value)}>
            <option value="">Pilih…</option>
            {BUSINESS_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kota *">
          <input className={inputClass} value={form.city || ''} onChange={(e) => set('city', e.target.value)} maxLength={60} />
        </Field>
        <Field label="WhatsApp">
          <input className={inputClass} value={form.whatsapp || ''} onChange={(e) => set('whatsapp', e.target.value)} maxLength={20} />
        </Field>
        <Field label="Instagram / TikTok">
          <input className={inputClass} value={form.instagram || ''} onChange={(e) => set('instagram', e.target.value)} maxLength={60} />
        </Field>
        <Field label="Omzet per bulan">
          <input className={inputClass} value={form.omzet || ''} onChange={(e) => set('omzet', e.target.value)} maxLength={60} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Ceritakan usaha Anda * (menu andalan, pembeli, cara jualan)">
            <textarea className={inputClass} rows={4} value={form.model || ''} onChange={(e) => set('model', e.target.value)} maxLength={1000} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Target 12 bulan ke depan">
            <textarea className={inputClass} rows={2} value={form.goal || ''} onChange={(e) => set('goal', e.target.value)} maxLength={600} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <span className="mb-1 block text-sm font-medium text-slate-700">Tantangan terbesar (maks. 5)</span>
          <div className="flex flex-wrap gap-2">
            {CHALLENGES.map((c) => (
              <Chip key={c} on={Boolean(form.challenges?.includes(c))} onClick={() => set('challenges', toggle(form.challenges, c).slice(0, 5))}>
                {c}
              </Chip>
            ))}
          </div>
        </div>
        <div className="sm:col-span-2">
          <span className="mb-1 block text-sm font-medium text-slate-700">Info peluang yang ingin diterima</span>
          <div className="flex flex-wrap gap-2">
            {CATALOG_TYPES.map((t) => (
              <Chip key={t} on={Boolean(form.wants?.includes(t))} onClick={() => set('wants', toggle(form.wants, t))}>
                {CATALOG_TYPE_LABELS[t]}
              </Chip>
            ))}
          </div>
        </div>
        <Field label="Format acara">
          <select className={inputClass} value={form.event_format || 'both'} onChange={(e) => set('event_format', e.target.value as ParticipantProfile['event_format'])}>
            <option value="both">Online & offline</option>
            <option value="offline">Offline saja</option>
            <option value="online">Online saja</option>
          </select>
        </Field>
        <Field label="Tertarik jalur investasi?">
          <select className={inputClass} value={form.funding || ''} onChange={(e) => set('funding', (e.target.value || undefined) as ParticipantProfile['funding'])}>
            <option value="">Belum tahu</option>
            <option value="yes">Ya</option>
            <option value="maybe">Mungkin nanti</option>
            <option value="no">Tidak</option>
          </select>
        </Field>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Simpan profil'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full px-3 py-1 text-xs font-medium ring-1 transition ${on ? 'bg-blue-600 text-white ring-blue-600' : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'}`}
    >
      {children}
    </button>
  );
}

function OpportunitiesTab({ me, go }: { me: Me; go: (t: TabId) => void }) {
  if (!me.opportunities.length) {
    return (
      <Empty>
        Belum ada peluang yang cocok saat ini. {me.participant.profile_missing.length > 0 && 'Lengkapi profil supaya pencocokan lebih tepat. '}
        <button type="button" className="text-blue-600 hover:underline" onClick={() => go('profile')}>
          Buka profil
        </button>
      </Empty>
    );
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {me.opportunities.map((o) => (
        <Card key={o.id}>
          <Badge tone="blue">{CATALOG_TYPE_LABELS[o.type]}</Badge>
          <a href={o.url} target="_blank" rel="noreferrer" className="mt-2 block font-semibold text-slate-900 hover:underline">
            {o.title} ↗
          </a>
          <div className="mt-1 text-xs text-slate-500">
            {[
              o.event_date && formatDate(o.event_date),
              o.registration_deadline && `daftar s.d. ${formatDate(o.registration_deadline)}`,
              o.is_online ? 'Online' : o.location,
              o.provider,
              o.is_free ? 'Gratis' : 'Berbayar',
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
          {o.description && <p className="mt-2 text-sm text-slate-600">{o.description}</p>}
        </Card>
      ))}
    </div>
  );
}

function LessonsTab({ me }: { me: Me }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!me.lessons.length) return <Empty>Kelas segera tersedia. Kelas baru juga dikirim lewat email.</Empty>;
  return (
    <div className="space-y-3">
      {me.lessons.map((l, i) => (
        <Card key={l.id}>
          <button type="button" onClick={() => setOpen(open === l.id ? null : l.id)} className="flex w-full items-start gap-3 text-left">
            <span className="w-6 text-sm font-semibold text-slate-400">{i + 1}.</span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-slate-900">{l.title}</div>
              {l.summary && <p className="mt-1 text-sm text-slate-600">{l.summary}</p>}
            </div>
            <span className="text-slate-400">{open === l.id ? '−' : '+'}</span>
          </button>
          {open === l.id && (
            <div className="mt-3 space-y-3 border-t border-slate-100 pt-3 pl-9 text-sm leading-relaxed text-slate-700">
              {(l.body || '').split(/\n{2,}/).filter(Boolean).map((para, j) => (
                <p key={j} className="whitespace-pre-wrap">
                  {para}
                </p>
              ))}
              {l.url && (
                <a href={l.url} target="_blank" rel="noreferrer" className="inline-block font-medium text-blue-600 hover:underline">
                  Buka materi ↗
                </a>
              )}
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}

function RequestsTab({ active }: { active: boolean }) {
  const toast = useToast();
  const [type, setType] = useState<RequestType | null>(null);
  const [items, setItems] = useState<Req[] | null>(null);

  const load = useCallback(
    () =>
      api<{ requests: Req[] }>('/api/program/requests')
        .then((d) => setItems(d.requests))
        .catch((e) => toast('err', e.message)),
    [toast]
  );
  useEffect(() => {
    load();
  }, [load]);

  const withdraw = (r: Req) => {
    if (!confirm('Batalkan permintaan ini?')) return;
    api('/api/program/requests', { method: 'PATCH', body: { id: r.id, action: 'withdraw' } })
      .then(() => {
        toast('ok', 'Permintaan dibatalkan');
        load();
      })
      .catch((e) => toast('err', e.message));
  };

  return (
    <div className="space-y-4">
      {active ? (
        <div className="grid gap-3 sm:grid-cols-4">
          {REQUEST_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setType(type === t ? null : t)}
              className={`rounded-2xl border p-4 text-left text-sm font-semibold transition ${
                type === t ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300'
              }`}
            >
              {REQUEST_TYPE_LABELS[t]}
            </button>
          ))}
        </div>
      ) : (
        <Card className="text-sm text-slate-600">Permintaan baru hanya untuk anggota aktif.</Card>
      )}

      {type && (
        <RequestForm
          key={type}
          type={type}
          onSent={() => {
            setType(null);
            load();
          }}
        />
      )}

      <h2 className="pt-2 text-sm font-semibold text-slate-700">Permintaan saya</h2>
      {!items ? (
        <p className="text-sm text-slate-400">Memuat…</p>
      ) : !items.length ? (
        <Empty>Belum ada permintaan.</Empty>
      ) : (
        items.map((r) => {
          const first = REQUEST_FIELDS[r.type].find((f) => r.details[f.key]);
          return (
            <Card key={r.id}>
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-900">{REQUEST_TYPE_LABELS[r.type]}</div>
                  <div className="truncate text-xs text-slate-500">
                    {formatDate(r.created_at, true)}
                    {first && ` · ${r.details[first.key]}`}
                  </div>
                </div>
                <Badge tone={statusTone(r.status)}>{REQUEST_STATUS_LABELS[r.status] || r.status}</Badge>
                {r.status === 'pending' && (
                  <Button small variant="ghost" onClick={() => withdraw(r)}>
                    Batalkan
                  </Button>
                )}
              </div>
              {r.admin_message && <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm whitespace-pre-wrap text-slate-700">{r.admin_message}</p>}
            </Card>
          );
        })
      )}
    </div>
  );
}

function RequestForm({ type, onSent }: { type: RequestType; onSent: () => void }) {
  const toast = useToast();
  const fields = REQUEST_FIELDS[type];
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/api/program/requests', { method: 'POST', body: { type, details: values } });
      toast('ok', 'Permintaan terkirim. Balasan tim dikirim ke email Anda.');
      onSent();
    } catch (err: any) {
      toast('err', err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        {fields.map((f) => {
          const label = `${f.label}${f.required ? ' *' : ''}`;
          const common = {
            className: inputClass,
            required: f.required,
            maxLength: f.max,
            value: values[f.key] || '',
            onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setValues((v) => ({ ...v, [f.key]: e.target.value })),
          };
          return (
            <div key={f.key} className={f.max > 300 ? 'sm:col-span-2' : ''}>
              <Field label={label}>
                {f.options ? (
                  <select {...common}>
                    <option value="">Pilih…</option>
                    {f.options.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : f.max > 300 ? (
                  <textarea {...common} rows={4} />
                ) : (
                  <input {...common} type={f.url ? 'url' : 'text'} placeholder={f.url ? 'https://' : undefined} />
                )}
              </Field>
            </div>
          );
        })}
        <div className="sm:col-span-2">
          <Button type="submit" disabled={busy}>
            {busy ? 'Mengirim…' : 'Kirim permintaan'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function EmailTab({ me, onSaved }: { me: Me; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const optOut = me.participant.email_opt_out;
  const toggle = async () => {
    setBusy(true);
    try {
      await api('/api/program/me', { method: 'PUT', body: { email_opt_out: !optOut } });
      toast('ok', optOut ? 'Email harian dinyalakan' : 'Email harian dimatikan');
      await onSaved();
    } catch (e: any) {
      toast('err', e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <div className="mr-auto">
            <div className="font-semibold text-slate-900">Email harian program</div>
            <p className="text-sm text-slate-600">
              Kelas, info peluang, dan undangan komunitas ke {me.participant.email}. Balasan permintaan tetap dikirim walau ini dimatikan.
            </p>
          </div>
          <Button variant={optOut ? 'primary' : 'secondary'} onClick={toggle} disabled={busy}>
            {optOut ? 'Nyalakan' : 'Matikan'}
          </Button>
        </div>
      </Card>
      <Card>
        <h3 className="mb-2 font-semibold text-slate-900">Email terakhir</h3>
        {!me.emails.length ? (
          <p className="text-sm text-slate-400">Belum ada email.</p>
        ) : (
          <ul className="space-y-1 text-sm text-slate-700">
            {me.emails.map((e, i) => (
              <li key={i}>
                <span className="text-slate-400">{formatDate(e.sent_at, true)}</span> · {e.subject}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="text-xs text-slate-400">
        Ada pertanyaan? Kirim lewat tab{' '}
        <Link href="/dashboard/support?tab=requests" className="text-blue-600 hover:underline">
          Minta bantuan
        </Link>
        .
      </p>
    </div>
  );
}
