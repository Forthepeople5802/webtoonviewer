// 만화 모드: 한 쪽/두 쪽 보기, 왼→오 / 오→왼 넘김, 화면·너비·원본 맞춤
const isWide = (s) => s && s.w > s.h * 1.1;

export class ComicViewer {
  constructor(host, ctx) {
    this.ctx = ctx;
    this.source = ctx.source;
    this.count = this.source.count;
    this.index = 0;
    this.shown = [0];
    this.token = 0;
    this.lastWheel = 0;

    this.el = document.createElement('div');
    this.el.className = 'comic';
    this.spread = document.createElement('div');
    this.spread.className = 'spread';
    this.el.appendChild(this.spread);
    host.appendChild(this.el);

    this.onWheel = this.onWheel.bind(this);
    this.onClick = this.onClick.bind(this);
    this.el.addEventListener('wheel', this.onWheel, { passive: false });
    this.el.addEventListener('click', this.onClick);
    this.ro = new ResizeObserver(() => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => this.render(false), 120);
    });
    this.ro.observe(this.el);
  }

  get s() { return this.ctx.settings.comic; }

  async init(pos) {
    this.index = Math.min(Math.max(0, pos?.page ?? 0), this.count - 1);
    await this.render();
  }

  // i 쪽부터 시작하는 펼침면
  async spreadAt(i) {
    const { spread, coverAlone } = this.s;
    if (spread !== 'double' || i + 1 >= this.count || (coverAlone && i === 0)) return [i];
    const [a, b] = await Promise.all([this.source.size(i), this.source.size(i + 1)]);
    return isWide(a) || isWide(b) ? [i] : [i, i + 1];
  }

  // i 쪽 바로 앞에서 끝나는 펼침면
  async spreadBefore(i) {
    const j = i - 1;
    if (j < 0) return null;
    const { spread, coverAlone } = this.s;
    if (spread !== 'double' || (coverAlone && j === 0)) return [j];
    if (isWide(await this.source.size(j))) return [j];
    const k = j - 1;
    if (k < 0 || (coverAlone && k === 0)) return [j];
    if (isWide(await this.source.size(k))) return [j];
    return [k, j];
  }

  async render(resetScroll = true) {
    const token = ++this.token;
    const pages = await this.spreadAt(this.index);
    const sizes = await Promise.all(pages.map((p) => this.source.size(p)));
    if (token !== this.token) return;

    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    const ratios = sizes.map((s) => (s && s.h ? s.w / s.h : 0.7));
    const R = ratios.reduce((a, b) => a + b, 0);
    let h;
    if (this.s.fit === 'width') h = W / R;
    else if (this.s.fit === 'original') h = (sizes[0] && sizes[0].h) || H;
    else h = Math.min(H, W / R);

    const els = await Promise.all(pages.map((p, k) => this.source.element(p, ratios[k] * h)));
    if (token !== this.token) return;

    els.forEach((e, k) => {
      e.classList.add('cpage');
      e.style.width = `${Math.round(ratios[k] * h)}px`;
      e.style.height = `${Math.round(h)}px`;
    });
    if (this.s.direction === 'rtl') els.reverse();
    this.spread.replaceChildren(...els);
    this.spread.classList.toggle('scrolls', this.s.fit !== 'fit');
    this.shown = pages;
    if (resetScroll) this.el.scrollTo(0, 0);
    this.emit();

    // 앞뒤 몇 쪽 미리 불러오기
    const last = pages[pages.length - 1];
    for (let d = 1; d <= 4; d++) this.source.preload(last + d).catch(() => {});
    this.source.preload(pages[0] - 1).catch(() => {});
  }

  emit() {
    const first = this.shown[0];
    const last = this.shown[this.shown.length - 1];
    this.ctx.onState({
      label: first === last ? `${first + 1} / ${this.count}` : `${first + 1}-${last + 1} / ${this.count}`,
      progress: (last + 1) / this.count,
      page: first,
      atEnd: last >= this.count - 1,
    });
  }

  async next(step) {
    const last = this.shown[this.shown.length - 1];
    if (step === 1) {
      if (this.index + 1 >= this.count) return this.ctx.onEdge('next');
      this.index += 1;
    } else {
      if (last + 1 >= this.count) return this.ctx.onEdge('next');
      this.index = last + 1;
    }
    await this.render();
  }

  async prev(step) {
    if (this.index <= 0) return this.ctx.onEdge('prev');
    if (step === 1) this.index -= 1;
    else this.index = (await this.spreadBefore(this.index))[0];
    await this.render();
  }

  goToPage(i) {
    this.index = Math.min(Math.max(0, i), this.count - 1);
    return this.render();
  }

  goTo(fraction) { return this.goToPage(Math.round(fraction * (this.count - 1))); }

  getPosition() { return { page: this.shown[0] }; }

  // 화면 안에서 스크롤할 여지가 있으면 스크롤 먼저, 끝이면 넘김
  scrollOrTurn(dir) {
    const el = this.el;
    const canDown = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    const canUp = el.scrollTop > 0;
    if (dir > 0 && canDown) { el.scrollBy({ top: el.clientHeight * 0.85, behavior: 'smooth' }); return; }
    if (dir < 0 && canUp) { el.scrollBy({ top: -el.clientHeight * 0.85, behavior: 'smooth' }); return; }
    if (dir > 0) this.next(); else this.prev();
  }

  onWheel(e) {
    if (e.ctrlKey) return;
    const el = this.el;
    const scrollable = el.scrollHeight > el.clientHeight + 2;
    if (scrollable) {
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
      const atTop = el.scrollTop <= 0;
      if (!((e.deltaY > 0 && atBottom) || (e.deltaY < 0 && atTop))) return; // 기본 스크롤
    }
    e.preventDefault();
    const now = performance.now();
    if (now - this.lastWheel < 220) return;
    this.lastWheel = now;
    if (e.deltaY > 0) this.next(); else if (e.deltaY < 0) this.prev();
  }

  onClick(e) {
    const x = e.clientX / this.el.clientWidth;
    const rtl = this.s.direction === 'rtl';
    if (x < 0.3) rtl ? this.next() : this.prev();
    else if (x > 0.7) rtl ? this.prev() : this.next();
    else this.ctx.toggleUI();
  }

  handleKey(e) {
    const rtl = this.s.direction === 'rtl';
    const step = e.shiftKey ? 1 : undefined;
    switch (e.key) {
      case 'ArrowRight': rtl ? this.prev(step) : this.next(step); return true;
      case 'ArrowLeft': rtl ? this.next(step) : this.prev(step); return true;
      case 'ArrowDown': case 'PageDown': this.scrollOrTurn(1); return true;
      case 'ArrowUp': case 'PageUp': this.scrollOrTurn(-1); return true;
      case ' ': this.scrollOrTurn(e.shiftKey ? -1 : 1); return true;
      case 'Home': this.goToPage(0); return true;
      case 'End': this.goToPage(this.count - 1); return true;
      default: return false;
    }
  }

  applySettings() { return this.render(); }

  destroy() {
    this.token++;
    this.ro.disconnect();
    clearTimeout(this.resizeTimer);
    this.el.remove();
  }
}
