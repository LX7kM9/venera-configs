/** @type {import('./_venera_.js')} */
class Gamersky extends ComicSource {
  name = "GamerSky";
  key = "gamersky";
  version = "1.1.0";
  minAppVersion = "1.6.0";
  url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/gamersky.js";

  get headers() {
    return {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
      "Accept-Language": "zh-CN,zh;q=0.9",
      "Cache-Control": "max-age=0",
      "Referer": "https://acg.gamersky.com/"
    };
  }

  get wapHeaders() {
    return {
      "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "zh-CN,zh-Hans;q=0.9",
      "Referer": "https://wap.gamersky.com/"
    };
  }

  fixUrl(u) {
    if (!u) return "";
    if (u.startsWith("//")) return "https:" + u;
    if (u.startsWith("http")) return u;
    if (u.startsWith("/")) return "https://acg.gamersky.com" + u;
    return "https://acg.gamersky.com/" + u;
  }

  parseListItem(a) {
    const href = a.attributes["href"] || "";
    let m = href.match(/\/manhua\/all\/(\d+)\/?/);
    if (m) {
      const bookId = m[1];
      const img = a.querySelector("img");
      const cover = img ? (img.attributes["src"] || img.attributes["data-src"] || "") : "";
      const titleEl = a.querySelector(".tit");
      let title = a.attributes["title"] || (titleEl ? titleEl.text.trim() : "");
      if (!title && img) title = (img.attributes["alt"] || "").trim();
      if (!title) return null;
      const typeEl = a.querySelector(".txt");
      const type = typeEl ? typeEl.text.trim() : "";
      
      return new Comic({
        id: "book:" + bookId,
        title: title,
        cover: this.fixUrl(cover),
        subTitle: type
      });
    }
    m = href.match(/\/manhua\/content\/(\d{6})\/(\d+)\.shtml/);
    if (m) {
      const contentId = m[2];
      const img = a.querySelector("img");
      const cover = img ? (img.attributes["src"] || img.attributes["data-src"] || "") : "";
      const titleEl = a.querySelector(".tit");
      let title = titleEl ? titleEl.text.trim() : "";
      if (!title && img) title = (img.attributes["alt"] || "").trim();
      if (!title) title = a.attributes["title"] || "";
      if (!title) return null;
      const timeEl = a.querySelector(".time");
      const time = timeEl ? timeEl.text.trim() : "";
      return new Comic({
        id: "page:" + contentId,
        title: title,
        cover: this.fixUrl(cover),
        subTitle: time
      });
    }
    return null;
  }

  parseListContainer(root, selector) {
    const seen = new Set();
    const comics = [];
    const links = root.querySelectorAll(selector);
    for (const a of links) {
      const c = this.parseListItem(a);
      if (c && !seen.has(c.id)) {
        seen.add(c.id);
        comics.push(c);
      }
    }
    return comics;
  }

  /* -------------------- 章节解析工具 -------------------- */

  // 从任意形式的链接里取出章节（内容）id
  extractChapterId(url) {
    const p = String(url || "");
    let m = p.match(/\/manhua\/content\/\d+\/(\d+)\.shtml/);
    if (m) return m[1];
    m = p.match(/\/news\/Content-(\d+)\.html/);
    if (m) return m[1];
    m = p.match(/\/(\d+)\.s?html/);
    return m ? m[1] : "";
  }

  // 清洗章节名：去标签、去 [序号]、去书名前缀、去 (2P) 后缀
  cleanChapterName(raw, bookTitle) {
    let name = String(raw || "")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    name = name.replace(/^\[\s*\d+\s*\]\s*/, "").trim();
    const bt = String(bookTitle || "").trim();
    if (bt && name.indexOf(bt) === 0) name = name.substring(bt.length).trim();
    name = name.replace(/\(\s*\d+\s*P\s*\)\s*$/i, "").trim();
    return name;
  }

  // 章节号（支持 第8.5话 这样的半话）
  chapterNumber(name) {
    const m = String(name || "").match(/第\s*(\d+(?:\.\d+)?)\s*(?:[话話章节回]|$)/);
    return m ? parseFloat(m[1]) : null;
  }

  // 章节按话数升序（没有编号的章节保持接口原顺序）
  sortChapters(chapters) {
    const entries = Array.from(chapters.entries());
    if (entries.length < 2) return chapters;
    const nums = entries.map(([, name]) => this.chapterNumber(name));
    if (nums.some(n => n === null)) return chapters;
    const sorted = entries
      .map((e, i) => ({ cid: e[0], name: e[1], num: nums[i], i }))
      .sort((a, b) => (a.num - b.num) || (a.i - b.i));
    const out = new Map();
    for (const x of sorted) out.set(x.cid, x.name);
    return out;
  }

