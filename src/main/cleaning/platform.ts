// The operating-system side of desktop cleaning: where icons are on the
// Desktop, which file is selected, and the right-click integration.
//
// macOS: Finder answers AppleScript questions about Desktop icons
//   ("desktop position of item ..."), which needs the Automation permission
//   for Finder (macOS asks the first time). The right-click entry is a Finder
//   Quick Action in ~/Library/Services that hands the file to Auralis over
//   its local socket.
// Windows: Explorer's desktop is an IFolderView reachable through
//   IShellWindows; a small PowerShell script (with C# for the COM interfaces)
//   reads icon positions and the selection. The right-click entry is a key
//   under HKEY_CURRENT_USER\Software\Classes\*\shell (no admin rights needed).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface IconSpot {
  /** Centre of the icon image, in screen points (Electron's global coordinates). */
  x: number;
  y: number;
  /** Icon size in points. */
  size: number;
}

function run(cmd: string, args: string[], timeout = 8000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim()));
      else resolve(stdout);
    });
  });
}

// ------------------------------------------------------------------ macOS

const MAC_POSITIONS = `
on run argv
  set out to ""
  tell application "Finder"
    set sz to 64
    try
      set sz to icon size of icon view options of window of desktop
    end try
    set out to "size" & tab & sz & linefeed
    repeat with n in argv
      try
        set p to desktop position of item (n as text) of desktop
        set out to out & n & tab & (item 1 of p) & tab & (item 2 of p) & linefeed
      end try
    end repeat
  end tell
  return out
end run`;

const MAC_SELECTION = `
tell application "Finder"
  set out to ""
  repeat with i in (get selection)
    set out to out & POSIX path of (i as alias) & linefeed
  end repeat
  return out
end tell`;

// ---------------------------------------------------------------- Windows

