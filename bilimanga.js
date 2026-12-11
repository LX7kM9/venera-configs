/** @type {import('./_venera_.js')} */

const IMG_PROXY_TEMPLATE = "";

// ============================================================
// 验证码图片处理
//
// 重要：Venera 的 UI.showInputDialog(title, validator, image) 只有 3 个参数，
// 第 3 个参数才是图片（URL 字符串或 ArrayBuffer），没有 description / images 数组
// 这种签名。旧代码把说明文字传成第 3 参，Venera 会把它当成图片 URL 去加载
// （日志里的 file:///%E6%90%9C... 就是那段说明文字），所以弹窗里图片是空的。
//
// 另外验证码原图只有 61x22，直接显示太小，这里用内置的极简 PNG 编解码器
// 把它放大 3 倍再交给弹窗；任何一步失败都退回原图，不影响功能。
// ============================================================

function toArrayBuffer(raw) {
  if (!raw) return null;
  if (raw instanceof ArrayBuffer) return raw;
  if (raw.buffer instanceof ArrayBuffer) {
    const off = raw.byteOffset || 0;
    const len = raw.byteLength !== undefined ? raw.byteLength : raw.length;
    return raw.buffer.slice(off, off + len);
  }
  if (Array.isArray(raw)) return new Uint8Array(raw).buffer;
  return null;
}

const CaptchaImage = (function () {

function makeCrcTable() {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
}
const CRC_TABLE = makeCrcTable();

function crc32(bytes, start, end) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes) {
  let a = 1, b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

function inflateRaw(data) {
  let pos = 0, bitBuf = 0, bitCnt = 0;
  const out = [];
  const need = (n) => {
    while (bitCnt < n) {
      if (pos >= data.length) throw new Error("inflate: unexpected end of data");
      bitBuf |= data[pos++] << bitCnt;
      bitCnt += 8;
    }
  };
  const bits = (n) => {
    if (n === 0) return 0;
    need(n);
    const v = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n;
    bitCnt -= n;
    return v;
  };
  const huffTable = (lengths) => {
    let maxBits = 0;
    for (let i = 0; i < lengths.length; i++) if (lengths[i] > maxBits) maxBits = lengths[i];
    const blCount = new Uint16Array(maxBits + 1);
    for (let i = 0; i < lengths.length; i++) if (lengths[i]) blCount[lengths[i]]++;
    const nextCode = new Uint16Array(maxBits + 1);
    let code = 0;
    for (let b = 1; b <= maxBits; b++) {
      code = (code + blCount[b - 1]) << 1;
      nextCode[b] = code;
    }
    const map = Object.create(null);
    for (let i = 0; i < lengths.length; i++) {
      const l = lengths[i];
      if (l) map[(l << 16) | nextCode[l]++] = i;
    }
    return { map, maxBits };
  };
  const decode = (t) => {
    let code = 0;
    for (let len = 1; len <= t.maxBits; len++) {
      code = (code << 1) | bits(1);
      const s = t.map[(len << 16) | code];
      if (s !== undefined) return s;
    }
    throw new Error("inflate: bad huffman code");
  };

  const fixedLit = new Uint8Array(288);
  for (let i = 0; i < 288; i++) fixedLit[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
  const fixedDist = new Uint8Array(30).fill(5);

  let final = 0;
  while (!final) {
    final = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitBuf = 0; bitCnt = 0;
      if (pos + 4 > data.length) throw new Error("inflate: bad stored block");
      const len = data[pos] | (data[pos + 1] << 8);
      const nlen = data[pos + 2] | (data[pos + 3] << 8);
      pos += 4;
      if ((len ^ 0xffff) !== nlen) throw new Error("inflate: stored block length mismatch");
      for (let i = 0; i < len; i++) out.push(data[pos++]);
      continue;
    }
    let litTable, distTable;
    if (type === 1) {
      litTable = huffTable(fixedLit);
      distTable = huffTable(fixedDist);
    } else if (type === 2) {
      const hlit = bits(5) + 257;
      const hdist = bits(5) + 1;
      const hclen = bits(4) + 4;
      const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
      const clLens = new Uint8Array(19);
      for (let i = 0; i < hclen; i++) clLens[order[i]] = bits(3);
      const clTable = huffTable(clLens);
      const lens = new Uint8Array(hlit + hdist);
      let i = 0;
      while (i < lens.length) {
        const sym = decode(clTable);
        if (sym < 16) lens[i++] = sym;
        else if (sym === 16) {
          if (i === 0) throw new Error("inflate: repeat with no previous length");
          const prev = lens[i - 1], rep = 3 + bits(2);
          for (let k = 0; k < rep; k++) lens[i++] = prev;
        } else if (sym === 17) {
          const rep = 3 + bits(3);
          for (let k = 0; k < rep; k++) lens[i++] = 0;
        } else {
          const rep = 11 + bits(7);
          for (let k = 0; k < rep; k++) lens[i++] = 0;
        }
      }
      litTable = huffTable(lens.subarray(0, hlit));
      distTable = huffTable(lens.subarray(hlit));
    } else {
      throw new Error("inflate: bad block type");
    }
    for (;;) {
      const sym = decode(litTable);
      if (sym < 256) {
        out.push(sym);
      } else if (sym === 256) {
        break;
      } else {
        const li = sym - 257;
        if (li >= 29) throw new Error("inflate: bad length symbol");
        const len = LEN_BASE[li] + bits(LEN_EXTRA[li]);
        const ds = decode(distTable);
        if (ds >= 30) throw new Error("inflate: bad distance symbol");
        const dist = DIST_BASE[ds] + bits(DIST_EXTRA[ds]);
        const start = out.length - dist;
        if (start < 0) throw new Error("inflate: distance too far back");
        for (let k = 0; k < len; k++) out.push(out[start + k]);
      }
    }
  }
  return Uint8Array.from(out);
}

function decodePng(u8) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (u8[i] !== sig[i]) throw new Error("not a png");
  let pos = 8, width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  let palette = null;
  const idat = [];
  let idatLen = 0;
  while (pos + 8 <= u8.length) {
    const len = (u8[pos] << 24) | (u8[pos + 1] << 16) | (u8[pos + 2] << 8) | u8[pos + 3];
    const type = String.fromCharCode(u8[pos + 4], u8[pos + 5], u8[pos + 6], u8[pos + 7]);
    const start = pos + 8;
    if (type === "IHDR") {
      width = (u8[start] << 24) | (u8[start + 1] << 16) | (u8[start + 2] << 8) | u8[start + 3];
      height = (u8[start + 4] << 24) | (u8[start + 5] << 16) | (u8[start + 6] << 8) | u8[start + 7];
      depth = u8[start + 8];
      colorType = u8[start + 9];
      interlace = u8[start + 12];
    } else if (type === "PLTE") {
      palette = u8.subarray(start, start + len);
    } else if (type === "IDAT") {
      idat.push(u8.subarray(start, start + len));
      idatLen += len;
    } else if (type === "IEND") {
      break;
    }
    pos = start + len + 4;
  }
  if (!width || !height || depth !== 8 || interlace !== 0) throw new Error("unsupported png");
  if ([0, 2, 3, 4, 6].indexOf(colorType) === -1) throw new Error("unsupported color type");
  const z = new Uint8Array(idatLen);
  let off = 0;
  for (const part of idat) {
    z.set(part, off);
    off += part.length;
  }
  if ((z[0] & 0x0f) !== 8 || ((z[0] << 8) | z[1]) % 31 !== 0) throw new Error("bad zlib header");
  const raw = inflateRaw(z.subarray(2, z.length - 4));
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : 4;
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) throw new Error("short png data");
  const px = new Uint8Array(stride * height);
  let prev = new Uint8Array(stride);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[p++];
    const row = raw.subarray(p, p + stride);
    p += stride;
    const cur = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = row[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) {
        throw new Error("bad filter");
      }
      cur[x] = v & 0xff;
    }
    px.set(cur, y * stride);
    prev = cur;
  }
  return { width, height, colorType, channels, data: px, palette };
}

const CHUNK = (type, data) => {
  const out = new Uint8Array(12 + data.length);
  const len = data.length;
  out[0] = (len >>> 24) & 0xff;
  out[1] = (len >>> 16) & 0xff;
  out[2] = (len >>> 8) & 0xff;
  out[3] = len & 0xff;
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out, 4, 8 + data.length);
  out[8 + data.length] = (crc >>> 24) & 0xff;
  out[9 + data.length] = (crc >>> 16) & 0xff;
  out[10 + data.length] = (crc >>> 8) & 0xff;
  out[11 + data.length] = crc & 0xff;
  return out;
};

