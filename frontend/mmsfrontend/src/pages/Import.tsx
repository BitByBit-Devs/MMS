import { FileSpreadsheet, Loader2, UploadCloud } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { buildPlan, type Plan, readWorkbook } from '../../shared/legacy';
import { post } from '../lib/api';
import { count, dateShort } from '../lib/format';
import { useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Field, Notice, PageHead } from '../ui';

type Step = 'pick' | 'review' | 'run' | 'done';
const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

export default function Import() {
  const { can } = useSession();
  const status = useGet<any>('/api/import/status');
  const [step, setStep] = useState<Step>('pick');
  const [files, setFiles] = useState<File[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parts, setParts] = useState({ people: true, services: true, money: can('finance.approve') });
  const [progress, setProgress] = useState<{ label: string; done: number; total: number }>({ label: '', done: 0, total: 1 });
  const [result, setResult] = useState<{ counts: any; unmatched: { name: string; times: number }[]; log: string[] } | null>(null);

  const read = async () => {
    setReading(true);
    setError(null);
    try {
      const books = [];
      for (const f of files) books.push(await readWorkbook(f.name, await f.arrayBuffer()));
      const p = buildPlan(books);
      setPlan(p);
      setStep('review');
    } catch (e) {
      setError(`Couldn’t read the file: ${(e as Error).message}. Make sure it’s an Excel (.xlsx) file.`);
    } finally {
      setReading(false);
    }
  };

  const go = async () => {
    if (!plan) return;
    setStep('run');
    setError(null);
    const unmatched = new Map<string, number>();
    const log: string[] = [];
    const steps: { label: string; run: () => Promise<any> }[] = [];
    const add = (label: string, path: string, body: unknown) =>
      steps.push({
        label,
        run: async () => {
          const r = await post<any>(path, body);
          for (const u of r.unmatched ?? []) unmatched.set(u.name, (unmatched.get(u.name) ?? 0) + u.times);
          return r;
        },
      });
    const people = [...plan.people.filter((p) => !p.derived), ...plan.people.filter((p) => p.derived)];
    if (parts.people || parts.services || parts.money) for (const c of chunks(people, 400)) add('People', '/api/import/people', { items: c });
    if (parts.people) {
      if (plan.interactions.length) add('Evangelism notes', '/api/import/interactions', { items: plan.interactions });
      if (plan.occupations.length) add('Occupations', '/api/import/occupations', { items: plan.occupations });
    }
    if (parts.services || parts.people) {
      const evs = plan.events.filter((e) => (e.kind === 'event' ? parts.people : parts.services));
      for (const c of chunks(evs, 120)) add('Services and events', '/api/import/events', { items: c });
    }
    if (parts.services && plan.teams.length) add('Ministry teams', '/api/import/teams', { items: plan.teams });
    if (parts.money) {
      add('Accounts and loans', '/api/import/accounts', { accounts: plan.accounts, loans: plan.loans });
      for (const c of chunks(plan.transactions, 500)) add('Money', '/api/import/transactions', { items: c });
      add('Gifts and assets', '/api/import/gifts-assets', { gifts: plan.gifts, assets: plan.assets });
    }
    setProgress({ label: steps[0]?.label ?? '', done: 0, total: steps.length + 1 });
    try {
      for (const [i, s] of steps.entries()) {
        setProgress({ label: s.label, done: i, total: steps.length + 1 });
        const r = await s.run();
        if (r.created != null) log.push(`People: ${r.created} added, ${r.matched} matched to existing records`);
      }
      const fin = await post<any>('/api/import/finish', { closeAccounts: parts.money ? plan.accounts.filter((a) => !a.active).map((a) => a.key) : [], summary: plan.found.join('; ') });
      setResult({ counts: fin.counts, unmatched: [...unmatched.entries()].map(([name, times]) => ({ name, times })).sort((a, b) => b.times - a.times), log });
      setStep('done');
    } catch (e) {
      setError(`The import stopped at “${progress.label}”: ${(e as Error).message}. Nothing from that step was saved. You can run it again; finished steps won’t be duplicated.`);
      setStep('review');
    }
  };

  const unknownDates = plan?.events.filter((e) => e.dateUnknown) ?? [];
  return (
    <>
      <PageHead title="Import old records" sub="Bring in the members list and the records book from Excel. The files are read on this computer; only the cleaned records are saved." />
      <div className="steps">
        {(['pick', 'review', 'run', 'done'] as Step[]).map((s, i) => (
          <span key={s} className={step === s ? 'on' : ['pick', 'review', 'run', 'done'].indexOf(step) > i ? 'done' : ''}>
            {['Choose files', 'Check', 'Import', 'Finished'][i]}
          </span>
        ))}
      </div>
      {error && (
        <div style={{ marginBottom: 14 }}>
          <Notice kind="error">{error}</Notice>
        </div>
      )}

      {step === 'pick' && (
        <div className="panel panel-pad stack" style={{ maxWidth: 720 }}>
          {status.data?.imported_before > 0 && (
            <Notice>
              Records were imported before ({dateShort(status.data.last_import)}). Importing again updates them and adds anything new; nothing is duplicated.
            </Notice>
          )}
          <label
            className="panel"
            style={{ borderStyle: 'dashed', padding: 30, textAlign: 'center', cursor: 'pointer', display: 'block' }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              setFiles([...files, ...Array.from(e.dataTransfer.files).filter((f) => /\.xlsx$/i.test(f.name))]);
            }}
          >
            <UploadCloud size={30} color="var(--fern)" />
            <p>
              <b>Choose the Excel files</b> or drop them here
            </p>
            <p className="small muted">The members list (FFIM_Members.xlsx) and the records book (FFIM_Records.xlsx). One or both.</p>
            <input type="file" accept=".xlsx" multiple hidden onChange={(e) => setFiles([...files, ...Array.from(e.target.files ?? [])])} />
          </label>
          {files.map((f) => (
            <div className="row" key={f.name}>
              <FileSpreadsheet size={18} /> {f.name} <span className="muted small">{Math.round(f.size / 1024)} KB</span>
              <button className="linkish small" onClick={() => setFiles(files.filter((x) => x !== f))}>
                Remove
              </button>
            </div>
          ))}
          <div>
            <button className="btn primary" disabled={!files.length || reading} onClick={read}>
              {reading && <Loader2 className="spin" />} Read the files
            </button>
          </div>
        </div>
      )}

      {step === 'review' && plan && (
        <div className="grid two">
          <div className="panel panel-pad stack">
            <h2>What was found</h2>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {plan.found.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <h3>What to import</h3>
            <label className="check">
              <input type="checkbox" checked={parts.people} onChange={(e) => setParts({ ...parts, people: e.target.checked })} />
              <span>
                People: {count(plan.people.filter((p) => !p.derived).length)} members, visitors and contacts, with evangelism notes and event lists
              </span>
            </label>
            <label className="check">
              <input type="checkbox" checked={parts.services} onChange={(e) => setParts({ ...parts, services: e.target.checked })} />
              <span>
                Services: {count(plan.events.filter((e) => e.kind !== 'event').length)} services with duties and headcounts, and {plan.teams.length} ministry teams
              </span>
            </label>
            <label className="check">
              <input type="checkbox" disabled={!can('finance.approve')} checked={parts.money} onChange={(e) => setParts({ ...parts, money: e.target.checked })} />
              <span>
                Money: {count(plan.transactions.length)} entries, {plan.accounts.length} accounts, {plan.loans.length} loans, {plan.gifts.length} gifts in kind, {plan.assets.length} assets
                {!can('finance.approve') && <span className="small muted"> (needs a finance approver)</span>}
              </span>
            </label>
            <p className="small muted">
              {plan.people.filter((p) => p.derived).length} more names appear in the records (tithes, service duties). Each is matched to someone in the members list where possible; the rest are added with the label “Check details”.
            </p>
            {unknownDates.length > 0 && parts.people && (
              <div className="stack">
                <h3>Dates the sheets don’t give</h3>
                {unknownDates.map((e) => (
                  <Field key={e.key} label={e.title}>
                    <input className="input" type="date" value={e.date} onChange={(ev) => setPlan({ ...plan, events: plan.events.map((x) => (x.key === e.key ? { ...x, date: ev.target.value || x.date } : x)) })} />
                  </Field>
                ))}
              </div>
            )}
            <div className="row">
              <button className="btn" onClick={() => setStep('pick')}>
                Back
              </button>
              <button className="btn primary" disabled={!parts.people && !parts.services && !parts.money} onClick={go}>
                Import
              </button>
            </div>
          </div>
          <div className="panel panel-pad stack">
            <h2>Worth knowing</h2>
            {plan.notes.length === 0 && <p className="muted">Nothing unusual.</p>}
            {plan.notes.map((n) => (
              <Notice key={n} kind="warn">
                {n}
              </Notice>
            ))}
            <p className="small muted">
              Entries whose category was guessed are marked “Check” so you can confirm them in Finance → Entries → Needs attention.
            </p>
          </div>
        </div>
      )}

      {step === 'run' && (
        <div className="panel panel-pad stack" style={{ maxWidth: 560 }}>
          <h2>Importing…</h2>
          <p className="muted">{progress.label}</p>
          <div className="progress">
            <div style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </div>
          <p className="small muted">Keep this page open. It takes under a minute.</p>
        </div>
      )}

      {step === 'done' && result && (
        <div className="grid two">
          <div className="panel panel-pad stack">
            <h2>Done</h2>
            <div className="figures">
              <div className="figure">
                <b>{count(result.counts.people)}</b>
                <span>people</span>
              </div>
              <div className="figure">
                <b>{count(result.counts.events)}</b>
                <span>services and events</span>
              </div>
              <div className="figure">
                <b>{count(result.counts.transactions)}</b>
                <span>money entries</span>
              </div>
            </div>
            {result.log.map((l, i) => (
              <p key={i} className="small">
                {l}
              </p>
            ))}
            <p>Next:</p>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {result.counts.to_review > 0 && (
                <li>
                  <Link to="/finance/entries?view=attention">Check {result.counts.to_review} money entries</Link> whose category was guessed
                </li>
              )}
              {result.counts.to_check > 0 && (
                <li>
                  <Link to="/people?label=Check%20details">Complete {result.counts.to_check} people</Link> found only in the records
                </li>
              )}
              <li>
                <Link to="/follow-ups">Look for people saved twice</Link> at the bottom of Follow-ups
              </li>
              <li>
                <Link to="/finance">See who holds the money now</Link>
              </li>
            </ul>
          </div>
          <div className="panel panel-pad stack">
            <h2>Names not linked to anyone</h2>
            <p className="small muted">
              Nicknames and first names (like those on the rota) couldn’t be matched safely, so they were kept as written. To link one, open the right person and use “Add another way their name is written” (or put the nickname under “Called”), then import again.
            </p>
            <div className="chips">
              {result.unmatched.slice(0, 80).map((u) => (
                <span key={u.name} className="chip" title={`${u.times} times`}>
                  {u.name}
                  <span className="count">{u.times}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
