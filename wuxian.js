class WuXian extends ComicSource {
    name = "无限动漫"
    key = "wuxian"
    version = "1.2.0"
    minAppVersion = "1.6.0"
    url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/wuxian.js"

    get baseUrl() { return "https://www.8comic.com"; }
    get comicBaseUrl() { return "https://articles.onemoreplace.tw"; }

    get headers() {
        return {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Referer": this.baseUrl + "/",
            "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
            "cache-time": "no"
        };
    }

    get imageHeaders() {
        return {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept": "image/avif,image/webp,image/png,image/jpeg;q=0.9,*/*;q=0.5",
            "http_client": "dart:io"
        };
    }

    _attr(el, name) {
        if (!el) return "";
        if (el.attributes) {
            let v = el.attributes[name];
            if (v !== undefined && v !== null) return String(v).trim();
        }
        try {
            if (typeof el.getAttribute === "function") {
                let v = el.getAttribute(name);
                if (v !== undefined && v !== null) return String(v).trim();
            }
        } catch (e) {}
        return "";
    }

    qsa(root, selectors) {
        let out = [];
        let seen = new Set();
        for (let sel of selectors) {
            let list = null;
            try { list = root.querySelectorAll(sel); } catch (e) { list = null; }
            if (!list) continue;
            let arr = [];
            try { arr = Array.from(list); } catch (e) {
                let len = list.length !== undefined ? list.length : 0;
                for (let i = 0; i < len; i++) if (list[i]) arr.push(list[i]);
            }
            for (let el of arr) {
                if (el && !seen.has(el)) { seen.add(el); out.push(el); }
            }
        }
        return out;
    }

    qs(root, selectors) {
        let list = this.qsa(root, selectors);
        return list.length > 0 ? list[0] : null;
    }

    absUrl(url) {
        if (!url) return "";
        let u = String(url).trim();
        if (!u || u === "#") return "";
        if (u.startsWith("//")) return "https:" + u;
        if (u.startsWith("http")) return u;
        return this.baseUrl + (u.startsWith("/") ? "" : "/") + u;
    }

    _toStr(body) {
        if (body === null || body === undefined) return "";
        if (typeof body === "string") return body;
        try { return String(body); } catch (e) { return ""; }
    }

    parseList(doc) {
        let comics = new Map();
        if (!doc) return [];
        let cards = this.qsa(doc, ["article.cu-card", "a.comicpic_col6", ".cat2_list a"]);
        for (let card of cards) {
            let href = this._attr(card, "href");
            if (!href) {
                let a = this.qs(card, [".cu-title", "a.cu-cover", "a[href]"]);
                if (a) href = this._attr(a, "href");
            }
            let m = String(href).match(/\/html\/(\d{1,14})\.html/);
            if (!m) continue;
            let id = m[1];
            if (comics.has(id)) continue;

            let title = "";
            let titleEl = this.qs(card, ["li.nowraphide"]);
            if (titleEl) title = (titleEl.text || "").trim();
            if (!title) {
                let tEl = this.qs(card, [".cu-title"]);
                if (tEl) title = (tEl.text || "").trim();
            }
            if (!title) title = this._attr(card, "title");
            if (!title) continue;

            let imgEl = this.qs(card, ["img"]);
            let cover = "";
            if (imgEl) {
                cover = this.absUrl(
                    this._attr(imgEl, "data-cc-src") ||
                    this._attr(imgEl, "src") ||
                    this._attr(imgEl, "data-src")
                );
            }

            let subTitle = "";
            let rangeEl = this.qs(card, [".cu-range"]);
            if (rangeEl) subTitle = (rangeEl.text || "").trim();

            comics.set(id, new Comic({ id, title, cover, subTitle }));
        }
        return Array.from(comics.values());
    }

    _hasNext(doc, page) {
        if (this.qs(doc, [
            "div.pager a span.mdi-skip-next",
            ".pager a .mdi-skip-next",
            ".pager li[onclick] .mdi-skip-next",
            "a[rel=next]"
        ])) return true;
        let nodes = this.qsa(doc, [".pager li[onclick]", ".pager a"]);
        for (let node of nodes) {
            if ((node.text || "").trim() === String(page + 1)) return true;
        }
        return false;
    }

    async _fetchHtml(url, referer) {
        let res = await Network.get(url, { ...this.headers, Referer: referer || this.baseUrl + "/" });
        if (!res || res.status !== 200) throw `HTTP ${res ? res.status : "error"}`;
        let body = this._toStr(res.body);
        if (!body.trim()) throw "空页面";
        return body;
    }

    async listPage(path, page) {
        let body = await this._fetchHtml(this.baseUrl + path, this.baseUrl + "/");
        let doc = new HtmlDocument(body);
        try {
            let comics = this.parseList(doc);
            let hasNext = this._hasNext(doc, page);
            return { comics, maxPage: hasNext ? page + 1 : page };
        } finally {
            doc.dispose();
        }
    }

    explore = [
        {
            title: "无限动漫-热门",
            type: "multiPageComicList",
            load: (page) => this.listPage(`/comic/h-${page}.html`, page)
        },
        {
            title: "无限动漫-最近更新",
            type: "multiPageComicList",
            load: (page) => this.listPage(`/comic/u-${page}.html`, page)
        }
    ]

    genres = { "武鬥": "24", "魔法": "3", "歷險": "67", "校園": "26", "生活": "45", "懸疑": "392", "爆笑": "48" };

    category = {
        title: "无限动漫",
        parts: [
            {
                name: "漫画类别",
                type: "fixed",
                categories: Object.keys(this.genres),
                categoryParams: Object.values(this.genres),
                itemType: "category"
            },
            {
                name: "排序",
                type: "fixed",
                categories: ["热门", "最新"],
                categoryParams: ["popular", "latest"],
                itemType: "category"
            }
        ]
    }

    categoryComics = {
        load: async (category, param, options, page) => {
            let p = String(param || "");
            if (p === "popular") return this.listPage(`/comic/h-${page}.html`, page);
            if (p === "latest") return this.listPage(`/comic/u-${page}.html`, page);
            if (Object.values(this.genres).includes(p)) return this.listPage(`/comic/${p}-${page}.html`, page);
            throw "分类无效";
        }
    }

    search = {
        load: async (keyword, options, page) => {
            let kw = String(keyword || "").trim();
            if (!kw) return { comics: [], maxPage: 1 };
            let url = `${this.baseUrl}/member/search.aspx?key=${encodeURIComponent(kw)}&page=${page}`;
            let body = await this._fetchHtml(url, this.baseUrl + "/");
            let doc = new HtmlDocument(body);
            try {
                let comics = this.parseList(doc);
                let hasNext = this._hasNext(doc, page);
                return { comics, maxPage: hasNext ? page + 1 : page };
            } finally {
                doc.dispose();
            }
        },
        enableTagsSuggestions: false
    }

    _chapterFromEp(epId) {
        let s = String(epId || "").trim();
        if (/^https?:\/\//i.test(s)) {
            let m = s.match(/[?&]ch=([^&#]+)/);
            return m ? m[1] : "";
        }
        let m = s.match(/^ep_(\d{1,8}[a-z]?)$/i);
        return m ? m[1] : "";
    }

    _episodePath(id, chapter) {
        return `/online/new-${id}.html?ch=${chapter}`;
    }

    _episodeUrl(id, chapter, useMirror) {
        let base = useMirror ? this.comicBaseUrl : this.baseUrl;
        return base + this._episodePath(id, chapter);
    }

    _parseChapters(doc, id) {
        let chapters = new Map();
        let chapterEls = this.qsa(doc, ["#chapters a", ".comic_chapters a"]);
        for (let el of chapterEls) {
            let title = (el.text || "").trim();
            if (!title || /登入觀看|付費|需要會員/.test(title)) continue;

            let onclick = this._attr(el, "onclick");
            let href = this._attr(el, "href");
            let chapter = "";

            let om = onclick.match(/cview\(\s*['"](\d{1,14})-(\d{1,8}[a-z]?)\.html['"]/i);
            if (om && om[1] === id) chapter = om[2];

            if (!chapter) {
                let hm = href.match(/\/online\/new-(\d{1,14})\.html\?ch=(\d{1,8}[a-z]?)\b/i);
                if (hm && hm[1] === id) chapter = hm[2];
            }
            if (!chapter) continue;

            let key = "ep_" + chapter;
            if (!chapters.has(key)) {
                let cleanTitle = title.replace(/\s*document\..*$/g, "").replace(/\s+/g, " ").trim();
                if (!cleanTitle) cleanTitle = "Chapter " + chapter;
                chapters.set(key, cleanTitle);
            }
        }
        return chapters;
    }

    // 原站把「每一話」打包成一串英數字，長度固定，但各欄位順序每個作品都不同
    // （例：24391 是 頁數|伺服器|後綴表|話數|分節，27284 卻是 話數|頁數|後綴表|伺服器|分節）。
    // 因此這裡不寫死偏移，而是從頁面自己的 JS 迴圈把欄位定義解析出來。
    _fieldSpec(script, name) {
        if (!name) return null;
        let esc = String(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        let re = new RegExp(
            "var\\s+" + esc + "\\s*=\\s*[A-Za-z_$][\\w$]*\\(\\s*[A-Za-z_$][\\w$]*\\(\\s*[A-Za-z_$][\\w$]*\\s*,\\s*i\\s*\\*\\s*\\(([^)]*)\\)\\s*\\+\\s*(\\d+)\\s*(?:,\\s*(\\d+)\\s*)?\\)\\s*\\)"
        );
        let m = script.match(re);
        if (!m) return null;
        return { strideExpr: m[1], offset: Number(m[2]), len: m[3] ? Number(m[3]) : 40 };
    }

    _unpack(html, id, chapter) {
        let scripts = [];
        try {
            let re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
            let m;
            while ((m = re.exec(html)) !== null) scripts.push(m[1]);
        } catch (e) { scripts = []; }

        let script = scripts.find(src => src.includes("comics-pics") && /for\s*\(\s*var\s+i\s*=\s*0/.test(src));
        if (!script) throw "原站未返回此章的圖片資料。";

        // 頁面 JS 用 var xxx=48; 之類的常數混淆，先把常數表撈出來
        let consts = {};
        try {
            let re = /\bvar\s+([A-Za-z_$][\w$]*)\s*=\s*(\d+)\s*[;,\n]/g;
            let cm;
            while ((cm = re.exec(script)) !== null) consts[cm[1]] = Number(cm[2]);
        } catch (e) {}

        // 尾部資料表：xxx.substring(xxx.length-47-k*6, ...)
        let marker = script.match(/([A-Za-z_$][\w$]*)\s*\.\s*substring\(\s*\1\s*\.\s*length\s*-\s*(\d+)\s*-\s*[A-Za-z_$][\w$]*\s*\*\s*6/i);
        if (!marker) throw "原站未返回此章的圖片資料。";
        let varName = marker[1];
        let tail = Number(marker[2]);

        // 打包字串含大小寫英數，舊版只匹配小寫導致整段抓不到
        let packed = "";
        try {
            let re = /\bvar\s+([\w$]+)\s*=\s*'([A-Za-z0-9]{80,})'/g;
            let pm;
            while ((pm = re.exec(script)) !== null) {
                if (pm[1] === varName) { packed = pm[2]; break; }
            }
        } catch (e) {}
        if (!packed) throw "原站圖片資料格式已變化（找不到資料表）。";

        let evalNum = (expr) => {
            let e = String(expr || "").replace(/\s+/g, "");
            if (!e) return NaN;
            if (/^\d+$/.test(e)) return Number(e);
            let m = e.match(/^([A-Za-z_$][\w$]*)(?:([+\-])(\d+))?$/);
            if (!m) return NaN;
            let base = consts[m[1]];
            if (base === undefined) return NaN;
            if (!m[2]) return base;
            return m[2] === "+" ? base + Number(m[3]) : base - Number(m[3]);
        };

        // 實際話數＝頁面迴圈上界（var chs 有時比資料列數還大，例如 3654：chs=545 但只有 507 列）
        // 以 ps=xxx; 之前的「最後一個」迴圈為資料列迴圈（頁面裡還有其他輔助迴圈）
        let rows = NaN;
        let psIdx = script.search(/\bps\s*=\s*[A-Za-z_$][\w$]*\s*;/);
        let head = psIdx >= 0 ? script.slice(0, psIdx) : script;
        let loopM = null, reLoop = /for\s*\(\s*var\s+i\s*=\s*0\s*;\s*i\s*<\s*([^;]+?)\s*;/g, lm;
        while ((lm = reLoop.exec(head)) !== null) loopM = lm;
        if (loopM) rows = evalNum(loopM[1]);
        if (!Number.isSafeInteger(rows) || rows < 1) throw "原站圖片資料格式已變化（話數異常）。";

        let pick = (re) => { let m = script.match(re); return m ? m[1] : ""; };
        let pagesVar = pick(/\bps\s*=\s*([A-Za-z_$][\w$]*)\s*;/);
        let chapterVar = pick(/if\s*\(\s*([A-Za-z_$][\w$]*)\s*==\s*ch\b/);
        let partVar = pick(/\bpart\s*==\s*([A-Za-z_$][\w$]*)/);
        let suffixVar = pick(/\(\s*([A-Za-z_$][\w$]*)\s*,\s*mm\(\s*j\s*\)\s*,\s*3\s*\)/);
        let serverVar = pick(/\(\s*([A-Za-z_$][\w$]*)\s*,\s*0\s*,\s*1\s*\)/);

        let fPages = this._fieldSpec(script, pagesVar);
        let fChapter = this._fieldSpec(script, chapterVar);
        let fServer = this._fieldSpec(script, serverVar);
        let fSuffix = this._fieldSpec(script, suffixVar);
        let fPart = this._fieldSpec(script, partVar);
        if (!fPages || !fChapter || !fServer || !fSuffix) throw "原站圖片資料格式已變化（欄位解析失敗）。";

        let stride = 0, strideSet = false, strideBad = false;
        for (let f of [fPages, fChapter, fServer, fSuffix, fPart]) {
            if (!f) continue;
            let s = evalNum(f.strideExpr);
            if (!Number.isSafeInteger(s) || s < 8 || s > 200) continue;
            if (!strideSet) { stride = s; strideSet = true; }
            else if (s !== stride) strideBad = true;
        }
        if (strideBad || !strideSet) throw "原站圖片資料格式已變化（資料列長度不一致）。";

        let covered = 0;
        for (let f of [fPages, fChapter, fServer, fSuffix, fPart]) if (f) covered += f.len;
        // 若原站拿掉「分節」欄位，總長會少 1
        if (covered !== stride && !(covered === stride - 1 && !fPart)) throw "原站圖片資料格式已變化（欄位總長不符）。";
        if (packed.length < rows * stride) throw "原站圖片資料格式已變化（資料表長度不足）。";

        const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
        let code = (value) => {
            let v = String(value === undefined || value === null ? "" : value);
            if (!v) return NaN;
            if (/^\d+$/.test(v)) return Number(v);
            if (v.length !== 2) return NaN;
            let first = alphabet.indexOf(v[0]);
            let last = alphabet.indexOf(v[1]);
            if (first < 0 || last < 0) return NaN;
            if (v[0] === "Z") return 8000 + last;
            return first * 52 + last;
        };

        let tailWord = (index) => {
            let start = packed.length - tail - index * 6;
            if (start < 0 || start + 6 > packed.length) return "";
            let hex = packed.slice(start, start + 6);
            if (!/^[0-9a-f]{6}$/i.test(hex)) return "";
            let out = "";
            for (let i = 0; i < 3; i++) out += String.fromCharCode(parseInt(hex.slice(i * 2, i * 2 + 2), 16));
            return out;
        };

        let wanted = String(chapter).match(/^(\d+)([a-z]?)$/i);
        if (!wanted) throw "章節編號無效。";
        let wantedNum = Number(wanted[1]);
        let wantedPart = (wanted[2] || "").toLowerCase();

        let plainRow = null, firstRow = null, partRow = null;
        for (let index = 0; index < rows; index++) {
            let cur = packed.slice(index * stride, (index + 1) * stride);
            if (cur.length < stride) break;
            if (code(cur.slice(fChapter.offset, fChapter.offset + fChapter.len)) !== wantedNum) continue;
            let curPart = "";
            if (fPart) {
                let raw = String(cur.slice(fPart.offset, fPart.offset + fPart.len)).trim();
                curPart = raw && raw !== "0" ? raw.toLowerCase() : "";
            }
            if (wantedPart && curPart === wantedPart) { partRow = cur; break; }
            if (!curPart && !plainRow) plainRow = cur;
            if (!firstRow) firstRow = cur;
        }

        let row = wantedPart ? partRow : (plainRow || firstRow);
        if (!row) throw "原站圖片資料中沒有此章（第 " + wantedNum + " 話）。";

        let pages = code(row.slice(fPages.offset, fPages.offset + fPages.len));
        let serverCode = code(row.slice(fServer.offset, fServer.offset + fServer.len));
        let suffixTable = row.slice(fSuffix.offset, fSuffix.offset + fSuffix.len);
        let rowPart = "";
        if (fPart) {
            let raw = String(row.slice(fPart.offset, fPart.offset + fPart.len)).trim();
            rowPart = raw === "0" ? "" : raw;
        }

        if (!Number.isSafeInteger(pages) || pages < 1 || pages > 3000) throw "原站圖片資料格式已變化（頁數異常）。";
        let server = String(serverCode);
        if (!/^\d{2}$/.test(server)) throw "原站圖片資料格式已變化（伺服器編號異常）。";

        let host = tailWord(4) + server[0] + ".8" + tailWord(3) + tailWord(2) + tailWord(3);
        let ext = tailWord(1);
        if (host.length < 7 || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host)) throw "原站圖片資料格式已變化（圖檔主機異常）。";
        if (!/^[a-z0-9]{2,5}$/i.test(ext)) throw "原站圖片資料格式已變化（圖檔格式異常）。";

        let base = "https://" + host + "/" + server[1] + "/" + id + "/" + String(wantedNum) + rowPart + "/";
        let images = [];
        for (let i = 0; i < pages; i++) {
            // 後綴表用滑動視窗取 3 字元：每 10 頁往前挪 1 格，每滿 100 頁再從 0 起算
            // （實測 101 頁以後 decade 要 %10，否則會取到錯誤後綴而 404）
            let offset = (i % 10) * 3 + (Math.floor(i / 10) % 10);
            let suffix = suffixTable.slice(offset, offset + 3);
            if (suffix.length !== 3) throw "原站圖片資料格式已變化（圖檔後綴表不足）。";
            images.push(base + String(i + 1).padStart(3, "0") + "_" + suffix + "." + ext);
        }
        return images;
    }

    comic = {
        loadInfo: async (rawId) => {
            let id = String(rawId || "").trim();
            if (!/^\d{1,14}$/.test(id)) throw "作品编号无效。";
            let url = `${this.baseUrl}/html/${id}.html`;
            let body = await this._fetchHtml(url, this.baseUrl + "/");
            let doc = new HtmlDocument(body);
            try {
                let title = this._attr(doc.querySelector("meta[name='name']"), "content");
                if (!title) title = (this.qs(doc, [".item_content_box .h2"])?.text || "").trim();
                if (!title || /登入觀看/.test(title)) throw "原站未返回公開作品詳情。";

                // 恢复从 DOM 读取封面，避免 CF 对 meta 路径的 text/html 拦截
                let coverImg = this.qs(doc, [".item-cover img"]);
                let cover = "";
                if (coverImg) {
                    cover = this.absUrl(this._attr(coverImg, "data-cc-src") || this._attr(coverImg, "src"));
                }
                if (!cover) {
                    cover = this.absUrl(this._attr(doc.querySelector("meta[name='pic']"), "content"));
                }

                let author = this._attr(doc.querySelector("meta[name='author']"), "content");
                if (!author) {
                    author = (this.qs(doc, [".item_content_box .item-info-author"])?.text || "").trim();
                    author = author.replace(/^作者[:：]\s*/, "");
                }

                let description = (this.qs(doc, [".item_content_box .item_info_detail"])?.text || "").trim();
                let statusText = (this.qs(doc, [".item_content_box .item-info-status"])?.text || "").trim();
                let status = "";
                if (statusText.includes("連載中")) status = "连载中";
                else if (statusText.includes("已完結")) status = "已完结";

                let chapters = this._parseChapters(doc, id);
                if (!chapters.size) throw "原站未提供公開章節目錄。";

                let tags = {};
                if (author) tags["作者"] = [author];
                if (status) tags["状态"] = [status];

                return new ComicDetails({
                    title,
                    cover,
                    description,
                    tags,
                    chapters,
                    url
                });
            } finally {
                doc.dispose();
            }
        },

        loadEp: async (comicId, epId) => {
            let id = String(comicId || "").trim();
            if (!/^\d{1,14}$/.test(id)) throw "作品编号无效。";
            let chapter = this._chapterFromEp(epId);
            if (!chapter) throw "章節編號無效。";

            let referer = this.baseUrl + "/html/" + id + ".html";
            let urls = [
                this._episodeUrl(id, chapter, true),
                this._episodeUrl(id, chapter, false)
            ];
            let lastErr = null;
            for (let url of urls) {
                try {
                    let html = await this._fetchHtml(url, referer);
                    return { images: this._unpack(html, id, chapter) };
                } catch (e) {
                    lastErr = e;
                }
            }
            throw String(lastErr || "章节页请求失败");
        },

        onImageLoad: (url, comicId, epId) => {
            let id = String(comicId || "").trim();
            let chapter = this._chapterFromEp(epId);
            let referer = (chapter && /^\d{1,14}$/.test(id))
                ? this.baseUrl + this._episodePath(id, chapter)
                : this.baseUrl + "/";
            
            return {
                url: String(url),
                headers: { 
                    ...this.imageHeaders, 
                    "Referer": referer
                }
            };
        },

        onThumbnailLoad: (url) => {
            return { 
                url: String(url), 
                headers: { 
                    ...this.imageHeaders, 
                    "Referer": this.baseUrl + "/" 
                } 
            };
        },

        link: {
            domains: ["8comic.com", "www.8comic.com"],
            linkToId: (url) => {
                let m = String(url || "").match(/8comic\.com\/html\/(\d{1,14})\.html/i);
                if (m && m[1]) return m[1];
                return null;
            }
        },

        idMatch: "^\\d{1,14}$"
    }
}