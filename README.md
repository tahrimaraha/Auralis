# Auralis

**A little world that lives on your screen.**

Auralis turns your pet into a tiny animated companion that lives on your desktop: it walks along the bottom of your screen, naps in corners, perches on top of app windows, chases your cursor, reacts when you click it, and can be picked up and dropped. A Chrome extension controls it from the browser and can bring pets onto web pages too.

Kiara (ginger cat) and Eren (black tabby) are the first built-in pets, built from the pixel-art sprite sheets in `assets/source/v2/`: real multi-frame cycles for walking, running, sleeping, lying down, jumping, stretching, playing, grooming and rolling, plus art of the two of them together.

`npm run sprites` finds every drawing on the sheets by itself, scales the three sheets to one cat size, lines each cycle up on a shared floor line, and writes the packs. Which drawing goes into which animation is listed in `catAnimations()` in `scripts/build-sprites.mjs`. Add `-- --review` to also write a contact sheet per cat to `assets/source/v2/review/`. The previous packs and their build script are kept in `assets/source/v1-packs/` and `scripts/build-sprites-v1.mjs`.

## Run it

```bash
npm install
npm run helper      # builds the small macOS window helper (needs Xcode command line tools)
npm run dev         # starts the app with live reload
```

Pets appear right away. The 🐾 menu bar icon has show/hide, nap, focus and mode controls. `⌘⌥P` shows or hides every pet.

```bash
npm test            # scheduler and behavior engine tests
npm run typecheck
npm run sprites     # rebuild Kiara and Eren's packs from the source sheets
```

### Chrome extension

1. Start the app once (it registers the browser bridge).
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose the `extension/` folder.
3. Pin Auralis and open the popup.

## How it fits together

```
┌──────────────── Electron main process ────────────────┐
│ Scheduler ─► Behavior engine ─► Overlay manager ──────┼──► one transparent, click-through,
│     ▲             ▲    ▲                              │    always-on-top window per monitor
│ Store (JSON)   Cursor  Window helper (Swift, macOS)   │
│ Pet assets     tracker  window edges + front app      │
│ Bridge (Unix socket) ◄────────────────────────────────┼─── native host ◄── Chrome extension
└───────────────────────────────────────────────────────┘
        ▲ IPC (preload)
   React dashboard: Welcome · Upload · Studio · Preview · Dashboard · Schedule · Settings
```

| Module | Where |
| --- | --- |
| Pet rendering engine (frames, procedural motion, particles, pixel hit-testing) | `src/renderer/lib/sprites.ts` |
| Animation controller (animation definitions per pack) | `src/shared/types.ts`, `assets/pets/*/pet.json` |
| Behavior engine (walk, run, fall, jump onto windows, chase, nap, meet friends, drag) | `src/main/engine/behavior.ts` |
| Surfaces (screen bottoms, visible window top edges) | `src/main/engine/world.ts` |
| Cursor tracking and the main loop | `src/main/index.ts` |
| Activity scheduler (Always, Scheduled, Focus, Sleep, Random, Manual) | `src/shared/schedule.ts` |
| Pet asset manager | `src/main/packs.ts`, `src/main/store.ts` |
| Desktop window manager (overlays, click-through) | `src/main/overlay.ts`, `src/renderer/overlay/` |
| Browser extension communication | `src/main/bridge.ts`, `src/main/nativeHost.ts`, `native-host/`, `extension/` |
| Photo-to-sprite pipeline | `src/renderer/lib/photo.ts`, `src/renderer/lib/templateCat.ts` |

### Why Electron and not Tauri

Electron's `setIgnoreMouseEvents(true, { forward: true })` lets the overlay ignore clicks while still receiving mouse movement, so the page can tell when the cursor is over a pet's pixels and catch clicks only there. Tauri has no equivalent forwarding, and its transparent windows on macOS need a private API. Electron costs more memory, so the engine ticks fast only while something moves and the overlay redraws at 8 fps when pets sleep.

### Never in the way

- Overlay windows are `focusable: false`, so they cannot take keyboard focus.
- Clicks pass through everywhere except a pet's own opaque pixels.
- Hide all pets from the menu bar, the shortcut, the extension or a pet's right-click menu, for 15 min, an hour or until you show them again.

### Extension ↔ desktop

The extension uses **Chrome Native Messaging**. Chrome starts `native-host/petverse-host.mjs` (through a launcher the app registers) only for the Auralis extension ID. The host relays JSON over a Unix domain socket in the app's data folder to the running app. No network port is opened. If the app isn't running, the popup says so and web-page pets keep working from cached art. The desktop app never depends on Chrome.

### Photo to sprite

Local first. Photos stay on the device.

1. Cut the pet out (flood fill from the photo edges; busy backgrounds fall back to a centre crop).
2. Find the main fur colours (k-means) and guess the pattern (solid, tabby, tuxedo, patches, colour points).
3. Click the pet's eye in the photo to take its exact eye colour.
4. A generator draws the pet. The built-in one draws a complete pixel-art pet with real walk and run leg cycles, sleep, jump, stretch, play, groom and roll poses. You can also import a hand-made grid sprite sheet.

