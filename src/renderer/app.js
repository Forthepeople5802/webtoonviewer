import { ImageSource, PdfSource, detectMode } from './sources.js';
import { ComicViewer } from './viewers/comic.js';
import { WebtoonViewer } from './viewers/webtoon.js';
import { TxtViewer } from './viewers/txt.js';
import { EpubViewer } from './viewers/epub.js';

const api = window.api;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

let state = await api.state();
const settings = state.settings;
let cur = null;      // 현재 열린 책
let filter = 'all';
let opening = false;

const baseName = (p) => (p ? p.split(/[\\/]/).pop().replace(/\.(zip|cbz|pdf|epub|txt)$/i, '') : '');
const KIND_LABEL = { images: '이미지', pdf: 'PDF', epub: 'EPUB', txt: 'TXT' };

// ───────── 공통 UI ─────────
let toastTimer;
function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function setLoading(on, text = '불러오는 중…') {
  $('#loading').hidden = !on;
  $('#loadingText').textContent = text;
}

// ───────── 홈(최근 목록) ─────────
function statusOf(rec) {
  if (rec.status === 'done') return 'done';
  if (rec.status === 'reading' && (rec.progress || 0) > 0) return 'reading';
  return 'unread';
}
const STATUS_LABEL = { done: '완독', reading: '읽는 중', unread: '안 읽음' };

function renderHome() {
  const q = $('#search').value.trim().toLowerCase();
  // 같은 압축 묶음 안의 회차들은 카드 하나로 (가장 최근 회차 표시)
  const groups = new Map();
  for (const [path, rec] of Object.entries(state.books)) {
    const root = path.split('|')[0];
    const key = path.includes('|') ? `group:${root}` : path;
    const g = groups.get(key);
    const item = { path, ...rec, group: [path] };
    if (!g) groups.set(key, item);
    else {
      const merged = (rec.lastOpened || 0) > (g.lastOpened || 0) ? item : g;
      merged.group = [...g.group, path].filter((v, i, a) => a.indexOf(v) === i);
      groups.set(key, merged);
    }
  }
  const list = [...groups.values()]
    .filter((r) => filter === 'all' || statusOf(r) === filter)
    .filter((r) => !q || (r.title || r.path).toLowerCase().includes(q))
    .sort((a, b) => (b.lastOpened || 0) - (a.lastOpened || 0));

  const grid = $('#recent');
  grid.replaceChildren(...list.map(cardFor));
  $('#empty').hidden = Object.keys(state.books).length > 0;
}

function cardFor(rec) {
  const st = statusOf(rec);
  const card = document.createElement('div');
  card.className = `card st-${st}`;
  card.title = rec.path;

  const cover = document.createElement('div');
  cover.className = 'cover';
  const badge = document.createElement('div');
  badge.className = 'cover-badge';
  badge.textContent = KIND_LABEL[rec.kind] || '';
  if (rec.kind === 'images' || rec.path.includes('|')) {
    const img = new Image();
    img.loading = 'lazy';
    img.src = `book://thumb/?p=${encodeURIComponent(rec.path)}`;
    img.onerror = () => { img.remove(); cover.appendChild(badge); };
    cover.appendChild(img);
  } else {
    cover.appendChild(badge);
  }
  const chip = document.createElement('span');
  chip.className = `chip st-${st}`;
  chip.textContent = STATUS_LABEL[st];
  cover.appendChild(chip);
  if (rec.group.length > 1) {
    const cnt = document.createElement('span');
    cnt.className = 'card-count';
    cnt.textContent = `${rec.group.length}화 기록`;
    cover.appendChild(cnt);
  }

  const info = document.createElement('div');
  info.className = 'card-info';
  const title = document.createElement('div');
  title.className = 'card-title';
  title.textContent = rec.title || baseName(rec.path);
  const bar = document.createElement('div');
  bar.className = 'card-bar';
  bar.innerHTML = `<div style="width:${Math.round((rec.progress || 0) * 100)}%"></div>`;
  const meta = document.createElement('div');
  meta.className = 'card-meta';
  meta.textContent = `${Math.round((rec.progress || 0) * 100)}% · ${rec.lastOpened ? new Date(rec.lastOpened).toLocaleDateString('ko-KR') : ''}`;
  info.append(title, bar, meta);

  const actions = document.createElement('div');
  actions.className = 'card-actions';
  const toggle = document.createElement('button');
  toggle.textContent = st === 'done' ? '안 읽음으로' : '완독 표시';
  toggle.onclick = async (e) => {
    e.stopPropagation();
    const patch = st === 'done' ? { status: 'unread', progress: 0, position: null } : { status: 'done', progress: 1 };
    state.books[rec.path] = await api.updateBook(rec.path, patch);
    renderHome();
  };
  const del = document.createElement('button');
  del.textContent = '기록 삭제';
  del.title = '목록과 읽은 위치만 지웁니다 (파일은 그대로)';
  del.onclick = async (e) => {
    e.stopPropagation();
    for (const p of rec.group) {
      await api.removeBook(p);
      delete state.books[p];
    }
    renderHome();
  };
  actions.append(toggle, del);

  card.append(cover, info, actions);
  card.onclick = () => openPath(rec.path);
  return card;
}

