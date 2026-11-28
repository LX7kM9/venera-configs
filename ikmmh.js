/**
 * 爱看漫（ikmmh）Venera 漫画源 v3.0.2（合并版）
 *
 * 基线：LX7kM9/venera-configs 的 ikmmh.js 3.0.1，保留「复制详情链接」「链接解析跳转」「收藏态」。
 * 合并 handahao666-boop/venera_comic_source 的 ikmmh_v2 3.0.1 中针对站点改版的修复：
 *  - 探索页按 div.mult 分区 + li.card 卡片解析，保留旧版 module-* 结构兜底；
 *  - 详情页优先从 a.comic-chapter-link 取章节，章节接口仅作兜底；
 *  - 详情标题/封面/简介/作者/更新/标签/推荐同时兼容新旧两套选择器；
 *  - 章节图片分页先取 total 再最多 4 并发，接口不给 total 时退回串行探测；
 *  - 403 地区封锁提示补充简繁中文关键词；
 *  - 相对图片地址正则排除 ">"，避免把标签尾巴吃进 URL；
 *  - 更新地址修正为 LX7kM9/venera-configs（原 VeneraX-configs 返回 404）。
 */

/** @type {import('./_venera_.js')} */
 
function getValidatorCookie(htmlString) {
  // 兼容站点校验页中单引号、双引号以及十六进制/Unicode 转义。
  const cookieRegex = /document\.cookie\s*=\s*(["'])([\s\S]*?)\1/;
  const match = htmlString.match(cookieRegex);
 
  if (!match) {
    return null; // 没有找到 cookie 设置语句
  }

  const cookieSetting = match[2]
    .replace(/\\x([0-9a-f]{2})/gi, (_, value) =>
      String.fromCharCode(parseInt(value, 16))
    )
    .replace(/\\u([0-9a-f]{4})/gi, (_, value) =>
      String.fromCharCode(parseInt(value, 16))
    )
    .replace(/\\([\\"'])/g, "$1");
  const cookies = cookieSetting.split(';');
  if (cookies.length === 0) {
    return null
  }
  const nameValuePart = cookies[0].trim();
  const equalsIndex = nameValuePart.indexOf('=');
  if (equalsIndex <= 0) {
    return null;
  }

  const name = nameValuePart.substring(0, equalsIndex);
  const value = nameValuePart.substring(equalsIndex + 1);

  const domain = Ikm.baseUrl.replace(/^https?:\/\//i, "").split("/")[0];
  return new Cookie({ name, value, domain })
}

async function validatorGet(url, headers) {
  let res = await Network.get(url, headers);
  // Venera Network 层对 timeout/断连不抛异常而是返回 {error}，这里先做有限重试。
  for (let retry = 0; retry < 2 && isTransientError(res); retry++) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    res = await Network.get(url, headers);
  }
  assertSiteAccessible(res, url);
  // 校验 Cookie 生效后重试；最多两次，避免校验页异常时无限循环。
  for (let retry = 0; retry < 2 && needPassValidator(res.body); retry++) {
    res = await Network.get(url, headers);
    assertSiteAccessible(res, url);
  }
  return res;
}

async function validatorPost(url, headers, body) {
  let res = await Network.post(url, headers, body);
  for (let retry = 0; retry < 2 && isTransientError(res); retry++) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    res = await Network.post(url, headers, body);
  }
  assertSiteAccessible(res, url);
  for (let retry = 0; retry < 2 && needPassValidator(res.body); retry++) {
    res = await Network.post(url, headers, body);
    assertSiteAccessible(res, url);
  }
  return res;
}

function assertSiteAccessible(res, url) {
  if (res && res.error) {
    throw new Error(`爱看漫网络请求失败：${String(res.error).slice(0, 160)} 地址：${url}`);
  }
  const body = String(res.body || "");
  if (
    Number(res.status) === 403 &&
    /the\s+region\s+has\s+been\s+denied|当前区域禁止访问|當前區域禁止訪問|当前地区禁止访问|當前地區禁止訪問|地区限制|地區限制/i.test(body)
  ) {
    throw new Error(
      `爱看漫拒绝了当前网络出口的地区访问（403）。请先用同一网络在浏览器打开原站确认能否访问；若原站能打开，请在漫画源设置里填写本机可直接访问的官方域名。地址：${url}`
    );
  }
  if (Number(res.status) === 403) {
    throw new Error(`爱看漫反爬校验未通过（403）：${url}`);
  }
  if (res.status && (Number(res.status) < 200 || Number(res.status) >= 400)) {
    throw new Error(`爱看漫请求失败（HTTP ${res.status}）：${url}`);
  }
}

function isTransientError(res) {
  const error = String((res && res.error) || "");
  return /timeout|timed out|connection reset|connection closed|peer closed|broken pipe|unexpected.?eof|network error|aborted|connection refused|unreachable|temporary/i.test(error);
}

function normalizeOptionKey(value, fallback) {
  let raw = String(value === undefined || value === null ? "" : value).trim();
  if (!raw) return String(fallback);
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === "string") raw = parsed.trim();
  } catch (_) {}
  raw = raw.replace(/^['"]|['"]$/g, "").trim();
  return /^\d+$/.test(raw) ? raw : String(fallback);
}

function absoluteUrl(url, baseUrl = Ikm.baseUrl) {
  if (!url) return "";
  let value = String(url)
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .replace(/&amp;/gi, "&")
    .replace(/&#x2f;|&#47;/gi, "/")
    .replace(/\\u002f|\\x2f/gi, "/")
    .replace(/\\\//g, "/");
  if (!value || value.startsWith("data:") || value.startsWith("blob:")) {
    return "";
  }
  if (value.startsWith("//")) return `https:${value}`;
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("/")) return `${Ikm.baseUrl}${value}`;
  const base = String(baseUrl || Ikm.baseUrl).split("#")[0].split("?")[0];
  const originMatch = base.match(/^https?:\/\/[^/]+/i);
  const origin = originMatch ? originMatch[0] : Ikm.baseUrl;
  const basePath = base.substring(origin.length, base.lastIndexOf("/") + 1);
  const resolved = [];
  `${basePath}${value}`.split("/").forEach((part) => {
    if (!part || part === ".") return;
    if (part === "..") resolved.pop();
    else resolved.push(part);
  });
  return `${origin}/${resolved.join("/")}`;
}

function parseJsonResponse(res, label) {
  try {
    return JSON.parse(res.body);
  } catch (_) {
    const preview = String(res.body || "").trim().slice(0, 80);
    throw new Error(`${label}返回的不是 JSON：${preview || "空响应"}`);
  }
}

function decodeImageUrl(value) {
  if (!value) return "";
  let url = String(value)
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/\\u([0-9a-f]{4})/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .replace(/\\x([0-9a-f]{2})/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .replace(/\\\//g, "/");
  if (/%[0-9a-f]{2}/i.test(url)) {
    try {
      url = decodeURIComponent(url);
    } catch (_) {}
  }
  return url;
}

function isBlockedImage(url) {
  if (!url) return true;
  const lower = decodeImageUrl(url).toLowerCase();
  if (!/\.(?:jpe?g|png|webp|gif)(?:[?#].*)?$/i.test(lower)) return true;
  if (/\/cover\/|\/bl\.gif(?:[?#].*)?$/.test(lower)) return true;
  return /(?:^|[._/-])(logo|loading|load|lazy|placeholder|placehold|blank|black|transparent|spacer|pixel|1x1|default|noimage|nopic|notfound|404|error|avatar|icon|banner|ad|qrcode)(?:[._/-]|$)/i.test(lower);
}

function addImageUrl(images, rawUrl, baseUrl) {
  if (String(rawUrl || "").startsWith(CANDIDATE_URL_PREFIX)) {
    if (!images.includes(rawUrl)) images.push(rawUrl);
    return;
  }
  const imageUrl = absoluteUrl(decodeImageUrl(rawUrl), baseUrl);
  if (!isBlockedImage(imageUrl) && !images.includes(imageUrl)) {
    images.push(imageUrl);
  }
}

function addImageFromSrcset(images, rawSrcset, baseUrl) {
  String(rawSrcset || "")
    .split(",")
    .map((item) => item.trim().split(/\s+/)[0])
    .forEach((url) => addImageUrl(images, url, baseUrl));
}

function collectImagesFromElements(document, baseUrl, strictOnly = true) {
  const strictSelectors = [
    ".reader-pic-slot img",
    ".reader-pic-list img",
    ".reader-pic img",
    ".reader-main img",
    ".reader-content img",
    ".chapter-content img",
    ".chapter__content img",
    ".chapter-reader img",
    ".comic-reader img",
    ".comicpage img",
    ".comic-page img",
    ".read-content img",
    ".reader img",
    ".manga-reader img",
    ".mh-content img",
    ".article-content img",
    "#chapter-content img",
    "#readerarea img",
    "#readerArea img",
    "#manga img",
    "div.chapter img",
    "article.chapter img",
    "article img",
  ];
  const fallbackSelectors = [
    "img.lazy",
    "img",
    "amp-img",
    "[data-src]",
    "[data-original]",
  ];
  const selectors = strictOnly
    ? strictSelectors
    : strictSelectors.concat(fallbackSelectors);
  const attrs = [
    "data-original",
    "data-url",
    "data-lazy-src",
    "data-echo",
    "data-cfsrc",
    "data-src",
    "src",
  ];
  const images = [];
  const seenElements = [];
  selectors.forEach((selector) => {
    document.querySelectorAll(selector).forEach((e) => {
      if (seenElements.includes(e)) return;
      seenElements.push(e);
      const nodeAttrs = e.attributes || {};
      attrs.forEach((attr) => addImageUrl(images, nodeAttrs[attr], baseUrl));
      addImageFromSrcset(images, nodeAttrs["data-srcset"], baseUrl);
      addImageFromSrcset(images, nodeAttrs["srcset"], baseUrl);
    });
  });
  return images;
}

function collectImagesFromScripts(html, baseUrl) {
  const images = [];
  const text = decodeImageUrl(html);
  const readerBlockPattern =
    /(?:chapter|reader|read|pages?|pics?|images?|imgs?|manga|comic)[\w$-]{0,40}\s*[:=]\s*(\[[\s\S]{0,20000}?\])/gi;
  let blockMatch;
  while ((blockMatch = readerBlockPattern.exec(text)) !== null) {
    const block = blockMatch[1];
    const imagePattern =
      /(?:https?:)?\/{2}[^"'\s<>,\]]+?\.(?:jpe?g|png|webp|gif)(?:\?[^"'\s<>,\]]*)?|\/[^"'\s<>,\]]+?\.(?:jpe?g|png|webp|gif)(?:\?[^"'\s<>,\]]*)?/gi;
    (block.match(imagePattern) || []).forEach((url) =>
      addImageUrl(images, url, baseUrl)
    );
  }

  const quotedPattern =
    /(?:chapter|reader|read|pages?|pics?|images?|imgs?|manga|comic)[\w$-]{0,40}\s*[:=]\s*["']((?:\\.|[^"'\\])*?\.(?:jpe?g|png|webp|gif)(?:\?[^"'\\]*)?)["']/gi;
  let match;
  while ((match = quotedPattern.exec(text)) !== null) {
    addImageUrl(images, match[1], baseUrl);
  }
  return images;
}

function collectImagesFromText(text, baseUrl) {
  const images = [];
  const decoded = decodeImageUrl(text);
  const lineImagePattern =
    /(?:https?:)?\/{2}[^\r\n"'<>,\]]+?\.(?:jpe?g|png|webp|gif)(?:\?[^"'<>,\]\s]*)?/gi;
  (decoded.match(lineImagePattern) || []).forEach((url) =>
    addImageUrl(images, url, baseUrl)
  );

  const textWithoutAbsoluteUrls = decoded.replace(lineImagePattern, " ");
  const imagePattern =
    /\/[^/"'\s<>,\]][^"'\s<>,\]]*?\.(?:jpe?g|png|webp|gif)(?:\?[^"'\s<>,\]]*)?/gi;
  (textWithoutAbsoluteUrls.match(imagePattern) || []).forEach((url) =>
    addImageUrl(images, url, baseUrl)
  );
  return images;
}

function collectImagesFromAny(value, baseUrl) {
  const images = [];
  const visit = (item) => {
    if (item == null) return;
    if (typeof item === "string") {
      collectImagesFromText(item, baseUrl).forEach((url) =>
        addImageUrl(images, url, baseUrl)
      );
      return;
    }
    if (Array.isArray(item)) {
      item.forEach(visit);
      return;
    }
    if (typeof item === "object") {
      Object.keys(item).forEach((key) => visit(item[key]));
    }
  };
  visit(value);
  return images;
}

function extractReadConfig(html) {
  const match = String(html || "").match(/\bread\s*=\s*\{([\s\S]*?)\}\s*;?/);
  if (!match) return null;
  const config = {};
  const body = match[1];
  const itemPattern =
    /([a-zA-Z_$][\w$]*)\s*:\s*'([^']*)'|([a-zA-Z_$][\w$]*)\s*:\s*([0-9.]+)/g;
  let item;
  while ((item = itemPattern.exec(body)) !== null) {
    const key = item[1] || item[3];
    const value = item[2] != null ? item[2] : item[4];
    config[key] = value;
  }
  return config.aid && (config.apiCid || config.cid)
    ? config
    : null;
}

function readConfigFromChapterUrl(epId) {
  const match = String(epId || "").match(/\/chapter\/(\d+)\/(\d+)(?:\.html)?/i);
  if (!match) return null;
  return {
    aid: match[1],
    cid: match[2],
    apiCid: match[2],
  };
}

function readConfigFromIds(comicId, epId) {
  const fromChapterUrl = readConfigFromChapterUrl(epId);
  if (fromChapterUrl) return fromChapterUrl;

  const comicMatch = String(comicId || "").match(/\/book\/(\d+)\/?|(?:^|[^\d])(\d+)(?:[^\d]|$)/i);
  const epMatch = String(epId || "").match(/(\d+)/);
  const aid = comicMatch ? (comicMatch[1] || comicMatch[2]) : "";
  const cid = epMatch ? epMatch[1] : "";
  return aid && cid
    ? {
        aid,
        cid,
        apiCid: cid,
      }
    : null;
}

function parseReadApiImages(res, epId) {
  const body = String(res.body || "");
  let images = [];
  try {
    const data = JSON.parse(body);
    images = collectImagesFromAny(data, epId);
  } catch (_) {
    images = collectImagesFromText(body, epId);
  }
  return images.filter((url, index, list) => url && list.indexOf(url) === index);
}

function shouldUseReadPicsApi(config) {
  if (!config || !config.cover || !(config.cid || config.apiCid) || !config.aid) {
    return false;
  }
  const cover = String(config.cover || "");
  const isDm5Cover = /\/\d+\/(\d+)\/\1_b\.(?:jpe?g|png|webp)(?:[?#].*)?$/i.test(cover);
  const isOhmanhuaCover = /\/cover\/co\d+\.[a-z0-9]+(?:[?#].*)?$/i.test(cover);
  return !isDm5Cover && !isOhmanhuaCover;
}

function parseReadPicsImages(res, epId) {
  try {
    const data = JSON.parse(String(res.body || "{}"));
    const pics = data && data.data && Array.isArray(data.data.pic)
      ? data.data.pic
      : [];
    const images = [];
    pics.forEach((item) => {
      const pic = item && (item.pic || item.url || item.src);
      if (pic) addImageUrl(images, pic, epId);
    });
    return {
      images,
      total: parseInt(data && data.data && data.data.total, 10) || 0,
      limit: parseInt(data && data.data && data.data.limit, 10) || pics.length || 0,
      ok: parseInt(data && data.code, 10) === 1,
    };
  } catch (_) {
    return { images: [], total: 0, limit: 0, ok: false };
  }
}

async function fetchReadPicsImages(config, epId) {
  if (!shouldUseReadPicsApi(config)) return [];
  const chapterId = config.apiCid || config.cid;
  const expected = parseInt(config.picCount || config.pageCount || config.count || 0, 10) || 0;
  const images = [];
  const defaultLimit = 10;
  const fetchPage = async (offset, limit) => {
    const res = await validatorPost(
      `${Ikm.baseUrl}/api/comic/read/pics`,
      {
        ...Ikm.jsonHead,
        "referer": epId,
      },
      `id=${encodeURIComponent(chapterId)}&aid=${encodeURIComponent(config.aid)}&offset=${offset}&limit=${limit}`
    );
    return parseReadPicsImages(res, epId);
  };

  // 先拉第 1 页：拿到 total 与每页条数，再决定并发拉取还是串行探测
  const first = await fetchPage(0, defaultLimit);
  if (!first.ok || first.images.length === 0) return images;
  first.images.forEach((url) => addImageUrl(images, url, epId));
  const pageSize = first.limit > 0 ? first.limit : first.images.length || defaultLimit;
  const total = first.total > 0 ? first.total : expected;

  if (total > pageSize) {
    // 已知总页数：偏移固定步长，最多 4 个请求并发，结果按页序合并
    const offsets = [];
    for (let off = pageSize; off < total; off += pageSize) offsets.push(off);
    const CONCURRENCY = 4;
    for (let i = 0; i < offsets.length; i += CONCURRENCY) {
      const batch = offsets.slice(i, i + CONCURRENCY);
      const results = await Promise.all(
        batch.map((off) => fetchPage(off, pageSize).catch(() => null))
      );
      results.forEach((parsed) => {
        if (parsed && parsed.ok) {
          parsed.images.forEach((url) => addImageUrl(images, url, epId));
        }
      });
    }
    return images;
  }

  if (total > 0) return images;

  // 接口没给 total（配置里也没有 picCount）：退回串行探测，直到短页或空页，
  // 否则新版「只看 total 就收手」的写法会只拿到第一页 10 张。
  let offset = first.images.length;
  for (let guard = 0; guard < 80; guard++) {
    const parsed = await fetchPage(offset, pageSize);
    if (!parsed.ok || parsed.images.length === 0) break;
    parsed.images.forEach((url) => addImageUrl(images, url, epId));
    offset += parsed.images.length;
    if (parsed.images.length < pageSize) break;
  }
  return images;
}

const CANDIDATE_URL_PREFIX = "ikmmh-candidates:";

function makeCandidateImageUrl(candidates) {
  const urls = candidates.filter((url, index, list) => url && list.indexOf(url) === index);
  if (urls.length <= 1) return urls[0] || "";
  return `${CANDIDATE_URL_PREFIX}${encodeURIComponent(JSON.stringify(urls))}`;
}

function parseCandidateImageUrl(url) {
  const value = String(url || "");
  if (!value.startsWith(CANDIDATE_URL_PREFIX)) {
    return [url];
  }
  try {
    const parsed = JSON.parse(decodeURIComponent(value.slice(CANDIDATE_URL_PREFIX.length)));
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [url];
  } catch (_) {
    return [url];
  }
}

function canBuildImagesFromReadConfig(config) {
  return !!(
    config &&
    config.cover &&
    config.articlename &&
    config.chaptername &&
    config.picCount &&
    config.order
  );
}

function findChapterNameInChapterList(value, cid) {
  const target = String(cid || "");
  let found = "";
  const visit = (item) => {
    if (found || item == null) return;
    if (Array.isArray(item)) {
      item.forEach(visit);
      return;
    }
    if (typeof item === "object") {
      const id = String(item.id || "");
      const url = String(item.url || "");
      if (
        target &&
        (id === target || url.indexOf(`/${target}.html`) >= 0)
      ) {
        found = String(item.name || item.cname || "").trim();
        return;
      }
      Object.keys(item).forEach((key) => visit(item[key]));
    }
  };
  visit(value);
  return found;
}

async function fetchCanonicalChapterName(config, epId) {
  if (!config || !config.aid || !(config.cid || config.apiCid)) return "";
  try {
    const referer = config.url
      ? absoluteUrl(config.url, epId)
      : `${Ikm.baseUrl}/book/${config.aid}/`;
    const res = await validatorGet(
      `${Ikm.baseUrl}/api/comic/zyz/chapterlink?id=${encodeURIComponent(config.aid)}`,
      {
        ...Ikm.jsonHead,
        "referer": referer,
      }
    );
    return findChapterNameInChapterList(
      JSON.parse(String(res.body || "{}")),
      config.cid || config.apiCid
    );
  } catch (_) {
    return "";
  }
}

function buildImagesFromReadConfig(config) {
  if (!config || !config.cover) {
    return [];
  }
  const count = parseInt(config.picCount || config.pageCount || config.count || 80, 10);
  const orderNo = parseInt(config.order, 10);
  if (!Number.isFinite(count) || count <= 0) {
    return [];
  }
  const cover = absoluteUrl(config.cover);

  const dm5CoverMatch = cover.match(/^(https?:\/\/[^/]+\/\d+\/(\d+)\/)\2_b\.(?:jpe?g|png|webp)(?:[?#].*)?$/i);
  if (dm5CoverMatch && (config.cid || config.apiCid)) {
    const root = `${dm5CoverMatch[1]}${config.cid || config.apiCid}`;
    const urls = [];
    for (let i = 1; i <= count; i++) {
      urls.push(`${root}/${i}.jpg`);
    }
    return urls;
  }

  if (!config.articlename || !config.chaptername || !Number.isFinite(orderNo) || orderNo <= 0) {
    const genericCoverMatch = cover.match(/^(https?:\/\/.+\/)[^/]+\.(?:jpe?g|png|webp)(?:[?#].*)?$/i);
    if (genericCoverMatch && (config.cid || config.apiCid)) {
      const baseRoot = genericCoverMatch[1].replace(/\/+$/, "");
      const cid = config.cid || config.apiCid;
      const chapterName = String(config.chaptername || "").trim();
      const orderDir = Number.isFinite(orderNo)
        ? `${String(orderNo).padStart(4, "0")} ${chapterName}`.trim()
        : "";
      const urls = [];
      for (let i = 1; i <= count; i++) {
        const page3 = String(i).padStart(3, "0");
        urls.push(makeCandidateImageUrl([
          chapterName ? `${baseRoot}/${chapterName}/${page3}.jpg` : "",
          chapterName ? `${baseRoot}/${chapterName}/${i}.jpg` : "",
          orderDir ? `${baseRoot}/${orderDir}/${page3}.jpg` : "",
          orderDir ? `${baseRoot}/${orderDir}/${i}.jpg` : "",
          `${baseRoot}/${cid}/${page3}.jpg`,
          `${baseRoot}/${cid}/${i}.jpg`,
          `${baseRoot}/${page3}.jpg`,
          `${baseRoot}/${i}.jpg`,
        ]));
      }
      return urls;
    }
    return [];
  }
  const coverMatch = cover.match(/\/cover\/co(\d+)\.[a-z0-9]+(?:[?#].*)?$/i);
  if (!coverMatch) {
    const genericCoverMatch = cover.match(/^(https?:\/\/.+\/)[^/]+\.(?:jpe?g|png|webp)(?:[?#].*)?$/i);
    if (genericCoverMatch && (config.cid || config.apiCid)) {
      const baseRoot = genericCoverMatch[1].replace(/\/+$/, "");
      const cid = config.cid || config.apiCid;
      const chapterName = String(config.chaptername || "").trim();
      const orderDir = Number.isFinite(orderNo)
        ? `${String(orderNo).padStart(4, "0")} ${chapterName}`.trim()
        : "";
      const urls = [];
      for (let i = 1; i <= count; i++) {
        const page3 = String(i).padStart(3, "0");
        urls.push(makeCandidateImageUrl([
          chapterName ? `${baseRoot}/${chapterName}/${page3}.jpg` : "",
          chapterName ? `${baseRoot}/${chapterName}/${i}.jpg` : "",
          orderDir ? `${baseRoot}/${orderDir}/${page3}.jpg` : "",
          orderDir ? `${baseRoot}/${orderDir}/${i}.jpg` : "",
          `${baseRoot}/${cid}/${page3}.jpg`,
          `${baseRoot}/${cid}/${i}.jpg`,
          `${baseRoot}/${page3}.jpg`,
          `${baseRoot}/${i}.jpg`,
        ]));
      }
      return urls;
    }
    return [];
  }
  const comicCode = coverMatch[1];
  const root = cover.slice(0, coverMatch.index);
  const chapterDir = `${String(orderNo).padStart(4, "0")} ${config.chaptername}`;
  const bookDir = `${comicCode} ${config.articlename}`;
  const urls = [];
  for (let i = 1; i <= count; i++) {
    urls.push(
      `${root}/${bookDir}/${chapterDir}/${comicCode}-${orderNo}-${String(i).padStart(3, "0")}.jpg`
    );
  }
  return urls;
}

function alternateReaderImageUrl(url) {
  const decoded = decodeImageUrl(url);
  const paddedPageMatch = decoded.match(/^(https?:\/\/.+\/)0*(\d+)\.(jpe?g|png|webp)([?#].*)?$/i);
  if (paddedPageMatch && paddedPageMatch[2].length < decoded.split("/").pop().split(".")[0].length) {
    return `${paddedPageMatch[1]}${paddedPageMatch[2]}.${paddedPageMatch[3]}${paddedPageMatch[4] || ""}`;
  }
  const dm5Match = decoded.match(/^(https?:\/\/[^/]+\/\d+\/\d+)\/\d+\/(\d+\.(?:jpe?g|png|webp)(?:[?#].*)?)$/i);
  if (dm5Match) {
    return `${dm5Match[1]}/${dm5Match[2]}`;
  }
  const segments = decoded.split("/");
  if (segments.length < 2) return "";
  const chapterIndex = segments.length - 2;
  const chapterDir = segments[chapterIndex];
  let altChapterDir = "";
  let match = chapterDir.match(/^(\d{4}\s+第\d+话)\s+(.+)$/);
  if (match) {
    altChapterDir = `${match[1]}${match[2]}`;
  } else {
    match = chapterDir.match(/^(\d{4}\s+第\d+话)(\S.+)$/);
    if (match) {
      altChapterDir = `${match[1]} ${match[2]}`;
    }
  }
  if (!altChapterDir || altChapterDir === chapterDir) return "";
  segments[chapterIndex] = altChapterDir;
  return segments.join("/");
}

function extractScriptText(document, html) {
  const chunks = document
    .querySelectorAll("script")
    .map((e) => e.text || "")
    .filter((text) => text.trim());
  const scriptPattern = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptPattern.exec(String(html || ""))) !== null) {
    if (match[1].trim()) chunks.push(match[1]);
  }
  return chunks.join("\n");
}

function isNonReaderImage(url, html) {
  const normalizedUrl = decodeImageUrl(url);
  const haystack = decodeImageUrl(html || "");
  const variants = [
    normalizedUrl,
    normalizedUrl.replace(/^https?:/, ""),
    normalizedUrl.replace(Ikm.baseUrl, ""),
  ].filter((value, index, list) => value && list.indexOf(value) === index);

  return variants.some((variant) => {
    const index = haystack.indexOf(variant);
    if (index < 0) return false;
    const before = haystack.slice(0, index).toLowerCase();
    const inScript = before.lastIndexOf("<script") > before.lastIndexOf("</script>");
    if (inScript) {
      const prefix = haystack.slice(Math.max(0, index - 100), index).toLowerCase();
      return /(?:cover|bookhero|recommend|thumb|thumbnail|avatar|banner|qrcode)[\w-]{0,40}\s*[:=]\s*["'\[]?\s*$/.test(prefix);
    }
    const radius = inScript ? 100 : 260;
    const start = Math.max(0, index - radius);
    const end = Math.min(haystack.length, index + variant.length + radius);
    const context = haystack.slice(start, end).toLowerCase();
    return /og:image|twitter:image|cover|book-hero|module-guess|recommend|thumb|thumbnail|avatar|banner|qrcode/.test(context);
  });
}

function filterReaderImages(images, html) {
  return images.filter((url) => !isNonReaderImage(url, html));
}

function looksLikeReaderSet(images, source) {
  // 只要找到至少 1 张候选正文图就视为有效结果；
  // 旧的 >=4 阈值会让 1~3 张图的章节（如单页番外）被误判并最终报错。
  return images.length >= 1;
}

function countLockedReaderPlaceholders(html) {
  const text = String(html || "");
  const matches = text.match(/(?:src|data-src)\s*=\s*["'][^"']*\/static\/msnot_vip\.png["']/gi);
  return matches ? matches.length : 0;
}

function encodeImageRequestUrl(url) {
  try {
    return encodeURI(url);
  } catch (_) {
    return url;
  }
}

function buildImageLoadConfig(candidates, index, comicId, epId) {
  const currentUrl = absoluteUrl(candidates[index] || candidates[0], epId);
  const imageUrl = encodeImageRequestUrl(currentUrl);
  const chapterReferer = epId || comicId || `${Ikm.baseUrl}/`;
  const imageHost = imageUrl.match(/^https?:\/\/([^/]+)/i)?.[1] || "";
  const siteHost = Ikm.baseUrl.match(/^https?:\/\/([^/]+)/i)?.[1] || "";
  const nextCandidate = candidates[index + 1] || alternateReaderImageUrl(currentUrl);
  const nextCandidates = candidates
    .concat(nextCandidate || "")
    .filter((url, pos, list) => url && list.indexOf(url) === pos);
  const config = {
    url: imageUrl,
    method: "GET",
    headers: {
      ...Ikm.imageHeaders,
      "Referer": index === 0 ? chapterReferer : `${Ikm.baseUrl}/`,
      "Sec-Fetch-Site": imageHost === siteHost ? "same-origin" : "cross-site",
    },
  };
  if (nextCandidates[index + 1] && nextCandidates[index + 1] !== currentUrl) {
    config.onLoadFailed = () =>
      buildImageLoadConfig(
        nextCandidates,
        index + 1,
        comicId,
        epId
      );
  } else if (index === 0) {
    config.onLoadFailed = () => ({
      url: imageUrl,
      method: "GET",
      headers: {
        ...Ikm.imageHeaders,
        "Referer": `${Ikm.baseUrl}/`,
        "Sec-Fetch-Site": imageHost === siteHost ? "same-origin" : "cross-site",
      },
    });
  }
  return config;
}

// ====== 卡片解析（探索页与详情页推荐共用，兼容新旧两套站点结构） ======

function pickImageSrc(el) {
  if (!el) return "";
  const img = el.querySelector("img");
  if (!img || !img.attributes) return "";
  return img.attributes["data-src"] || img.attributes["src"] || "";
}

function bookUrlOf(href) {
  const value = String(href || "").trim();
  if (!value) return "";
  return value.startsWith("http") ? value : `${Ikm.baseUrl}${value}`;
}

// 新版卡片：<li class="card"><a href="/book/123/"><img ...><div class="card-title">…</div></a></li>
function parseCardComic(el) {
  if (!el) return null;
  const a = el.querySelector("a");
  const href = (a && a.attributes && a.attributes["href"]) || "";
  if (!href || !/\/book\/\d+/.test(href)) return null;
  const titleEl = el.querySelector("div.card-title");
  let title = titleEl && titleEl.text ? String(titleEl.text).trim() : "";
  if (!title && a.attributes && a.attributes["title"]) {
    title = String(a.attributes["title"]).trim();
  }
  title = title.split("~")[0].trim();
  if (!title) return null;
  return {
    title,
    cover: pickImageSrc(el),
    id: bookUrlOf(href),
  };
}

// 旧版卡片：<div class="item"><a href="/book/123/"><div class="thumb_img" data-src="…"></div><div class="title">…</div></a></div>
function parseLegacyItem(el) {
  if (!el) return null;
  const a = el.querySelector("a");
  const href = (a && a.attributes && a.attributes["href"]) || "";
  const titleEl = el.querySelector("div.title");
  let title = titleEl && titleEl.text ? String(titleEl.text).trim() : "";
  if (!title && a && a.attributes && a.attributes["title"]) {
    title = String(a.attributes["title"]).trim();
  }
  title = title.split("~")[0].trim();
  if (!title || !href) return null;
  const thumb = el.querySelector("div.thumb_img");
  const cover =
    (thumb && thumb.attributes && (thumb.attributes["data-src"] || thumb.attributes["src"])) ||
    pickImageSrc(el);
  return {
    title,
    cover: cover || "",
    id: bookUrlOf(href),
  };
}

function parseComicCards(container, newSelector, legacySelector) {
  const comics = [];
  const seen = new Set();
  const push = (comic) => {
    if (!comic || seen.has(comic.id)) return;
    seen.add(comic.id);
    comics.push(comic);
  };
  if (!container) return comics;
  if (newSelector) {
    container.querySelectorAll(newSelector).forEach((el) => push(parseCardComic(el)));
  }
  if (comics.length === 0 && legacySelector) {
    container.querySelectorAll(legacySelector).forEach((el) => push(parseLegacyItem(el)));
  }
  return comics;
}

function isSameComicId(comicId, url) {
  const match = String(url || "").match(/\/book\/(\d+)/);
  return !!match && match[1] === String(comicId);
}

function needPassValidator(htmlString) {
  var cookie = getValidatorCookie(htmlString)
  if (cookie != null) {
    Network.setCookies(Ikm.baseUrl, [cookie])
    return true
  }
  return false
}

class Ikm extends ComicSource {
  // 基础配置
  name = "爱看漫";
  key = "ikmmh";
  version = "3.0.2";
  minAppVersion = "1.0.0";
  url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/ikmmh.js";
  // 常量定义
  static baseUrl = "https://www.ikmmh.com";
  static Mobile_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
  static webHeaders = {
    "User-Agent": Ikm.Mobile_UA,
    "Accept":
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    "Cache-Control": "no-cache",
    "Pragma": "no-cache",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-User": "?1",
    "Upgrade-Insecure-Requests": "1",
  };
  static imageHeaders = {
    "User-Agent": Ikm.Mobile_UA,
    "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    "Cache-Control": "no-cache",
    "Pragma": "no-cache",
    "Sec-Fetch-Dest": "image",
    "Sec-Fetch-Mode": "no-cors",
  };
  static jsonHead = {
    "User-Agent": Ikm.Mobile_UA,
    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    "Accept": "application/json, text/javascript, */*; q=0.01",
    "Accept-Encoding": "gzip",
    "X-Requested-With": "XMLHttpRequest",
  };
  settings = {
    base_url: {
      title: "站点地址（必须能在本机浏览器直接访问）",
      type: "input",
      validator: "^https?://[^/]+/?$",
      default: "https://www.ikmmh.com",
    },
  };
  init() {
    let baseUrl = this.loadSetting("base_url") || this.settings.base_url.default;
    Ikm.baseUrl = String(baseUrl).trim().replace(/\/+$/, "");
  }
  // 统一缩略图加载配置
  static thumbConfig = (url) => ({
    headers: {
      ...Ikm.webHeaders,
      "referer": Ikm.baseUrl,
    },
  });
  // 账号系统
  account = {
    login: async (account, pwd) => {
      try {
        let res = await validatorPost(
          `${Ikm.baseUrl}/api/user/userarr/login`,
          Ikm.jsonHead,
          `user=${account}&pass=${pwd}`
        );
        let data = parseJsonResponse(res, "登录接口");
        if (data.code !== 0)
          throw new Error(data.msg || "登录异常");

        return "ok";
      } catch (err) {
        throw new Error(`登录失败：${err.message}`);
      }
    },
    logout: () => Network.deleteCookies(Ikm.baseUrl.replace(/^https?:\/\//i, "").split("/")[0]),
    registerWebsite: `${Ikm.baseUrl}/user/register/`,
  };
  // 探索页面
  explore = [
    {
      title: this.name,
      type: "singlePageWithMultiPart",
      load: async () => {
        try {
          let res = await validatorGet(`${Ikm.baseUrl}/`, Ikm.webHeaders);
          let document = new HtmlDocument(res.body);

          // 新版首页：<div class="mult"><h2 class="mult-caption">独家精选</h2>…<li class="card">…</li></div>
          const parts = {};
          document.querySelectorAll("div.mult").forEach((section) => {
            const titleEl =
              section.querySelector("h2.mult-caption") || section.querySelector("h2");
            let name = titleEl && titleEl.text ? String(titleEl.text).trim() : "";
            if (!name) name = "推荐";
            const comics = parseComicCards(section, "li.card", "div.item");
            if (!comics.length) return;
            if (!parts[name]) parts[name] = [];
            const localIds = new Set(parts[name].map((c) => c.id));
            comics.forEach((comic) => {
              if (localIds.has(comic.id)) return;
              localIds.add(comic.id);
              parts[name].push(comic);
            });
          });

          // 没有分区容器时，退回整页卡片，再去掉同名重复
          if (!Object.keys(parts).length) {
            const all = parseComicCards(document, "li.card", "");
            if (all.length) parts["推荐"] = all;
          }

          // 旧版首页结构兜底
          if (!Object.keys(parts).length) {
            const weekly = document
              .querySelectorAll("div.module-good-fir > div.item")
              .map(parseLegacyItem)
              .filter(Boolean);
            const daily = document
              .querySelectorAll("div.module-day-fir > div.item")
              .map(parseLegacyItem)
              .filter(Boolean);
            if (weekly.length) parts["本周推荐"] = weekly;
            if (daily.length) parts["今日更新"] = daily;
          }

          if (!Object.keys(parts).length) {
            throw new Error("首页未解析到任何作品，站点结构可能再次变化。");
          }
          return parts;
        } catch (err) {
          throw new Error(`探索页面加载失败：${err.message}`);
        }
      },
      onThumbnailLoad: Ikm.thumbConfig,
    },
  ];
  // 分类页面
  category = {
    title: "爱看漫",
    parts: [
      {
        name: "更新",
        type: "fixed",
        categories: [
          "星期一",
          "星期二",
          "星期三",
          "星期四",
          "星期五",
          "星期六",
          "星期日",
        ],
        itemType: "category",
        categoryParams: ["1", "2", "3", "4", "5", "6", "7"],
      },
      {
        name: "分类",
        // fixed 或者 random
        // random用于分类数量相当多时, 随机显示其中一部分
        type: "fixed",
        // 如果类型为random, 需要提供此字段, 表示同时显示的数量
        // randomNumber: 5,
        categories: [
          "全部",
          "长条",
          "大女主",
          "百合",
          "耽美",
          "纯爱",
          "後宫",
          "韩漫",
          "奇幻",
          "轻小说",
          "生活",
          "悬疑",
          "格斗",
          "搞笑",
          "伪娘",
          "竞技",
          "职场",
          "萌系",
          "冒险",
          "治愈",
          "都市",
          "霸总",
          "神鬼",
          "侦探",
          "爱情",
          "古风",
          "欢乐向",
          "科幻",
          "穿越",
          "性转换",
          "校园",
          "美食",
          "剧情",
          "热血",
          "节操",
          "励志",
          "异世界",
          "历史",
          "战争",
          "恐怖"
        ],
        // category或者search
        // 如果为category, 点击后将进入分类漫画页面, 使用下方的`categoryComics`加载漫画
        // 如果为search, 将进入搜索页面
        itemType: "category",
      }
    ],
    enableRankingPage: false,
  };
  // 分类漫画加载
  categoryComics = {
    load: async (category, param, options, page) => {
      try {
        let res;
        if (param) {
          res = await validatorGet(
            `${Ikm.baseUrl}/update/${param}.html`,
            Ikm.webHeaders
          );

          let document = new HtmlDocument(res.body);
          let comics = document.querySelectorAll("li.comic-item").map((e) => ({
            title: e.querySelector("p.title").text.split("~")[0],
            cover: e.querySelector("img").attributes["src"],
            id: `${Ikm.baseUrl}${e.querySelector("a").attributes["href"]}`,
            subTitle: e.querySelector("span.chapter").text,
          }));
          return {
            comics,
            maxPage: 1
          };
        } else {
          const optionFull = normalizeOptionKey(options && options[0], "3");
          const optionArea = normalizeOptionKey(options && options[1], "9");
          res = await validatorPost(
            `${Ikm.baseUrl}/api/comic/index/lists`,
            Ikm.jsonHead,
            `area=${encodeURIComponent(optionArea)}&tags=${encodeURIComponent(category)}&full=${encodeURIComponent(optionFull)}&page=${Math.max(1, Number(page) || 1)}`
          );

          let resData = parseJsonResponse(res, "分类接口");
          const items = Array.isArray(resData.data) ? resData.data : [];
          const total = Number(resData.end) || 0;
          const perPage = Math.max(1, items.length);
          return {
            comics: items.map((e) => ({
              id: `${Ikm.baseUrl}${e.info_url}`,
              title: e.name.split("~")[0],
              subTitle: e.author,
              cover: e.cover,
              tags: e.tags,
              description: e.lastchapter,
            })),
            // end 是总条数而不是页数（每页约 48 条），按真实页数返回，避免 Venera 翻到不存在的页。
            maxPage: total > 0 ? Math.max(1, Math.ceil(total / perPage)) : 1,
          };
        }
      } catch (err) {
        throw new Error(`分类加载失败：${err.message}`);
      }
    },
    onThumbnailLoad: Ikm.thumbConfig,
    optionList: [
      {
        // 对于单个选项, 使用-分割, 左侧为用于数据加载的值, 即传给load函数的options参数; 右侧为显示给用户的文本

        options: ["3-全部", "4-连载中", "1-已完结"],
        notShowWhen: [
          "星期一",
          "星期二",
          "星期三",
          "星期四",
          "星期五",
          "星期六",
          "星期日",
        ],
        showWhen: null,
      },
      {
        options: [
          "9-全部",
          "1-日漫",
          "2-港台",
          "3-美漫",
          "4-国漫",
          "5-韩漫",
          "6-未分类",
        ],
        notShowWhen: [
          "星期一",
          "星期二",
          "星期三",
          "星期四",
          "星期五",
          "星期六",
          "星期日",
        ],
        showWhen: null,
      },
    ],
  };
  // 搜索功能
  search = {
    load: async (keyword, options, page) => {
      try {
        const trimmedKeyword = String(keyword || "").trim();
        if (!trimmedKeyword) return { comics: [], maxPage: 1 };
        let res = await validatorGet(
          `${Ikm.baseUrl}/search?searchkey=${encodeURIComponent(keyword)}`,
          Ikm.webHeaders
        );

        let document = new HtmlDocument(res.body);
        return {
          comics: document.querySelectorAll("li.comic-item").map((e) => ({
            title: e.querySelector("p.title").text.split("~")[0],
            cover: e.querySelector("img").attributes["src"],
            id: `${Ikm.baseUrl}${e.querySelector("a").attributes["href"]}`,
            subTitle: e.querySelector("span.chapter").text,
          })),
          maxPage: 1,
        };
      } catch (err) {
        throw new Error(`搜索失败：${err.message}`);
      }
    },
    onThumbnailLoad: Ikm.thumbConfig,
    optionList: [],
  };
  // 收藏功能
  favorites = {
    multiFolder: false,
    addOrDelFavorite: async (comicId, folderId, isAdding) => {
      try {
        let id = comicId.match(/\d+/)[0];
        if (isAdding) {
          // 获取漫画信息
          let infoRes = await validatorGet(comicId, Ikm.webHeaders);
          let titleElement = new HtmlDocument(infoRes.body).querySelector(
            "meta[property='og:title']"
          );
          let name = (titleElement && titleElement.attributes["content"]) || String(comicId);
          // 添加收藏
          let res = await validatorPost(
            `${Ikm.baseUrl}/api/user/bookcase/add`,
            Ikm.jsonHead,
            `articleid=${id}&articlename=${encodeURIComponent(name)}`
          );
          let data = parseJsonResponse(res, "收藏接口");
          if (data.code !== "0") throw new Error(data.msg || "收藏失败");
          return "ok";
        } else {
          // 删除收藏
          let res = await validatorPost(
            `${Ikm.baseUrl}/api/user/bookcase/del`,
            Ikm.jsonHead,
            `articleid=${id}`
          );
          let data = parseJsonResponse(res, "取消收藏接口");
          if (data.code !== "0") throw new Error(data.msg || "取消收藏失败");
          return "ok";
        }
      } catch (err) {
        throw new Error(`收藏操作失败：${err.message}`);
      }
    },
    //加载收藏
    loadComics: async (page, folder) => {
      let res = await validatorGet(
        `${Ikm.baseUrl}/user/bookcase`,
        Ikm.webHeaders
      );

      let document = new HtmlDocument(res.body);
      return {
        comics: document.querySelectorAll("div.bookrack-item").map((e) => ({
          title: e.querySelector("h3").text.split("~")[0],
          subTitle: e.querySelector("p.desc").text,
          cover: e.querySelector("img").attributes["src"],
          id: `${Ikm.baseUrl}/book/${e.attributes["data-id"]}/`,
        })),
        maxPage: 1,
      };
    },
    onThumbnailLoad: Ikm.thumbConfig,
  };
  // 漫画详情
  comic = {
    loadInfo: async (id) => {
      // 收藏态：多一次书柜请求，但详情页能正确显示「已收藏」；游客失败时静默忽略
      let isFavorite = false;
      try {
        let favorites = await this.favorites.loadComics(1, null);
        isFavorite = favorites.comics.some((comic) => comic.id === id);
      } catch (error) {
        console.error("加载收藏页失败:", error);
      }
      let res = await validatorGet(id, Ikm.webHeaders);

      let document = new HtmlDocument(res.body);
      let comicId = id.match(/\d+/)[0];

      // 章节：优先从新版详情页的章节链接取（站点改版后不再稳定提供 chapterlink 接口）
      let eps = new Map();
      try {
        document.querySelectorAll("a.comic-chapter-link").forEach((e) => {
          const href = (e.attributes && e.attributes["href"]) || "";
          if (!href) return;
          const chapterUrl = absoluteUrl(href);
          if (!chapterUrl || eps.has(chapterUrl)) return;
          const name = String(
            (e.attributes && e.attributes["title"]) || e.text || ""
          ).trim();
          eps.set(chapterUrl, name || "未命名章节");
        });
      } catch (e) {
        console.error("解析详情页章节链接失败:", e);
      }

      // 兜底：详情页没章节链接时，再试一次章节接口
      if (eps.size === 0) {
        try {
          const epRes = await validatorGet(
            `${Ikm.baseUrl}/api/comic/zyz/chapterlink?id=${comicId}`,
            {
              ...Ikm.jsonHead,
              "referer": id,
            }
          );
          const epData = parseJsonResponse(epRes, "章节接口");
          const chapterGroups = Array.isArray(epData.data)
            ? epData.data
            : epData.data
              ? [epData.data]
              : [];
          chapterGroups.forEach((group) => {
            const list = Array.isArray(group)
              ? group
              : group.list || group.chapters || [];
            list.forEach((e) => {
              const chapterUrl = absoluteUrl(e.url || e.link || e.href);
              if (chapterUrl && !eps.has(chapterUrl)) {
                eps.set(chapterUrl, e.name || e.title || "未命名章节");
              }
            });
          });
        } catch (error) {
          console.error("章节接口兜底失败:", error);
        }
      }
      if (eps.size === 0) {
        throw new Error("章节数据格式异常：详情页没有解析到章节链接，章节接口也没有可用数据");
      }

      // 标题：新版 h1.name（去掉作者 span），旧版 book-hero__detail 兜底
      let title = "";
      try {
        const h1 = document.querySelector("h1.name");
        if (h1) {
          let raw = String(h1.text || "").trim();
          const au = h1.querySelector(".author");
          const auText = au ? String(au.text || "").trim() : "";
          if (auText && raw.endsWith(auText)) {
            raw = raw.slice(0, raw.length - auText.length);
          }
          title = raw.trim();
        }
      } catch (e) {}
      if (!title) {
        const titleElement = document.querySelector("div.book-hero__detail > div.title");
        title = (titleElement && titleElement.text) || "";
      }
      title = title.split("~")[0].trim() || `漫画 ${comicId}`;

      // 封面：新版 .book-cover img，旧版 div.coverimg 的 background 兜底
      let thumb = "";
      try {
        const coverImg = document.querySelector(".book-cover img");
        if (coverImg && coverImg.attributes) {
          thumb = coverImg.attributes["src"] || coverImg.attributes["data-src"] || "";
        }
      } catch (e) {}
      if (!thumb) {
        const coverBox = document.querySelector("div.coverimg");
        const style = (coverBox && coverBox.attributes && coverBox.attributes["style"]) || "";
        // 旧站用 background-image:url(...)，可能带引号，去掉引号与空白
        thumb = ((style.match(/\((.*?)\)/) || [])[1] || "")
          .replace(/^['"]|['"]$/g, "")
          .trim();
      }

      // 简介：新版 .comic-intro，依次退回旧版详情正文、og:description
      let intro = "";
      try {
        const introEl = document.querySelector(".comic-intro");
        if (introEl) intro = String(introEl.text || "");
      } catch (e) {}
      if (!intro) {
        try {
          const detail = document.querySelector("article.book-container__detail");
          const matched = detail
            ? String(detail.text || "").match(/简介\s*[:：]([\s\S]+)$/)
            : null;
          if (matched) intro = matched[1];
        } catch (e) {}
      }
      if (!intro) {
        try {
          const og = document.querySelector("meta[property='og:description']");
          if (og && og.attributes) intro = String(og.attributes["content"] || "");
        } catch (e) {}
      }
      intro = intro
        .replace(/收藏\s*\d+\s*开始阅读\s*点评\s*\d+/g, "")
        .replace(/^\s*漫画名\s*[:：]\s*/, "")
        .replace(/^\s*(?:漫画简介|简介)\s*[:：]\s*/, "")
        .replace(/[.．]{3,}。?\s*$/, "")
        .replace(/\s+/g, " ")
        .trim();

      // 作者 / 更新 / 标签
      let author = "";
      try {
        const authorEl =
          document.querySelector(".author") ||
          document.querySelector("div.book-container__author");
        author = authorEl ? String(authorEl.text || "") : "";
      } catch (e) {}
      author = author.replace(/^\s*作者\s*[:：]\s*/, "").trim();

      let updateText = "";
      try {
        const updateEl =
          document.querySelector(".update_time") ||
          document.querySelector("div.update > a > em");
        updateText = updateEl ? String(updateEl.text || "").trim() : "";
      } catch (e) {}

      let tags = [];
      try {
        const typesBox = document.querySelector(".types");
        const tagEls = typesBox
          ? typesBox.querySelectorAll("a.type")
          : document.querySelectorAll("div.book-hero__detail > div.tags > a");
        tags = tagEls
          .map((e) => String(e.text || "").trim())
          .filter((t) => t);
      } catch (e) {}

      // 推荐：新版 li.card，旧版 module-guessu 兜底；排除当前作品本身
      const recommend = parseComicCards(
        document,
        "li.card",
        "div.module-guessu > div.item"
      ).filter(
        (comic) => comic.id !== id && !isSameComicId(comicId, comic.id)
      );

      const tagMap = {};
      if (author) tagMap["作者"] = [author];
      if (updateText) tagMap["更新"] = [updateText];
      if (tags.length) tagMap["标签"] = tags;

      return {
        title,
        cover: thumb,
        description: intro,
        tags: tagMap,
        chapters: eps,
        recommend,
        isFavorite: isFavorite,
        // 详情页 URL，供客户端复制链接 / 链接跳转使用
        url: `${Ikm.baseUrl}/book/${comicId}/`,
      };
    },
    onThumbnailLoad: Ikm.thumbConfig,
    loadEp: async (comicId, epId) => {
      try {
        let chapterHeaders = {
          ...Ikm.webHeaders,
          "referer": comicId || Ikm.baseUrl,
        };
        let res = await validatorGet(epId, chapterHeaders);

        let document = new HtmlDocument(res.body);
        const lockedPlaceholderCount = countLockedReaderPlaceholders(res.body);
        let strictImages = filterReaderImages(
          collectImagesFromElements(document, epId, true),
          res.body
        );
        let images = strictImages.slice();
        let scriptImages = collectImagesFromScripts(
          extractScriptText(document, res.body),
          epId
        );
        scriptImages.forEach((url) => addImageUrl(images, url, epId));
        images = filterReaderImages(images, res.body);
        let readApiDebug = "read api not tried";

        if (strictImages.length === 0 && !looksLikeReaderSet(images, "fallback")) {
          let fallbackImages = filterReaderImages(
            collectImagesFromElements(document, epId, false),
            res.body
          );
          fallbackImages.forEach((url) => addImageUrl(images, url, epId));
          images = filterReaderImages(images, res.body);
        }

        if (!looksLikeReaderSet(images, "fallback")) {
          const readConfig = extractReadConfig(res.body) || readConfigFromIds(comicId, epId);
          if (readConfig) {
            readApiDebug = `read api try id=${readConfig.apiCid || readConfig.cid}, aid=${readConfig.aid}`;
            if (shouldUseReadPicsApi(readConfig)) {
              const readPicsImages = await fetchReadPicsImages(readConfig, epId);
              readApiDebug += `; readPics=${readPicsImages.length}`;
              readPicsImages.forEach((url) =>
                addImageUrl(images, url, epId)
              );
              images = filterReaderImages(images, res.body);
            }
          }
        }

        if (!looksLikeReaderSet(images, "fallback")) {
          const readConfig = extractReadConfig(res.body) || readConfigFromIds(comicId, epId);
          if (readConfig) {
            if (readApiDebug === "read api not tried") {
              readApiDebug = `read api try id=${readConfig.apiCid || readConfig.cid}, aid=${readConfig.aid}`;
            }
            const readRes = await validatorPost(
              `${Ikm.baseUrl}/api/comic/read/index`,
              {
                ...Ikm.jsonHead,
                "referer": epId,
              },
              `id=${encodeURIComponent(readConfig.apiCid || readConfig.cid)}&aid=${encodeURIComponent(readConfig.aid)}`
            );
            const apiImages = parseReadApiImages(readRes, epId);
            readApiDebug += `; status=${readRes.status || "?"}; apiImages=${apiImages.length}; preview=${String(readRes.body || "").slice(0, 120)}`;
            apiImages.forEach((url) =>
              addImageUrl(images, url, epId)
            );
            images = filterReaderImages(images, res.body);
            if (!looksLikeReaderSet(images, "fallback")) {
              if (lockedPlaceholderCount >= 3) {
                throw new Error(
                  `该章节页面没有下发正文图片，只返回了 ${lockedPlaceholderCount} 张未解锁/VIP 占位图（/static/msnot_vip.png）。这不是图片地址规则问题，脚本不能凭空获取未下发的正文图。`
                );
              }
              const canonicalChapterName = canBuildImagesFromReadConfig(readConfig)
                ? await fetchCanonicalChapterName(readConfig, epId)
                : "";
              const generatorConfig = canonicalChapterName
                ? { ...readConfig, chaptername: canonicalChapterName }
                : readConfig;
              const generatedImages = buildImagesFromReadConfig(generatorConfig);
              readApiDebug += `; canonical=${canonicalChapterName || "-"}; generated=${generatedImages.length}`;
              generatedImages.forEach((url) =>
                addImageUrl(images, url, epId)
              );
              images = filterReaderImages(images, res.body);
            }
          } else {
            readApiDebug = `read api skipped; comicId=${String(comicId || "").slice(0, 80)}; epId=${String(epId || "").slice(0, 80)}; html=${String(res.body || "").slice(0, 120)}`;
          }
        }

        if (
          strictImages.length === 0 &&
          !looksLikeReaderSet(images, "fallback")
        ) {
          throw new Error(`没有找到可靠的正文漫画图片；候选 ${images.length} 张；${readApiDebug}`);
        }

        if (
          strictImages.length === 0 &&
          !looksLikeReaderSet(images, "fallback")
        ) {
          throw new Error(`页面中没有找到可靠的正文漫画图片；已排除封面、推荐图、占位图和少量杂图（候选 ${images.length} 张）`);
        }
        return {
          images,
        };
      } catch (err) {
        throw new Error(`加载章节失败：${err.message}`);
      }
    },
    onImageLoad: (url, comicId, epId) => {
      return buildImageLoadConfig(parseCandidateImageUrl(url), 0, comicId, epId);
    },
    // ====== 新增：链接解析跳转功能 ======
    link: {
      domains: ['www.ikmmh.com', 'ikmmh.com'],
      linkToId: (url) => {
        const m = String(url).match(/\/book\/(\d+)(?:\/)?/);
        return m ? m[1] : null;
      }
    }
  };
}