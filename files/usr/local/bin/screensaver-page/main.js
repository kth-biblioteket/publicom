'use strict';
// Skärmsläckare som webbsida (SCREENSAVER_PAGE): ett helskärmsfönster som visar en https-sida.
// Startas och stoppas av screensaver_page.sh (stoppas vid första inmatning). Sidan körs isolerad:
// bara https, ingen navigering, inga nya fönster, inga behörigheter, inga nedladdningar, ingen sparad session.
const { app, BrowserWindow, session, screen } = require('electron');

const url = process.argv.find((a) => /^https:\/\/[^\s]+$/.test(a));
if (!url) app.quit();
const RELOAD_MS = 10 * 60 * 1000;   // sidan laddas om så att klocka, öppettider och liknande hålls aktuella
const RETRY_MS = 60 * 1000;         // misslyckad laddning: svart skärm, nytt försök

app.whenReady().then(() => {
  const ses = session.fromPartition('screensaver-page');   // utan persist: allt ligger i minnet
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', (e) => e.preventDefault());
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(https:|data:|blob:|devtools:)/i.test(d.url) }));

  // Storleken sätts uttryckligen: utan fönsterhanterare (eller om den ignorerar fullskärm) blir ett fullscreen-fönster annars liten
  const { x, y, width, height } = screen.getPrimaryDisplay().bounds;
  const win = new BrowserWindow({
    x, y, width, height, fullscreen: true, frame: false, kiosk: true, alwaysOnTop: true, backgroundColor: '#000000',
    webPreferences: { partition: 'screensaver-page', sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setBounds({ x, y, width, height });
  win.once('ready-to-show', () => win.setBounds({ x, y, width, height }));
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e, to) => { if (to !== url) e.preventDefault(); });
  wc.on('dom-ready', () => { wc.insertCSS('*{cursor:none !important}').catch(() => {}); });
  wc.on('did-fail-load', (_e, code, _d, _u, isMain) => { if (isMain && code !== -3) setTimeout(() => win.loadURL(url).catch(() => {}), RETRY_MS); });
  win.loadURL(url).catch(() => {});
  setInterval(() => { if (!wc.isDestroyed()) wc.reloadIgnoringCache(); }, RELOAD_MS);
  win.on('closed', () => app.quit());
});
app.on('window-all-closed', () => app.quit());