/** C# for the Explorer desktop's IFolderView (see Raymond Chen, "Manipulating the positions of desktop icons"). */
const WIN_SCRIPT = String.raw`
param([string]$Mode)
$ErrorActionPreference = 'Stop'
$src = @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class AuralisDesktop {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L; public int T; public int R; public int B; }
  [ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IServiceProvider { [PreserveSig] int QueryService(ref Guid s, ref Guid r, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [ComImport, Guid("000214E2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellBrowser {
    void GetWindow(out IntPtr h); void ContextSensitiveHelp(int f);
    void InsertMenusSB(IntPtr a, IntPtr b); void SetMenuSB(IntPtr a, IntPtr b, IntPtr c); void RemoveMenusSB(IntPtr a);
    void SetStatusTextSB(IntPtr a); void EnableModelessSB(int f); void TranslateAcceleratorSB(IntPtr a, ushort w);
    void BrowseObject(IntPtr p, uint f); void GetViewStateStream(uint m, out IntPtr s); void GetControlWindow(uint id, out IntPtr h);
    void SendControlMsg(uint id, uint m, IntPtr w, IntPtr l, out IntPtr r);
    void QueryActiveShellView([MarshalAs(UnmanagedType.IUnknown)] out object v);
  }
  [ComImport, Guid("000214E3-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellView { void GetWindow(out IntPtr h); }
  [ComImport, Guid("cde725b0-ccc9-4519-917e-325d72fab4ce"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFolderView {
    void GetCurrentViewMode(out uint m); void SetCurrentViewMode(uint m);
    void GetFolder(ref Guid r, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    void Item(int i, out IntPtr pidl); void ItemCount(uint f, out int n);
    void Items(uint f, ref Guid r, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    void GetSelectionMarkedItem(out int i); void GetFocusedItem(out int i);
    void GetItemPosition(IntPtr pidl, out POINT p); void GetSpacing(out POINT p);
  }
  [ComImport, Guid("000214E6-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellFolder {
    void ParseDisplayName(IntPtr a, IntPtr b, IntPtr c, IntPtr d, IntPtr e, IntPtr f); void EnumObjects(IntPtr a, uint b, IntPtr c);
    void BindToObject(IntPtr a, IntPtr b, IntPtr c, IntPtr d); void BindToStorage(IntPtr a, IntPtr b, IntPtr c, IntPtr d);
    [PreserveSig] int CompareIDs(IntPtr a, IntPtr b, IntPtr c); void CreateViewObject(IntPtr a, IntPtr b, IntPtr c);
    void GetAttributesOf(uint a, IntPtr b, IntPtr c); void GetUIObjectOf(IntPtr a, uint b, IntPtr c, IntPtr d, IntPtr e, IntPtr f);
    void GetDisplayNameOf(IntPtr pidl, uint flags, IntPtr strret);
  }
  [ComImport, Guid("000214F2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IEnumIDList { [PreserveSig] int Next(uint n, out IntPtr pidl, out uint got); }
  [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] static extern int StrRetToBuf(IntPtr s, IntPtr pidl, StringBuilder b, uint n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("ole32.dll")] static extern void CoTaskMemFree(IntPtr p);

  static IFolderView View(out IntPtr hwnd) {
    Type t = Type.GetTypeFromCLSID(new Guid("9BA05972-F6A8-11CF-A442-00A0C90A8F39"));
    dynamic windows = Activator.CreateInstance(t);
    object loc = 0; object empty = null; int h;
    object disp = windows.FindWindowSW(ref loc, ref empty, 8, out h, 1);
    Guid sTop = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837"), iBrowser = typeof(IShellBrowser).GUID;
    object b; ((IServiceProvider)disp).QueryService(ref sTop, ref iBrowser, out b);
    object v; ((IShellBrowser)b).QueryActiveShellView(out v);
    ((IShellView)v).GetWindow(out hwnd);
    return (IFolderView)v;
  }
  static string NameOf(IShellFolder f, IntPtr pidl) {
    IntPtr s = Marshal.AllocCoTaskMem(1024);
    try { f.GetDisplayNameOf(pidl, 0x8000, s); var sb = new StringBuilder(1024); StrRetToBuf(s, pidl, sb, 1024); return sb.ToString(); }
    finally { Marshal.FreeCoTaskMem(s); }
  }
  static string Esc(string s) { return s.Replace("\\", "\\\\").Replace("\"", "\\\""); }
  public static string Positions() {
    IntPtr hwnd; var v = View(out hwnd);
    Guid iFolder = typeof(IShellFolder).GUID; object fo; v.GetFolder(ref iFolder, out fo); var f = (IShellFolder)fo;
    RECT r; GetWindowRect(hwnd, out r); POINT sp; v.GetSpacing(out sp);
    int n; v.ItemCount(2, out n);
    var sb = new StringBuilder("{\"origin\":[" + r.L + "," + r.T + "],\"spacing\":[" + sp.X + "," + sp.Y + "],\"items\":[");
    for (int i = 0; i < n; i++) {
      IntPtr pidl; v.Item(i, out pidl); POINT p; v.GetItemPosition(pidl, out p);
      if (i > 0) sb.Append(",");
      sb.Append("{\"path\":\"" + Esc(NameOf(f, pidl)) + "\",\"x\":" + p.X + ",\"y\":" + p.Y + "}");
      CoTaskMemFree(pidl);
    }
    return sb.Append("]}").ToString();
  }
  public static string Selection() {
    IntPtr hwnd; var v = View(out hwnd);
    Guid iFolder = typeof(IShellFolder).GUID; object fo; v.GetFolder(ref iFolder, out fo); var f = (IShellFolder)fo;
    Guid iEnum = typeof(IEnumIDList).GUID; object eo; v.Items(1, ref iEnum, out eo); var e = (IEnumIDList)eo;
    var sb = new StringBuilder("["); IntPtr pidl; uint got; bool first = true;
    while (e.Next(1, out pidl, out got) == 0 && got == 1) { if (!first) sb.Append(","); first = false; sb.Append("\"" + Esc(NameOf(f, pidl)) + "\""); CoTaskMemFree(pidl); }
    return sb.Append("]").ToString();
  }
}
'@
Add-Type -TypeDefinition $src -ReferencedAssemblies Microsoft.CSharp
if ($Mode -eq 'selection') { [AuralisDesktop]::Selection() } else { [AuralisDesktop]::Positions() }
`;

let winScriptFile: string | null = null;
function winScript(): string {
  if (!winScriptFile) {
    winScriptFile = path.join(os.tmpdir(), 'auralis-desktop.ps1');
    fs.writeFileSync(winScriptFile, WIN_SCRIPT, 'utf8');
  }
  return winScriptFile;
}

function runWin(mode: 'positions' | 'selection') {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', winScript(), mode], 15000);
}

// ------------------------------------------------------------------ shared

