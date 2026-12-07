// 웹툰 모드: 모든 쪽을 세로로 이어 붙여 스크롤 (보이는 근처만 불러오고 멀어지면 메모리에서 내림)
export class WebtoonViewer {
  constructor(host, ctx) {
    this.ctx = ctx;
    this.source = ctx.source;
    this.count = this.source.count;
    this.auto = false;
    this.restoreTarget = null;

    this.el = document.createElement('div');
    this.el.className = 'webtoon';
    this.column = document.createElement('div');
    this.column.className = 'column';
    this.el.appendChild(this.column);
    host.appendChild(this.el);

    const estimate = ctx.ratio && ctx.ratio > 0.3 ? ctx.ratio : 1.5;
    this.pages = [];
    for (let i = 0; i < this.count; i++) {
      const w = document.createElement('div');
      w.className = 'wpage';
      w.dataset.i = i;
      const s = this.source.knownSize(i);
      w.style.aspectRatio = s ? `${s.w} / ${s.h}` : `1 / ${estimate}`;
      this.pages.push(w);
    }
    this.column.append(...this.pages);

    this.endCard = document.createElement('div');
    this.endCard.className = 'endcard';
    this.column.appendChild(this.endCard);
    this.renderEndCard();

    this.loaded = new Set();
    this.loadObs = new IntersectionObserver((list) => {
      for (const en of list) if (en.isIntersecting) this.load(Number(en.target.dataset.i));
    }, { root: this.el, rootMargin: '150% 0px' });
    this.unloadObs = new IntersectionObserver((list) => {
      for (const en of list) if (!en.isIntersecting) this.unload(Number(en.target.dataset.i));
    }, { root: this.el, rootMargin: '800% 0px' });
    this.pages.forEach((p) => { this.loadObs.observe(p); this.unloadObs.observe(p); });

    this.onScroll = () => {
      if (this.raf) return;
      this.raf = requestAnimationFrame(() => { this.raf = 0; this.emit(); });
    };
    this.stopRestore = () => { this.restoreTarget = null; };
    this.el.addEventListener('scroll', this.onScroll, { passive: true });
    this.el.addEventListener('wheel', this.stopRestore, { passive: true });
    this.el.addEventListener('mousedown', this.stopRestore);
    this.el.addEventListener('click', (e) => { if (!e.target.closest('button')) this.ctx.toggleUI(); });

    this.applyLayout();
    if (this.source.prefetchSizes) {
      this.source.prefetchSizes((i, s) => { if (s && this.pages[i]) this.pages[i].style.aspectRatio = `${s.w} / ${s.h}`; });
    }
  }

  get s() { return this.ctx.settings.webtoon; }

  applyLayout() {
    const width = this.s.width;
    this.column.style.width = width > 0 ? `${width}px` : '100%';
    this.column.style.setProperty('--gap', `${this.s.gap || 0}px`);
  }

  renderEndCard() {
    const next = this.ctx.nextTitle;
    this.endCard.innerHTML = '';
    const msg = document.createElement('div');
    msg.className = 'endcard-msg';
    msg.textContent = '끝까지 읽었습니다';
    this.endCard.appendChild(msg);
    if (next) {
      const b = document.createElement('button');
      b.className = 'btn primary';
      b.textContent = `다음 화 ▶  ${next}`;
      b.onclick = () => this.ctx.onEdge('next', true);
      this.endCard.appendChild(b);
    } else {
      const sub = document.createElement('div');
      sub.className = 'endcard-sub';
      sub.textContent = '같은 폴더에 다음 파일이 없습니다';
      this.endCard.appendChild(sub);
    }
  }

  load(i) {
    if (this.loaded.has(i)) return;
    this.loaded.add(i);
    const w = this.pages[i];
    this.source.mount(w, i, (s) => {
      w.style.aspectRatio = `${s.w} / ${s.h}`;
      if (this.restoreTarget && this.restoreTarget.page === i) this.applyRestore();
    });
  }

  unload(i) {
    if (!this.loaded.has(i)) return;
    this.loaded.delete(i);
    this.source.unmount(this.pages[i]);
  }

