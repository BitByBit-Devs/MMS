import {
  BarChart3, Bot, CalendarDays, CalendarRange, Coins, FileSpreadsheet, HandCoins, Home, Layers, LogOut, Megaphone, Menu, Network, ReceiptText, Settings as Cog, UserCheck, Users,
} from 'lucide-react';
import { lazy, type ReactNode, Suspense, useEffect, useState } from 'react';
import { NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import { get, onApiError, post } from './lib/api';
import { type Me, SessionProvider, useSession } from './lib/session';
import { ChangePassword, Login, Mfa, Setup } from './pages/Auth';
import { Loading, Toasts } from './ui';
import { InstallButton } from './pwa';

const HomePage = lazy(() => import('./pages/Home'));
const People = lazy(() => import('./pages/People'));
const Person = lazy(() => import('./pages/Person'));
const FollowUps = lazy(() => import('./pages/FollowUps'));
const Groups = lazy(() => import('./pages/Groups'));
const Department = lazy(() => import('./pages/Groups').then((m) => ({ default: m.DepartmentPage })));
const Cells = lazy(() => import('./pages/Cells'));
const Cell = lazy(() => import('./pages/Cells').then((m) => ({ default: m.CellPage })));
const Services = lazy(() => import('./pages/Services'));
const EventPage = lazy(() => import('./pages/Event'));
const Rota = lazy(() => import('./pages/Rota'));
const Announcements = lazy(() => import('./pages/Announcements'));
const Finance = lazy(() => import('./pages/Finance'));
const Entries = lazy(() => import('./pages/Entries'));
const Reports = lazy(() => import('./pages/Reports'));
const MoneyBook = lazy(() => import('./pages/MoneyBook'));
const Assistant = lazy(() => import('./pages/Assistant'));
const Import = lazy(() => import('./pages/Import'));
const Settings = lazy(() => import('./pages/Settings'));
const Public = lazy(() => import('./pages/Public'));
const PublicEvent = lazy(() => import('./pages/Public').then((m) => ({ default: m.PublicEvent })));

interface Status {
  needsSetup: boolean;
  signedIn: boolean;
  mfaPending: boolean;
  setupCodeRequired: boolean;
}

export default function App() {
  const loc = useLocation();
  const isPublic = loc.pathname === '/welcome' || loc.pathname.startsWith('/e/');
  const [status, setStatus] = useState<Status | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const refresh = async () => {
    const s = await get<Status>('/api/auth/status');
    setStatus(s);
    setMe(s.signedIn ? await get<Me>('/api/auth/me').catch(() => null) : null);
  };
  useEffect(() => {
    if (!isPublic) refresh().catch(() => setStatus({ needsSetup: false, signedIn: false, mfaPending: false, setupCodeRequired: false }));
  }, [isPublic]);
  useEffect(
    () =>
      onApiError((code, data) => {
        if (code === 401 && !isPublic) refresh();
        if (code === 403 && data.details && (data.details as { code?: string }).code === 'change_password') refresh();
      }),
    [isPublic],
  );

  if (isPublic)
    return (
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/welcome" element={<Public />} />
          <Route path="/e/:slug" element={<PublicEvent />} />
        </Routes>
        <Toasts />
      </Suspense>
    );
  if (!status) return <Loading />;
  let content: ReactNode;
  if (status.needsSetup) content = <Setup codeRequired={status.setupCodeRequired} onDone={refresh} />;
  else if (status.mfaPending) content = <Mfa onDone={refresh} />;
  else if (!status.signedIn || !me) content = <Login onDone={refresh} />;
  else if (me.user.must_change_password) content = <ChangePassword forced onDone={refresh} />;
  else
    content = (
      <SessionProvider initial={me}>
        <Shell onSignOut={refresh} />
      </SessionProvider>
    );
  return (
    <>
      {content}
      <Toasts />
    </>
  );
}

function Shell({ onSignOut }: { onSignOut: () => void }) {
  const { me, can } = useSession();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => {
    setOpen(false);
  }, [loc.pathname]);
  const [counts, setCounts] = useState<{ followUps?: number; review?: number }>({});
  useEffect(() => {
    get('/api/dashboard')
      .then((d) => setCounts({ followUps: d.followUps?.filter((f: { due_on: string }) => f.due_on <= new Date().toISOString().slice(0, 10)).length, review: (d.finance?.pending ?? 0) + (d.finance?.needsReview ?? 0) }))
      .catch(() => {});
  }, [loc.pathname]);
  if (!me) return null;
  const short = me.church.short_name ?? 'MMS';
  const groups: { label: string; items: { to: string; label: string; icon: typeof Home; show?: boolean; count?: number; end?: boolean }[] }[] = [
    { label: '', items: [{ to: '/', label: 'Home', icon: Home, end: true }] },
    {
      label: 'People',
      items: [
        { to: '/people', label: 'People', icon: Users, show: can('people.view') },
        { to: '/follow-ups', label: 'Follow-ups', icon: UserCheck, show: can('people.view'), count: counts.followUps },
        { to: '/departments', label: 'Departments', icon: Network, show: can('people.view') || can('groups.manage') },
        { to: '/cells', label: 'Cells', icon: Layers, show: can('people.view') || can('groups.manage') },
      ],
    },
    {
      label: 'Gatherings',
      items: [
        { to: '/services', label: 'Services & events', icon: CalendarDays, show: can('services.view') },
        { to: '/rota', label: 'Rota', icon: CalendarRange, show: can('services.view') },
        { to: '/announcements', label: 'Announcements', icon: Megaphone, show: can('services.view') },
      ],
    },
    {
      label: 'Money',
      items: [
        { to: '/finance', label: 'Overview', icon: Coins, show: can('finance.view'), end: true },
        { to: '/finance/entries', label: 'Entries', icon: ReceiptText, show: can('finance.view') || can('finance.record'), count: counts.review },
        { to: '/finance/reports', label: 'Reports & giving', icon: BarChart3, show: can('finance.view') },
        { to: '/finance/book', label: 'Loans, gifts & assets', icon: HandCoins, show: can('finance.view') },
      ],
    },
    {
      label: 'Tools',
      items: [
        { to: '/assistant', label: 'Assistant', icon: Bot, show: can('ai.use') },
        { to: '/import', label: 'Import old records', icon: FileSpreadsheet, show: can('import.run') },
        { to: '/settings', label: 'Settings', icon: Cog },
      ],
    },
  ];
  const signOut = async () => {
    await post('/api/auth/logout').catch(() => {});
    nav('/');
    onSignOut();
  };
  return (
    <div className="shell">
      <header className="topbar">
        <button onClick={() => setOpen(true)} aria-label="Open menu">
          <Menu />
        </button>
        <img src="/logo.png" alt="" />
        <b>{short} MMS</b>
      </header>
      <aside className={`side${open ? ' open' : ''}`} onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
        <NavLink to="/" className="brand">
          <img src="/logo.png" alt="" />
          <div>
            <b>{short}</b>
            <span>Members &amp; records</span>
          </div>
        </NavLink>
        <nav className="nav" aria-label="Main">
          {groups.map((g) => {
            const items = g.items.filter((i) => i.show !== false);
            if (!items.length) return null;
            return (
              <div className="nav-group" key={g.label || 'top'}>
                {g.label && <span>{g.label}</span>}
                {items.map((i) => (
                  <NavLink key={i.to} to={i.to} end={i.end}>
                    <i.icon /> {i.label}
                    {!!i.count && <span className="count">{i.count}</span>}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="side-foot">
          <div>{me.user.display_name}</div>
          <div className="row" style={{ marginTop: 4 }}>
            <LogOut size={14} />
            <button onClick={signOut}>Sign out</button>
          </div>
          <InstallButton />
        </div>
      </aside>
      <main className="main" id="main">
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/people" element={<People />} />
            <Route path="/people/:id" element={<Person />} />
            <Route path="/follow-ups" element={<FollowUps />} />
            <Route path="/departments" element={<Groups />} />
            <Route path="/departments/:id" element={<Department />} />
            <Route path="/cells" element={<Cells />} />
            <Route path="/cells/:id" element={<Cell />} />
            <Route path="/services" element={<Services />} />
            <Route path="/services/:id" element={<EventPage />} />
            <Route path="/rota" element={<Rota />} />
            <Route path="/announcements" element={<Announcements />} />
            <Route path="/finance" element={<Finance />} />
            <Route path="/finance/entries" element={<Entries />} />
            <Route path="/finance/reports" element={<Reports />} />
            <Route path="/finance/book" element={<MoneyBook />} />
            <Route path="/assistant" element={<Assistant />} />
            <Route path="/import" element={<Import />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/settings/:tab" element={<Settings />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}

function NotFound() {
  return (
    <div className="empty">
      <h3>Page not found</h3>
      <p>The link may be old. Use the menu to find what you need.</p>
    </div>
  );
}
