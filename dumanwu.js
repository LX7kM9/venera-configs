/** @type {import('./_venera_.js')} */
class Dumanwu extends ComicSource {
  name = "读漫屋";
  key = "dumanwu";
  version = "17.0.0";
  minAppVersion = "1.6.0";
  url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/dumanwu.js";

  settings = {
    domains: {
      title: "选择域名",
      type: "select",
      options: [
        { value: "http://dumanwu1.com", text: "dumanwu1.com (主站)" },
        { value: "http://m.dumanwu1.com", text: "m.dumanwu1.com (移动)" }
      ],
      default: "http://dumanwu1.com"
    }
  };

  get baseUrl() {
    var u = this.loadSetting("domains");
    if (!u || ("" + u).indexOf("dumanwu1.com") < 0) u = "http://dumanwu1.com";
    if (u.charAt(u.length - 1) === "/") u = u.substring(0, u.length - 1);
    return u;
  }

  get headers() {
    return {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      "Referer": this.baseUrl + "/"
    };
  }

  fixUrl(u) {
    if (!u) return "";
    u = this.cleanUrl(u);
    if (!u) return "";
    if (u.indexOf("http") === 0) return u;
    if (u.indexOf("//") === 0) return "https:" + u;
    var base = this.baseUrl;
    if (u.charAt(0) === "/") u = u.substring(1);
    return base + "/" + u;
  }

