// 테스트용 샘플 파일 생성: npx electron tools/make-samples.js
// samples/ 폴더에 웹툰 ZIP 3화, 회차 폴더 ZIP, 만화 ZIP, PDF, EPUB, TXT를 만든다
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const OUT = path.join(__dirname, '..', 'samples');

async function drawPages(win, specs, type = 'image/jpeg') {
  return win.webContents.executeJavaScript(`(() => {
    const specs = ${JSON.stringify(specs)};
    return specs.map((s) => {
      const c = document.createElement('canvas');
      c.width = s.w; c.height = s.h;
      const g = c.getContext('2d');
      const grd = g.createLinearGradient(0, 0, 0, s.h);
      grd.addColorStop(0, 'hsl(' + s.hue + ',55%,78%)');
      grd.addColorStop(1, 'hsl(' + ((s.hue + 60) % 360) + ',55%,45%)');
      g.fillStyle = grd; g.fillRect(0, 0, s.w, s.h);
      g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 6; g.strokeRect(3, 3, s.w - 6, s.h - 6);
      g.fillStyle = '#111'; g.textAlign = 'center';
      g.font = 'bold ' + Math.round(s.w / 9) + 'px Malgun Gothic';
      for (let y = s.w * 0.4; y < s.h; y += s.w * 1.1) g.fillText(s.label, s.w / 2, y);
      g.font = Math.round(s.w / 22) + 'px Malgun Gothic';
      g.fillText(s.sub || '', s.w / 2, s.h - 40);
      return c.toDataURL('${type}', 0.85).split(',')[1];
    });
  })()`);
}

async function zipImages(file, names, datas) {
  const zip = new JSZip();
  names.forEach((n, i) => zip.file(n, Buffer.from(datas[i], 'base64')));
  fs.writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' }));
}

app.whenReady().then(async () => {
  fs.mkdirSync(path.join(OUT, '웹툰'), { recursive: true });
  fs.mkdirSync(path.join(OUT, '만화'), { recursive: true });
  const win = new BrowserWindow({ show: false, width: 800, height: 600 });
  await win.loadURL('data:text/html,<html><body></body></html>');

  // 웹툰: 세로로 긴 컷 10장 x 3화
  for (let ep = 1; ep <= 3; ep++) {
    const specs = Array.from({ length: 10 }, (_, i) => ({ w: 690, h: 2200, hue: (ep * 70 + i * 25) % 360, label: `${ep}화 - ${i + 1}`, sub: `웹툰 샘플 ${ep}화 ${i + 1}/10` }));
    const datas = await drawPages(win, specs);
    await zipImages(path.join(OUT, '웹툰', `샘플웹툰 ${ep}화.zip`), specs.map((_, i) => `${String(i + 1).padStart(3, '0')}.jpg`), datas);
  }

  // 만화: 표지 + 본문, 7쪽은 펼침면(가로로 넓은 쪽)
  const comic = Array.from({ length: 14 }, (_, i) => ({
    w: i === 7 ? 1600 : 800, h: 1200, hue: (i * 23) % 360,
    label: i === 0 ? '표지' : i === 7 ? '펼침면 8쪽' : `${i + 1}쪽`, sub: `만화 샘플 ${i + 1}/14`,
  }));
  const comicData = await drawPages(win, comic);
  await zipImages(path.join(OUT, '만화', '샘플만화 1권.zip'), comic.map((_, i) => `img${i + 1}.jpg`), comicData);

  // 회차 폴더가 들어 있는 ZIP (폴더 = 회차 목록)
  const multi = [];
  const multiNames = [];
  for (let ep = 1; ep <= 3; ep++) for (let i = 1; i <= 4; i++) {
    multi.push({ w: 690, h: 1800, hue: (ep * 90 + i * 15) % 360, label: `${ep}화 ${i}`, sub: `회차 폴더 ZIP` });
    multiNames.push(`샘플 연재/제${ep}화/${i}.jpg`);
  }
  await zipImages(path.join(OUT, '웹툰', '회차폴더 묶음.zip'), multiNames, await drawPages(win, multi));

  // PDF
  const pdfHtml = `<html><body style="margin:0;font-family:Malgun Gothic">${Array.from({ length: 6 }, (_, i) =>
    `<div style="height:100vh;page-break-after:always;display:flex;flex-direction:column;align-items:center;justify-content:center;background:hsl(${i * 50},60%,85%)"><h1 style="font-size:64px">PDF ${i + 1}쪽</h1><p style="font-size:22px">한글 텍스트가 들어간 PDF 샘플입니다.</p></div>`).join('')}</body></html>`;
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(pdfHtml));
  fs.writeFileSync(path.join(OUT, '샘플문서.pdf'), await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true }));

  // TXT (EUC-KR 인코딩 - 한국 소설 파일에 흔한 형식)
  const para = '그날 밤, 그는 오래된 책장을 열었다. 먼지 냄새와 함께 잊고 있던 이야기들이 쏟아져 나왔다.\n';
  let txt = '';
  for (let ch = 1; ch <= 30; ch++) txt += `\n\n제${ch}장\n\n` + para.repeat(25);
  // UTF-8 로 저장 (EUC-KR 샘플은 README 의 PowerShell 명령으로 변환)
  fs.writeFileSync(path.join(OUT, '샘플소설 (UTF-8).txt'), txt);

  // EPUB (최소 구성)
  const ep = new JSZip();
  ep.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  ep.file('META-INF/container.xml', `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  const chapters = Array.from({ length: 5 }, (_, i) => i + 1);
  ep.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">sample-epub</dc:identifier><dc:title>샘플 전자책</dc:title><dc:language>ko</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${chapters.map((c) => `<item id="c${c}" href="c${c}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${chapters.map((c) => `<itemref idref="c${c}"/>`).join('')}</spine></package>`);
  ep.file('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>목차</title></head><body><nav epub:type="toc"><ol>${chapters.map((c) => `<li><a href="c${c}.xhtml">제${c}장</a></li>`).join('')}</ol></nav></body></html>`);
  for (const c of chapters) {
    ep.file(`OEBPS/c${c}.xhtml`, `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>제${c}장</title></head><body><h2>제${c}장</h2>${('<p>' + para.trim() + ' 이 문단은 전자책 보기 테스트를 위한 문장입니다.</p>').repeat(30)}</body></html>`);
  }
  fs.writeFileSync(path.join(OUT, '샘플전자책.epub'), await ep.generateAsync({ type: 'nodebuffer', mimeType: 'application/epub+zip' }));

  // 이중 압축: 회차별 ZIP 3개 + PDF 를 다시 묶은 ZIP, 그리고 그것을 한 번 더 감싼 세 겹 ZIP
  const nested = new JSZip();
  for (let e = 1; e <= 3; e++) {
    nested.file(`샘플웹툰/샘플웹툰 ${e}화.zip`, fs.readFileSync(path.join(OUT, '웹툰', `샘플웹툰 ${e}화.zip`)));
  }
  nested.file('샘플웹툰/부록.pdf', fs.readFileSync(path.join(OUT, '샘플문서.pdf')));
  const nestedBuf = await nested.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(path.join(OUT, '웹툰', '이중압축 1-3화.zip'), nestedBuf);
  const triple = new JSZip();
  triple.file('이중압축 1-3화.zip', nestedBuf);
  fs.writeFileSync(path.join(OUT, '웹툰', '세겹압축.zip'), await triple.generateAsync({ type: 'nodebuffer' }));

  console.log('samples created at', OUT);
  app.quit();
});
