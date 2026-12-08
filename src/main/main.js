const { app, BrowserWindow, ipcMain, dialog, protocol, net, nativeImage } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { BookManager, getSiblings, cleanupTemp, MIME } = require('./archive');
const { Store } = require('./store');

const ROOT = path.join(__dirname, '..', '..');
const RENDERER = path.join(ROOT, 'src', 'renderer');
const NM = path.join(ROOT, 'node_modules');

// app:// = 화면 코드, book:// = 책 내용(이미지·원본 파일·썸네일)
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: 'book', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml',
  '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf',
};

// /lib/... 경로는 node_modules 의 필요한 라이브러리만 노출
const LIB_MAP = {
  '/lib/pdfjs/': path.join(NM, 'pdfjs-dist'),
  '/lib/epubjs/': path.join(NM, 'epubjs', 'dist'),
  '/lib/jszip/': path.join(NM, 'jszip', 'dist'),
};

const books = new BookManager();
let store;
let win;
let pendingOpen = null;
const thumbCache = new Map();

const cors = { 'access-control-allow-origin': '*' };

function pathFromArgs(argv) {
  const args = argv.slice(process.defaultApp ? 2 : 1).filter((a) => !a.startsWith('--'));
  const found = args.find((a) => a !== '.' && fs.existsSync(a));
  return found ? path.resolve(found) : null;
}

async function handleApp(request) {
  const url = new URL(request.url);
  let pathname = decodeURIComponent(url.pathname);
  let base = RENDERER;
  for (const [prefix, dir] of Object.entries(LIB_MAP)) {
    if (pathname.startsWith(prefix)) { base = dir; pathname = pathname.slice(prefix.length - 1); break; }
  }
  if (pathname === '/') pathname = '/index.html';
  const file = path.normalize(path.join(base, pathname));
  if (!file.startsWith(base)) return new Response('forbidden', { status: 403 });
  try {
    const data = await fs.promises.readFile(file);
    return new Response(data, { headers: { 'content-type': STATIC_MIME[path.extname(file)] || 'application/octet-stream', ...cors } });
  } catch {
    return new Response('not found', { status: 404 });
  }
}

async function makeThumb(file) {
  if (thumbCache.has(file)) return thumbCache.get(file);
  const buf = await books.firstImage(file).catch(() => null);
  let out = null;
  if (buf) {
    let img = nativeImage.createFromBuffer(buf);
    if (!img.isEmpty()) {
      const { width, height } = img.getSize();
      // 세로로 긴 웹툰 컷은 윗부분만 잘라 3:4 비율로
      if (height > width * 1.5) img = img.crop({ x: 0, y: 0, width, height: Math.round(width * 4 / 3) });
      out = { data: img.resize({ width: 240, quality: 'good' }).toJPEG(82), mime: 'image/jpeg' };
    } else {
      out = { data: buf, mime: 'application/octet-stream' };
    }
  }
  thumbCache.set(file, out);
  return out;
}

