'use strict';
// Whatsgate owner app. Plain JavaScript, no build step. Every value from the server or
// from WhatsApp is inserted as text, never as HTML.

// ---------- Small DOM helpers ----------
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    // Through CSSOM, which the strict Content Security Policy allows.
    else if (key === 'style') el.style.cssText = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'value') el.value = value;
    else if (key === 'checked' || key === 'selected' || key === 'disabled') el[key] = Boolean(value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  append(el, children);
  return el;
}
function fill(el, ...children) { el.replaceChildren(); return append(el, children); }
function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}
const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  inbox: '<path d="M4 13h4l2 3h4l2-3h4"/><path d="M5.5 5h13L21 13v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z"/>',
  phone: '<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>',
  bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01M9.5 16.5h5"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.8 3.9 5.8 3.9 9s-1.3 6.2-3.9 9c-2.6-2.8-3.9-5.8-3.9-9S9.4 5.8 12 3z"/>',
  shield: '<path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.4 7.5 9.5 4.4-1.1 7.5-4.9 7.5-9.5V6z"/><path d="m9 12 2 2 4-4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M15 8l2 2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  warn: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
  bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>',
  out: '<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l5-5-5-5M15 12H4"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  play: '<path d="m7 4 13 8-13 8z"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name] ?? '';
  return svg;
}

// ---------- Theme ----------
// Light or dark, remembered per device; follows the system until the owner picks one.
const themeQuery = matchMedia('(prefers-color-scheme: dark)');
const theme = () => localStorage.getItem('wg-theme') || (themeQuery.matches ? 'dark' : 'light');
function applyTheme() {
  document.documentElement.dataset.theme = theme();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme() === 'dark' ? '#030807' : '#e9f1ee');
}
function toggleTheme() { localStorage.setItem('wg-theme', theme() === 'dark' ? 'light' : 'dark'); applyTheme(); render(true); }
themeQuery.addEventListener('change', applyTheme);
applyTheme();

// Pictures (glossy 3D renders in /art) and their backdrop colours, for picture cards.
const ART = {
  phone: '#13a36e', ai: '#4d5ff0', approve: '#38a12b', remote: '#12a9c4', block: '#6f9a0e', server: '#1a6f9a',
  pc: '#8c74e8', bell: '#ec3f74', activity: '#3e55e0', key: '#e8963a', chat: '#08967b', link: '#8a2ad0',
};
function pic(art, { tag = 'div', cls = '', href, onclick, kicker, title, text, actions, heading = 'h2', style = '' } = {}) {
  return h(tag, { class: `pic ${cls}`, href, onclick, style: `--a:${ART[art]};${style}` },
    h('img', { class: 'art', src: `/art/${art}.webp`, alt: '', loading: 'lazy' }),
    h('div', { class: 'body' }, kicker ? h('span', { class: 'kicker' }, kicker) : null, h(heading, {}, title), text ? h('p', {}, text) : null,
      actions ? h('div', { class: 'row', style: 'margin-top:0.6rem' }, actions) : null));
}

// ---------- State and server calls ----------
const state = { info: undefined, data: undefined, modal: undefined, dirty: false, streamOn: false, seen: new Set() };
const params = new URLSearchParams(location.search);
const isConsent = location.pathname === '/oauth/authorize';

class AuthError extends Error {}
async function api(op, args = {}) {
  const response = await fetch('/api/owner', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-whatsgate': '1' },
    body: JSON.stringify({ op, args }),
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) { state.info.authenticated = false; boot(); throw new AuthError(body.error); }
  if (!response.ok) throw new Error(body.error || 'Something went wrong.');
  return body;
}
async function post(path, value) {
  const response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Something went wrong.');
  return body;
}

function toast(message, bad = false) {
  const el = h('div', { class: `toast${bad ? ' bad' : ''}` }, message);
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), bad ? 6000 : 3200);
}
// Runs an action from a button, showing errors and disabling the button meanwhile.
async function act(button, work, done) {
  if (button) button.disabled = true;
  try {
    const result = await work();
    if (done) toast(done);
    await refresh();
    return result;
  } catch (error) {
    if (!(error instanceof AuthError)) toast(error.message, true);
    return undefined;
  } finally {
    if (button) button.disabled = false;
  }
}
async function copy(textValue, label = 'Copied') {
  try { await navigator.clipboard.writeText(textValue); toast(label); }
  catch { toast('Copy failed. Select the text and copy it.', true); }
}

// ---------- Formatting ----------
const ago = (time) => {
  if (!time) return 'never';
  const seconds = Math.round((Date.now() - time) / 1000);
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return new Date(time).toLocaleDateString();
};
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const colors = ['#0d8a62', '#3a5bd9', '#8c4fe0', '#e0712c', '#0f8fb0', '#d0347f', '#5f9410'];
const colorFor = (value) => colors[[...String(value)].reduce((sum, c) => sum + c.charCodeAt(0), 0) % colors.length];
const initials = (name) => String(name).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const KIND = {
  'claude-code': { short: 'CC', color: '#c96442', logo: 'claude', blurb: 'Coding agent in your terminal or IDE' },
  codex: { short: 'Cx', color: '#202123', logo: 'openai', blurb: 'OpenAI\'s coding agent' },
  'claude-ai': { short: 'C', color: '#d97757', logo: 'claude', blurb: 'claude.ai and Claude Desktop' },
  chatgpt: { short: 'G', color: '#10a37f', logo: 'openai', blurb: 'ChatGPT connectors' },
  hermes: { short: 'H', color: '#5b4bd5', blurb: 'Nous Research agent' },
  openclaw: { short: 'OC', color: '#d94a3a', blurb: 'Personal agent' },
  grok: { short: 'X', color: '#111111', logo: 'x', blurb: 'xAI API with remote MCP' },
  other: { short: '•••', color: '#5d6b63', blurb: 'Any MCP app, script or API' },
};
const kindLogo = (kind, size = 38) => h('span', { class: 'logo', style: `background:${KIND[kind]?.color ?? '#555'};width:${size}px;height:${size}px;border-radius:${Math.round(size / 3.2)}px;font-size:${Math.round(size / 2.6)}px` },
  KIND[kind]?.logo ? h('img', { src: `/logos/${KIND[kind].logo}.svg`, alt: '' }) : KIND[kind]?.short ?? '?');
const oauthKinds = ['chatgpt', 'claude-ai'];

function accountStatus(account) {
  if (account.ready) return h('span', { class: 'pill ok' }, 'Connected');
  if (account.phase === 'qr') return h('span', { class: 'pill warn' }, 'Scan QR code');
  if (account.phase === 'wrong_number') return h('span', { class: 'pill bad' }, 'Wrong phone linked');
  if (account.phase === 'recovering') return h('span', { class: 'pill warn' }, 'Reconnecting');
  return h('span', { class: 'pill info' }, 'Connecting');
}
const baseUrl = () => state.data?.publicUrl || state.data?.appUrl || location.origin;
const mcpUrl = () => `${baseUrl()}/mcp`;
const isTemporary = () => state.data?.mode === 'desktop' && state.data?.tunnel?.provider === 'quick' && state.data?.publicUrl === state.data?.tunnel?.url;

// ---------- Live updates ----------
let refreshTimer;
let refreshing;
async function refresh() {
  if (!state.info?.authenticated) return;
  refreshing ??= api('dashboard').then((data) => { state.data = data; render(); tellDesktop(); }).finally(() => { refreshing = undefined; });
  return refreshing;
}

// ---------- Whatsgate Desktop ----------
// Inside the desktop app this page is the only thing that talks to the server: it reports what is
// pending to the app (tray, badge, quick approvals) and carries out the owner's answers from it.
const desktop = window.whatsgateDesktop;
function tellDesktop() {
  if (!desktop?.update || !state.data) return;
  const d = state.data;
  desktop.update({
    mode: d.mode, version: d.version, publicUrl: d.publicUrl || '', tunnel: d.tunnel ? { provider: d.tunnel.provider, running: Boolean(d.tunnel.running), url: d.tunnel.url || '' } : undefined,
    pending: d.approvals.filter((a) => a.status === 'pending').map((a) => ({ id: a.id, connectionName: a.connectionName, connectionKind: a.connectionKind, account: a.account, accountName: d.accounts.find((x) => x.id === a.account)?.label ?? a.account, kind: a.kind, tool: a.tool, summary: a.summary, created: a.created, expires: a.expires })),
    accounts: d.accounts.map((a) => ({ id: a.id, name: a.label, phone: a.number, ready: Boolean(a.ready), phase: a.phase })),
    connections: d.connections.map((c) => ({ id: c.id, name: c.name, kind: c.kind, paused: Boolean(c.paused), lastUsed: c.lastUsed })),
  });
}
if (desktop?.onCommand) {
  desktop.onCommand(async (command) => {
    if (command.type === 'decide') {
      try {
        await api('decide', { id: command.id, approve: command.approve, minutes: command.minutes });
        toast(command.approve ? 'Approved' : 'Rejected');
        await refresh();
        return { ok: true };
      } catch (error) { await refresh().catch(() => {}); return { error: error.message }; }
    }
    if (command.type === 'go') { location.hash = command.hash; return { ok: true }; }
    if (command.type === 'refresh') { await refresh().catch(() => {}); return { ok: true }; }
    return { error: 'Unknown command' };
  });
}
function refreshSoon() { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => refresh().catch(() => {}), 250); }

