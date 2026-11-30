const $ = (selector) => document.querySelector(selector);
const notice = $('#notice');
let data;
let shown = '';
let busy = false;
let filter = 'all';

// The desktop app opens this page with its key after the #, so no password is needed.
const fromHash = new URLSearchParams(location.hash.slice(1)).get('key');
if (fromHash) {
  try { sessionStorage.setItem('key', fromHash); } catch {}
  history.replaceState(null, '', '/');
}
let key = fromHash;
try { key ??= sessionStorage.getItem('key'); } catch {}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (value === undefined) continue;
    else if (name in node) node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.filter((child) => child !== undefined && child !== null));
  return node;
}

async function request(op, args = {}) {
  const response = await fetch('/owner', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Owner ${key}` },
    body: JSON.stringify({ op, args }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

async function act(action, success) {
  if (busy) return;
  busy = true;
  try {
    await action();
    if (success !== undefined) notice.textContent = success;
    await load(true);
  } catch (error) {
    notice.textContent = error.message;
  } finally {
    busy = false;
  }
}

const careHelp = {
  strict: 'AI confirms anything sensitive or anything it wrote before sending.',
  normal: 'AI does what you ask and confirms sensitive actions.',
  relaxed: 'AI acts on your requests and confirms only money, legal or private matters.',
};

const options = (kind, selected) => Object.entries(data.options[kind])
  .map(([value, label]) => el('option', { value, selected: value === selected, textContent: label }));

function statusPill(account) {
  const kind = account.ready ? 'ok' : /does not match/.test(account.status) ? 'bad' : '';
  return el('span', { className: `pill ${kind}`, textContent: account.ready ? 'Connected' : account.status.split(':')[0] });
}

function accountCard(account) {
  const save = (field) => (event) => {
    if (event.target.value === String(account[field])) return;
    act(() => request('update_account', { id: account.id, [field]: event.target.value }), 'Saved. The AI skills were updated.');
  };
  const card = el('article', { className: 'card' });
  card.append(
    el('div', { className: 'head' },
      el('input', { value: account.label, ariaLabel: 'Account name', onchange: save('label') }),
      statusPill(account)),
    el('label', {}, 'Number', el('input', { value: '+' + account.number, inputMode: 'tel', onchange: save('number') })),
    el('div', { className: 'two' },
      el('label', {}, 'AI access', el('select', { onchange: save('access') }, ...options('access', account.access))),
      el('label', {}, 'Care level', el('select', { onchange: save('caution') }, ...options('caution', account.caution)))),
    el('p', { className: 'muted', textContent: careHelp[account.caution] }),
    el('label', {}, 'Actions per 10 minutes', el('input', { type: 'number', min: 1, max: 500, value: account.limit ?? 30, onchange: save('limit') })),
    el('label', {}, 'Notes for the AI', el('textarea', { rows: 3, maxLength: 1000, value: account.notes, onchange: save('notes') })),
  );
  if (account.linked) {
    card.append(el('div', { className: 'callout' },
      `The phone linked here is +${account.linked}, not +${account.number}. If that phone is wrong, remove this linked device on it. ` +
      'If the number here is wrong, use the linked one.',
      el('div', { className: 'buttons' }, el('button', {
        textContent: `Use +${account.linked}`,
        onclick: () => act(() => request('use_linked_number', { id: account.id }), 'Number updated. Checking the account again.'),
      }))));
  }
  if (account.qr) {
    card.append(el('img', { className: 'qr', src: account.qr, alt: `QR code for ${account.label}`, width: 220, height: 220 }),
      el('p', { className: 'muted', textContent: `On +${account.number}: WhatsApp → Linked Devices → Link a Device, then scan.` }));
  } else if (!account.ready) {
    card.append(el('p', { className: 'muted', textContent: account.nextSteps ?? '' }));
  }
  card.append(el('div', { className: 'buttons' },
    el('button', { textContent: 'Reconnect', onclick: () => act(() => request('reconnect', { id: account.id }), `Reconnecting ${account.label}.`) }),
    el('button', {
      className: 'danger', textContent: 'Remove',
      onclick: () => {
        if (!confirm(`Remove ${account.label}? It is unlinked from this PC and its blocklist entries are deleted.`)) return;
        act(() => request('remove_account', { id: account.id }), `${account.label} removed.`);
      },
    })));
  return card;
}

const scopeName = (scope) => (scope === 'all' ? 'All accounts' : data.accounts.find((a) => a.id === scope)?.label ?? scope);
const who = (entry) => `${entry.name ? entry.name + ' · ' : ''}${entry.target.includes('@') ? entry.target : '+' + entry.target}`;

function renderBlocklist() {
  const scopes = [['all', 'All entries'], ...data.accounts.map((a) => [a.id, a.label])];
  if (!scopes.some(([id]) => id === filter)) filter = 'all';
  $('#block-filter').replaceChildren(...scopes.map(([id, label]) => el('button', {
    textContent: label, ariaPressed: String(id === filter),
    onclick: () => { filter = id; renderBlocklist(); },
  })));
  $('#block-scope').replaceChildren(el('option', { value: 'all', textContent: 'All accounts' }),
    ...data.accounts.map((a) => el('option', { value: a.id, textContent: a.label })));
  const rows = data.blocklist.filter((entry) => filter === 'all' || entry.scope === 'all' || entry.scope === filter);
  $('#blocklist tbody').replaceChildren(...rows.map((entry) => el('tr', {},
    el('td', { textContent: who(entry) }),
    el('td', { textContent: scopeName(entry.scope) }),
    el('td', { textContent: data.options.block[entry.block] }),
    el('td', {}, el('button', {
      className: 'quiet danger', textContent: 'Remove',
      onclick: () => act(() => request('remove_block', { id: entry.id }), 'Removed from the blocklist.'),
    })))));
  if (!rows.length) $('#blocklist tbody').append(el('tr', {}, el('td', { colSpan: 4, className: 'muted', textContent: 'Nobody is blocked here.' })));
}

const visible = (value) => value.replace(/[\u0000-\u0008\u000B-\u001F\u007F؜‎‏‪-‮⁦-⁩]/g,
  (character) => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));

const appNames = { claude: 'Claude Code', codex: 'Codex' };
const stateText = {
  connected: 'Connected', available: 'Not connected yet', other: 'Points to another copy',
  missing: 'Not installed on this PC',
};
async function renderConnect() {
  const info = await request('connections');
  $('#connect').replaceChildren(...Object.keys(appNames).map((app) => el('article', { className: 'card' },
    el('div', { className: 'head' }, el('h2', { textContent: appNames[app] }),
      el('span', { className: `pill ${info[app] === 'connected' ? 'ok' : ''}`, textContent: stateText[info[app]] })),
    el('p', { className: 'muted', textContent: app === 'claude'
      ? 'Adds the Whatsgate MCP server for all your projects and installs the whatsgate skill.'
      : 'Adds Whatsgate to ~/.codex/config.toml and installs the whatsgate skill.' }),
    el('pre', { textContent: app === 'claude' ? info.manual.claudeCommand : info.manual.codexToml }),
    el('div', { className: 'buttons' }, el('button', {
      className: 'primary', disabled: info[app] === 'missing',
      textContent: info[app] === 'connected' ? 'Connect again' : 'Connect',
      onclick: () => act(async () => { await request('connect', { app }); await renderConnect(); },
        `${appNames[app]} connected. Start a new session there to use WhatsApp.`),
    })))));
  $('#mcp-json').textContent = info.manual.json;
}

function renderSettings() {
  const form = $('#settings');
  if (form.contains(document.activeElement)) return;
  form.ownerName.value = data.settings.ownerName ?? '';
  form.instructions.value = data.settings.instructions ?? '';
}

function renderHistory() {
  const label = (id) => data.accounts.find((a) => a.id === id)?.label ?? id;
  $('#history').replaceChildren(...data.actions.map((entry) => el('div', { className: 'entry' },
    el('h3', { textContent: `${label(entry.account)} · ${entry.action.replaceAll('_', ' ')} · ${entry.status}` }),
    el('p', { className: 'muted', textContent: `${new Date(entry.created).toLocaleString()} · approved by ${entry.approvedBy.replace('_', ' ')}` }),
    el('pre', { textContent: visible(JSON.stringify({ to: entry.target, ...entry.details }, null, 2)) }),
    el('p', { className: 'muted', textContent: visible(`Approval: ${entry.approval}`) }))));
  if (!data.actions.length) $('#history').append(el('p', { className: 'muted', textContent: 'The AI has not sent or changed anything yet.' }));
}

async function load(force = false) {
  const result = await request('dashboard');
  const snapshot = JSON.stringify(result, (name, value) => (name === 'skillSync' ? undefined : value));
  data = result;
  const sync = result.skillSync;
  $('#sync-status').textContent = sync.error ? `AI update failed: ${sync.error}`
    : sync.at ? `AI skills updated ${new Date(sync.at).toLocaleTimeString()}` : '';
  if (!force && snapshot === shown) return;
  // Do not redraw under the owner's cursor while they are typing in an account.
  if (!force && document.activeElement?.closest('#accounts')) return;
  shown = snapshot;
  for (const select of document.querySelectorAll('[data-options]')) {
    if (!select.options.length) select.replaceChildren(...options(select.dataset.options, select.dataset.options === 'caution' ? 'strict' : undefined));
  }
  $('#accounts').replaceChildren(...result.accounts.map(accountCard));
  renderBlocklist();
  renderHistory();
  renderSettings();
}

const formData = (form) => Object.fromEntries(new FormData(form));
$('#add-account').addEventListener('submit', (event) => {
  event.preventDefault();
  act(async () => { await request('add_account', formData(event.target)); event.target.reset(); }, 'Account added. Its QR code appears in a few seconds.');
});
$('#add-block').addEventListener('submit', (event) => {
  event.preventDefault();
  act(async () => { await request('add_block', formData(event.target)); event.target.reset(); }, 'Added to the blocklist. The AI skills were updated.');
});
$('#settings').addEventListener('submit', (event) => {
  event.preventDefault();
  act(() => request('update_settings', formData(event.target)), 'Saved. The AI skills were updated.');
});
$('#export').addEventListener('click', () => act(async () => {
  const file = new Blob([JSON.stringify(await request('export'), null, 2)], { type: 'application/json' });
  const link = el('a', { href: URL.createObjectURL(file), download: `whatsgate-settings-${new Date().toISOString().slice(0, 10)}.json` });
  link.click();
  URL.revokeObjectURL(link.href);
}, 'Settings exported to your Downloads folder.'));
$('#import').addEventListener('change', (event) => {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file || !confirm('Replace all accounts, permissions, the blocklist and your rules with this file?')) return;
  act(async () => {
    const result = await request('import', { data: JSON.parse(await file.text()) });
    notice.textContent = `Imported ${result.accounts} accounts and ${result.blocklist} blocklist entries.`;
  });
});
$('#sync').addEventListener('click', () => act(() => request('sync_skills'), 'AI skills updated.'));
for (const tab of document.querySelectorAll('.tab')) {
  tab.addEventListener('click', () => {
    for (const other of document.querySelectorAll('.tab')) {
      other.toggleAttribute('aria-current', other === tab);
      if (other === tab) other.setAttribute('aria-current', 'page');
      $(`#tab-${other.dataset.tab}`).hidden = other !== tab;
    }
    if (tab.dataset.tab === 'connect') renderConnect().catch((error) => { notice.textContent = error.message; });
  });
}

if (!key) {
  notice.textContent = 'Open this from the Whatsgate app in the Start menu.';
} else {
  load(true).catch((error) => { notice.textContent = error.message; });
  setInterval(() => { if (!document.hidden && !busy) load().catch((error) => { notice.textContent = error.message; }); }, 4000);
}