$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  filter = b.dataset.filter;
  $$('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
  renderHome();
});
$('#search').addEventListener('input', renderHome);
$('#openFile').onclick = async () => { const p = await api.openDialog('file'); if (p) openPath(p); };
$('#openFolder').onclick = async () => { const p = await api.openDialog('folder'); if (p) openPath(p); };

// ───────── 책 열기 / 닫기 ─────────
async function openPath(path, opts = {}) {
  if (opening) return;
  opening = true;
  setLoading(true);
  try {
    if (cur) await closeCurrent(false);
    let info = await api.openBook(path);
    // 이중 압축 묶음: 마지막으로 읽던 안쪽 파일(없으면 첫 번째)을 연다
    for (let depth = 0; info.kind === 'container' && depth < 4; depth++) {
      if (!info.items.length) throw new Error('압축파일 안에 볼 수 있는 파일이 없습니다.');
      path = pickInner(info) || info.items[0].path;
      setLoading(true, `${info.title} › ${baseName(path)} 여는 중…`);
      info = await api.openBook(path);
    }
    const rec = state.books[path] || {};
    let source = null;
    let detected = { mode: 'comic', ratio: 1.4 };
    if (info.kind === 'images') source = new ImageSource(info);
    if (info.kind === 'pdf') { setLoading(true, 'PDF 여는 중…'); source = await PdfSource.load(info); }
    if (source) detected = await detectMode(source);

    const siblings = info.siblings || await api.siblings(path);
    cur = {
      path, info, source, siblings, rec,
      mode: rec.mode || (info.kind === 'pdf' ? 'comic' : detected.mode),
      ratio: detected.ratio,
      last: null,
    };
    state.books[path] = await api.updateBook(path, {
      title: info.title,
      kind: info.kind,
      lastOpened: Date.now(),
      status: rec.status || 'reading',
    });

    showViewer();
    const pos = opts.fromStart ? null : rec.position;
    await createViewer(pos);
    fillChapters();
    fillEpisodes();
    api.setTitle(info.title);
  } catch (e) {
    console.error(e);
    toast(`열 수 없습니다: ${e.message || e}`, 4000);
    if (!cur || !cur.viewer) { cur = null; showHome(); }
  } finally {
    opening = false;
    setLoading(false);
  }
}

