/** @type {import('./_venera_.js')} */
class Dingmanhua extends ComicSource {
  name = "顶漫画";
  key = "dingmanhua";
  version = "1.8.2";
  minAppVersion = "1.0.0";
  url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/dingmanhua.js";

  settings = {
    domains: {
      title: "选择域名",
      type: "select",
      options: [
        { value: "https://www.dingmanhua.com", text: "https://www.dingmanhua.com (主站)" }
      ],
      default: "https://www.dingmanhua.com"
    }
  };

  get baseUrl() {
    return this.loadSetting("domains") || "https://www.dingmanhua.com";
  }

  get headers() {
    return {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      "Referer": this.baseUrl + "/"
    };
  }

  fixUrl(u) {
    if (!u) return "";
    if (u.indexOf("http") === 0) return u;
    if (u.indexOf("//") === 0) return "https:" + u;
    return this.baseUrl.replace(/\/$/, "") + "/" + u.replace(/^\//, "");
  }

  parseComicList(doc) {
    var comics = [];
    var seen = {};
    var cards = doc.querySelectorAll('.manga-card');
    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      var a = card.querySelector('a');
      if (!a) continue;
      var href = a.attributes.href || "";
      var m = href.match(/\/comic\/(\d+)\.html/);
      if (!m) continue;
      var id = m[1];
      if (seen[id]) continue;
      
      var titleEl = card.querySelector('.manga-title');
      var title = titleEl ? titleEl.text.trim() : "";
      if (!title) continue;
      
      var img = card.querySelector('img');
      var cover = "";
      if (img) {
        cover = img.attributes['data-src'] || img.attributes['src'] || "";
        if (cover.indexOf('loading.svg') !== -1 || cover.indexOf('/resource') === 0) {
          cover = img.attributes['data-src'] || "";
        }
      }
      
      var badgeEl = card.querySelector('.chapter-badge');
      var update = badgeEl ? badgeEl.text.trim() : "";
      
      seen[id] = true;
      comics.push(new Comic({
        id: id,
        title: title,
        cover: this.fixUrl(cover),
        description: update
      }));
    }
    return comics;
  }

  // ========== 关键修改：singlePageWithMultiPart ==========
  explore = [{
    title: "顶漫画",
    type: "singlePageWithMultiPart",
    load: async () => {
      var url = this.baseUrl;
      var res = await Network.get(url, this.headers);
      if (res.status !== 200) throw new Error("加载失败: " + res.status);
      var doc = new HtmlDocument(res.body);
      
      var parts = {};
      var sections = doc.querySelectorAll('.section');
      for (var i = 0; i < sections.length; i++) {
        var sec = sections[i];
        var titleEl = sec.querySelector('.section-head h2');
        var grid = sec.querySelector('.manga-grid');
        if (titleEl && grid) {
          var title = titleEl.text.trim();
          var comics = this.parseComicList(sec);
          if (comics.length > 0) {
            parts[title] = comics;
          }
        }
      }
      
      doc.dispose();
      return parts;
    }
  }];

  category = {
    title: "顶漫画",
    parts: [
      {
        name: "按标签",
        type: "fixed",
        categories: ["全部", "悬疑", "欢乐", "搞笑", "玄幻", "冒险", "爱情", "百合", "推理", "热血", "异界", "轻改", "奇幻", "校园", "妹控", "生活", "竞技", "同人", "伪娘", "东方", "美食", "格斗", "战争", "舰娘", "治愈", "魔幻", "职场", "性转", "萌系", "后宫", "节操", "魔法", "科幻", "穿越", "仙侠", "都市", "异能", "网游", "短篇", "女主", "恐怖", "重生", "日常", "侦探", "言情", "生存", "武侠", "系统", "励志", "末世", "转生", "长篇", "修仙", "末日", "灵异", "游戏", "爱倩", "销毁", "病娇", "音乐", "爆笑", "机战", "复仇", "舞蹈", "战斗", "逆袭", "历史", "恋爱", "养成", "四格", "宫廷", "诡异", "惊悚", "耽美", "彩色", "其他", "TL", "宅系", "FATE", "C103", "C105", "歡樂向", "愛情", "冒險", "神鬼", "轻小说", "格鬥", "後宮", "C106", "C107", "穿越 ", "性转换", "AA", "C108"],
        categoryParams: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23", "24", "25", "26", "27", "28", "29", "30", "31", "32", "33", "34", "35", "36", "37", "38", "39", "40", "41", "42", "43", "44", "45", "46", "47", "48", "49", "50", "51", "52", "53", "54", "55", "56", "57", "58", "59", "60", "61", "62", "63", "64", "65", "66", "67", "68", "69", "70", "71", "72", "73", "74", "75", "76", "77", "78", "79", "80", "81", "82", "83", "84", "85", "86", "87", "88", "89", "90", "91", "92", "93"],
        itemType: "category"
      }
    ]
  };

