// PNG → 老式 BMP-in-ICO（NSIS makensis 只认这种，不认 Vista+ 的 PNG-in-ICO）
// 用法: node make-ico-bmp.js <输入.png> <输出.ico> [尺寸=256]
const fs = require('fs');
const { Jimp } = require('jimp');

const [, , src, dst, sizeArg] = process.argv;
const SIZE = Number(sizeArg || 256);

(async () => {
  const img = await Jimp.read(src);
  img.resize({ w: SIZE, h: SIZE });

  // XOR 位图：BGRA、自底向上
  const xor = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const idx = (y * SIZE + x) * 4;
      const o = ((SIZE - 1 - y) * SIZE + x) * 4; // 底向上
      const r = img.bitmap.data[idx];
      const g = img.bitmap.data[idx + 1];
      const b = img.bitmap.data[idx + 2];
      const a = img.bitmap.data[idx + 3];
      xor[o] = b; xor[o + 1] = g; xor[o + 2] = r; xor[o + 3] = a;
    }
  }

  // AND 掩码：1bpp，全 0（32bpp 下不用）
  const rowBytes = Math.ceil(SIZE / 32) * 4;
  const andMask = Buffer.alloc(rowBytes * SIZE);

  // BITMAPINFOHEADER（高度写 2×：XOR + AND）
  const hdr = Buffer.alloc(40);
  hdr.writeUInt32LE(40, 0);                  // biSize
  hdr.writeInt32LE(SIZE, 4);                 // biWidth
  hdr.writeInt32LE(SIZE * 2, 8);             // biHeight = 2×
  hdr.writeUInt16LE(1, 12);                  // biPlanes
  hdr.writeUInt16LE(32, 14);                 // biBitCount
  hdr.writeUInt32LE(0, 16);                  // BI_RGB
  hdr.writeUInt32LE(xor.length, 20);         // biSizeImage
  const bmpData = Buffer.concat([hdr, xor, andMask]);

  // ICO 容器
  const dir = Buffer.alloc(6);
  dir.writeUInt16LE(0, 0);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry.writeUInt8(SIZE >= 256 ? 0 : SIZE, 0);
  entry.writeUInt8(SIZE >= 256 ? 0 : SIZE, 1);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(bmpData.length, 8);
  entry.writeUInt32LE(22, 12);

  fs.writeFileSync(dst, Buffer.concat([dir, entry, bmpData]));
  console.log('OK ->', dst, (6 + 16 + bmpData.length) + ' bytes (' + SIZE + 'x' + SIZE + ' BMP-ICO)');
})().catch((e) => { console.error('失败:', e.message); process.exit(1); });