  /**
   * 解析详情页 AJAX 接口的返回。
   * 站点详情页的“章节目录”本身由
   * https://db2.gamersky.com/ContentAjaxNew.aspx?jsondata={type:'getcontentacg',GeneralId:xxx}
   * 返回完整章节数组后在前端渲染（每 60 话一个分页标签），这里直接拿同一份数据。
   * 返回值可能是 jsonp(...) / cb([...]); / ([...])，统一剥壳后再 JSON.parse。
   */
  parseApiChapters(body, bookTitle) {
    const text = String(body || "");
    if (!text) return new Map();

    let jsonText = "";
    const full = text.match(/^\s*[^(]*\(([\s\S]*)\)\s*;?\s*$/);
    if (full) jsonText = full[1];
    if (!jsonText) {
      const start = text.indexOf("[");
      const end = text.lastIndexOf("]");
      if (start >= 0 && end > start) jsonText = text.substring(start, end + 1);
    }
    if (!jsonText) return new Map();

    let list;
    try {
      list = JSON.parse(jsonText);
    } catch (_) {
      return new Map();
    }
    if (!list || typeof list.length !== "number") return new Map();

    const chapters = new Map();
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item) continue;
      const cid = this.extractChapterId(item.Path || item.Url || item.path || "");
      if (!cid) continue;
      let name = this.cleanChapterName(item.Title || "", bookTitle);
      if (!name) name = this.cleanChapterName(item.Subheading || "", bookTitle);
      if (!name) name = cid;
      if (!chapters.has(cid)) chapters.set(cid, name);
    }
    return chapters;
  }

  /**
   * 从阅读页 HTML 里解析“章节目录”弹窗。
   * 站点阅读页结构：
   *   <li data-ganeralid="690900"><a href=".../690900.shtml" title="..."><span class="num">[1]</span>失业偶像 第1话 ...</a></li>
   * 链接文字前面还有一层 <span>，所以不能用 >([^<]+)</a> 这种简单正则；
   * 另外有些漫画（如条漫集）的章节名根本没有“第”字，也不能按“第”过滤。
   */
  parseChaptersFromHtml(html, bookTitle) {
    const text = String(html || "");
    const chapters = new Map();
    if (!text) return chapters;

    // 一、优先匹配带 data-ganeralid 的章节列表项
    const liRe = /<li\b[^>]*data-ganeralid="(\d+)"[^>]*>[\s\S]{0,300}?<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = liRe.exec(text)) !== null) {
      const cid = m[1] || this.extractChapterId(m[2]);
      if (!cid) continue;
      let name = this.cleanChapterName(m[3], bookTitle);
      if (!name) name = this.cleanChapterName(m[2], bookTitle);
      if (!name) name = cid;
      if (!chapters.has(cid)) chapters.set(cid, name);
    }
    if (chapters.size > 0) return chapters;

    // 二、兜底：扫描所有指向漫画章节的链接（要求文字像章节名，避免抓到导航/广告）
    const aRe = /<a\b[^>]*?href="([^"]*?\/manhua\/content\/\d+\/\d+\.shtml)"[^>]*>([\s\S]*?)<\/a>/gi;
    while ((m = aRe.exec(text)) !== null) {
      const cid = this.extractChapterId(m[1]);
      const name = this.cleanChapterName(m[2], bookTitle);
      if (!cid || !name) continue;
      if (!/第|话|話|章|回|集|篇|卷/.test(name)) continue;
      if (!chapters.has(cid)) chapters.set(cid, name);
    }
    return chapters;
  }

  // 请求官方完整章节接口
  async fetchApiChapters(bookId, bookTitle) {
    const jsondata = `{type:'getcontentacg',GeneralId:${bookId},cachetime:300}`;
    const apiUrl = `https://db2.gamersky.com/ContentAjaxNew.aspx?jsondata=${encodeURIComponent(jsondata).replace(/'/g, "%27")}&callback=veneraJSONP`;
    try {
      const res = await Network.get(apiUrl, Object.assign({}, this.headers, {
        "Accept": "*/*",
        "Referer": `https://acg.gamersky.com/manhua/all/${bookId}/`
      }));
      if (res && res.status === 200 && res.body) {
        return this.parseApiChapters(res.body, bookTitle);
      }
    } catch (_) {}
    return new Map();
  }

  // 阅读页兜底：从详情页“在线观看”进入，解析章节目录弹窗
  async fetchChaptersFromReadPage(readUrl, bookTitle) {
    if (!readUrl) return new Map();
    const u = readUrl + (readUrl.indexOf("?") >= 0 ? "&" : "?") + "t=" + Date.now();
    try {
      const res = await Network.get(u, this.headers);
      if (res && res.status === 200 && res.body) {
        return this.parseChaptersFromHtml(res.body, bookTitle);
      }
    } catch (_) {}
    return new Map();
  }

  explore = [{
    title: "GamerSky",
    type: "singlePageWithMultiPart",
    load: async () => {
      let url = "https://acg.gamersky.com/manhua/";
      let res = await Network.get(url, this.headers);
      if (res.status !== 200) throw `加载失败: ${res.status}`;
      let doc = new HtmlDocument(res.body);
      let resData = {};

      const hot = [];
      const hotSeen = new Set();
      for (const a of doc.querySelectorAll(".picY li a")) {
        const c = this.parseListItem(a);
        if (c && !hotSeen.has(c.id)) {
          hotSeen.add(c.id);
          hot.push(c);
        }
      }
      if (hot.length > 0) resData["近期热门"] = hot;

      const latest = [];
      const latestSeen = new Set();
      for (const a of doc.querySelectorAll(".pageContainerData a, .pageContainer a")) {
        const c = this.parseListItem(a);
        if (c && !latestSeen.has(c.id)) {
          latestSeen.add(c.id);
          latest.push(c);
        }
      }
      if (latest.length > 0) resData["最新推荐"] = latest;

      doc.dispose();
      return resData;
    }
  }];

  category = {
    title: "GamerSky",
    parts: [{
      name: "分类",
      type: "fixed",
      categories: ["最新", "恐怖", "搞笑", "爱情", "校园", "亲情", "友情", "BL", "百合", "治愈", "星座"],
      categoryParams: ["news", "675", "4923", "31675", "20031", "41620", "31936", "6689", "28481", "32037", "19803"],
      itemType: "category"
    }]
  };

  categoryComics = {
    load: async (category, param, options, page) => {
      const url = `https://acg.gamersky.com/manhua/${param}/`;
      const res = await Network.get(url, this.headers);
      if (res.status !== 200) throw `加载失败: ${res.status}`;
      const doc = new HtmlDocument(res.body);
      const comics = this.parseListContainer(doc, ".pageContainerData a, .pageContainer a");
      doc.dispose();
      return { comics, maxPage: 1 };
    }
  };

  search = {
    load: async (keyword, options, page) => {
      let comics = [];
      const seen = new Set();

      let urls = [
        "https://acg.gamersky.com/manhua/news/",
        "https://acg.gamersky.com/manhua/"
      ];
      
      for (let url of urls) {
        try {
          let res = await Network.get(url, this.headers);
          if (res.status === 200) {
            let doc = new HtmlDocument(res.body);
            let links = doc.querySelectorAll("a[href]");
            for (let a of links) {
              let c = this.parseListItem(a);
              if (c && !seen.has(c.id) && c.title.includes(keyword)) {
                seen.add(c.id);
                comics.push(c);
              }
            }
            doc.dispose();
          }
        } catch (_) {}
      }

      return { comics, maxPage: 1 };
    },
    optionList: []
  };

  comic = {
    link: {
      domains: ["acg.gamersky.com", "wap.gamersky.com"],
      linkToId: (url) => {
        url = String(url);
        let m = url.match(/\/manhua\/all\/(\d+)\/?/);
        if (m) return "book:" + m[1];
        m = url.match(/\/manhua\/content\/\d{6}\/(\d+)\.shtml/);
        if (m) return "page:" + m[1];
        m = url.match(/\/news\/Content-(\d+)\.html/);
        if (m) return "page:" + m[1];
        return null;
      }
    },

    loadInfo: async (id) => {
      /* 有详情页的连载（book:xxx）：详情页 + 官方章节接口，拿完整章节列表 */
      if (id.startsWith("book:")) {
        const bookId = id.substring(5);
        const url = `https://acg.gamersky.com/manhua/all/${bookId}/`;

        let title = bookId, cover = "", author = "", status = "", type = "", desc = "";
        let readUrl = "";

        try {
          const res = await Network.get(url, this.headers);
          if (res && res.status === 200 && res.body) {
            const doc = new HtmlDocument(res.body);

            const titleEl = doc.querySelector(".MidL1_L .tit");
            if (titleEl && titleEl.text) title = titleEl.text.trim() || title;

            const coverEl = doc.querySelector(".MidL1_L .img img");
            if (coverEl && coverEl.attributes) cover = coverEl.attributes["src"] || "";

            for (const t of doc.querySelectorAll(".MidL1_L .txt")) {
              const text = (t.text || "").trim();
              if (text.startsWith("作者：")) author = text.replace(/^作者：\s*/, "").trim();
              else if (text.startsWith("状态：")) status = text.replace(/^状态：\s*/, "").trim();
              else if (text.startsWith("类型：")) {
                const types = [];
                for (const x of t.querySelectorAll("a")) types.push((x.text || "").trim());
                type = types.join("|");
              }
            }

            const descEl = doc.querySelector(".MidL1_L .tet");
            if (descEl && descEl.text) desc = descEl.text.trim();

            // “在线观看”入口（阅读页有章节目录弹窗，作为接口失败时的兜底）
            for (const a of doc.querySelectorAll("a")) {
              if ((a.text || "").includes("在线观看")) {
                readUrl = this.fixUrl(a.attributes["href"] || "");
                break;
              }
            }

            doc.dispose();
          }
        } catch (_) {}

        // 1) 官方章节接口（详情页前端渲染章节目录用的就是它，返回全部章节）
        let chapters = await this.fetchApiChapters(bookId, title);

        // 2) 接口失败时，用阅读页的章节目录弹窗兜底
        if (chapters.size === 0) {
          chapters = await this.fetchChaptersFromReadPage(readUrl, title);
        }

        // 3) 再兜底：只有一章“最新章节（在线观看）”，保证不会整本书打不开
        if (chapters.size === 0) {
          const cid = this.extractChapterId(readUrl) || bookId;
          chapters.set(cid, "最新章节（在线观看）");
        }

        chapters = this.sortChapters(chapters);

        return new ComicDetails({
          title,
          cover: this.fixUrl(cover),
          description: desc,
          tags: {
            作者: author ? [author] : [],
            状态: status ? [status] : [],
            类型: type ? type.split("|") : []
          },
          chapters,
          url,
          updateTime: ""
        });
      }

      /* 没有详情页的单话（page:xxx）：保持原逻辑，单章展示 */
      if (id.startsWith("page:")) {
        const contentId = id.substring(5);
        const url = `https://wap.gamersky.com/news/Content-${contentId}.html`;
        const res = await Network.get(url, this.wapHeaders);
        if (res.status !== 200) throw `详情加载失败: ${res.status}`;
        const doc = new HtmlDocument(res.body);

        const title = doc.querySelector("h1")?.text?.trim() || contentId;
        const firstImg = doc.querySelector(".gsAreaContextArt img.picact");
        const cover = firstImg ? (firstImg.attributes["src"] || "") : "";
        const authorText = doc.querySelector(".gs_bot_author")?.text?.trim() || "";
        let author = "";
        const am = authorText.match(/作者：([^\s]+)/);
        if (am) author = am[1];

        const chapters = new Map();
        chapters.set(contentId, title);

        doc.dispose();
        return new ComicDetails({
          title,
          cover: this.fixUrl(cover),
          description: "",
          tags: { 作者: author ? [author] : [] },
          chapters,
          url: url,
          updateTime: ""
        });
      }

      throw "Invalid id: " + id;
    },

    loadEp: async (comicId, epId) => {
      const url = `https://wap.gamersky.com/news/Content-${epId}.html`;
      const res = await Network.get(url, this.wapHeaders);
      if (res.status !== 200) throw `章节加载失败: ${res.status}`;
      const doc = new HtmlDocument(res.body);

      const images = [];
      const seen = new Set();
      const imgs = doc.querySelectorAll(".gsAreaContextArt img.picact");
      for (const img of imgs) {
        let src = img.attributes["src"] || img.attributes["data-src"] || "";
        if (!src) continue;
        src = this.fixUrl(src);
        if (!src || seen.has(src)) continue;
        seen.add(src);
        images.push(src);
      }

      doc.dispose();
      if (images.length === 0) throw "No images";
      return { images };
    },

    onImageLoad: (url, comicId, epId) => {
      return {
        headers: {
          "Referer": "https://wap.gamersky.com/",
          "User-Agent": this.wapHeaders["User-Agent"]
        }
      };
    }
  };
}