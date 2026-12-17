import { can, type Permission, ROLE_NAMES } from '@acceso/contracts';
import { setSectorColors } from '@acceso/design/SectorPlate';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Help } from './components/Help';
import { Icon, Sidebar } from './components/Sidebar';
import { Skeleton } from './components/Skeleton';
import { api, type ShiftSummary, setUnauthorizedHandler, type User } from './lib/api';
import { Login } from './screens/Login';
import { Puesto } from './screens/Puesto';
import { forgetSale, loadSale, type SaleMemory, Sell } from './screens/Sell';
import { Shift } from './screens/Shift';
import { Support } from './screens/Support';

// Las pantallas de administración y consulta se descargan al abrirlas: el cajero no paga por lo que nunca usa.
const Batches = lazy(() => import('./screens/Batches').then((m) => ({ default: m.Batches })));
const Control = lazy(() => import('./screens/Control').then((m) => ({ default: m.Control })));
const Events = lazy(() => import('./screens/Events').then((m) => ({ default: m.Events })));
const Live = lazy(() => import('./screens/Live').then((m) => ({ default: m.Live })));
const Reports = lazy(() => import('./screens/Reports').then((m) => ({ default: m.Reports })));
const Users = lazy(() => import('./screens/Users').then((m) => ({ default: m.Users })));
const Venues = lazy(() => import('./screens/Venues').then((m) => ({ default: m.Venues })));

type Tab = 'sell' | 'shift' | 'support' | 'live' | 'reports' | 'events' | 'venues' | 'users' | 'batches' | 'puesto' | 'control';

const LABEL: Record<Tab, string> = {
  sell: 'Venta',
  shift: 'Caja',
  support: 'Buscar entradas',
  live: 'Panel en vivo',
  reports: 'Reportes',
  events: 'Eventos',
  venues: 'Sedes',
  users: 'Usuarios',
  batches: 'Lotes',
  puesto: 'Mi puesto',
  control: 'Control físico',
};

/** Qué permiso abre cada pantalla, en el orden en que se elige la inicial. La API vuelve a comprobarlo en cada pedido. */
const TABS: [Tab, Permission][] = [
  ['sell', 'sale.create'],
  ['shift', 'shift.operate'],
  ['puesto', 'physical.sell'],
  ['control', 'physical.control'],
  ['support', 'ticket.read'],
  ['live', 'report.view'],
  ['reports', 'report.view'],
  ['events', 'event.manage'],
  ['venues', 'event.manage'],
  ['users', 'user.manage'],
  ['batches', 'batch.manage'],
];
/** Sedes y usuarios no pertenecen a un evento: hace falta el permiso en todo el organizador. */
const ORG_ONLY: Tab[] = ['venues', 'users'];
const tabsFor = (user: User | null | undefined): Tab[] =>
  user ? TABS.filter(([tab, p]) => (ORG_ONLY.includes(tab) ? can(user.grants, p) : user.permissions.includes(p))).map(([tab]) => tab) : [];
