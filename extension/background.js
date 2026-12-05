// PetVerse extension service worker.
// Talks to the desktop app through Chrome Native Messaging. The desktop app
// never depends on this: when Chrome is closed the pets carry on.
const HOST = 'com.petverse.bridge';

function native(msg) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(HOST, msg, (reply) => {
        if (chrome.runtime.lastError || !reply) {
          resolve({ ok: false, error: chrome.runtime.lastError?.message ?? 'no reply' });
        } else resolve(reply);
      });
    } catch (e) {
      resolve({ ok: false, error: String(e) });
    }
  });
}

/** Fetch the desktop state and remember it for the popup and the web-page pets. */
async function refresh() {
  const r = await native({ type: 'getState' });
  if (r.ok) {
    const pets = r.result.pets;
    // Custom pets' art comes from the desktop app; built-in art ships with the extension.
    const { packCache = {} } = await chrome.storage.local.get('packCache');
    for (const p of pets) {
      if (['kiara', 'eren'].includes(p.packId) || packCache[p.packId]) continue;
      if (p.placement === 'desktop') continue;
      const pr = await native({ type: 'getPack', packId: p.packId });
      if (pr.ok) packCache[p.packId] = pr.result;
    }
    await chrome.storage.local.set({ desktop: { connected: true, at: Date.now(), state: r.result }, packCache });
  } else {
    const { desktop } = await chrome.storage.local.get('desktop');
    await chrome.storage.local.set({ desktop: { ...(desktop ?? {}), connected: false, error: r.error, at: Date.now() } });
  }
  return r;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('refresh', { periodInMinutes: 1 });
  refresh();
});
chrome.runtime.onStartup.addListener(refresh);
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'refresh') refresh(); });

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  (async () => {
    if (msg.type === 'refresh') return reply(await refresh());
    const r = await native(msg);
    await refresh();
    reply(r);
  })();
  return true;
});
