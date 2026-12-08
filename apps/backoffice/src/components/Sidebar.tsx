import { ThemeSwitch } from '@acceso/design/ThemeSwitch';
import { type ReactNode, useEffect, useRef, useState } from 'react';

// Íconos con el trazo de lucide, en línea para no sumar una dependencia.
const P: Record<string, ReactNode> = {
  puesto: (
    <>
      <rect x="3" y="3" width="7" height="9" />
      <rect x="14" y="3" width="7" height="5" />
      <rect x="14" y="12" width="7" height="9" />
      <rect x="3" y="16" width="7" height="5" />
    </>
  ),
  sell: (
    <>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M2 10h20" />
    </>
  ),
  shift: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </>
  ),
  support: (
    <>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </>
  ),
  live: <path d="M22 12h-4l-3 9L9 3l-3 9H2" />,
  reports: <path d="M12 20V10M18 20V4M6 20v-4" />,
  control: (
    <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
  ),
  events: (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </>
  ),
  venues: (
    <>
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  batches: <path d="m12 2 10 5-10 5L2 7zM2 17l10 5 10-5M2 12l10 5 10-5" />,
  logout: <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />,
  chevron: <path d="m9 18 6-6-6-6" />,
  more: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
};

export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="sb-icon"
    >
      {P[name]}
    </svg>
  );
}

export type SidebarGroup = { name: string; ids: string[] };

export function Sidebar({
  open,
  shift,
  groups,
  active,
  labels,
  onSelect,
  userName,
  roleName,
  onLogout,
  hints,
}: {
  open: boolean;
  shift: ReactNode;
  groups: SidebarGroup[];
  active: string;
  labels: Record<string, string>;
  onSelect: (id: string) => void;
  userName: string;
  roleName: string;
  onLogout: () => void;
  /** Texto solo para lectores de pantalla por ítem (por ejemplo, turno cerrado). */
  hints: Record<string, string | undefined>;
}) {
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [menuOpen, setMenuOpen] = useState(false);
  const meRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const away = (e: Event) => !meRef.current?.contains(e.target as Node) && setMenuOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenuOpen(false);
      meRef.current?.querySelector<HTMLElement>('.sb-avatar')?.focus();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [menuOpen]);
  return (
    <div className={open ? 'sb' : 'sb sb-closed'} id="rail">
      <div className="sb-inner">
        <div className="sb-brand">
          <svg width="24" height="24" viewBox="0 0 28 28" aria-hidden="true" focusable="false" className="brand-mark">
            <rect x="0.5" y="0.5" width="27" height="27" fill="none" stroke="currentColor" />
            <path d="M0 28 L28 0" stroke="currentColor" strokeWidth="3" />
          </svg>
          <span className="sb-brand-name">Taquilla · Acceso</span>
        </div>

        {shift && <div className="sb-shift">{shift}</div>}

        <nav className="sb-scroll" aria-label="Secciones">
          {groups.map((g) => {
            // Como riel no hay rótulos de grupo que desplegar: se ven todos los iconos.
            const isFolded = open && !!folded[g.name];
            return (
              <section key={g.name} className="sb-group">
                <button
                  type="button"
                  className="sb-heading"
                  aria-expanded={!isFolded}
                  onClick={() => setFolded({ ...folded, [g.name]: !isFolded })}
                >
                  {g.name}
                  <span className={isFolded ? 'sb-chev' : 'sb-chev open'}>
                    <Icon name="chevron" size={14} />
                  </span>
                </button>
                <div className={isFolded ? 'sb-items folded' : 'sb-items'} inert={isFolded}>
                  <ul>
                    {g.ids.map((id) => (
                      <li key={id}>
                        <button
                          type="button"
                          className={active === id ? 'sb-item on' : 'sb-item'}
                          aria-current={active === id ? 'page' : undefined}
                          onClick={() => onSelect(id)}
                          title={open ? undefined : labels[id]}
                        >
                          <Icon name={id} />
                          <span className="sb-label">{labels[id]}</span>
                          {hints[id] && <span className="sr-only"> ({hints[id]})</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            );
          })}
        </nav>

        <div className="sb-foot">
          <div className="sb-me" ref={meRef}>
            <div className="sb-menu" id="sb-user-menu" inert={!menuOpen}>
              <p className="sb-menu-who">
                <strong>{userName}</strong>
                <span>{roleName}</span>
              </p>
              <div className="sb-menu-row">
                <span className="sb-menu-label">Apariencia</span>
                <ThemeSwitch />
              </div>
            </div>
            <button
              type="button"
              className="sb-avatar"
              aria-label={`${userName}, ${roleName}. Opciones de tema`}
              title={`${userName} · ${roleName}`}
              aria-haspopup="true"
              aria-expanded={menuOpen}
              aria-controls="sb-user-menu"
              onClick={() => setMenuOpen(!menuOpen)}
            >
              {userName.charAt(0).toUpperCase()}
            </button>
            <button type="button" className="sb-item" onClick={onLogout} title={open ? undefined : 'Salir'}>
              <Icon name="logout" />
              <span className="sb-label">Salir</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
