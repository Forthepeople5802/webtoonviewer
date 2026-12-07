// 앱 아이콘(build/icon.png, 512x512) 생성: npm run icon
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL('data:text/html,<html><body></body></html>');
  const b64 = await win.webContents.executeJavaScript(`(() => {
    const S = 512, c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    const r = 104;
    g.beginPath(); g.roundRect(16, 16, S - 32, S - 32, r);
    const bg = g.createLinearGradient(0, 0, S, S);
    bg.addColorStop(0, '#5b8cff'); bg.addColorStop(1, '#2a3f9e');
    g.fillStyle = bg; g.fill();
    // 세로로 이어지는 웹툰 컷 3장
    const x = 150, w = 212;
    const cuts = [[92, 96, '#ffffff'], [204, 120, '#e8eeff'], [340, 80, '#ffffff']];
    for (const [y, h, col] of cuts) {
      g.beginPath(); g.roundRect(x, y, w, h, 14);
      g.fillStyle = col; g.fill();
    }
    // 스크롤 화살표
    g.fillStyle = '#ffd34d';
    g.beginPath(); g.moveTo(392, 300); g.lineTo(452, 300); g.lineTo(422, 352); g.closePath(); g.fill();
    g.fillRect(412, 196, 20, 108);
    return c.toDataURL('image/png').split(',')[1];
  })()`);
  fs.mkdirSync(path.join(__dirname, '..', 'build'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, '..', 'build', 'icon.png'), Buffer.from(b64, 'base64'));
  console.log('build/icon.png created');
  app.quit();
});
