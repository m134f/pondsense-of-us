import { useEffect, useRef, type MouseEvent } from 'react';
import { BarChart3, CalendarDays, Clock3, Fish, History, House, LogOut, Menu, Radio, UserRound, X } from 'lucide-react';
import { farmerBrand } from '../lib/farmerBrand';

type Props = {
  path: string;
  lang: 'en' | 'tl';
  name: string;
  fishpen: string;
  clockText: string;
  navigate: (path: string) => void;
  setLang: (lang: 'en' | 'tl') => void;
  onLogout: () => void;
};

export const farmerAccountLabel = (lang: Props['lang']) => lang === 'tl' ? 'Account at Settings' : 'Account & Settings';

export function FarmerLanguage({ lang, setLang }: Pick<Props, 'lang' | 'setLang'>) {
  return <div className="farmer-language" role="group" aria-label={lang === 'tl' ? 'Wika' : 'Language'}>
    <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')}>English</button>
    <button type="button" aria-pressed={lang === 'tl'} onClick={() => setLang('tl')}>Filipino</button>
  </div>;
}

export function FarmerNavigation({ path, lang, name, fishpen, clockText, navigate, setLang, onLogout }: Props) {
  const tl = lang === 'tl';
  const drawer = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const mobile = window.matchMedia('(max-width: 900px)');
    const closeOnDesktop = () => { if (!mobile.matches) drawer.current?.close(); };
    mobile.addEventListener('change', closeOnDesktop);
    return () => mobile.removeEventListener('change', closeOnDesktop);
  }, []);
  useEffect(() => { drawer.current?.close(); }, [path]);

  const links = [
    { href: '/dashboard', label: tl ? 'Tahanan' : 'Home', Icon: House },
    { href: '/fish-suitability', label: tl ? 'Tugma ng Isda' : 'Fish Suitability', Icon: Fish },
    { href: '/analysis', label: tl ? 'Pagsusuri' : 'Analysis', Icon: BarChart3 },
    { href: '/history', label: tl ? 'Kasaysayan' : 'Session History', Icon: History },
    { href: '/harvest', label: tl ? 'Pag-aani' : 'Harvest', Icon: CalendarDays },
    { href: '/profile', label: farmerAccountLabel(lang), Icon: UserRound },
  ];
  const follow = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    drawer.current?.close();
    if (path !== href) navigate(href);
  };
  const navLink = ({ href, label, Icon }: typeof links[number]) => <a key={href} href={href} aria-current={path === href || (href === '/profile' && path === '/profile/device-sms') ? 'page' : undefined} onClick={e => follow(e, href)}>
    <Icon size={19} aria-hidden="true" /><span>{label}</span>
  </a>;
  const brand = <a className="farmer-brand" href="/dashboard" onClick={e => follow(e, '/dashboard')}>
    <img src={farmerBrand.logo} alt="" width="32" height="32" /><span>{farmerBrand.name}</span>
  </a>;
  const menuLabel = tl ? 'Menu ng may-ari' : 'Farmer navigation';
  const logoutLabel = tl ? 'Mag-logout' : 'Logout';
  return <>
    <aside className="farmer-nav">
      <div className="farmer-brand-bar">{brand}</div>
      <nav className="farmer-nav-links" aria-label={menuLabel}>
        <p className="farmer-nav-caption">{tl ? 'Para sa May-ari' : 'Farmer Workspace'}</p>
        {links.map(navLink)}
      </nav>
      <div className="farmer-nav-footer"><button type="button" onClick={onLogout}><LogOut size={18} aria-hidden="true" />{logoutLabel}</button></div>
    </aside>
    <header className="farmer-topbar">
      <div className="farmer-topbar-brand">
        <button type="button" className="farmer-icon-button farmer-menu-toggle" aria-label={tl ? 'Buksan ang menu' : 'Open menu'} aria-haspopup="dialog" aria-controls="farmer-drawer"
          onClick={() => {
            if (!drawer.current || drawer.current.open) return;
            drawer.current.showModal();
            closeButton.current?.focus({ preventScroll: true });
          }}><Menu size={21} aria-hidden="true" /></button>
        {brand}
      </div>
      <span className="farmer-topbar-pen"><Radio size={16} aria-hidden="true" /><span>{fishpen}</span></span>
      <div className="farmer-topbar-account"><span className="farmer-topbar-clock"><Clock3 size={16} aria-hidden="true" />{clockText}</span><FarmerLanguage lang={lang} setLang={setLang} /><a href="/profile" onClick={e => follow(e, '/profile')} aria-label={`${farmerAccountLabel(lang)}: ${name}`}><UserRound size={17} aria-hidden="true" /><span>{name}</span></a></div>
    </header>
    <dialog id="farmer-drawer" className="farmer-drawer" ref={drawer} aria-label={menuLabel} onClick={e => { if (e.target === e.currentTarget) drawer.current?.close(); }}>
      <div className="farmer-drawer-content">
        <div className="farmer-drawer-header farmer-brand-bar">
          {brand}
          <form method="dialog"><button ref={closeButton} className="farmer-icon-button" aria-label={tl ? 'Isara' : 'Close'}><X size={21} aria-hidden="true" /></button></form>
        </div>
        <nav className="farmer-nav-links" aria-label={menuLabel}>
          <p className="farmer-nav-caption">{tl ? 'Para sa May-ari' : 'Farmer Workspace'}</p>
          {links.map(navLink)}
        </nav>
        <div className="farmer-drawer-language"><FarmerLanguage lang={lang} setLang={setLang} /></div>
        <div className="farmer-nav-footer"><button type="button" onClick={() => { drawer.current?.close(); onLogout(); }}><LogOut size={18} aria-hidden="true" />{logoutLabel}</button></div>
      </div>
    </dialog>
  </>;
}