function notifyApproval(request) {
  if (state.seen.has(request.id)) return;
  state.seen.add(request.id);
  const title = `${request.connectionName} needs your approval`;
  const body = [request.summary?.title, request.summary?.targetName ?? request.summary?.target].filter(Boolean).join(': ');
  toast(`${title}. ${body}`);
  if (desktop?.notify) desktop.notify({ id: request.id, connectionName: request.connectionName, kind: request.kind, tool: request.tool, summary: request.summary, accountName: state.data?.accounts.find((a) => a.id === request.account)?.label ?? request.account });
  else if ('Notification' in window && Notification.permission === 'granted') {
    const note = new Notification(title, { body, icon: '/icon-512.png', tag: request.id, requireInteraction: true });
    note.onclick = () => { window.focus(); location.hash = '#/approvals'; note.close(); };
  }
}

async function stream() {
  if (state.streamOn) return;
  state.streamOn = true;
  const notifying = ('Notification' in window && Notification.permission === 'granted') || Boolean(window.whatsgateDesktop);
  try {
    const response = await fetch(`/api/owner/events${notifying ? '?notify=1' : ''}`, { credentials: 'same-origin' });
    if (!response.ok) throw new Error('stream');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const line = chunk.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        const event = JSON.parse(line.slice(6));
        if (event.type === 'approval' && event.status === 'pending' && event.request) notifyApproval(event.request);
        if (event.type !== 'hello') refreshSoon();
      }
    }
  } catch {}
  state.streamOn = false;
  if (state.info?.authenticated) setTimeout(stream, 3000);
}

// ---------- Rendering ----------
const root = () => document.getElementById('root');
function editing() {
  const el = document.activeElement;
  return el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && !el.closest('.modal') && root().contains(el);
}
document.addEventListener('focusout', () => setTimeout(() => { if (state.dirty && !editing()) render(); }, 0));
window.addEventListener('hashchange', () => { render(true); window.scrollTo(0, 0); });

const routes = {
  home: { label: 'Home', icon: 'home', view: homeView },
  approvals: { label: 'Approvals', icon: 'inbox', view: approvalsView },
  accounts: { label: 'WhatsApp accounts', short: 'WhatsApp', icon: 'phone', view: accountsView },
  ai: { label: 'AI connections', short: 'AI', icon: 'bot', view: aiView },
  activity: { label: 'Activity', icon: 'activity', view: activityView },
  remote: { label: 'Remote access', short: 'Remote', icon: 'globe', view: remoteView },
  privacy: { label: 'Blocklist', short: 'Blocklist', icon: 'shield', view: privacyView },
  settings: { label: 'Settings', icon: 'settings', view: settingsView },
};
const route = () => { const name = location.hash.replace(/^#\/?/, '').split('?')[0]; return routes[name] ? name : 'home'; };

function render(force = false) {
  if (!state.data) return;
  if (!force && editing()) { state.dirty = true; return; }
  state.dirty = false;
  // The consent page keeps its own state, so live updates must not redraw it.
  if (isConsent) { if (!state.consentShown) { state.consentShown = true; root().replaceChildren(consentView()); } return; }
  if (state.onboarding) {
    root().replaceChildren(onboardingView());
    if (force) root().querySelector('[autofocus]')?.focus();
    renderModal();
    return;
  }
  const current = route();
  const pending = state.data.pending;
  const tab = (name) => h('a', { class: 'nav-tab', href: `#/${name}`, 'aria-current': current === name ? 'page' : undefined },
    icon(routes[name].icon), h('span', {}, routes[name].short ?? routes[name].label),
    name === 'approvals' && pending ? h('span', { class: 'badge' }, pending) : null);
  const where = state.data.mode === 'server' ? 'Server' : 'This PC';
  const shell = h('div', {},
    h('header', { class: 'topbar' },
      h('a', { class: 'brandpill float', href: '#/home' }, h('img', { src: '/icon-192.png', alt: '' }),
        h('span', {}, h('b', {}, 'Whatsgate'), h('small', {}, `${where} · ${state.data.publicUrl ? 'online' : 'local only'}`))),
      h('nav', { class: 'navpill float', 'aria-label': 'Main' }, ['home', 'approvals', 'accounts', 'ai', 'activity', 'remote', 'privacy'].map(tab)),
      h('div', { class: 'corner float' },
        h('a', { class: 'button ghost icon-btn', href: '#/approvals', title: 'Approvals', 'aria-label': `Approvals${pending ? `, ${pending} waiting` : ''}` }, icon('bell'), pending ? h('span', { class: 'badge' }, pending) : null),
        h('button', { class: 'ghost icon-btn', title: theme() === 'dark' ? 'Light mode' : 'Dark mode', onclick: toggleTheme }, icon(theme() === 'dark' ? 'sun' : 'moon')),
        h('a', { class: 'button ghost icon-btn', href: '#/settings', title: 'Settings', 'aria-current': current === 'settings' ? 'page' : undefined }, icon('settings')))),
    h('main', { class: 'page' }, routes[current].view()),
    h('nav', { class: 'tabbar float', 'aria-label': 'Main' }, ['home', 'approvals', 'accounts', 'ai', 'settings'].map(tab)));
  root().replaceChildren(shell);
  document.title = pending ? `(${pending}) Whatsgate` : 'Whatsgate';
  renderModal();
}

function head(title, subtitle, ...actions) {
  return h('div', { class: 'head' }, h('div', {}, h('h1', {}, title), subtitle ? h('p', {}, subtitle) : null), actions.length ? h('div', { class: 'row' }, actions) : null);
}
const EMPTY_ART = { phone: 'phone', bot: 'ai', inbox: 'approve', activity: 'activity', shield: 'block' };
function empty(iconName, title, textValue, action) {
  const art = EMPTY_ART[iconName];
  return h('div', { class: 'empty' }, art ? h('img', { src: `/art/${art}.webp`, alt: '' }) : icon(iconName), h('h3', {}, title), h('p', { class: 'small' }, textValue), action ? h('div', { style: 'margin-top:14px' }, action) : null);
}
function callout(kind, ...children) {
  return h('div', { class: `callout ${kind}` }, icon(kind === 'warn' ? 'warn' : kind === 'ok' ? 'check' : kind === 'bad' ? 'warn' : 'info'), h('div', {}, children));
}
function codeBlock(value) {
  const button = h('button', { class: 'ghost icon-btn copy', title: 'Copy', onclick: () => copy(value) }, icon('copy'));
  return h('div', { class: 'code' }, value, button);
}

// ---------- Home ----------
function homeView() {
  const d = state.data;
  const ready = d.accounts.filter((a) => a.ready).length;
  const pending = d.approvals.filter((a) => a.status === 'pending');
  const name = d.settings.ownerName ? `, ${d.settings.ownerName.split(' ')[0]}` : '';
  const hour = new Date().getHours();
  const greeting = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const notifying = ('Notification' in window && Notification.permission === 'granted') || Boolean(window.whatsgateDesktop);
  const steps = [
    { done: d.accounts.length > 0, label: 'Add a WhatsApp number', href: '#/accounts' },
    { done: d.accounts.some((a) => a.ready), label: 'Scan its QR code on your phone', href: '#/accounts' },
    { done: d.connections.length > 0, label: 'Connect an AI app', href: '#/ai' },
    { done: Boolean(d.publicUrl) || d.mode === 'server', label: 'Optional: reach it from the internet', href: '#/remote' },
    { done: notifying, label: 'Turn on approval notifications', href: '#/settings' },
  ];
  const todo = steps.filter((s) => !s.done);
  const needsScan = d.accounts.find((a) => !a.ready && a.phase === 'qr');

  // The big picture card says the one thing to do next.
  let hero;
  if (pending.length) {
    hero = pic('approve', { tag: 'a', href: '#/approvals', cls: 'hero', kicker: 'Waiting for you', title: `${plural(pending.length, 'request')} to approve`,
      text: `${pending[0].connectionName}: ${pending[0].summary?.title ?? pending[0].tool}. Nothing happens until you decide.`,
      actions: h('span', { class: 'button pic-btn solid' }, 'Review now', icon('arrow')) });
  } else if (!d.accounts.length) {
    hero = pic('phone', { cls: 'hero', kicker: 'Step 1', title: 'Link your first WhatsApp number', text: 'Personal, business or an agent number. It links by QR code, just like WhatsApp Web.',
      actions: h('button', { class: 'pic-btn solid', onclick: () => openModal(addAccountModal) }, icon('plus'), 'Add a number') });
  } else if (needsScan) {
    hero = pic('phone', { tag: 'a', href: '#/accounts', cls: 'hero', kicker: 'Almost there', title: `Scan the QR code for ${needsScan.label}`,
      text: 'On that phone: WhatsApp → Settings → Linked devices → Link a device.', actions: h('span', { class: 'button pic-btn solid' }, 'Show QR code', icon('arrow')) });
  } else if (!d.connections.length) {
    hero = pic('ai', { cls: 'hero', kicker: 'Next', title: 'Connect your first AI', text: 'Claude, ChatGPT, Codex, Hermes, OpenClaw, Grok or any MCP app. You choose what each may do.',
      actions: h('button', { class: 'pic-btn solid', onclick: () => openModal(connectWizard) }, icon('plus'), 'Connect an AI') });
  } else {
    hero = pic('chat', { cls: 'hero', kicker: 'All set', title: 'Your AI is on WhatsApp, on your terms',
      text: `${plural(d.connections.length, 'AI connection')} across ${plural(d.accounts.length, 'number')}. Requests that need you arrive here and as notifications.`,
      actions: [h('a', { class: 'button pic-btn solid', href: '#/ai' }, 'AI connections'), h('a', { class: 'button pic-btn', href: '#/activity' }, 'Activity')] });
  }

  const statusCard = h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('span', { class: 'muted small' }, 'WhatsApp numbers connected'), h('a', { href: '#/accounts' }, 'Manage')),
    h('div', { class: 'row', style: 'align-items:baseline;gap:0.4rem' }, h('span', { class: 'bignum' }, ready), h('span', { class: 'muted' }, `of ${d.accounts.length}`)),
    h('div', { class: 'bars' }, d.accounts.length ? d.accounts.map((a) => h('span', { class: a.ready ? 'on' : 'warn', title: a.label })) : h('span', {})),
    h('div', { class: 'stats' },
      h('a', { class: 'stat', href: '#/ai' }, h('b', {}, d.connections.length), h('span', {}, 'AI connections')),
      h('a', { class: 'stat c2', href: '#/approvals' }, h('b', {}, pending.length), h('span', {}, 'waiting')),
      h('a', { class: 'stat c3', href: '#/remote' }, h('b', {}, d.mode === 'server' || d.publicUrl ? 'Online' : 'Local'), h('span', {}, d.mode === 'server' ? 'server' : d.publicUrl ? 'from anywhere' : 'this PC only'))));
  const setupCard = todo.length ? h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, 'Finish setting up'), h('span', { class: 'muted small' }, `${steps.length - todo.length} of ${steps.length}`)),
    h('div', { class: 'setup-list' }, steps.map((s) => h('a', { href: s.href },
      h('span', { class: `tick${s.done ? ' on' : ''}` }, s.done ? icon('check') : ''),
      h('span', { class: 'grow', style: s.done ? 'color:var(--muted);text-decoration:line-through' : '' }, s.label))))) : null;

  return h('div', {},
    head(`${greeting}${name}`, 'Your WhatsApp, safely connected to your AI apps.'),
    h('div', { class: 'home-top' }, h('div', { class: 'rise' }, hero), h('div', { class: 'side-col rise', style: '--i:1' }, statusCard, setupCard)),
    pending.length ? h('div', { class: 'stack rise', style: '--i:2;margin-bottom:1.1rem' }, pending.slice(0, 2).map(approvalCard)) : null,
    h('div', { class: 'grid two rise', style: '--i:2' },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', {}, 'WhatsApp numbers'), h('a', { href: '#/accounts' }, 'Manage')),
        d.accounts.length ? h('div', { class: 'list' }, d.accounts.map((a) => h('div', { class: 'item' },
          h('span', { class: 'avatar', style: `background:${colorFor(a.id)}` }, initials(a.label)),
          h('div', { class: 'grow' }, h('div', { class: 'ellipsis' }, a.label), h('div', { class: 'small muted' }, `+${a.number} · ${d.options.access[a.access]}`)), accountStatus(a))))
          : empty('phone', 'No numbers yet', 'Add the WhatsApp numbers you want AI to help with.')),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', {}, 'AI connections'), h('a', { href: '#/ai' }, 'Manage')),
        d.connections.length ? h('div', { class: 'list' }, d.connections.map((c) => h('div', { class: 'item' },
          kindLogo(c.kind, 44), h('div', { class: 'grow' }, h('div', { class: 'ellipsis' }, c.name), h('div', { class: 'small muted' }, `Last used ${ago(c.lastUsed)}`)),
          c.paused ? h('span', { class: 'pill warn' }, 'Paused') : h('span', { class: 'pill plain' }, plural(Object.values(c.grants).filter((g) => g !== 'off').length, 'number')))))
          : empty('bot', 'No AI connected', 'Connect Claude, ChatGPT, Codex, Hermes or any MCP app.'))),
    h('h2', { class: 'rise', style: '--i:3;margin:2rem 0.25rem 1rem' }, 'More'),
    h('div', { class: 'grid rise', style: '--i:3' },
      pic('remote', { tag: 'a', href: '#/remote', cls: 'small', heading: 'h3', title: 'Remote access', text: d.mode === 'server' ? 'This server is reachable over HTTPS.' : d.publicUrl ? 'Online. AI apps anywhere can reach this PC.' : 'Give AI apps on other networks a secure link.' }),
      pic('block', { tag: 'a', href: '#/privacy', cls: 'small', heading: 'h3', title: 'Blocklist', text: d.blocklist.length ? `${d.blocklist.length} ${d.blocklist.length === 1 ? 'entry' : 'entries'} hidden from every AI.` : 'Hide family, clients or groups from every AI.' }),
      pic('activity', { tag: 'a', href: '#/activity', cls: 'small', heading: 'h3', title: 'Activity', text: d.actions.length ? `${plural(d.actions.length, 'action')} by AI so far. See what was sent.` : 'Everything AI sends or changes shows up here.' })));
}

