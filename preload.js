// preload.js — expose a minimal, safe API to the renderer
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('reader', {
  openFile: () => ipcRenderer.invoke('dialog:open'),
  openBook: (p) => ipcRenderer.invoke('book:open', p),
  selectDrop: (paths) => ipcRenderer.invoke('book:drop', paths),
  getChapter: (id, filepos) => ipcRenderer.invoke('book:chapter', id, filepos),
  resolveHref: (href) => ipcRenderer.invoke('book:href', href),
  closeBook: () => ipcRenderer.invoke('book:close'),
  onAutoOpen: (cb) => ipcRenderer.on('book:auto-open', (_e, data) => cb(data)),
  onAutoOpenError: (cb) => ipcRenderer.on('book:auto-open-error', (_e, data) => cb(data)),
  // library (shelf)
  getLibrary: () => ipcRenderer.invoke('library:get'),
  removeBook: (p) => ipcRenderer.invoke('library:remove', p),
  saveAs: (p) => ipcRenderer.invoke('library:save-as', p),
  revealInFolder: (p) => ipcRenderer.invoke('library:reveal', p),
  savePosition: (p, chapter, frac) => ipcRenderer.invoke('library:save', { path: p, chapter, frac }),
  flushPosition: (p, chapter, frac) => ipcRenderer.send('library:flush', { path: p, chapter, frac }),
  openDir: () => ipcRenderer.invoke('dialog:open-dir'),
  addBooksFromDir: (d) => ipcRenderer.invoke('library:add-dir', d),
  // PLAN TWO window frame. The window is a STATIC fullscreen transparent
  // canvas — it never moves or resizes, so there is no drag/resize IPC and NO
  // zen-toggle IPC (F11 is pure renderer CSS state). The only window-level
  // controls left are click-through: normal mode passes mouse events through the
  // transparent areas to the desktop; the renderer re-arms capture when the
  // cursor enters the device. forward:true (main) keeps mousemoves flowing so
  // this can be decided from inside the page. — and z-order: zen goes OS-level
  // immersive fullscreen so the window covers the Windows taskbar, with
  // always-on-top layered on as extra insurance (exit clears both).
  setIgnoreMouse: (ignore) => ipcRenderer.send('window:set-ignore-mouse', !!ignore),
  setAlwaysOnTop: (v) => ipcRenderer.send('window:set-always-on-top', !!v),
  setFullScreen: (v) => ipcRenderer.send('window:set-fullscreen', !!v),
  quit: () => ipcRenderer.send('window:quit'),
  minimizeToTray: () => ipcRenderer.send('window:minimize'),   // tasks_3#5: Esc → hide to tray (main owns the Tray)
  setLang: (lang) => ipcRenderer.send('ui:set-lang', lang),   // interface language sync (dialogs / tray labels in main)
  // e-ink flip: capture the current window frame as a dataURL (the renderer
  // crops it to the reader area and animates a per-pixel transition)
  captureScreen: () => ipcRenderer.invoke('ui:capture'),
});
