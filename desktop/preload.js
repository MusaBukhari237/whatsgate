// Two small bridges. The app's own panel pages (file:) get the panel API; the Whatsgate web app
// loaded from a server gets only what it needs to report state and receive the owner's answers.
// The main process also checks which page is calling before it acts.
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('whatsgatePanel', {
    state: () => ipcRenderer.invoke('panel:state'),
    call: (name, ...args) => ipcRenderer.invoke('panel:call', name, ...args),
    onState: (callback) => { ipcRenderer.on('panel:state', (_event, value) => callback(value)); },
    onProgress: (callback) => { ipcRenderer.on('panel:progress', (_event, line) => callback(line)); },
  });
} else {
  contextBridge.exposeInMainWorld('whatsgateDesktop', {
    update: (value) => ipcRenderer.send('app:update', value),
    notify: (request) => ipcRenderer.send('app:notify', request),
    signedOut: () => ipcRenderer.send('app:signed-out'),
    openSettings: () => ipcRenderer.send('app:open-settings'),
    onCommand: (handler) => {
      ipcRenderer.on('app:command', async (_event, nonce, command) => {
        let result;
        try { result = await handler(command); } catch (error) { result = { error: error?.message || 'Failed' }; }
        ipcRenderer.send('app:command-result', nonce, result);
      });
    },
  });
}