  categoryComics = {
    load: async (category, param, options, page) => {
      var t = param ? param : "0";
      
      var c = "0";
      if (options && options.length > 0) {
        var optStr = String(options[0]);
        var parts = optStr.split("-");
        if (parts.length > 0 && parts[0] !== "") {
          c = parts[0];
        }
      }
      
      var url = this.baseUrl + "/sort?category=" + c + "&tag=" + t + "&page=" + page;
      var res = await Network.get(url, this.headers);
      if (res.status !== 200) throw new Error("加载失败: " + res.status);
      var doc = new HtmlDocument(res.body);
      
      var comics = this.parseComicList(doc);
      
      if (comics.length === 0) {
        doc.dispose();
        throw new Error("暂无符合条件的漫画");
      }
      
      var pageInfoEl = doc.querySelector('.pagination-info');
      var pageInfo = pageInfoEl ? pageInfoEl.text.trim() : "";
      var maxPage = page;
      if (pageInfo) {
        var match = pageInfo.match(/of\s+(\d+)/);
        if (match) maxPage = parseInt(match[1]);
      } else {
        var nextBtn = doc.querySelector('.next-page');
        if (nextBtn && nextBtn.attributes.class.indexOf('disable') === -1) {
          maxPage = page + 1;
        }
      }
      
      doc.dispose();
      return { comics: comics, maxPage: maxPage };
    },
    optionList: [
      {
        label: "分类", 
        options: [
          "0-全部",
          "1-日本漫画",
          "3-大陆漫画",
          "4-韩国漫画",
          "14-港台漫画",
          "15-漫画"
        ]
      }
    ]
  };

  search = {
    load: async (keyword, options, page) => {
      var url = this.baseUrl + "/search?query=" + encodeURIComponent(keyword) + "&page=" + page;
      var res = await Network.get(url, this.headers);
      if (res.status !== 200) throw new Error("搜索失败: " + res.status);
      var doc = new HtmlDocument(res.body);
      
      var comics = this.parseComicList(doc);
      
      if (comics.length === 0) {
        doc.dispose();
        throw new Error("暂无符合条件的漫画");
      }
      
      var pageInfoEl = doc.querySelector('.pagination-info');
      var pageInfo = pageInfoEl ? pageInfoEl.text.trim() : "";
      var maxPage = page;
      if (pageInfo) {
        var match = pageInfo.match(/of\s+(\d+)/);
        if (match) maxPage = parseInt(match[1]);
      } else {
        var nextBtn = doc.querySelector('.next-page');
        if (nextBtn && nextBtn.attributes.class.indexOf('disable') === -1) {
          maxPage = page + 1;
        }
      }
      
      doc.dispose();
      return { comics: comics, maxPage: maxPage };
    }
  };

