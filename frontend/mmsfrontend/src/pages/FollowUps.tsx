import { CheckCircle2, Circle } from 'lucide-react';
import { Link } from 'react-router';
import { patch, post } from '../lib/api';
import { dateShort, today } from '../lib/format';
import { useAction, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Badge, Empty, ErrorNote, Loading, PageHead, Status } from '../ui';

export default function FollowUps() {
  const { can } = useSession();
  const { data, error, loading, reload } = useGet<any>('/api/follow-ups');
  const dups = useGet<any>(can('people.delete') ? '/api/people-duplicates' : null);
  const { run } = useAction();
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const t = today();
  return (
    <>
      <PageHead title="Follow-ups" sub="Calls and visits that are due, and newcomers no one has reached yet. Add a follow-up from anyone’s page by giving a note a date." />
      <div className="grid two">
        <div className="panel">
          <div className="panel-title">
            <h2>Due</h2>
          </div>
          <div className="list" style={{ marginTop: 8 }}>
            {data.due.length === 0 && <Empty title="Nothing due">All follow-ups are done.</Empty>}
            {data.due.map((f: any) => (
              <div className="li" key={f.id}>
                {can('people.edit') && (
                  <button className="btn ghost icon small" title="Mark done" onClick={() => run(() => patch(`/api/interactions/${f.id}`, { done: true }), { ok: 'Done' }).then(reload)}>
                    <Circle />
                  </button>
                )}
                <div>
                  <Link to={`/people/${f.person_id}`}>
                    <b>
                      {f.first_name} {f.last_name}
                    </b>
                  </Link>{' '}
                  <Status s={f.status} />
                  <div className="small">{f.summary}</div>
                  {f.assigned_name && <div className="small muted">For {f.assigned_name}</div>}
                </div>
                <Badge tone={f.due_on < t ? 'red' : 'gold'}>{f.due_on < t ? `Late, ${dateShort(f.due_on)}` : dateShort(f.due_on)}</Badge>
              </div>
            ))}
          </div>
        </div>
        <div className="panel">
          <div className="panel-title">
            <h2>Newcomers not yet contacted</h2>
          </div>
          <div className="list" style={{ marginTop: 8 }}>
            {data.newcomers.length === 0 && <Empty title="Everyone has been contacted" />}
            {data.newcomers.map((n: any) => (
              <div className="li" key={n.id}>
                <div>
                  <Link to={`/people/${n.id}`}>
                    <b>
                      {n.first_name} {n.last_name}
                    </b>
                  </Link>{' '}
                  <Status s={n.status} />
                  <div className="small muted">Since {dateShort(n.first_visit_on ?? n.created_at)}</div>
                </div>
                {can('people.edit') && (
                  <button
                    className="btn small"
                    onClick={() => run(() => post(`/api/people/${n.id}/interactions`, { kind: 'call', summary: 'Called to welcome them' }), { ok: 'Recorded' }).then(reload)}
                  >
                    <CheckCircle2 /> Called
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      {dups.data?.pairs?.length > 0 && (
        <div className="panel section">
          <div className="panel-title">
            <h2>Possibly saved twice</h2>
          </div>
          <p className="muted" style={{ padding: '4px 20px 0' }}>
            Open one of them and use “Merge a duplicate” if they’re the same person.
          </p>
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="t">
              <tbody>
                {dups.data.pairs.map((d: any) => (
                  <tr key={d.a_id + d.b_id}>
                    <td>
                      <Link to={`/people/${d.a_id}`}>{d.a_name}</Link> <span className="muted small">{d.a_phone}</span>
                    </td>
                    <td>
                      <Link to={`/people/${d.b_id}`}>{d.b_name}</Link> <span className="muted small">{d.b_phone}</span>
                    </td>
                    <td className="muted">{d.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
