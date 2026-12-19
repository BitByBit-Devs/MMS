import { AlertTriangle, ArrowLeft, Check, Info, Loader2, Search, X } from 'lucide-react';
import { cloneElement, isValidElement, type ReactElement, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { get } from '../lib/api';
import { cedis, initials, statusLabel, statusTone } from '../lib/format';
import { useDebounced, useToasts } from '../lib/hooks';

export function PageHead({ title, sub, back, actions }: { title: ReactNode; sub?: ReactNode; back?: { to: string; label: string }; actions?: ReactNode }) {
  useEffect(() => {
    if (typeof title === 'string') document.title = `${title} | FFIM MMS`;
  }, [title]);
  return (
    <div className="page-head">
      <div>
        {back && (
          <Link className="back" to={back.to}>
            <ArrowLeft size={15} /> {back.label}
          </Link>
        )}
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function Modal({ title, onClose, children, foot, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input:not([type=hidden]), select, textarea, button.primary');
    first?.focus();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', key);
      document.body.style.overflow = '';
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" ref={ref}>
        <div className="dialog-head">
          <h2>{title}</h2>
          <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        {foot && <div className="dialog-foot">{foot}</div>}
      </div>
    </div>
  );
}

/** A form inside a modal: Enter submits, the primary button shows progress. */
export function FormModal({ title, onClose, onSubmit, busy, submit = 'Save', children, wide, danger }: { title: ReactNode; onClose: () => void; onSubmit: () => void; busy?: boolean; submit?: string; children: ReactNode; wide?: boolean; danger?: ReactNode }) {
  const id = useId();
  return (
    <Modal
      title={title}
      onClose={onClose}
      wide={wide}
      foot={
        <>
          {danger}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={id} className="btn primary" disabled={busy}>
            {busy && <Loader2 className="spin" />} {submit}
          </button>
        </>
      }
    >
      <form
        id={id}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        {children}
      </form>
    </Modal>
  );
}

export function Field({ label, hint, children, wide, error }: { label: ReactNode; hint?: ReactNode; children: ReactNode; wide?: boolean; error?: string | null }) {
  const id = useId();
  // Connect the label to a single input, select or textarea (or our Select)
  const el = isValidElement(children) && (typeof children.type === 'string' ? ['input', 'select', 'textarea'].includes(children.type) : children.type === Select) ? (children as ReactElement<{ id?: string }>) : null;
  const ctl = el && !el.props.id ? cloneElement(el, { id }) : children;
  return (
    <div className={`field${wide ? ' wide' : ''}`}>
      {el ? <label htmlFor={el.props.id ?? id}>{label}</label> : <span className="label">{label}</span>}
      {ctl}
      {hint && <div className="hint">{hint}</div>}
      {error && <div className="err">{error}</div>}
    </div>
  );
}

export function Status({ s }: { s: string }) {
  return <span className={`badge ${statusTone(s)}`}>{statusLabel(s)}</span>;
}
export function Badge({ tone, children }: { tone?: 'green' | 'gold' | 'red' | 'blue'; children: ReactNode }) {
  return <span className={`badge ${tone ?? ''}`}>{children}</span>;
}
export function Avatar({ first, last, lg }: { first?: string | null; last?: string | null; lg?: boolean }) {
  return <span className={`avatar${lg ? ' lg' : ''}`} aria-hidden="true">{initials(first, last)}</span>;
}
export function Money({ v, sign, whole }: { v: number | string | null | undefined; sign?: boolean; whole?: boolean }) {
  const n = Number(v ?? 0);
  return <span className={`num${n < 0 ? ' neg' : ''}`}>{cedis(n, { sign, whole })}</span>;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
export function Loading({ what }: { what?: string }) {
  return (
    <div className="loading" role="status">
      <Loader2 className="spin" size={20} style={{ verticalAlign: -4 }} /> Loading{what ? ` ${what}` : ''}…
    </div>
  );
}
export function ErrorNote({ error, retry }: { error: string; retry?: () => void }) {
  return (
    <div className="notice error">
      <AlertTriangle />
      <div>
        {error}{' '}
        {retry && (
          <button className="linkish" onClick={retry}>
            Try again
          </button>
        )}
      </div>
    </div>
  );
}
export function Notice({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'error' | 'ok'; children: ReactNode }) {
  const Icon = kind === 'ok' ? Check : kind === 'info' ? Info : AlertTriangle;
  return (
    <div className={`notice ${kind === 'info' ? '' : kind}`}>
      <Icon />
      <div>{children}</div>
    </div>
  );
}

export function Toasts() {
  const list = useToasts();
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.kind === 'ok' ? <Check size={17} /> : <AlertTriangle size={17} />} {t.text}
        </div>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: ReactNode; count?: number; hidden?: boolean }[] }) {
  return (
    <div className="tabs" role="tablist">
      {tabs
        .filter((t) => !t.hidden)
        .map((t) => (
          <button key={t.value} type="button" role="tab" aria-selected={value === t.value} className={value === t.value ? 'on' : ''} onClick={() => onChange(t.value)}>
            {t.label}
            {t.count != null && <span className="count">{t.count}</span>}
          </button>
        ))}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="search">
      <Search />
      <input className="input" type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? 'Search'} aria-label={placeholder ?? 'Search'} />
    </div>
  );
}

