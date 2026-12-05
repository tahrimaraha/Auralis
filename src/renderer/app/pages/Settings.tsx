import { useState } from 'react';
import type { AppState, AppStatus } from '../../../shared/types';
import { TOGGLE_SHORTCUT } from '../../../shared/constants';
import { api } from '../hooks';
import { Card, PageHead, Pill, Segmented, Toggle } from '../components/ui';

export function SettingsPage({ state, status }: { state: AppState; status: AppStatus | null }) {
  const s = state.settings;
  const [hostMsg, setHostMsg] = useState('');
  const connected = status && Date.now() - status.extensionSeen < 90000;
  return (
    <div className="page">
      <PageHead kicker="Settings" title="Make Auralis yours" />
      <div className="masonry">
        <Card tone="cream">
          <h2>General</h2>
          <Toggle label="Start Auralis when I log in" on={s.launchAtLogin} onChange={(v) => api.updateSettings({ launchAtLogin: v })} />
          <Toggle label="Use all my monitors" on={s.multiMonitor} onChange={(v) => api.updateSettings({ multiMonitor: v })} />
          <Toggle label="Sit on top of windows" hint="Pets can perch on the top edge of other apps' windows." on={s.perchOnWindows} onChange={(v) => api.updateSettings({ perchOnWindows: v })} />
          <Toggle label="Pets play together" on={s.petsInteract} onChange={(v) => api.updateSettings({ petsInteract: v })} />
          <Toggle label="Cursor chasing" on={s.chaseCursor} onChange={(v) => api.updateSettings({ chaseCursor: v })} />
          <Toggle label="Low power mode" hint="Fewer updates per second. Turns on by itself on battery." on={s.lowPower} onChange={(v) => api.updateSettings({ lowPower: v })} />
          <div className="field"><span>App colours</span>
            <Segmented value={s.theme ?? 'blossom'} onChange={(v) => api.updateSettings({ theme: v })} options={[['blossom', '🌸 Blossom'], ['ocean', '🌊 Ocean']]} />
          </div>
        </Card>
        <Card tone="pink">
          <h2>Never in the way</h2>
          <p>Pets ignore clicks everywhere except on their own pixels, and they never take keyboard focus.</p>
          <p>Show or hide every pet with <kbd>{TOGGLE_SHORTCUT.replace('CommandOrControl', '⌘').replace('Alt', '⌥').replace(/\+/g, ' ')}</kbd>, from the 🐾 menu bar icon, or by right-clicking a pet.</p>
          <div className="row">
            <button className="secondary" onClick={() => api.hideAll(30)}>Hide for 30 min</button>
            <button className="secondary" onClick={() => api.showAll()}>Show all</button>
          </div>
        </Card>
        <Card tone="lilac">
          <div className="row between"><h2>Chrome extension</h2><Pill tone={connected ? 'mint' : 'gray'}>{connected ? 'Connected' : 'Not seen yet'}</Pill></div>
          <ol className="howto">
            <li>Open <code>chrome://extensions</code> and turn on <b>Developer mode</b>.</li>
            <li>Click <b>Load unpacked</b> and choose the <code>extension</code> folder.</li>
            <li>Pin Auralis and open its popup. It talks to this app through Chrome Native Messaging, only on this Mac.</li>
          </ol>
          <div className="row wrap">
            <button className="secondary" onClick={() => api.openExtensionFolder()}>Show extension folder</button>
            <button className="secondary" onClick={async () => {
              const r = await api.installNativeHost();
              setHostMsg(r.installed.length ? `Registered with ${r.installed.length} browser${r.installed.length > 1 ? 's' : ''}.` : 'No Chrome-family browser found.');
            }}>Re-register browser bridge</button>
          </div>
          <p className="fine">Bridge: {status?.nativeHostInstalled ? 'registered' : 'not registered'}{hostMsg ? ` · ${hostMsg}` : ''} · Extension ID <code>{status?.extensionId}</code></p>
        </Card>
        <Card tone="mint">
          <h2>Privacy</h2>
          <p>Your photos, pets and schedule are stored only on this Mac. Nothing is uploaded. Cloud features, if added later, will ask first.</p>
          <button className="secondary" onClick={() => api.openDataFolder()}>Open my Auralis folder</button>
          <p className="fine">Window helper: {status?.helperRunning ? 'running' : 'off'} · reads window positions and the front app name only, never window contents.</p>
        </Card>
      </div>
    </div>
  );
}