export interface DesktopProbe {
  /** Icons that were found, by path. */
  spots: Map<string, IconSpot>;
  /** Why positions could not be read (so the dashboard can say so). */
  problem?: string;
}

/**
 * Where these Desktop items' icons are on screen. `toDip` converts Windows'
 * physical pixels to Electron's points (macOS already uses points).
 */
export async function iconPositions(paths: string[], toDip: (p: { x: number; y: number }) => { x: number; y: number }, scale: number): Promise<DesktopProbe> {
  const spots = new Map<string, IconSpot>();
  try {
    if (process.platform === 'darwin') {
      const out = await run('osascript', ['-e', MAC_POSITIONS, ...paths.map((p) => path.basename(p))]);
      let size = 64;
      const byName = new Map(paths.map((p) => [path.basename(p), p]));
      for (const line of out.split('\n')) {
        const [name, a, b] = line.split('\t');
        if (name === 'size') { size = Number(a) || 64; continue; }
        const full = byName.get(name);
        if (full && a !== undefined && b !== undefined) spots.set(full, { x: Number(a), y: Number(b), size });
      }
      // Finder's position is the centre of the icon image; keep the size alongside.
      for (const s of spots.values()) s.size = size;
    } else if (process.platform === 'win32') {
      const data = JSON.parse(await runWin('positions')) as { origin: [number, number]; spacing: [number, number]; items: Array<{ path: string; x: number; y: number }> };
      const want = new Map(paths.map((p) => [p.toLowerCase(), p]));
      const [sx, sy] = data.spacing;
      for (const it of data.items) {
        const full = want.get(it.path.toLowerCase());
        if (!full) continue;
        // Item positions are the top-left of the icon's cell, in the desktop window, in physical pixels.
        const phys = { x: data.origin[0] + it.x + sx / 2, y: data.origin[1] + it.y + sy * 0.32 };
        const d = toDip(phys);
        spots.set(full, { x: d.x, y: d.y, size: Math.round((sx * 0.55) / scale) });
      }
    } else {
      return { spots, problem: 'Reading icon positions is not supported on this system.' };
    }
  } catch (e) {
    return { spots, problem: friendlyProbeError(e) };
  }
  return { spots };
}

function friendlyProbeError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/-1743|not authori[sz]ed|Not allowed/i.test(m)) {
    return 'Auralis is not allowed to ask Finder where icons are. Allow it in System Settings → Privacy & Security → Automation → Auralis (or Electron) → Finder.';
  }
  return `Could not read icon positions (${m.split('\n')[0].slice(0, 160)}).`;
}

/** The file(s) selected on the Desktop (macOS: in Finder) right now. */
export async function selectedDesktopFiles(): Promise<{ paths: string[]; problem?: string }> {
  try {
    if (process.platform === 'darwin') {
      const out = await run('osascript', ['-e', MAC_SELECTION]);
      return { paths: out.split('\n').map((s) => s.trim()).filter(Boolean).map((p) => p.replace(/\/$/, '')) };
    }
    if (process.platform === 'win32') return { paths: JSON.parse(await runWin('selection')) as string[] };
    return { paths: [], problem: 'Not supported on this system.' };
  } catch (e) {
    return { paths: [], problem: friendlyProbeError(e) };
  }
}

// ------------------------------------------------------ right-click entries

export const ACTION_NAME = 'Let My Pet Clean This';

