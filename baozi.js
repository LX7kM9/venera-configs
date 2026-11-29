/*
 * 包子漫画 · Venera 漫画源
 * 版本 1.2.6
 * 以 1.2.3（含链接解析等新功能）为底，合并 1.2.1 的稳定修正：
 *   1. 恢复简/繁主域名回退：cn.bzmgcn.com、cn.baozimhcn.com 现返回 403 拦截页
 *   2. 默认主域名改回 webmota.com（实测 HTTP 200 可用）
 *   3. 作者选择器修正为 .comics-detail__author（页面实际是 div，不是 h2）
 *   4. 按实测结果重排 CDN 域名并修正“失效”标注；static-tw 系列自动强制原图
 *   5. 保留 comic.link 链接解析与 ComicDetails.url（复制链接）
 *   6. 补全 HtmlDocument.dispose()，错误提示更明确
 *
 * 1.2.5 修复（重要）：官网把首页分区标题从 <div class="catalog-title"> 改成了
 *   <h2 class="catalog-title">，1.2.3 的 "div.catalog-title" 因此匹配不到，
 *   导致发现页报“首页未返回可识别的漫画列表”。改为只用类名匹配，不再绑定标签名。
 *
 * 1.2.6（吸收 1.2.2 的两处读图加固）：
 *   1. 带 ?/# 的图片地址（可能带签名）原样返回，不改写主机、不加 /w640
 *   2. 未指定 CDN 时，s1/s2.baozicdn.com、s1/s2.bzcdn.net 上的 /scomic/ 正文图
 *      改走 as.baozimh.com 直连，避开轮换线路可能跳到的不可达节点
 */