export function Pager({ page, total, limit, onPage }: { page: number; total: number; limit: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  if (pages <= 1) return null;
  return (
    <div className="pager">
      <span>
        Page {page} of {pages}
      </span>
      <button className="btn small" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </button>
      <button className="btn small" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next
      </button>
    </div>
  );
}

export interface PersonLite {
  id: string;
  first_name: string;
  last_name: string;
  status?: string;
  member_no?: string | null;
}

/** Type a name, pick a person. Also accepts free text when `allowText` is set. */
export function PersonPicker({ value, onChange, placeholder, allowText, exclude }: { value: PersonLite | null; onChange: (p: PersonLite | null, text?: string) => void; placeholder?: string; allowText?: boolean; exclude?: string[] }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hl, setHl] = useState(0);
  const [items, setItems] = useState<PersonLite[]>([]);
  const dq = useDebounced(q, 180);
  useEffect(() => {
    if (!open || dq.trim().length < 1) return setItems([]);
    const ctl = new AbortController();
    get<{ people: PersonLite[] }>(`/api/people/lookup?q=${encodeURIComponent(dq)}`, ctl.signal)
      .then((r) => setItems(r.people.filter((p) => !exclude?.includes(p.id))))
      .catch(() => {});
    return () => ctl.abort();
  }, [dq, open, exclude]);
  if (value)
    return (
      <span className="picked">
        {value.first_name} {value.last_name}
        <button type="button" onClick={() => onChange(null)} aria-label="Clear">
          <X size={15} />
        </button>
      </span>
    );
  const choose = (p: PersonLite | null) => {
    if (p) onChange(p);
    else if (allowText && q.trim()) onChange(null, q.trim());
    setQ('');
    setOpen(false);
  };
  return (
    <div className="picker">
      <input
        className="input"
        value={q}
        placeholder={placeholder ?? 'Type a name'}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setHl(0);
          if (allowText) onChange(null, e.target.value);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setHl((h) => Math.min(items.length - 1, h + 1));
          if (e.key === 'ArrowUp') setHl((h) => Math.max(0, h - 1));
          if (e.key === 'Enter' && open && items[hl]) {
            e.preventDefault();
            choose(items[hl]);
          }
        }}
        aria-autocomplete="list"
      />
      {open && items.length > 0 && (
        <div className="picker-menu">
          {items.map((p, i) => (
            <button type="button" key={p.id} className={i === hl ? 'hl' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(p)}>
              <Avatar first={p.first_name} last={p.last_name} />
              <span>
                {p.first_name} {p.last_name}
                {p.status && <span className="faint small">, {statusLabel(p.status).toLowerCase()}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Ask before doing something that matters. */
export function useConfirm() {
  const [state, setState] = useState<{ title: string; body: ReactNode; ok: string; danger?: boolean; resolve: (v: boolean) => void } | null>(null);
  const ask = (title: string, body: ReactNode, ok = 'Yes', danger = false) => new Promise<boolean>((resolve) => setState({ title, body, ok, danger, resolve }));
  const node = state && (
    <Modal
      title={state.title}
      onClose={() => (state.resolve(false), setState(null))}
      foot={
        <>
          <button className="btn" onClick={() => (state.resolve(false), setState(null))}>
            Cancel
          </button>
          <button className={`btn primary${state.danger ? ' danger-fill' : ''}`} onClick={() => (state.resolve(true), setState(null))}>
            {state.ok}
          </button>
        </>
      }
    >
      <div>{state.body}</div>
    </Modal>
  );
  return { ask, node };
}

export function Select({ value, onChange, options, placeholder, className, ...rest }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder?: string; className?: string; 'aria-label'?: string; required?: boolean; disabled?: boolean; id?: string }) {
  return (
    <select className={`input ${className ?? ''}`} value={value} onChange={(e) => onChange(e.target.value)} {...rest}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