export function macWorkflowPath() {
  return path.join(os.homedir(), 'Library', 'Services', `${ACTION_NAME}.workflow`);
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The Quick Action's shell script: send the first file to Auralis over its socket. */
function macScript(socket: string) {
  return [
    `sock=${shellQuote(socket)}`,
    'multi=false; [ "$#" -gt 1 ] && multi=true',
    `p=$(V="$1" osascript -l JavaScript -e 'ObjC.import("stdlib"); function run(){return JSON.stringify($.getenv("V"))}')`,
    `printf '{"id":1,"type":"clean","path":%s,"multi":%s}\\n' "$p" "$multi" | nc -U -w 2 "$sock" >/dev/null 2>&1 || osascript -e 'display notification "Open Auralis first, then try again." with title "${ACTION_NAME}"'`,
  ].join('\n');
}

function shellQuote(s: string) { return `'${s.replace(/'/g, `'\\''`)}'`; }

export function installMacQuickAction(socket: string) {
  writeMacWorkflow(macWorkflowPath(), socket);
  // Tell macOS about the new service right away.
  execFile('/System/Library/CoreServices/pbs', ['-update'], () => {});
}

/** Write the Quick Action bundle at `bundle` (a "….workflow" folder). */
export function writeMacWorkflow(bundle: string, socket: string) {
  const dir = path.join(bundle, 'Contents');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>NSServices</key>
	<array>
		<dict>
			<key>NSBackgroundColorName</key>
			<string>background</string>
			<key>NSIconName</key>
			<string>NSActionTemplate</string>
			<key>NSMenuItem</key>
			<dict>
				<key>default</key>
				<string>${ACTION_NAME}</string>
			</dict>
			<key>NSMessage</key>
			<string>runWorkflowAsService</string>
			<key>NSSendFileTypes</key>
			<array>
				<string>public.item</string>
			</array>
		</dict>
	</array>
</dict>
</plist>
`);
  fs.writeFileSync(path.join(dir, 'document.wflow'), WFLOW.replace('__COMMAND__', xml(macScript(socket))));
}

export function macQuickActionInstalled() {
  return fs.existsSync(path.join(macWorkflowPath(), 'Contents', 'document.wflow'));
}

// Windows: HKCU\Software\Classes\*\shell\AuralisClean
export const WIN_KEY = 'HKCU\\Software\\Classes\\*\\shell\\AuralisClean';

/** The command Explorer runs: this app with --clean and the file. */
export function winCommand(execPath: string, appPath: string | null) {
  return appPath ? `"${execPath}" "${appPath}" --clean "%1"` : `"${execPath}" --clean "%1"`;
}

export function winRegistryPlan(execPath: string, appPath: string | null) {
  return [
    { key: WIN_KEY, name: '(Default)', type: 'REG_SZ', value: ACTION_NAME },
    { key: WIN_KEY, name: 'Icon', type: 'REG_SZ', value: execPath },
    { key: `${WIN_KEY}\\command`, name: '(Default)', type: 'REG_SZ', value: winCommand(execPath, appPath) },
  ];
}

export async function installWinContextMenu(execPath: string, appPath: string | null) {
  for (const e of winRegistryPlan(execPath, appPath)) {
    const args = ['add', e.key, ...(e.name === '(Default)' ? ['/ve'] : ['/v', e.name]), '/t', e.type, '/d', e.value, '/f'];
    await run('reg', args);
  }
}

export async function removeWinContextMenu() {
  await run('reg', ['delete', WIN_KEY, '/f']).catch(() => {});
}

export async function winContextMenuInstalled(): Promise<boolean> {
  try { await run('reg', ['query', `${WIN_KEY}\\command`]); return true; } catch { return false; }
}

