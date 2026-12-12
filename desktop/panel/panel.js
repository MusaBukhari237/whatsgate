// The desktop app's own pages: welcome, install progress, offline, desktop settings and quick approvals.
const api = window.whatsgatePanel;
let state;
const view = () => location.hash.replace(/^#/, '').split('/')[0] || 'welcome';
const sub = () => location.hash.replace(/^#/, '').split('/')[1] || '';

// ---------- Helpers ----------
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'style') el.style.cssText = value;
    else if (key in el && key !== 'list') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) if (child !== null && child !== undefined && child !== false) el.append(child instanceof Node ? child : String(child));
  return el;
}
const ICONS = {
  pc: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  cloud: '<path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4 4 0 0 1-.5 8.5z"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 21h4"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M4.2 7.5l2 1.2M17.8 15.3l2 1.2M4.2 16.5l2-1.2M17.8 8.7l2-1.2"/>',
  server: '<rect x="3.5" y="4" width="17" height="7" rx="2"/><rect x="3.5" y="13" width="17" height="7" rx="2"/><path d="M7.5 7.5h.01M7.5 16.5h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  open: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  power: '<path d="M12 3v8M6.3 6.3a8 8 0 1 0 11.4 0"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.7-4.3L3 9M4 13a8 8 0 0 0 14.7 4.3L21 15"/><path d="M3 4v5h5M21 20v-5h-5"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('class', 'i'); svg.innerHTML = ICONS[name] ?? '';
  return svg;
}
function toast(message, bad = false) {
  const el = h('div', { class: `toast${bad ? ' bad' : ''}` }, message);
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), bad ? 5500 : 2800);
}
async function call(button, name, ...args) {
  if (button) button.disabled = true;
  try {
    const result = await api.call(name, ...args);
    if (result?.error) { toast(result.error, true); return undefined; }
    return result;
  } finally { if (button) button.disabled = false; }
}
const colors = ['#0b6b4f', '#2457a6', '#9a4fd1', '#c2410c', '#0e7490', '#b4237a'];
const colorFor = (value) => colors[[...String(value)].reduce((sum, c) => sum + c.charCodeAt(0), 0) % colors.length];
const initials = (name) => String(name).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const ago = (time) => { const s = Math.round((Date.now() - time) / 1000); return s < 50 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };
const left = (time) => { const m = Math.max(0, Math.round((time - Date.now()) / 60000)); return m < 1 ? 'expiring' : `${m} min left`; };
const toggle = (key, title, hint) => h('div', { class: 'setting' },
  h('div', { class: 'text' }, h('b', {}, title), hint ? h('span', {}, hint) : null),
  h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: Boolean(state.settings[key]), onchange: async (e) => { if (!(await call(null, 'setSetting', key, e.currentTarget.checked))) e.currentTarget.checked = !e.currentTarget.checked; } }), h('span')));
const logo = () => h('img', { src: 'icon.png', alt: '', class: 'logo' });
const art = (name) => h('img', { src: `assets/${name}.webp`, alt: '', class: 'art-thumb' });
const root = () => document.getElementById('root');

