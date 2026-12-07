const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openDialog: (kind) => ipcRenderer.invoke('open-dialog', kind),
  openBook: (file) => ipcRenderer.invoke('book-open', file),
  closeBook: (id) => ipcRenderer.invoke('book-close', id),
  siblings: (file) => ipcRenderer.invoke('siblings', file),
  state: () => ipcRenderer.invoke('state'),
  updateBook: (file, patch) => ipcRenderer.invoke('book-update', file, patch),
  updateBookSync: (file, patch) => ipcRenderer.sendSync('book-update-sync', file, patch),
  removeBook: (file) => ipcRenderer.invoke('book-remove', file),
  saveSettings: (patch) => ipcRenderer.invoke('settings-save', patch),
  toggleFullscreen: (value) => ipcRenderer.invoke('fullscreen-toggle', value),
  setTitle: (t) => ipcRenderer.invoke('set-title', t),
  initialPath: () => ipcRenderer.invoke('initial-path'),
  exists: (p) => ipcRenderer.invoke('exists', p),
  pathForFile: (file) => webUtils.getPathForFile(file),
  onOpenPath: (cb) => ipcRenderer.on('open-path', (_e, p) => cb(p)),
  onFullscreen: (cb) => ipcRenderer.on('fullscreen', (_e, v) => cb(v)),
});