const WFLOW = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>AMApplicationBuild</key>
	<string>534</string>
	<key>AMApplicationVersion</key>
	<string>2.10</string>
	<key>AMDocumentVersion</key>
	<string>2</string>
	<key>actions</key>
	<array>
		<dict>
			<key>action</key>
			<dict>
				<key>AMAccepts</key>
				<dict>
					<key>Container</key>
					<string>List</string>
					<key>Optional</key>
					<true/>
					<key>Types</key>
					<array>
						<string>com.apple.cocoa.string</string>
					</array>
				</dict>
				<key>AMActionVersion</key>
				<string>2.0.3</string>
				<key>AMApplication</key>
				<array>
					<string>Automator</string>
				</array>
				<key>AMParameterProperties</key>
				<dict>
					<key>COMMAND_STRING</key>
					<dict/>
					<key>CheckedForUserDefaultShell</key>
					<dict/>
					<key>inputMethod</key>
					<dict/>
					<key>shell</key>
					<dict/>
					<key>source</key>
					<dict/>
				</dict>
				<key>AMProvides</key>
				<dict>
					<key>Container</key>
					<string>List</string>
					<key>Types</key>
					<array>
						<string>com.apple.cocoa.string</string>
					</array>
				</dict>
				<key>ActionBundlePath</key>
				<string>/System/Library/Automator/Run Shell Script.action</string>
				<key>ActionName</key>
				<string>Run Shell Script</string>
				<key>ActionParameters</key>
				<dict>
					<key>COMMAND_STRING</key>
					<string>__COMMAND__</string>
					<key>CheckedForUserDefaultShell</key>
					<true/>
					<key>inputMethod</key>
					<integer>1</integer>
					<key>shell</key>
					<string>/bin/zsh</string>
					<key>source</key>
					<string></string>
				</dict>
				<key>BundleIdentifier</key>
				<string>com.apple.RunShellScript</string>
				<key>CFBundleVersion</key>
				<string>2.0.3</string>
				<key>CanShowSelectedItemsWhenRun</key>
				<false/>
				<key>CanShowWhenRun</key>
				<true/>
				<key>Category</key>
				<array>
					<string>AMCategoryUtilities</string>
				</array>
				<key>Class Name</key>
				<string>RunShellScriptAction</string>
				<key>InputUUID</key>
				<string>5B1E2B6C-3F0A-4C7E-9E52-6A1D2C3B4A01</string>
				<key>Keywords</key>
				<array>
					<string>Shell</string>
					<string>Script</string>
				</array>
				<key>OutputUUID</key>
				<string>5B1E2B6C-3F0A-4C7E-9E52-6A1D2C3B4A02</string>
				<key>UUID</key>
				<string>5B1E2B6C-3F0A-4C7E-9E52-6A1D2C3B4A03</string>
				<key>UnlocalizedApplications</key>
				<array>
					<string>Automator</string>
				</array>
				<key>arguments</key>
				<dict>
					<key>0</key>
					<dict>
						<key>default value</key>
						<integer>0</integer>
						<key>name</key>
						<string>inputMethod</string>
						<key>required</key>
						<string>0</string>
						<key>type</key>
						<string>0</string>
						<key>uuid</key>
						<string>0</string>
					</dict>
					<key>1</key>
					<dict>
						<key>default value</key>
						<false/>
						<key>name</key>
						<string>CheckedForUserDefaultShell</string>
						<key>required</key>
						<string>0</string>
						<key>type</key>
						<string>0</string>
						<key>uuid</key>
						<string>1</string>
					</dict>
					<key>2</key>
					<dict>
						<key>default value</key>
						<string></string>
						<key>name</key>
						<string>source</string>
						<key>required</key>
						<string>0</string>
						<key>type</key>
						<string>0</string>
						<key>uuid</key>
						<string>2</string>
					</dict>
					<key>3</key>
					<dict>
						<key>default value</key>
						<string></string>
						<key>name</key>
						<string>COMMAND_STRING</string>
						<key>required</key>
						<string>0</string>
						<key>type</key>
						<string>0</string>
						<key>uuid</key>
						<string>3</string>
					</dict>
					<key>4</key>
					<dict>
						<key>default value</key>
						<string>/bin/sh</string>
						<key>name</key>
						<string>shell</string>
						<key>required</key>
						<string>0</string>
						<key>type</key>
						<string>0</string>
						<key>uuid</key>
						<string>4</string>
					</dict>
				</dict>
				<key>conversionLabel</key>
				<integer>0</integer>
				<key>isViewVisible</key>
				<integer>1</integer>
				<key>location</key>
				<string>309.000000:305.000000</string>
				<key>nibPath</key>
				<string>/System/Library/Automator/Run Shell Script.action/Contents/Resources/Base.lproj/main.nib</string>
			</dict>
			<key>isViewVisible</key>
			<integer>1</integer>
		</dict>
	</array>
	<key>connectors</key>
	<dict/>
	<key>workflowMetaData</key>
	<dict>
		<key>applicationBundleIDsByPath</key>
		<dict/>
		<key>applicationPaths</key>
		<array/>
		<key>inputTypeIdentifier</key>
		<string>com.apple.Automator.fileSystemObject</string>
		<key>outputTypeIdentifier</key>
		<string>com.apple.Automator.nothing</string>
		<key>presentationMode</key>
		<integer>15</integer>
		<key>processesInput</key>
		<false/>
		<key>serviceInputTypeIdentifier</key>
		<string>com.apple.Automator.fileSystemObject</string>
		<key>serviceOutputTypeIdentifier</key>
		<string>com.apple.Automator.nothing</string>
		<key>serviceProcessesInput</key>
		<false/>
		<key>systemImageName</key>
		<string>NSActionTemplate</string>
		<key>useAutomaticInputType</key>
		<false/>
		<key>workflowTypeIdentifier</key>
		<string>com.apple.Automator.servicesMenu</string>
	</dict>
</dict>
</plist>
`;
