// Whatsgate Desktop: the Whatsgate app in its own window, with a tray icon, a taskbar badge, quick
// approvals, and Windows notifications whose Approve and Reject buttons work without opening the app.
// It can run the Whatsgate service on this PC or connect to a Whatsgate server.
const {
  app, BrowserWindow, Tray, Menu, Notification, ipcMain, shell, globalShortcut, screen, session, net, dialog,
} = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const service = require('./service');
const { countBadge, trayIcon } = require('./badge');

const APP_ID = 'com.musabukhari.whatsgate';
const REPO = 'MusaBukhari237/whatsgate';
const ICON = path.join(__dirname, 'build', 'icon.png');
const PANEL = path.join(__dirname, 'panel', 'panel.html');
const PANEL_PREFIX = pathToFileURL(path.join(__dirname, 'panel')).href;
const PRELOAD = path.join(__dirname, 'preload.js');

// A separate profile folder, for trying the app without touching the real one.
if (process.env.WHATSGATE_DESKTOP_DATA) app.setPath('userData', process.env.WHATSGATE_DESKTOP_DATA);
app.setAppUserModelId(APP_ID);
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function start() {
  // ---------- Settings ----------
  const settingsPath = path.join(app.getPath('userData'), 'settings.json');
  const defaults = {
    profiles: [], current: null,
    launchAtLogin: true, closeToTray: true, quickShortcut: 'CommandOrControl+Alt+W',
    notifyApprovals: true, showPreview: true, sound: true, notifyAccounts: true, notifyLinks: true,
    checkUpdates: true, snoozeUntil: 0, bounds: null, trayHintShown: false, notifiedUpdate: '',
  };
  let settings = { ...defaults };
  try { settings = { ...defaults, ...JSON.parse(fs.readFileSync(settingsPath, 'utf8')) }; } catch {}
  let saveTimer;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
    }, 200);
  };
  const profile = () => settings.profiles.find((p) => p.id === settings.current);
  const originOf = (url) => { try { return new URL(url).origin; } catch { return ''; } };

  // ---------- State ----------
  let mainWin; let quickWin; let settingsWin; let tray;
  let quitting = false;
  let panelView = '';
  let offline = { reason: '' };
  let live = emptyLive();
  let rendererReady = false;
  let readyWaiters = [];
  let updateInfo;
  const notified = new Map();
  const keep = new Set();
  const hidden = process.argv.includes('--hidden');
  function emptyLive() { return { signedIn: false, pending: [], accounts: [], connections: [], publicUrl: '', tunnel: undefined, mode: '', version: '' }; }

  // ---------- Protocol: whatsgate:// links from notifications and the taskbar ----------
  if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient('whatsgate', process.execPath, [path.resolve(process.argv[1])]);
  else app.setAsDefaultProtocolClient('whatsgate');
  const linkIn = (argv) => argv.find((arg) => arg.startsWith('whatsgate://'));

  app.on('second-instance', (_event, argv) => {
    const link = linkIn(argv);
    if (link) handleLink(link);
    else showMain();
  });
  app.on('open-url', (event, link) => { event.preventDefault(); handleLink(link); });

  async function handleLink(link) {
    let url;
    try { url = new URL(link); } catch { return; }
    const parts = [url.hostname, ...url.pathname.split('/').filter(Boolean)].map(decodeURIComponent);
    const target = url.searchParams.get('p');
    if (parts[0] === 'decide' && parts[1]) {
      if (target && target !== settings.current) return showMain('#/approvals');
      const verb = parts[2];
      const approve = verb === 'approve' || verb === 'allow30';
      const request = live.pending.find((r) => r.id === parts[1]);
      const result = await command({ type: 'decide', id: parts[1], approve, minutes: verb === 'allow30' ? 30 : undefined });
      if (result?.error) simpleNote('Could not answer the request', result.error, '#/approvals');
      else simpleNote(approve ? 'Approved' : 'Rejected', request ? `${request.connectionName}: ${request.summary?.title ?? request.tool}` : '', '#/approvals', true);
      return;
    }
    if (parts[0] === 'quick') return toggleQuick(true);
    const routes = { approvals: '#/approvals', accounts: '#/accounts', ai: '#/ai', activity: '#/activity', remote: '#/remote', settings: '#/settings' };
    if (parts[0] === 'open') return showMain(routes[parts[1]] ?? '#/home');
    if (routes[parts[0]]) return showMain(routes[parts[0]]);
    showMain();
  }

  // ---------- Talking to the Whatsgate page ----------
  // The page in the main window is the only client of the server; answers go through it.
  const waiting = new Map();
  function whenRendererReady(timeout = 30_000) {
    if (rendererReady) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { readyWaiters = readyWaiters.filter((w) => w !== done); resolve(false); }, timeout);
      const done = () => { clearTimeout(timer); resolve(true); };
      readyWaiters.push(done);
    });
  }
  async function command(cmd) {
    if (!(await whenRendererReady())) return { error: 'Whatsgate is not open or not signed in.' };
    return new Promise((resolve) => {
      const nonce = crypto.randomUUID();
      waiting.set(nonce, resolve);
      mainWin.webContents.send('app:command', nonce, cmd);
      setTimeout(() => { if (waiting.delete(nonce)) resolve({ error: 'Whatsgate did not answer in time.' }); }, 25_000);
    });
  }
  const fromApp = (event) => {
    const current = profile();
    return Boolean(mainWin && current && event.sender === mainWin.webContents && event.senderFrame === mainWin.webContents.mainFrame
      && originOf(event.senderFrame.url) === originOf(current.url));
  };
  const fromPanel = (event) => String(event.senderFrame?.url ?? '').startsWith(PANEL_PREFIX);

  ipcMain.on('app:command-result', (event, nonce, result) => {
    if (!fromApp(event)) return;
    const resolve = waiting.get(nonce);
    if (resolve) { waiting.delete(nonce); resolve(result); }
  });
  ipcMain.on('app:update', (event, value) => {
    if (!fromApp(event) || !value || typeof value !== 'object') return;
    const previous = live;
    live = {
      signedIn: true,
      pending: Array.isArray(value.pending) ? value.pending.slice(0, 200) : [],
      accounts: Array.isArray(value.accounts) ? value.accounts.slice(0, 100) : [],
      connections: Array.isArray(value.connections) ? value.connections.slice(0, 200) : [],
      publicUrl: String(value.publicUrl ?? ''), tunnel: value.tunnel, mode: String(value.mode ?? ''), version: String(value.version ?? ''),
    };
    if (!rendererReady) { rendererReady = true; readyWaiters.splice(0).forEach((done) => done()); }
    else watchChanges(previous, live);
    closeAnswered();
    refreshChrome();
  });
  ipcMain.on('app:notify', (event, request) => { if (fromApp(event) && request?.id) approvalNote(request); });
  ipcMain.on('app:signed-out', (event) => { if (fromApp(event)) { live = emptyLive(); rendererReady = false; refreshChrome(); } });
  ipcMain.on('app:open-settings', (event) => { if (fromApp(event)) openSettings(); });

  // ---------- Notifications ----------
  const esc = (value) => String(value ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
  const snoozed = () => Date.now() < settings.snoozeUntil;
  const clip = (value, n) => { const s = String(value ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const hold = (note) => { keep.add(note); note.on('close', () => keep.delete(note)); setTimeout(() => keep.delete(note), 15 * 60_000); };

  function approvalNote(request) {
    if (notified.has(request.id) || !settings.notifyApprovals || snoozed()) return;
    if (mainWin?.isFocused() && mainWin.isVisible()) return; // The page shows its own message.
    const title = `${clip(request.connectionName, 60)} needs your approval`;
    const target = request.summary?.targetName ?? request.summary?.target;
    const line = clip([request.summary?.title ?? request.tool, target].filter(Boolean).join(': '), 120);
    const detail = settings.showPreview ? clip(request.summary?.detail, 180) : '';
    const where = clip(request.accountName, 60);
    let note;
    if (process.platform === 'win32') {
      const p = encodeURIComponent(settings.current ?? '');
      const id = encodeURIComponent(request.id);
      const action = (label, verb) => `<action content="${esc(label)}" arguments="${esc(`whatsgate://decide/${id}/${verb}?p=${p}`)}" activationType="protocol"/>`;
      const xml = `<toast launch="${esc(`whatsgate://open/approvals?p=${p}`)}" activationType="protocol" scenario="reminder">`
        + `<visual><binding template="ToastGeneric"><text>${esc(title)}</text><text>${esc(line)}</text>${detail ? `<text>${esc(detail)}</text>` : ''}`
        + `<text placement="attribution">${esc(where ? `WhatsApp: ${where}` : 'Whatsgate')}</text></binding></visual>`
        + `<actions>${action(request.kind === 'send' ? 'Approve and send' : 'Approve', 'approve')}${request.kind === 'read' ? action('Allow 30 min', 'allow30') : ''}${action('Reject', 'reject')}</actions>`
        + `<audio ${settings.sound ? 'src="ms-winsoundevent:Notification.Reminder"' : 'silent="true"'}/></toast>`;
      note = new Notification({ toastXml: xml });
    } else {
      note = new Notification({
        title, body: [line, detail].filter(Boolean).join('\n'), silent: !settings.sound, icon: ICON,
        actions: [{ type: 'button', text: 'Approve' }, { type: 'button', text: 'Reject' }],
      });
      note.on('action', (_e, index) => handleLink(`whatsgate://decide/${encodeURIComponent(request.id)}/${index === 0 ? 'approve' : 'reject'}`));
      note.on('click', () => showMain('#/approvals'));
    }
    notified.set(request.id, note);
    hold(note);
    note.show();
    if (mainWin && !mainWin.isFocused()) mainWin.flashFrame(true);
  }

  function simpleNote(title, body, hash, quiet = false) {
    const note = new Notification({ title, body: body || '', icon: ICON, silent: quiet || !settings.sound });
    note.on('click', () => showMain(hash));
    hold(note);
    note.show();
  }

  // Takes away notifications for requests already answered or expired.
  function closeAnswered() {
    const open = new Set(live.pending.map((r) => r.id));
    for (const [id, note] of notified) {
      if (!open.has(id)) { try { note.close(); } catch {} notified.delete(id); }
    }
  }

  function watchChanges(before, after) {
    if (settings.notifyAccounts && !snoozed()) {
      for (const account of after.accounts) {
        const old = before.accounts.find((a) => a.id === account.id);
        if (!old || old.phase === account.phase) continue;
        if (account.phase === 'qr') simpleNote(`${account.name} needs a QR scan`, 'Open Whatsgate and scan the code with that phone.', '#/accounts');
        else if (account.phase === 'wrong_number') simpleNote(`${account.name}: a different phone was linked`, 'Open Whatsgate to fix it.', '#/accounts');
        else if (account.ready && !old.ready && ['qr', 'authenticating', 'verifying'].includes(old.phase)) simpleNote(`${account.name} is connected`, 'AI connections can use it now, within the access you set.', '#/accounts', true);
      }
    }
    if (settings.notifyLinks && before.publicUrl && after.publicUrl && before.publicUrl !== after.publicUrl && after.tunnel?.provider === 'quick') {
      simpleNote('Your temporary link changed', 'AI apps that use the old link stop working. Set up a permanent link for AI connections.', '#/remote');
    }
  }

  // ---------- Tray, badge, menus ----------
  const statusDot = (a) => (a.ready ? '🟢' : a.phase === 'qr' || a.phase === 'wrong_number' ? '🟠' : '⚪');
  const phaseText = (a) => (a.ready ? 'Connected' : { qr: 'Scan QR code', wrong_number: 'Wrong phone linked', recovering: 'Reconnecting' }[a.phase] ?? 'Connecting');

  function refreshChrome() {
    const count = live.pending.length;
    if (mainWin && !mainWin.isDestroyed()) {
      if (process.platform === 'win32') mainWin.setOverlayIcon(count ? countBadge(count) : null, count ? `${count} waiting for approval` : '');
      mainWin.setTitle(count ? `(${count}) Whatsgate` : `Whatsgate${profile() ? ` · ${profile().name}` : ''}`);
    }
    if (process.platform === 'darwin') app.setBadgeCount(count);
    if (tray) {
      tray.setImage(trayIcon(ICON, count > 0));
      const down = live.accounts.filter((a) => !a.ready).length;
      tray.setToolTip([`Whatsgate${profile() ? ` · ${profile().name}` : ''}`, count ? `${count} waiting for approval` : 'Nothing waiting',
        live.accounts.length ? `${live.accounts.length - down} of ${live.accounts.length} WhatsApp accounts connected` : ''].filter(Boolean).join('\n'));
      tray.setContextMenu(trayMenu());
    }
    pushPanelState();
  }

  function trayMenu() {
    const current = profile();
    const items = [{ label: current ? `Whatsgate · ${current.name}` : 'Whatsgate', enabled: false }];
    if (live.pending.length) {
      items.push({ type: 'separator' }, { label: `${live.pending.length} waiting for approval`, enabled: false });
      for (const r of live.pending.slice(0, 6)) {
        items.push({
          label: clip(`${r.connectionName}: ${r.summary?.title ?? r.tool}${r.summary?.targetName || r.summary?.target ? ` → ${r.summary.targetName ?? r.summary.target}` : ''}`, 70),
          submenu: [
            { label: r.kind === 'send' ? 'Approve and send' : 'Approve', click: () => handleLink(`whatsgate://decide/${r.id}/approve`) },
            ...(r.kind === 'read' ? [{ label: 'Allow reads for 30 min', click: () => handleLink(`whatsgate://decide/${r.id}/allow30`) }] : []),
            { label: 'Reject', click: () => handleLink(`whatsgate://decide/${r.id}/reject`) },
            { type: 'separator' },
            { label: 'Show details', click: () => showMain('#/approvals') },
          ],
        });
      }
      if (live.pending.length > 6) items.push({ label: `See all ${live.pending.length}…`, click: () => showMain('#/approvals') });
    }
    if (live.accounts.length) {
      items.push({ type: 'separator' }, {
        label: 'WhatsApp accounts',
        submenu: live.accounts.map((a) => ({ label: `${statusDot(a)}  ${a.name} — ${phaseText(a)}`, click: () => showMain('#/accounts') })),
      });
    }
    items.push(
      { type: 'separator' },
      { label: 'Open Whatsgate', click: () => showMain() },
      { label: 'Quick approvals', accelerator: settings.quickShortcut || undefined, click: () => toggleQuick(true) },
      { label: 'Connect an AI', click: () => showMain('#/ai') },
      {
        label: snoozed() ? `Notifications paused until ${new Date(settings.snoozeUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Pause notifications',
        submenu: [
          { label: 'For 30 minutes', click: () => snooze(30) },
          { label: 'For 1 hour', click: () => snooze(60) },
          { label: 'For 4 hours', click: () => snooze(240) },
          { label: 'Until tomorrow morning', click: () => snooze('morning') },
          { type: 'separator' },
          { label: 'Turn notifications back on', enabled: snoozed(), click: () => snooze(0) },
        ],
      },
      {
        label: 'Switch server',
        submenu: [
          ...settings.profiles.map((p) => ({ label: p.name, type: 'radio', checked: p.id === settings.current, click: () => switchProfile(p.id) })),
          { type: 'separator' },
          { label: 'Add or connect a server…', click: () => { showMain(); loadPanel('welcome'); } },
        ],
      },
    );
    if (current?.local && service.supported) {
      items.push({
        label: 'Service on this PC',
        submenu: [
          { label: 'Restart service', click: () => serviceAction('restart') },
          { label: 'Open service log', click: () => serviceAction('log') },
          { label: 'Open data folder', click: () => serviceAction('folder') },
        ],
      });
    }
    items.push(
      { label: 'Desktop settings…', click: openSettings },
      ...(updateInfo ? [{ label: `Download Whatsgate ${updateInfo.version}`, click: () => shell.openExternal(updateInfo.url) }] : []),
      { type: 'separator' },
      { label: 'Quit Whatsgate', click: () => { quitting = true; app.quit(); } },
    );
    return Menu.buildFromTemplate(items);
  }

  function snooze(minutes) {
    if (minutes === 'morning') {
      const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(8, 0, 0, 0);
      settings.snoozeUntil = t.getTime();
    } else settings.snoozeUntil = minutes ? Date.now() + minutes * 60_000 : 0;
    save();
    refreshChrome();
  }

  function appMenu() {
    return Menu.buildFromTemplate([
      {
        label: 'Whatsgate',
        submenu: [
          { label: 'Quick approvals', accelerator: settings.quickShortcut || undefined, click: () => toggleQuick(true) },
          { label: 'Desktop settings…', accelerator: 'CommandOrControl+,', click: openSettings },
          { label: 'Switch or add a server…', click: () => loadPanel('welcome') },
          { type: 'separator' },
          { label: 'Close window', accelerator: 'CommandOrControl+W', click: () => BrowserWindow.getFocusedWindow()?.close() },
          { label: 'Quit', accelerator: 'CommandOrControl+Q', click: () => { quitting = true; app.quit(); } },
        ],
      },
      { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
      {
        label: 'Go',
        submenu: [
          ['Home', '#/home', '1'], ['Approvals', '#/approvals', '2'], ['WhatsApp accounts', '#/accounts', '3'], ['AI connections', '#/ai', '4'],
          ['Activity', '#/activity', '5'], ['Remote access', '#/remote', '6'], ['Blocklist', '#/privacy', '7'], ['Settings', '#/settings', '8'],
        ].map(([label, hash, key]) => ({ label, accelerator: `CommandOrControl+${key}`, click: () => showMain(hash) })),
      },
      {
        label: 'View',
        submenu: [{ role: 'reload' }, { role: 'forceReload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }],
      },
      {
        label: 'Help',
        submenu: [
          { label: 'Whatsgate on GitHub', click: () => shell.openExternal(`https://github.com/${REPO}`) },
          { label: 'Report a problem', click: () => shell.openExternal(`https://github.com/${REPO}/issues`) },
          { label: 'Check for updates', click: () => checkUpdates(true) },
          { type: 'separator' },
          { label: `Version ${app.getVersion()}`, enabled: false },
        ],
      },
    ]);
  }

  // ---------- Windows ----------
  function harden(contents, allowedOrigin) {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (url.startsWith(PANEL_PREFIX)) return;
      const origin = allowedOrigin();
      if (origin && originOf(url) === origin) return;
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    });
    contents.on('context-menu', (_event, params) => {
      const items = [];
      if (params.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { type: 'separator' }, { role: 'selectAll' });
      else if (params.selectionText) items.push({ role: 'copy' });
      if (params.linkURL && /^https?:/i.test(params.linkURL)) items.push({ label: 'Copy link', click: () => require('electron').clipboard.writeText(params.linkURL) });
      if (items.length) Menu.buildFromTemplate(items).popup();
    });
  }

  function prepareSession(partition) {
    const ses = session.fromPartition(partition);
    if (!ses.__whatsgate) {
      ses.__whatsgate = true;
      const allowed = new Set(['clipboard-sanitized-write', 'clipboard-read', 'fullscreen']);
      ses.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
      ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
    }
    return ses;
  }

  function createMain() {
    const current = profile();
    const partition = current ? `persist:wg-${current.id}` : 'persist:wg-panel';
    prepareSession(partition);
    const bounds = settings.bounds ?? { width: 1240, height: 860 };
    const win = new BrowserWindow({
      ...bounds, minWidth: 420, minHeight: 560, show: false, icon: ICON, title: 'Whatsgate', autoHideMenuBar: true,
      backgroundColor: '#f6f8f7',
      webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: true, partition },
    });
    if (settings.maximized) win.maximize();
    harden(win.webContents, () => originOf(profile()?.url ?? ''));
    const remember = () => {
      if (win.isDestroyed() || win.isMinimized()) return;
      settings.maximized = win.isMaximized();
      if (!settings.maximized) settings.bounds = win.getBounds();
      save();
    };
    win.on('resize', remember);
    win.on('move', remember);
    win.on('focus', () => win.flashFrame(false));
    win.on('close', (event) => {
      if (quitting || !settings.closeToTray) return;
      event.preventDefault();
      win.hide();
      if (!settings.trayHintShown) {
        settings.trayHintShown = true; save();
        simpleNote('Whatsgate is still running', 'It keeps watching for approvals in the tray. Right-click the tray icon to quit.', undefined, true);
      }
    });
    win.on('closed', () => { if (mainWin === win) mainWin = undefined; });
    win.webContents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) { rendererReady = false; live = emptyLive(); }
    });
    win.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === -3 || url.startsWith('file:')) return;
      offline = { reason: description || 'No answer' };
      loadPanel('offline');
      scheduleRetry();
    });
    win.webContents.on('render-process-gone', () => setTimeout(() => loadTarget(), 1500));
    win.once('ready-to-show', () => { if (!hidden) win.show(); });
    return win;
  }

  function loadPanel(view) {
    panelView = view;
    rendererReady = false;
    mainWin?.loadFile(PANEL, { hash: view });
  }

  let retryTimer;
  function scheduleRetry() {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(async () => {
      if (panelView !== 'offline' || !profile()) return;
      const current = profile();
      if (await service.health(current.local ? service.localUrl : current.url)) loadTarget();
      else scheduleRetry();
    }, 10_000);
  }

  // Opens the current server's app, starting or updating the local service first when needed.
  async function loadTarget() {
    clearTimeout(retryTimer);
    const current = profile();
    if (!current) return loadPanel('welcome');
    if (current.local) {
      if (!service.installed()) { offline = { reason: 'The Whatsgate service is not installed on this PC.' }; return loadPanel('offline'); }
      const bundled = service.bundledVersion();
      if (bundled && newer(bundled, service.installedVersion())) {
        loadPanel('installing');
        try { await service.install((line) => progress(line)); }
        catch (error) { offline = { reason: error.message }; return loadPanel('offline'); }
      }
      if (!(await service.health())) {
        loadPanel('starting');
        if (!(await service.start())) { offline = { reason: 'The Whatsgate service did not start. Open the service log for details.' }; loadPanel('offline'); return scheduleRetry(); }
      }
      const key = service.ownerKey();
      panelView = '';
      return mainWin.loadURL(`${service.localUrl}/${key ? `#key=${encodeURIComponent(key)}` : ''}`);
    }
    if (!(await service.health(current.url, 6000))) {
      offline = { reason: 'The server did not answer.' };
      loadPanel('offline');
      return scheduleRetry();
    }
    panelView = '';
    return mainWin.loadURL(current.url + '/');
  }

  function progress(line) {
    for (const win of [mainWin, settingsWin]) if (win && !win.isDestroyed()) win.webContents.send('panel:progress', line);
  }

  function showMain(hash) {
    if (!mainWin) { mainWin = createMain(); loadTarget(); }
    if (mainWin.isMinimized()) mainWin.restore();
    mainWin.show();
    mainWin.focus();
    if (hash && !panelView) {
      if (rendererReady) command({ type: 'go', hash });
      else whenRendererReady(20_000).then((ok) => ok && command({ type: 'go', hash }));
    }
  }

  function switchProfile(id) {
    if (!settings.profiles.some((p) => p.id === id)) return;
    settings.current = id;
    save();
    for (const note of notified.values()) { try { note.close(); } catch {} }
    notified.clear();
    live = emptyLive();
    rendererReady = false;
    // Each server has its own cookies, so the window is rebuilt with that server's session.
    const old = mainWin;
    const wasVisible = old?.isVisible();
    mainWin = createMain();
    if (old) { old.removeAllListeners('close'); old.destroy(); }
    loadTarget();
    if (wasVisible !== false) mainWin.once('ready-to-show', () => mainWin?.show());
    refreshChrome();
  }

  function addProfile(input) {
    const existing = settings.profiles.find((p) => (input.local ? p.local : p.url === input.url));
    if (existing) return existing;
    const created = { id: crypto.randomUUID().slice(0, 8), ...input };
    settings.profiles.push(created);
    save();
    return created;
  }

  // ---------- Quick approvals and settings windows ----------
  function panelWindow(options, hash) {
    prepareSession('persist:wg-panel');
    const win = new BrowserWindow({
      icon: ICON, show: false, autoHideMenuBar: true, backgroundColor: '#f6f8f7', ...options,
      webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false, partition: 'persist:wg-panel' },
    });
    harden(win.webContents, () => '');
    win.loadFile(PANEL, { hash });
    return win;
  }

  function toggleQuick(forceShow) {
    if (!quickWin || quickWin.isDestroyed()) {
      quickWin = panelWindow({ width: 400, height: 560, frame: false, resizable: false, skipTaskbar: true, alwaysOnTop: true, fullscreenable: false, minimizable: false, maximizable: false }, 'quick');
      quickWin.on('blur', () => { if (!quickWin.webContents.isDevToolsOpened()) quickWin.hide(); });
      quickWin.once('ready-to-show', () => placeQuick(true));
      return;
    }
    if (quickWin.isVisible() && !forceShow) return quickWin.hide();
    placeQuick(true);
  }

  function placeQuick(show) {
    const [w, h] = quickWin.getSize();
    const b = tray?.getBounds();
    const point = b && b.width ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint(point).workArea;
    const x = Math.round(Math.min(Math.max(point.x - w / 2, area.x + 8), area.x + area.width - w - 8));
    const y = Math.round(point.y > area.y + area.height / 2 ? area.y + area.height - h - 8 : area.y + 8);
    quickWin.setPosition(x, y);
    if (show) { quickWin.show(); quickWin.focus(); pushPanelState(); }
  }

  function openSettings() {
    if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
    settingsWin = panelWindow({ width: 760, height: 820, minWidth: 480, minHeight: 500, title: 'Whatsgate settings' }, 'settings');
    settingsWin.once('ready-to-show', () => settingsWin.show());
    settingsWin.on('closed', () => { settingsWin = undefined; });
  }

  // ---------- Panel pages ----------
  async function panelState() {
    const current = profile();
    return {
      view: panelView, offline, settings: { ...settings, bounds: undefined }, profiles: settings.profiles, current: current ?? null,
      live, snoozed: snoozed(),
      app: { version: app.getVersion(), platform: process.platform, packaged: app.isPackaged },
      service: { supported: service.supported, installed: service.installed(), installedVersion: service.installedVersion(), bundledVersion: service.bundledVersion(), dataDir: service.dataDir },
      update: updateInfo ?? null,
    };
  }
  async function pushPanelState() {
    const value = await panelState();
    for (const win of [mainWin, quickWin, settingsWin]) {
      if (win && !win.isDestroyed() && win.webContents.getURL().startsWith(PANEL_PREFIX)) win.webContents.send('panel:state', value);
    }
  }

  function normalizeUrl(raw) {
    let text = String(raw ?? '').trim();
    if (!text) throw new Error('Enter the address of your Whatsgate server.');
    if (!/^https?:\/\//i.test(text)) text = (/^(localhost|127\.|\[::1\])/i.test(text) ? 'http://' : 'https://') + text;
    const url = new URL(text);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Use an http or https address.');
    return url.origin;
  }

  const panelCalls = {
    async addServer(rawUrl, rawName) {
      const url = normalizeUrl(rawUrl);
      let info;
      try {
        const response = await net.fetch(`${url}/api/info`, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
        info = await response.json();
      } catch { throw new Error(`No Whatsgate answered at ${url}. Check the address and that the server is running.`); }
      if (info?.app !== 'whatsgate') throw new Error(`${url} is not a Whatsgate server.`);
      const name = String(rawName ?? '').trim().slice(0, 40) || new URL(url).hostname;
      const created = addProfile({ name, url, local: false });
      switchProfile(created.id);
      return { ok: true, needsSetup: Boolean(info.needsSetup) };
    },
    async installLocal() {
      if (!service.supported) throw new Error('Running Whatsgate on this computer is available on Windows. Use a server instead.');
      panelView = 'installing';
      await service.install((line) => progress(line));
      const created = addProfile({ name: 'This PC', url: service.localUrl, local: true });
      switchProfile(created.id);
      return { ok: true };
    },
    async useLocal() {
      if (!service.installed()) return panelCalls.installLocal();
      const created = addProfile({ name: 'This PC', url: service.localUrl, local: true });
      switchProfile(created.id);
      return { ok: true };
    },
    switchProfile(id) { switchProfile(String(id)); showMain(); return { ok: true }; },
    renameProfile(id, name) {
      const p = settings.profiles.find((x) => x.id === id);
      const clean = String(name ?? '').trim().slice(0, 40);
      if (p && clean) { p.name = clean; save(); refreshChrome(); }
      return { ok: true };
    },
    async removeProfile(id) {
      const p = settings.profiles.find((x) => x.id === id);
      if (!p) return { ok: true };
      settings.profiles = settings.profiles.filter((x) => x.id !== id);
      await session.fromPartition(`persist:wg-${id}`).clearStorageData().catch(() => {});
      if (settings.current === id) {
        settings.current = settings.profiles[0]?.id ?? null;
        save();
        if (settings.current) switchProfile(settings.current); else { live = emptyLive(); loadPanel('welcome'); }
      } else save();
      refreshChrome();
      return { ok: true };
    },
    setSetting(key, value) {
      const booleans = ['launchAtLogin', 'closeToTray', 'notifyApprovals', 'showPreview', 'sound', 'notifyAccounts', 'notifyLinks', 'checkUpdates'];
      if (booleans.includes(key)) settings[key] = Boolean(value);
      else if (key === 'quickShortcut') {
        const next = String(value ?? '').trim();
        globalShortcut.unregisterAll();
        if (next && !globalShortcut.register(next, () => toggleQuick())) { registerShortcut(); throw new Error('That shortcut is taken or not valid.'); }
        settings.quickShortcut = next;
      } else throw new Error('Unknown setting.');
      save();
      if (key === 'launchAtLogin') syncLoginItem();
      if (key === 'checkUpdates' && value) checkUpdates(false);
      refreshChrome();
      Menu.setApplicationMenu(appMenu());
      return { ok: true };
    },
    snooze(minutes) { snooze(minutes); return { ok: true }; },
    async service(action, keepData) { return serviceAction(action, keepData); },
    async decide(id, approve, minutes) {
      const result = await command({ type: 'decide', id: String(id), approve: Boolean(approve), minutes: minutes ? Number(minutes) : undefined });
      if (result?.error) throw new Error(result.error);
      return result;
    },
    open(hash) { if (quickWin?.isVisible()) quickWin.hide(); showMain(typeof hash === 'string' ? hash : undefined); return { ok: true }; },
    welcome() { showMain(); loadPanel('welcome'); return { ok: true }; },
    back() { loadTarget(); return { ok: true }; },
    retry() { loadTarget(); return { ok: true }; },
    settings() { openSettings(); return { ok: true }; },
    async checkUpdates() { return checkUpdates(true); },
    testNotification() {
      approvalNote({ id: `test-${Date.now()}`, connectionName: 'Test notification', kind: 'send', tool: 'send_message', accountName: 'Example', summary: { title: 'Send a message', target: '+1 555 0100', detail: 'This is how approval requests look. The buttons do nothing for this test.' } });
      return { ok: true };
    },
    openExternal(url) { if (/^https:\/\//.test(String(url))) shell.openExternal(String(url)); return { ok: true }; },
    closeWindow(which) { if (which === 'quick') quickWin?.hide(); else BrowserWindow.getFocusedWindow()?.close(); return { ok: true }; },
    quit() { quitting = true; app.quit(); return { ok: true }; },
  };

  ipcMain.handle('panel:state', (event) => (fromPanel(event) ? panelState() : undefined));
  ipcMain.handle('panel:call', async (event, name, ...args) => {
    if (!fromPanel(event) || !Object.hasOwn(panelCalls, name)) return { error: 'Not allowed.' };
    try { return (await panelCalls[name](...args)) ?? { ok: true }; }
    catch (error) { return { error: error?.message ?? 'Failed.' }; }
  });

  async function serviceAction(action, keepData) {
    if (!service.supported) throw new Error('Not available on this computer.');
    switch (action) {
      case 'start': { const ok = await service.start(); if (ok && profile()?.local) loadTarget(); return { ok, error: ok ? undefined : 'The service did not start. Open the log for details.' }; }
      case 'stop': await service.stop(); if (profile()?.local) { offline = { reason: 'You stopped the Whatsgate service.' }; loadPanel('offline'); } return { ok: true };
      case 'restart': { const ok = await service.restart(); if (profile()?.local) loadTarget(); return { ok }; }
      case 'update': await service.install((line) => progress(line)); if (profile()?.local) loadTarget(); return { ok: true };
      case 'log': shell.openPath(service.logFile()); return { ok: true };
      case 'folder': shell.openPath(service.dataDir); return { ok: true };
      case 'uninstall': {
        const { response } = await dialog.showMessageBox(settingsWin ?? mainWin, {
          type: 'warning', buttons: ['Cancel', 'Remove'], defaultId: 0, cancelId: 0, title: 'Remove the Whatsgate service',
          message: keepData ? 'Remove the service from this PC and keep your accounts and settings?' : 'Remove the service and all its data from this PC?',
          detail: keepData ? 'You can install it again later and your linked WhatsApp sessions come back.' : 'Linked WhatsApp sessions, AI connections and settings on this PC are deleted. Export your settings first if you want them.',
        });
        if (response !== 1) return { ok: false, cancelled: true };
        const result = await service.uninstall(Boolean(keepData));
        const local = settings.profiles.find((p) => p.local);
        if (local) await panelCalls.removeProfile(local.id);
        return { ok: result.code === 0 };
      }
      default: throw new Error('Unknown action.');
    }
  }

  // ---------- Updates ----------
  function newer(a, b) {
    if (!b) return true;
    const pa = String(a).replace(/^v/, '').split('.').map(Number);
    const pb = String(b).replace(/^v/, '').split('.').map(Number);
    for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
    return false;
  }
  async function checkUpdates(manual) {
    try {
      const response = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Whatsgate-Desktop' }, signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
      const release = await response.json();
      const version = String(release.tag_name ?? '').replace(/^v/, '');
      if (version && newer(version, app.getVersion())) {
        updateInfo = { version, url: release.html_url };
        if (manual || settings.notifiedUpdate !== version) {
          settings.notifiedUpdate = version; save();
          const note = new Notification({ title: `Whatsgate ${version} is available`, body: 'Click to download it. Your accounts and settings stay.', icon: ICON });
          note.on('click', () => shell.openExternal(release.html_url));
          hold(note); note.show();
        }
      } else {
        updateInfo = undefined;
        if (manual) simpleNote('Whatsgate is up to date', `Version ${app.getVersion()}`, undefined, true);
      }
      refreshChrome();
      return { ok: true, latest: version, update: updateInfo ?? null };
    } catch (error) {
      if (manual) simpleNote('Could not check for updates', error.message, undefined, true);
      return { error: error.message };
    }
  }

  // ---------- Start-up ----------
  function registerShortcut() {
    globalShortcut.unregisterAll();
    if (settings.quickShortcut) { try { globalShortcut.register(settings.quickShortcut, () => toggleQuick()); } catch {} }
  }
  function syncLoginItem() {
    if (!app.isPackaged) return;
    app.setLoginItemSettings({ openAtLogin: settings.launchAtLogin, args: ['--hidden'] });
  }

  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => {}); // The tray keeps running.
  app.on('activate', () => showMain());

  app.whenReady().then(() => {
    Menu.setApplicationMenu(appMenu());
    tray = new Tray(trayIcon(ICON, false));
    tray.on('click', () => toggleQuick());
    tray.on('double-click', () => showMain());
    mainWin = createMain();
    loadTarget();
    registerShortcut();
    syncLoginItem();
    if (process.platform === 'win32' && app.isPackaged) {
      app.setUserTasks([
        ['Quick approvals', 'quick', 'Approve or reject requests from a small popup'],
        ['Approvals', 'approvals', 'Requests waiting for your answer'],
        ['WhatsApp accounts', 'accounts', 'Link and manage accounts'],
        ['Connect an AI', 'ai', 'Add Claude, ChatGPT, Codex and others'],
      ].map(([title, route, description]) => ({ program: process.execPath, arguments: route === 'quick' ? 'whatsgate://quick' : `whatsgate://open/${route}`, iconPath: process.execPath, iconIndex: 0, title, description })));
    }
    refreshChrome();
    if (settings.checkUpdates) { setTimeout(() => checkUpdates(false), 15_000); setInterval(() => { if (settings.checkUpdates) checkUpdates(false); }, 6 * 3600_000); }
    // Refresh the tray every minute so a pause that ends shows up.
    setInterval(() => { if (settings.snoozeUntil && !snoozed()) { settings.snoozeUntil = 0; save(); } refreshChrome(); }, 60_000);
    const link = linkIn(process.argv);
    if (link) handleLink(link);
  });
}
