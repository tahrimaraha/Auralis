import { useEffect, useState, type DragEvent } from 'react';
import type { AppState } from '../../../shared/types';
import type { CleaningState, MoveRecord } from '../../../shared/cleaning';
import { api, timeLabel } from '../hooks';
import { Card, PageHead, Pill, Segmented, Slider, Toggle } from '../components/ui';

const c = api.cleaning;

function useCleaning(): CleaningState | null {
  const [s, set] = useState<CleaningState | null>(null);
  useEffect(() => {
    c.get().then(set);
    const off = c.onState(set);
    const t = setInterval(() => c.get().then(set), 4000);
    return () => { off(); clearInterval(t); };
  }, []);
  return s;
}

const keys = (sc: string, mac: boolean) =>
  sc.replace('CommandOrControl', mac ? '⌘' : 'Ctrl').replace('Alt', mac ? '⌥' : 'Alt').replace(/\+/g, mac ? ' ' : ' + ');

const STATUS: Record<MoveRecord['status'], [string, string]> = {
  started: ['Started', 'gray'], moved: ['Moved', 'mint'], failed: ['Not moved', 'pink'], cancelled: ['Cancelled', 'gray'], interrupted: ['Interrupted', 'peach'],
};

export function TidyPage({ state }: { state: AppState }) {
  const cs = useCleaning();
  const [msg, setMsg] = useState('');
  const [over, setOver] = useState(false);
  if (!cs) return <div className="page"><PageHead kicker="Tidy up" title="Loading…" /></div>;
  const s = cs.settings;
  const mac = cs.platform === 'darwin';
  const task = cs.task;
  const running = !!task && !['celebrate', 'failed', 'cancelled', 'done'].includes(task.phase);
  const pets = state.pets.filter((p) => p.enabled);

  const assign = async (p: Promise<{ ok: boolean; message: string }>) => { const r = await p; setMsg(r.message); };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    if (files.length > 1) setMsg('One file at a time: taking the first one.');
    void assign(c.assign(c.pathOf(files[0])));
  };

  return (
    <div className="page tidy">
      <PageHead kicker="Tidy up" title="Your pet tidies the Desktop">
        <Pill tone={s.realFiles ? 'peach' : 'mint'}>{s.realFiles ? 'Real files allowed' : 'Test mode: test files only'}</Pill>
      </PageHead>
      <div className="masonry">
        <Card tone="sky">
          <h2>Give the pet a file</h2>
          <label
            className={`dropzone small ${over ? 'over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={onDrop}
            onClick={(e) => { e.preventDefault(); void assign(c.chooseFile()); }}
          >
            <span className="drop-icon">⛑</span>
            <b>Drop a Desktop file here</b>
            <span className="fine">or click to choose one</span>
          </label>
          {msg && <p className="fine">{msg}</p>}
          <ul className="howto">
            <li>{mac ? 'Finder' : 'Explorer'}: right-click a file → <b>Let My Pet Clean This</b>{cs.integration.installed ? '' : ' (add it below)'}.</li>
            <li>Select a file on the Desktop and press <kbd>{keys(cs.shortcut, mac)}</kbd>.</li>
          </ul>
          <p className="fine">Only files directly on your Desktop. One at a time. You see where it goes before anything happens.</p>
        </Card>

        <Card tone={running ? 'peach' : 'cream'}>
          <div className="row between"><h2>Right now</h2>{task?.test && <Pill tone="mint">Test file</Pill>}</div>
          {!task && <p>No job. The pets are doing their own thing.</p>}
          {task && (
            <>
              <p><b>{task.message}</b></p>
              <p className="fine">“{task.fileName}” → {task.toFolder}{task.newName !== task.fileName ? ` (as “${task.newName}”)` : ''}</p>
              <p className="fine">
                File spot: {task.filePosition === 'desktop' ? 'from the Desktop' : 'estimated'} · Folder spot: {task.folderPosition === 'desktop' ? 'from the Desktop' : 'estimated'}
              </p>
              {running && <div className="row"><button className="secondary" disabled={task.phase === 'moving'} onClick={async () => setMsg((await c.cancel()).message)}>Stop (leave the file where it is)</button></div>}
            </>
          )}
        </Card>

        <Card tone="mint">
          <h2>Test mode</h2>
          <Toggle
            label="Move real files"
            hint="Off: the pet only moves the test files below. Turning it on asks first."
            on={s.realFiles}
            onChange={(v) => void c.setRealFiles(v)}
          />
          <p className="fine">Test files are small dummy files on your Desktop, named “Auralis Test - …”. They go into the folder “Auralis Test Destination”. One of them is a script, which the pet must refuse; one has a name that is already taken in the test folder.</p>
          <div className="row wrap">
            <button className="secondary" onClick={async () => { const made = await c.createTestFiles(); if (made.length) setMsg(`${made.length} test files are on your Desktop.`); }}>Create test files</button>
            {cs.testFolder && <button className="secondary" onClick={() => c.reveal(cs.testFolder!)}>Show test folder</button>}
          </div>
          {cs.testFiles.length > 0 && (
            <ul className="tidy-list">
              {cs.testFiles.map((f) => (
                <li key={f.path}>
                  <span>{f.name}</span>
                  {f.present ? <button className="link" disabled={running} onClick={() => void assign(c.assign(f.path))}>Tidy it</button> : <span className="fine">moved</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card tone="lilac">
          <h2>Where files go</h2>
          <ul className="tidy-list">
            {cs.rules.map((r) => (
              <li key={r.category}>
                <div>
                  <b>{r.label}</b>
                  <div className="fine">
                    {r.folder ? (r.ok ? r.folder : `⚠ ${r.problem}`) : r.suggestion ? `Not set (will suggest ${r.suggestion})` : 'Not set: the pet asks the first time'}
                  </div>
                </div>
                <div className="row tight">
                  <button className="link" onClick={() => c.chooseRule(r.category)}>Choose…</button>
                  {!r.folder && <button className="link" onClick={() => c.createRule(r.category)}>Create</button>}
                  {r.folder && <button className="link" onClick={() => c.clearRule(r.category)}>Clear</button>}
                </div>
              </li>
            ))}
          </ul>
          <p className="fine">Folders must exist, be writable and be on the same drive as the Desktop. Auralis never makes a folder unless you click Create.</p>
        </Card>

        <Card tone="pink">
          <h2>The worker</h2>
          <div className="field"><span>Who does it</span>
            <select value={s.petId ?? ''} onChange={(e) => c.update({ petId: e.target.value || undefined })}>
              <option value="">Whoever is free</option>
              {pets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <Slider label="Speed" value={s.speed} min={0.5} max={2.5} step={0.1} format={(v) => `${v.toFixed(1)}×`} onChange={(v) => c.update({ speed: v })} />
          <Toggle label="Run instead of walk" on={s.run} onChange={(v) => c.update({ run: v })} />
          <Slider label="Picking up" value={s.pickupMs} min={500} max={3000} step={100} format={(v) => `${(v / 1000).toFixed(1)} s`} onChange={(v) => c.update({ pickupMs: v })} />
          <Slider label="Putting it in" value={s.deliverMs} min={500} max={3000} step={100} format={(v) => `${(v / 1000).toFixed(1)} s`} onChange={(v) => c.update({ deliverMs: v })} />
          <Slider label="Celebrating" value={s.celebrateMs} min={800} max={6000} step={100} format={(v) => `${(v / 1000).toFixed(1)} s`} onChange={(v) => c.update({ celebrateMs: v })} />
          <div className="field"><span>Celebration</span>
            <Segmented value={s.celebration} onChange={(v) => c.update({ celebration: v })} options={[['hop', 'Happy hops'], ['purr', 'Purr'], ['roll', 'Roll over']]} />
          </div>
          <Toggle label="Work sounds" on={s.sound} onChange={(v) => c.update({ sound: v })} />
        </Card>

        <Card tone="cream">
          <div className="row between"><h2>{mac ? 'Finder Quick Action' : cs.platform === 'win32' ? 'Right-click menu' : 'Right-click menu'}</h2>
            <Pill tone={cs.integration.installed ? 'mint' : 'gray'}>{cs.integration.installed ? 'Added' : 'Not added'}</Pill></div>
          <p>{cs.integration.detail}</p>
          {cs.integration.kind !== 'none' && (
            <div className="row wrap">
              {!cs.integration.installed
                ? <button className="secondary" onClick={() => c.installIntegration()}>Add “Let My Pet Clean This”…</button>
                : <button className="secondary" onClick={() => c.removeIntegration()}>Remove it</button>}
            </div>
          )}
          <p className="fine">{mac
            ? <>Lives in <code>{cs.integration.location}</code>. Turn it off in System Settings → Keyboard → Keyboard Shortcuts → Services, or remove it here.</>
            : <>Registry key <code>{cs.integration.location}</code> (your account only, no administrator rights).</>}</p>
        </Card>

        <Card tone="cream" className="tidy-history">
          <h2>History</h2>
          {cs.history.length === 0 && <p className="fine">Nothing tidied yet.</p>}
          <ul className="tidy-list">
            {cs.history.map((h) => (
              <li key={h.id}>
                <div>
                  <b>{h.originalName}</b>{h.newName !== h.originalName && <> → {h.newName}</>}
                  <div className="tidy-tags">
                    <Pill tone={STATUS[h.status][1]}>{STATUS[h.status][0]}</Pill>
                    {h.test && <Pill tone="mint">test</Pill>}
                    {h.undo === 'done' && <Pill tone="sky">put back</Pill>}
                  </div>
                  <div className="fine">{new Date(h.time).toLocaleDateString()} {timeLabel(h.time)} · to {h.destination}</div>
                  {h.error && <div className="fine">{h.error}</div>}
                  {h.undo === 'failed' && <div className="fine">⚠ Could not put it back: {h.undoError}</div>}
                </div>
                <div className="row tight">
                  {h.status === 'moved' && h.undo !== 'done' && <button className="link" onClick={() => c.undo(h.id)}>Put back</button>}
                  {h.status === 'moved' && h.undo !== 'done' && <button className="link" onClick={() => c.reveal(h.destination)}>Show</button>}
                </div>
              </li>
            ))}
          </ul>
          <p className="fine">Kept in <code>{cs.historyFile}</code>.</p>
        </Card>

        <Card tone="sky">
          <h2>What the pet never does</h2>
          <ul className="howto">
            <li>Never deletes or overwrites anything.</li>
            <li>Never touches files that are not directly on the Desktop, and never moves anything you did not give it.</li>
            <li>Never moves folders, apps, programs, installers, scripts, shortcuts, aliases, hidden or system files.</li>
            <li>Never makes a folder without asking, and never moves between drives.</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
