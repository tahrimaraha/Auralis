import type { AppState } from '../../../shared/types';
import type { Nav } from '../App';
import { api } from '../hooks';
import { PetCanvas } from '../components/PetCanvas';
import logo from '../../../../assets/brand/logo.png';

export function Welcome({ state, nav }: { state: AppState; nav: Nav }) {
  const kiara = state.packs.find((p) => p.id === 'kiara');
  const eren = state.packs.find((p) => p.id === 'eren');
  const finish = async (page: string) => {
    await api.updateSettings({ onboarded: true });
    nav(page);
  };
  return (
    <div className="welcome">
      <div className="welcome-card">
        <img className="welcome-logo" src={logo} alt="Auralis" draggable={false} />
        <h1 className="hero-title"><span>A little world that lives on your screen.</span></h1>
        <p className="lead">
          Turn photos of your real pet into a tiny animated friend that walks across your desktop, naps on your windows,
          chases your cursor and keeps you company while you work.
        </p>
        <div className="stage-strip">
          {kiara && <PetCanvas pack={kiara} roam size={92} width={400} height={140} />}
          {eren && <PetCanvas pack={eren} roam size={92} width={400} height={140} />}
        </div>
        <ol className="steps">
          <li><b>1</b><span><strong>Upload</strong> a few photos of your pet</span></li>
          <li><b>2</b><span><strong>Customize</strong> name, personality, size and schedule</span></li>
          <li><b>3</b><span><strong>Watch</strong> them live on your desktop, above every app</span></li>
        </ol>
        <div className="welcome-actions">
          <button className="primary big" onClick={() => finish('dashboard')}>Meet Kiara &amp; Eren</button>
          <button className="secondary big" onClick={() => finish('upload')}>Upload my own pet</button>
        </div>
        <p className="fine">Photos stay on this Mac. Nothing is uploaded unless you turn on a cloud feature and say yes.</p>
      </div>
    </div>
  );
}