  // 현재 화면 맨 위에 걸친 쪽과 그 쪽 안에서의 위치(0~1)
  current() {
    const y = this.el.scrollTop + 1;
    let lo = 0;
    let hi = this.count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.pages[mid].offsetTop <= y) lo = mid; else hi = mid - 1;
    }
    const p = this.pages[lo];
    const offset = p.offsetHeight ? Math.min(1, Math.max(0, (y - p.offsetTop) / p.offsetHeight)) : 0;
    return { page: lo, offset };
  }

  emit() {
    const { page, offset } = this.current();
    const el = this.el;
    const lastBottom = this.pages[this.count - 1].offsetTop + this.pages[this.count - 1].offsetHeight;
    const atEnd = el.scrollTop + el.clientHeight >= lastBottom - 4;
    const visibleLast = this.lastVisiblePage();
    this.ctx.onState({
      label: `${visibleLast + 1} / ${this.count}`,
      progress: atEnd ? 1 : Math.min(1, (page + offset) / this.count),
      page,
      atEnd,
    });
  }

  lastVisiblePage() {
    const bottom = this.el.scrollTop + this.el.clientHeight * 0.5;
    let lo = 0;
    let hi = this.count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.pages[mid].offsetTop <= bottom) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  scrollToPage(page, offset = 0) {
    const p = this.pages[Math.min(Math.max(0, page), this.count - 1)];
    this.el.scrollTop = p.offsetTop + p.offsetHeight * offset;
  }

  applyRestore() {
    const t = this.restoreTarget;
    if (t) this.scrollToPage(t.page, t.offset);
  }

  async init(pos) {
    const page = Math.min(Math.max(0, pos?.page ?? 0), this.count - 1);
    this.restoreTarget = { page, offset: pos?.offset ?? 0 };
    this.applyRestore();
    // 위쪽 이미지 크기가 확정되는 동안 몇 번 더 위치를 맞춤
    setTimeout(() => this.applyRestore(), 300);
    setTimeout(() => { this.applyRestore(); this.restoreTarget = null; }, 1500);
    this.emit();
  }

  getPosition() { return this.current(); }

  goToPage(i) {
    this.restoreTarget = { page: i, offset: 0 };
    this.applyRestore();
    setTimeout(() => { this.applyRestore(); this.restoreTarget = null; }, 600);
  }

  goTo(fraction) {
    const x = fraction * this.count;
    const page = Math.min(this.count - 1, Math.floor(x));
    this.restoreTarget = { page, offset: x - page };
    this.applyRestore();
    setTimeout(() => { this.applyRestore(); this.restoreTarget = null; }, 600);
  }

  // 폭 변경 시에도 읽던 지점 유지
  applySettings() {
    const pos = this.current();
    this.applyLayout();
    this.scrollToPage(pos.page, pos.offset);
  }

  toggleAuto(force) {
    this.auto = typeof force === 'boolean' ? force : !this.auto;
    this.ctx.onAuto?.(this.auto);
    if (!this.auto) return;
    let last = performance.now();
    let carry = 0;
    const tick = (now) => {
      if (!this.auto) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      carry += this.s.autoSpeed * dt;
      const px = Math.floor(carry);
      carry -= px;
      if (px) this.el.scrollTop += px;
      if (this.el.scrollTop + this.el.clientHeight >= this.el.scrollHeight - 1) { this.toggleAuto(false); return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  pageScroll(dir) {
    this.el.scrollBy({ top: dir * this.el.clientHeight * 0.88, behavior: 'smooth' });
  }

  handleKey(e) {
    this.restoreTarget = null;
    switch (e.key) {
      case 'ArrowDown': case 'j': this.el.scrollBy({ top: 140 }); return true;
      case 'ArrowUp': case 'k': this.el.scrollBy({ top: -140 }); return true;
      case 'PageDown': case 'ArrowRight': this.pageScroll(1); return true;
      case 'PageUp': case 'ArrowLeft': this.pageScroll(-1); return true;
      case ' ': this.pageScroll(e.shiftKey ? -1 : 1); return true;
      case 'Home': this.el.scrollTop = 0; return true;
      case 'End': this.el.scrollTop = this.el.scrollHeight; return true;
      case 'a': case 'A': this.toggleAuto(); return true;
      default: return false;
    }
  }

  destroy() {
    this.auto = false;
    this.loadObs.disconnect();
    this.unloadObs.disconnect();
    for (const i of this.loaded) this.source.unmount(this.pages[i]);
    this.el.remove();
  }
}