// ---------- Welcome: choose where Whatsgate runs ----------
let installing = false;
let installLog = [];
function welcomeView() {
  const s = state;
  const local = s.service;
  const back = s.current ? h('button', { class: 'ghost', onclick: () => call(null, 'back') }, icon('back'), `Back to ${s.current.name}`) : null;
  const urlInput = h('input', { type: 'text', inputMode: 'url', name: 'url', placeholder: 'whatsgate.example.com', required: true, autofocus: !local.supported, spellcheck: false });
  const nameInput = h('input', { type: 'text', name: 'name', placeholder: 'Name (optional), for example "VPS"', maxLength: 40 });
  const error = h('div', { class: 'callout bad', hidden: true });
  const connect = async (e) => {
    e.preventDefault();
    error.hidden = true;
    const button = e.currentTarget.querySelector('button[type=submit]');
    button.disabled = true;
    button.replaceChildren(h('span', { class: 'spinner', style: 'width:16px;height:16px;border-width:2px' }), 'Checking…');
    const result = await api.call('addServer', urlInput.value, nameInput.value);
    button.disabled = false;
    button.replaceChildren('Connect');
    if (result?.error) { error.textContent = result.error; error.hidden = false; }
  };
  const runLocal = async () => {
    installing = true; installLog = []; render();
    const result = await api.call(local.installed ? 'useLocal' : 'installLocal');
    installing = false;
    if (result?.error) { installLog.push(`\n${result.error}`); render(); toast(result.error, true); }
  };
  if (installing) return installingView();

  return h('div', { class: 'page' },
    back ? h('div', {}, back) : null,
    h('div', { class: 'hero' }, logo(), h('h1', {}, s.profiles.length ? 'Add or switch Whatsgate' : 'Welcome to Whatsgate'),
      h('p', { class: 'muted' }, 'Let your AI apps use your WhatsApp, with you in control: you choose what each AI can read or send, and approve requests from your notifications.')),
    h('div', { class: 'stack' },
      local.supported ? h('button', { class: 'choice', onclick: runLocal },
        art('pc'),
        h('span', { class: 'grow' },
          h('b', {}, local.installed ? 'Use Whatsgate on this PC' : 'Run Whatsgate on this PC'),
          h('span', { class: 'muted' }, local.installed
            ? `The service is installed (version ${local.installedVersion}). Open it here.`
            : 'Installs the Whatsgate service for your Windows user, with no admin rights. WhatsApp sessions stay on this PC. Node.js is installed for you if needed.'),
          h('div', { class: 'row', style: 'margin-top:8px' }, h('span', { class: 'pill ok' }, 'Private'), h('span', { class: 'pill' }, 'Works while this PC is on'))),
        h('span', { class: 'faint' }, '›')) : null,
      h('form', { class: 'card stack', onsubmit: connect },
        h('div', { class: 'row', style: 'gap:16px;align-items:flex-start' },
          art('server'),
          h('div', { class: 'grow' }, h('b', { class: 'choice-title' }, 'Connect to a Whatsgate server'),
            h('p', { class: 'muted small' }, 'Use Whatsgate running on your VPS or another computer. Nothing is installed here; this app is just the window, the tray and the notifications.'))),
        h('label', { class: 'field' }, 'Server address', urlInput),
        h('label', { class: 'field' }, nameInput),
        error,
        h('div', { class: 'row' }, h('button', { type: 'submit', class: 'primary' }, 'Connect'),
          h('span', { class: 'hint' }, 'You sign in with the server\'s owner password next.'))),
      s.profiles.length ? h('div', {},
        h('div', { class: 'section-title' }, 'Your Whatsgate servers'),
        h('div', { class: 'card' }, profilesList())) : null,
      h('p', { class: 'faint small', style: 'text-align:center;margin-top:10px' }, 'You can add more servers later and switch between them from the tray icon.')));
}

function installingView() {
  return h('div', { class: 'center' }, h('div', { class: 'panel stack' },
    h('div', { class: 'row' }, logo(), h('div', {}, h('h2', {}, 'Setting up Whatsgate on this PC'), h('p', { class: 'muted small' }, 'This takes a minute or two the first time.'))),
    h('div', { class: 'row' }, h('div', { class: 'spinner' }), h('span', { id: 'last' }, installLog.at(-1) ?? 'Starting the installer…')),
    h('div', { class: 'log', id: 'log' }, installLog.join('\n'))));
}

function profilesList() {
  return state.profiles.map((p) => h('div', { class: 'profile' },
    h('span', { class: 'avatar', style: `background:${p.local ? '#0b6b4f' : colorFor(p.url)}` }, p.local ? icon('pc') : initials(p.name)),
    h('div', { class: 'grow' }, h('b', {}, p.name, p.id === state.current?.id ? h('span', { class: 'pill ok', style: 'margin-left:8px' }, 'Open') : null),
      h('div', { class: 'faint small mono' }, p.local ? 'This PC' : p.url)),
    p.id !== state.current?.id ? h('button', { onclick: (e) => call(e.currentTarget, 'switchProfile', p.id) }, 'Open') : null,
    h('button', { class: 'ghost icon', title: 'Rename', onclick: async () => {
      const name = prompt2(`New name for ${p.name}`, p.name, (value) => call(null, 'renameProfile', p.id, value));
      return name;
    } }, '✎'),
    h('button', { class: 'ghost icon danger', title: 'Remove from this app', onclick: (e) => {
      if (confirm(`Remove ${p.name} from this app? ${p.local ? 'The service on this PC keeps running; remove it in Settings > This PC.' : 'The server itself is not changed.'}`)) call(e.currentTarget, 'removeProfile', p.id);
    } }, icon('x'))));
}

