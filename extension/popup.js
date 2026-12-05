const $ = (s) => document.querySelector(s);
const MODES = [['always', '☀️ Always'], ['scheduled', '🗓 Scheduled'], ['focus', '🎧 Focus'], ['sleep', '💤 Sleep'], ['random', '🎲 Random'], ['manual', '🎮 Manual']];
const ANIMS = [['sit', 'Sit'], ['walk', 'Walk'], ['play', 'Play'], ['jump', 'Jump'], ['groom', 'Groom'], ['roll', 'Roll'], ['chase', 'Chase me'], ['come', 'Come here']];
let selected = null;

const send = (msg) => chrome.runtime.sendMessage(msg);

async function render() {
  const { desktop = {}, webPets = false } = await chrome.storage.local.get(['desktop', 'webPets']);
  const on = !!desktop.connected;
  $('#conn').textContent = on ? 'Desktop companion connected' : 'Desktop companion not running';
  $('#conn').classList.toggle('on', on);
  $('#offline').hidden = on;
  $('#webPets').checked = webPets;
  document.querySelectorAll('[data-all], #focus, #hide, #customize, #schedule').forEach((b) => { b.disabled = !on; });

  const st = desktop.state;
  const list = $('#pets');
  list.innerHTML = '';
  for (const p of st?.pets ?? []) {
    selected ??= p.id;
    const li = document.createElement('li');
    const img = p.portrait ? `<img src="${p.portrait}" alt="">` : `<img src="assets/kiara-portrait.png" alt="" style="filter:hue-rotate(${(p.name.length * 47) % 360}deg)">`;
    li.innerHTML = `<input type="radio" name="sel" ${p.id === selected ? 'checked' : ''}>${img}
      <div class="grow"><div class="name"></div><div class="act"></div></div>
      <button class="chip" data-sleep>${p.sleeping ? 'Wake' : 'Nap'}</button>
      <input type="checkbox" class="switch" title="Visible" ${!p.hidden && p.enabled ? 'checked' : ''}>`;
    li.querySelector('.name').textContent = p.name;
    li.querySelector('.act').textContent = p.hidden ? 'Hidden' : p.activity;
    li.querySelector('input[type=radio]').onchange = () => { selected = p.id; };
    li.querySelector('[data-sleep]').onclick = async () => { await send({ type: 'command', petId: p.id, command: p.sleeping ? 'wake' : 'sleep' }); render(); };
    li.querySelector('.switch').onchange = async (e) => { await send({ type: 'command', petId: p.id, command: e.target.checked ? 'show' : 'hide' }); render(); };
    list.appendChild(li);
  }

  const modes = $('#modes');
  modes.innerHTML = '';
  for (const [m, label] of MODES) {
    const b = document.createElement('button');
    b.textContent = label;
    b.disabled = !on;
    b.classList.toggle('on', st?.settings?.mode === m);
    b.onclick = async () => { await send({ type: 'setMode', mode: m }); render(); };
    modes.appendChild(b);
  }
  $('#next').textContent = st?.directive ? `Now: ${st.directive.reason}${st.next ? ` · Next: ${st.next.label} at ${new Date(st.next.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}` : '';
  $('#hide').textContent = st?.directive?.visible === false ? '👀 Show all' : '🙈 Hide all';
  $('#hide').onclick = async () => { await send(st?.directive?.visible === false ? { type: 'showAll' } : { type: 'hideAll', minutes: null }); render(); };
  const focusing = st?.settings?.focus?.sessionUntil > Date.now();
  $('#focus').textContent = focusing ? '✓ End focus' : '🎧 Focus 25 min';
  $('#focus').onclick = async () => { await send({ type: 'focus', minutes: focusing ? 0 : 25 }); render(); };

  const anims = $('#anims');
  anims.innerHTML = '';
  for (const [c, label] of ANIMS) {
    const b = document.createElement('button');
    b.className = 'chip';
    b.textContent = label;
    b.disabled = !on;
    b.onclick = () => selected && send({ type: 'command', petId: selected, command: c });
    anims.appendChild(b);
  }
}

document.querySelectorAll('[data-all]').forEach((b) => { b.onclick = async () => { await send({ type: 'commandAll', command: b.dataset.all }); render(); }; });
$('#customize').onclick = () => send({ type: 'open', page: selected ? `studio/${selected}` : 'studio' });
$('#schedule').onclick = () => send({ type: 'open', page: 'schedule' });
$('#webPets').onchange = (e) => chrome.storage.local.set({ webPets: e.target.checked });

render();
send({ type: 'refresh' }).then(render);
chrome.storage.onChanged.addListener(render);
