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
    this.stopRestore = () => { this.restoreTarget = null; this.stopMotion(); };
    this.keyUp = (e) => this.onKeyUp(e);
    this.blurStop = () => this.stopHold();
    window.addEventListener('keyup', this.keyUp);
    window.addEventListener('blur', this.blurStop);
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
    let pos = this.el.scrollTop;
    let set = pos;
    const tick = (now) => {
      if (!this.auto) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (Math.abs(this.el.scrollTop - set) > 1.5) pos += this.el.scrollTop - set; // 휠 등 바깥 이동 반영
      pos += this.s.autoSpeed * dt; // 소수점 위치를 유지해 느린 속도에서도 매끄럽게
      this.el.scrollTop = pos;
      set = this.el.scrollTop;
      if (this.el.scrollTop + this.el.clientHeight >= this.el.scrollHeight - 1) { this.toggleAuto(false); return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // ───── 키보드 스크롤 (부드러운 움직임) ─────
  // 목표 위치(target)를 정해 두고, 실제 위치가 스프링처럼 목표를 따라감.
  //  · 한 번 누르면: 목표가 한 칸 앞으로 → 천천히 출발해 미끄러지듯 이동하고 서서히 멈춤
  //  · 꾹 누르면: 목표가 계속 앞으로 움직이고 점점 빨라짐 → 떼면 감속하며 멈춤
  // 휠이나 이미지 로딩으로 위치가 바뀌어도 그만큼 같이 옮겨서 튀지 않음
  motion() {
    if (this.mo) return this.mo;
    const mo = { pos: this.el.scrollTop, vel: 0, target: this.el.scrollTop, set: this.el.scrollTop, last: performance.now() };
    this.mo = mo;
    const K = 9; // 클수록 빠릿하게, 작을수록 느긋하게 따라감
    const tick = (now) => {
      if (this.mo !== mo) return;
      const el = this.el;
      const dt = Math.min(0.05, (now - mo.last) / 1000);
      mo.last = now;
      const ext = el.scrollTop - mo.set;
      if (Math.abs(ext) > 1.5) { mo.pos += ext; mo.target += ext; }
      const h = this.hold;
      if (h && now >= h.startAt) {
        const scr = el.clientHeight;
        const ramp = Math.min(1, (now - h.startAt) / 2500); // 2.5초에 걸쳐 최고 속도까지
        const prof = (h.v0 + (h.v1 - h.v0) * ramp * ramp) * scr;
        if (h.vStart == null) {
          // 연속 스크롤로 넘어가는 순간: 지금 속도 그대로 이어받아 멈칫하거나 튀지 않게
          h.vStart = Math.max(0, mo.vel * h.dir);
          mo.target = mo.pos + h.dir * 2 * Math.max(h.vStart, prof) / K;
        }
        const extra = Math.max(0, h.vStart - h.v0 * scr) * Math.exp(-(now - h.startAt) / 500);
        mo.target += h.dir * (prof + extra) * dt;
      }
      const max = el.scrollHeight - el.clientHeight;
      mo.target = Math.min(max, Math.max(0, mo.target));
      for (let rem = dt; rem > 0; rem -= 0.004) {
        const s = Math.min(rem, 0.004);
        mo.vel += (K * K * (mo.target - mo.pos) - 2 * K * mo.vel) * s;
        mo.pos += mo.vel * s;
      }
      mo.pos = Math.min(max, Math.max(0, mo.pos));
      el.scrollTop = mo.pos;
      mo.set = el.scrollTop;
      if (!h && Math.abs(mo.target - mo.pos) < 0.5 && Math.abs(mo.vel) < 10) {
        el.scrollTop = mo.target;
        this.mo = null;
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return mo;
  }

  stopMotion() {
    this.mo = null;
    this.hold = null;
  }

  // kind: 'page'(스페이스·→·PageDown) / 'line'(↓)  — 속도는 초당 몇 화면
  startHold(code, dir, kind) {
    const [v0, v1] = kind === 'page' ? [1.2, 3.5] : [0.5, 1.8];
    this.hold = { code, dir, v0, v1, startAt: performance.now() + 200 };
  }

  stopHold() { this.hold = null; }

  onKeyUp(e) {
    if (this.hold && (e.code === this.hold.code || e.key === 'Shift')) this.stopHold();
  }

  scrollKey(e, dir, kind) {
    if (e.repeat) return true; // OS 키 반복은 무시하고 자체 연속 스크롤로 처리
    const mo = this.motion();
    mo.target += dir * (kind === 'page' ? this.el.clientHeight * 0.88 : 160);
    this.startHold(e.code, dir, kind);
    return true;
  }

  handleKey(e) {
    this.restoreTarget = null;
    switch (e.key) {
      case 'ArrowDown': case 'j': return this.scrollKey(e, 1, 'line');
      case 'ArrowUp': case 'k': return this.scrollKey(e, -1, 'line');
      case 'PageDown': case 'ArrowRight': return this.scrollKey(e, 1, 'page');
      case 'PageUp': case 'ArrowLeft': return this.scrollKey(e, -1, 'page');
      case ' ': return this.scrollKey(e, e.shiftKey ? -1 : 1, 'page');
      case 'Home': this.stopMotion(); this.el.scrollTop = 0; return true;
      case 'End': this.stopMotion(); this.el.scrollTop = this.el.scrollHeight; return true;
      case 'a': case 'A': this.toggleAuto(); return true;
      default: return false;
    }
  }

  destroy() {
    this.auto = false;
    this.stopMotion();
    window.removeEventListener('keyup', this.keyUp);
    window.removeEventListener('blur', this.blurStop);
    this.loadObs.disconnect();
    this.unloadObs.disconnect();
    for (const i of this.loaded) this.source.unmount(this.pages[i]);
    this.el.remove();
  }
}