// 묶음 안에서 가장 최근에 읽은 안쪽 파일 (다 읽었으면 그다음 화)
function pickInner(container) {
  const items = container.items.map((it) => it.path);
  let best = null;
  for (const p of items) {
    const rec = state.books[p];
    if (rec?.lastOpened && (!best || rec.lastOpened > state.books[best].lastOpened)) best = p;
  }
  if (!best) return null;
  const i = items.indexOf(best);
  return state.books[best].status === 'done' && i < items.length - 1 ? items[i + 1] : best;
}

// 이중 압축 묶음 안의 회차 목록
function fillEpisodes() {
  const sel = $('#episodes');
  const eps = cur.info.episodes || [];
  sel.hidden = eps.length < 2;
  sel.replaceChildren(...eps.map((e) => {
    const o = document.createElement('option');
    o.value = e.path;
    const st = statusOf(state.books[e.path] || {});
    o.textContent = `${st === 'done' ? '✓ ' : st === 'reading' ? '· ' : '   '}${e.title}`;
    return o;
  }));
  sel.value = cur.path;
}
$('#episodes').addEventListener('change', (e) => {
  e.target.blur();
  if (cur && e.target.value !== cur.path) openPath(e.target.value);
});

async function createViewer(pos) {
  const { info, source } = cur;
  const stage = $('#stage');
  const ctx = {
    info, source, settings,
    ratio: cur.ratio,
    nextTitle: cur.siblings.next ? baseName(cur.siblings.next) : null,
    onState,
    onEdge,
    toggleUI,
    forwardKey: (e) => onKey(e),
    onToc: (toc) => fillChapters(toc),
    onAuto: (on) => { $('#autoBtn').textContent = on ? '❚❚ 정지' : '▶ 자동'; $('#autoBtn').classList.toggle('on', on); },
  };
  let V;
  if (info.kind === 'txt') V = TxtViewer;
  else if (info.kind === 'epub') V = EpubViewer;
  else V = cur.mode === 'webtoon' ? WebtoonViewer : ComicViewer;
  cur.viewer = new V(stage, ctx);
  updateBars();
  await cur.viewer.init(pos);
  showUI();
}

async function closeCurrent(goHome = true) {
  if (!cur) return;
  const c = cur;
  cur = null;
  saveNow(c, true);
  c.viewer?.destroy();
  c.source?.destroy();
  await api.closeBook(c.info.id);
  api.setTitle('');
  if (goHome) showHome();
}

function showViewer() {
  $('#home').hidden = true;
  $('#viewer').hidden = false;
}

function showHome() {
  $('#viewer').hidden = true;
  $('#home').hidden = false;
  api.toggleFullscreen(false);
  renderHome();
}

// ───────── 진행 상태 저장 ─────────
let saveTimer;
function onState(st) {
  if (!cur) return;
  cur.last = st;
  $('#pageLabel').textContent = st.label;
  if (!sliderDragging) $('#slider').value = Math.round(st.progress * 1000);
  $('#progressLine > div').style.width = `${st.progress * 100}%`;
  if (st.page !== undefined && cur.info.chapters?.length) {
    const ch = cur.info.chapters;
    let k = 0;
    for (let i = 0; i < ch.length; i++) if (ch[i].page <= st.page) k = i;
    $('#chapters').value = String(k);
  }
  if (st.atEnd && state.books[cur.path]?.status !== 'done') {
    state.books[cur.path].status = 'done';
    toast('완독으로 표시했습니다');
  }
  updateStatusChip();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveNow(cur), 700);
}

function saveNow(c, sync = false) {
  if (!c || !c.viewer || !c.last) return;
  clearTimeout(saveTimer);
  const rec = state.books[c.path] || {};
  const patch = {
    position: c.viewer.getPosition(),
    progress: c.last.progress,
    total: c.source?.count || 0,
    status: c.last.atEnd || rec.status === 'done' ? 'done' : 'reading',
    mode: c.info.kind === 'images' || c.info.kind === 'pdf' ? c.mode : undefined,
  };
  state.books[c.path] = { ...rec, ...patch };
  if (sync) api.updateBookSync(c.path, patch); else api.updateBook(c.path, patch);
}