// ---------- Approvals ----------
function approvalCard(request) {
  const account = state.data.accounts.find((a) => a.id === request.account);
  const pending = request.status === 'pending';
  const s = request.summary ?? {};
  const statusPill = { pending: ['warn', 'Waiting'], running: ['info', 'Running'], approved: ['ok', 'Approved'], rejected: ['bad', 'Rejected'], expired: ['plain', 'Expired'] }[request.status] ?? ['plain', request.status];
  const decide = (button, approve, minutes) => act(button, () => api('decide', { id: request.id, approve, minutes }), approve ? 'Approved' : 'Rejected');
  return h('div', { class: `card approval${pending ? '' : ' done'}` },
    h('div', { class: 'spread' },
      h('div', { class: 'row' }, kindLogo(request.connectionKind, 30), h('div', {}, h('div', { class: 'what' }, `${request.connectionName}: ${s.title ?? request.tool}`),
        h('div', { class: 'meta' }, h('span', {}, `On ${account?.label ?? request.account}`), s.target ? h('span', {}, `To ${s.targetName ? `${s.targetName} (${s.target})` : s.target}`) : null, h('span', {}, ago(request.created))))),
      h('span', { class: `pill ${statusPill[0]}` }, statusPill[1])),
    s.detail ? h('blockquote', {}, s.detail) : null,
    s.why ? h('div', { class: 'small muted' }, h('b', {}, 'The AI says: '), s.why) : null,
    request.error ? callout('bad', request.error) : null,
    pending ? h('div', { class: 'actions' },
      h('button', { class: 'danger', onclick: (e) => decide(e.currentTarget, false) }, icon('x'), 'Reject'),
      request.kind === 'read' ? h('button', { onclick: (e) => decide(e.currentTarget, true, 30), title: 'Also allow further reads by this AI on this account for 30 minutes' }, 'Allow reads for 30 min') : null,
      h('button', { class: 'primary', onclick: (e) => decide(e.currentTarget, true) }, icon('check'), request.kind === 'send' ? 'Approve and send' : 'Approve')) : null);
}
function approvalsView() {
  const list = state.data.approvals;
  const pending = list.filter((a) => a.status === 'pending');
  const past = list.filter((a) => a.status !== 'pending');
  const canNotify = 'Notification' in window && Notification.permission !== 'granted' && !window.whatsgateDesktop;
  return h('div', {},
    head('Approvals', 'When an AI connection is set to ask you, its requests wait here. Nothing happens until you approve.'),
    canNotify ? h('div', { style: 'margin-bottom:14px' }, callout('info', 'Get a notification when an AI asks. ', h('button', { class: 'ghost', style: 'padding:0 4px;min-height:0;color:var(--info)', onclick: enableNotifications }, 'Turn on notifications'))) : null,
    pending.length ? h('div', { class: 'stack' }, pending.map(approvalCard))
      : h('div', { class: 'card' }, empty('inbox', 'Nothing to approve', 'Requests from AI connections set to "Ask me" appear here, with a notification.')),
    past.length ? h('div', { style: 'margin-top:26px' }, h('h2', { style: 'margin-bottom:12px' }, 'Recent decisions'), h('div', { class: 'stack' }, past.slice(0, 20).map(approvalCard))) : null);
}
async function enableNotifications() {
  if (!('Notification' in window)) return toast('This browser cannot show notifications.', true);
  const result = await Notification.requestPermission();
  if (result === 'granted') { toast('Notifications are on'); state.streamOn = false; location.reload(); }
  else toast('Notifications were blocked. Allow them in the browser\'s site settings.', true);
}

