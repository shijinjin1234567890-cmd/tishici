/* 导出：Markdown / Word(.docx) / PDF —— 全部在浏览器里现做，不联网、不引库。
 *
 * 为什么不用现成的库：
 * - docx 本质上是个 zip 包，zip 的 store 模式（不压缩）几十行就能写完，
 *   不压缩只让文件大一点，Word 照样开。
 * - pdf 的中文必须嵌字体，嵌一套中文子集是几 MB 的工程；所以改成把文字
 *   画到 canvas 上再塞进 pdf。代价是文字不可选中、搜不到，好处是零依赖、
 *   中文绝对不会乱码。菜单里已经如实写了这一条。
 */
(function (global) {
  'use strict';

  var MONO = 'Consolas,"SF Mono",Menlo,"Courier New",monospace';
  var SANS = '"PingFang SC","Microsoft YaHei","Hiragino Sans GB","Source Han Sans SC","Noto Sans CJK SC",sans-serif';

  /* ================= 1. markdown → 块 ================= */

  function inlineRuns(s) {
    var out = [], re = /(\*\*[^*]+\*\*|`[^`]+`)/g, last = 0, m;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push({ t: s.slice(last, m.index) });
      var tok = m[0];
      if (tok.charAt(0) === '`') out.push({ t: tok.slice(1, -1), c: true });
      else out.push({ t: tok.slice(2, -2), b: true });
      last = m.index + tok.length;
    }
    if (last < s.length) out.push({ t: s.slice(last) });
    return out.filter(function (r) { return r.t !== ''; });
  }

  function parseBlocks(src) {
    var lines = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n');
    var blocks = [], para = [], code = [], inCode = false;

    function flushPara() {
      if (!para.length) return;
      blocks.push({ type: 'p', runs: inlineRuns(para.join(' ')) });
      para = [];
    }
    function flushCode() {
      if (!code.length) return;
      blocks.push({ type: 'code', lines: code.slice() });
      code = [];
    }

    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      if (/^\s*```/.test(ln)) {
        if (inCode) { flushCode(); inCode = false; }
        else { flushPara(); inCode = true; }
        continue;
      }
      if (inCode) { code.push(ln); continue; }
      if (!ln.trim()) { flushPara(); continue; }

      var h = ln.match(/^(#{1,4})\s+(.+?)\s*#*$/);
      if (h) {
        flushPara();
        blocks.push({ type: 'h' + Math.min(h[1].length, 3), runs: inlineRuns(h[2]) });
        continue;
      }
      if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(ln)) { flushPara(); blocks.push({ type: 'hr' }); continue; }

      var q = ln.match(/^\s*>\s?(.*)$/);
      if (q) { flushPara(); blocks.push({ type: 'quote', runs: inlineRuns(q[1]) }); continue; }

      var li = ln.match(/^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/);
      if (li) {
        flushPara();
        blocks.push({ type: 'li', num: li[2] ? li[2] : '', runs: inlineRuns(li[3]) });
        continue;
      }
      para.push(ln.trim());
    }
    if (inCode) flushCode();
    flushPara();
    return blocks;
  }

  /* ================= 2. Markdown ================= */

  function md(text) {
    return String(text || '').replace(/\r\n?/g, '\n').trim() + '\n';
  }

  /* ================= 3. Word (.docx) ================= */

  function xesc(s) {
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // 跑一段文字：粗体 / 行内代码各走各的字符样式
  function runXml(runs, base) {
    base = base || {};
    return runs.map(function (r) {
      var bold = r.b || base.bold;
      var pr = '';
      if (bold || r.c || base.sz) {
        pr = '<w:rPr>' +
          (r.c ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : '') +
          (bold ? '<w:b/>' : '') +
          '<w:sz w:val="' + (r.c ? 20 : (base.sz || 24)) + '"/>' +
          '</w:rPr>';
      }
      return '<w:r>' + pr + '<w:t xml:space="preserve">' + xesc(r.t) + '</w:t></w:r>';
    }).join('');
  }

  function docxBody(text) {
    var blocks = parseBlocks(text);
    var out = [];

    blocks.forEach(function (b) {
      if (b.type === 'hr') {
        out.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D8D2C4"/></w:pBdr></w:pPr></w:p>');
        return;
      }
      if (b.type === 'code') {
        var codeRuns = b.lines.length ? b.lines : [''];
        codeRuns.forEach(function (ln, i) {
          out.push('<w:p><w:pPr>' +
            '<w:spacing w:before="' + (i === 0 ? 140 : 0) + '" w:after="0" w:line="260" w:lineRule="auto"/>' +
            '<w:ind w:left="340" w:right="120"/>' +
            '<w:shd w:val="clear" w:color="auto" w:fill="F5F2EA"/>' +
            '</w:pPr>' +
            '<w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/></w:rPr>' +
            '<w:t xml:space="preserve">' + xesc(ln.replace(/\t/g, '    ') || ' ') + '</w:t></w:r></w:p>');
        });
        return;
      }

      var sz = 24, before = 0, after = 130, extra = '';
      if (b.type === 'h1') { sz = 40; before = 300; after = 160; extra = '<w:b/>'; }
      else if (b.type === 'h2') { sz = 32; before = 260; after = 130; extra = '<w:b/>'; }
      else if (b.type === 'h3') { sz = 26; before = 200; after = 110; extra = '<w:b/>'; }

      var ind = '';
      var prefix = '';
      if (b.type === 'li') {
        ind = '<w:ind w:left="420" w:hanging="300"/>';
        after = 70;
      }
      if (b.type === 'quote') {
        ind = '<w:ind w:left="420"/>';
      }

      var runs = b.runs.slice();
      if (b.type === 'li') {
        runs = [{ t: (b.num ? b.num + '. ' : '• ') }].concat(runs);
      }
      if (!runs.length) return;

      out.push('<w:p><w:pPr>' +
        '<w:spacing w:before="' + before + '" w:after="' + after + '" w:line="340" w:lineRule="auto"/>' +
        ind + '</w:pPr>' + runXml(runs, { sz: sz, bold: !!extra }) + '</w:p>');
    });

    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:body>' + out.join('') +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="1440" w:right="1418" w:bottom="1440" w:left="1418" w:header="851" w:footer="992" w:gutter="0"/>' +
      '</w:sectPr></w:body></w:document>';
  }

  var CRC_T = null;
  function crc32(buf) {
    if (!CRC_T) {
      CRC_T = new Int32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_T[n] = c;
      }
    }
    var crc = -1;
    for (var i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ CRC_T[(crc ^ buf[i]) & 0xFF];
    return (crc ^ -1) >>> 0;
  }

  // 只写 store（不压缩）：省掉整套 deflate，Word 一样认
  function zip(files) {
    var enc = new TextEncoder();
    var chunks = [], central = [], offset = 0;
    var now = new Date();
    var dTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
    var dDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;

    files.forEach(function (f) {
      var name = enc.encode(f.name);
      var data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      var crc = crc32(data);

      var lh = new Uint8Array(30 + name.length);
      var dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0x0800, true);        // 文件名按 UTF-8
      dv.setUint16(8, 0, true);             // store
      dv.setUint16(10, dTime, true);
      dv.setUint16(12, dDate, true);
      dv.setUint32(14, crc, true);
      dv.setUint32(18, data.length, true);
      dv.setUint32(22, data.length, true);
      dv.setUint16(26, name.length, true);
      dv.setUint16(28, 0, true);
      lh.set(name, 30);
      chunks.push(lh, data);

      var cd = new Uint8Array(46 + name.length);
      var cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dTime, true);
      cv.setUint16(14, dDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      cd.set(name, 46);
      central.push(cd);

      offset += lh.length + data.length;
    });

    var cdSize = 0;
    central.forEach(function (c) { cdSize += c.length; });

    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);

    var all = chunks.concat(central, [eocd]);
    var total = 0;
    all.forEach(function (c) { total += c.length; });
    var out = new Uint8Array(total);
    var at = 0;
    all.forEach(function (c) { out.set(c, at); at += c.length; });
    return out;
  }

  function docxBlob(text) {
    var files = [
      {
        name: '[Content_Types].xml',
        data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          '</Types>'
      },
      {
        name: '_rels/.rels',
        data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
          '</Relationships>'
      },
      { name: 'word/document.xml', data: docxBody(text) }
    ];
    return new Blob([zip(files)], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });
  }

  /* ================= 4. PDF（文字画成图，中文不会乱码） ================= */

  // A4 @150dpi
  var PW = 1240, PH = 1754, PM = 118, PTOP = 120, PBOT = 130;

  var STYLE = {
    h1: { size: 42, lh: 62, before: 16, after: 22, bold: true },
    h2: { size: 34, lh: 50, before: 26, after: 14, bold: true },
    h3: { size: 28, lh: 44, before: 20, after: 10, bold: true },
    p: { size: 26, lh: 46, before: 0, after: 14 },
    li: { size: 26, lh: 46, before: 0, after: 8 },
    quote: { size: 25, lh: 44, before: 6, after: 14 },
    code: { size: 22, lh: 34, before: 6, after: 16 }
  };

  function tokenize(runs) {
    var toks = [];
    runs.forEach(function (r) {
      var s = r.t, i = 0;
      while (i < s.length) {
        var ch = s.charAt(i);
        if (/[A-Za-z0-9]/.test(ch)) {
          var j = i;
          while (j < s.length && /[A-Za-z0-9_\-.'@#$%&+=/]/.test(s.charAt(j))) j++;
          toks.push({ t: s.slice(i, j), b: !!r.b, c: !!r.c });
          i = j;
        } else {
          toks.push({ t: ch, b: !!r.b, c: !!r.c });
          i++;
        }
      }
    });
    return toks;
  }

  var NO_HEAD = '，。、；：！？）】》」』’”%…,.;:!?)]}\'"/';

  function measure(toks, size, mctx, mono) {
    toks.forEach(function (tk) {
      mctx.font = (tk.b ? 'bold ' : '') + size + 'px ' + (tk.c || mono ? MONO : SANS);
      tk.w = mctx.measureText(tk.t).width;
    });
  }

  // 装行：中文按字断，英文按词断；行首不留标点（挤在上一行尾巴上）
  function wrap(toks, maxW) {
    var lines = [], cur = [], w = 0;
    for (var i = 0; i < toks.length; i++) {
      var tk = toks[i];
      if (tk.t === '\n') { lines.push(cur); cur = []; w = 0; continue; }
      if (!cur.length && tk.t === ' ') continue;          // 行首空格不要
      var adder = tk.w;
      if (w + adder > maxW && cur.length) {
        if (NO_HEAD.indexOf(tk.t) >= 0 && tk.t.length === 1) {
          cur.push(tk);                                    // 标点挤上去，宁可凸一点
          lines.push(cur); cur = []; w = 0; continue;
        }
        lines.push(cur); cur = []; w = 0;
        if (tk.t === ' ') continue;
        cur.push(tk); w = adder;
      } else {
        cur.push(tk); w += adder;
      }
    }
    if (cur.length) lines.push(cur);
    return lines;
  }

  function drawLine(ctx, toks, x, y, size, mono, color) {
    var cx = x;
    for (var i = 0; i < toks.length; i++) {
      var tk = toks[i];
      ctx.font = (tk.b ? 'bold ' : '') + size + 'px ' + (tk.c || mono ? MONO : SANS);
      ctx.fillStyle = tk.c ? '#8a4a2f' : color;
      ctx.fillText(tk.t, cx, y);
      cx += tk.w;
    }
  }

  function renderPages(text) {
    var blocks = parseBlocks(text);
    var pages = [], cv, ctx, y = 0;

    // 量文字用的离屏 canvas，跟页面无关
    var mcv = document.createElement('canvas');
    var mctx = mcv.getContext('2d');

    function newPage() {
      cv = document.createElement('canvas');
      cv.width = PW; cv.height = PH;
      ctx = cv.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, PW, PH);
      ctx.textBaseline = 'alphabetic';
      pages.push(cv);
      y = PTOP;
    }
    function need(h) {
      if (y + h > PH - PBOT) newPage();
    }
    newPage();

    blocks.forEach(function (b) {
      if (b.type === 'hr') {
        need(30);
        ctx.fillStyle = '#e3ddd0';
        ctx.fillRect(PM, y + 10, PW - PM * 2, 2);
        y += 30;
        return;
      }

      if (b.type === 'code') {
        var st = STYLE.code;
        measure(tokenize([{ t: 'x' }]), st.size, mctx, true);
        var raw = (b.lines.length ? b.lines : ['']).map(function (ln) { return ln.replace(/\t/g, '    ') || ' '; });
        var all = [];
        raw.forEach(function (ln, i) {
          var toks = tokenize([{ t: ln }]);
          measure(toks, st.size, mctx, true);
          var ls = wrap(toks, PW - PM * 2 - 60);
          if (!ls.length) ls = [[]];
          ls.forEach(function (l, j) {
            if (i > 0 && j === 0) l.endOfLine = true;
            all.push(l);
          });
        });
        var h = all.length * st.lh + 44;
        // 代码块尽量不跨页：整块高度不够就换页
        if (y + Math.min(h, PH - PTOP - PBOT) > PH - PBOT) newPage();
        var top = y;
        var remain = all;
        while (remain.length) {
          var canRows = Math.floor((PH - PBOT - top - 22) / st.lh);
          if (canRows < 1) { newPage(); top = y; canRows = Math.floor((PH - PBOT - top - 22) / st.lh); }
          var slice = remain.slice(0, canRows);
          remain = remain.slice(canRows);
          var bh = slice.length * st.lh + 28;

          ctx.fillStyle = '#f7f4ec';
          roundRect(ctx, PM, top, PW - PM * 2, bh, 10);
          ctx.fill();
          ctx.strokeStyle = '#eae3d3';
          ctx.lineWidth = 1;
          roundRect(ctx, PM, top, PW - PM * 2, bh, 10);
          ctx.stroke();

          var ty = top + 26 + st.size * 0.82;
          slice.forEach(function (l) {
            drawLine(ctx, l, PM + 26, ty, st.size, true, '#3a352c');
            ty += st.lh;
          });
          top += bh + 4;
        }
        y = top + st.after;
        return;
      }

      var st2 = STYLE[b.type] || STYLE.p;
      var runs = b.runs.slice();
      if (b.type === 'li') runs = [{ t: (b.num ? b.num + '. ' : '• ') }].concat(runs);
      if (!runs.length) return;

      var toks2 = tokenize(runs);
      measure(toks2, st2.size, mctx, false);
      var indent = b.type === 'li' ? 30 : 0;
      var lines = wrap(toks2, PW - PM * 2 - indent);
      if (!lines.length) return;

      y += st2.before;
      // 标题别一个人掉在页底
      if (st2.bold && lines.length <= 2) need(st2.lh * (lines.length + 1));
      need(st2.lh);

      lines.forEach(function (l) {
        need(st2.lh);
        var ty = y + st2.size * 0.95;
        if (b.type === 'quote') {
          ctx.fillStyle = '#ded5c2';
          ctx.fillRect(PM - 6, y + 4, 3, st2.lh - 12);
          drawLine(ctx, l, PM + 22, ty, st2.size, false, '#6b6255');
        } else {
          drawLine(ctx, l, PM + indent, ty, st2.size, false, st2.bold ? '#1a1712' : '#2b2620');
        }
        y += st2.lh;
      });
      y += st2.after;
    });

    // 页脚页码
    pages.forEach(function (p, i) {
      var c = p.getContext('2d');
      c.fillStyle = '#a89f8e';
      c.font = '19px ' + SANS;
      c.textAlign = 'center';
      c.fillText((i + 1) + ' / ' + pages.length, PW / 2, PH - 56);
      c.textAlign = 'left';
    });

    return pages;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function dataUrlBytes(url) {
    var s = atob(url.slice(url.indexOf(',') + 1));
    var u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  }

  function pdfFromPages(pages) {
    var enc = new TextEncoder();
    var chunks = [], len = 0, offs = {};

    function push(x) {
      var b = typeof x === 'string' ? enc.encode(x) : x;
      chunks.push(b);
      len += b.length;
    }
    function begin(id) { offs[id] = len; push(id + ' 0 obj\n'); }
    function end() { push('endobj\n'); }

    var imgs = pages.map(function (p) { return p.toDataURL('image/jpeg', 0.94); });
    var n = pages.length;
    var PTW = 595, PTH = 842;

    push('%PDF-1.4\n');
    push(new Uint8Array([0x25, 0xFF, 0xFF, 0xFF, 0xFF, 0x0A]));

    begin(1);
    push('<< /Type /Catalog /Pages 2 0 R >>\n');
    end();

    var kids = [];
    for (var i = 0; i < n; i++) kids.push((3 + i * 3) + ' 0 R');
    begin(2);
    push('<< /Type /Pages /Count ' + n + ' /Kids [' + kids.join(' ') + '] >>\n');
    end();

    for (var i2 = 0; i2 < n; i2++) {
      var pid = 3 + i2 * 3, iid = pid + 1, cid = pid + 2;
      var bytes = dataUrlBytes(imgs[i2]);

      begin(pid);
      push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PTW + ' ' + PTH + '] ' +
        '/Resources << /XObject << /Im0 ' + iid + ' 0 R >> >> /Contents ' + cid + ' 0 R >>\n');
      end();

      begin(iid);
      push('<< /Type /XObject /Subtype /Image /Width ' + pages[i2].width + ' /Height ' + pages[i2].height +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + bytes.length + ' >>\nstream\n');
      push(bytes);
      push('\nendstream\n');
      end();

      var cs = 'q ' + PTW + ' 0 0 ' + PTH + ' 0 0 cm /Im0 Do Q\n';
      begin(cid);
      push('<< /Length ' + cs.length + ' >>\nstream\n' + cs + 'endstream\n');
      end();
    }

    var xrefPos = len;
    var count = 3 + n * 3;
    var xref = 'xref\n0 ' + count + '\n0000000000 65535 f \n';
    for (var k = 1; k < count; k++) {
      var o = String(offs[k] || 0);
      while (o.length < 10) o = '0' + o;
      xref += o + ' 00000 n \n';
    }
    push(xref);
    push('trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF\n');

    return new Blob(chunks, { type: 'application/pdf' });
  }

  function pdfBlob(text) {
    return pdfFromPages(renderPages(text));
  }

  /* ================= 5. 下载 ================= */

  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    // 别急着回收：点完就 removeChild/revoke，有些浏览器会把还没落盘的下载直接判成取消。
    // 让链接多挂一会儿，30 秒后再扫干净（导出是低频操作，这点内存不值得省）。
    setTimeout(function () {
      try { a.parentNode && a.parentNode.removeChild(a); } catch (e) { /* ignore */ }
      try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
    }, 30000);
  }

  function stamp() {
    var d = new Date();
    var p = function (x) { return (x < 10 ? '0' : '') + x; };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }

  function safeName(s) {
    return String(s || '成品').replace(/[\\/:*?"<>|\n\r\t]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || '成品';
  }

  /* ================= 6. 挂到按钮上：弹出三选一 ================= */

  var CSS = [
    '.exmenu{position:fixed;z-index:9999;background:var(--card,#fffdf7);border:1px solid var(--line,#e2dbcc);',
    'border-radius:10px;box-shadow:0 10px 30px rgba(40,30,20,.13);padding:5px;min-width:216px;',
    'font:13px/1.5 system-ui,"Microsoft YaHei",sans-serif;color:var(--text,#2b2620);}',
    '.exmenu button{display:flex;width:100%;gap:9px;align-items:flex-start;text-align:left;background:none;',
    'border:0;border-radius:7px;padding:7px 9px;cursor:pointer;color:inherit;font:inherit;}',
    '.exmenu button:hover{background:var(--accent-soft,rgba(168,58,43,.07))}',
    '.exmenu b{font-weight:600;display:block}',
    '.exmenu i{font-style:normal;display:block;font-size:11.5px;color:var(--dim,#8b8375);margin-top:1px}',
    '.exmenu .exdot{width:22px;height:22px;flex:0 0 22px;border-radius:6px;background:var(--accent-soft,rgba(168,58,43,.1));',
    'color:var(--accent,#a83a2b);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;',
    'margin-top:1px}'
  ].join('');

  var menuEl = null;

  function closeMenu() {
    if (menuEl && menuEl.parentNode) menuEl.parentNode.removeChild(menuEl);
    menuEl = null;
  }

  function buildMenu(txt, opt, anchor) {
    closeMenu();
    var el = document.createElement('div');
    el.className = 'exmenu';
    el.innerHTML =
      '<button data-ex="md"><span class="exdot">MD</span><span><b>Markdown</b><i>纯文字，哪里都能打开</i></span></button>' +
      '<button data-ex="docx"><span class="exdot">W</span><span><b>Word 文档</b><i>能直接改、直接交</i></span></button>' +
      '<button data-ex="pdf"><span class="exdot">PDF</span><span><b>PDF</b><i>排版不会跑，适合打印发送（文字是图，不可选中）</i></span></button>';

    el.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-ex]') : null;
      if (!b) return;
      var kind = b.getAttribute('data-ex');
      var name = safeName(opt.getTitle ? opt.getTitle() : '成品') + '-' + stamp();
      var label = b.querySelector('b');

      function done() {
        closeMenu();
        if (opt.toast) opt.toast(kind === 'pdf' ? 'PDF 已下载' : kind === 'docx' ? 'Word 文档已下载' : '已下载 .md');
      }
      function fail(err) {
        closeMenu();
        if (opt.toast) opt.toast('导出失败：' + ((err && err.message) || '浏览器不允许'));
      }

      if (kind === 'md') {
        download(new Blob([md(txt)], { type: 'text/markdown;charset=utf-8' }), name + '.md');
        return done();
      }
      if (kind === 'docx') {
        label.textContent = '正在打包…';
        setTimeout(function () {
          try { download(docxBlob(txt), name + '.docx'); done(); }
          catch (err) { fail(err); }
        }, 30);
        return;
      }
      label.textContent = '正在排版…';
      setTimeout(function () {
        try { download(pdfBlob(txt), name + '.pdf'); done(); }
        catch (err) { fail(err); }
      }, 30);
    });

    document.body.appendChild(el);

    var r = anchor.getBoundingClientRect();
    var w = el.offsetWidth, h = el.offsetHeight;
    var left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
    var top = r.bottom + 6;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    menuEl = el;

    setTimeout(function () {
      document.addEventListener('click', onDoc, true);
      document.addEventListener('keydown', onKey, true);
    }, 0);

    function onDoc(e) {
      if (menuEl && !menuEl.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) {
        closeMenu();
        document.removeEventListener('click', onDoc, true);
        document.removeEventListener('keydown', onKey, true);
      }
    }
    function onKey(e) {
      if (e.key === 'Escape') {
        closeMenu();
        document.removeEventListener('click', onDoc, true);
        document.removeEventListener('keydown', onKey, true);
      }
    }
  }

  function attach(btn, opt) {
    if (!btn) return;
    if (!document.getElementById('export-css')) {
      var st = document.createElement('style');
      st.id = 'export-css';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      var txt = String((opt.getText && opt.getText()) || '');
      if (!txt.trim()) { if (opt.onEmpty) opt.onEmpty(); return; }
      buildMenu(txt, opt, btn);
    });
  }

  global.EXPORT = {
    attach: attach,
    md: md, docxBlob: docxBlob, pdfBlob: pdfBlob,
    download: download, parseBlocks: parseBlocks,
    safeName: safeName, stamp: stamp
  };
})(window);
