'use strict';
/* 把海事复现宣传素材缩到启动器里够用的尺寸，放进 assets/promo/ */
const { app, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

const SRC = path.join(__dirname, '..', '..', '..', '海事复现宣传图_20261209');
const OUT = path.join(__dirname, '..', 'assets', 'promo');

app.whenReady().then(() => {
  fs.mkdirSync(OUT, { recursive: true });
  const jobs = [
    ['海事复现_招募海报.png', 'poster.png', { height: 1400 }],
    ['mascot.png', 'mascot.png', { width: 520 }],
    ['qq-qr.png', 'qr.png', { width: 460 }],
  ];
  for (const [src, dst, opt] of jobs) {
    const p = path.join(SRC, src);
    if (!fs.existsSync(p)) {
      console.log('缺少素材', p);
      continue;
    }
    const img = nativeImage.createFromPath(p);
    const size = img.getSize();
    const out = img.resize(opt);
    const buf = out.toPNG();
    fs.writeFileSync(path.join(OUT, dst), buf);
    console.log(dst, `${size.width}x${size.height} -> ${out.getSize().width}x${out.getSize().height}`, (buf.length / 1024).toFixed(0) + 'KB');
  }
  app.quit();
});
