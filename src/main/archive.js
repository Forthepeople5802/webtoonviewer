// 책(압축파일·이미지 폴더·PDF·EPUB·TXT) 열기와 이미지 읽기를 담당하는 모듈
//
// 이중 압축: 압축파일 안의 압축파일은 "가상 경로"로 가리킨다.
//   D:\웹툰\작품 1-50화.zip|작품 1화.zip
// '|' 는 Windows 파일명에 쓸 수 없는 문자라 구분자로 안전하다. 세 겹 이상도 같은 방식.
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { pipeline } = require('stream/promises');
const yauzl = require('yauzl');

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.jfif', '.png', '.gif', '.webp', '.bmp', '.avif']);
const ARCHIVE_EXT = new Set(['.zip', '.cbz']);
const DOC_EXT = { '.pdf': 'pdf', '.epub': 'epub', '.txt': 'txt' };
const SUPPORTED_EXT = new Set([...ARCHIVE_EXT, ...Object.keys(DOC_EXT)]);
const SEP = '|';

// 이 크기보다 큰 안쪽 압축파일은 메모리 대신 임시 폴더에 풀어서 연다
const MEMORY_LIMIT = Number(process.env.WV_MEM_LIMIT) || 300 * 1024 * 1024;
const TEMP_DIR = path.join(os.tmpdir(), `webtoon-viewer-${process.pid}`);

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.jfif': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.avif': 'image/avif',
  '.pdf': 'application/pdf', '.epub': 'application/epub+zip', '.txt': 'text/plain',
};

// 숫자를 숫자로 비교하는 자연 정렬 (1, 2, 10 순서)
const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
const naturalCompare = (a, b) => collator.compare(a, b);

const utf8Strict = new TextDecoder('utf-8', { fatal: true });
const eucKr = new TextDecoder('euc-kr');

const extOf = (name) => path.extname(name).toLowerCase();
const isImage = (name) => IMAGE_EXT.has(extOf(name));
const isBookFile = (name) => SUPPORTED_EXT.has(extOf(name));
// macOS 압축 찌꺼기·숨김 파일 제외
const isJunk = (name) => name.startsWith('__MACOSX/') || /(^|\/)\./.test(name) || /thumbs\.db$/i.test(name);
const leafName = (name) => name.split(/[\\/]/).pop();
const stripExt = (name) => leafName(name).replace(/\.(zip|cbz|pdf|epub|txt)$/i, '');

// ZIP 안의 파일명은 UTF-8이 아닐 수 있음 (한국에서 만든 압축파일은 CP949인 경우가 많음)
function decodeName(buf, flags) {
  if (flags & 0x800) return buf.toString('utf8');
  try { return utf8Strict.decode(buf); } catch { return eucKr.decode(buf); }
}

const ZIP_OPTS = { lazyEntries: true, autoClose: false, decodeStrings: false };

function collectEntries(zip) {
  return new Promise((resolve, reject) => {
    const entries = [];
    zip.on('entry', (entry) => {
      const name = decodeName(entry.fileName, entry.generalPurposeBitFlag).replace(/\\/g, '/');
      const encrypted = (entry.generalPurposeBitFlag & 0x1) !== 0;
      if (!name.endsWith('/') && !encrypted) entries.push({ name, entry });
      zip.readEntry();
    });
    zip.on('end', () => resolve({ zip, entries }));
    zip.on('error', reject);
    zip.readEntry();
  });
}

function openZip(file) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, ZIP_OPTS, (err, zip) => (err ? reject(err) : resolve(collectEntries(zip))));
  });
}

function openZipBuffer(buf) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buf, ZIP_OPTS, (err, zip) => (err ? reject(err) : resolve(collectEntries(zip))));
  });
}

function openEntryStream(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => (err ? reject(err) : resolve(stream)));
  });
}

async function readZipEntry(zip, entry) {
  const stream = await openEntryStream(zip, entry);
  const chunks = [];
  for await (const c of stream) chunks.push(c);
  return Buffer.concat(chunks);
}

let tempSeq = 0;
// 안쪽 압축파일 열기: 작으면 메모리에서, 크면 임시 파일로 풀어서
async function openInnerZip(parent, ent, closers) {
  if (ent.entry.uncompressedSize > MEMORY_LIMIT) {
    await fsp.mkdir(TEMP_DIR, { recursive: true });
    const tmp = path.join(TEMP_DIR, `${++tempSeq}${extOf(ent.name) || '.zip'}`);
    await pipeline(await openEntryStream(parent.zip, ent.entry), fs.createWriteStream(tmp));
    closers.push(() => fsp.unlink(tmp).catch(() => {}));
    const c = await openZip(tmp);
    closers.push(() => c.zip.close());
    return c;
  }
  const c = await openZipBuffer(await readZipEntry(parent.zip, ent.entry));
  closers.push(() => c.zip.close());
  return c;
}