Generators are pluggable (`GENERATORS` in `photo.ts`). An AI generator slot exists but is switched off. It would have to ask before any photo leaves the device.

## Tidy up: the pet as a desktop-cleaning assistant

Give a pet one file from your Desktop and it puts on a little yellow
construction helmet, walks to the file's icon, picks it up in its mouth,
carries it to the right folder, drops it in and celebrates. The real file
is moved at the moment it is dropped, then checked. If the move does not
work, the pet does not celebrate and the file stays where it was.

**Ways to give it a file**
- macOS: Finder → right-click → Quick Actions → **Let My Pet Clean This**.
  Add or remove it from Tidy up; it lives in
  `~/Library/Services/Let My Pet Clean This.workflow`. You can also turn
  it off in System Settings → Keyboard → Keyboard Shortcuts → Services, or
  move that file to the Trash.
- Windows: Explorer → right-click → **Let My Pet Clean This** (on Windows 11
  under "Show more options"). Adding it writes only
  `HKCU\Software\Classes\*\shell\AuralisClean` (`(Default)`, `Icon`, and
  `command` = `"<Auralis.exe>" --clean "%1"`). No administrator rights are
  needed. "Remove it" in Tidy up deletes exactly that key.
- Select a file on the Desktop and press **⌘⌥K / Ctrl+Alt+K**.
- Drop a file onto Tidy up's drop zone, or click it to choose a file.
- Cancel a job by right-clicking the pet, from the tray menu, with
  **⌘⌥. / Ctrl+Alt+.**, from Tidy up, or by picking the pet up.

**Safety rules (enforced in `src/main/cleaning/safety.ts` and `mover.ts`)**
- Nothing is ever deleted.
- Nothing is ever overwritten. A move is a hard link (which fails if the
  name is taken), then a check that it is the same file, then removing the
  old name.
- Only regular files directly on the Desktop are moved, and only when you
  ask, one at a time.
- Never moved: folders, apps, executables, installers, scripts, shortcuts,
  aliases, links, hidden files and system files (the list is in
  `src/shared/cleaning.ts`).
- Moves only go to an existing, writable folder on the same drive.
- A folder is created only when you click the button that says so.
- You see the destination before every move, and can cancel until the
  file is dropped.
- If a name is taken, the pet offers "name (2)", another folder, or
  cancel.
- Every move is recorded in `cleaning-history.json` in the app data
  folder, and can be put back from History. A put-back never overwrites;
  if it fails, the record is kept.
- **Test mode is on by default.** Until you switch on "Move real files"
  (which asks first), only the dummy `Auralis Test - …` files made by
  "Create test files" can be moved, and only into
  `Auralis Test Destination`.

**Where the icons are**
- macOS: Auralis asks Finder for the two icons' `desktop position`. This
  needs the Automation permission for Finder, and Auralis explains this
  before macOS asks.
- Windows: Auralis reads Explorer's desktop `IFolderView` through
  PowerShell, then converts from physical pixels to Electron points
  (DPI-aware).
- If a position cannot be read (no permission, the folder is not on the
  Desktop, or the spot is off every screen), Auralis uses an estimate and
  draws a dashed "estimated spot" outline there.
- If the screens change during a job, the job is cancelled and nothing is
  moved.

**Any pet.** The helmet and carry point are worked out from the pet's own
frame pixels (the top of its head and the tip of its snout or beak on the
side it faces), so they work for any species. They are drawn as separate
layers; the pet's art is not changed.

**Testing.** `npm test` covers the safety rules, the no-overwrite mover,
history and undo, crash recovery, and the pet's job sequence (including
failure, cancel and grab). For unattended runs of the real app,
`AURALIS_CLEAN_AUTOCONFIRM=1` answers the dialogs for test files only, and
only in a development build.

## Platforms

| Platform | Status |
| --- | --- |
| macOS | Working: overlays, click-through, window perching and focus-app detection (Swift helper). |
| Windows | Overlay, click-through, tray and extension bridge (named pipe, registry entries) are written for it but not tested on Windows yet. Window perching and focus detection need a Windows helper. |
| Linux | Same as Windows; click-through depends on the compositor. |
| iPhone | iOS does not allow apps to draw over other apps. Auralis there would be a normal app plus home-screen widgets and Live Activities. |
| Android | Overlay pets are possible with the "display over other apps" permission, as a native (Kotlin) port of the engine. |

## Roadmap

1. **MVP (this version):** desktop pets, behaviors, scheduler, dashboard, extension, local photo pipeline.
2. Packaging: signed macOS and Windows installers (electron-builder), auto-start tested on both.
3. Windows window helper (EnumWindows) for perching and focus detection.
4. More species templates (dogs, bunnies) and a pose editor for imported sheets.
5. Optional AI sprite generation, opt-in with explicit consent per upload.
6. Android overlay app sharing the pet pack format; iOS widgets.