function encodePng(width, height, rgb) {
  const stride = width * 3;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  // zlib stream with uncompressed ("stored") deflate blocks
  const blocks = [];
  let total = 2 + 4;
  for (let i = 0; i < raw.length; i += 65535) {
    const n = Math.min(65535, raw.length - i);
    const block = new Uint8Array(5 + n);
    block[0] = i + n >= raw.length ? 1 : 0;
    block[1] = n & 0xff;
    block[2] = (n >>> 8) & 0xff;
    block[3] = ~n & 0xff;
    block[4] = (~n >>> 8) & 0xff;
    block.set(raw.subarray(i, i + n), 5);
    blocks.push(block);
    total += block.length;
  }
  const z = new Uint8Array(total);
  z[0] = 0x78;
  z[1] = 0x01;
  let p = 2;
  for (const b of blocks) {
    z.set(b, p);
    p += b.length;
  }
  const ad = adler32(raw);
  z[p++] = (ad >>> 24) & 0xff;
  z[p++] = (ad >>> 16) & 0xff;
  z[p++] = (ad >>> 8) & 0xff;
  z[p++] = ad & 0xff;
  const ihdr = new Uint8Array(13);
  ihdr[0] = (width >>> 24) & 0xff;
  ihdr[1] = (width >>> 16) & 0xff;
  ihdr[2] = (width >>> 8) & 0xff;
  ihdr[3] = width & 0xff;
  ihdr[4] = (height >>> 24) & 0xff;
  ihdr[5] = (height >>> 16) & 0xff;
  ihdr[6] = (height >>> 8) & 0xff;
  ihdr[7] = height & 0xff;
  ihdr[8] = 8;
  ihdr[9] = 2;
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    CHUNK("IHDR", ihdr),
    CHUNK("IDAT", z.subarray(0, p)),
    CHUNK("IEND", new Uint8Array(0)),
  ];
  let outLen = 0;
  for (const part of parts) outLen += part.length;
  const out = new Uint8Array(outLen);
  let o = 0;
  for (const part of parts) {
    out.set(part, o);
    o += part.length;
  }
  return out;
}

function toRgb(img) {
  const { width, height, colorType, channels, data, palette } = img;
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, n = width * height; i < n; i++) {
    if (colorType === 2) {
      rgb[i * 3] = data[i * 3];
      rgb[i * 3 + 1] = data[i * 3 + 1];
      rgb[i * 3 + 2] = data[i * 3 + 2];
    } else if (colorType === 6) {
      rgb[i * 3] = data[i * 4];
      rgb[i * 3 + 1] = data[i * 4 + 1];
      rgb[i * 3 + 2] = data[i * 4 + 2];
    } else if (colorType === 3) {
      const idx = data[i];
      const p = idx * 3;
      if (!palette || p + 2 >= palette.length) throw new Error("bad palette");
      rgb[i * 3] = palette[p];
      rgb[i * 3 + 1] = palette[p + 1];
      rgb[i * 3 + 2] = palette[p + 2];
    } else {
      const v = data[i * channels];
      rgb[i * 3] = rgb[i * 3 + 1] = rgb[i * 3 + 2] = v;
    }
  }
  return rgb;
}

function upscalePng(u8, scale) {
  const img = decodePng(u8);
  const rgb = toRgb(img);
  const w = img.width, h = img.height;
  const nw = w * scale, nh = h * scale;
  const big = new Uint8Array(nw * nh * 3);
  for (let y = 0; y < nh; y++) {
    const sy = (y / scale) | 0;
    for (let x = 0; x < nw; x++) {
      const sx = (x / scale) | 0;
      const s = (sy * w + sx) * 3;
      const d = (y * nw + x) * 3;
      big[d] = rgb[s];
      big[d + 1] = rgb[s + 1];
      big[d + 2] = rgb[s + 2];
    }
  }
  return encodePng(nw, nh, big);
}
  function upscaleForDialog(ab) {
    const img = decodePng(new Uint8Array(ab));
    if (img.width > 160) return null;
    const scale = img.width <= 90 ? 3 : 2;
    const rgb = toRgb(img);
    const w = img.width, h = img.height;
    const nw = w * scale, nh = h * scale;
    const big = new Uint8Array(nw * nh * 3);
    for (let y = 0; y < nh; y++) {
      const sy = (y / scale) | 0;
      for (let x = 0; x < nw; x++) {
        const sx = (x / scale) | 0;
        const s = (sy * w + sx) * 3;
        const d = (y * nw + x) * 3;
        big[d] = rgb[s];
        big[d + 1] = rgb[s + 1];
        big[d + 2] = rgb[s + 2];
      }
    }
    return encodePng(nw, nh, big).buffer;
  }

  return { upscaleForDialog: upscaleForDialog };
})();

function prepareCaptchaImage(raw) {
  const ab = toArrayBuffer(raw);
  if (!ab) return null;
  const b = new Uint8Array(ab);
  if (b.length < 12) return null;
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  const jpeg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  const gif = b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46;
  const webp = b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46;
  if (!png && !jpeg && !gif && !webp) return null;
  if (png) {
    try {
      const big = CaptchaImage.upscaleForDialog(ab);
      if (big) return big;
    } catch (e) {}
  }
  return ab;
}

