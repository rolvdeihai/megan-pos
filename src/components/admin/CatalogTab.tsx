'use client';

import { useEffect, useState } from 'react';
import { CATALOG_TYPES, CATALOG_TYPE_LABELS, type CatalogType } from '@/lib/program/config';
import { Badge, Button, Card, Empty, Field, Tabs, api, formatDate, inputClass, statusTone, useToast } from './ui';

type Item = {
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
  status: 'fresh' | 'expired' | 'hidden';
};

const EMPTY = {
  type: 'bazaar' as CatalogType,
  title: '',
  description: '',
  url: '',
  category: 'general',
  location: '',
  is_online: false,
  event_date: '',
  registration_deadline: '',
  provider: '',
  is_free: true,
};
const STATUS_LABELS = { fresh: 'Aktif', expired: 'Kedaluwarsa', hidden: 'Disembunyikan' };

export default function CatalogTab() {
  const toast = useToast();
  const [status, setStatus] = useState<'fresh' | 'expired' | 'hidden'>('fresh');
  const [items, setItems] = useState<Item[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState<(typeof EMPTY & { id?: string }) | null>(null);

  const load = () =>
    api<{ items: Item[]; counts: Record<string, number> }>(`/api/admin/catalog?status=${status}`)
      .then((d) => {
        setItems(d.items);
        setCounts(d.counts);
      })
      .catch((e) => toast('err', e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  const setItemStatus = (item: Item, next: Item['status']) =>
    api('/api/admin/catalog', { method: 'PATCH', body: { id: item.id, status: next } })
      .then(() => {
        toast('ok', `Dipindah ke ${STATUS_LABELS[next]}`);
        load();
      })
      .catch((e) => toast('err', e.message));

  const remove = (item: Item) => {
    if (!confirm(`Hapus "${item.title}" permanen?`)) return;
    api(`/api/admin/catalog?id=${item.id}`, { method: 'DELETE' })
      .then(() => {
        toast('ok', 'Dihapus');
        load();
      })
      .catch((e) => toast('err', e.message));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs
          value={status}
          onChange={setStatus}
          items={(['fresh', 'expired', 'hidden'] as const).map((s) => ({ id: s, label: STATUS_LABELS[s], count: counts[s] }))}
        />
        <div className="ml-auto">
          <Button onClick={() => setEditing(editing ? null : { ...EMPTY })}>{editing ? 'Tutup' : '+ Tambah peluang'}</Button>
        </div>
      </div>
      <p className="text-xs text-slate-500">
        Bazar, event investor, kelas, dan komunitas yang dicocokkan ke profil anggota. Item kedaluwarsa otomatis setelah tanggal acara / batas daftar lewat.
      </p>

      {editing && (
        <CatalogForm
          initial={editing}
          onDone={() => {
            setEditing(null);
            load();
          }}
        />
      )}

      {!items ? (
        <p className="text-sm text-slate-400">Memuat…</p>
      ) : !items.length ? (
        <Empty>Belum ada item.</Empty>
      ) : (
        items.map((item) => (
          <Card key={item.id}>
            <div className="flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="blue">{CATALOG_TYPE_LABELS[item.type]}</Badge>
                  <a href={item.url} target="_blank" rel="noreferrer" className="font-semibold text-slate-900 hover:underline">
                    {item.title}
                  </a>
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {[
                    item.event_date && `Acara ${formatDate(item.event_date)}`,
                    item.registration_deadline && `Daftar s.d. ${formatDate(item.registration_deadline)}`,
                    item.is_online ? 'Online' : item.location,
                    item.provider,
                    item.is_free ? 'Gratis' : 'Berbayar',
                    item.category !== 'general' && item.category,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
                {item.description && <p className="mt-2 text-sm text-slate-600">{item.description}</p>}
              </div>
              <Badge tone={statusTone(item.status)}>{STATUS_LABELS[item.status]}</Badge>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                small
                variant="secondary"
                onClick={() =>
                  setEditing({
                    ...EMPTY,
                    ...item,
                    description: item.description || '',
                    location: item.location || '',
                    provider: item.provider || '',
                    event_date: item.event_date || '',
                    registration_deadline: item.registration_deadline || '',
                  })
                }
              >
                Ubah
              </Button>
              {item.status !== 'fresh' && (
                <Button small variant="secondary" onClick={() => setItemStatus(item, 'fresh')}>
                  Aktifkan lagi
                </Button>
              )}
              {item.status !== 'hidden' && (
                <Button small variant="secondary" onClick={() => setItemStatus(item, 'hidden')}>
                  Sembunyikan
                </Button>
              )}
              <Button small variant="ghost" onClick={() => remove(item)}>
                Hapus
              </Button>
            </div>
          </Card>
        ))
      )}
    </div>
  );
}

function CatalogForm({ initial, onDone }: { initial: typeof EMPTY & { id?: string }; onDone: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof EMPTY, v: unknown) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/api/admin/catalog', { method: form.id ? 'PATCH' : 'POST', body: form });
      toast('ok', form.id ? 'Disimpan' : 'Ditambahkan');
      onDone();
    } catch (err: any) {
      toast('err', err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <Field label="Jenis">
          <select className={inputClass} value={form.type} onChange={(e) => set('type', e.target.value)}>
            {CATALOG_TYPES.map((t) => (
              <option key={t} value={t}>
                {CATALOG_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Judul">
          <input required className={inputClass} value={form.title} onChange={(e) => set('title', e.target.value)} />
        </Field>
        <Field label="Link pendaftaran / info">
          <input required className={inputClass} value={form.url} onChange={(e) => set('url', e.target.value)} placeholder="https://" />
        </Field>
        <Field label="Kategori" hint="Cocokkan dengan jenis usaha, mis. Kopi, Bakery, atau general">
          <input className={inputClass} value={form.category} onChange={(e) => set('category', e.target.value)} />
        </Field>
        <Field label="Penyelenggara">
          <input className={inputClass} value={form.provider} onChange={(e) => set('provider', e.target.value)} />
        </Field>
        <Field label="Lokasi (kota)">
          <input className={inputClass} value={form.location} onChange={(e) => set('location', e.target.value)} disabled={form.is_online} />
        </Field>
        <Field label="Tanggal acara">
          <input type="date" className={inputClass} value={form.event_date} onChange={(e) => set('event_date', e.target.value)} />
        </Field>
        <Field label="Batas daftar">
          <input type="date" className={inputClass} value={form.registration_deadline} onChange={(e) => set('registration_deadline', e.target.value)} />
        </Field>
        <Field label="Deskripsi singkat">
          <textarea className={inputClass} rows={3} value={form.description} onChange={(e) => set('description', e.target.value)} />
        </Field>
        <div className="flex flex-col justify-center gap-2 text-sm text-slate-700">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.is_online} onChange={(e) => set('is_online', e.target.checked)} /> Online
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.is_free} onChange={(e) => set('is_free', e.target.checked)} /> Gratis
          </label>
        </div>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={busy}>
            {busy ? 'Menyimpan…' : form.id ? 'Simpan perubahan' : 'Tambah'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