const baoziStandardReadPages = async function baoziStandardReadPages(startUrl, expected, loadPage, formatImage, initialBody) {
  const seenPages = new Set(), seenImages = new Set(), images = [];
  let current = startUrl, body = initialBody, page = 1, total = null, identity = null;
  const resolve = (value, base) => {
    const text = String(value || '').trim();
    if (/^https:\/\//i.test(text)) return text;
    if (text.startsWith('//')) return 'https:' + text;
    const origin = String(base).match(/^https:\/\/[^/]+/i)?.[0];
    if (!origin || !text || /^(?:[a-z]+:|#)/i.test(text)) throw new Error('包子：分页链接格式异常。');
    return text.startsWith('/') ? origin + text : String(base).replace(/[^/]*$/, '') + text;
  };
  const ref = url => {
    const m = String(url).match(/^https:\/\/([^/?#]+)\/(?:baozimhapp\/)?comic\/chapter\/([^/?#]+)\/(\d+)_(\d+)(?:_(\d+))?\.html(?:[?#].*)?$/i);
    if (!m) return null;
    const host = m[1].toLowerCase();
    if (!/(?:^|\.)(?:baozimh\.com|baozimhcn\.com|bzmgcn\.com|webmota\.com|kukuc\.co|twmanga\.com|dinnerku\.com|dzmanga\.com|cnbzmg\.com|twbzmg\.com)$/.test(host)) throw new Error('包子：分页跳到了未知阅读域名。');
    return { comic: m[2], section: Number(m[3]), chapter: Number(m[4]), page: Number(m[5] || 1) };
  };
  while (true) {
    if (page > 200 || seenPages.has(current)) throw new Error('包子：章节分页异常或循环，未返回不完整章节。');
    seenPages.add(current);
    if (body === undefined) body = await loadPage(current);
    if (typeof body !== 'string' || !/<\/html\s*>/i.test(body) || /<title[^>]*>\s*(?:Just a moment|Attention Required)/i.test(body)) throw new Error('包子：阅读页为空、验证页或传输不完整，请重试。');
    const doc = new HtmlDocument(body);
    let next = null, added = 0;
    try {
      const canonical = doc.querySelector('link[rel="canonical"]')?.attributes?.href;
      const base = canonical ? resolve(canonical, current) : current;
      const currentRef = ref(base) || ref(current);
      if (currentRef) {
        if (currentRef.section !== expected.section || currentRef.chapter !== expected.chapter || currentRef.page !== page) throw new Error('包子：阅读页不是所选章节或页码。');
        if (!identity) identity = currentRef.comic;
        if (identity !== currentRef.comic) throw new Error('包子：章节分页跨作品。');
      }
      const counter = String(doc.querySelector('title')?.text || '').match(/[（(](\d+)\s*\/\s*(\d+)[)）]/);
      if (counter) {
        const count = Number(counter[2]);
        if (Number(counter[1]) !== page || count < page || count > 200 || (total !== null && total !== count)) throw new Error('包子：分页总数正在变化或格式异常，请重开章节。');
        total = count;
      }
      for (const node of doc.querySelectorAll('.comic-contain .comic-contain__item')) {
        let url = String(node.attributes['data-src'] || node.attributes.src || '').trim();
        if (url.startsWith('//')) url = 'https:' + url;
        if (!/^https:\/\/[^\s]+$/i.test(url)) throw new Error('包子：正文图片地址缺失或无效。');
        if (seenImages.has(url)) continue;
        seenImages.add(url); images.push(formatImage(url)); added++;
      }
      if (!added) throw new Error('包子：正文分页为空或重复，未返回不完整章节。');
      for (const a of doc.querySelectorAll('a[href]')) {
        if (!/^(?:点击进入|點擊進入)?(?:下一页|下一頁|下页|下頁)$/.test(a.text.trim())) continue;
        const candidate = resolve(a.attributes.href, base), r = ref(candidate);
        if (!r || r.section !== expected.section || r.chapter !== expected.chapter || r.page !== page + 1 || (identity && r.comic !== identity)) throw new Error('包子：下一页链接跨章节、跨作品或页码不连续。');
        if (next && candidate !== next) throw new Error('包子：出现冲突的下一页链接。');
        if (!identity) identity = r.comic;
        next = candidate;
      }
      if (total !== null && (page < total) !== !!next) throw new Error('包子：章节分页未完整返回，请刷新重试。');
    } finally { doc.dispose(); }
    if (!next) return { images };
    current = next; page++; body = undefined;
  }
};

// 简中线路会被 403 拦截的域名（服务端 gatekeeper，与 UA 无关）
const BAOZI_CN_BLOCKED = ["bzmgcn.com", "baozimhcn.com"];
// 繁中线路不可用 / 会被重定向走样的域名
const BAOZI_TW_BLOCKED = ["baozimhcn.com", "webmota.com", "twmanga.com", "dinnerku.com"];
// 繁体默认线路
const BAOZI_TW_FALLBACK = "bzmgcn.com";

class Baozi extends ComicSource {
  // 此漫画源的名称
  name = "包子漫画";

  // 唯一标识符
  key = "baozi";

  version = "1.2.6";

  minAppVersion = "1.0.0";

  // 阅读入口与图片使用完整 UA；简写 Mozilla/5.0 会使 App 阅读入口返回验证页。
  userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36";

  // 更新链接
  url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/baozi.js";

  settings = {
    language: {
      title: "简繁切换",
      type: "select",
      options: [
        { value: "cn", text: "简体" },
        { value: "tw", text: "繁體" },
      ],
      default: "cn",
    },
    domains: {
      title: "主域名",
      type: "select",
      options: [
        { value: "webmota.com", text: "webmota.com（默认 · 简中可用）" },
        { value: "kukuc.co", text: "kukuc.co（简/繁通用）" },
        { value: "twmanga.com", text: "twmanga.com（仅简中可用）" },
        { value: "dinnerku.com", text: "dinnerku.com（仅简中可用）" },
        { value: "bzmgcn.com", text: "bzmgcn.com（繁中可用，简中自动回退）" },
        { value: "baozimhcn.com", text: "baozimhcn.com（已失效，自动回退）" },
      ],
      default: "webmota.com",
    },
    cdn_domains: {
      title: "图片资源站域名",
      type: "select",
      options: [
        // ---------- 实测可用且稳定 ----------
        { value: "as.baozimh.com", text: "as.baozimh.com（默认）" },
        { value: "as2.baozimh.com", text: "as2.baozimh.com" },
        { value: "s1.bzcdn.net", text: "s1.bzcdn.net" },
        { value: "s2.bzcdn.net", text: "s2.bzcdn.net" },
        { value: "s1.baozicdn.com", text: "s1.baozicdn.com" },
        { value: "as-rsa1-usla.baozicdn.com", text: "as-rsa1-usla.baozicdn.com" },
        // ---------- 仅原图（选了会自动忽略“图片质量”设置） ----------
        { value: "static-tw.baozimh.com", text: "static-tw.baozimh.com（仅原图）" },
        { value: "static-tw.bzmgcn.com", text: "static-tw.bzmgcn.com（仅原图）" },
        // ---------- 已确认失效 ----------
        { value: "ascn-a3.bzcdn.net", text: "ascn-a3.bzcdn.net（已失效）" },
        { value: "asgb-a3.bzcdn.net", text: "asgb-a3.bzcdn.net（已失效）" },
        // ---------- 默认选项放在最底下 ----------
        { value: "", text: "默认（跟随原站主机）" },
      ],
      default: "as.baozimh.com",
    },
    image_quality: {
      title: "图片质量",
      type: "select",
      options: [
        { value: "/w640", text: "640p" },
        { value: "", text: "原图" },
      ],
      default: "/w640",
    },
    open_site: {
      title: "原站网页验证",
      type: "callback",
      buttonText: "在浏览器打开",
      callback: () => UI.launchUrl(this.baseUrl + "/"),
    },
  };

  // 动态生成完整域名
  get lang() {
    return this.loadSetting("language") || this.settings.language.default;
  }
  get domain() {
    const fallback = this.settings.domains.default;
    const selected = this.loadSetting("domains") || fallback;
    // 简中这两条线路会返回 403 拦截页，必须回退。
    if (this.lang === "cn" && BAOZI_CN_BLOCKED.includes(selected)) return fallback;
    // 繁中这些线路失效或被重定向，回退到繁中可用线路。
    if (this.lang === "tw" && BAOZI_TW_BLOCKED.includes(selected)) return BAOZI_TW_FALLBACK;
    return selected;
  }
  get baseUrl() {
    return `https://${this.lang}.${this.domain}`;
  }

  /// 账号
  /// 设置为null禁用账号功能
  account = {
    /// 登录
    /// 返回任意值表示登录成功
    login: async (account, pwd) => {
      const origin = this.baseUrl;
      const domain = this.domain;
      let res = await Network.post(
        `${origin}/api/bui/signin`,
        {
          "content-type":
            "multipart/form-data; boundary=----WebKitFormBoundaryFUNUxpOwyUaDop8s",
        },
        '------WebKitFormBoundaryFUNUxpOwyUaDop8s\r\nContent-Disposition: form-data; name="username"\r\n\r\n' +
        account +
        '\r\n------WebKitFormBoundaryFUNUxpOwyUaDop8s\r\nContent-Disposition: form-data; name="password"\r\n\r\n' +
        pwd +
        "\r\n------WebKitFormBoundaryFUNUxpOwyUaDop8s--\r\n"
      );
      if (res.status !== 200) {
        throw "Invalid status code: " + res.status;
      }
      let json = JSON.parse(res.body);
      let token = json.data;
      Network.setCookies(origin, [
        new Cookie({
          name: "TSID",
          value: token,
          domain: domain,
        }),
      ]);
      return "ok";
    },

    // 退出登录时将会调用此函数（箭头函数保证 this 指向源实例）
    logout: () => Network.deleteCookies(this.baseUrl),

    get registerWebsite() {
      return `${this.baseUrl}/user/signup`;
    },
  };

  /// 解析漫画列表
  parseComic(e) {
    let url = e.querySelector("a").attributes["href"];
    let id = url.split("/").pop();
    let title = e.querySelector("h3").text.trim();
    let cover = e.querySelector("a > amp-img").attributes["src"];
    let tags = e.querySelectorAll("div.tabs > span").map((e) => e.text.trim());
    let description = e.querySelector("small").text.trim();
    return {
      id: id,
      title: title,
      cover: cover,
      tags: tags,
      description: description,
    };
  }

  parseJsonComic(e) {
    return {
      id: e.comic_id,
      title: e.name,
      subTitle: e.author,
      cover: `https://static-tw.baozimh.com/cover/${e.topic_img}?w=285&h=375&q=100`,
      tags: e.type_names,
    };
  }

  /// 探索页面
  explore = [
    {
      title: "包子漫画",
      type: "singlePageWithMultiPart",
      load: async () => {
        const origin = this.baseUrl;
        const res = await Network.get(origin + "/");
        if (res.status === 403) {
          throw new Error(`包子漫画：${origin} 拒绝访问（HTTP 403），请在源设置里更换主域名。`);
        }
        if (res.status !== 200) {
          throw new Error(`包子漫画：首页请求失败（HTTP ${res.status}）。`);
        }
        const document = new HtmlDocument(res.body);
        try {
          const result = {};
          // 标题标签官方改过（div -> h2），一律只按类名匹配
          for (const part of document.querySelectorAll(".index-recommend-items")) {
            const title = part.querySelector(".catalog-title")?.text.trim()
              || part.querySelector("h2")?.text.trim()
              || part.querySelector("h1")?.text.trim();
            if (!title) continue;
            const comics = [];
            for (const card of part.querySelectorAll(".comics-card")) {
              try { comics.push(this.parseComic(card)); } catch (_) { /* 跳过结构异常的单卡 */ }
            }
            if (comics.length === 0) continue;
            result[title] = result[title] ? result[title].concat(comics) : comics;
          }
          if (!Object.keys(result).length) {
            throw new Error(`包子漫画：首页未返回可识别的漫画列表（HTTP ${res.status}，${res.body.length} 字节），请确认当前主域名能打开首页。`);
          }
          return result;
        } finally {
          document.dispose();
        }
      },
    },
  ];

  /// 分类页面
  category = {
    title: "包子漫画",
    parts: [
      {
        name: "类型",
        type: "fixed",
        categories: [
          "全部",
          "恋爱",
          "纯爱",
          "古风",
          "异能",
          "悬疑",
          "剧情",
          "科幻",
          "奇幻",
          "玄幻",
          "穿越",
          "冒险",
          "推理",
          "武侠",
          "格斗",
          "战争",
          "热血",
          "搞笑",
          "大女主",
          "都市",
          "总裁",
          "后宫",
          "日常",
          "韩漫",
          "少年",
          "其它",
        ],
        itemType: "category",
        categoryParams: [
          "all",
          "lianai",
          "chunai",
          "gufeng",
          "yineng",
          "xuanyi",
          "juqing",
          "kehuan",
          "qihuan",
          "xuanhuan",
          "chuanyue",
          "mouxian",
          "tuili",
          "wuxia",
          "gedou",
          "zhanzheng",
          "rexie",
          "gaoxiao",
          "danuzhu",
          "dushi",
          "zongcai",
          "hougong",
          "richang",
          "hanman",
          "shaonian",
          "qita",
        ],
      },
    ],
    enableRankingPage: false,
  };

  /// 分类漫画页面, 即点击分类标签后进入的页面
  categoryComics = {
    load: async (category, param, options, page) => {
      let res = await Network.get(
        `${this.baseUrl}/api/bzmhq/amp_comic_list?type=${param}&region=${options[0]}&state=${options[1]}&filter=%2a&page=${page}&limit=36&language=${this.lang}&__amp_source_origin=${this.baseUrl}`
      );
      if (res.status !== 200) {
        throw "Invalid status code: " + res.status;
      }
      let maxPage = null;
      let json = JSON.parse(res.body);
      if (!json.next) {
        maxPage = page;
      }
      return {
        comics: json.items.map((e) => this.parseJsonComic(e)),
        maxPage: maxPage,
      };
    },
    optionList: [
      {
        options: ["all-全部", "cn-国漫", "jp-日本", "kr-韩国", "en-欧美"],
      },
      {
        options: ["all-全部", "serial-连载中", "pub-已完结"],
      },
    ],
  };

  /// 搜索
  search = {
    load: async (keyword, options, page) => {
      let res = await Network.get(`${this.baseUrl}/search?q=${keyword}`);
      if (res.status !== 200) {
        throw "Invalid status code: " + res.status;
      }
      const document = new HtmlDocument(res.body);
      try {
        const comics = [];
        for (const card of document.querySelectorAll(".comics-card")) {
          try { comics.push(this.parseComic(card)); } catch (_) { /* 跳过结构异常的单卡 */ }
        }
        return { comics: comics, maxPage: 1 };
      } finally {
        document.dispose();
      }
    },
    optionList: [],
  };

  /// 收藏
  favorites = {
    multiFolder: false,
    addOrDelFavorite: async (comicId, folderId, isAdding) => {
      if (!isAdding) {
        let res = await Network.post(
          `${this.baseUrl}/user/operation_v2?op=del_bookmark&comic_id=${comicId}`
        );
        if (!res.status || res.status >= 400) {
          throw "Invalid status code: " + res.status;
        }
        return "ok";
      } else {
        let res = await Network.post(
          `${this.baseUrl}/user/operation_v2?op=set_bookmark&comic_id=${comicId}&chapter_slot=0`
        );
        if (!res.status || res.status >= 400) {
          throw "Invalid status code: " + res.status;
        }
        return "ok";
      }
    },
    loadFolders: null,
    loadComics: async (page, folder) => {
      let res = await Network.get(`${this.baseUrl}/user/my_bookshelf`);
      if (res.status !== 200) {
        throw "Invalid status code: " + res.status;
      }
      const document = new HtmlDocument(res.body);
      try {
        function parseComic(e) {
          let title = e.querySelector("h4 > a").text.trim();
          let url = e.querySelector("h4 > a").attributes["href"];
          let id = url.split("/").pop();
          let author = e.querySelector("div.info > ul").children[1].text.split("：")[1].trim();
          let description = e.querySelector("div.info > ul").children[4].children[0].text.trim();
          return {
            id: id,
            title: title,
            subTitle: author,
            description: description,
            cover: e.querySelector("amp-img").attributes["src"],
          };
        }
        const comics = document.querySelectorAll("div.bookshelf-items").map((e) => parseComic(e));
        return { comics: comics, maxPage: 1 };
      } finally {
        document.dispose();
      }
    },
  };

  /// 单个漫画相关
  comic = {
    // 加载漫画信息
    loadInfo: async (id) => {
      let res = await Network.get(`${this.baseUrl}/comic/${id}`);
      if (res.status === 403) {
        throw new Error(`包子漫画：${this.baseUrl} 拒绝访问（HTTP 403），请在源设置里更换主域名。`);
      }
      if (res.status !== 200) {
        throw new Error(`包子漫画：详情页请求失败（HTTP ${res.status}）。`);
      }
      const document = new HtmlDocument(res.body);
      try {
        let title = document.querySelector(".comics-detail__title")?.text.trim();
        if (!title) throw new Error("包子漫画：详情页结构异常（未找到标题），可能被拦截，请更换主域名后重试。");
        let cover = "";
        for (const sel of ["div.l-content > div > div > amp-img", ".l-content amp-img", ".de-info__wr amp-img", 'meta[property="og:image"]']) {
          const el = document.querySelector(sel);
          const src = el && (el.attributes["src"] || el.attributes["content"]);
          if (src) { cover = src; break; }
        }
        // 页面实际是 <div class="comics-detail__author">，不能加 h2 前缀
        let author = document.querySelector(".comics-detail__author")?.text.trim();
        let tags = document
          .querySelectorAll(".tag-list > span")
          .map((e) => e.text.trim());
        tags = [...tags.filter((e) => e !== "")];
        let updateTime = document
          .querySelector(".supporting-text em")
          ?.text.trim()
          .replace("(", "")
          .replace(")", "");
        if (!updateTime) {
          const getLastChapterText = () => {
            const containers = [
              ...document.querySelectorAll("#chapter-items, #chapters_other_list"),
            ];
            let allChapters = [];
            containers.forEach((container) => {
              const chapters = container.querySelectorAll(".comics-chapters > a");
              allChapters.push(...Array.from(chapters));
            });
            const lastChapter = allChapters[allChapters.length - 1];
            return lastChapter?.querySelector("div > span")?.text.trim() || "暂无更新信息";
          };
          updateTime = getLastChapterText();
        }
        let description = document.querySelector(".comics-detail__desc")?.text.trim() || "";
        let chapters = new Map();
        let i = 0;
        for (let c of document.querySelectorAll(
          "#chapter-items .comics-chapters > a > div > span"
        )) {
          chapters.set(i.toString(), c.text.trim());
          i++;
        }
        for (let c of document.querySelectorAll(
          "#chapters_other_list .comics-chapters > a > div > span"
        )) {
          chapters.set(i.toString(), c.text.trim());
          i++;
        }
        if (i === 0) {
          const spans = Array.from(
            document.querySelectorAll(".comics-chapters > a > div > span")
          ).reverse();
          for (let c of spans) {
            chapters.set(i.toString(), c.text.trim());
            i++;
          }
        }
        let recommend = [];
        for (let c of document.querySelectorAll("div.recommend--item")) {
          if (c.querySelectorAll("div.tag-comic").length > 0) {
            const rTitle = c.querySelector("span")?.text.trim();
            const rCover = c.querySelector("amp-img")?.attributes?.["src"];
            const rHref = c.querySelector("a")?.attributes?.["href"];
            if (!rTitle || !rHref) continue;
            recommend.push({
              id: rHref.split("/").pop(),
              title: rTitle,
              cover: rCover || "",
            });
          }
        }
        let updateDate = updateTime
          .replace(/年/g, "-")
          .replace(/月/g, "-")
          .replace(/日/g, "");

        return new ComicDetails({
          title: title,
          cover: cover,
          description: description,
          tags: {
            作者: author ? [author] : [],
            标签: tags,
          },
          chapters: chapters,
          recommend: recommend,
          updateTime: updateDate,
          url: `${this.baseUrl}/comic/${id}`, // 右上角菜单将显示“复制链接”
        });
      } finally {
        document.dispose();
      }
    },

    loadEp: async (comicId, epId) => {
      const match = String(epId).match(/^(?:(\d+)[_:/-])?(\d+)$/);
      if (!match || !/^[a-z0-9_-]+$/i.test(String(comicId))) throw new Error("包子：章节标识无效，请刷新目录。");
      const section = Number(match[1] || 0), chapter = Number(match[2]);
      const app = "https://appcn.baozimh.com/baozimhapp/comic/chapter/" + comicId + "/" + section + "_" + chapter + ".html";
      const load = async url => {
        const r = await Network.get(url, { "User-Agent": this.userAgent, Referer: this.baseUrl + "/", "cache-time": "no" });
        if (r.status !== 200) throw new Error("包子：阅读页请求失败（HTTP " + r.status + "）。");
        return String(r.body || "");
      };
      let first, start = app;
      try { first = await load(app); }
      catch (_) {
        let failure;
        for (const host of [...new Set([this.baseUrl, "https://" + this.lang + ".webmota.com"])]) {
          start = host + "/user/page_direct?comic_id=" + encodeURIComponent(comicId) + "&section_slot=" + section + "&chapter_slot=" + chapter;
          try { first = await load(start); break; } catch (error) { failure = error; }
        }
        if (first === undefined) throw failure || new Error("包子：没有可用阅读入口。");
      }
      return baoziStandardReadPages(start, { section, chapter }, load, url => {
        const parts = url.match(/^(https:\/\/)([^/]+)(\/.*)$/i);
        if (!parts) throw new Error("包子：图片地址异常。");
        // 带查询串/片段的地址可能带签名，改写主机会失效，原样返回
        if (/[?#]/.test(url)) return url;
        const path = parts[3].replace(/^\/w\d+(?=\/)/, "");
        let domain = this.loadSetting("cdn_domains");
        if (!domain) {
          // 未指定 CDN 时沿用原站主机；s1/s2 轮换线路可能跳到不可达节点，正文图走直连 CDN
          const rotating = /^s[12]\.(?:baozicdn\.com|bzcdn\.net)$/i.test(parts[2]);
          domain = rotating && path.startsWith("/scomic/") ? "as.baozimh.com" : parts[2];
        }
        const setting = this.loadSetting("image_quality");
        // static-tw 系列只提供原图，带 /w640 会 404
        const quality = /^static-tw\./.test(domain)
          ? ""
          : (setting == null ? this.settings.image_quality.default : setting);
        return parts[1] + domain + quality + path;
      }, first);
    },

    onImageLoad: url => ({
      url,
      headers: {
        "User-Agent": this.userAgent,
        "Referer": this.baseUrl + "/",
        "Accept": "image/avif,image/webp,image/*,*/*;q=0.8",
      },
    }),

    // ========== 链接解析（粘贴漫画链接直接跳转） ==========
    link: {
      domains: [
        "bzmgcn.com",
        "baozimhcn.com",
        "webmota.com",
        "kukuc.co",
        "twmanga.com",
        "dinnerku.com",
        "cnbzmg.com",
        "twbzmg.com",
        "dzmanga.com",
        "cn.bzmgcn.com",
        "tw.bzmgcn.com",
        "cn.baozimhcn.com",
        "tw.baozimhcn.com",
        "cn.webmota.com",
        "tw.webmota.com",
        "cn.kukuc.co",
        "tw.kukuc.co",
        "cn.twmanga.com",
        "tw.twmanga.com",
        "cn.dinnerku.com",
        "tw.dinnerku.com",
      ],
      linkToId: (url) => {
        let match = url.match(/\/comic\/([^\/?#]+)/);
        return match ? match[1] : null;
      },
    },
  };
}