const TUTORIAL_TEXT = "0. 第一次成功之后，日常怎么看\n\n**重要：看 AVIF 图片时不要开代理软件 / VPN**\n\n看章节图片时请关闭 VPN、Clash、Surge、v2ray 等代理软件。\n这些软件可能接管 127.0.0.1 或拦截本地请求，导致源到本地 8787 的 POST 失败，\n图片会一直转圈、不加载。\n如果必须开代理，请把 127.0.0.1 和 localhost 加入直连/绕过列表。\n\n**推荐：先创建一个一键启动脚本（只需做一次）**\n\n```bash\ncat > ~/start-proxy.sh <<'SH'\n#!/data/data/com.termux/files/usr/bin/bash\ntermux-wake-lock\nif ! curl -s --max-time 1 http://127.0.0.1:8787/health | grep -q ok; then\n  nohup python ~/avif-proxy-termux.py > ~/avif-proxy.log 2>&1 &\n  sleep 1\nfi\ncurl -s http://127.0.0.1:8787/health\nSH\nchmod +x ~/start-proxy.sh\n```\n\n以后每次手机重启或代理被关，只要执行：\n\n```bash\n~/start-proxy.sh\n```\n\n输出 ok 就打开 Venera 看。\n\n**情况 A：手机没重启，Termux 和代理还在跑**\n- 直接打开 Venera 看即可；\n- 想确认的话，执行 ~/start-proxy.sh，输出 ok 就正常；\n- 不需要改源设置，不需要重新导入源。\n\n**情况 B：手机重启过，或 Termux/代理被关了**\n1. 打开 Termux；\n2. 执行 ~/start-proxy.sh\n（如果脚本还没创建，先按上面的“一键启动脚本”创建一次）\n3. 看到 ok 后，打开 Venera 直接看，源设置仍然是 http://127.0.0.1:8787。\n\n如果脚本启动失败，再手动执行：\n\n```bash\n     termux-wake-lock\n     nohup python ~/avif-proxy-termux.py > ~/avif-proxy.log 2>&1 &\n     curl http://127.0.0.1:8787/health\n```\n\n**情况 C：代理在跑，但 Venera 还是不显示**\n- 先执行 ~/start-proxy.sh，确认输出 ok；\n- 如果仍不是 ok：先 pkill -f avif-proxy-termux.py，再执行 ~/start-proxy.sh；\n- 强停 Venera 再打开；\n- 看 ~/avif-proxy.log 有没有 CONVERT；\n- 确认设置是 http://127.0.0.1:8787，公共 wsrv 关闭。\n\n**不需要每次做的事：**\n- 不需要重新导入漫画源；\n- 不需要重新填 AVIF 转换服务地址；\n- 不需要 localhost.run / cloudflared 隧道；\n- 不需要公共图片代理。\n\n### 1. 原理（先看懂这个，后面不容易迷路）\n\n哔哩漫画的章节图片是 AVIF 格式。旧版/部分设备的 Venera 解码器不支持 AVIF，\n会报 \"Could not decompress image\"；新版 Venera 已经能直接显示 AVIF。\n源的策略是：优先走本地转换，转换失败时自动回退到原始 AVIF，\n支持 AVIF 的客户端会直接显示，不会再报“图床只返回 AVIF”。\n\n最终方案分成两半：\n\n1) 漫画源（v2.3.1 及以上）用 Venera 自己的网络去图片站把 AVIF 原图取下来。\n这一步带着 App 的 Cookie/Referer，和正常看图完全一样，不会被图床拦。\n\n2) 源把 AVIF 转成 base64，POST 给手机本地 127.0.0.1:8787 的代理。\n代理只用 ffmpeg 把 AVIF 解码并重新编码成 WebP，再把 WebP 的 base64 返回。\n源解码后交给 Venera 显示。\n\n代理不访问图床，只做纯转码，所以不会遇到图床风控、Cookie、限流的问题。\n整个链路都在手机内部，不经过公网。\n\n源取 AVIF（带 App 网络）\n-> base64\n-> POST http://127.0.0.1:8787/convert\n-> 本地 ffmpeg 转 WebP\n-> base64 返回\n-> 源解码\n-> Venera 显示\n\n### 2. 准备文件\n\n需要两个文件：\n\nbilimanga.js              漫画源，版本必须是 2.3.1 及以上\navif-proxy-termux.py      本地转换代理\n\n它们通常已经在手机的“下载”目录：\n\n/storage/emulated/0/Download/bilimanga.js\n/storage/emulated/0/Download/avif-proxy-termux.py\n\n### 3. 安装 Termux\n\n#### 3.1 从 F-Droid 安装 Termux：\nhttps://f-droid.org/packages/com.termux/\n\n不要用应用商店里的旧版 Termux。\n\n#### 3.2 打开 Termux，更新软件包：\n\n```bash\n      pkg update\n      pkg upgrade -y\n```\n\n升级过程中如果出现 openssl.cnf、sources.list 之类的\n“Configuration file ... (Y/I/N/O/D/Z) [default=N]” 提示，\n直接按 N 再回车，保留现有配置即可。\n\n#### 3.3 安装 Python 和 ffmpeg：\n\n```bash\n      pkg install -y python ffmpeg curl\n```\n\n安装完成后检查：\n\n```bash\n      python --version\n      ffmpeg -version\n```\n\n能打印出版本号就说明好了。\n\n### 4. 把代理脚本放进 Termux 的家目录\n\n#### 4.1 给 Termux 存储权限：\n\n```bash\n      termux-setup-storage\n```\n\n弹出权限请求时选择“允许”。\n\n#### 4.2 复制脚本：\n\n```bash\n      cp /storage/emulated/0/Download/avif-proxy-termux.py ~/\n```\n\n#### 4.3 确认文件存在：\n\n```bash\n      ls -l ~/avif-proxy-termux.py\n```\n\n应该能看到一个约 8KB 的文件。\n\n如果提示 Permission denied：\n- 重新执行 termux-setup-storage 并允许权限；\n- 或者用文件管理器把脚本放到 Termux 能读的位置；\n- 或者用 termux-setup-storage 后从 ~/storage/downloads 复制。\n\n### 5. 启动本地代理\n\n#### 5.1 后台启动：\n\n```bash\n      nohup python avif-proxy-termux.py > ~/avif-proxy.log 2>&1 &\n```\n\n#### 5.2 验证：\n\n```bash\n      curl http://127.0.0.1:8787/health\n```\n\n返回 ok 就说明代理在监听。\n\n如果 curl 没装，也可以用手机浏览器打开：\nhttp://127.0.0.1:8787/health\n\n#### 5.3 看日志：\n\ncat ~/avif-proxy.log\n\n正常会看到：\n\nAVIF proxy (Termux) listening on http://127.0.0.1:8787\n\n```bash\n        ffmpeg: /data/data/com.termux/files/usr/bin/ffmpeg\n```\n\n#### 5.4 如果报 Address already in use：\n\n```bash\n      pkill -f avif-proxy-termux.py\n      nohup python avif-proxy-termux.py > ~/avif-proxy.log 2>&1 &\n```\n\n确保同一时间只有一个代理进程。\n\n#### 5.5 如果想前台运行看错误：\n\n```bash\n      pkill -f avif-proxy-termux.py\n      python avif-proxy-termux.py\n```\n\n终端会直接打印启动信息和错误，按 Ctrl+C 停止。\n\n### 6. 让 Termux 不被系统杀掉\n\n#### 6.1 获取 wake lock：\n\n```bash\n      termux-wake-lock\n```\n\n通知栏里应显示 wake lock held。\n\n#### 6.2 华为/安卓电池设置：\n\n设置 -> 电池 -> 应用启动管理 -> Termux\n改为“手动管理”，允许：\n自启动\n关联启动\n后台活动\n\n设置 -> 电池 -> 更多电池设置/电池优化 -> Termux\n设为“不限制”。\n\n#### 6.3 最近任务里给 Termux 加锁（下拉卡片上的锁图标），\n防止一键清理时把它杀掉。\n\n#### 6.4 不要把 Termux 从最近任务里划掉；\n代理和 SSH 都不要随便停。\n\n### 7. 安装漫画源\n\n#### 7.1 打开 Venera -> 漫画源。\n\n#### 7.2 如果之前有旧的“哔哩漫画”源，先删除，避免版本冲突。\n\n#### 7.3 导入新源：\n\n来源库/从文件导入 -> 选择\n/storage/emulated/0/Download/bilimanga.js\n\n#### 7.4 确认源版本是 2.3.1 及以上。\n\n#### 7.5 打开源的设置，填写：\n\nAVIF 转换服务地址：\nhttp://127.0.0.1:8787\n（现在默认已经填好，一般不用改；如果被清空就重新填这个）\n\n启用 AVIF 转换服务：\n打开（默认打开；关闭后上面的地址和公共图片代理都无效）\n\n注意：\n- 必须是 http，不是 https；\n- 地址是 127.0.0.1，不是 localhost；\n- 末尾不要加 /；\n- 不要填 xxxx 占位符。\n\n“使用公共图片转换 wsrv.nl”：\n关闭。\n\n其他设置（字号、主题等）按自己喜好，不影响本教程。\n\n#### 7.6 登录（可选，看 VIP/购买章节时用）\n\n在漫画源页面点“登录”，会打开 WebView 登录页；完成 Cloudflare 验证并登录后返回即可。\n登录 cookie 会自动被章节页和图片请求带上，不需要手动填 Cookie。\n\n需要注册的话，登录页里有注册入口，源里也配置了 register.php。\n\n### 8. 打开章节验证\n\n#### 8.1 重要：改完设置后，把 Venera 从最近任务里划掉，\n或者 设置 -> 应用 -> Venera -> 强行停止，\n再重新打开。否则运行中的源实例可能还在用旧地址。\n\n#### 8.2 进入《飯罪系寫真偶像毫無抵抗力!?》第 1 餐。\n\n#### 8.3 看 Termux 代理日志：\n\ncat ~/avif-proxy.log\n\n成功时会出现：\n\nCONVERT image/webp in=274493B out=...\n\n#### 8.4 同时 Venera 里应该开始显示图片，底部进度会从 1/51 往后走。\n\n#### 8.5 第一张图会稍慢（源要先下载 AVIF，再 base64，再转码），\n后面会走代理缓存，快很多。\n\n### 9. 常见问题排查\n\n#### 9.1 浏览器打开 http://127.0.0.1:8787/health 没有 ok\n\n- 代理没启动：\n\n```bash\n        ps -ef | grep avif-proxy\n```\n\n没有就重新启动。\n- 端口被占用：\n\n```bash\n        pkill -f avif-proxy-termux.py\n```\n\n再启动。\n- 启动报错：\n前台运行 python avif-proxy-termux.py 看报错。\n\n#### 9.2 代理日志没有 CONVERT\n\n- 源没有把请求发到代理：\n检查 Venera 设置里的地址是不是 http://127.0.0.1:8787；\n强停 Venera 再打开。\n- 源版本不是 2.3.1 及以上：\n重新导入 Download/bilimanga.js。\n- 代理收到请求但转码失败：\n看日志里的 CONVERT ERROR，通常是 ffmpeg 没装好。\n\n#### 9.3 CONVERT ERROR\n\n- 确认 ffmpeg 可用：\n\n```bash\n        ffmpeg -version\n```\n\n- 重新安装：\n\n```bash\n        pkg install -y ffmpeg\n```\n\n- 确认脚本是最新版（带 /convert 接口）。\n\n#### 9.4 Venera 报 502 / DioException\n\n- 强停 Venera 再打开；\n- 确认代理在 127.0.0.1:8787；\n- 确认设置里没有 https、没有末尾 /、没有空格；\n- 确认源版本 2.3.1 及以上。\n\n#### 9.5 图片还是 AVIF 报错\n\n- 说明请求没有走新代理，或者源还是旧版；\n- 检查代理日志有没有 CONVERT；\n- 强停 Venera；\n- 删除旧源，重新导入 2.3.1 及以上。\n\n#### 9.6 之前配置过 localhost.run / cloudflared / wsrv\n\n- 这些现在都不需要了；\n- 停掉 cloudflared/SSH 隧道；\n- 源地址只用 http://127.0.0.1:8787；\n- 公共 wsrv 关闭。\n\n#### 9.7 手机重启后\n\n- 重新打开 Termux；\n- termux-wake-lock；\n- nohup python avif-proxy-termux.py > ~/avif-proxy.log 2>&1 &\n- curl http://127.0.0.1:8787/health 确认 ok；\n- Venera 直接看，不用改源设置。\n\n### 10. 日常维护\n\n- Termux 保持后台；\n- wake lock 保持；\n- 电池优化设为不限制；\n- 代理日志变大时可以清空：\n\n```bash\n    > ~/avif-proxy.log\n```\n\n- 不需要时停止代理：\n\n```bash\n    pkill -f avif-proxy-termux.py\n```\n\n- 不再使用时，把源设置里的地址清空即可。\n\n### 11. 安全说明\n\n- 代理只监听 127.0.0.1，只有本机可以访问；\n- 不要在脚本里把 HOST 改成 0.0.0.0 后暴露到公网；\n- /convert 只接收本机源发来的 AVIF，不访问任意 URL；\n- 漫画图片不会经过第三方服务器。\n\n### 12. 一句话总结\n\n源用 App 的网络取 AVIF，Termux 里的 ffmpeg 只负责把 AVIF 转成 WebP，\n全程 127.0.0.1，不需要电脑、不需要隧道、不需要公共代理。\n最终设置只有一行：http://127.0.0.1:8787\n";

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function bytesToBase64(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  let out = "";
  let i = 0;
  for (; i + 2 < b.length; i += 3) {
    const n = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
    out += B64_CHARS[(n >> 18) & 63] + B64_CHARS[(n >> 12) & 63] + B64_CHARS[(n >> 6) & 63] + B64_CHARS[n & 63];
  }
  const rem = b.length - i;
  if (rem === 1) {
    const n = b[i] << 16;
    out += B64_CHARS[(n >> 18) & 63] + B64_CHARS[(n >> 12) & 63] + "==";
  } else if (rem === 2) {
    const n = (b[i] << 16) | (b[i + 1] << 8);
    out += B64_CHARS[(n >> 18) & 63] + B64_CHARS[(n >> 12) & 63] + B64_CHARS[(n >> 6) & 63] + "=";
  }
  return out;
}

function base64ToBytes(str) {
  const s = String(str || "").replace(/[^A-Za-z0-9+/=]/g, "");
  const out = new Uint8Array(Math.floor(s.length * 3 / 4));
  let p = 0;
  for (let i = 0; i < s.length; i += 4) {
    const c1 = B64_CHARS.indexOf(s[i]);
    const c2 = B64_CHARS.indexOf(s[i + 1]);
    const c3 = s[i + 2] === "=" ? 0 : B64_CHARS.indexOf(s[i + 2]);
    const c4 = s[i + 3] === "=" ? 0 : B64_CHARS.indexOf(s[i + 3]);
    const n = (c1 << 18) | (c2 << 12) | (c3 << 6) | c4;
    if (p < out.length) out[p++] = (n >> 16) & 0xff;
    if (s[i + 2] !== "=" && p < out.length) out[p++] = (n >> 8) & 0xff;
    if (s[i + 3] !== "=" && p < out.length) out[p++] = n & 0xff;
  }
  return out.buffer;
}