function updateStatusChip() {
  const st = statusOf(state.books[cur.path] || {});
  const chip = $('#statusChip');
  chip.textContent = STATUS_LABEL[st];
  chip.className = `chip st-${st}`;
}

window.addEventListener('beforeunload', () => saveNow(cur, true));

// ───────── 이전/다음 화 ─────────
let edgeArm = null;
let keyRepeating = false; // 키를 꾹 누르고 있는 중이면 '한 번 더 누르기'로 치지 않음
function onEdge(dir, immediate = false) {
  if (!cur) return;
  const target = cur.siblings[dir];
  if (!target) { if (!keyRepeating) toast(dir === 'next' ? '마지막 쪽입니다 (다음 화 없음)' : '첫 쪽입니다'); return; }
  const now = Date.now();
  if (!immediate && keyRepeating) { if (edgeArm?.dir === dir) return; }
  if (immediate || (edgeArm && edgeArm.dir === dir && now - edgeArm.at < 2500)) {
    edgeArm = null;
    openPath(target, { fromStart: dir === 'next' && statusOf(state.books[target] || {}) === 'done' });
    return;
  }
  edgeArm = { dir, at: now };
  toast(`${dir === 'next' ? '다음' : '이전'} 화: ${baseName(target)} — 한 번 더 누르면 이동`, 2500);
}

$('#prevEp').onclick = () => onEdge('prev', true);
$('#nextEp').onclick = () => onEdge('next', true);

// ───────── 상단/하단 바 ─────────
function getSetting(key) {
  if (key === 'mode') return cur?.mode;
  const [g, k] = key.split('.');
  return settings[g][k];
}

async function setSetting(key, value) {
  if (!cur) return;
  if (key === 'mode') {
    if (cur.mode === value) return;
    const pos = cur.viewer.getPosition();
    cur.viewer.destroy();
    cur.mode = value;
    await createViewer(pos);
    saveNow(cur);
    toast(value === 'webtoon' ? '웹툰 보기 (세로 스크롤)' : '만화 보기 (페이지 넘김)');
    return;
  }
  const [g, k] = key.split('.');
  settings[g][k] = value;
  api.saveSettings({ [g]: settings[g] });
  await cur.viewer.applySettings();
  updateBars();
}

function updateBars() {
  if (!cur) return;
  const kind = cur.info.kind;
  const paged = kind === 'images' || kind === 'pdf';
  const show = {
    paged,
    comic: paged && cur.mode === 'comic',
    webtoon: paged && cur.mode === 'webtoon',
    text: kind === 'txt' || kind === 'epub',
    txt: kind === 'txt',
    epub: kind === 'epub',
  };
  $$('#viewer [data-show]').forEach((el) => { el.hidden = !show[el.dataset.show]; });
  $('#title').textContent = cur.info.title;
  $('#title').title = cur.path;
  $('#prevEp').disabled = !cur.siblings.prev;
  $('#nextEp').disabled = !cur.siblings.next;
  $('#prevEp').title = cur.siblings.prev ? `이전 화: ${baseName(cur.siblings.prev)}` : '이전 화 없음';
  $('#nextEp').title = cur.siblings.next ? `다음 화: ${baseName(cur.siblings.next)}` : '다음 화 없음';

  $$('#topbar .seg[data-setting]').forEach((seg) => {
    const v = getSetting(seg.dataset.setting);
    $$('button', seg).forEach((b) => b.classList.toggle('on', b.dataset.value === v));
  });
  $$('#topbar select[data-setting]').forEach((s) => { s.value = getSetting(s.dataset.setting); });
  $$('#topbar input[type=checkbox][data-setting]').forEach((c) => {
    const v = getSetting(c.dataset.setting);
    c.checked = c.dataset.on ? Number(v) > 0 : !!v;
  });
  $$('#topbar [data-val]').forEach((el) => {
    const key = el.dataset.val;
    const v = getSetting(key);
    if (key === 'webtoon.width') el.textContent = v > 0 ? `${v}px` : '창맞춤';
    else if (key === 'text.lineHeight') el.textContent = v.toFixed(1);
    else el.textContent = v;
  });
}