// ---------- Accounts ----------
function accountsView() {
  const d = state.data;
  return h('div', {},
    head('WhatsApp accounts', 'Each number links like WhatsApp Web. Its access level is the most any AI can get on it.',
      h('button', { class: 'primary', onclick: () => openModal(addAccountModal) }, icon('plus'), 'Add account')),
    d.accounts.length ? h('div', { class: 'grid' }, d.accounts.map(accountCard))
      : h('div', { class: 'card' }, empty('phone', 'Add your first WhatsApp number', 'You will scan a QR code with that phone, like linking WhatsApp Web.', h('button', { class: 'primary', onclick: () => openModal(addAccountModal) }, icon('plus'), 'Add account'))));
}
function accountCard(account) {
  const d = state.data;
  const o = d.options;
  const form = h('form', { class: 'form', onsubmit: (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    act(e.submitter, () => api('update_account', { id: account.id, label: f.get('label'), number: f.get('number'), access: f.get('access'), caution: f.get('caution'), limit: f.get('limit'), notes: f.get('notes') }), 'Saved');
  } },
  h('div', { class: 'form two' },
    h('label', {}, 'Name', h('input', { name: 'label', value: account.label, maxlength: 60 })),
    h('label', {}, 'Number', h('input', { name: 'number', value: `+${account.number}`, inputmode: 'tel' })),
    h('label', {}, 'Most AI can do', select('access', o.access, account.access)),
    h('label', {}, 'Care level', select('caution', o.caution, account.caution))),
  h('label', {}, 'Actions per 10 minutes', h('span', { class: 'hint' }, 'A safety limit for each account.'), h('input', { name: 'limit', type: 'number', min: 1, max: 500, value: account.limit ?? 30 })),
  h('label', {}, 'Notes for AI', h('span', { class: 'hint' }, 'What this number is for, who to be careful with.'), h('textarea', { name: 'notes', rows: 3, maxlength: 1000 }, account.notes ?? '')),
  h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'primary' }, 'Save changes')));
  return h('div', { class: 'card account' },
    h('div', { class: 'top' },
      h('span', { class: 'avatar', style: `background:${colorFor(account.id)}` }, initials(account.label)),
      h('div', { style: 'flex:1;min-width:0' }, h('h2', { class: 'ellipsis' }, account.label), h('div', { class: 'muted small' }, `+${account.number} · ${o.access[account.access]} · ${account.caution}`)),
      accountStatus(account)),
    account.qr ? h('div', { class: 'qr' },
      h('img', { src: account.qr, alt: `QR code for ${account.label}` }),
      h('div', { class: 'stack', style: 'gap:0.5rem' }, h('b', {}, `Scan with the phone that has +${account.number}`),
        h('ol', { class: 'steps small' }, h('li', {}, 'Open WhatsApp → Settings → Linked devices.'), h('li', {}, 'Tap Link a device.'), h('li', {}, 'Point the camera at this code.')),
        h('span', { class: 'small muted' }, 'The code refreshes by itself.'))) : null,
    account.phase === 'wrong_number' ? callout('bad', `This QR was scanned by +${account.linked}, not +${account.number}. Remove that linked device on the phone to get a new code, or use the linked number.`,
      h('div', { style: 'margin-top:8px' }, h('button', { onclick: (e) => act(e.currentTarget, () => api('use_linked_number', { id: account.id }), 'Number updated') }, `Use +${account.linked}`))) : null,
    !account.ready && !account.qr && account.phase !== 'wrong_number' ? h('p', { class: 'small muted' }, account.status, account.nextSteps ? ` ${account.nextSteps}` : '') : null,
    h('details', {}, h('summary', {}, 'Settings'), form),
    h('div', { class: 'row' },
      h('button', { onclick: (e) => act(e.currentTarget, () => api('reconnect', { id: account.id }), 'Reconnecting') }, icon('refresh'), 'Reconnect'),
      h('button', { class: 'ghost danger', style: 'margin-left:auto', onclick: (e) => confirmThen(`Remove ${account.label}?`, 'Whatsgate unlinks it and forgets its settings. Also remove the linked device on the phone.', 'Remove', () => act(e.currentTarget, () => api('remove_account', { id: account.id }), 'Account removed')) }, icon('trash'), 'Remove')));
}
function select(name, options, value) {
  return h('select', { name }, Object.entries(options).map(([key, label]) => h('option', { value: key, selected: key === value }, typeof label === 'string' ? label : label.label)));
}
function addAccountModal(close, inline = false) {
  const o = state.data.options;
  return h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const added = await act(e.submitter, () => api('add_account', { label: f.get('label'), number: f.get('number'), access: f.get('access'), caution: f.get('caution'), notes: f.get('notes'), limit: f.get('limit') }), 'Account added. Scan the QR code.');
    if (added) { close(); if (!inline) location.hash = '#/accounts'; }
  } },
  inline ? null : h('div', { class: 'modal-head' }, h('div', {}, h('h2', {}, 'Add a WhatsApp account'), h('p', { class: 'muted small' }, 'After this, scan a QR code on that phone.'))),
  h('div', { class: 'form two' },
    h('label', {}, 'Name', h('input', { name: 'label', required: true, maxlength: 60, placeholder: 'Business line', autofocus: true })),
    h('label', {}, 'Number with country code', h('input', { name: 'number', required: true, inputmode: 'tel', placeholder: '+92 300 1234567' })),
    h('label', {}, 'Most AI can do', h('span', { class: 'hint' }, 'A ceiling for every AI.'), select('access', o.access, 'read_write')),
    h('label', {}, 'Care level', h('span', { class: 'hint' }, 'How careful AI must be.'), select('caution', o.caution, 'strict'))),
  h('label', {}, 'Notes for AI', h('textarea', { name: 'notes', rows: 2, maxlength: 1000, placeholder: 'What this number is for' })),
  h('input', { type: 'hidden', name: 'limit', value: 30 }),
  h('div', { class: 'actions' }, inline ? null : h('button', { type: 'button', onclick: close }, 'Cancel'), h('button', { type: 'submit', class: 'primary' }, 'Add and show QR')));
}

// ---------- AI connections ----------
function defaultGrant(account) {
  if (account.access === 'off') return 'off';
  if (account.access === 'read') return 'read';
  return 'ask_send';
}
function permissionTable(grants, onChange) {
  const d = state.data;
  if (!d.accounts.length) return callout('info', 'Add a WhatsApp account first. You can give this AI access to it later.');
  return h('div', { class: 'perm' }, d.accounts.map((account) => {
    const ceiling = account.access === 'off' ? 'This account has AI turned off.' : account.access === 'read' ? 'Account allows reading only.' : account.access === 'write' ? 'Account allows sending only.' : '';
    const value = grants[account.id] ?? 'off';
    const control = h('select', { 'aria-label': `Access to ${account.label}`, onchange: (e) => onChange(account.id, e.currentTarget.value) },
      Object.entries(d.options.grants).map(([key, level]) => h('option', { value: key, selected: key === value }, level.label)));
    return h('div', { class: 'perm-row' },
      h('div', {}, h('div', {}, h('b', {}, account.label), ' ', h('span', { class: 'muted small' }, `+${account.number}`)),
        h('div', { class: 'note' }, d.options.grants[value]?.hint, ceiling ? ` ${ceiling}` : '')),
      control);
  }));
}
function aiView() {
  const d = state.data;
  return h('div', {},
    head('AI connections', 'Each AI app gets its own access, which you can change or remove any time.',
      h('button', { class: 'primary', onclick: () => openModal(connectWizard) }, icon('plus'), 'Connect an AI')),
    d.connections.length ? h('div', { class: 'stack' }, d.connections.map(connectionCard))
      : h('div', { class: 'card' }, empty('bot', 'Connect your first AI', 'Claude Code, Codex, Claude.ai, ChatGPT, Hermes, OpenClaw, Grok or anything that speaks MCP or HTTP.',
        h('button', { class: 'primary', onclick: () => openModal(connectWizard) }, icon('plus'), 'Connect an AI'))),
    h('div', { class: 'card flat', style: 'margin-top:18px' },
      h('h3', {}, 'How access works'),
      h('div', { class: 'list', style: 'margin-top:6px' }, Object.entries(d.options.grants).map(([key, level]) => h('div', { class: 'item small' },
        h('b', { style: 'min-width:190px' }, level.label), h('span', { class: 'muted' }, level.hint)))),
      h('p', { class: 'small muted', style: 'margin-top:10px' }, 'An account\'s own setting is always the ceiling. The blocklist and per-account limits apply to every AI.')));
}
function connectionCard(connection) {
  const grants = { ...connection.grants };
  const auth = connection.auth === 'oauth' ? 'Signed in with OAuth' : `Key ${connection.keyHint ?? ''}`;
  return h('div', { class: 'card stack' },
    h('div', { class: 'spread' },
      h('div', { class: 'row', style: 'min-width:0' }, kindLogo(connection.kind, 38), h('div', { style: 'min-width:0' }, h('h2', { class: 'ellipsis' }, connection.name),
        h('div', { class: 'meta' }, h('span', {}, state.data.options.kinds[connection.kind]), h('span', {}, auth), h('span', {}, `Last used ${ago(connection.lastUsed)}`)))),
      connection.paused ? h('span', { class: 'pill warn' }, 'Paused') : h('span', { class: 'pill ok' }, 'Active')),
    permissionTable(grants, (accountId, value) => {
      grants[accountId] = value;
      act(null, () => api('update_connection', { id: connection.id, grants }), 'Access updated');
    }),
    h('div', { class: 'row' },
      h('button', { onclick: () => openModal((close) => setupGuide(close, connection.kind, { connection })) }, icon('info'), 'Setup steps'),
      connection.auth === 'key' ? h('button', { onclick: (e) => confirmThen('Create a new key?', 'The current key stops working right away. You will need to paste the new one into the AI app.', 'Create new key', async () => {
        const result = await act(e.currentTarget, () => api('regenerate_key', { id: connection.id }), 'New key created');
        if (result) openModal((close) => setupGuide(close, connection.kind, { connection: result.connection, key: result.key }));
      }) }, icon('key'), 'New key') : null,
      h('button', { onclick: (e) => act(e.currentTarget, () => api('update_connection', { id: connection.id, paused: !connection.paused }), connection.paused ? 'Resumed' : 'Paused') }, icon(connection.paused ? 'play' : 'pause'), connection.paused ? 'Resume' : 'Pause'),
      h('button', { class: 'ghost danger', style: 'margin-left:auto', onclick: (e) => confirmThen(`Disconnect ${connection.name}?`, 'Its key or sign-in stops working immediately.', 'Disconnect', () => act(e.currentTarget, () => api('remove_connection', { id: connection.id }), 'Disconnected')) }, icon('trash'), 'Disconnect')));
}