class BiliManga extends ComicSource {
  name = "哔哩漫画";
  key = "bilimanga";
  version = "2.5.3"; // 2.5.3 新增公共图片代理 api.bysages.com 选项
  minAppVersion = "1.6.0";
  help = TUTORIAL_TEXT;

  url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/bilimanga.js";
  _imageQueue = Promise.resolve();
  searchQueue = Promise.resolve();
  searchHttpClient = "";

  settings = {
    nativeAvif: {
      title: "客户端支持直接显示 AVIF（直连原图，不走本地转换）",
      type: "switch",
      default: false,
    },
    avifConvert: {
      title: "启用 AVIF 转换服务（总开关）",
      type: "switch",
      default: true,
    },
    avifProxyUrl: {
      title: "AVIF 转换服务地址（默认 http://127.0.0.1:8787）",
      type: "input",
      validator: null,
      default: "http://127.0.0.1:8787",
    },
    publicImageProxy: {
      title: "使用公共图片转换 wsrv.nl（可能被网络屏蔽，失败就关掉）",
      type: "switch",
      default: false,
    },
    publicImageProxy2: {
      title: "使用公共图片转换 api.bysages.com（可直接把 AVIF 转 WebP，失败就关掉）",
      type: "switch",
      default: false,
    },
    tutorial: {
      title: "使用教程（AVIF 图片显示）",
      type: "callback",
      buttonText: "查看教程",
      callback: function () {
        UI.showDialog("哔哩漫画 AVIF 使用教程", TUTORIAL_TEXT, []);
      },
    },
  };

  get baseUrl() {
    return "https://www.bilimanga.net";
  }

  mobileUA() {
    return "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
  }

  imageHeaderProfiles(referer) {
    const ua = this.mobileUA();
    const accept = "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8";
    const lang = "zh-TW,zh;q=0.9,en;q=0.8";
    return [
      {
        "User-Agent": ua,
        "Accept": accept,
        "Accept-Language": lang,
        "Referer": referer,
        "sec-ch-ua": '"Chromium";v="131", "Not_A Brand";v="24"',
        "sec-ch-ua-mobile": "?1",
        "sec-ch-ua-platform": '"Android"',
        "Sec-Fetch-Dest": "image",
        "Sec-Fetch-Mode": "no-cors",
        "Sec-Fetch-Site": "same-site",
      },
      {
        "User-Agent": ua,
        "Accept": accept,
        "Accept-Language": lang,
        "Referer": referer,
      },
      {
        "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1",
        "Accept": "image/avif,image/webp,image/*,*/*;q=0.8",
        "Accept-Language": "zh-TW,zh;q=0.9",
        "Referer": referer,
      },
      {
        "User-Agent": ua,
        "Accept": accept,
        "Accept-Language": lang,
      },
    ];
  }

