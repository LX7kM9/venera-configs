/** @type {import('./_venera_.js')} */
class Acgncc extends ComicSource {
  name = "ACGN漫画";
  key = "acgncc";
  version = "1.5.0";
  minAppVersion = "1.6.0";
  url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/acgncc.js";

  static baseUrl = "https://comic.acgn.cc";

  static headers = {
    "User-Agent": "Mozilla/5.0 (Linux; Android 10; Mobile) AppleWebKit/537.36",
    "Referer": "https://comic.acgn.cc/",
  };

  static fixUrl(u) {
    if (!u) return "";
    if (u.startsWith("http")) return u;
    if (u.startsWith("//")) return "https:" + u;
    if (u.startsWith("data:") || u.startsWith("javascript:")) return "";
    return "https://comic.acgn.cc/" + u.replace(/^\//, "");
  }

  static parseListPage(doc) {
    let comics = [];
    let seen = {};
    
    let links = doc.querySelectorAll("a[href]");
    for (let a of links) {
      let href = a.attributes["href"] || "";
      let m = href.match(/manhua-([a-zA-Z0-9_]+)\.htm/);
      if (!m) continue;
      
      let id = m[1];
      if (seen[id]) continue;
      
      let container = a;
      let depth = 0;
      while (container && container.name !== "li" && container.name !== "div" && container.name !== "body" && depth < 4) {
        container = container.parent;
        depth++;
      }
      
      let img = a.querySelector("img") || (container ? container.querySelector("img") : null);
      let cover = "";
      if (img) {
        let src = img.attributes["src"] || img.attributes["data-src"] || img.attributes["data-original"] || "";
        if (src && !src.includes("no_img.gif")) {
          cover = Acgncc.fixUrl(src);
        }
      }
      
      let title = a.attributes["title"] || (img ? img.attributes["alt"] : "") || (a.text || "");
      if (!title.trim() && container && (container.name === "li" || container.name === "div")) {
        title = (container.text || "").trim();
      }
      
      title = title.split(",")[0].replace(/\[.*?\]/g, "").replace(/漫[画畫]/g, "").trim();
      if (!title) title = id;
      if (/登录|注册|下载|App|书架|排行|分类|搜索|首页|字母索引/i.test(title)) continue;
      
      seen[id] = true;
      comics.push(new Comic({
        id: "manhua-" + id,
        title: title,
        cover: cover
      }));
    }
    return comics;
  }

  static parseLi(li) {
    let links = li.querySelectorAll("a[href]");
    let detail = null;
    for (let a of links) {
      let h = a.attributes["href"] || "";
      if (h.indexOf("/manhua-") === 0 || h.indexOf("manhua-") === 0) {
        detail = a;
        break;
      }
    }
    if (!detail) return null;

    let href = detail.attributes["href"];
    let id = href.replace(/^\/?manhua-/, "").replace(/\.htm.*$/, "");
    if (!id) return null;

    let title = detail.attributes["title"] || (detail.text || "").trim();
    let img = li.querySelector("img");
    if (!title && img) title = img.attributes["alt"] || "";
    if (!title) return null;
    title = title.trim();

    let cover = "";
    if (img) {
      let src = img.attributes["src"] || img.attributes["data-src"] || img.attributes["data-original"] || "";
      if (src && !src.includes("no_img.gif")) {
        cover = Acgncc.fixUrl(src);
      }
    }

    return new Comic({ id: "manhua-" + id, title, cover });
  }

  // ========== 关键修改：singlePageWithMultiPart ==========
  explore = [
    {
      title: "ACGN漫画",
      type: "singlePageWithMultiPart",
      load: async () => {
        let res = await Network.get("https://comic.acgn.cc/", Acgncc.headers);
        if (res.status !== 200) throw "加载失败: " + res.status;

        let doc = new HtmlDocument(res.body);
        let parts = {};

        let latest = [];
        let seen = {};
        let latestLis = doc.querySelectorAll(".tabs-panel ul li");
        for (let li of latestLis) {
          let c = Acgncc.parseLi(li);
          if (c && !seen[c.id]) {
            seen[c.id] = true;
            latest.push(c);
          }
        }
        if (latest.length > 0) parts["最新漫畫"] = latest;

        let blocks = doc.querySelectorAll(".tbox3");
        for (let block of blocks) {
          let h3 = block.querySelector("h3");
          let catTitle = h3 ? (h3.text || "").trim() : "";
          if (!catTitle) continue;

          let comics = [];
          let lis = block.querySelectorAll("ul li");
          for (let li of lis) {
            let c = Acgncc.parseLi(li);
            if (c) comics.push(c);
          }
          if (comics.length > 0) parts[catTitle] = comics;
        }

        doc.dispose();
        return parts;
      },
    },
  ];

  category = {
    title: "ACGN漫画",
    parts: [
      {
        name: "主分类",
        type: "fixed",
        categories: ["耽美", "熱血", "後宮", "歷史", "戰爭", "萌系", "宅男腐女", "治癒", "勵志", "武俠", "機戰", "音樂舞蹈", "美食", "職場", "西方魔幻"],
        categoryParams: ["cate-18", "cate-19", "cate-20", "cate-21", "cate-22", "cate-23", "cate-24", "cate-25", "cate-26", "cate-27", "cate-28", "cate-29", "cate-30", "cate-31", "cate-32"],
        itemType: "category",
      },
      {
        name: "次分类",
        type: "fixed",
        categories: ["高清單行本", "冒險", "搞笑", "格鬥", "科幻", "愛情", "偵探", "競技", "魔法", "東方神鬼", "校園", "恐怖", "其他", "四格", "生活親情", "百合", "偽娘", "懸疑"],
        categoryParams: ["cate-33", "cate-1", "cate-2", "cate-3", "cate-4", "cate-5", "cate-6", "cate-7", "cate-8", "cate-9", "cate-10", "cate-11", "cate-12", "cate-13", "cate-14", "cate-15", "cate-16", "cate-17"],
        itemType: "category",
      },
      {
        name: "按字母",
        type: "fixed",
        categories: ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z", "0-9"],
        categoryParams: ["pinyin-a", "pinyin-b", "pinyin-c", "pinyin-d", "pinyin-e", "pinyin-f", "pinyin-g", "pinyin-h", "pinyin-i", "pinyin-j", "pinyin-k", "pinyin-l", "pinyin-m", "pinyin-n", "pinyin-o", "pinyin-p", "pinyin-q", "pinyin-r", "pinyin-s", "pinyin-t", "pinyin-u", "pinyin-v", "pinyin-w", "pinyin-x", "pinyin-y", "pinyin-z", "pinyin-0-9"],
        itemType: "category",
      }
    ]
  };

  categoryComics = {
    load: async (category, param, options, page) => {
      let url = "";
      if (page === 1) {
        url = `${Acgncc.baseUrl}/${param}.htm`;
      } else {
        url = `${Acgncc.baseUrl}/${param}-${page}.htm`; 
      }

      let res = await Network.get(url, Acgncc.headers);
      if (res.status !== 200) throw "加载失败: " + res.status;
      
      let doc = new HtmlDocument(res.body);
      let comics = Acgncc.parseListPage(doc);
      doc.dispose();

      return { comics, maxPage: comics.length > 0 ? page + 1 : page };
    },
    optionList: []
  };

  search = {
    load: async (keyword, options, page) => {
      if (page > 1) return { comics: [], maxPage: 1 }; 
      
      let comics = [];
      let seen = {};
      let k = encodeURIComponent(keyword);
      
      let urls = [
          `https://www.sogou.com/web?query=site%3Acomic.acgn.cc+${k}`,
          `https://www.so.com/s?q=site%3Acomic.acgn.cc+${k}`,
          `https://cn.bing.com/search?q=site%3Acomic.acgn.cc+${k}`,
          `https://m.baidu.com/s?word=site%3Acomic.acgn.cc+${k}`
      ];

      let html = "";
      for (let u of urls) {
          try {
              let r = await Network.get(u, {
                  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
                  "Accept-Language": "zh-CN,zh;q=0.9"
              });
              if (r.status === 200) {
                  html += r.body;
              }
          } catch(e) {}
      }

      let ids = [];
      if (html) {
          let regex = /manhua-([a-zA-Z0-9_]+)/g;
          let match;
          while ((match = regex.exec(html)) !== null) {
              let id = match[1];
              if (id.length > 2 && !seen[id]) {
                  seen[id] = true;
                  ids.push(id);
              }
          }
      }

      if (ids.length > 0) {
          let promises = ids.slice(0, 15).map(async (id) => {
              let title = id;
              try {
                  let res = await Network.get(`https://comic.acgn.cc/manhua-${id}.htm`, Acgncc.headers);
                  if (res.status === 200) {
                      let m = res.body.match(/<title>(.*?)<\/title>/);
                      if (m) {
                          title = m[1].replace(/《|》.*$/g, "").replace(/在[线線]漫[畫画].*$/gi, "").replace(/漫[画畫].*$/gi, "").trim();
                      }
                      let h1m = res.body.match(/<h1>(.*?)<\/h1>/);
                      if (h1m) title = h1m[1].trim();
                  }
              } catch(e) {}
              return new Comic({ id: "manhua-" + id, title: title, cover: `https://image.yqmh.com/mh/${id}.jpg` });
          });
          comics = await Promise.all(promises);
      }

      if (comics.length === 0) {
          try {
              let res = await Network.get("https://comic.acgn.cc/", Acgncc.headers);
              if (res.status === 200) {
                  let doc = new HtmlDocument(res.body);
                  let allComics = Acgncc.parseListPage(doc);
                  doc.dispose();
                  comics = allComics.filter(c => c.title.includes(keyword));
              }
          } catch(e) {}
      }

      return { comics, maxPage: 1 };
    },
    optionList: [],
  };

  comic = {
    link: {
      domains: ["comic.acgn.cc"],
      linkToId: (url) => {
        let m = String(url).match(/manhua-([a-zA-Z0-9_]+)\.htm/);
        return m ? m[1] : null;
      }
    },

    loadInfo: async (id) => {
      let slug = id.indexOf("manhua-") === 0 ? id : "manhua-" + id;
      let url = "https://comic.acgn.cc/" + slug + ".htm";
      let res = await Network.get(url, Acgncc.headers);
      if (res.status !== 200) throw "详情加载失败: " + res.status;

      let doc = new HtmlDocument(res.body);

      let title = slug;
      let h1 = doc.querySelector("h1");
      if (h1 && h1.text) title = h1.text.trim();
      title = title.replace(/漫[画畫].*$/, "").trim() || slug;

      let cover = "";
      let img =
        doc.querySelector(".book-cover img") ||
        doc.querySelector(".detail-cover img") ||
        doc.querySelector(".comic-cover img");
      if (!img) {
        let introImg = doc.querySelector(".box_info2 dd img");
        if (introImg) img = introImg;
      }
      if (img) cover = Acgncc.fixUrl(img.attributes["src"] || "");

      let tags = {};
      let infoLis = doc.querySelectorAll(".load01_r li");
      for (let li of infoLis) {
        let text = (li.text || "").trim();
        if (text.indexOf("漫畫作者：") === 0) {
          let author = text.replace("漫畫作者：", "").trim();
          if (author) tags["作者"] = [author];
        } else if (text.indexOf("漫畫狀態：") === 0) {
          let status = text.replace("漫畫狀態：", "").trim();
          if (status) tags["状态"] = [status];
        } else if (text.indexOf("漫畫類型：") === 0) {
          let type = text.replace("漫畫類型：", "").trim();
          if (type) tags["类型"] = [type];
        } else if (text.indexOf("漫畫分類：") === 0) {
          let cate = text.replace("漫畫分類：", "").trim();
          if (cate) tags["分类"] = [cate];
        } else if (text.indexOf("最新收錄：") === 0) {
          let latest = text.replace("最新收錄：", "").trim();
          if (latest) tags["最新收录"] = [latest];
        }
      }

      let recommend = [];
      let randomLinks = doc.querySelectorAll(".tbox.relation ul li a");
      for (let a of randomLinks) {
        let h = a.attributes["href"] || "";
        if (h.indexOf("manhua-") === 0 || h.indexOf("/manhua-") === 0) {
          let rid = h.replace(/^\/?manhua-/, "").replace(/\.htm.*$/, "");
          let rtitle = a.attributes["title"] || (a.text || "").trim();
          let rimg = a.querySelector("img");
          let rcover = rimg ? Acgncc.fixUrl(rimg.attributes["src"] || "") : "";
          if (rid && rtitle) {
            recommend.push(new Comic({
              id: "manhua-" + rid,
              title: rtitle,
              cover: rcover
            }));
          }
        }
      }

      let chapters = {};
      let links = doc.querySelectorAll("a[href]");
      for (let a of links) {
        let h = a.attributes["href"] || "";
        if (h.indexOf("/view-") !== 0 && h.indexOf("view-") !== 0) continue;
        
        let cid = h.replace(/^\/?view-/, "").replace(/\.htm.*$/, "");
        if (!cid) continue;

        let cname = (a.text || "").trim();
        if (!cname) cname = a.attributes["title"] || cid;
        cname = cname.replace(/漫[画画]$/, "").trim();
        
        chapters[cid] = cname;
      }

      doc.dispose();

      return new ComicDetails({
        title,
        cover,
        description: "",
        tags,
        chapters,
        recommend,
        url,
      });
    },

    loadEp: async (comicId, epId) => {
      let url = "https://comic.acgn.cc/view-" + epId + ".htm";
      let res = await Network.get(url, Acgncc.headers);
      if (res.status !== 200) throw "章节加载失败: " + res.status;

      let doc = new HtmlDocument(res.body);
      let images = [];

      let picDivs = doc.querySelectorAll("#pic_list .pic");
      for (let div of picDivs) {
        let src = div.attributes["_src"];
        if (src) {
          images.push(Acgncc.fixUrl(src));
        }
      }

      if (images.length === 0) {
        let imgs = doc.querySelectorAll("img");
        for (let img of imgs) {
          let src = img.attributes["src"] || "";
          if (src.indexOf("/themes/") >= 0 || src.indexOf("/media/") >= 0) continue;
          if (/logo/i.test(src)) continue;
          if (src.indexOf("img.acgn.cc") < 0) continue; 
          images.push(Acgncc.fixUrl(src));
        }
      }

      doc.dispose();
      return { images };
    },
  };
}