function kindTiles(onPick) {
  return h('div', { class: 'tiles' }, Object.entries(state.data.options.kinds).map(([kind, label]) => h('button', { class: 'tile', onclick: () => onPick(kind) },
    kindLogo(kind), h('span', {}, label), h('small', {}, KIND[kind]?.blurb))));
}
function connectWizard(close, startKind) {
  const d = state.data;
  const wizard = { kind: undefined, grants: Object.fromEntries(d.accounts.map((a) => [a.id, defaultGrant(a)])), name: '' };
  const box = h('div', { class: 'stack' });
  const pick = () => {
    fill(box, 
      h('div', { class: 'modal-head' }, h('div', {}, h('h2', {}, 'Connect an AI'), h('p', { class: 'muted small' }, 'Pick the app. You choose exactly what it may do next.')), closeButton(close)),
      kindTiles(choose));
  };
  const choose = (kind) => { wizard.kind = kind; wizard.name = d.options.kinds[kind]; oauthKinds.includes(kind) ? openGuide() : access(); };
  const openGuide = () => fill(box, setupGuide(close, wizard.kind, { back: pick }));
  const access = () => {
    const local = d.mode === 'desktop' && ['claude-code', 'codex'].includes(wizard.kind);
    const nameInput = h('input', { value: wizard.name, maxlength: 60, oninput: (e) => { wizard.name = e.currentTarget.value; } });
    const create = async (button) => {
      const result = await act(button, () => api('add_connection', { kind: wizard.kind, name: wizard.name, grants: wizard.grants }), 'AI connection created');
      if (result) fill(box, setupGuide(close, wizard.kind, { connection: result.connection, key: result.key }));
    };
    const auto = async (button) => {
      const app = wizard.kind === 'codex' ? 'codex' : 'claude';
      const result = await act(button, () => api('connect_local', { app, grants: wizard.grants }), `${d.options.kinds[wizard.kind]} is connected`);
      if (result) fill(box, h('div', { class: 'stack' },
        h('div', { class: 'modal-head' }, h('h2', {}, 'Connected'), closeButton(close)),
        callout('ok', `${d.options.kinds[wizard.kind]} on this PC can now use Whatsgate. Start a new session and ask it to check your WhatsApp accounts.`),
        h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: close }, 'Done'))));
    };
    fill(box, 
      h('div', { class: 'modal-head' }, h('div', { class: 'row' }, kindLogo(wizard.kind), h('div', {}, h('h2', {}, `What may ${d.options.kinds[wizard.kind]} do?`), h('p', { class: 'muted small' }, 'Per account. You can change this any time.'))), closeButton(close)),
      h('label', {}, 'Name', h('span', { class: 'hint' }, 'So you can tell your AIs apart, for example "Hermes on VPS".'), nameInput),
      permissionTable(wizard.grants, (accountId, value) => { wizard.grants[accountId] = value; access(); }),
      callout('info', '"Ask me" levels send every request to Approvals and notify you. Nothing happens until you approve.'),
      h('div', { class: 'actions' },
        h('button', { onclick: pick }, 'Back'),
        local ? h('button', { onclick: (e) => create(e.currentTarget) }, 'Show manual steps') : null,
        local ? h('button', { class: 'primary', onclick: (e) => auto(e.currentTarget) }, icon('sparkle'), 'Set up on this PC')
          : h('button', { class: 'primary', onclick: (e) => create(e.currentTarget) }, 'Create connection')));
  };
  if (startKind) choose(startKind); else pick();
  return box;
}
function closeButton(close) { return h('button', { class: 'ghost icon-btn', title: 'Close', onclick: close }, icon('x')); }

// Setup steps for each kind of AI app.
function setupGuide(close, kind, { connection, key, back } = {}) {
  const d = state.data;
  const url = mcpUrl();
  const shownKey = key ?? 'YOUR_KEY';
  const remoteNeeded = !['claude-code', 'codex', 'other'].includes(kind) || d.mode === 'server';
  const noPublic = d.mode === 'desktop' && !d.publicUrl;
  const parts = [];
  if (key) {
    parts.push(h('div', { class: 'stack' }, h('h3', {}, 'Your key'), h('div', { class: 'secret' }, h('span', {}, key), h('button', { class: 'ghost icon-btn', title: 'Copy key', onclick: () => copy(key, 'Key copied') }, icon('copy'))),
      h('p', { class: 'small muted' }, 'Shown only now. Whatsgate keeps only a fingerprint. If you lose it, create a new key.')));
  } else if (connection?.auth === 'key') {
    parts.push(callout('info', 'Replace YOUR_KEY with this connection\'s key. If you no longer have it, use "New key".'));
  }
  if (noPublic && (oauthKinds.includes(kind) || ['hermes', 'openclaw', 'grok'].includes(kind))) {
    parts.push(callout('warn', `${d.options.kinds[kind]} usually runs on another computer, so it needs an internet address. Turn on a permanent link in Remote access first.`,
      h('div', { style: 'margin-top:8px' }, h('a', { href: '#/remote', class: 'button', onclick: close }, icon('globe'), 'Remote access'))));
  }
  if (isTemporary() && remoteNeeded) {
    parts.push(callout('warn', 'You are on a temporary link. Its address changes every time Whatsgate or the PC restarts, and this connection will break. Use a permanent link for AI apps.'));
  }
  const steps = (...items) => h('ol', { class: 'steps' }, items.map((item) => h('li', {}, item)));
  const header = `Authorization: Bearer ${shownKey}`;
  switch (kind) {
    case 'claude-code':
      parts.push(h('h3', {}, 'Run this in a terminal'), codeBlock(`claude mcp add --transport http -s user whatsgate ${url} --header "${header}"`),
        h('p', { class: 'small muted' }, 'Then start a new Claude Code session and ask: "Check my WhatsApp accounts".'));
      if (d.mode === 'desktop') parts.push(h('p', { class: 'small muted' }, 'Tip: on this PC, the "Set up on this PC" button does this for you.'));
      break;
    case 'codex':
      parts.push(h('h3', {}, 'Add this to ~/.codex/config.toml'), codeBlock(`[mcp_servers.whatsgate]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${shownKey}" }`),
        h('p', { class: 'small muted' }, 'Then start a new Codex session.'));
      break;
    case 'claude-ai':
      parts.push(h('h3', {}, 'In Claude'), steps('Open claude.ai or Claude Desktop → Settings → Connectors.', 'Click "Add custom connector". Name it Whatsgate.', h('span', {}, 'Paste this URL: ', h('code', {}, url)),
        'Click Connect. A Whatsgate page opens: sign in if asked, choose what Claude may do, then Allow.'),
      codeBlock(url), callout('info', 'No key needed: Claude signs in through Whatsgate (OAuth). The new connection appears here after you allow it.'));
      break;
    case 'chatgpt':
      parts.push(h('h3', {}, 'In ChatGPT'), steps('Settings → Apps & Connectors → Advanced settings → turn on Developer mode.', 'Back in Apps & Connectors, click Create (or Add custom connector).',
        h('span', {}, 'Name: Whatsgate. MCP server URL: ', h('code', {}, url), '. Authentication: OAuth.'), 'Click Create. A Whatsgate page opens: sign in if asked, choose what ChatGPT may do, then Allow.',
        'In a chat, turn on the Whatsgate connector from the + menu.'),
      codeBlock(url), callout('info', 'No key needed: ChatGPT signs in through Whatsgate (OAuth). Menu names change often; look for "Developer mode" and "Connectors".'));
      break;
    case 'hermes':
      parts.push(h('h3', {}, 'Add to Hermes\' config.yaml'), codeBlock(`mcp_servers:\n  whatsgate:\n    url: "${url}"\n    headers:\n      Authorization: "Bearer ${shownKey}"`),
        h('p', { class: 'small muted' }, 'Restart Hermes. If Hermes runs in Docker on the same server as Whatsgate, the public URL above works too.'));
      break;
    case 'openclaw':
      parts.push(h('h3', {}, 'In OpenClaw'), steps('Add Whatsgate as a remote MCP server with this URL and header (or use the REST API below).', 'Optionally give OpenClaw the skill file so it knows your accounts and rules.'),
        codeBlock(`URL: ${url}\n${header}`));
      break;
    case 'grok':
      parts.push(h('h3', {}, 'With the xAI API (remote MCP tool)'), codeBlock(`{\n  "type": "mcp",\n  "server_label": "whatsgate",\n  "server_url": "${url}",\n  "authorization": "Bearer ${shownKey}"\n}`),
        h('p', { class: 'small muted' }, 'Add this to the tools list of your Responses API request. Check xAI\'s remote MCP docs for the exact field names.'));
      break;
    default:
      parts.push(h('h3', {}, 'Any MCP app (Streamable HTTP)'), codeBlock(`URL: ${url}\n${header}`),
        h('h3', {}, 'Apps that only run local MCP servers'), codeBlock(`npx -y github:MusaBukhari237/whatsgate-mcp --url ${baseUrl()} --key ${shownKey}`));
  }
  if (!oauthKinds.includes(kind)) {
    parts.push(h('details', {}, h('summary', {}, 'REST API and skill file'),
      h('div', { class: 'stack' },
        h('p', { class: 'small muted' }, 'For scripts and agents without MCP. Same tools and rules.'),
        codeBlock(`curl -X POST ${baseUrl()}/api/v1/tools/accounts \\\n  -H "${header}" -H "Content-Type: application/json" -d "{}"`),
        connection ? h('button', { onclick: (e) => act(e.currentTarget, async () => { const { text } = await api('skill', { id: connection.id }); download('SKILL.md', text, 'text/markdown'); }) }, icon('download'), 'Download skill file (SKILL.md)') : null)));
  }
  return h('div', { class: 'stack' },
    h('div', { class: 'modal-head' }, h('div', { class: 'row' }, kindLogo(kind), h('div', {}, h('h2', {}, `Connect ${state.data.options.kinds[kind]}`), connection ? h('p', { class: 'muted small' }, connection.name) : null)), closeButton(close)),
    parts,
    h('div', { class: 'actions' }, back ? h('button', { onclick: back }, 'Back') : null, h('button', { class: 'primary', onclick: close }, 'Done')));
}
function download(name, content, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------- Activity ----------
function activityView() {
  const actions = state.data.actions;
  const label = (id) => state.data.accounts.find((a) => a.id === id)?.label ?? id;
  const pill = (status) => h('span', { class: `pill ${status === 'done' ? 'ok' : status === 'failed' ? 'bad' : status === 'uncertain' ? 'warn' : 'info'}` }, status);
  const target = (t) => (typeof t === 'string' ? t : t?.name ?? t?.number ?? t?.id ?? '');
  return h('div', {},
    head('Activity', 'Everything AI sent or changed, newest first. Reads are not listed.'),
    actions.length ? h('div', { class: 'card scroll' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, ['When', 'Account', 'AI', 'Action', 'To', 'Result', 'Approval'].map((c) => h('th', {}, c)))),
      h('tbody', {}, actions.map((a) => h('tr', {},
        h('td', { class: 'muted', title: new Date(a.created).toLocaleString() }, ago(a.created)), h('td', {}, label(a.account)), h('td', {}, a.connection ?? '—'),
        h('td', {}, a.action.replace(/_/g, ' ')), h('td', {}, target(a.target)), h('td', {}, pill(a.status)),
        h('td', { class: 'small muted', style: 'max-width:260px' }, a.approvedBy === 'owner_app' ? 'You, in the app' : `${a.approvedBy}: ${a.approval}`))))))
      : h('div', { class: 'card' }, empty('activity', 'No activity yet', 'Messages and changes made by AI appear here.')));
}

