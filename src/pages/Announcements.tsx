import { Pin, Plus } from 'lucide-react';
import { useState } from 'react';
import { del, patch, post } from '../lib/api';
import { dateShort, today } from '../lib/format';
import { useAction, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Badge, Empty, ErrorNote, Field, FormModal, Loading, PageHead } from '../ui';

export default function Announcements() {
  const { can } = useSession();
  const { data, error, loading, reload } = useGet<any>('/api/announcements');
  const [form, setForm] = useState<any>(null);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const t = today();
  return (
    <>
      <PageHead
        title="Announcements"
        sub="Read out on Sunday and shown on the church’s public page while they’re current."
        actions={
          can('announcements.edit') && (
            <button className="btn primary" onClick={() => setForm({})}>
              <Plus /> New announcement
            </button>
          )
        }
      />
      {data.announcements.length === 0 ? (
        <div className="panel">
          <Empty title="No announcements" />
        </div>
      ) : (
        <div className="stack">
          {data.announcements.map((a: any) => {
            const from = String(a.publish_from).slice(0, 10), until = a.publish_until ? String(a.publish_until).slice(0, 10) : null;
            const current = from <= t && (!until || until >= t);
            return (
              <div className="panel panel-pad" key={a.id}>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <div style={{ flex: 1 }}>
                    <h3>
                      {a.pinned && <Pin size={15} />} {a.title}
                    </h3>
                    <p className="small muted">
                      {dateShort(from)}
                      {until ? ` to ${dateShort(until)}` : ''} {current ? <Badge tone="green">Showing</Badge> : until && until < t ? <Badge>Ended</Badge> : <Badge tone="gold">Scheduled</Badge>} {!a.public && <Badge>Members only</Badge>}
                    </p>
                    {a.body && <p style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>{a.body}</p>}
                  </div>
                  {can('announcements.edit') && (
                    <button className="btn small" onClick={() => setForm(a)}>
                      Edit
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {form && <AnnouncementForm a={form.id ? form : null} onClose={() => setForm(null)} onSaved={reload} />}
    </>
  );
}

function AnnouncementForm({ a, onClose, onSaved }: { a: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ title: a?.title ?? '', body: a?.body ?? '', publish_from: a ? String(a.publish_from).slice(0, 10) : today(), publish_until: a?.publish_until ? String(a.publish_until).slice(0, 10) : '', pinned: a?.pinned ?? false, public: a?.public ?? true });
  const { busy, run } = useAction();
  return (
    <FormModal
      title={a ? 'Edit announcement' : 'New announcement'}
      onClose={onClose}
      busy={busy}
      danger={
        a && (
          <button type="button" className="btn danger" onClick={() => run(() => del(`/api/announcements/${a.id}`), { ok: 'Deleted' }).then(() => (onSaved(), onClose()))}>
            Delete
          </button>
        )
      }
      onSubmit={() =>
        run(() => (a ? patch(`/api/announcements/${a.id}`, { ...f, publish_until: f.publish_until || null }) : post('/api/announcements', { ...f, publish_until: f.publish_until || null })), { ok: 'Saved' }).then((r) => r && (onSaved(), onClose()))
      }
    >
      <div className="form-grid">
        <Field label="Title" wide>
          <input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required />
        </Field>
        <Field label="Details" wide>
          <textarea className="input" rows={5} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
        </Field>
        <Field label="Show from">
          <input className="input" type="date" value={f.publish_from} onChange={(e) => setF({ ...f, publish_from: e.target.value })} />
        </Field>
        <Field label="Until" hint="Leave empty to keep showing">
          <input className="input" type="date" value={f.publish_until} onChange={(e) => setF({ ...f, publish_until: e.target.value })} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} /> Keep at the top
        </label>
        <label className="check">
          <input type="checkbox" checked={f.public} onChange={(e) => setF({ ...f, public: e.target.checked })} /> Show on the public page
        </label>
      </div>
    </FormModal>
  );
}
