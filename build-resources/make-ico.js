// 把 PNG 包装成 Vista+ 标准 ICO 容器（PNG-in-ICO，零依赖）
// 用法: node make-ico.js <输入.png> <输出.ico>
const fs = require('fs');
const [, , src, dst] = process.argv;
const png = fs.readFileSync(src);

const entrySize = 256; // ICO 目录里 0 表示 256，这里显式写
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);      // reserved
header.writeUInt16LE(1, 2);      // type: icon
header.writeUInt16LE(1, 4);      // count

const entry = Buffer.alloc(16);
entry.writeUInt8(entrySize === 256 ? 0 : entrySize, 0);   // width (0 = 256)
entry.writeUInt8(entrySize === 256 ? 0 : entrySize, 1);   // height (0 = 256)
entry.writeUInt8(0, 2);          // palette colors
entry.writeUInt8(0, 3);          // reserved
entry.writeUInt16LE(1, 4);       // color planes
entry.writeUInt16LE(32, 6);      // bits per pixel
entry.writeUInt32LE(png.length, 8);  // image size
entry.writeUInt32LE(22, 12);     // offset (6 + 16)

fs.writeFileSync(dst, Buffer.concat([header, entry, png]));
console.log('OK ->', dst, (6 + 16 + png.length) + ' bytes');