const imagesOf = (entries) => entries
  .filter((e) => isImage(e.name) && !isJunk(e.name))
  .sort((a, b) => naturalCompare(a.name, b.name));

// 압축파일 안에 들어 있는 압축파일·문서 목록 (회차 압축파일을 먼저, 부록 문서는 뒤로)
const innerBooksOf = (entries) => entries
  .filter((e) => isBookFile(e.name) && !isJunk(e.name))
  .map((e) => e.name)
  .sort((a, b) => (ARCHIVE_EXT.has(extOf(b)) - ARCHIVE_EXT.has(extOf(a))) || naturalCompare(a, b));

async function listImagesInDir(dir, depth = 0, base = dir) {
  if (depth > 3) return [];
  const out = [];
  for (const d of await fsp.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) out.push(...await listImagesInDir(full, depth + 1, base));
    else if (isImage(d.name) && !d.name.startsWith('.')) {
      out.push({ name: path.relative(base, full).replace(/\\/g, '/'), file: full });
    }
  }
  return out;
}

// 이미지 경로의 폴더 이름을 회차(챕터) 목록으로 사용
function buildChapters(pages) {
  const chapters = [];
  let last = null;
  pages.forEach((p, i) => {
    const dir = p.name.includes('/') ? p.name.slice(0, p.name.lastIndexOf('/')) : '';
    if (dir !== last) { chapters.push({ title: dir || '(본문)', page: i }); last = dir; }
  });
  if (chapters.length < 2) return [];
  // 모든 회차에 공통인 상위 폴더 이름은 빼고 표시 ("작품명/제1화" → "제1화")
  const split = chapters.map((c) => c.title.split('/'));
  let common = 0;
  while (split.every((s) => s.length > common + 1 && s[common] === split[0][common])) common++;
  chapters.forEach((c, k) => { c.title = split[k].slice(common).join('/'); });
  return chapters;
}

class BookManager {
  constructor() {
    this.books = new Map();
    this.nextId = 1;
  }

  async open(vpath) {
    const segs = vpath.split(SEP);
    const root = segs[0];
    const stat = await fsp.stat(root);
    const ext = extOf(root);
    const closers = [];
    const register = (book, extra) => {
      const id = String(this.nextId++);
      this.books.set(id, { id, path: vpath, closers, ...book });
      return {
        id,
        path: vpath,
        kind: book.kind,
        pageCount: book.pages ? book.pages.length : 0,
        pageNames: book.pages ? book.pages.map((p) => p.name) : [],
        chapters: book.pages ? buildChapters(book.pages) : [],
        ...extra,
      };
    };

    // 1) 일반 파일·폴더
    if (segs.length === 1) {
      if (stat.isDirectory()) {
        const pages = (await listImagesInDir(root)).sort((a, b) => naturalCompare(a.name, b.name));
        if (!pages.length) throw new Error('폴더에 이미지가 없습니다.');
        return register({ kind: 'images', source: 'dir', pages }, { title: path.basename(root) });
      }
      if (DOC_EXT[ext]) return register({ kind: DOC_EXT[ext], file: root }, { title: stripExt(root) });
      if (!ARCHIVE_EXT.has(ext)) throw new Error('지원하지 않는 형식입니다: ' + (ext || '알 수 없음'));
      const c = await openZip(root);
      closers.push(() => c.zip.close());
      return this.fromZip(vpath, c, closers, register, { title: stripExt(root) });
    }

    // 2) 압축 안의 압축·문서: 바깥부터 한 겹씩 들어감
    try {
      let c = await openZip(root);
      closers.push(() => c.zip.close());
      for (let k = 1; k < segs.length; k++) {
        const name = segs[k];
        const ent = c.entries.find((e) => e.name === name);
        if (!ent) throw new Error(`압축파일 안에서 "${name}"을(를) 찾을 수 없습니다.`);
        const level = { parent: segs.slice(0, k).join(SEP), items: innerBooksOf(c.entries) };
        const title = `${stripExt(root)} › ${stripExt(name)}`;
        const isLast = k === segs.length - 1;

        if (isLast && DOC_EXT[extOf(name)]) {
          const buffer = await readZipEntry(c.zip, ent.entry);
          closers.splice(0).forEach((f) => f()); // 내용을 꺼냈으니 바깥 압축은 닫음
          return register({ kind: DOC_EXT[extOf(name)], buffer, name }, { title, ...await this.nestedNav(vpath, level) });
        }
        if (!ARCHIVE_EXT.has(extOf(name))) throw new Error('지원하지 않는 형식입니다: ' + name);
        c = await openInnerZip(c, ent, closers);
        if (isLast) return this.fromZip(vpath, c, closers, register, { title, ...await this.nestedNav(vpath, level) });
      }
    } catch (e) {
      closers.forEach((f) => f());
      throw e;
    }
    throw new Error('열 수 없습니다.');
  }