  static imageFormat(buffer) {
    let b = null;
    try { b = new Uint8Array(buffer); } catch (e) { return "unknown"; }
    if (b.length < 12) return "unknown";
    if (b[0] === 0xff && b[1] === 0xd8) return "jpeg";
    if (b[0] === 0x89 && b[1] === 0x50) return "png";
    if (b[0] === 0x47 && b[1] === 0x49) return "gif";
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return "webp";
    if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
      const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
      if (brand === "avif" || brand === "avis") return "avif";
      return "iso";
    }
    return "unknown";
  }

  imageCandidates(realUrl) {
    const src = String(realUrl || "");
    const base = src.replace(/\?.*$/, "");
    const stem = base.replace(/\.(avif|webp|jpe?g|png)$/i, "");
    const out = [];
    const add = function(u) {
      if (u && out.indexOf(u) === -1) out.push(u);
    };
    add(stem + ".webp");
    add(stem + ".webp?v=164");
    add(stem + ".jpg");
    add(stem + ".jpg?v=164");
    add(stem + ".png");
    add(stem + ".avif");
    add(stem + ".avif?v=164");
    add(src);
    return out;
  }

  static validateImageBytes(buffer) {
    let b = null;
    try {
      b = new Uint8Array(buffer);
    } catch (e) {
      return buffer;
    }
    if (b.length > 0 && b[0] === 0x3c) {
      throw "圖片響應是 HTML（被站點風控攔截）";
    }
    if (b.length >= 12) {
      const ftyp = b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70;
      const jpeg = b[0] === 0xff && b[1] === 0xd8;
      const png = b[0] === 0x89 && b[1] === 0x50;
      const riff = b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46;
      const gif = b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46;
      if (!ftyp && !jpeg && !png && !riff && !gif) {
        throw "圖片響應不是圖片格式（很可能被站點風控攔截）";
      }
    }
    return buffer;
  }

  pageHeaders() {
    return {
      "User-Agent": this.mobileUA(),
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
      "sec-ch-ua": '"Chromium";v="131", "Not_A Brand";v="24"',
      "sec-ch-ua-mobile": "?1",
      "sec-ch-ua-platform": '"Android"',
    };
  }

  init() {
    try {
      Network.setCookies(this.baseUrl, [
        new Cookie({ name: "night", value: "0", domain: "www.bilimanga.net" }),
      ]);
    } catch (e) {}
  }

  // ============================================================
  // 账号登录：登录页有 Cloudflare 人机验证，必须走 WebView 真实浏览器
  // 登录成功后的 cookie 由引擎 cookie 罐共享，后续章节页/图片请求自动带上
  // ============================================================
  account = {
    loginWithWebview: {
      url: "https://www.bilimanga.net/login.php",
      checkStatus: (url, title) => {
        return (
          url.indexOf("bilimanga.net") !== -1 &&
          url.indexOf("/login.php") === -1
        );
      },
    },
    logout: () => {
      Network.deleteCookies("https://www.bilimanga.net/");
      try {
        Network.setCookies("https://www.bilimanga.net/", [
          new Cookie({ name: "night", value: "0", domain: "www.bilimanga.net" }),
        ]);
      } catch (e) {}
    },
    registerWebsite: "https://www.bilimanga.net/register.php",
  };

  mobileUA() {
    return "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
  }

  // 圖片請求頭檔位（依序輪換重試）。真網實測圖片 CDN 的 WAF 對請求頭很敏感：
  //   帶 Accept-Language（其它隨意） -> 200 image/avif
  //   不帶 Accept-Language           -> 403（5486 字節 Cloudflare 攔截頁）
  // 所以第一檔用完整的移動端瀏覽器指紋，後面幾檔逐步降級，避免被同一條規則反覆攔。
  imageHeaderProfiles(referer) {
    const ua = this.mobileUA();
    const accept = "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8";
    const lang = "zh-TW,zh;q=0.9,en;q=0.8";
    return [
      // 1) 完整移動端瀏覽器（含 Client Hints + Sec-Fetch-*）
      {
        "User-Agent": ua,
        "Accept": accept,
        "Accept-Language": lang,
        "Referer": referer,
        "sec-ch-ua": '"Chromium";v="131", "Not_A Brand";v="24"',
        "sec-ch-ua-mobile": "?1",
        "sec-ch-ua-platform": '"Android"',
        "Sec-Fetch-Dest": "image",
        "Sec-Fetch-Mode": "no-cors",
        "Sec-Fetch-Site": "same-site",
      },
      // 2) 精簡版（只保留實測必需的 UA/Accept/Accept-Language/Referer）
      {
        "User-Agent": ua,
        "Accept": accept,
        "Accept-Language": lang,
        "Referer": referer,
      },
      // 3) iOS Safari（換一套指紋，繞開針對 Chrome 的規則）
      {
        "User-Agent":
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1",
        "Accept": "image/avif,image/webp,image/*,*/*;q=0.8",
        "Accept-Language": "zh-TW,zh;q=0.9",
        "Referer": referer,
      },
      // 4) 不帶 Referer（實測不帶 Referer 也可能 200，多一個組合多一分成功率）
      {
        "User-Agent": ua,
        "Accept": accept,
        "Accept-Language": lang,
      },
    ];
  }

  // 關鍵：帶移動端 Client Hints + night=0 cookie，閱讀頁才會返回圖片
  pageHeaders() {
    return {
      "User-Agent": this.mobileUA(),
      "Accept":
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
      "sec-ch-ua": '"Chromium";v="131", "Not_A Brand";v="24"',
      "sec-ch-ua-mobile": "?1",
      "sec-ch-ua-platform": '"Android"',
    };
  }

  // 圖片字節校驗：確認真的是圖片再交給 Venera 寫緩存。
  // Venera 的圖片下載（lib/network/images.dart）拿到什麼都直接寫緩存，
  // 一旦把 Cloudflare 的 403 攔截頁 HTML 存進去，就會一直報
  // `Exception: Could not decompress image.`，重開章節也沒用。
  static validateImageBytes(buffer) {
    let b = null;
    try {
      b = new Uint8Array(buffer);
    } catch (e) {
      throw "圖片響應不是有效字節";
    }
    if (b.length < 12) throw "圖片響應為空或不完整";
    // 首字節是 '<' 說明是 HTML（Cloudflare 攔截頁）
    if (b.length > 0 && b[0] === 0x3c) {
      throw "圖片響應是 HTML（被站點風控攔截）";
    }
    if (b.length >= 12) {
      const ftyp = b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70; // AVIF/HEIF 'ftyp'
      const jpeg = b[0] === 0xff && b[1] === 0xd8;
      const png = b[0] === 0x89 && b[1] === 0x50;
      const riff = b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46; // WebP(RIFF)
      const gif = b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46;
      if (!ftyp && !jpeg && !png && !riff && !gif) {
        throw "圖片響應不是圖片格式（很可能被站點風控攔截）";
      }
      if (jpeg && (b[b.length - 2] !== 0xff || b[b.length - 1] !== 0xd9)) throw "圖片傳輸不完整，請重試";
      if (ftyp) {
        // AVIF 有文件头也可能只下载到半张；逐个检查顶层 BMFF box 的长度。
        let offset = 0;
        const uint32 = i => b[i] * 16777216 + b[i + 1] * 65536 + b[i + 2] * 256 + b[i + 3];
        while (offset < b.length) {
          if (offset + 8 > b.length) throw "AVIF 圖片傳輸不完整";
          let size = uint32(offset);
          let headerSize = 8;
          if (size === 1) {
            if (offset + 16 > b.length) throw "AVIF 圖片傳輸不完整";
            size = uint32(offset + 8) * 4294967296 + uint32(offset + 12);
            headerSize = 16;
          }
          if (size === 0) size = b.length - offset;
          if (size < headerSize || offset + size > b.length) throw "AVIF 圖片傳輸不完整";
          offset += size;
        }
      }
    }
    return buffer;
  }

  init() {
    // 阅读页必须带 night=0 cookie 才返回图片；通过引擎 cookie 罐保存，
    // 避免手动 Cookie 头覆盖后续 WebView 登录产生的登录 cookie。
    try {
      Network.setCookies(this.baseUrl, [
        new Cookie({ name: "night", value: "0", domain: "www.bilimanga.net" }),
      ]);
    } catch (e) {}
  }


  async fetchBody(label, url) {
    let failure = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const headers = Object.assign({}, this.pageHeaders(), {"Referer": this.baseUrl + "/"});
        const res = await Network.get(url, headers);
        if (res.status !== 200) {
          if (![403, 408, 429, 500, 502, 503, 504].includes(res.status)) throw {permanent: true, message: "HTTP " + res.status};
          throw new Error("HTTP " + res.status);
        }
        const body = String(res.body || "");
        if (!body.trim() || /<title[^>]*>\s*(?:Just a moment|Attention Required)/i.test(body)) throw new Error("网站返回验证页或空响应");
        if (!/<\/html\s*>/i.test(body)) throw new Error("网页传输不完整");
        if (label === "home" || label === "categoryComics" || label.startsWith("top-")) this.checkedBookList(body);
        return body;
      } catch (e) {
        failure = e?.message || String(e);
        if (e?.permanent) break;
      }
    }
    throw new Error(label + " 加载失败（已有限重试）: " + failure + "；" + url);
  }

  coverKey(value) {
    let url = String(value || "").trim();
    if (!url) return "";
    if (url.startsWith("//")) url = "https:" + url;
    else if (url.startsWith("/")) url = this.baseUrl + url;
    return url + (url.includes("?") ? "&" : "?") + "venera_bl=119";
  }

  // 解析 .book-li 漫画卡片
  parseBookLi(el) {
    let a = el.querySelector('a[href*="/detail/"]');
    if (!a) return null;
    let href = a.attributes["href"] || "";
    let m = href.match(/\/detail\/(\d+)\.html/);
    if (!m) return null;
    let id = m[1];

    let img = el.querySelector("img");
    let cover = img
      ? img.attributes["data-src"] || img.attributes["src"] || ""
      : "";
    let title = img
      ? img.attributes["alt"] || ""
      : "";
    if (!title) {
      let titleEl = el.querySelector(".book-title");
      if (titleEl) title = titleEl.text.trim();
    }
    if (!title) title = id;

    let subTitle = "";
    let authorEl = el.querySelector(".book-author");
    if (authorEl) subTitle = authorEl.text.trim();

    return new Comic({
      id: id,
      title: title,
      subTitle: subTitle,
      cover: this.coverKey(cover),
    });
  }

  // 解析页面上所有 .book-li
  parseBookList(html) {
    let doc = new HtmlDocument(html);
    let seen = {};
    let comics = [];
    for (let el of doc.querySelectorAll(".book-li")) {
      let c = this.parseBookLi(el);
      if (!c || seen[c.id]) continue;
      seen[c.id] = true;
      comics.push(c);
    }
    doc.dispose();
    return comics;
  }

  checkedBookList(html) {
    const comics = this.parseBookList(html);
    if (comics.length) return comics;
    const doc = new HtmlDocument(html);
    try {
      const text = String(doc.querySelector("body")?.text || "");
      if (doc.querySelector(".book-ol") && /(?:沒有|没有|未找到|查無|查无|暫無|暂无).{0,20}(?:漫畫|漫画|結果|结果|作品)/.test(text)) return [];
      throw new Error("列表未返回有效漫画，可能是错误页或网页结构已变化");
    } finally { doc.dispose(); }
  }

  // 站点搜索命中**唯一一条**时会直接 302 跳到详情页
  // （实测：搜「廢天使加百列」→ 302 /detail/857.html，搜「ELDEN RING 黃金樹之路」→ 302 /detail/1601.html），
  // 而 Venera 的 Network 会自动跟随重定向，于是拿到的不是结果列表而是详情页。
  // 这里从详情页把这个唯一的条目还原出来，否则用户会觉得「搜具体书名搜不到」。
  extractMaxPage(html, fallback) {
    // 搜索结果页的分页是 <div class="pagelink">…第1/1页…</div>
    const pager = /第\s*\d+\s*\/\s*(\d+)\s*页/.exec(String(html || ""));

    if (pager) {
      const n = parseInt(pager[1]);

      if (!isNaN(n) && n >= 1) {
        return n;
      }
    }

    let doc = new HtmlDocument(html);
    let max = 1;
    for (let a of doc.querySelectorAll("a")) {
      let href = a.attributes["href"] || "";
      let text = a.text ? a.text.trim() : "";
      if (href.indexOf("/filter/") !== -1 && /^\d+$/.test(text)) {
        let n = parseInt(text);
        if (n > max) max = n;
      }
    }
    doc.dispose();
    return max > 1 ? max : fallback;
  }

  // 发现页
  searchVariants(kw) {
    const cjk = (kw.match(/[\u3400-\u9fff\u3040-\u30ff]{2,}/g) || []).sort((a, b) => b.length - a.length)[0];

    // 只有当查询里混了符号/全角标点，或同时含中日文与英文时才降级；
    // 纯中文或纯英文查询原样就够了，避免多发一次请求（站点对搜索次数限流）。
    const noisy = /[^\w\u3400-\u9fff\u3040-\u30ff]/.test(kw);

    if (noisy && cjk) {
      return [cjk, kw];
    }

    return [kw];
  }

  _abs(url) {
    let s = String(url || "");
    if (!s) return "";
    if (s.startsWith("//")) return "https:" + s;
    if (s.startsWith("/")) return "https://www.bilimanga.net" + s;
    return s;
  }

  imageCandidates(url) {
    const raw = String(url || "");
    const base = raw.replace(/\?.*$/, "");
    const stem = base.replace(/\.(avif|webp|jpe?g|png)$/i, "");
    const list = [];
    for (const ext of [".webp", ".jpg", ".png", ".avif"]) {
      const u = stem + ext + (raw.indexOf("?") !== -1 ? "?v=164" : "");
      if (list.indexOf(u) === -1) list.push(u);
    }
    if (list.indexOf(raw) === -1) list.push(raw);
    return list;
  }

  enqueueImage(fn) {
    const run = this._imageQueue.then(fn);
    this._imageQueue = run.catch(function() {});
    return run;
  }

  static imageFormat(buffer) {
    const b = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || []);
    if (b.length < 12) return "unknown";
    if (b[0] === 0xff && b[1] === 0xd8) return "jpeg";
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "gif";
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
        b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "webp";
    if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return "avif";
    return "unknown";
  }

  explore = [
    {
      title: "哔哩漫画-最近更新",
      type: "multiPageComicList",
      load: async function(page) {
        let url = this.baseUrl + "/filter/postdate_0_0_0_0_0_0_0_" + page + "_0_0_0.html";
        let body = await this.fetchBody("home", url);
        let comics = this.parseBookList(body);
        let maxPage = this.extractMaxPage(body, 54);
        if (maxPage < 1) maxPage = 1;
        return { comics: comics, maxPage: maxPage };
      }.bind(this),
    },
    {
      title: "哔哩漫画-排行榜",
      type: "mixed",
      load: async function(page) {
        let ranks = [
          { key: "monthvisit", title: "月點擊榜" },
          { key: "weekvisit", title: "週點擊榜" },
          { key: "monthvote", title: "月推薦榜" },
          { key: "weekvote", title: "週推薦榜" },
          { key: "monthflower", title: "月鮮花榜" },
          { key: "weekflower", title: "週鮮花榜" },
          { key: "monthegg", title: "月雞蛋榜" },
          { key: "weekegg", title: "週雞蛋榜" },
          { key: "lastupdate", title: "最近更新" },
          { key: "postdate", title: "最新入庫" },
          { key: "goodnum", title: "收藏榜" },
          { key: "newhot", title: "新書榜" },
        ];
        let parts = await Promise.all(
          ranks.map(async function(r) {
            try {
              let body = await this.fetchBody("top-" + r.key, this.baseUrl + "/top/" + r.key + "/1.html");
              return { title: r.title, comics: this.parseBookList(body) };
            } catch (e) {
              return { title: r.title, comics: [] };
            }
          }.bind(this))
        );
        return { data: parts, maxPage: 1 };
      }.bind(this),
    },
  ];

  category = {
    title: "哔哩漫画",
    parts: [
      {
        name: "主題",
        type: "fixed",
        itemType: "category",
        categories: [
          "奇幻", "冒險", "異世界", "龍傲天", "魔法", "仙俠", "戰爭", "熱血",
          "戰鬥", "競技", "懸疑", "驚悚", "獵奇", "神鬼", "偵探", "校園",
          "日常", "JK", "JC", "青梅竹馬", "妹妹", "大小姐", "女兒", "戀愛",
          "耽美", "百合", "NTR", "後宮", "職場", "經營", "犯罪", "旅行",
          "群像", "女性視角", "歷史", "武俠", "東方", "勵志", "宅系", "科幻",
          "機戰", "遊戲", "異能", "腦洞", "病嬌", "人外", "復仇", "鬥智",
          "惡役", "間諜", "治癒", "歡樂", "萌系", "末日", "大逃殺", "音樂", "美食", "性轉",
          "偽娘", "穿越", "童話", "轉生", "黑暗", "溫馨", "超自然",
        ],
        categoryParams: [
          "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16",
          "17", "18", "19", "20", "21", "22", "23", "24", "25", "26", "27", "28", "29", "30", "31", "32",
          "33", "34", "35", "36", "37", "38", "39", "40", "41", "42", "43", "44", "45", "46", "47", "48",
          "49", "50", "51", "52", "53", "54", "55", "56", "57", "58", "59", "60", "61", "62", "63", "64", "65",
        ],
      },
    ],
    enableRankingPage: false,
  };

  categoryComics = {
    load: async function(category, param, options, page) {
      let tagid = param || "0";
      let url = this.baseUrl + "/filter/lastupdate_" + tagid + "_0_0_0_0_0_0_" + page + "_0_0_0.html";
      let body = await this.fetchBody("categoryComics", url);
      let comics = this.parseBookList(body);
      let maxPage = this.extractMaxPage(body, comics.length > 0 ? page : 1);
      if (maxPage < 1) maxPage = 1;
      return { comics: comics, maxPage: maxPage };
    }.bind(this),
    optionList: [],
  };

  parseSingleDetail(body) {
    const html = String(body || "");

    // 详情页有 <img class="book-cover" …>（结果列表页里 book-cover 是 div 而不是 img），
    // 用它把详情页和「没有结果」的空页区分开。
    if (!/<img[^>]*class="book-cover"(?:\s|>|")[^>]*>/.test(html)) {
      return null;
    }

    // id：优先取分享链接里的（share.linovelib.net/857-0），其次目录链接 /read/857/catalog
    let id = "";
    const share = /id="shareurl"[^>]*value="([^"]+)"/.exec(html);

    if (share) {
      const m = /(\d+)-/.exec(share[1]);

      if (m) {
        id = m[1];
      }
    }

    if (!id) {
      const m = /\/read\/(\d+)\/catalog/.exec(html);

      if (m) {
        id = m[1];
      }
    }

    if (!id) {
      const m = /\/detail\/(\d+)\.html/.exec(html);

      if (m) {
        id = m[1];
      }
    }

    if (!id) {
      return null;
    }

    let title = "";
    const h1 = /<h1[^>]*>([\s\S]{1,120}?)<\/h1>/.exec(html);

    if (h1) {
      title = h1[1].replace(/<[^>]+>/g, "").trim();
    }

    if (!title) {
      const bt = /<h4[^>]*class="book-title"[^>]*>([\s\S]{1,120}?)<\/h4>/.exec(html);

      if (bt) {
        title = bt[1].replace(/<[^>]+>/g, "").trim();
      }
    }

    let cover = "";
    const cv =
      /<img[^>]*class="book-cover"[^>]*src="([^"]+)"/.exec(html) ||
      /<img[^>]*src="([^"]+)"[^>]*class="book-cover"/.exec(html);

    if (cv) {
      cover = cv[1];
    }

    return new Comic({
      id: id,
      title: title || id,
      cover: this.coverKey(cover),
      subTitle: "",
    });
  }

  // 从分页链接中提取最大页数
  async unlockSearch(headers) {
    // 站点是 jieqi 系 CMS，搜索前必须走完一次 search_guard 三件套换「一次性票据」：
    //   GET /search.html                       -> 下发 jieqiSearchCss
    //   GET /search.html?search_guard=css
    //   GET /search.html?search_guard=js       -> 下发 jieqiSearchJs
    //   GET /search.html?search_guard=redeem   -> 下发**一次性** jieqiSearchTicket
    // 票据用一次就废，所以每次搜索都要重新走一遍；旧票据残留会让服务端直接回空页。
    // 这里把守卫类 cookie 先置空（而不是 deleteCookies，避免连登录 cookie 一起丢），
    // 保证换到的是新票据。
    Network.setCookies(this.baseUrl, [
      new Cookie({ name: "jieqiSearchCss", value: "", domain: "www.bilimanga.net" }),
      new Cookie({ name: "jieqiSearchJs", value: "", domain: "www.bilimanga.net" }),
      new Cookie({ name: "jieqiSearchTicket", value: "", domain: "www.bilimanga.net" }),
    ]);

    const htmlHeaders = Object.assign({}, headers, {
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    });

    const url = this.baseUrl + "/search.html";
    this.checkSearchResponse(await Network.get(url, htmlHeaders), "搜索页面");
    this.checkSearchResponse(await Network.get(url + "?search_guard=css", {
      ...htmlHeaders, Accept: "text/css,*/*;q=0.1",
    }), "搜索准备");

    const js = await Network.get(url + "?search_guard=js", { ...htmlHeaders, Accept: "*/*" });
    this.checkSearchResponse(js, "搜索准备");
    const m = /jieqiSearchJs=([^";]+)/.exec(String(js.body || ""));
    if (m) {
      Network.setCookies(this.baseUrl, [
        new Cookie({ name: "jieqiSearchJs", value: m[1], domain: "www.bilimanga.net" }),
      ]);
    }

    const result = await Network.get(url + "?search_guard=redeem&r=" + Date.now(), {
      ...htmlHeaders, Accept: "*/*", "X-Requested-With": "XMLHttpRequest",
    });
    this.checkSearchResponse(result, "搜索准备");
  }

  checkSearchResponse(response, label) {
    const body = String(response.body || "");
    if (response.status === 403 ||
        /<title[^>]*>\s*(?:Just a moment|Attention Required)/i.test(body)) {
      throw new Error(label + "需要原站验证，请在浏览器打开哔哩漫画搜索页确认");
    }
    if (response.status === 429) throw new Error(label + "过于频繁，请稍后重试");
    if (response.status !== 200) throw new Error(label + "返回 HTTP " + response.status);
    return body;
  }

  isSearchChallenge(body) {
    return /<title[^>]*>\s*(?:搜尋|搜索|搜寻)\s*(?:驗證|验证)\s*<\/title>/i.test(String(body || ""));
  }

  async submitSearchCode(body, url, headers, retry) {
    const doc = new HtmlDocument(body);
    let imagePath;
    let fields;
    try {
      const form = doc.querySelector('form[method="post"]');
      const action = form?.attributes.action?.trim();
      if (!form || (action && action !== url && this.baseUrl + action !== url) ||
          !form.querySelector('input[name="search_code"]')) {
        throw new Error("原站验证码表单无法识别");
      }
      imagePath = form.querySelector("#search-captcha")?.attributes.src;
      fields = ["searchkey", "searchtype", "search_challenge"].map(name => {
        const value = form.querySelector('input[type="hidden"][name="' + name + '"]')?.attributes.value;
        if (!value) throw new Error("原站验证码表单缺少必要字段");
        return name + "=" + encodeURIComponent(value);
      });
    } finally {
      doc.dispose();
    }
    if (!/^\/checkcode\.php\?[^#\s]+$/.test(imagePath || "")) {
      throw new Error("原站验证码图片地址无效");
    }
    if (retry) imagePath += "&refresh=" + Date.now();
    const image = await Network.fetchBytes("GET", this.baseUrl + imagePath, {
      ...headers, Referer: url, Accept: "image/*", "cache-time": "no",
    });
    if (image.status !== 200) throw new Error("验证码图片加载失败，HTTP " + image.status);
    BiliManga.validateImageBytes(image.body);

    const title = retry ? "验证未通过，请输入新图片上的验证码" : "请输入哔哩漫画的图片验证码";
    // 验证码原图只有 61x22，直接显示太小；用内置 PNG 编解码器放大 3 倍再交给弹窗
    let captchaImage = image.body;
    try {
      captchaImage = prepareCaptchaImage(image.body) || image.body;
    } catch (e) {}
    const code = await UI.showInputDialog(title, value =>
      /^[A-Za-z0-9]{4}$/.test(value.trim()) ? null : "请输入图片中的 4 位字母或数字", captchaImage);
    if (code == null) throw new Error("已取消搜索验证");
    fields.push("search_code=" + encodeURIComponent(code.trim()));
    return Network.post(url, { ...headers, Referer: url,
      "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
    }, fields.join("&"));
  }
  searchUrl(href, detail) {
    let path = String(href || "").trim();
    if (path.startsWith("?") && !detail) path = "/search.html" + path;
    if (path.startsWith("https://") || path.startsWith("//")) {
      const absolute = path.startsWith("//") ? "https:" + path : path;
      if (!absolute.startsWith(this.baseUrl + "/")) return null;
      path = absolute.slice(this.baseUrl.length);
    } else if (!path.startsWith("/")) {
      path = "/" + path;
    }
    const valid = detail
      ? /^\/detail\/\d+\.html(?:\?[^#]*)?$/.test(path)
      : /^\/search\.html\?[^#]+$/.test(path) ||
        /^\/search\/[^\s/?#\\]+_[1-9]\d*\.html$/.test(path);
    return valid ? this.baseUrl + path : null;
  }

  async runSearch(keyword, next) {
    let httpClient = this.searchHttpClient;
    const appVersion = typeof APP === "undefined" ? "" : String(APP.version || "");
    const [major, minor, patch] = appVersion.split(".").map(part => parseInt(part, 10));
    const canSwitchClient = major > 1 || (major === 1 && (minor > 6 || (minor === 6 && patch >= 3)));
    for (let attempt = 0; ; attempt++) {
      const url = this.baseUrl + "/search.html";
      const headers = { ...this.pageHeaders(), Referer: url };
      if (httpClient) headers.http_client = httpClient;
      try {
        let response;
        let responseUrl = next || url;
        if (next == null) {
          await this.unlockSearch(headers);
          response = await Network.post(url, {
            ...headers, "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
          }, "searchkey=" + encodeURIComponent(keyword));
        } else {
          response = await Network.get(next, { ...headers, "cache-time": "no" });
        }

        for (let verification = 0; ; verification++) {
          if ([301, 302, 303, 307, 308].includes(response.status)) {
            const loc = response.headers?.location || response.headers?.Location;
            const target = this.searchUrl(loc, true) || this.searchUrl(loc, false);
            if (target) {
              response = await Network.get(target, { ...headers, "cache-time": "no" });
              responseUrl = target;
            }
          }
          if (!this.isSearchChallenge(response.body)) break;
          if (verification === 2) throw new Error("原站连续两次未通过验证码，请重试搜索");
          response = await this.submitSearchCode(response.body, responseUrl, headers, verification > 0);
        }

        const body = this.checkSearchResponse(response, "搜索请求");
        if (!/<\/html\s*>/i.test(body)) throw new Error("搜索网页传输不完整");
        const result = this.parseSearchResults(body, next);
        this.searchHttpClient = httpClient;
        return result;
      } catch (error) {
        const message = error?.message || String(error);
        const transportFailure = /tls handshake|HandshakeException|terminated during handshake|UnexpectedEof|connection reset|ECONNRESET/i.test(message)
          && !/certificat|证书/i.test(message);
        if (attempt !== 0 || !canSwitchClient || !transportFailure) {
          if (transportFailure) throw new Error("搜索连接在 HTTPS 握手阶段中断，请检查当前网络后重试");
          throw new Error("搜索加载失败，" + message);
        }
        httpClient = httpClient ? "" : "dart:io";
      }
    }
  }

  parseSearchResults(body, currentPage) {
    const doc = new HtmlDocument(body);
    try {
      const title = doc.querySelector("head title")?.text || "";
      if (!/(?:搜索|搜尋|搜寻)[\s　]*(?:結果|结果)/.test(title)) {
        const single = this.parseSingleDetail(body);
        if (single) return { comics: [single], next: null };
        throw new Error("原站未返回搜索结果页，请稍后重试");
      }
      const comics = this.checkedBookList(body);
      const href = doc.querySelector(".pagelink a.next")?.attributes.href;
      const next = this.searchUrl(href, false);
      return { comics, next: comics.length && next !== currentPage ? next : null };
    } finally {
      doc.dispose();
    }
  }

  search = {
    loadNext: async (keyword, options, next) => {
      const kw = String(keyword == null ? "" : keyword).trim();
      if (!kw) return { comics: [], next: null };
      const nextUrl = next == null ? null : this.searchUrl(next, false);
      if (next != null && !nextUrl) {
        throw new Error("原站搜索分页链接无效");
      }

      // 搜索表单的会话 cookie 由同一源共用，准备和提交须按顺序执行。
      const task = this.searchQueue.then(async () => {
        if (nextUrl) return this.runSearch(kw, nextUrl);
        const variants = this.searchVariants(kw);
        const first = await this.runSearch(variants[0], null);
        if (first.comics.length || variants.length === 1) return first;
        await new Promise(resolve => setTimeout(resolve, 6000));
        return this.runSearch(variants[1], null);
      });
      this.searchQueue = task.catch(() => {});
      return task;
    },
    optionList: [],
    enableTagsSuggestions: false,
  };

  // 站点搜索对含全角符号的书名经常直接搜不到：实测「K－ON！輕音部」→ 0 条，
  // 但同一本书用「輕音部」→ 2 条；「ONE PIECE ～海賊王～」和「海賊王」则都能搜到。
  // 所以只要查询里带符号（全角标点/破折号等）且含中日文，就**先拿中日文片段去搜**，


  enqueueImage(task) {
      const next = this._imageQueue.then(task, task);
      this._imageQueue = next.then(function() {}, function() {});
      return next;
    }

  async fetchImageSerial(url, headers) {
    const candidates = this.imageCandidates(url);
    const avifSetting = this.loadSetting("avifConvert");
    const avifEnabled = !(avifSetting === false || String(avifSetting) === "false");
    const proxy = avifEnabled
      ? String(this.loadSetting("avifProxyUrl") || "").trim().replace(/\/+$/, "")
      : "";
    const publicProxy = avifEnabled && (this.loadSetting("publicImageProxy") === true || String(this.loadSetting("publicImageProxy")) === "true");
    const publicProxy2 = avifEnabled && (this.loadSetting("publicImageProxy2") === true || String(this.loadSetting("publicImageProxy2")) === "true");
    if (publicProxy2) {
      candidates.unshift("https://api.bysages.com/img/w_1600,f_webp/" + String(url || ""));
    }
    if (publicProxy) {
      const raw = String(url || "");
      const base = raw.replace(/\?.*$/, "");
      const stem = base.replace(/\.(avif|webp|jpe?g|png)$/i, "");
      const avifUrl = stem + ".avif" + (raw.indexOf("?") !== -1 ? "?v=164" : "");
      candidates.unshift("https://images.weserv.nl/?url=" + encodeURIComponent(avifUrl) + "&output=webp");
      candidates.unshift("https://wsrv.nl/?url=" + encodeURIComponent(avifUrl) + "&output=webp");
    }
    const imgHeaders = Object.assign({}, headers, {
      "Accept": "image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8",
    });
    return await this.enqueueImage(async function() {
      if (proxy) {
        try {
          const res = await Network.fetchBytes("GET", url, imgHeaders);
          if (res && res.status === 200 && res.body) {
            const b64 = bytesToBase64(res.body);
            const conv = await Network.post(proxy + "/convert", { "Content-Type": "text/plain;charset=utf-8" }, b64);
            if (conv && conv.status === 200 && conv.body) {
              const out = base64ToBytes(conv.body);
              const f = BiliManga.imageFormat(out);
              if (f === "jpeg" || f === "png" || f === "gif" || f === "webp") {
                return out;
              }
            }
          }
        } catch (e) {}
      }
      let last = "";
      for (const candidate of candidates) {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const res = await Network.fetchBytes("GET", candidate, imgHeaders);
            if (res && res.body && (res.status === undefined || res.status === 200)) {
              const format = BiliManga.imageFormat(res.body);
              if (format === "jpeg" || format === "png" || format === "gif" || format === "webp") {
                return res.body;
              }
              if (format === "avif") {
                // 新版 Venera / 支持 AVIF 解码的客户端可以直接显示原始 AVIF。
                // 本地转换失败时回退到它，避免一直报“图床只返回 AVIF”。
                return res.body;
              }
              last = "返回格式不支持：" + format;
              break;
            }
            last = "HTTP " + (res && res.status);
            if (res && res.status === 404) break;
          } catch (e) {
            last = e && e.message ? e.message : String(e);
            if (String(last).indexOf("404") !== -1) break;
          }
          await new Promise(function(resolve) {
            setTimeout(resolve, 800 * Math.pow(2, attempt) + Math.floor(Math.random() * 400));
          });
        }
      }
      if (last === "AVIF") {
        throw "图床只返回 AVIF，当前 Venera 无法解码该格式。";
      }
      throw "图片加载失败（可能被站点限流）：" + last;
    });
  }

  parseCatalog(html, comicId) {
    const doc = new HtmlDocument(html);
    try {
      const catalog = doc.getElementById("volumes") || doc.getElementById("catelogX") || doc;
      const chapters = new Map();
      const titleCounts = new Map();
      for (const link of catalog.querySelectorAll('li.chapter-li a[href*="/read/"]')) {
        const href = link.attributes.href || "";
        const match = href.match(/^(?:(?:https:)?\/\/(?:www\.)?bilimanga\.net)?\/read\/(\d+)\/(\d+)\.html(?:[?#].*)?$/i);
        const title = link.text.trim();
        if (!match || match[1] !== String(comicId) || !title || chapters.has(match[2])) continue;
        chapters.set(match[2], { title, link });
        titleCounts.set(title, (titleCounts.get(title) || 0) + 1);
      }

      // Retain the website's order for volumes, installments and extras.
      // Keep the original chapter IDs so saved reading positions still resolve.
      return new Map(Array.from(chapters, ([id, { title, link }]) => {
        if (titleCounts.get(title) === 1) return [id, title];
        for (let node = link.parent; node; node = node.parent) {
          if (!node.classNames.includes("catalog-volume")) continue;
          const volume = node.querySelector(".chapter-bar h3")?.text.trim();
          if (volume) return [id, volume + " · " + title];
          break;
        }
        return [id, title];
      }));
    } finally {
      doc.dispose();
    }
  }

  parseChapterImages(html, comicId, epId) {
    const doc = new HtmlDocument(html);
    try {
      const content = doc.getElementById("acontentz");
      if (!content) return [];
      const readerImages = content.querySelectorAll("img.imagecontent");
      const nodes = readerImages.length ? readerImages : content.querySelectorAll("img");
      const images = [];
      const seen = new Set();
      for (const image of nodes) {
        const attributes = image.attributes;
        for (const value of [attributes["data-src"], attributes.src]) {
          const src = String(value || "").trim().replace(/^\/\//, "https://");
          const host = /^https?:\/\/(?:[a-z0-9-]+\.)*motiezw\.com\//i.exec(src);
          if (!host) continue;
          const file = src.slice(host[0].length).match(/^(\d+)\/(\d+)\/(\d+)\/(\d+)\.avif(?:[?#].*)?$/i);
          if (file && (file[2] !== String(comicId) || file[3] !== String(epId))) continue;
          if (!seen.has(src)) {
            seen.add(src);
            images.push({src, series: file?.[1], index: file ? Number(file[4]) : null});
          }
          break;
        }
      }

      const urls = images.map(image => image.src);
      const fixedPages = 5;
      if (urls.length <= fixedPages + 1 || !readerImages.length) return urls;

      const first = images[0];
      const alreadyOrdered = first.series !== undefined && Number.isSafeInteger(first.index) &&
        images.every((image, i) => image.series === first.series && image.index === first.index + i);
      if (alreadyOrdered) return urls; // Older reader responses can already be in reading order.

      const params = doc.querySelectorAll("script:not([src])")
        .map(script => script.text.match(/\bReadParams\s*=\s*\{([^}]+)\}/)?.[1])
        .find(Boolean);
      const chapter = params?.match(/\bchapterid\s*:\s*['"](\d+)['"]/)?.[1];
      const seed = Number(chapter);
      if (chapter !== String(epId) || !Number.isSafeInteger(seed)) return urls;

      // 还原站点阅读顺序：前 5 张固定，其余按站点算法洗牌。
      // 站点真实算法在混淆过的 chapterlog.js 里：种子 = chapterid * 689 + 149，
      // 之后是 Fisher-Yates（乘数 9302、加数 49397、模 233280）。
      // 旧版本误用了 ((seed % 233280) * 533 + 373) % 233280，种子算错，导致第 6 张起顺序全乱。
      const order = urls.slice(fixedPages).map((_, index) => index);
      let state = seed * 689 + 149;
      for (let i = order.length - 1; i > 0; i--) {
        state = (state * 9302 + 49397) % 233280;
        const j = Math.floor(state * (i + 1) / 233280);
        [order[i], order[j]] = [order[j], order[i]];
      }
      const result = urls.slice();
      for (const [domIndex, readerIndex] of order.entries()) {
        result[fixedPages + readerIndex] = urls[fixedPages + domIndex];
      }
      return result;
    } finally {
      doc.dispose();
    }
  }

  // 单本漫画

  comic = {
    idMatch: "^\\d+$",
    getShareLink: function(id) {
      return "https://www.bilimanga.net/detail/" + id + ".html";
    },

    loadInfo: async function(id) {
      let detail = await this.fetchBody("detail", this.baseUrl + "/detail/" + id + ".html");
      let doc = new HtmlDocument(detail);

      let title = "";
      let titleEl = doc.querySelector(".book-title");
      if (titleEl) title = titleEl.text.trim();

      let cover = "";
      let coverImg = doc.querySelector("img.book-cover") || doc.querySelector(".module-item-cover img") || doc.querySelector("#bookDetailWrapper img.book-cover");
      if (coverImg) cover = coverImg.attributes["data-src"] || coverImg.attributes["src"] || "";
      if (!cover) {
        let og = doc.querySelector('meta[property="og:image"]');
        if (og) cover = og.attributes["content"] || "";
      }
      cover = this._abs(cover);

      let authors = [];
      for (let a of doc.querySelectorAll(".authorname a, .illname a")) {
        let t = a.text ? a.text.trim() : "";
        if (t && authors.indexOf(t) === -1) authors.push(t);
      }

      let tags = [];
      for (let a of doc.querySelectorAll(".tag-small-group.origin-left a.tag-small")) {
        let t = a.text ? a.text.trim() : "";
        if (t) tags.push(t);
      }

      let description = "";
      let summary = doc.querySelector("#bookSummary content");
      if (summary) description = summary.text.trim();
      doc.dispose();

      let catalog = await this.fetchBody("catalog", this.baseUrl + "/read/" + id + "/catalog");
      const chapters = this.parseCatalog(catalog, id);

      if (chapters.size === 0) throw "未解析到章節列表";

      let tagMap = {};
      if (authors.length) tagMap["作者"] = authors;
      if (tags.length) tagMap["標籤"] = tags;

      return new ComicDetails({
        title: title || id,
        cover: cover,
        description: description,
        tags: tagMap,
        chapters: chapters,
        url: "https://www.bilimanga.net/detail/" + id + ".html",
      });
    }.bind(this),

    loadEp: async function(comicId, epId) {
      // 章节页必须拿最新的：Venera 默认会缓存 2 小时内的 GET 响应（小于 1MB），
      // 旧页面里的图片地址可能已经失效（第一页换图后就会 404），所以这里强制不使用缓存。
      const headers = Object.assign({}, this.pageHeaders(), { "cache-time": "no" });
      let res = await Network.get(
        this.baseUrl + "/read/" + comicId + "/" + epId + ".html",
        headers
      );
      if (res.status !== 200) throw "章节请求失败: " + res.status;
      let body = res.body;
      let images = this.parseChapterImages(body, comicId, epId);
      if (images.length === 0) throw "未解析到圖片（可能需要移動端環境，或章節為 VIP）";

      const hasAvif = images.some(function(u) { return /\.avif(\?|$)/i.test(u); });
      if (hasAvif) {
        const altHeaders = Object.assign({}, this.pageHeaders(), { "cache-time": "no" });
        const altUrl = "https://www.bilicomic.net/read/" + comicId + "/" + epId + ".html";
        try {
          const altRes = await Network.get(altUrl, altHeaders);
          if (altRes && altRes.status === 200) {
            const altDoc = new HtmlDocument(altRes.body);
            const altContent = altDoc.querySelector("#acontentz") || altDoc;
            const altImages = [];
            for (let img of altContent.querySelectorAll("img")) {
              let src = img.attributes["data-src"] || img.attributes["src"] || "";
              if (!src) continue;
              src = this._abs(src);
              if (src.indexOf("motiezw.com") === -1) continue;
              if (altImages.indexOf(src) === -1) altImages.push(src);
            }
            altDoc.dispose();
            const hasNonAvif = altImages.some(function(u) { return /\.(jpe?g|png|webp)(\?|$)/i.test(u); });
            if (hasNonAvif) images = altImages;
          }
        } catch (e) {}
      }

      const CACHE_BUST = "v=166";
      const trigger = this.baseUrl + "/themes/mobile/images/book-cover-no.svg";
      let busted = [];
      for (let i = 0; i < images.length; i++) {
        const src = images[i];
        const real = src + (src.indexOf("?") === -1 ? "?" : "&") + CACHE_BUST;
        busted.push(trigger + "?v=166&i=" + i + "#bilimanga-img=" + encodeURIComponent(real));
      }
      return { images: busted };
    }.bind(this),

    onImageLoad: function(url, comicId, epId) {
      const referer = comicId && epId ? this.baseUrl + "/read/" + comicId + "/" + epId + ".html" : this.baseUrl + "/";
      const profiles = this.imageHeaderProfiles(referer);
      const marker = /#bilimanga-img=(.+)$/.exec(String(url || ""));
      const realUrl = marker ? decodeURIComponent(marker[1]) : String(url || "");
      const targetUrl = IMG_PROXY_TEMPLATE ? IMG_PROXY_TEMPLATE.split("{url}").join(encodeURIComponent(realUrl)) : realUrl;
      const headers = profiles[0];
      const source = this;
      const nativeAvif = this.loadSetting("nativeAvif") === true || String(this.loadSetting("nativeAvif")) === "true";
      if (nativeAvif) {
        const buildNative = function(i) {
          const h = profiles[i < profiles.length ? i : profiles.length - 1];
          return {
            url: targetUrl,
            method: "GET",
            headers: h,
            onResponse: function(buffer) { return BiliManga.validateImageBytes(buffer); },
            onLoadFailed: function() {
              return i + 1 < profiles.length ? buildNative(i + 1) : null;
            },
          };
        };
        return buildNative(0);
      }
      const trigger = this.baseUrl + "/themes/mobile/images/book-cover-no.svg";
      const build = function(attempt) {
        return {
          url: trigger,
          method: "GET",
          headers: headers,
          onResponse: async function() {
            return await source.fetchImageSerial(targetUrl, headers);
          },
          onLoadFailed: function() {
            if (attempt >= 1) return null;
            return new Promise(function(resolve) {
              setTimeout(function() {
                resolve(build(attempt + 1));
              }, 1200);
            });
          },
        };
      };
      return build(0);
    }.bind(this),

    onThumbnailLoad: function(url) {
      const headers = this.imageHeaderProfiles("https://www.bilimanga.net/")[0];
      return {
        url: IMG_PROXY_TEMPLATE ? IMG_PROXY_TEMPLATE.split("{url}").join(encodeURIComponent(url)) : url,
        headers: headers,
      };
    }.bind(this),

    link: {
      domains: ["bilimanga.net", "www.bilimanga.net"],
      linkToId: function(url) {
        let m = url.match(/\/detail\/(\d+)\.html/);
        if (m) return m[1];
        m = url.match(/\/read\/(\d+)\/\d+\.html/);
        return m ? m[1] : null;
      },
    },
  };
}