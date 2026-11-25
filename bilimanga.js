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

class BiliManga extends ComicSource {
  name = "哔哩漫画";
  key = "bilimanga";
  version = "2.2.1"; // 2.1.0 验证码图片；2.2.0 搜索加速+0结果提示；2.2.1 章节页禁用旧缓存/图片URL规范化
  minAppVersion = "1.6.0";

  url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/bilimanga.js";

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
  // 彻底移除了 account 登录属性
  // ============================================================

  async fetchBody(label, url) {
    let res = await Network.get(url, this.pageHeaders());
    if (res.status !== 200) throw label + " 请求失败: " + res.status;
    return res.body;
  }

  _abs(url) {
    if (!url) return "";
    let s = String(url);
    if (s.startsWith("//")) return "https:" + s;
    if (s.startsWith("/")) return "https://www.bilimanga.net" + s;
    if (!/^https?:/i.test(s)) return "https://www.bilimanga.net/" + s;
    return s;
  }

  searchVariants(kw) {
    const out = [kw];
    const cjk = (kw.match(/[\u3400-\u9fff\u3040-\u30ff]{2,}/g) || []).sort(function(a, b) { return b.length - a.length; })[0];
    const noisy = /[^\w\u3400-\u9fff\u3040-\u30ff]/.test(kw);
    if (noisy && cjk) return [cjk, kw];
    return out;
  }

  // ============================================================
  // 验证码处理
  // ============================================================

  async fetchCaptchaImage(url) {
    const headers = {
      "User-Agent": this.mobileUA(),
      "Accept": "image/avif,image/webp,image/apng,image/png,image/*,*/*;q=0.8",
      "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
      "Referer": this.baseUrl + "/search.html",
    };
    for (let i = 0; i < 2; i++) {
      try {
        const res = await Network.fetchBytes("GET", url, headers);
        if (res && res.status === 200) {
          const image = prepareCaptchaImage(res.body);
          if (image) return image;
        }
      } catch (e) {}
      try { await new Promise(function(r) { setTimeout(r, 500); }); } catch (e) {}
    }
    return null;
  }