// A small inline prompt, because window.prompt is not available in Electron.
function prompt2(title, value, done) {
  const input = h('input', { type: 'text', value, maxLength: 40 });
  const box = h('div', { style: 'position:fixed;inset:0;background:rgba(0,0,0,.35);display:grid;place-items:center;z-index:40' },
    h('form', { class: 'card stack', style: 'width:min(380px,90vw)', onsubmit: async (e) => { e.preventDefault(); await done(input.value); box.remove(); } },
      h('h3', {}, title), input,
      h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { type: 'button', onclick: () => box.remove() }, 'Cancel'), h('button', { class: 'primary', type: 'submit' }, 'Save'))));
  document.body.append(box);
  input.focus(); input.select();
}

// ---------- Starting and offline ----------
function startingView() {
  return h('div', { class: 'center' }, h('div', { class: 'panel stack', style: 'align-items:center;text-align:center' },
    logo(), h('div', { class: 'spinner' }), h('h2', {}, 'Starting Whatsgate…'), h('p', { class: 'muted small' }, 'Starting the service on this PC.')));
}

function offlineView() {
  const s = state;
  const local = s.current?.local;
  return h('div', { class: 'center' }, h('div', { class: 'panel stack' },
    art('remote'),
    h('div', { class: 'row' }, h('div', {}, h('h2', {}, `Can't reach ${s.current?.name ?? 'Whatsgate'}`), h('p', { class: 'faint small mono' }, local ? 'This PC' : s.current?.url ?? ''))),
    h('div', { class: 'callout warn' }, s.offline?.reason || 'No answer.'),
    h('p', { class: 'muted small' }, local
      ? 'The Whatsgate service on this PC is not answering. Start it, or open the log to see why it stopped.'
      : 'Check that the server is running and that this computer is online. Trying again by itself every few seconds.'),
    h('div', { class: 'row wrap' },
      h('button', { class: 'primary', onclick: (e) => call(e.currentTarget, 'retry') }, icon('refresh'), 'Try again'),
      local && s.service.installed ? h('button', { onclick: (e) => call(e.currentTarget, 'service', 'start') }, icon('power'), 'Start service') : null,
      local && !s.service.installed ? h('button', { onclick: () => { installing = true; installLog = []; render(); api.call('installLocal').then((r) => { installing = false; if (r?.error) { installLog.push(r.error); render(); } }); } }, icon('download'), 'Install service') : null,
      local && s.service.installed ? h('button', { onclick: () => call(null, 'service', 'log') }, 'Open log') : null,
      h('button', { class: 'ghost', onclick: () => call(null, 'welcome') }, 'Switch server'))));
}

