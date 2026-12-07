// TXT: 인코딩 자동 판별(UTF-8 / UTF-16 / EUC-KR·CP949) 후 글자 크기·줄간격·폭·테마 조절
import { THEMES, FONTS } from './text-common.js';

export function decodeText(buf) {
  const b = new Uint8Array(buf);
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder('utf-8').decode(b.subarray(3));
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('euc-kr').decode(b); }
}

export class TxtViewer {
  constructor(host, ctx) {
    this.ctx = ctx;
    this.el = document.createElement('div');
    this.el.className = 'txt';
    this.body = document.createElement('article');
    this.body.className = 'txt-body';
    this.el.appendChild(this.body);
    host.appendChild(this.el);
    this.onScroll = () => {
      if (this.raf) return;
      this.raf = requestAnimationFrame(() => { this.raf = 0; this.emit(); });
    };
    this.el.addEventListener('scroll', this.onScroll, { passive: true });
    this.el.addEventListener('click', () => this.ctx.toggleUI());
  }

  get s() { return this.ctx.settings.text; }

  async init(pos) {
    const buf = await (await fetch(`book://raw/${this.ctx.info.id}`)).arrayBuffer();
    // 줄 끝 공백 정리, 3줄 이상 빈 줄은 2줄로
    this.body.textContent = decodeText(buf).replace(/\r\n?/g, '\n').replace(/\n{4,}/g, '\n\n\n');
    this.applySettings();
    requestAnimationFrame(() => {
      this.setRatio(pos?.ratio ?? 0);
      this.emit();
    });
  }

  ratio() {
    const max = this.el.scrollHeight - this.el.clientHeight;
    return max > 0 ? this.el.scrollTop / max : 1;
  }

  setRatio(r) {
    this.el.scrollTop = r * (this.el.scrollHeight - this.el.clientHeight);
  }

  emit() {
    const r = this.ratio();
    const atEnd = this.el.scrollTop + this.el.clientHeight >= this.el.scrollHeight - 4;
    this.ctx.onState({ label: `${(r * 100).toFixed(1)}%`, progress: atEnd ? 1 : r, atEnd });
  }

  applySettings() {
    const r = this.ratio();
    const t = THEMES[this.s.theme] || THEMES.dark;
    Object.assign(this.el.style, { background: t.bg, color: t.fg });
    Object.assign(this.body.style, {
      fontSize: `${this.s.fontSize}px`,
      lineHeight: String(this.s.lineHeight),
      maxWidth: `${this.s.width}px`,
      fontFamily: FONTS[this.s.font] || FONTS.sans,
    });
    this.setRatio(r);
  }

  getPosition() { return { ratio: this.ratio() }; }
  goTo(f) { this.setRatio(f); }

  handleKey(e) {
    const page = this.el.clientHeight - this.s.fontSize * this.s.lineHeight * 2;
    switch (e.key) {
      case 'ArrowDown': this.el.scrollBy({ top: 60 }); return true;
      case 'ArrowUp': this.el.scrollBy({ top: -60 }); return true;
      case 'PageDown': case 'ArrowRight': this.el.scrollBy({ top: page }); return true;
      case 'PageUp': case 'ArrowLeft': this.el.scrollBy({ top: -page }); return true;
      case ' ': this.el.scrollBy({ top: e.shiftKey ? -page : page }); return true;
      case 'Home': this.el.scrollTop = 0; return true;
      case 'End': this.el.scrollTop = this.el.scrollHeight; return true;
      default: return false;
    }
  }

  destroy() { this.el.remove(); }
}
