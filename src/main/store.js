// 읽던 위치·읽음 상태·설정을 JSON 파일 하나에 저장
const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  comic: { spread: 'single', direction: 'ltr', fit: 'fit', coverAlone: true },
  webtoon: { width: 720, gap: 0, autoSpeed: 120 },
  text: { fontSize: 19, lineHeight: 1.9, width: 760, theme: 'dark', font: 'sans' },
  epub: { flow: 'paginated' },
};

class Store {
  constructor(dir) {
    this.file = path.join(dir, 'library.json');
    this.data = { settings: structuredClone(DEFAULT_SETTINGS), books: {} };
    try {
      const loaded = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data.books = loaded.books || {};
      for (const k of Object.keys(DEFAULT_SETTINGS)) {
        this.data.settings[k] = { ...DEFAULT_SETTINGS[k], ...(loaded.settings || {})[k] };
      }
    } catch { /* 첫 실행 */ }
    this.timer = null;
  }

  snapshot() { return this.data; }

  updateBook(file, patch) {
    const prev = this.data.books[file] || {};
    this.data.books[file] = { ...prev, ...patch, updatedAt: Date.now() };
    this.scheduleSave();
    return this.data.books[file];
  }

  removeBook(file) {
    delete this.data.books[file];
    this.scheduleSave();
  }

  saveSettings(patch) {
    for (const k of Object.keys(patch)) {
      this.data.settings[k] = { ...this.data.settings[k], ...patch[k] };
    }
    this.scheduleSave();
    return this.data.settings;
  }

  scheduleSave() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 500);
  }

  flush() {
    clearTimeout(this.timer);
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { Store };