// ---------- Remote access ----------
function remoteView() {
  const d = state.data;
  if (d.mode === 'server') {
    return h('div', {},
      head('Remote access', 'This Whatsgate runs on a server, so it is already reachable over HTTPS.'),
      h('div', { class: 'stack' },
        h('div', { class: 'card stack' }, h('div', { class: 'spread' }, h('h2', {}, 'Online'), h('span', { class: 'pill ok' }, 'Permanent')),
          h('p', { class: 'muted' }, 'Use these addresses from any device or AI app.'),
          h('label', {}, 'App', codeBlock(baseUrl())), h('label', {}, 'MCP server for AI apps', codeBlock(mcpUrl()))),
        h('div', { class: 'card stack' }, h('h3', {}, 'Security'),
          h('ul', { class: 'steps' }, h('li', {}, 'The app needs your owner password. Five wrong tries lock sign-in for 10 minutes.'),
            h('li', {}, 'AI apps need their own key or an OAuth sign-in you approved. Remove a connection to cut it off instantly.'),
            h('li', {}, 'Use a long, unique password. To use your own domain, point it at this server and set WHATSGATE_PUBLIC_URL.')))));
  }
  const t = d.tunnel;
  const on = t.state === 'on' || t.state === 'starting';
  const statusCard = h('div', { class: 'card stack' },
    h('div', { class: 'spread' }, h('h2', {}, on ? (t.state === 'on' ? 'Your PC is online' : 'Connecting…') : 'Only on this PC'),
      h('span', { class: `pill ${t.state === 'on' ? 'ok' : t.state === 'error' ? 'bad' : t.state === 'starting' ? 'info' : 'plain'}` }, t.state === 'on' ? (d.options.providers[t.provider]?.permanent ? 'Permanent link' : 'Temporary link') : t.state)),
    t.url ? h('div', { class: 'stack' }, h('label', {}, 'App', codeBlock(t.url)), h('label', {}, 'MCP server for AI apps', codeBlock(`${t.url}/mcp`))) : h('p', { class: 'muted' }, 'AI apps and devices on other networks cannot reach Whatsgate yet.'),
    t.error ? callout('bad', t.error) : null,
    t.provider === 'quick' && t.state === 'on' ? callout('warn', 'This temporary address changes every time Whatsgate or your PC restarts. Fine for a quick test or for opening the app on your phone, but do not connect AI apps or MCP to it: they will break on the next restart.') : null,
    on ? h('div', { class: 'actions' }, h('button', { class: 'danger', onclick: (e) => act(e.currentTarget, () => api('tunnel_stop'), 'Remote access is off') }, 'Turn off')) : null);
  if (!d.hasPassword) {
    return h('div', {}, head('Remote access', 'Reach this PC\'s Whatsgate from your phone, a VPS or AI apps on other networks.'),
      h('div', { class: 'stack' }, statusCard, passwordCard('First, set an owner password', 'Anyone who opens your link from the internet must sign in with it.')));
  }
  const choice = { provider: t.provider !== 'none' ? t.provider : 'quick' };
  const fields = h('div', { class: 'stack' });
  const showFields = () => {
    const p = choice.provider;
    fill(fields, 
      p === 'quick' ? callout('info', 'Instant, free and needs no account (Cloudflare quick tunnel). You get a random address that changes on every restart.') : null,
      p === 'ngrok' ? h('div', { class: 'stack' },
        h('ol', { class: 'steps' }, h('li', {}, 'Create a free account at ngrok.com (Google or GitHub sign-in works).'), h('li', {}, 'Copy your authtoken from the ngrok dashboard (Getting started → Your Authtoken).'),
          h('li', {}, 'Optional: copy your free static domain from Domains (looks like name.ngrok-free.app). Without one, ngrok uses your account\'s default dev domain.')),
        h('label', {}, 'ngrok authtoken', h('input', { name: 'ngrokToken', type: 'password', autocomplete: 'off', placeholder: t.ngrokToken ? 'Saved. Paste a new one to replace it.' : 'Paste your authtoken' })),
        h('label', {}, 'Static domain (optional)', h('input', { name: 'hostname', placeholder: 'your-name.ngrok-free.app', value: t.provider === 'ngrok' ? t.hostname : '' }))) : null,
      p === 'cloudflare' ? h('div', { class: 'stack' },
        h('ol', { class: 'steps' }, h('li', {}, 'Your domain must use Cloudflare DNS (free plan is fine).'), h('li', {}, 'In Cloudflare: Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared. Copy the token from the install command.'),
          h('li', {}, `Add a public hostname, for example whatsgate.yourdomain.com, with service http://localhost:${location.port || 48731}.`)),
        h('label', {}, 'Tunnel token', h('input', { name: 'cloudflareToken', type: 'password', autocomplete: 'off', placeholder: t.cloudflareToken ? 'Saved. Paste a new one to replace it.' : 'eyJh…' })),
        h('label', {}, 'Public hostname', h('input', { name: 'hostname', placeholder: 'whatsgate.yourdomain.com', value: t.provider === 'cloudflare' ? t.hostname : '' }))) : null);
  };
  showFields();
  const option = (id, title, desc) => h('label', { class: 'option' }, h('input', { type: 'radio', name: 'provider', value: id, checked: choice.provider === id, onchange: () => { choice.provider = id; showFields(); } }), h('b', {}, title), h('p', {}, desc));
  const form = h('form', { class: 'card stack', onsubmit: (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const args = { provider: choice.provider };
    if (f.get('ngrokToken')) args.ngrokToken = f.get('ngrokToken');
    if (f.get('cloudflareToken')) args.cloudflareToken = f.get('cloudflareToken');
    if (f.has('hostname')) args.hostname = f.get('hostname');
    act(e.submitter, () => api('tunnel_start', args), 'Starting remote access. The first start downloads a small tool.');
  } },
  h('h2', {}, on ? 'Change how it is reached' : 'Put this PC online'),
  h('div', { class: 'stack' },
    option('quick', 'Temporary link', 'Instant, free, no account. New address on every restart. Not for AI connections.'),
    option('ngrok', 'Permanent link with ngrok', 'Free ngrok account. One address that never changes. Good for ChatGPT, Claude.ai and agents.'),
    option('cloudflare', 'Permanent link on your own domain', 'Cloudflare Tunnel. Best if you already have a domain on Cloudflare.')),
  fields,
  callout('info', 'Your PC must stay on and awake for AI apps to reach it. For always-on access, run Whatsgate on a VPS instead (see the README).'),
  h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'primary' }, icon('globe'), on ? 'Restart with these settings' : 'Turn on')));
  return h('div', {}, head('Remote access', 'Reach this PC\'s Whatsgate from your phone, a VPS or AI apps on other networks.'), h('div', { class: 'stack' }, statusCard, form));
}

// ---------- Blocklist ----------
function privacyView() {
  const d = state.data;
  const scopeOptions = { all: 'All accounts', ...Object.fromEntries(d.accounts.map((a) => [a.id, a.label])) };
  const form = h('form', { class: 'card stack', onsubmit: async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ok = await act(e.submitter, () => api('add_block', { target: f.get('target'), name: f.get('name'), scope: f.get('scope'), block: f.get('block') }), 'Added to the blocklist');
    if (ok) e.target.reset?.();
  } },
  h('h2', {}, 'Add a person or group'),
  h('div', { class: 'form two' },
    h('label', {}, 'Phone number or group ID', h('input', { name: 'target', required: true, placeholder: '+92 300 1234567 or 1203…@g.us' })),
    h('label', {}, 'Name (only you see it)', h('input', { name: 'name', maxlength: 80, placeholder: 'Mum' })),
    h('label', {}, 'On', select('scope', scopeOptions, 'all')),
    h('label', {}, 'What to block', select('block', d.options.block, 'all'))),
  h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'primary' }, icon('plus'), 'Add')));
  return h('div', {},
    head('Blocklist', 'People and groups no AI may read or message, whatever its access. AI never sees this list.'),
    h('div', { class: 'stack' }, form,
      h('div', { class: 'card' }, d.blocklist.length ? h('div', { class: 'list' }, d.blocklist.map((entry) => h('div', { class: 'item' },
        h('span', { class: 'avatar', style: `background:${colorFor(entry.target)};width:34px;height:34px;font-size:13px` }, initials(entry.name || '#')),
        h('div', { class: 'grow' }, h('div', {}, entry.name || entry.target), h('div', { class: 'small muted' }, `${entry.name ? entry.target + ' · ' : ''}${d.options.block[entry.block]} · ${scopeOptions[entry.scope] ?? entry.scope}`)),
        h('button', { class: 'ghost danger', onclick: (e) => act(e.currentTarget, () => api('remove_block', { id: entry.id }), 'Removed') }, icon('trash')))))
        : empty('shield', 'Nobody is blocked', 'Add family, sensitive clients or private groups here.'))));
}

