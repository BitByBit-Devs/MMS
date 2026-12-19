import { Link } from 'react-router';
import { count, dateLong, dayMonth, statusLabel } from '../lib/format';
import { useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { ATTENDANCE_SERIES, BarChart } from '../ui/charts';
import { Avatar, Badge, ErrorNote, Loading, Money, Notice } from '../ui';
import { Holders } from './Finance';

export default function Home() {
  const { me, can } = useSession();
  const { data, error, loading, reload } = useGet<any>('/api/dashboard');
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  const d = data ?? {};
  const first = me!.user.display_name.split(' ')[0];
  const att = (d.attendance ?? []) as any[];
  const lastService = att.at(-1);
  const avg = att.length ? Math.round(att.slice(-8).reduce((s, a) => s + a.total, 0) / Math.min(8, att.length)) : null;
  return (
    <>
      <div className="hello">
        <h1>
          {greet}, {first}
        </h1>
        <span className="date">{dateLong(new Date())}</span>
      </div>

      {d.people && (
        <div className="figures">
          <div className="figure">
            <Link to="/people?status=member&status=new">
              <b>{count(d.people.members)}</b>
              <span>members ({d.people.new_members} new)</span>
            </Link>
          </div>
          <div className="figure">
            <Link to="/people?status=visitor&status=potential">
              <b>{count(d.people.visitors)}</b>
              <span>visitors and potential members</span>
            </Link>
          </div>
          <div className="figure">
            <Link to="/people?status=contact">
              <b>{count(d.people.contacts)}</b>
              <span>evangelism contacts</span>
            </Link>
          </div>
          {lastService && (
            <div className="figure">
              <Link to="/services">
                <b>{count(lastService.total)}</b>
                <span>
                  at church on {dayMonth(lastService.day)}
                  {avg != null && `, ${count(avg)} on average`}
                </span>
              </Link>
            </div>
          )}
        </div>
      )}

      {d.finance && (
        <div className="section">
          <div className="section-head">
            <h2>Who has the money</h2>
            <Link to="/finance" className="small">
              Finance overview
            </Link>
          </div>
          <Holders holders={d.finance.holders} total={d.finance.position} />
          <div className="row small muted" style={{ marginTop: 10 }}>
            This month: <Money v={d.finance.month.income} /> in, <Money v={d.finance.month.expense} /> out.
            {(d.finance.pending > 0 || d.finance.needsReview > 0) && (
              <Link to="/finance/entries?view=attention">
                {d.finance.pending > 0 && `${d.finance.pending} waiting for approval`}
                {d.finance.pending > 0 && d.finance.needsReview > 0 && ', '}
                {d.finance.needsReview > 0 && `${d.finance.needsReview} to check`}
              </Link>
            )}
          </div>
        </div>
      )}

      <div className="grid two section">
        {d.followUps && (
          <div className="panel">
            <div className="panel-title">
              <h2>Follow up this week</h2>
              <Link to="/follow-ups" className="small" style={{ paddingRight: 20 }}>
                All follow-ups
              </Link>
            </div>
            <div className="list" style={{ marginTop: 10 }}>
              {d.followUps.length === 0 && d.newcomers.length === 0 && <p className="muted">Nothing due. Well done.</p>}
              {d.followUps.map((f: any) => (
                <Link key={f.id} className="li" to={`/people/${f.person_id}`}>
                  <div>
                    <b>{f.name}</b>
                    <span className="sub muted small" style={{ display: 'block' }}>
                      {f.summary}
                    </span>
                  </div>
                  <Badge tone={f.due_on < new Date().toISOString().slice(0, 10) ? 'red' : 'gold'}>{dayMonth(f.due_on)}</Badge>
                </Link>
              ))}
              {d.newcomers
                .filter((n: any) => !n.contacted)
                .slice(0, 5)
                .map((n: any) => (
                  <Link key={n.id} className="li" to={`/people/${n.id}`}>
                    <div>
                      <b>{n.name}</b>
                      <span className="muted small" style={{ display: 'block' }}>
                        {statusLabel(n.status)} since {dayMonth(n.since)}, not contacted yet
                      </span>
                    </div>
                    <Badge tone="blue">New</Badge>
                  </Link>
                ))}
            </div>
          </div>
        )}

        {d.birthdays && (
          <div className="panel">
            <div className="panel-title">
              <h2>Birthdays coming up</h2>
            </div>
            <div className="list" style={{ marginTop: 10 }}>
              {d.birthdays.length === 0 && <p className="muted">No birthdays in the next few weeks.</p>}
              {d.birthdays.map((b: any) => (
                <Link key={b.id} className="li" to={`/people/${b.id}`}>
                  <Avatar first={b.first_name} last={b.last_name} />
                  <div>
                    <b>
                      {b.first_name} {b.last_name}
                    </b>
                    {b.phone && <span className="muted small" style={{ display: 'block' }}>{b.phone}</span>}
                  </div>
                  <span className="num">{dayMonth(`2000-${String(b.birth_month).padStart(2, '0')}-${String(b.birth_day).padStart(2, '0')}`)}</span>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>

      {att.length > 0 && (
        <div className="panel panel-pad section">
          <div className="section-head">
            <h2>Sunday attendance, last six months</h2>
          </div>
          <BarChart
            series={ATTENDANCE_SERIES}
            data={att.map((a) => ({ label: dayMonth(a.day), title: dateLong(a.day), values: { men: a.men, women: a.women, children: a.children } }))}
          />
        </div>
      )}

      {can('services.view') && (d.unrecorded?.length > 0 || d.upcoming?.length > 0) && (
        <div className="grid two section">
          {d.unrecorded?.length > 0 && (
            <Notice kind="warn">
              {d.unrecorded.length === 1 ? 'One recent service has' : `${d.unrecorded.length} recent services have`} no headcount yet:{' '}
              {d.unrecorded.map((u: any, i: number) => (
                <span key={u.id}>
                  {i > 0 && ', '}
                  <Link to={`/services/${u.id}`}>{dayMonth(u.starts_at)}</Link>
                </span>
              ))}
              .
            </Notice>
          )}
          {d.upcoming?.length > 0 && (
            <div className="panel">
              <div className="panel-title">
                <h2>Coming up</h2>
              </div>
              <div className="list" style={{ marginTop: 10 }}>
                {d.upcoming.map((e: any) => (
                  <Link key={e.id} className="li" to={`/services/${e.id}`}>
                    <div>
                      <b>{e.title}</b>
                      <span className="muted small" style={{ display: 'block' }}>
                        {dateLong(e.starts_at)}
                      </span>
                    </div>
                    {e.roles === 0 ? <Badge tone="gold">No rota yet</Badge> : <Badge tone="green">{e.roles} duties set</Badge>}
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {!d.people && !d.finance && !d.attendance && <p className="muted">Your account doesn’t have access to any records yet. Ask an administrator to give you a role.</p>}
    </>
  );
}
