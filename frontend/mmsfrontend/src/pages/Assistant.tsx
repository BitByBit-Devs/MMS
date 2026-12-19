import { Loader2, Send } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { post } from '../lib/api';
import { useAction, useGet } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Notice, PageHead } from '../ui';
import { VoiceButton } from '../ui/Voice';
import { QuickEntry } from './Entries';

interface Msg {
  role: 'user' | 'assistant';
  content: string;
  proposals?: { tool: string; args: any }[];
}

const SUGGESTIONS = [
  'How many members do we have, and how many joined this year?',
  'Who has birthdays this month?',
  'What was Sunday attendance like over the last three months?',
  'How much came in from tithes and offerings this year, by month?',
  'Who still needs a follow-up call?',
  'How much cash does each person hold right now?',
];

export default function Assistant() {
  const { can } = useSession();
  const status = useGet<any>('/api/ai/status');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [money, setMoney] = useState<{ text: string; date?: string } | null>(null);
  const { busy, run } = useAction();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth' });
  }, [msgs, busy]);
  const send = async (t: string) => {
    const q = t.trim();
    if (!q) return;
    const next: Msg[] = [...msgs, { role: 'user', content: q }];
    setMsgs(next);
    setText('');
    const r = await run(() => post<any>('/api/ai/chat', { messages: next.slice(-20).map((m) => ({ role: m.role, content: m.content.slice(0, 6000) })) }));
    setMsgs([...next, r ? { role: 'assistant', content: r.message || '(no answer)', proposals: r.proposals } : { role: 'assistant', content: 'Sorry, that didn’t work. Try again in a moment.' }]);
  };
  const ready = status.data?.chat;
  return (
    <>
      <PageHead title="Assistant" sub="Ask about members, attendance or money in plain words. It only sees what your account is allowed to see, and it never saves anything without you." />
      {status.data && !ready && (
        <div style={{ marginBottom: 14 }}>
          <Notice kind="warn">
            The assistant isn’t switched on yet. An administrator adds a free key from Groq, Google Gemini or OpenRouter to the server settings (see the setup guide), or turns it on in <Link to="/settings/church">Settings</Link>.
          </Notice>
        </div>
      )}
      <div className="panel chat">
        <div className="chat-log">
          {msgs.length === 0 && (
            <div className="stack">
              <p className="muted">Try one of these:</p>
              <div className="chips">
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="chip" disabled={!ready} onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={`msg ${m.role === 'user' ? 'user' : 'bot'}`}>
              {m.content}
              {m.proposals?.map((p, j) => (
                <div key={j} className="panel panel-pad" style={{ marginTop: 10, whiteSpace: 'normal' }}>
                  {p.tool === 'propose_money_entries' ? (
                    <>
                      <b>Money to record</b>
                      <p className="small">{p.args.text}</p>
                      {can('finance.record') && (
                        <button className="btn small primary" style={{ marginTop: 8 }} onClick={() => setMoney({ text: p.args.text, date: p.args.date })}>
                          Check and save
                        </button>
                      )}
                    </>
                  ) : p.tool === 'propose_note' ? (
                    <NoteProposal args={p.args} />
                  ) : null}
                </div>
              ))}
            </div>
          ))}
          {busy && (
            <div className="msg bot muted">
              <Loader2 className="spin" size={16} style={{ verticalAlign: -3 }} /> Looking it up…
            </div>
          )}
          <div ref={end} />
        </div>
        <form
          className="chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <textarea
            className="input"
            value={text}
            placeholder={ready ? 'Ask a question' : 'The assistant is not set up'}
            disabled={!ready}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send(text);
              }
            }}
            aria-label="Your question"
          />
          {status.data?.voice && <VoiceButton disabled={!ready || busy} onText={(t) => send(t)} />}
          <button className="btn primary" disabled={!ready || busy || !text.trim()}>
            <Send /> Ask
          </button>
        </form>
      </div>
      {msgs.length > 0 && (
        <button className="linkish small" style={{ marginTop: 8 }} onClick={() => setMsgs([])}>
          Start a new conversation
        </button>
      )}
      {money && <QuickEntry initialText={money.text} initialDate={money.date} onClose={() => setMoney(null)} onSaved={() => {}} />}
    </>
  );
}

function NoteProposal({ args }: { args: any }) {
  const [done, setDone] = useState(false);
  const { busy, run } = useAction();
  return (
    <>
      <b>
        {args.kind === 'follow_up' ? 'Follow-up' : 'Note'} for {args.person_name ?? 'this person'}
      </b>
      <p className="small">
        {args.summary}
        {args.due_on && `, due ${args.due_on}`}
      </p>
      {done ? (
        <p className="small pos">Saved.</p>
      ) : (
        <button
          className="btn small primary"
          style={{ marginTop: 8 }}
          disabled={busy}
          onClick={() => run(() => post(`/api/people/${args.person_id}/interactions`, { kind: args.kind ?? 'note', summary: args.summary, due_on: args.due_on || null }), { ok: 'Saved' }).then((r) => r && setDone(true))}
        >
          Save it
        </button>
      )}
    </>
  );
}
