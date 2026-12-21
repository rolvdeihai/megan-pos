'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, Card, Empty, Field, api, inputClass, useToast } from './ui';

type Lesson = { id: string; title: string; summary: string | null; body: string | null; url: string | null; sort_order: number; is_active: boolean };
const EMPTY = { title: '', summary: '', body: '', url: '', is_active: true };

export default function LessonsTab() {
  const toast = useToast();
  const [items, setItems] = useState<Lesson[] | null>(null);
  const [editing, setEditing] = useState<(typeof EMPTY & { id?: string }) | null>(null);

  const load = () =>
    api<{ lessons: Lesson[] }>('/api/admin/lessons')
      .then((d) => setItems(d.lessons))
      .catch((e) => toast('err', e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patch = (id: string, body: Record<string, unknown>) =>
    api('/api/admin/lessons', { method: 'PATCH', body: { id, ...body } })
      .then(load)
      .catch((e) => toast('err', e.message));

  const move = (index: number, dir: -1 | 1) => {
    if (!items) return;
    const a = items[index];
    const b = items[index + dir];
    if (!a || !b) return;
    Promise.all([
      api('/api/admin/lessons', { method: 'PATCH', body: { id: a.id, sort_order: b.sort_order } }),
      api('/api/admin/lessons', { method: 'PATCH', body: { id: b.id, sort_order: a.sort_order === b.sort_order ? a.sort_order + dir : a.sort_order } }),
    ])
      .then(load)
      .catch((e) => toast('err', e.message));
  };

  const remove = (l: Lesson) => {
    if (!confirm(`Hapus kelas "${l.title}" permanen?`)) return;
    api(`/api/admin/lessons?id=${l.id}`, { method: 'DELETE' })
      .then(() => {
        toast('ok', 'Dihapus');
        load();
      })
      .catch((e) => toast('err', e.message));
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500">Kelas dikirim berurutan ke tiap anggota sesuai pengaturan "Kelas tiap … hari", lalu diulang dari awal.</p>
        <Button onClick={() => setEditing(editing ? null : { ...EMPTY })}>{editing ? 'Tutup' : '+ Tambah kelas'}</Button>
      </div>

      {editing && (
        <LessonForm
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
        <Empty>Belum ada kelas.</Empty>
      ) : (
        items.map((l, i) => (
          <Card key={l.id}>
            <div className="flex flex-wrap items-start gap-3">
              <span className="mt-0.5 w-6 text-sm font-semibold text-slate-400">{i + 1}.</span>
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-slate-900">{l.title}</div>
                {l.summary && <p className="mt-1 text-sm text-slate-600">{l.summary}</p>}
                {l.url && (
                  <a href={l.url} target="_blank" rel="noreferrer" className="mt-1 block text-xs text-blue-600 hover:underline">
                    {l.url}
                  </a>
                )}
              </div>
              {!l.is_active && <Badge>Nonaktif</Badge>}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button small variant="secondary" onClick={() => move(i, -1)} disabled={i === 0}>
                ↑
              </Button>
              <Button small variant="secondary" onClick={() => move(i, 1)} disabled={i === items.length - 1}>
                ↓
              </Button>
              <Button
                small
                variant="secondary"
                onClick={() => setEditing({ id: l.id, title: l.title, summary: l.summary || '', body: l.body || '', url: l.url || '', is_active: l.is_active })}
              >
                Ubah
              </Button>
              <Button small variant="secondary" onClick={() => patch(l.id, { is_active: !l.is_active })}>
                {l.is_active ? 'Nonaktifkan' : 'Aktifkan'}
              </Button>
              <Button small variant="ghost" onClick={() => remove(l)}>
                Hapus
              </Button>
            </div>
          </Card>
        ))
      )}
    </div>
  );
}

function LessonForm({ initial, onDone }: { initial: typeof EMPTY & { id?: string }; onDone: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/api/admin/lessons', { method: form.id ? 'PATCH' : 'POST', body: form });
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
      <form onSubmit={submit} className="space-y-3">
        <Field label="Judul">
          <input required className={inputClass} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </Field>
        <Field label="Ringkasan (tampil di email)">
          <textarea className={inputClass} rows={2} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} />
        </Field>
        <Field label="Isi materi" hint="Teks biasa; baris kosong jadi paragraf baru.">
          <textarea className={inputClass} rows={8} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
        </Field>
        <Field label="Link materi / video (opsional)">
          <input className={inputClass} value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://" />
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} /> Aktif
        </label>
        <Button type="submit" disabled={busy}>
          {busy ? 'Menyimpan…' : form.id ? 'Simpan perubahan' : 'Tambah'}
        </Button>
      </form>
    </Card>
  );
}