const LIMITS = {
  'webtoon.width': [240, 3000], 'webtoon.autoSpeed': [30, 1500], 'text.fontSize': [10, 48],
  'text.lineHeight': [1, 3], 'text.width': [360, 2400],
};

function stepSetting(key, delta) {
  let v = getSetting(key);
  if (key === 'webtoon.width' && v <= 0) v = $('#stage').clientWidth;
  const [lo, hi] = LIMITS[key];
  v = Math.min(hi, Math.max(lo, Math.round((v + delta) * 10) / 10));
  setSetting(key, v);
}

$('#topbar').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const seg = b.closest('.seg[data-setting]');
  if (seg) return setSetting(seg.dataset.setting, b.dataset.value);
  if (b.dataset.step) { const [k, d] = b.dataset.step.split(':'); return stepSetting(k, Number(d)); }
  if (b.dataset.action === 'fitWidth') return setSetting('webtoon.width', 0);
});
$('#topbar').addEventListener('change', (e) => {
  const el = e.target;
  if (!el.dataset.setting) return;
  if (el.type === 'checkbox') setSetting(el.dataset.setting, el.dataset.on ? Number(el.checked ? el.dataset.on : el.dataset.off) : el.checked);
  else setSetting(el.dataset.setting, el.value);
  el.blur();
});
$('#autoBtn').onclick = () => cur?.viewer.toggleAuto?.();
$('#back').onclick = () => closeCurrent(true);
$('#fullscreen').onclick = () => api.toggleFullscreen();
$('#helpBtn').onclick = () => { $('#help').hidden = false; };
$('#help').onclick = () => { $('#help').hidden = true; };
api.onFullscreen((v) => document.body.classList.toggle('fullscreen', v));

// 진행 막대(슬라이더)로 이동
let sliderDragging = false;
const slider = $('#slider');
slider.addEventListener('pointerdown', () => { sliderDragging = true; });
slider.addEventListener('input', () => {
  if (!cur || !cur.last) return;
  const f = slider.value / 1000;
  if (cur.source) $('#pageLabel').textContent = `${Math.min(cur.source.count, Math.floor(f * cur.source.count) + 1)} / ${cur.source.count}`;
});
slider.addEventListener('change', () => {
  sliderDragging = false;
  cur?.viewer.goTo(slider.value / 1000);
  slider.blur();
});

// 회차(폴더) / 목차
function fillChapters(toc) {
  const sel = $('#chapters');
  const items = toc
    ? toc.map((t) => ({ title: t.title, value: t.href }))
    : (cur.info.chapters || []).map((c, i) => ({ title: `${c.title}`, value: String(i) }));
  sel.hidden = items.length === 0;
  sel.replaceChildren(...items.map((it) => {
    const o = document.createElement('option');
    o.value = it.value;
    o.textContent = it.title;
    return o;
  }));
  sel.dataset.kind = toc ? 'toc' : 'chapters';
}
$('#chapters').addEventListener('change', (e) => {
  const sel = e.target;
  if (!cur) return;
  if (sel.dataset.kind === 'toc') cur.viewer.goToHref(sel.value);
  else cur.viewer.goToPage(cur.info.chapters[Number(sel.value)].page);
  sel.blur();
});