// ---------- Desktop settings ----------
function settingsView() {
  const s = state;
  const section = sub() || 'general';
  const nav = [['general', 'General', 'gear'], ['notifications', 'Notifications', 'bell'], ['servers', 'Servers', 'server'], ['service', 'This PC', 'pc'], ['about', 'About', 'info']]
    .filter(([id]) => id !== 'service' || s.service.supported)
    .map(([id, label, i]) => h('a', { href: `#settings/${id}`, class: id === section ? 'on' : '' }, icon(i), label));
  const pages = {
    general: () => [
      h('h1', {}, 'General'),
      h('div', { class: 'card' },
        toggle('launchAtLogin', 'Start with Windows', s.app.packaged ? 'Opens quietly in the tray when you sign in, so approvals reach you.' : 'Takes effect in the installed app.'),
        toggle('closeToTray', 'Keep running when the window is closed', 'Closing the window leaves Whatsgate in the tray. Quit from the tray menu.'),
        h('div', { class: 'setting' },
          h('div', { class: 'text' }, h('b', {}, 'Quick approvals shortcut'), h('span', {}, 'Opens the approvals popup from anywhere. Click the box and press keys.')),
          shortcutInput())),
      h('div', { class: 'section-title' }, 'Keyboard'),
      h('div', { class: 'card small muted stack' },
        h('div', {}, h('kbd', {}, 'Ctrl'), ' + ', h('kbd', {}, '1'), ' … ', h('kbd', {}, '8'), '  Jump to Home, Approvals, Accounts, AI, Activity, Remote, Blocklist, Settings'),
        h('div', {}, h('kbd', {}, 'Ctrl'), ' + ', h('kbd', {}, ','), '  Desktop settings'),
        h('div', {}, h('kbd', {}, 'Ctrl'), ' + ', h('kbd', {}, '+'), ' / ', h('kbd', {}, '-'), '  Zoom'))],
    notifications: () => [
      h('h1', {}, 'Notifications'),
      s.snoozed ? h('div', { class: 'callout warn', style: 'margin-bottom:12px' }, `Paused until ${new Date(s.settings.snoozeUntil).toLocaleString([], { hour: '2-digit', minute: '2-digit', weekday: 'short' })}. `, h('a', { onclick: () => call(null, 'snooze', 0) }, 'Turn back on')) : null,
      h('div', { class: 'card' },
        toggle('notifyApprovals', 'Approval requests', 'When an AI asks to read or send. Approve or reject right from the notification.'),
        toggle('showPreview', 'Show message previews', 'Include the message text in notifications. Turn off if others can see your screen.'),
        toggle('sound', 'Play a sound'),
        toggle('notifyAccounts', 'WhatsApp account alerts', 'When an account needs a QR scan or a wrong phone was linked.'),
        toggle('notifyLinks', 'Temporary link changes', 'When this PC\'s temporary internet link changes after a restart.')),
      h('div', { class: 'row wrap', style: 'margin-top:14px' },
        h('button', { onclick: () => call(null, 'testNotification') }, icon('bell'), 'Send a test notification'),
        h('button', { onclick: () => call(null, 'snooze', 60) }, icon('moon'), 'Pause for 1 hour'),
        h('button', { onclick: () => call(null, 'snooze', 'morning') }, 'Pause until morning')),
      h('p', { class: 'faint small', style: 'margin-top:12px' }, 'Windows Focus or Do not disturb can also hide notifications. Requests always wait in the tray and in Approvals.')],
    servers: () => [
      h('h1', {}, 'Servers'),
      h('p', { class: 'muted', style: 'margin-bottom:12px' }, 'Each server keeps its own sign-in. Switch from here or from the tray icon.'),
      h('div', { class: 'card' }, s.profiles.length ? profilesList() : h('p', { class: 'muted' }, 'No servers yet.')),
      h('div', { style: 'margin-top:12px' }, h('button', { class: 'primary', onclick: () => call(null, 'welcome') }, 'Add a server'))],
    service: () => {
      const v = s.service;
      const outdated = v.installed && v.bundledVersion && v.installedVersion !== v.bundledVersion;
      return [
        h('h1', {}, 'Whatsgate on this PC'),
        h('div', { class: 'card stack' },
          h('div', { class: 'spread' },
            h('div', {}, h('b', {}, v.installed ? 'Service installed' : 'Not installed'),
              h('div', { class: 'faint small' }, v.installed ? `Version ${v.installedVersion} · ${v.dataDir}` : 'Install it to run Whatsgate on this PC instead of a server.')),
            v.installed ? h('span', { class: 'pill ok' }, 'Installed') : h('span', { class: 'pill' }, 'Off')),
          outdated ? h('div', { class: 'callout' }, `This app includes version ${v.bundledVersion}. `, h('a', { onclick: (e) => withProgress(e.currentTarget, 'update') }, 'Update the service')) : null,
          v.installed ? h('div', { class: 'row wrap' },
            h('button', { onclick: (e) => serviceCall(e.currentTarget, 'start', 'Started') }, icon('power'), 'Start'),
            h('button', { onclick: (e) => serviceCall(e.currentTarget, 'restart', 'Restarted') }, icon('refresh'), 'Restart'),
            h('button', { onclick: (e) => serviceCall(e.currentTarget, 'stop', 'Stopped') }, 'Stop'),
            h('button', { onclick: () => call(null, 'service', 'log') }, 'Open log'),
            h('button', { onclick: () => call(null, 'service', 'folder') }, 'Open data folder'))
            : h('div', {}, h('button', { class: 'primary', onclick: () => call(null, 'welcome') }, 'Set up on this PC')),
          h('div', { class: 'log', id: 'log', hidden: !installLog.length }, installLog.join('\n'))),
        v.installed ? h('div', {},
          h('div', { class: 'section-title' }, 'Remove'),
          h('div', { class: 'card stack' },
            h('p', { class: 'muted small' }, 'Removes the background service, its startup task and the Whatsgate entries it added to Claude Code and Codex on this PC.'),
            h('div', { class: 'row wrap' },
              h('button', { onclick: (e) => serviceCall(e.currentTarget, 'uninstall', 'Removed', true) }, 'Remove, keep my data'),
              h('button', { class: 'danger', onclick: (e) => serviceCall(e.currentTarget, 'uninstall', 'Removed', false) }, 'Remove everything')))) : null];
    },
    about: () => [
      h('h1', {}, 'About'),
      h('div', { class: 'card stack' },
        h('div', { class: 'row' }, logo(), h('div', {}, h('b', {}, 'Whatsgate Desktop'), h('div', { class: 'faint small' }, `Version ${s.app.version}`))),
        s.update ? h('div', { class: 'callout ok' }, `Version ${s.update.version} is available. `, h('a', { onclick: () => call(null, 'openExternal', s.update.url) }, 'Download')) : null,
        toggle('checkUpdates', 'Check for updates', 'Looks at GitHub releases a few times a day. Nothing else is sent.'),
        h('div', { class: 'row wrap' },
          h('button', { onclick: (e) => call(e.currentTarget, 'checkUpdates') }, 'Check now'),
          h('button', { onclick: () => call(null, 'openExternal', 'https://github.com/MusaBukhari237/whatsgate') }, icon('open'), 'GitHub'),
          h('button', { onclick: () => call(null, 'openExternal', 'https://github.com/MusaBukhari237/whatsgate/issues') }, 'Report a problem'))),
      h('p', { class: 'faint small', style: 'margin-top:14px' }, 'Open source under the MIT license. Not affiliated with WhatsApp or Meta. Automating a WhatsApp account can break WhatsApp\'s terms; use it with care.')],
  };
  return h('div', { class: 'settings' }, h('nav', {}, nav), h('main', {}, (pages[section] ?? pages.general)()));
}

