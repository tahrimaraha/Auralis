// PetVerse native messaging host.
// Chrome starts this (through the launcher the app registers) when the
// PetVerse extension calls chrome.runtime.sendNativeMessage. Chrome only
// allows our extension's ID to start it. It forwards each message to the
// running desktop app over a local socket and writes the reply back.
// If the app is not running it says so, and the extension shows that.
import net from 'node:net';

const SOCKET = process.env.PETVERSE_SOCKET;

function write(obj) {
  const json = Buffer.from(JSON.stringify(obj), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32LE(json.length, 0);
  process.stdout.write(Buffer.concat([len, json]));
}

function ask(msg) {
  return new Promise((resolve) => {
    if (!SOCKET) return resolve({ ok: false, error: 'not_configured' });
    const conn = net.connect(SOCKET);
    let buf = '';
    const done = (v) => { conn.destroy(); resolve(v); };
    conn.setTimeout(4000, () => done({ ok: false, error: 'timeout' }));
    conn.on('error', () => done({ ok: false, error: 'not_running' }));
    conn.on('connect', () => conn.write(JSON.stringify({ ...msg, id: msg.id ?? 1 }) + '\n'));
    conn.on('data', (d) => {
      buf += d;
      const i = buf.indexOf('\n');
      if (i >= 0) {
        try { done(JSON.parse(buf.slice(0, i))); } catch { done({ ok: false, error: 'bad_reply' }); }
      }
    });
  });
}

let input = Buffer.alloc(0);
let pending = 0;
let ended = false;
process.stdin.on('data', async (chunk) => {
  input = Buffer.concat([input, chunk]);
  while (input.length >= 4) {
    const len = input.readUInt32LE(0);
    if (len > 1024 * 1024) process.exit(1);
    if (input.length < 4 + len) break;
    const msg = JSON.parse(input.subarray(4, 4 + len).toString('utf8'));
    input = input.subarray(4 + len);
    pending++;
    write(await ask(msg));
    pending--;
    if (ended && !pending) process.exit(0);
  }
});
process.stdin.on('end', () => { ended = true; if (!pending) process.exit(0); });