/** Cómo se agrupa la navegación: lo que se hace a diario, lo que se consulta y lo que se administra. */
const GROUPS: { name: string; ids: Tab[] }[] = [
  { name: 'Operar', ids: ['puesto', 'sell', 'shift', 'support'] },
  { name: 'Consultar', ids: ['live', 'reports'] },
  { name: 'Administrar', ids: ['control', 'events', 'venues', 'users', 'batches'] },
];
/** Rótulos cortos para la barra inferior, donde cada botón es angosto. */
const QUICK_LABEL: Record<string, string> = { support: 'Buscar' };
/** Quien tiene entradas de papel a su cargo empieza en Mi puesto. Si no se puede saber, en la primera pantalla. */
async function initialTab(user: User): Promise<Tab> {
  const tabs = tabsFor(user);
  const first = tabs[0] ?? 'support';
  if (first === 'puesto' || !tabs.includes('puesto')) return first;
  try {
    const { events } = await api<{ events: { id: string }[] }>('/v1/catalog/sale');
    const mine = await Promise.all(events.map((e) => api<{ pending: number[] }>(`/v1/physical/mine?eventId=${e.id}`)));
    return mine.some((m) => m.pending.length > 0) ? 'puesto' : first;
  } catch {
    return first;
  }
}
const roleNames = (user: User) => [...new Set(user.grants.map((g) => ROLE_NAMES[g.role]))].join(' · ') || 'Sin permisos';

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('sell');
  // Hasta saber dónde aterriza este usuario no se muestra ninguna pantalla: cambiarla después le quitaría el clic.
  const [landed, setLanded] = useState<string>();
  // En pantallas chicas el menú es un panel: arranca cerrado y se cierra al elegir una sección o con Escape.
  // En escritorio arranca abierto y recuerda si se lo dejó como riel de iconos.
  const [railOpen, setRailOpen] = useState(
    () => window.matchMedia('(min-width: 961px)').matches && localStorage.getItem('acceso-rail') !== 'closed',
  );
  const narrow = () => window.matchMedia('(max-width: 960px)').matches;
  const toggleRail = (open: boolean) => {
    setRailOpen(open);
    if (!narrow()) localStorage.setItem('acceso-rail', open ? 'open' : 'closed');
    // El botón es el mismo en ambos estados: conserva el foco.
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.sb-toggle')?.focus());
  };
  useEffect(() => {
    if (!railOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && window.matchMedia('(max-width: 960px)').matches && setRailOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [railOpen]);
  const [shift, setShift] = useState<ShiftSummary | null | undefined>(undefined);
  // true si no se pudo consultar el turno: no es lo mismo que turno cerrado, y no se debe ofrecer abrir otro.
  const [shiftUnverified, setShiftUnverified] = useState(false);

  // La venta a medio cargar vive aquí para no perderse al cambiar de pantalla.
  // También en sessionStorage, para que recargar la página no la borre.
  const saleMemory = useRef<SaleMemory>(loadSale());
  // Persona que se tocó en una alerta: Buscar entradas arranca con ella.
  const [find, setFind] = useState('');
  const [selling, setSelling] = useState(false);

  // Redibuja las placas cuando llegan los colores elegidos.
  const [, setColors] = useState<Record<string, number>>();
  useEffect(() => {
    if (!user) return;
    api<{ colors: Record<string, number> }>('/v1/sectors/colors').then(
      ({ colors = {} }) => {
        setSectorColors(colors);
        setColors(colors);
      },
      () => {}, // sin esto las placas usan el color que sale del nombre
    );
  }, [user]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      forgetSale(saleMemory);
      setUser(null);
    });
    api<User>('/v1/auth/me').then(setUser, () => setUser(null));
  }, []);

  const seller = !!user && user.permissions.includes('shift.operate');
  // Si no se puede saber, no se deja vender (prudente), pero se avisa que el turno no se pudo verificar.
  const loadShift = useCallback(async () => {
    try {
      setShift((await api<{ shift: ShiftSummary | null }>('/v1/shifts/current')).shift);
      setShiftUnverified(false);
    } catch {
      setShift(null);
      setShiftUnverified(true);
    }
  }, []);
  useEffect(() => {
    if (seller) void loadShift();
  }, [seller, loadShift]);
  useEffect(() => {
    setLanded(undefined);
    if (!user) return;
    let current = true;
    // La sección va en la dirección: recargar se queda donde estaba.
    const wanted = window.location.hash.slice(1) as Tab;
    void (tabsFor(user).includes(wanted) ? Promise.resolve(wanted) : initialTab(user)).then((first) => {
      if (!current) return;
      setTab(first);
      setLanded(user.userId);
    });
    return () => {
      current = false;
    };
  }, [user]);

  // Cada sección queda en el historial: "Atrás" del celular vuelve a la anterior en vez de salir.
  useEffect(() => {
    if (!user || landed !== user.userId || window.location.hash === `#${tab}`) return;
    window.history[window.location.hash ? 'pushState' : 'replaceState'](null, '', `#${tab}`);
  }, [tab, user, landed]);
  useEffect(() => {
    const onBack = () => {
      const t = window.location.hash.slice(1) as Tab;
      if (user && tabsFor(user).includes(t)) setTab(t);
    };
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, [user]);

  // Los totales de caja cambian desde otras pantallas (por ejemplo, una devolución): se piden de nuevo al abrir Caja.
  useEffect(() => {
    if (tab === 'shift' && seller) void loadShift();
  }, [tab, seller, loadShift]);

  if (user === undefined || (user && landed !== user.userId))
    return (
      <main className="center">
        <Skeleton />
      </main>
    );
  if (!user) return <Login onDone={setUser} />;

  const tabs = tabsFor(user);
  // Acceso rápido en celular: lo que se hace a diario, a un toque. Con una venta en curso lo reemplaza la barra de cobro.
  const quickNav = (GROUPS[0]?.ids ?? []).filter((id) => tabs.includes(id)).slice(0, 4);
  const showQuickNav = quickNav.length > 1 && !(tab === 'sell' && selling);
  const groups = GROUPS.map((g) => ({ ...g, ids: g.ids.filter((id) => tabs.includes(id)) })).filter((g) => g.ids.length > 0);

  return (
    <div className={showQuickNav ? 'shell with-bottomnav' : 'shell'}>
      <button
        type="button"
        className="sb-toggle"
        aria-label={railOpen ? 'Ocultar menú' : 'Mostrar menú'}
        aria-controls="rail"
        aria-expanded={railOpen}
        onClick={() => toggleRail(!railOpen)}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <path d="M9 3v18" />
        </svg>
      </button>
      {railOpen && (
        <button type="button" className="sb-backdrop" aria-label="Cerrar menú" tabIndex={-1} onClick={() => setRailOpen(false)} />
      )}
      <div className="topbar">
        {/* El título ya está como encabezado de la página: se repite solo a la vista. */}
        <span className="topbar-title" aria-hidden="true">
          {LABEL[tab] ?? ''}
        </span>
        {tabs.includes(tab) && tab !== 'sell' && <Help key={tab} topic={tab} />}
        {seller && (
          <button
            type="button"
            className={`topbar-shift ${shift ? 'open' : shiftUnverified ? 'warn' : 'closed'}`}
            onClick={() => setTab('shift')}
          >
            <span className="shift-dot" aria-hidden="true" />
            {shift
              ? `Turno abierto · ${new Date(shift.openedAt).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`
              : shiftUnverified
                ? 'Sin verificar'
                : 'Turno cerrado'}
            <Icon name="chevron" />
          </button>
        )}
      </div>
      <div className={railOpen ? 'body' : 'body rail-closed'}>
        <Sidebar
          open={railOpen}
          shift={
            seller && (
              <button
                type="button"
                className={`shift-pill ${shift ? 'open' : shiftUnverified ? 'warn' : 'closed'}`}
                onClick={() => setTab('shift')}
                title={shift ? 'Turno abierto' : shiftUnverified ? 'Turno sin verificar' : 'Turno cerrado'}
              >
                <span className="shift-dot" aria-hidden="true" />
                <span className="shift-text">
                  {shift ? 'Turno abierto' : shiftUnverified ? 'Turno sin verificar' : 'Turno cerrado'}
                  {shift && (
                    <small>
                      desde las{' '}
                      {new Date(shift.openedAt).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}
                    </small>
                  )}
                </span>
              </button>
            )
          }
          groups={groups}
          active={tab}
          labels={LABEL}
          onSelect={(id) => {
            setTab(id as Tab);
            if (narrow()) setRailOpen(false);
          }}
          userName={user.name}
          roleName={roleNames(user)}
          hints={{ shift: shiftUnverified ? 'turno sin verificar' : shift === null ? 'turno cerrado' : undefined }}
          onLogout={async () => {
            await api('/v1/auth/logout', { method: 'POST' });
            forgetSale(saleMemory);
            window.history.replaceState(null, '', window.location.pathname);
            setUser(null);
          }}
        />
        <main className="page">
          {tabs.includes(tab) && tab !== 'sell' && (
            <div className="title-row">
              <h1 className="page-title">{LABEL[tab]}</h1>
              <Help key={tab} topic={tab} />
            </div>
          )}
          <Suspense fallback={<Skeleton />}>
            {tabs.length === 0 && (
              <p className="panel">
                Este usuario no tiene pantallas disponibles en este panel. Si es de puerta, use la <a href="/puerta/">app de puerta</a>.
              </p>
            )}
            {tab === 'sell' && seller && (
              <Sell
                canCourtesy={user.permissions.includes('sale.courtesy')}
                canConfirmIdentity={user.permissions.includes('sale.confirm_identity')}
                shiftOpen={!!shift}
                shiftUnverified={shiftUnverified}
                shiftLoading={shift === undefined}
                memory={saleMemory}
                onCart={setSelling}
                onGoShift={() => setTab('shift')}
                onSold={loadShift}
              />
            )}
            {tab === 'shift' && seller && (
              <Shift permissions={user.permissions} shift={shift} unverified={shiftUnverified} onChange={loadShift} />
            )}
            {tab === 'support' && tabs.includes('support') && (
              <Support permissions={user.permissions} initial={find} onUsed={() => setFind('')} />
            )}
            {tab === 'live' && tabs.includes('live') && (
              <Live
                onFind={
                  tabs.includes('support')
                    ? (name) => {
                        setFind(name);
                        setTab('support');
                      }
                    : undefined
                }
              />
            )}
            {tab === 'reports' && tabs.includes('reports') && <Reports permissions={user.permissions} />}
            {tab === 'events' && tabs.includes('events') && <Events />}
            {tab === 'venues' && tabs.includes('venues') && <Venues />}
            {tab === 'users' && tabs.includes('users') && <Users selfId={user.userId} />}
            {tab === 'batches' && tabs.includes('batches') && <Batches />}
            {tab === 'puesto' && tabs.includes('puesto') && <Puesto permissions={user.permissions} />}
            {tab === 'control' && tabs.includes('control') && <Control permissions={user.permissions} />}
          </Suspense>
        </main>
      </div>
      {showQuickNav && (
        <nav className="bottomnav" aria-label="Acceso rápido">
          {quickNav.map((id) => (
            <button
              key={id}
              type="button"
              className={tab === id ? 'bn on' : 'bn'}
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setTab(id)}
            >
              <Icon name={id} size={22} />
              <span>{QUICK_LABEL[id] ?? LABEL[id]}</span>
            </button>
          ))}
          <button type="button" className="bn" aria-controls="rail" aria-expanded={railOpen} onClick={() => toggleRail(true)}>
            <Icon name="more" size={22} />
            <span>Más</span>
          </button>
        </nav>
      )}
    </div>
  );
}