async function serviceCall(button, action, done, keepData) {
  const result = await call(button, 'service', action, keepData);
  if (result?.ok) toast(done);
  else if (result && !result.cancelled) toast(result.error || 'That did not work. Open the log for details.', true);
}
async function withProgress(button, action) {
  installLog = ['Updating the service…'];
  render();
  const result = await call(button, 'service', action);
  if (result?.ok) toast('Service updated');
}

function shortcutInput() {
  const pretty = (value) => (value ? value.replace('CommandOrControl', 'Ctrl').replace('Super', 'Win').split('+').join(' + ') : 'None');
  const input = h('input', { type: 'text', readOnly: true, value: pretty(state.settings.quickShortcut), style: 'width:200px;text-align:center;cursor:pointer' });
  input.addEventListener('keydown', async (e) => {
    e.preventDefault();
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    if (e.key === 'Backspace' || e.key === 'Delete') { await call(null, 'setSetting', 'quickShortcut', ''); input.value = pretty(''); return; }
    const parts = [e.ctrlKey && 'CommandOrControl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
    if (!parts.length) return toast('Use Ctrl or Alt with a key.', true);
    const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
    const value = [...parts, key].join('+');
    if (await call(null, 'setSetting', 'quickShortcut', value)) { input.value = pretty(value); toast('Shortcut saved'); }
  });
  return input;
}

// ---------- Quick approvals popup ----------
function quickView() {
  const s = state;
  const pending = s.live.pending;
  const accounts = s.live.accounts;
  const list = pending.length
    ? pending.map((r) => h('div', { class: 'req' },
      h('div', { class: 'who' }, h('span', { class: `kind ${r.kind}` }, r.kind === 'send' ? 'SEND' : 'READ'), h('span', { class: 'grow' }, r.connectionName), h('span', { class: 'faint small' }, left(r.expires))),
      h('div', { class: 'what' }, r.summary?.title ?? r.tool, (r.summary?.targetName || r.summary?.target) ? h('span', { class: 'muted' }, ` → ${r.summary.targetName ?? r.summary.target}`) : null),
      r.summary?.detail ? h('div', { class: 'detail' }, r.summary.detail) : null,
      h('div', { class: 'spread' },
        h('span', { class: 'faint small' }, `${r.accountName} · ${ago(r.created)}`),
        h('div', { class: 'buttons' },
          h('button', { class: 'danger', onclick: (e) => decide(e.currentTarget, r.id, false) }, 'Reject'),
          r.kind === 'read' ? h('button', { title: 'Approve and allow more reads by this AI on this account for 30 minutes', onclick: (e) => decide(e.currentTarget, r.id, true, 30) }, '30 min') : null,
          h('button', { class: 'primary', onclick: (e) => decide(e.currentTarget, r.id, true) }, icon('check'), r.kind === 'send' ? 'Send' : 'Approve')))))
    : [h('div', { class: 'empty' }, h('div', {}, h('img', { src: 'assets/approve.webp', alt: '', class: 'empty-art' }), h('b', {}, 'Nothing waiting'),
      h('p', { class: 'small' }, s.live.signedIn ? 'When an AI asks for approval, it shows up here.' : s.current ? 'Open Whatsgate and sign in to see requests.' : 'Open Whatsgate to set it up.')))];
  return h('div', { class: 'quickbox' },
    h('div', { class: 'quickhead stack', style: 'gap:8px' },
      h('div', { class: 'spread' },
        h('div', { class: 'row', style: 'gap:8px' }, h('img', { src: 'icon.png', alt: '', width: 26, height: 26, style: 'border-radius:8px' }), h('b', {}, 'Approvals'), pending.length ? h('span', { class: 'pill warn' }, String(pending.length)) : null),
        h('button', { class: 'ghost icon', title: 'Close', onclick: () => call(null, 'closeWindow', 'quick') }, icon('x'))),
      accounts.length ? h('div', { class: 'chips' }, accounts.map((a) => h('span', { class: 'chip', title: a.phone ? `+${a.phone}` : '' }, h('span', { class: `dot ${a.ready ? 'ok' : a.phase === 'qr' || a.phase === 'wrong_number' ? 'bad' : 'warn'}` }), a.name))) : null,
      s.snoozed ? h('div', { class: 'callout warn small', style: 'padding:6px 10px' }, 'Notifications are paused. ', h('a', { onclick: () => call(null, 'snooze', 0) }, 'Turn on')) : null),
    h('div', { class: 'quicklist' }, list),
    h('div', { class: 'quickfoot' },
      h('button', { class: 'primary grow', onclick: () => call(null, 'open', '#/approvals') }, 'Open Whatsgate'),
      h('button', { class: 'icon', title: s.snoozed ? 'Turn notifications on' : 'Pause notifications for 1 hour', onclick: () => call(null, 'snooze', s.snoozed ? 0 : 60) }, icon(s.snoozed ? 'bell' : 'moon')),
      h('button', { class: 'icon', title: 'Desktop settings', onclick: () => call(null, 'settings') }, icon('gear'))));
}
async function decide(button, id, approve, minutes) {
  const card = button.closest('.req');
  card.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  const result = await api.call('decide', id, approve, minutes);
  if (result?.error) { toast(result.error, true); card.querySelectorAll('button').forEach((b) => { b.disabled = false; }); }
  else toast(approve ? 'Approved' : 'Rejected');
}

// ---------- Rendering ----------
function render() {
  if (!state) return;
  const v = view();
  document.body.classList.toggle('quick', v === 'quick');
  const focused = document.activeElement;
  if (v !== 'quick' && v !== 'settings' && focused && focused.tagName === 'INPUT' && root().contains(focused) && !installing) return; // Don't wipe what the owner is typing.
  const views = { welcome: welcomeView, installing: () => { installing = true; return installingView(); }, starting: startingView, offline: offlineView, settings: settingsView, quick: quickView };
  root().replaceChildren((views[v] ?? welcomeView)());
  const log = document.getElementById('log');
  if (log) log.scrollTop = log.scrollHeight;
  root().querySelector('[autofocus]')?.focus();
}

api.onState((value) => { state = value; render(); });
api.onProgress((line) => {
  installLog.push(line);
  if (installLog.length > 400) installLog.splice(0, installLog.length - 400);
  const log = document.getElementById('log');
  const last = document.getElementById('last');
  if (log) { log.hidden = false; log.textContent = installLog.join('\n'); log.scrollTop = log.scrollHeight; } else render();
  if (last) last.textContent = line;
});
window.addEventListener('hashchange', render);
setInterval(() => { if (view() === 'quick') render(); }, 30_000);
api.state().then((value) => { state = value; render(); });