  // 압축파일 하나를 책으로: 이미지가 있으면 그대로, 없고 안쪽 압축파일이 있으면 "묶음(container)"
  fromZip(vpath, c, closers, register, extra) {
    const pages = imagesOf(c.entries);
    if (pages.length) return register({ kind: 'images', source: 'zip', zip: c.zip, pages }, extra);
    const inner = innerBooksOf(c.entries);
    closers.forEach((f) => f());
    if (!inner.length) throw new Error('압축파일 안에 이미지가 없습니다.');
    return {
      kind: 'container',
      path: vpath,
      title: extra.title,
      items: inner.map((n) => ({ path: vpath + SEP + n, title: stripExt(n) })),
    };
  }

  // 같은 묶음 안의 이전/다음 화, 묶음의 처음·끝에서는 바깥 파일의 이전/다음
  async nestedNav(vpath, level) {
    const paths = level.items.map((n) => level.parent + SEP + n);
    const i = paths.indexOf(vpath);
    let prev = i > 0 ? paths[i - 1] : null;
    let next = i >= 0 && i < paths.length - 1 ? paths[i + 1] : null;
    if ((!prev || !next) && !level.parent.includes(SEP)) {
      const outer = await getSiblings(level.parent);
      prev = prev || outer.prev;
      next = next || outer.next;
    }
    return {
      siblings: { prev, next },
      episodes: level.items.map((n) => ({ path: level.parent + SEP + n, title: stripExt(n) })),
    };
  }

  close(id) {
    const b = this.books.get(id);
    if (b) b.closers.forEach((f) => { try { f(); } catch { /* ignore */ } });
    this.books.delete(id);
  }

  closeAll() { for (const id of [...this.books.keys()]) this.close(id); }

  get(id) { return this.books.get(id); }

  async readImage(id, index) {
    const b = this.books.get(id);
    if (!b || !b.pages || !b.pages[index]) throw new Error('not found');
    const p = b.pages[index];
    const data = b.source === 'zip' ? await readZipEntry(b.zip, p.entry) : await fsp.readFile(p.file);
    return { data, mime: MIME[extOf(p.name)] || 'application/octet-stream' };
  }

  // 썸네일용 첫 이미지 (묶음이면 첫 번째 안쪽 압축파일에서)
  async firstImage(vpath, depth = 0) {
    const info = await this.open(vpath);
    if (info.kind === 'container') return depth < 4 && info.items.length ? this.firstImage(info.items[0].path, depth + 1) : null;
    try {
      return info.kind === 'images' ? (await this.readImage(info.id, 0)).data : null;
    } finally {
      this.close(info.id);
    }
  }
}

// 같은 폴더의 이전/다음 화 찾기 (일반 파일·폴더)
async function getSiblings(file) {
  const dir = path.dirname(file);
  const self = path.basename(file);
  let isDir = false;
  try { isDir = (await fsp.stat(file)).isDirectory(); } catch { return { prev: null, next: null }; }
  const list = (await fsp.readdir(dir, { withFileTypes: true }))
    .filter((d) => (isDir ? d.isDirectory() : d.isFile() && isBookFile(d.name)))
    .map((d) => d.name)
    .sort(naturalCompare);
  const i = list.indexOf(self);
  return {
    prev: i > 0 ? path.join(dir, list[i - 1]) : null,
    next: i >= 0 && i < list.length - 1 ? path.join(dir, list[i + 1]) : null,
  };
}

// 임시 폴더 정리. 시작할 때는 이전에 비정상 종료로 남은 폴더도 지움 (단일 실행이라 다른 인스턴스는 없음)
function cleanupTemp(includeStale = false) {
  const dirs = [TEMP_DIR];
  if (includeStale) {
    try {
      for (const d of fs.readdirSync(os.tmpdir())) if (/^webtoon-viewer-\d+$/.test(d)) dirs.push(path.join(os.tmpdir(), d));
    } catch { /* ignore */ }
  }
  for (const d of dirs) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }); } catch { /* 사용 중이면 다음 실행 때 정리 */ }
  }
}

module.exports = { BookManager, getSiblings, cleanupTemp, MIME, SEP };
