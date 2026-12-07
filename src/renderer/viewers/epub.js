// EPUB: epub.js 로 페이지 넘김/스크롤 보기, 목차, 글자 설정
import { THEMES, FONTS } from './text-common.js';

let libPromise = null;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('스크립트 로드 실패: ' + src));
    document.head.appendChild(s);
  });
}
function loadLib() {
  if (!libPromise) {
    libPromise = loadScript('app://local/lib/jszip/jszip.min.js')
      .then(() => loadScript('app://local/lib/epubjs/epub.min.js'))
      .then(() => window.ePub);
  }
  return libPromise;
}

function flattenToc(items, depth = 0, out = []) {
  for (const it of items || []) {
    out.push({ title: `${'  '.repeat(depth)}${(it.label || '').trim()}`, href: it.href });
    flattenToc(it.subitems, depth + 1, out);
  }
  return out;
}

export class EpubViewer {
  constructor(host, ctx) {
    this.ctx = ctx;
    this.el = document.createElement('div');
    this.el.className = 'epub';
    this.frame = document.createElement('div');
    this.frame.className = 'epub-frame';
    this.el.appendChild(this.frame);
    host.appendChild(this.el);
    this.loc = null;
    this.locReady = false;
    this.endHits = 0;
  }

  get s() { return this.ctx.settings.text; }

  async init(pos) {
    const ePub = await loadLib();
    const data = await (await fetch(`book://raw/${this.ctx.info.id}`)).arrayBuffer();
    this.book = ePub(data);
    this.rendition = this.book.renderTo(this.frame, {
      width: '100%',
      height: '100%',
      flow: this.ctx.settings.epub.flow === 'scrolled' ? 'scrolled-doc' : 'paginated',
      spread: 'none',
      allowScriptedContent: false,
    });
    this.applySettings();

    this.rendition.on('relocated', (loc) => { this.loc = loc; this.emit(); });
    this.rendition.on('keydown', (e) => this.ctx.forwardKey(e));
    this.rendition.on('click', (e) => {
      const w = e.view?.innerWidth || 1;
      const x = (e.clientX % w) / w;
      if (this.ctx.settings.epub.flow === 'scrolled') return this.ctx.toggleUI();
      if (x < 0.25) this.prev(); else if (x > 0.75) this.next(); else this.ctx.toggleUI();
    });
    this.rendition.on('wheel', (e) => this.onWheel(e));
    this.el.addEventListener('wheel', (e) => this.onWheel(e), { passive: true });

    await this.rendition.display(pos?.cfi || undefined);

    this.book.loaded.navigation.then((nav) => this.ctx.onToc?.(flattenToc(nav.toc))).catch(() => {});
    // 전체 진행률(%) 계산용 위치표 생성 (책이 크면 몇 초 걸림)
    this.book.ready
      .then(() => this.book.locations.generate(1200))
      .then(() => { this.locReady = true; this.emit(); })
      .catch(() => {});
  }

  onWheel(e) {
    if (this.ctx.settings.epub.flow === 'scrolled') return;
    const now = performance.now();
    if (now - (this.lastWheel || 0) < 250) return;
    this.lastWheel = now;
    if (e.deltaY > 0) this.next(); else if (e.deltaY < 0) this.prev();
  }

  emit() {
    const loc = this.loc;
    if (!loc) return;
    let progress = 0;
    let label;
    if (this.locReady) {
      progress = this.book.locations.percentageFromCfi(loc.start.cfi) || 0;
      label = `${(progress * 100).toFixed(1)}%`;
    } else {
      const d = loc.start.displayed;
      label = d ? `장 내 ${d.page} / ${d.total}` : '…';
    }
    if (loc.atEnd) progress = 1;
    this.ctx.onState({ label, progress, atEnd: !!loc.atEnd });
  }

  next() {
    if (this.loc?.atEnd) return this.ctx.onEdge('next');
    return this.rendition?.next();
  }

  prev() {
    if (this.loc?.atStart) return this.ctx.onEdge('prev');
    return this.rendition?.prev();
  }

  goTo(f) {
    if (!this.locReady) return;
    this.rendition.display(this.book.locations.cfiFromPercentage(f));
  }

  goToHref(href) { this.rendition.display(href); }

  getPosition() { return this.loc ? { cfi: this.loc.start.cfi } : null; }

  applySettings() {
    if (!this.rendition) return;
    const t = THEMES[this.s.theme] || THEMES.dark;
    this.el.style.background = t.bg;
    const th = this.rendition.themes;
    th.override('color', t.fg, true);
    th.override('background', t.bg, true);
    th.override('line-height', String(this.s.lineHeight), true);
    th.fontSize(`${this.s.fontSize}px`);
    th.font(FONTS[this.s.font] || FONTS.sans);
    const flow = this.ctx.settings.epub.flow === 'scrolled' ? 'scrolled-doc' : 'paginated';
    if (this.flow && this.flow !== flow) {
      const cfi = this.loc?.start.cfi;
      this.rendition.flow(flow);
      if (cfi) this.rendition.display(cfi);
    }
    this.flow = flow;
  }

  handleKey(e) {
    switch (e.key) {
      case 'ArrowRight': case 'PageDown': case 'ArrowDown': this.next(); return true;
      case 'ArrowLeft': case 'PageUp': case 'ArrowUp': this.prev(); return true;
      case ' ': e.shiftKey ? this.prev() : this.next(); return true;
      case 'Home': this.locReady ? this.goTo(0) : this.rendition.display(); return true;
      default: return false;
    }
  }

  destroy() {
    try { this.rendition?.destroy(); this.book?.destroy(); } catch { /* ignore */ }
    this.el.remove();
  }
}