async function handleBook(request) {
  const url = new URL(request.url);
  const parts = url.pathname.split('/').filter(Boolean);
  try {
    if (url.host === 'img') {
      const { data, mime } = await books.readImage(parts[0], Number(parts[1]));
      return new Response(data, { headers: { 'content-type': mime, ...cors } });
    }
    if (url.host === 'raw') {
      const b = books.get(parts[0]);
      if (!b) return new Response('not found', { status: 404 });
      const name = b.name || b.file || b.path;
      const headers = { 'content-type': MIME[path.extname(name).toLowerCase()] || 'application/octet-stream', ...cors };
      // 압축 안에서 꺼낸 문서는 메모리에 있음
      if (b.buffer) return new Response(b.buffer, { headers });
      const res = await net.fetch(pathToFileURL(b.file || b.path).toString());
      return new Response(res.body, { headers });
    }
    if (url.host === 'thumb') {
      const t = await makeThumb(url.searchParams.get('p'));
      if (!t) return new Response('none', { status: 404 });
      return new Response(t.data, { headers: { 'content-type': t.mime, ...cors } });
    }
  } catch (e) {
    return new Response(String(e.message || e), { status: 500 });
  }
  return new Response('bad request', { status: 400 });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 640,
    minHeight: 480,
    backgroundColor: '#15161a',
    autoHideMenuBar: true,
    title: 'Webtoon Viewer',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadURL('app://local/index.html');
  win.on('enter-full-screen', () => win.webContents.send('fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('fullscreen', false));
  if (process.argv.includes('--dev')) win.webContents.openDevTools({ mode: 'detach' });
  setupDebugShot();
}

// 개발용: WV_SHOT=저장경로 로 실행하면 화면을 캡처하고 종료
function setupDebugShot() {
  const shot = process.env.WV_SHOT;
  if (!shot) return;
  win.webContents.once('did-finish-load', async () => {
    const delay = Number(process.env.WV_SHOT_DELAY || 2500);
    await new Promise((r) => setTimeout(r, delay));
    if (process.env.WV_EVAL) {
      const r = await win.webContents.executeJavaScript(process.env.WV_EVAL).catch((e) => String(e));
      console.log('[eval]', JSON.stringify(r));
      await new Promise((r) => setTimeout(r, Number(process.env.WV_EVAL_DELAY || 1500)));
    }
    const img = await win.webContents.capturePage();
    fs.writeFileSync(shot, img.toPNG());
    app.quit();
  });
  win.webContents.on('console-message', (e) => {
    const { level, message } = e;
    if (level === 'error' || level === 'warning') console.log('[renderer]', level, message);
  });
}

function registerIpc() {
  ipcMain.handle('open-dialog', async (_e, kind) => {
    const r = await dialog.showOpenDialog(win, kind === 'folder'
      ? { properties: ['openDirectory'] }
      : {
        properties: ['openFile'],
        filters: [
          { name: '지원 파일', extensions: ['zip', 'cbz', 'pdf', 'epub', 'txt'] },
          { name: '모든 파일', extensions: ['*'] },
        ],
      });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('book-open', (_e, file) => books.open(file));
  ipcMain.handle('book-close', (_e, id) => books.close(id));
  ipcMain.handle('siblings', (_e, file) => getSiblings(file));
  ipcMain.handle('state', () => store.snapshot());
  ipcMain.handle('book-update', (_e, file, patch) => store.updateBook(file, patch));
  ipcMain.handle('book-remove', (_e, file) => store.removeBook(file));
  ipcMain.handle('settings-save', (_e, patch) => store.saveSettings(patch));
  ipcMain.on('book-update-sync', (e, file, patch) => { store.updateBook(file, patch); store.flush(); e.returnValue = true; });
  ipcMain.handle('fullscreen-toggle', (_e, value) => {
    win.setFullScreen(typeof value === 'boolean' ? value : !win.isFullScreen());
    return win.isFullScreen();
  });
  ipcMain.handle('set-title', (_e, t) => win.setTitle(t ? `${t} - Webtoon Viewer` : 'Webtoon Viewer'));
  ipcMain.handle('initial-path', () => { const p = pendingOpen; pendingOpen = null; return p; });
  ipcMain.handle('exists', (_e, p) => fs.existsSync(p));
}

// 테스트 캡처 모드는 사용자의 실행 중인 창·기록과 섞이지 않게 별도 프로필로 실행
if (process.env.WV_SHOT) app.setPath('userData', path.join(os.tmpdir(), 'webtoon-viewer-test'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  pendingOpen = pathFromArgs(process.argv);
  app.on('second-instance', (_e, argv) => {
    const p = pathFromArgs(argv);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      if (p) win.webContents.send('open-path', p);
    }
  });

  app.whenReady().then(() => {
    cleanupTemp(true);
    store = new Store(app.getPath('userData'));
    protocol.handle('app', handleApp);
    protocol.handle('book', handleBook);
    registerIpc();
    createWindow();
  });

  app.on('before-quit', () => { try { store && store.flush(); } catch { /* ignore */ } });
  // 열린 압축파일을 닫은 뒤(파일 잠금 해제) 임시 폴더 삭제
  let cleaned = false;
  app.on('will-quit', (e) => {
    if (cleaned) return;
    e.preventDefault();
    books.closeAll();
    setTimeout(() => { cleanupTemp(); cleaned = true; app.quit(); }, 150);
  });
  app.on('window-all-closed', () => app.quit());
}