// 바 자동 숨김: 마우스를 위/아래 가장자리로 가져가면 표시
let uiTimer;
function showUI(ms = 2500) {
  const v = $('#viewer');
  v.classList.remove('ui-hidden');
  clearTimeout(uiTimer);
  uiTimer = setTimeout(() => {
    if (!$('#topbar').matches(':hover') && !$('#bottombar').matches(':hover') && !document.activeElement?.closest?.('.bar')) {
      v.classList.add('ui-hidden');
    }
  }, ms);
}
function toggleUI() {
  const v = $('#viewer');
  if (v.classList.contains('ui-hidden')) showUI(4000); else { clearTimeout(uiTimer); v.classList.add('ui-hidden'); }
}
$('#viewer').addEventListener('mousemove', (e) => {
  const h = window.innerHeight;
  if (e.clientY < 70 || e.clientY > h - 60) showUI();
});
$$('.bar').forEach((b) => b.addEventListener('mouseleave', () => showUI(1200)));

// ───────── 키보드 ─────────
function onKey(e) {
  keyRepeating = !!e.repeat;
  if (!$('#help').hidden) { if (e.key === 'Escape' || e.key === '?') $('#help').hidden = true; e.preventDefault?.(); return; }
  const tag = (e.target?.tagName || '').toLowerCase();
  if (tag === 'input' && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
  if (tag === 'select') return;

  if (e.ctrlKey && (e.key === 'o' || e.key === 'O')) { e.preventDefault?.(); $('#openFile').click(); return; }
  if (!cur || $('#viewer').hidden) return;

  const k = e.key;
  let handled = true;
  if (k === 'Escape') {
    if (document.body.classList.contains('fullscreen')) api.toggleFullscreen(false); else closeCurrent(true);
  } else if (k === 'F11' || k === 'f' || k === 'F' || k === 'Enter') api.toggleFullscreen();
  else if ((e.ctrlKey && k === 'ArrowRight') || k === ']') onEdge('next', true);
  else if ((e.ctrlKey && k === 'ArrowLeft') || k === '[') onEdge('prev', true);
  else if (k === '?' || k === 'F1') $('#help').hidden = false;
  else if ((k === 'm' || k === 'M') && cur.source) setSetting('mode', cur.mode === 'comic' ? 'webtoon' : 'comic');
  else if ((k === 'd' || k === 'D') && cur.mode === 'comic' && cur.source) setSetting('comic.spread', settings.comic.spread === 'single' ? 'double' : 'single');
  else if ((k === 'r' || k === 'R') && cur.mode === 'comic' && cur.source) {
    setSetting('comic.direction', settings.comic.direction === 'ltr' ? 'rtl' : 'ltr');
    toast(settings.comic.direction === 'rtl' ? '오른쪽→왼쪽 넘김' : '왼쪽→오른쪽 넘김');
  } else if ((k === 'w' || k === 'W') && cur.mode === 'comic' && cur.source) {
    const order = ['fit', 'width', 'original'];
    const next = order[(order.indexOf(settings.comic.fit) + 1) % 3];
    setSetting('comic.fit', next);
    toast({ fit: '화면 맞춤', width: '너비 맞춤', original: '원본 크기' }[next]);
  } else if (k === '+' || k === '=' || k === '-' || k === '_') {
    const d = k === '+' || k === '=' ? 1 : -1;
    if (cur.source && cur.mode === 'webtoon') stepSetting('webtoon.width', d * 40);
    else if (!cur.source) stepSetting('text.fontSize', d);
    else handled = false;
  } else handled = cur.viewer.handleKey(e);

  if (handled) e.preventDefault?.();
}
document.addEventListener('keydown', onKey);
document.addEventListener('keyup', () => { keyRepeating = false; });

// ───────── 끌어다 놓기 ─────────
let dragDepth = 0;
document.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  const f = e.dataTransfer.files[0];
  if (!f) return;
  const p = api.pathForFile(f);
  if (p) openPath(p);
});

// 다른 곳(탐색기 "연결 프로그램")에서 연 파일
api.onOpenPath((p) => openPath(p));

renderHome();
const initial = await api.initialPath();
if (initial) openPath(initial);

// 개발용 디버그 접근
window.__wv = { openPath, get cur() { return cur; }, setSetting };
