// Local bridge for the Chrome extension. Chrome starts the native messaging
// host (native-host/petverse-host.mjs) only for our extension ID; the host
// relays newline-delimited JSON to this socket. The socket is a Unix domain
// socket inside the user's data folder (a named pipe on Windows), so no
// network port is opened.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export type BridgeHandler = (msg: Record<string, unknown>) => Promise<unknown> | unknown;

export function bridgePath(dataDir: string) {
  return process.platform === 'win32' ? '\\\\.\\pipe\\petverse-bridge' : path.join(dataDir, 'bridge.sock');
}

export function startBridge(dataDir: string, handle: BridgeHandler): net.Server {
  const sock = bridgePath(dataDir);
  if (process.platform !== 'win32' && fs.existsSync(sock)) fs.unlinkSync(sock);
  const server = net.createServer((conn) => {
    let buf = '';
    conn.setEncoding('utf8');
    conn.on('data', async (chunk: string) => {
      buf += chunk;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let msg: Record<string, unknown>;
        try { msg = JSON.parse(line); } catch { continue; }
        try {
          const result = await handle(msg);
          conn.write(JSON.stringify({ id: msg.id, ok: true, result }) + '\n');
        } catch (e) {
          conn.write(JSON.stringify({ id: msg.id, ok: false, error: String(e) }) + '\n');
        }
      }
    });
    conn.on('error', () => conn.destroy());
  });
  server.listen(sock, () => { if (process.platform !== 'win32') fs.chmodSync(sock, 0o600); });
  return server;
}