  cleanUrl(u) {
    if (!u) return "";
    u = ("" + u).replace(/&amp;/g, "&").replace(/&#38;/g, "&").trim();
    if (!u) return "";
    if (u.indexOf("load.gif") >= 0) return "";
    if (u.indexOf("loading") >= 0) return "";
    if (u.indexOf("/static/images/") >= 0) return "";
    return u;
  }

  // ============================================================
  // 列表解析
  // ============================================================
  parseComicItem(item) {
    var a = item.querySelector("a");
    if (!a) return null;
    var href = (a.attributes && a.attributes["href"]) || "";
    var m = href.match(/\/([A-Za-z0-9_]+)\/?$/);
    if (!m) {
      m = href.match(/\/([A-Za-z0-9_]+)\//);
    }
    if (!m) return null;
    var id = m[1];

    var titleEl = item.querySelector(".detail-title") || item.querySelector("h2") || item.querySelector("h3") || item.querySelector(".title");
    var title = titleEl ? (titleEl.text || "").trim() : "";
    if (!title && a.attributes && a.attributes["title"]) title = ("" + a.attributes["title"]).trim();
    if (!title) return null;

    var img = item.querySelector("img");
    var cover = "";
    if (img && img.attributes) {
      cover = img.attributes["data-src"] || img.attributes["src"] || "";
    }

    var subTitle = "";
    var info = item.querySelector(".simple-info");
    if (info) {
      var ps = info.querySelectorAll("p");
      if (ps.length > 0) subTitle = (ps[0].text || "").trim();
    }

    return new Comic({
      id: id,
      title: title,
      subTitle: subTitle,
      cover: this.fixUrl(cover)
    });
  }

  parseListItems(doc, selector) {
    var result = [];
    var lis = doc.querySelectorAll(selector);
    for (var i = 0; i < lis.length; i++) {
      try {
        var c = this.parseComicItem(lis[i]);
        if (c) result.push(c);
      } catch (e) {}
    }
    return result;
  }

  // ============================================================
  // 探索
  // ============================================================
  explore = [{
    title: "读漫屋",
    type: "singlePageWithMultiPart",
    load: async () => {
      var res = await Network.get(this.baseUrl, this.headers);
      if (res.status !== 200) throw "加载失败: " + res.status;
      var doc = new HtmlDocument(res.body);
      var result = {};
      try {
        var blocks = doc.querySelectorAll(".view-list");
        for (var i = 0; i < blocks.length; i++) {
          var block = blocks[i];
          var titleEl = block.querySelector("h3");
          if (!titleEl) continue;
          var title = (titleEl.text || "").trim();
          if (!title) continue;
          var comics = this.parseListItems(block, ".view-ul li");
          if (comics.length > 0) result[title] = comics;
        }
      } finally {
        if (doc.dispose) doc.dispose();
      }
      return result;
    }
  }];

  // ============================================================
  // 分类
  // ============================================================
  category = {
    title: "读漫屋",
    parts: [
      {
        name: "按题材",
        type: "fixed",
        categories: ["冒险", "热血", "都市", "玄幻", "悬疑", "耽美", "恋爱", "生活", "搞笑", "穿越", "修真", "后宫", "女主", "古风", "连载", "完结"],
        categoryParams: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16"],
        itemType: "category"
      }
    ]
  };

  categoryComics = {
    load: async (category, param, options, page) => {
      var url = this.baseUrl + "/sort/" + param + "?page=" + page;
      var res = await Network.get(url, this.headers);
      if (res.status !== 200) throw "加载失败: " + res.status;
      var doc = new HtmlDocument(res.body);
      var comics;
      try {
        comics = this.parseListItems(doc, "ol.rank-list > li, ul.rank-list > li");
      } finally {
        if (doc.dispose) doc.dispose();
      }
      return { comics: comics, maxPage: comics.length > 0 ? page + 1 : page };
    },
    optionList: []
  };

  // ============================================================
  // 搜索：站点自带的 /s 接口，一次请求拿到全部结果
  // 旧实现靠遍历 16 个分类 × 20 页（320 次请求）来“搜索”，
  // 既慢又会创建大量 HtmlDocument 导致卡顿，且结果不全。
  // ============================================================
  search = {
    load: async (keyword, options, page) => {
      if (page > 1) return { comics: [], maxPage: 1 };
      var kw = ("" + (keyword || "")).trim();
      if (!kw) return { comics: [], maxPage: 1 };

      var headers = {
        "User-Agent": this.headers["User-Agent"],
        "Accept": "application/json, text/javascript, */*; q=0.01",
        "Accept-Language": this.headers["Accept-Language"],
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        "Referer": this.baseUrl + "/"
      };

      var res = await Network.post(this.baseUrl + "/s", headers, "k=" + encodeURIComponent(kw));
      if (res.status !== 200) throw "搜索失败: " + res.status;

      var data = null;
      try {
        data = JSON.parse(res.body);
      } catch (e) {
        throw "搜索解析失败";
      }

      // code: "200" 成功 / "201" 无结果 / "-1" 关键字不合规
      if (!data || data.code !== "200" || !data.data) {
        return { comics: [], maxPage: 1 };
      }

      var comics = [];
      var seen = {};
      for (var i = 0; i < data.data.length; i++) {
        var it = data.data[i];
        if (!it || !it.id || !it.name) continue;
        if (seen[it.id]) continue;
        seen[it.id] = true;
        comics.push(new Comic({
          id: "" + it.id,
          title: ("" + it.name).trim(),
          subTitle: it.remarks ? ("" + it.remarks).trim() : "",
          cover: this.fixUrl(it.imgurl)
        }));
      }
      return { comics: comics, maxPage: 1 };
    }
  };

  // ============================================================
  // 详情 / 章节
  // ============================================================
  comic = {
    link: {
      domains: ["dumanwu1.com", "m.dumanwu1.com"],
      linkToId: (url) => {
        try {
          var u = url;
          if (u.indexOf("?") > -1) u = u.split("?")[0];
          var parts = u.split("/");
          for (var i = parts.length - 1; i >= 0; i--) {
            if (parts[i].length > 0 && parts[i].indexOf(".") === -1) return parts[i];
          }
          return null;
        } catch (e) { return null; }
      }
    },

    loadInfo: async (id) => {
      var url = this.baseUrl + "/" + id + "/";
      var res = await Network.get(url, this.headers);
      if (res.status !== 200) throw "详情加载失败: " + res.status;

      var title = id;
      var cover = "";
      var author = "";
      var description = "";
      var chapterPairs = [];

      var doc = new HtmlDocument(res.body);
      try {
        var titleNode = doc.querySelector("h1.banner-title");
        if (titleNode && titleNode.text) title = ("" + titleNode.text).trim() || id;

        var bannerImg = doc.querySelector(".banner-pic");
        if (bannerImg && bannerImg.attributes) {
          cover = bannerImg.attributes["data-src"] || bannerImg.attributes["src"] || "";
        }

        var authorNode = doc.querySelector(".cartoon-introduction .author");
        if (authorNode && authorNode.text) {
          var am = ("" + authorNode.text).match(/作者[:：]\s*([^\s\u00a0]+)/);
          if (am) author = am[1];
        }

        var descNode = doc.querySelector(".cartoon-introduction .introduction");
        if (descNode && descNode.text) description = ("" + descNode.text).trim();

        var chapterLinks = doc.querySelectorAll(".chaplist-box ul li a");
        for (var i = 0; i < chapterLinks.length; i++) {
          var link = chapterLinks[i];
          var lattrs = link.attributes || {};
          var href = lattrs["href"] || "";
          if (!href || href.indexOf("javascript:") === 0) continue;
          var mm = href.match(/\/([^\/]+)\/([^\/]+)\.html/);
          if (!mm || mm[1] !== id) continue;
          var ctitle = ("" + (link.text || "")).trim();
          if (!ctitle || ctitle.indexOf("APP") >= 0) continue;
          chapterPairs.push([mm[2], ctitle]);
        }
      } finally {
        if (doc.dispose) doc.dispose();
      }

      // 详情页只显示最近 20 章，其余章节由 /morechapter 返回（新->旧）
      try {
        var moreHeaders = {
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Requested-With": "XMLHttpRequest",
          "User-Agent": this.headers["User-Agent"],
          "Referer": this.baseUrl + "/" + id + "/"
        };
        var moreRes = await Network.post(this.baseUrl + "/morechapter", moreHeaders, "id=" + encodeURIComponent(id));
        if (moreRes && moreRes.status === 200 && moreRes.body) {
          var data = JSON.parse(moreRes.body);
          if (data && ("" + data.code) === "200" && data.data && data.data.length) {
            for (var j = 0; j < data.data.length; j++) {
              var ch = data.data[j];
              if (!ch || !ch.chapterid || !ch.chaptername) continue;
              if (("" + ch.chaptername).indexOf("APP") >= 0) continue;
              chapterPairs.push([ch.chapterid, ("" + ch.chaptername).trim()]);
            }
          }
        }
      } catch (e) {}

      // 去重（保留详情页里较新的那一段）+ 反转成正序
      var seen = {};
      var unique = [];
      for (var x = 0; x < chapterPairs.length; x++) {
        if (!seen[chapterPairs[x][0]]) {
          seen[chapterPairs[x][0]] = true;
          unique.push(chapterPairs[x]);
        }
      }
      unique.reverse();

      var chapters = new Map();
      for (var y = 0; y < unique.length; y++) chapters.set(unique[y][0], unique[y][1]);

      var tags = {};
      if (author) tags["作者"] = [author];

      var updateTime = "";
      var dm = res.body.match(/property="og:date"\s+content="([^"]+)"/);
      if (dm && /^\d{4}-\d{2}-\d{2}/.test(dm[1])) {
        updateTime = dm[1].substring(0, 10);
      }

      return new ComicDetails({
        title: title,
        cover: this.fixUrl(cover),
        description: description,
        tags: tags,
        chapters: chapters,
        updateTime: updateTime,
        url: url
      });
    },

    loadEp: async (comicId, epId) => {
      var url = this.baseUrl + "/" + comicId + "/" + epId + ".html";
      var res = await Network.get(url, {
        "User-Agent": this.headers["User-Agent"],
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        "Referer": this.baseUrl + "/" + comicId + "/"
      });
      if (res.status !== 200) throw "章节加载失败: " + res.status;

      var images = this.extractImages(res.body);
      if (!images || images.length === 0) throw "未获取到图片，解析失败";
      return { images: images };
    }
  };

  // ============================================================
  // 章节图片解密
  //
  // 站点把图片数组 JSON 用 8 字节密钥循环异或，再做 Base64，
  // 塞进页面里的 eval(p,a,c,k,e,d) 混淆块中的 __c0rst96。
  // 密钥按 .readerContainer[data-id] 从 all2.js 里的 10 把中选一把。
  // 这里直接实现算法，不再 eval all2.js，速度快且不依赖 jQuery。
  // ============================================================
  keys() {
    // 对应 all2.js?v=2.3 中的 10 把 Base64 密钥
    return [
      "c21raHkyNTg=",
      "c21rZDk1ZnY=",
      "bWQ0OTY5NTI=",
      "Y2Rjc2R3cQ==",
      "dmJmc2EyNTY=",
      "Y2F3ZjE1MWM=",
      "Y2Q1NmN2ZGE=",
      "OGtpaG50OQ==",
      "ZHNvMTV0bG8=",
      "NWtvNnBsaHk="
    ];
  }

  // Base64 -> 每个字节对应的字符（二进制字符串）
  b64decode(str) {
    var out = "";
    if (!str) return out;
    var buf = 0;
    var bits = 0;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      var v;
      if (c >= 65 && c <= 90) v = c - 65;
      else if (c >= 97 && c <= 122) v = c - 71;
      else if (c >= 48 && c <= 57) v = c + 4;
      else if (c === 43) v = 62;
      else if (c === 47) v = 63;
      else continue; // '=' 或空白
      buf = (buf << 6) | v;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out += String.fromCharCode((buf >> bits) & 0xff);
        buf = buf & ((1 << bits) - 1);
      }
    }
    return out;
  }

  extractImages(html) {
    // 1) 少数老页面直接明文给出图片地址
    var plain = this.matchImageUrls(html);
    if (plain.length > 0) return this.dedup(plain);

    // 2) 新版加密页面
    var decoded = this.decodeChapterImages(html);
    if (decoded && decoded.length > 0) return this.dedup(decoded);

    // 3) 旧的 Packer 兜底
    return this.dedup(this.extractFromPacker(html));
  }

  decodeChapterImages(html) {
    var secret = this.extractSecret(html);
    if (!secret) return null;

    var keyIndex = this.extractKeyIndex(html);
    var keys = this.keys();
    var order = [];
    if (keyIndex >= 0 && keyIndex < keys.length) order.push(keyIndex);
    for (var i = 0; i < keys.length; i++) {
      if (i !== keyIndex) order.push(i);
    }

    for (var n = 0; n < order.length; n++) {
      try {
        var urls = this.decodeWithKey(secret, keys[order[n]]);
        if (urls && urls.length > 0) return urls;
      } catch (e) {}
    }
    return null;
  }

  decodeWithKey(secretB64, keyB64) {
    var data = this.b64decode(secretB64);
    var key = this.b64decode(keyB64);
    if (!data || !key) return null;
    var mid = "";
    for (var i = 0; i < data.length; i++) {
      mid += String.fromCharCode(data.charCodeAt(i) ^ key.charCodeAt(i % key.length));
    }
    var json = this.b64decode(mid);
    var arr = JSON.parse(json);

    var list = null;
    if (arr && typeof arr.length === "number") {
      list = arr;
    } else if (arr && arr.data && typeof arr.data.length === "number") {
      list = arr.data;
    } else if (arr && arr.list && typeof arr.list.length === "number") {
      list = arr.list;
    } else if (arr && typeof arr === "object") {
      list = [];
      for (var name in arr) {
        if (typeof arr[name] === "string") list.push(arr[name]);
      }
    }
    if (!list) return null;

    var out = [];
    for (var j = 0; j < list.length; j++) {
      var u = list[j];
      if (typeof u === "string" && u.indexOf("http") === 0) out.push(this.fixUrl(u));
    }
    return out;
  }

  // 从 eval(p,a,c,k,e,d) 块里还原出 __c0rst96
  extractSecret(html) {
    if (!html) return null;
    var m = html.match(/eval\(function\(p,a,c,k,e,d\)[\s\S]*?\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\),0,\{?\}\)\)/);
    if (!m) return null;

    try {
      var unpacked = this.unpack(m[1], parseInt(m[2], 10), parseInt(m[3], 10), m[4].split("|"));
      var sm = unpacked.match(/__c0rst96\s*=\s*["']([^"']+)["']/);
      if (sm) return sm[1];
    } catch (e) {}

    // 解包失败时，直接从混淆表里取最长的 Base64 段
    try {
      var parts = m[4].split("|");
      var best = "";
      for (var i = 0; i < parts.length; i++) {
        var p = parts[i];
        if (p.length > best.length && /^[A-Za-z0-9+\/=]+$/.test(p)) best = p;
      }
      if (best.length > 100) return best;
    } catch (e) {}

    return null;
  }

  extractKeyIndex(html) {
    if (!html) return -1;
    var tag = html.match(/<div[^>]*readerContainer[^>]*>/);
    if (!tag) return -1;
    var dm = tag[0].match(/data-id\s*=\s*"(\d+)"/);
    if (!dm) return -1;
    return parseInt(dm[1], 10);
  }

  dedup(arr) {
    var out = [];
    var seen = {};
    for (var i = 0; i < arr.length; i++) {
      if (!arr[i] || seen[arr[i]]) continue;
      seen[arr[i]] = true;
      out.push(arr[i]);
    }
    return out;
  }

  matchImageUrls(text) {
    var result = [];
    if (!text) return result;
    text = ("" + text).replace(/&amp;/g, "&").replace(/&#38;/g, "&");
    var re = /https?:\/\/[^"'\s\\<>]+/g;
    var m;
    while ((m = re.exec(text)) !== null) {
      var u = m[0];
      if ((u.indexOf("shimolife") >= 0 || u.indexOf("zhuxiaobang") >= 0) && u.indexOf("ecombdimg") < 0 && u.indexOf("load.gif") < 0) {
        result.push(u);
      }
    }
    return result;
  }

  extractFromPacker(html) {
    var result = [];
    var packerRe = /eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\),0,\{\}\)\)/g;
    var m;
    while ((m = packerRe.exec(html)) !== null) {
      try {
        var unpacked = this.unpack(m[1], parseInt(m[2], 10), parseInt(m[3], 10), m[4].split("|"));
        var urls = this.matchImageUrls(unpacked);
        for (var i = 0; i < urls.length; i++) result.push(urls[i]);
      } catch (e) {}
    }
    return result;
  }

  unpack(p, a, c, k) {
    var e = function (n) {
      return (n < a ? "" : e(parseInt(n / a))) + ((n = n % a) > 35 ? String.fromCharCode(n + 29) : n.toString(36));
    };
    while (c--) {
      if (k[c]) {
        var token = e(c);
        var reg = new RegExp("\\b" + token + "\\b", "g");
        p = p.replace(reg, k[c]);
      }
    }
    return p;
  }
}