  async handleSearchCaptcha(html, keyword) {
    let challenge = "";
    let imgUrl = "";

    const updateChallenge = function(h) {
      const cm = /name="search_challenge"\s+value="([^"]+)"/.exec(h);
      if (cm) {
        challenge = cm[1];
        imgUrl = "https://www.bilimanga.net/checkcode.php?scope=search&module=cartoon&id=" + challenge;
        return true;
      }
      return false;
    };

    if (!updateChallenge(html)) return null;

    for (let i = 0; i < 3; i++) {
      const image = await this.fetchCaptchaImage(imgUrl);
      if (!image) return null;

      let code = null;
      try {
        // Venera 的签名是 (title, validator, image)，image 可以是 ArrayBuffer；
        // 不能传说明文字，也不存在第 4 个参数。
        code = await UI.showInputDialog(
          "搜索验证码（4位字符）",
          function(text) {
            return (text && text.trim().length === 4) ? null : "请输入图片中的4位验证码";
          },
          image
        );
      } catch (e) {
        return null;
      }

      if (!code || !code.trim()) return null;

      const data =
        "searchkey=" + encodeURIComponent(keyword) +
        "&searchtype=all" +
        "&search_challenge=" + encodeURIComponent(challenge) +
        "&search_code=" + encodeURIComponent(code.trim());

      try {
        const res = await Network.post(
          this.baseUrl + "/search.html",
          Object.assign({}, this.pageHeaders(), {
            "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
          }),
          data
        );

        if (res.status === 200 && res.body) {
          const body = String(res.body);
          if (body.indexOf('name="search_challenge"') === -1) {
            return body;
          }
          // 验证码错误会返回新的 challenge，重新取图后再试
          if (!updateChallenge(body)) return null;
        } else {
          return null;
        }
      } catch (e) {
        return null;
      }
    }

    return null;
  }

  async runSearch(q, attempts) {
    const enc = encodeURIComponent(q);

    for (let attempt = 0; attempt < (attempts || 1); attempt++) {
      if (attempt > 0) {
        try { await new Promise(function(r) { setTimeout(r, 1200); }); } catch (e) {}
      }

      try {
        const res = await Network.post(
          this.baseUrl + "/search.html",
          Object.assign({}, this.pageHeaders(), {
            "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
          }),
          "searchkey=" + enc
        );

        if (res.status === 200 && res.body) {
          let body = String(res.body);

          if (
            body.indexOf("搜尋驗證") !== -1 ||
            body.indexOf("search_challenge") !== -1
          ) {
            const verifiedBody = await this.handleSearchCaptcha(body, q);
            if (verifiedBody) {
              body = verifiedBody;
            } else {
              return { captchaRequired: true };
            }
          }

          if (/兩次搜索的間隔|两次搜索的间隔|間隔時間不得少於|间隔时间不得少于/.test(body)) {
            return { limited: true };
          }

          const comics = this.parseBookList(body);
          if (comics.length > 0) {
            return { comics: comics, maxPage: this.extractMaxPage(body, 1) };
          }

          const single = this.parseSingleDetail(body);
          if (single) {
            return { comics: [single], maxPage: 1 };
          }

          if (/搜索結果|搜索结果/.test(body) || /page-finish/.test(body)) {
            let total = null;
            const tm = /共有\s*(\d+)\s*[條条]記[錄录]/.exec(body);
            if (tm) total = parseInt(tm[1]);
            return { comics: [], maxPage: 1, empty: true, total: total };
          }
        }

        const loc = res.headers && (res.headers.location || res.headers.Location);
        if (
          loc &&
          (res.status === 301 || res.status === 302 || res.status === 303 ||
           res.status === 307 || res.status === 308)
        ) {
          const target = /^https?:\/\//.test(loc)
            ? loc
            : this.baseUrl + (loc.charAt(0) === "/" ? loc : "/" + loc);
          const detail = await Network.get(target, this.pageHeaders());
          const single = detail && detail.status === 200
            ? this.parseSingleDetail(detail.body)
            : null;
          if (single) return { comics: [single], maxPage: 1 };
        }
      } catch (e) {}
    }

    return null;
  }

  parseSingleDetail(body) {
    const html = String(body || "");
    if (!/<img[^>]*class="book-cover"(?:\s|>|")[^>]*>/.test(html)) {
      return null;
    }

    let id = "";
    const share = /id="shareurl"[^>]*value="([^"]+)"/.exec(html);
    if (share) {
      const m = /(\d+)-/.exec(share[1]);
      if (m) id = m[1];
    }
    if (!id) {
      const m = /\/read\/(\d+)\/catalog/.exec(html);
      if (m) id = m[1];
    }
    if (!id) {
      const m = /\/detail\/(\d+)\.html/.exec(html);
      if (m) id = m[1];
    }
    if (!id) return null;

    let title = "";
    const h1 = /<h1[^>]*>([\s\S]{1,120}?)<\/h1>/.exec(html);
    if (h1) title = h1[1].replace(/<[^>]+>/g, "").trim();
    if (!title) {
      const bt = /<h4[^>]*class="book-title"[^>]*>([\s\S]{1,120}?)<\/h4>/.exec(html);
      if (bt) title = bt[1].replace(/<[^>]+>/g, "").trim();
    }

    let cover = "";
    const cv =
      /<img[^>]*class="book-cover"[^>]*src="([^"]+)"/.exec(html) ||
      /<img[^>]*src="([^"]+)"[^>]*class="book-cover"/.exec(html);
    if (cv) cover = cv[1];

    return new Comic({ id: id, title: title || id, cover: cover, subTitle: "" });
  }

  parseBookLi(el) {
    if (!el) return null;
    let a = el.querySelector('a[href*="/detail/"]') || el.querySelector("a[href]");
    if (!a) return null;
    let href = a.attributes["href"] || "";
    let m = href.match(/\/detail\/(\d+)\.html/);
    if (!m) return null;
    let id = m[1];

    let img = el.querySelector("img");
    let cover = img
      ? this._abs(img.attributes["data-src"] || img.attributes["src"] || "")
      : "";

    let title = "";
    let titleEl = el.querySelector(".book-title");
    if (titleEl) title = titleEl.text.trim();
    if (!title && img) title = img.attributes["alt"] || "";
    if (!title) title = id;

    let subTitle = "";
    let authorEl = el.querySelector(".book-author");
    if (authorEl) subTitle = authorEl.text.trim();

    return new Comic({ id: id, title: title, subTitle: subTitle, cover: cover });
  }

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

  extractMaxPage(html, fallback) {
    const pager = /第\s*\d+\s*\/\s*(\d+)\s*页/.exec(String(html || ""));
    if (pager) {
      const n = parseInt(pager[1]);
      if (!isNaN(n) && n >= 1) return n;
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
        let parts = [];
        await Promise.all(
          ranks.map(async function(r) {
            try {
              let body = await this.fetchBody("top-" + r.key, this.baseUrl + "/top/" + r.key + "/1.html");
              parts.push({ title: r.title, comics: this.parseBookList(body), viewMore: "" });
            } catch (e) {
              parts.push({ title: r.title, comics: [], viewMore: "" });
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

  search = {
    load: async function(keyword, options, page) {
      const kw = String(keyword == null ? "" : keyword).trim();
      if (!kw) return { comics: [], maxPage: 1 };

      const variants = this.searchVariants(kw);
      let gotEmptyResult = false;
      let emptyTotal = null;
      let gotLimited = false;
      let gotCaptcha = false;

      for (let i = 0; i < variants.length; i++) {
        if (i > 0) {
          try { await new Promise(function(r) { setTimeout(r, 6000); }); } catch (e) {}
        }

        const r = await this.runSearch(variants[i], 1);

        if (r && r.comics && r.comics.length > 0) return r;
        if (r && r.empty) {
          gotEmptyResult = true;
          if (r.total !== null && r.total !== undefined) emptyTotal = r.total;
        }
        if (r && r.captchaRequired) gotCaptcha = true;
        if (r && r.limited) {
          gotLimited = true;
          break;
        }
      }

      if (gotLimited) throw "搜索过于频繁，请等 5~10 秒后再试。";
      if (gotCaptcha) throw "搜索验证码未通过。若反复失败，可在浏览器搜索漫画后复制详情链接到 Venera 解析。";
      if (gotEmptyResult) {
        const suffix = emptyTotal !== null ? "（站内共有 " + emptyTotal + " 条记录）" : "";
        throw "未搜到「" + kw + "」相关漫画" + suffix + "。可缩短关键词、换用简体/繁体再试，或在浏览器搜索后复制链接到 Venera 解析。";
      }
      throw "搜索未通过源站校验，建议复制漫画详情链接到 Venera 解析。";
    }.bind(this),
    optionList: [],
    enableTagsSuggestions: false,
  };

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

      let chapters = new Map();
      let catalog = await this.fetchBody("catalog", this.baseUrl + "/read/" + id + "/catalog");
      let cdoc = new HtmlDocument(catalog);
      for (let a of cdoc.querySelectorAll('li.chapter-li a[href*="/read/"]')) {
        let href = a.attributes["href"] || "";
        let m = href.match(/\/read\/\d+\/(\d+)\.html/);
        if (!m) continue;
        let chTitle = a.text ? a.text.trim() : "";
        if (!chTitle) continue;
        chapters.set(m[1], chTitle);
      }
      cdoc.dispose();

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
      let doc = new HtmlDocument(body);
      let images = [];
      let content = doc.querySelector("#acontentz") || doc;
      for (let img of content.querySelectorAll("img")) {
        let src = img.attributes["data-src"] || img.attributes["src"] || "";
        if (!src) continue;
        src = this._abs(src);
        if (src.indexOf("motiezw.com") === -1) continue;
        if (images.indexOf(src) === -1) images.push(src);
      }
      doc.dispose();
      if (images.length === 0) throw "未解析到圖片（可能需要移動端環境，或章節為 VIP）";

      const CACHE_BUST = "v=164";
      let busted = [];
      for (let src of images) {
        busted.push(src + (src.indexOf("?") === -1 ? "?" : "&") + CACHE_BUST);
      }
      return { images: busted };
    }.bind(this),

    onImageLoad: function(url, comicId, epId) {
      const referer = comicId && epId ? this.baseUrl + "/read/" + comicId + "/" + epId + ".html" : this.baseUrl + "/";
      const profiles = this.imageHeaderProfiles(referer);
      const targetUrl = IMG_PROXY_TEMPLATE ? IMG_PROXY_TEMPLATE.split("{url}").join(encodeURIComponent(url)) : url;
      const validate = function(buffer) { return BiliManga.validateImageBytes(buffer); };
      const build = function(i) {
        const headers = profiles[i < profiles.length ? i : profiles.length - 1];
        return {
          url: targetUrl,
          method: "GET",
          headers: headers,
          onResponse: function(buffer) { return validate(buffer); },
          onLoadFailed: function() { return build(i + 1); },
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