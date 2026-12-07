// "쪽" 단위로 그릴 수 있는 원본: 이미지 묶음(ZIP·폴더) 또는 PDF
// 만화/웹툰 뷰어는 이 공통 인터페이스만 사용하므로 PDF도 두 방식으로 볼 수 있음

const DPR = () => window.devicePixelRatio || 1;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('이미지를 불러오지 못했습니다'));
    img.src = src;
  });
}

export class ImageSource {
  constructor(info) {
    this.info = info;
    this.count = info.pageCount;
    this.sizes = new Array(this.count).fill(null);
    this.pending = new Map();
    this.cache = new Map(); // 앞뒤 페이지 미리 불러오기용 (최근 것만 유지)
  }

  url(i) { return `book://img/${this.info.id}/${i}`; }
  knownSize(i) { return this.sizes[i]; }

  // 페이지 원본 크기 (불러와야 알 수 있음)
  size(i) {
    if (this.sizes[i]) return Promise.resolve(this.sizes[i]);
    return this.preload(i).then(() => this.sizes[i]).catch(() => ({ w: 1, h: 1 }));
  }

  preload(i) {
    if (i < 0 || i >= this.count) return Promise.resolve();
    if (this.cache.has(i)) return Promise.resolve(this.cache.get(i));
    if (this.pending.has(i)) return this.pending.get(i);
    const p = loadImage(this.url(i)).then((img) => {
      this.sizes[i] = { w: img.naturalWidth, h: img.naturalHeight };
      this.cache.set(i, img);
      if (this.cache.size > 16) this.cache.delete(this.cache.keys().next().value);
      this.pending.delete(i);
      return img;
    }, (e) => { this.pending.delete(i); throw e; });
    this.pending.set(i, p);
    return p;
  }

  // 만화 모드: 화면 크기에 맞춘 요소 반환
  async element(i) {
    try { await this.preload(i); } catch { return errorBox(); }
    const img = new Image();
    img.src = this.url(i);
    img.draggable = false;
    try { await img.decode(); } catch { /* 표시만 시도 */ }
    return img;
  }

  // 웹툰 모드: 틀(wrapper) 안에 이미지 붙이기
  mount(wrapper, i, onSize) {
    const img = new Image();
    img.decoding = 'async';
    img.draggable = false;
    img.onload = () => {
      this.sizes[i] = { w: img.naturalWidth, h: img.naturalHeight };
      onSize(this.sizes[i]);
    };
    img.onerror = () => wrapper.classList.add('error');
    img.src = this.url(i);
    wrapper.appendChild(img);
  }

  unmount(wrapper) {
    const img = wrapper.querySelector('img');
    if (img) { img.src = ''; img.remove(); }
  }

  destroy() { this.cache.clear(); }
}

let pdfjsPromise = null;
function pdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('app://local/lib/pdfjs/build/pdf.min.mjs').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = 'app://local/lib/pdfjs/build/pdf.worker.min.mjs';
      return lib;
    });
  }
  return pdfjsPromise;
}

export class PdfSource {
  static async load(info) {
    const lib = await pdfjs();
    const data = new Uint8Array(await (await fetch(`book://raw/${info.id}`)).arrayBuffer());
    const doc = await lib.getDocument({
      data,
      cMapUrl: 'app://local/lib/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'app://local/lib/pdfjs/standard_fonts/',
      wasmUrl: 'app://local/lib/pdfjs/wasm/',
      iccUrl: 'app://local/lib/pdfjs/iccs/',
    }).promise;
    return new PdfSource(info, doc);
  }

  constructor(info, doc) {
    this.info = info;
    this.doc = doc;
    this.count = doc.numPages;
    this.sizes = new Array(this.count).fill(null);
    this.tasks = new WeakMap();
  }

  knownSize(i) { return this.sizes[i]; }

  async size(i) {
    if (this.sizes[i]) return this.sizes[i];
    const page = await this.doc.getPage(i + 1);
    const vp = page.getViewport({ scale: 1 });
    this.sizes[i] = { w: vp.width, h: vp.height };
    return this.sizes[i];
  }

  preload(i) { return i >= 0 && i < this.count ? this.size(i) : Promise.resolve(); }

  async render(i, cssWidth, canvas = document.createElement('canvas')) {
    const page = await this.doc.getPage(i + 1);
    const base = page.getViewport({ scale: 1 });
    const scale = (cssWidth / base.width) * DPR();
    const vp = page.getViewport({ scale });
    canvas.width = Math.max(1, Math.floor(vp.width));
    canvas.height = Math.max(1, Math.floor(vp.height));
    const task = page.render({ canvas, viewport: vp, background: '#ffffff' });
    this.tasks.set(canvas, task);
    try { await task.promise; } catch (e) { if (e?.name !== 'RenderingCancelledException') throw e; }
    return canvas;
  }

  async element(i, cssWidth) {
    try { return await this.render(i, Math.max(50, cssWidth || 800)); } catch { return errorBox(); }
  }

  mount(wrapper, i, onSize) {
    const canvas = document.createElement('canvas');
    wrapper.appendChild(canvas);
    this.size(i).then((s) => {
      onSize(s);
      if (!canvas.isConnected) return;
      return this.render(i, wrapper.clientWidth || 720, canvas);
    }).catch(() => wrapper.classList.add('error'));
  }

  unmount(wrapper) {
    const canvas = wrapper.querySelector('canvas');
    if (!canvas) return;
    this.tasks.get(canvas)?.cancel();
    canvas.width = canvas.height = 0;
    canvas.remove();
  }

  // 모든 쪽의 크기를 미리 알아두면 웹툰 모드 스크롤이 흔들리지 않음
  async prefetchSizes(onSize) {
    for (let i = 0; i < this.count; i++) {
      if (!this.sizes[i]) { try { await this.size(i); } catch { continue; } }
      onSize(i, this.sizes[i]);
    }
  }

  // pdf.js v6 부터는 문서가 아니라 loadingTask 를 닫아야 함
  destroy() { this.doc.loadingTask?.destroy(); }
}

function errorBox() {
  const d = document.createElement('div');
  d.className = 'page-error';
  d.textContent = '이 쪽을 표시할 수 없습니다';
  return d;
}

// 첫 몇 쪽의 세로/가로 비율로 만화인지 웹툰인지 추정
export async function detectMode(source) {
  const n = Math.min(source.count, 4);
  const ratios = [];
  for (let i = 0; i < n; i++) {
    const s = await source.size(i);
    if (s && s.w > 1) ratios.push(s.h / s.w);
  }
  ratios.sort((a, b) => a - b);
  const median = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 1.4;
  return { mode: median > 1.8 ? 'webtoon' : 'comic', ratio: median };
}
