import { useEffect, useState } from 'react';
import { api, useAppState, useStatus } from './hooks';
import { Welcome } from './pages/Welcome';
import { Dashboard } from './pages/Dashboard';
import { Upload } from './pages/Upload';
import { Studio } from './pages/Studio';
import { Preview } from './pages/Preview';
import { Schedule } from './pages/Schedule';
import { SettingsPage } from './pages/Settings';
import { MyScreen } from './pages/MyScreen';
import { ItemsPage } from './pages/Items';
import { TidyPage } from './pages/Tidy';
import logo from '../../../assets/brand/logo.png';

export type Nav = (page: string) => void;

const NAV: Array<[string, string, string]> = [
  ['dashboard', 'Dashboard', '⌂'],
  ['upload', 'Upload a pet', '+'],
  ['studio', 'Studio', '✎'],
  ['preview', 'Preview', '▶'],
  ['screen', 'My screen', '▣'],
  ['garden', 'Plants', '✿'],
  ['photos', 'Photos', '❏'],
  ['ocean', 'Ocean', '≋'],
  ['tidy', 'Tidy up', '⛑'],
  ['schedule', 'Schedule', '◷'],
  ['settings', 'Settings', '⚙'],
];

export function App() {
  const state = useAppState();
  const status = useStatus();
  const [route, setRoute] = useState(() => location.hash.slice(1) || 'dashboard');
  const nav: Nav = (page) => { location.hash = page; setRoute(page); };
  useEffect(() => api.onNavigate(nav), []);
  const theme = state?.settings.theme ?? 'blossom';
  useEffect(() => { document.body.classList.toggle('theme-ocean', theme === 'ocean'); }, [theme]);
  useEffect(() => {
    const f = () => setRoute(location.hash.slice(1) || 'dashboard');
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  if (!state) return <div className="loading">Waking the pets…</div>;
  const [page, arg] = route.split('/');
  if (page === 'welcome') return <Welcome state={state} nav={nav} />;
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <img className="brand-logo" src={logo} alt="Auralis" draggable={false} />
          <div className="brand-tag">A little world that lives on your screen.</div>
        </div>
        <nav>
          {NAV.map(([id, label, icon]) => (
            <button key={id} className={page === id ? 'active' : ''} onClick={() => nav(id)}>
              <span className="nav-icon">{icon}</span>{label}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className={`status-dot ${status?.directive.visible ? 'on' : ''}`} />
          <span>{status?.directive.reason ?? '…'}</span>
        </div>
        <button className="ghost small" onClick={() => nav('welcome')}>Show welcome</button>
      </aside>
      <main className="content" key={page}>
        {page === 'dashboard' && <Dashboard state={state} status={status} nav={nav} />}
        {page === 'upload' && <Upload state={state} nav={nav} />}
        {page === 'studio' && <Studio state={state} petId={arg} nav={nav} />}
        {page === 'preview' && <Preview state={state} petId={arg} />}
        {page === 'screen' && <MyScreen state={state} nav={nav} />}
        {page === 'garden' && <ItemsPage key="plant" state={state} kind="plant" />}
        {page === 'photos' && <ItemsPage key="photo" state={state} kind="photo" />}
        {page === 'ocean' && <ItemsPage key="ocean" state={state} kind="ocean" />}
        {page === 'tidy' && <TidyPage state={state} />}
        {page === 'schedule' && <Schedule state={state} status={status} />}
        {page === 'settings' && <SettingsPage state={state} status={status} />}
      </main>
    </div>
  );
}