// ---------- Settings ----------
function passwordCard(title, subtitle) {
  const d = state.data;
  return h('form', { class: 'card stack', onsubmit: async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get('password') !== f.get('again')) return toast('The two passwords differ.', true);
    const ok = await act(e.submitter, () => api('set_password', { current: f.get('current') || undefined, password: f.get('password') }), 'Password saved');
    if (ok) e.target.reset?.();
  } },
  h('div', {}, h('h2', {}, title), subtitle ? h('p', { class: 'muted small' }, subtitle) : null),
  h('div', { class: 'form two' },
    d.hasPassword ? h('label', { class: 'full' }, 'Current password', h('input', { name: 'current', type: 'password', autocomplete: 'current-password', required: true })) : null,
    h('label', {}, 'New password', h('input', { name: 'password', type: 'password', autocomplete: 'new-password', minlength: 10, required: true })),
    h('label', {}, 'Repeat it', h('input', { name: 'again', type: 'password', autocomplete: 'new-password', minlength: 10, required: true }))),
  h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'primary' }, icon('lock'), 'Save password')));
}
function settingsView() {
  const d = state.data;
  const profile = h('form', { class: 'card stack', onsubmit: (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    act(e.submitter, () => api('update_settings', { ownerName: f.get('ownerName'), instructions: f.get('instructions') }), 'Saved. AI apps get this in their next session.');
  } },
  h('h2', {}, 'You and your rules'),
  h('label', {}, 'Your name', h('input', { name: 'ownerName', value: d.settings.ownerName, maxlength: 80, placeholder: 'So AI knows who you are' })),
  h('label', {}, 'Rules for every AI', h('span', { class: 'hint' }, 'For example: "Never message clients after 9 pm." "Reply in the language they wrote in."'),
    h('textarea', { name: 'instructions', rows: 5, maxlength: 6000 }, d.settings.instructions)),
  h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'primary' }, 'Save')));
  const notificationsOn = ('Notification' in window && Notification.permission === 'granted') || Boolean(window.whatsgateDesktop);
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: async (e) => {
    const file = e.currentTarget.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      confirmThen('Import these settings?', 'Accounts, blocklist and your rules are replaced. AI connections stay. Each account needs a QR scan on this machine.', 'Import', () => act(null, () => api('import', { data }), 'Imported'));
    } catch { toast('That file is not a Whatsgate export.', true); }
    e.currentTarget.value = '';
  } });
  return h('div', {},
    head('Settings'),
    h('div', { class: 'stack' },
      h('div', { class: 'card mobile-only' }, h('div', { class: 'list' }, ['remote', 'activity', 'privacy'].map((name) => h('a', { href: `#/${name}`, class: 'item', style: 'text-decoration:none;color:inherit' },
        icon(routes[name].icon), h('span', { class: 'grow' }, routes[name].label), h('span', { class: 'faint' }, '›'))))),
      profile,
      h('div', { class: 'card stack' }, h('h2', {}, 'Notifications'),
        h('p', { class: 'muted small' }, 'Get notified when an AI asks for approval.'),
        notificationsOn ? callout('ok', desktop ? 'Whatsgate Desktop shows approvals as notifications with Approve and Reject buttons.' : 'Notifications are on for this device.') : h('div', {}, h('button', { onclick: enableNotifications }, icon('bell'), 'Turn on notifications')),
        desktop?.openSettings ? h('div', {}, h('button', { onclick: () => desktop.openSettings() }, icon('settings'), 'Desktop app settings')) : null),
      passwordCard(d.hasPassword ? 'Change password' : 'Set an owner password', d.mode === 'desktop' ? 'Needed for remote access and to open Whatsgate from other devices.' : 'Used to sign in to this Whatsgate.'),
      h('div', { class: 'card stack' }, h('h2', {}, 'Backup and move'),
        h('p', { class: 'muted small' }, 'Export accounts, permissions, notes, blocklist and rules. WhatsApp sessions and AI keys are not included.'),
        h('div', { class: 'row' },
          h('button', { onclick: (e) => act(e.currentTarget, async () => { download(`whatsgate-settings-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await api('export'), null, 2)); }) }, icon('download'), 'Export settings'),
          h('button', { onclick: () => fileInput.click() }, icon('upload'), 'Import settings'), fileInput)),
      h('div', { class: 'card stack' }, h('h2', {}, 'Sessions'),
        h('div', { class: 'row' },
          h('button', { onclick: signOut }, icon('out'), 'Sign out'),
          h('button', { onclick: (e) => confirmThen('Sign out everywhere?', 'Every browser and device must sign in again.', 'Sign out everywhere', () => act(e.currentTarget, () => api('sign_out_everywhere'), 'Signed out everywhere').then(() => location.reload())) }, 'Sign out everywhere'))),
      h('div', { class: 'card stack' }, h('h2', {}, 'About'),
        h('dl', { class: 'kv' }, h('dt', {}, 'Version'), h('dd', {}, d.version), h('dt', {}, 'Runs on'), h('dd', {}, d.mode === 'server' ? 'Server (Docker)' : 'This PC'),
          h('dt', {}, 'Address'), h('dd', {}, baseUrl())),
        h('p', { class: 'small muted' }, 'Whatsgate is open source (MIT). It uses an unofficial WhatsApp Web client; WhatsApp may restrict numbers that send bulk or unsolicited messages. ',
          h('a', { href: 'https://github.com/MusaBukhari237/whatsgate', target: '_blank', rel: 'noopener' }, 'GitHub')))));
}
async function signOut() {
  await post('/auth/logout', {}).catch(() => {});
  location.href = '/';
}

// ---------- Modal ----------
function openModal(builder, wide = true) { state.modal = { builder, wide }; renderModal(true); }
function closeModal() { state.modal = undefined; document.querySelector('.backdrop')?.remove(); render(); }
function renderModal(fresh = false) {
  if (!state.modal) return;
  const existing = document.querySelector('.backdrop');
  if (existing && !fresh) { document.body.append(existing); return; }
  existing?.remove();
  const modal = h('div', { class: `modal${state.modal.wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true' }, state.modal.builder(closeModal));
  const backdrop = h('div', { class: 'backdrop', onclick: (e) => { if (e.target === backdrop) closeModal(); } }, modal);
  document.body.append(backdrop);
  modal.querySelector('[autofocus]')?.focus();
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.modal) closeModal(); });
function confirmThen(title, textValue, label, work) {
  openModal((close) => h('div', { class: 'stack' }, h('h2', {}, title), h('p', { class: 'muted' }, textValue),
    h('div', { class: 'actions' }, h('button', { onclick: close }, 'Cancel'), h('button', { class: 'danger solid', onclick: () => { close(); work(); } }, label))), false);
}

// ---------- Sign-in screens ----------
function authScreen(...children) {
  return h('div', { class: 'center' }, h('div', { class: 'panel' }, h('img', { src: '/icon-192.png', alt: '', class: 'logo-big' }), children));
}
function loginView() {
  return authScreen(
    h('div', {}, h('h1', {}, isConsent ? 'Sign in to approve' : 'Sign in to Whatsgate'), h('p', { class: 'muted', style: 'margin-top:6px' }, isConsent ? 'An AI app wants to connect to your WhatsApp. Sign in first.' : 'Use your owner password.')),
    h('form', { class: 'card stack', onsubmit: async (e) => {
      e.preventDefault();
      const button = e.submitter;
      button.disabled = true;
      try { await post('/auth/login', { password: new FormData(e.currentTarget).get('password') }); await boot(); }
      catch (error) { toast(error.message, true); button.disabled = false; }
    } },
    h('label', {}, 'Password', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true, autofocus: true })),
    h('button', { type: 'submit', class: 'primary big' }, 'Sign in')),
    state.info?.mode === 'desktop' ? h('p', { class: 'small muted' }, 'On the PC that runs Whatsgate, open the Whatsgate app instead. It signs in by itself.') : null);
}
function setupView() {
  return authScreen(
    h('div', {}, h('h1', {}, 'Welcome to Whatsgate'), h('p', { class: 'muted', style: 'margin-top:6px' }, 'Create the owner password for this server. Only you should know it.')),
    h('form', { class: 'card stack', onsubmit: async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      if (f.get('password') !== f.get('again')) return toast('The two passwords differ.', true);
      const button = e.submitter;
      button.disabled = true;
      try { await post('/auth/setup', { code: f.get('code'), password: f.get('password') }); await boot(); }
      catch (error) { toast(error.message, true); button.disabled = false; }
    } },
    h('label', {}, 'Setup code', h('span', { class: 'hint' }, 'Printed in the server log when Whatsgate first starts (for Coolify: your app → Logs). It proves you own this server.'),
      h('input', { name: 'code', required: true, autocomplete: 'off', placeholder: 'ABCD1234EF56', autofocus: true, style: 'text-transform:uppercase;font-family:var(--mono)' })),
    h('label', {}, 'Owner password', h('span', { class: 'hint' }, 'At least 10 characters.'), h('input', { name: 'password', type: 'password', autocomplete: 'new-password', minlength: 10, required: true })),
    h('label', {}, 'Repeat it', h('input', { name: 'again', type: 'password', autocomplete: 'new-password', minlength: 10, required: true })),
    h('button', { type: 'submit', class: 'primary big' }, 'Create password and continue')));
}
function lockedView() {
  return authScreen(h('div', { class: 'stack' }, h('h1', {}, 'Open Whatsgate from its app'),
    h('p', { class: 'muted' }, 'On this PC, open Whatsgate from the Start menu or desktop. It signs in by itself.'),
    h('p', { class: 'muted' }, 'To open it from other devices, set an owner password in Settings first.')));
}

// ---------- OAuth consent ----------
function consentView() {
  const d = state.data;
  const query = Object.fromEntries(params);
  const box = h('div', { class: 'panel wide' }, h('img', { src: '/icon-192.png', alt: '', class: 'logo-big' }), h('p', { class: 'muted' }, 'Checking the request…'));
  api('oauth_request', { query }).then((request) => {
    const grants = request.existing?.grants ? { ...request.existing.grants } : Object.fromEntries(d.accounts.map((a) => [a.id, defaultGrant(a)]));
    let name = request.existing?.name ?? request.clientName;
    const decideConsent = async (button, approve) => {
      button.disabled = true;
      try {
        const { redirect } = await api('oauth_consent', { query, approve, grants, name, kind: request.kind });
        fill(box, h('img', { src: '/icon-192.png', alt: '', class: 'logo-big' }), h('h1', {}, approve ? 'Connected' : 'Request declined'), h('p', { class: 'muted' }, 'Returning you to the app…'));
        location.href = redirect;
      } catch (error) { toast(error.message, true); button.disabled = false; }
    };
    const table = h('div', {});
    const draw = () => fill(table, permissionTable(grants, (accountId, value) => { grants[accountId] = value; draw(); }));
    draw();
    fill(box, 
      h('div', { class: 'row' }, kindLogo(request.kind, 52), h('span', { class: 'muted', style: 'font-size:22px' }, '→'), h('img', { src: '/icon-192.png', alt: '', width: 52, height: 52, style: 'border-radius:16px' })),
      h('div', {}, h('h1', {}, `${request.clientName} wants to use your WhatsApp`), h('p', { class: 'muted', style: 'margin-top:6px' }, `Through Whatsgate. It will return to ${request.redirectHost}. Choose exactly what it may do. You can change or revoke this any time in AI connections.`)),
      request.existing ? callout('info', `This app is already connected as "${request.existing.name}". Allowing again keeps it and updates its access.`) : null,
      h('div', { class: 'card stack' },
        h('label', {}, 'Name in Whatsgate', h('input', { value: name, maxlength: 60, oninput: (e) => { name = e.currentTarget.value; } })),
        table,
        callout('info', '"Ask me" levels send each request to your Approvals page first.')),
      h('div', { class: 'actions' },
        h('button', { class: 'big', onclick: (e) => decideConsent(e.currentTarget, false) }, 'Deny'),
        h('button', { class: 'primary big', onclick: (e) => decideConsent(e.currentTarget, true) }, icon('check'), 'Allow')));
  }).catch((error) => {
    if (error instanceof AuthError) return;
    fill(box, h('img', { src: '/icon-192.png', alt: '', class: 'logo-big' }), h('h1', {}, 'This request cannot be completed'), callout('bad', error.message));
  });
  return h('div', { class: 'center' }, box);
}

// ---------- First-run onboarding ----------
function onboardingView() {
  const d = state.data;
  const step = state.onboarding.step;
  const total = 4;
  const go = (to) => { state.onboarding.step = Math.max(0, Math.min(total - 1, to)); render(true); window.scrollTo(0, 0); };
  const finish = async () => { await api('update_settings', { onboarded: true }).catch(() => {}); state.onboarding = undefined; await refresh(); location.hash = '#/home'; };
  const dots = h('ol', { class: 'dots float', 'aria-label': 'Setup steps' }, Array.from({ length: total }, (_, i) => h('li', {},
    h('button', { class: `dot${i === step ? ' now' : i < step ? ' done' : ''}`, 'aria-label': `Step ${i + 1} of ${total}`, 'aria-current': i === step ? 'step' : undefined, disabled: i > step, onclick: () => go(i) }))));
  const stageHead = (title, textValue) => h('div', { class: 'ob-head' }, h('h1', {}, title), h('p', {}, textValue));
  let stage;
  let next = h('button', { class: 'primary big', onclick: () => go(step + 1) }, 'Next', icon('arrow'));
  if (step === 0) {
    const form = h('form', { class: 'name-form float', onsubmit: async (e) => {
      e.preventDefault();
      const ownerName = new FormData(e.currentTarget).get('ownerName');
      if (ownerName) await api('update_settings', { ownerName }).catch(() => {});
      go(1);
    } },
    h('input', { name: 'ownerName', value: d.settings.ownerName, maxlength: 80, autofocus: true, placeholder: 'What should AI call you?', 'aria-label': 'Your name', autocomplete: 'given-name' }),
    h('button', { type: 'submit', class: 'primary big' }, 'Start'));
    const sample = (art, n, title, textValue) => pic(art, { cls: 'sample', heading: 'h3', title, text: textValue, style: `--n:${n}` });
    stage = h('div', { class: 'welcome' },
      h('div', { class: 'samples', 'aria-hidden': 'true' },
        sample('phone', 0, 'Your numbers', 'Personal, business, agent.'),
        sample('approve', 1, 'You approve', 'Nothing risky without you.'),
        sample('ai', 2, 'Any AI', 'Claude, ChatGPT, Codex, Hermes.'),
        sample('block', 3, 'Private stays private', 'Block anyone from every AI.')),
      h('div', { class: 'welcome-copy' },
        h('h1', {}, 'Your WhatsApp, safely in your AI\u2019s hands'),
        h('p', {}, 'Let Claude, ChatGPT, Codex and other AI apps read and send WhatsApp messages, only as far as you allow.'),
        form));
    next = null;
  } else if (step === 1) {
    const added = d.accounts[d.accounts.length - 1];
    stage = h('div', {},
      stageHead('Link a WhatsApp number', 'It links like WhatsApp Web: you scan a QR code with that phone. Add more numbers later.'),
      h('div', { class: 'ob-body stack' },
        added ? accountCard(added) : h('div', { class: 'card' }, addAccountModal(() => {}, true)),
        added ? h('div', { class: 'actions' }, h('button', { onclick: () => openModal(addAccountModal) }, icon('plus'), 'Add another number')) : null));
    next = h('button', { class: added?.ready ? 'primary big' : 'big float', onclick: () => go(2) }, added ? (added.ready ? 'Next' : 'Scan later') : 'Skip for now', icon('arrow'));
  } else if (step === 2) {
    stage = h('div', {},
      stageHead('Connect your first AI', 'Pick the app. Whatsgate shows exactly what to paste where, and you choose what it may do.'),
      h('div', { class: 'ob-body stack' },
        d.connections.length ? callout('ok', `${d.connections.map((c) => c.name).join(', ')} connected.`) : null,
        h('div', { class: 'card' }, kindTiles((kind) => openModal((close) => connectWizard(close, kind))))));
    if (!d.connections.length) next = h('button', { class: 'big float', onclick: () => go(3) }, 'Skip for now', icon('arrow'));
  } else {
    const notifying = ('Notification' in window && Notification.permission === 'granted') || Boolean(window.whatsgateDesktop);
    stage = h('div', {},
      stageHead('You stay in control', 'Set an AI to "Ask me" and each request waits for you. Approve or reject it here or from a notification.'),
      h('div', { class: 'ob-body ob-pair' },
        pic('bell', { cls: 'tall', heading: 'h3', title: notifying ? 'Notifications are on' : 'Get notified', text: notifying ? 'Approval requests pop up with Approve and Reject buttons.' : 'So you see approval requests the moment an AI asks.',
          actions: notifying ? null : h('button', { class: 'pic-btn solid', onclick: enableNotifications }, 'Turn on') }),
        pic('remote', { cls: 'tall', heading: 'h3', title: d.mode === 'server' ? 'Online already' : 'Reach it from anywhere', text: d.mode === 'server' ? 'This server is on the internet, so AI apps anywhere can connect.' : 'Optional: give AI apps on other networks a secure link to this PC, in Remote access.' })));
    next = h('button', { class: 'primary big', onclick: finish }, 'Open Whatsgate', icon('arrow'));
  }
  return h('div', { class: 'ob' },
    h('div', { class: 'ob-top' }, h('div', { class: 'brandpill float' }, h('img', { src: '/icon-192.png', alt: '' }), h('b', {}, 'Whatsgate')),
      h('button', { class: 'float', onclick: finish }, 'Skip setup')),
    h('div', { class: 'ob-stage' }, stage),
    h('div', { class: 'ob-foot' },
      h('div', {}, step > 0 ? h('button', { class: 'big float', onclick: () => go(step - 1) }, icon('back'), 'Back') : null),
      dots,
      h('div', {}, next)));
}

// ---------- Start ----------
async function boot() {
  // The desktop app opens with a one-time key in the address, which becomes a session cookie.
  const key = new URLSearchParams(location.hash.slice(1)).get('key');
  if (key) {
    history.replaceState(null, '', location.pathname + location.search + '#/home');
    await post('/auth/key', { key }).catch((error) => toast(error.message, true));
  }
  state.info = await (await fetch('/api/info', { credentials: 'same-origin' })).json();
  if (!state.info.authenticated) {
    state.data = undefined;
    desktop?.signedOut?.();
    root().replaceChildren(state.info.needsSetup ? setupView() : state.info.hasPassword ? loginView() : lockedView());
    root().querySelector('[autofocus]')?.focus();
    return;
  }
  state.data = await api('dashboard');
  if (!isConsent && !state.data.settings.onboarded && !state.data.accounts.length && !state.data.connections.length) state.onboarding = { step: 0 };
  render(true);
  tellDesktop();
  stream();
  setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 60_000);
}
boot().catch((error) => { root().replaceChildren(authScreen(h('h1', {}, 'Whatsgate is not responding'), callout('bad', error.message), h('button', { onclick: () => location.reload() }, 'Try again'))); });
