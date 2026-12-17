'use strict';
/* 由 assets/wordmark.png（SMUCL 五字形）重排为 SMMCL：
   五格字节宽度一致（54px，间隔 6px），只需把第 3 格 U 换成第 2 格 M 的拷贝。 */
const { app, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

app.whenReady().then(() => {
  const p = path.join(__dirname, '..', 'assets', 'wordmark.png');
  const img = nativeImage.createFromPath(p);
  const { width, height } = img.getSize();
  const src = img.toBitmap();
  const out = Buffer.alloc(src.length);
  const slots = [[18, 71], [78, 131], [138, 191], [198, 251], [258, 311]];
  const pick = [0, 1, 1, 3, 4]; // S M M C L

  for (let i = 0; i < 5; i++) {
    const [dx0, dx1] = slots[i];
    const [sx0] = slots[pick[i]];
    for (let x = dx0; x <= dx1; x++) {
      const sx = sx0 + (x - dx0);
      for (let y = 0; y < height; y++) {
        const d = (y * width + x) * 4;
        const s = (y * width + sx) * 4;
        out[d] = src[s];
        out[d + 1] = src[s + 1];
        out[d + 2] = src[s + 2];
        out[d + 3] = src[s + 3];
      }
    }
  }
  const png = nativeImage.createFromBitmap(out, { width, height }).toPNG();
  fs.writeFileSync(p, png);
  console.log('wordmark 已重排为 SMMCL：', p, width + 'x' + height, png.length + 'B');
  app.quit();
});