  comic = {
    link: {
      domains: ["www.dingmanhua.com", "dingmanhua.com"],
      linkToId: (url) => {
        var m = String(url).match(/\/comic\/(\d+)\.html/);
        return m ? m[1] : null;
      }
    },

    loadInfo: async (id) => {
      var url = this.baseUrl + "/comic/" + id + ".html";
      var res = await Network.get(url, this.headers);
      if (res.status !== 200) throw new Error("详情加载失败: " + res.status);
      var doc = new HtmlDocument(res.body);
      
      var titleEl = doc.querySelector('.manga-title');
      var title = titleEl ? titleEl.text.trim() : id;
      
      var coverEl = doc.querySelector('.manga-cover img');
      var cover = coverEl ? coverEl.attributes.src : "";
      
      var authorEl = doc.querySelector('.meta-author .meta-value');
      var author = authorEl ? authorEl.text.trim() : "";
      
      var statusEl = doc.querySelector('.meta-status span:last-child');
      var status = statusEl ? statusEl.text.trim() : "";
      
      var updateEl = doc.querySelector('.meta-latest span');
      var update = updateEl ? updateEl.text.trim() : "";
      
      var updateTimeEl = doc.querySelector('.meta-updated .meta-value');
      var updateTime = updateTimeEl ? updateTimeEl.text.trim() : "";
      
      var descEl = doc.querySelector('#mangaDescription');
      var description = descEl ? descEl.text.trim() : "";
      
      var tags = [];
      var tagEls = doc.querySelectorAll('.manga-tags .tag');
      for (var i = 0; i < tagEls.length; i++) {
        var text = tagEls[i].text.trim();
        if (text) tags.push(text);
      }
      
      var chaptersArr = [];
      var chapterLinks = doc.querySelectorAll('.chapters-grid a');
      for (var j = 0; j < chapterLinks.length; j++) {
        var link = chapterLinks[j];
        var href = link.attributes.href || "";
        var cid = href.split("-").pop().replace(".html", "");
        var ctitleEl = link.querySelector('.chapter-title');
        var ctitle = ctitleEl ? ctitleEl.text.trim() : link.text.trim();
        if (cid && ctitle) {
          chaptersArr.push({ id: cid, name: ctitle });
        }
      }
      
      chaptersArr.reverse();
      
      var chapters = new Map();
      for (var k = 0; k < chaptersArr.length; k++) {
        chapters.set(chaptersArr[k].id, chaptersArr[k].name);
      }
      
      doc.dispose();

      var tagsObj = { "作者": [author], "状态": [status], "更新": [update] };
      if (tags.length > 0) {
        tagsObj["标签"] = tags;
      }

      return new ComicDetails({
        title: title,
        cover: this.fixUrl(cover),
        description: description,
        tags: tagsObj,
        chapters: chapters,
        updateTime: updateTime,
        url: url
      });
    },

    loadEp: async (comicId, epId) => {
      var url = this.baseUrl + "/chapter/" + comicId + "-" + epId + ".html";
      var res = await Network.get(url, this.headers);
      if (res.status !== 200) throw new Error("章节加载失败: " + res.status);
      
      var images = [];
      var numMatch = res.body.match(/var\s+num\s*=\s*eval\("(\d+)"\)/);
      var pasdMatch = res.body.match(/var\s+pasd\s*=\s*"([^"]+)"/);
      
      if (numMatch && pasdMatch) {
        var num = parseInt(numMatch[1]);
        var pasd = pasdMatch[1];
        for (var i = 1; i <= num; i++) {
          images.push(this.fixUrl(pasd + i + '.webp'));
        }
      }
      
      if (images.length === 0) {
        var doc = new HtmlDocument(res.body);
        var imgNodes = doc.querySelectorAll('.images img, .comic-image');
        for (var j = 0; j < imgNodes.length; j++) {
          var img = imgNodes[j];
          var src = img.attributes['data-src'] || img.attributes['src'] || '';
          if (src && src.indexOf('loading.svg') === -1 && src.indexOf('http') === 0) {
            images.push(this.fixUrl(src));
          }
        }
        doc.dispose();
      }
      
      if (images.length === 0) {
        throw new Error("No images found");
      }
      
      return { images: images };
    },

    onImageLoad: (url, comicId, epId) => {
      return {
        headers: {
          "User-Agent": this.headers["User-Agent"],
          "Referer": this.baseUrl + "/"
        }
      };
    }
  };
}