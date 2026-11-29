// 92漫画（h5.92mh.com）Venera 漫画源  v2.3.0
//
// 站点实测结构（来自 App 抓包日志）：
//   列表：/list/click/?page=N、/list/update/?page=N，条目链接 /manhua/<id>/
//   详情：/manhua/<id>/ ，封面在脚本里：var pageImage = "http://cover.alltucdn.cc/images/cover/....jpg"
//   阅读：/manhua/<id>/<章节>.html 每页一张图，<img id="manga-image" src="https://css100.alltucdn.cc/...">
//         页码在 <p>1/16</p>，后续页 /manhua/<id>/<章节>-2.html ... -N.html
//
// 本版修复：
//   1) 封面：不再只看 <img src>，会扫描元素/父级的所有属性、innerHTML、CSS background-image(url())
//      以及 cover.alltucdn.cc 直链；详情页读取脚本里的 pageImage。
//   2) 阅读：章节分页并发抓取（3 路），单页只取 #manga-image，过滤站点图标/广告图；
//      速度从“16 页串行约 1 分钟”降到数秒。
//   3) 仍保留：Cloudflare/空白页识别与重试、列表自适应解析、异常原样透传（保留「验证」按钮）。
class JiuErManHua extends ComicSource {
    name = "92漫画"
    key = "mh92"
    version = "2.3.0"
    minAppVersion = "1.6.0"
    url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/92mh.js"

    get baseUrl() { return "https://h5.92mh.com"; }

    _ua = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

    _epCache = new Map();

    _coverCache = new Map();

    settings = {
        cookie: {
            title: "手动 Cookie（可选）",
            type: "input",
            default: "",
        },
        help: {
            title: "使用说明",
            type: "callback",
            buttonText: "查看",
            callback: () => {
                UI.showDialog("92漫画 使用说明", [
                    "· 本站整站开启 Cloudflare 人机验证。首次进发现页若弹出「验证」，",
                    "  在打开的内置网页里完成验证后返回，源会自动重试。",
                    "· 图片走封面/图片 CDN（cover.alltucdn.cc、css100.alltucdn.cc），",
                    "  已自动补 Referer 处理防盗链。",
                    "· 阅读一章会并发抓取该章的多个分页（每页 1 张图），通常几秒内完成。",
                    "· 分类：站点筛选是单选的（/list/儿童漫画/、/list/日本/… 只能生效一个），",
                    "  所以二级页里点哪个分组就以“最后点的那个”为准，其余分组不会叠加。",
                    "· 手动 Cookie：可粘贴 cf_clearance=...; PHPSESSID=...，留空则用 App 自动获取的 Cookie。",
                ].join("\n"), [{ text: "知道了", callback: () => {} }]);
            }
        }
    };

    // 源加载时后台预取分类页筛选（不阻塞初始化）
    init() {
        try { this._prefetchFilters().catch(() => {}); } catch (e) {}
    }

    // ================= 基础工具 =================

    _sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    _toStr(body) {
        if (body === null || body === undefined) return "";
        if (typeof body === "string") return body;
        try { return String(body); } catch (e) { return ""; }
    }

    _attr(el, name) {
        if (!el) return "";
        try {
            if (el.attributes && el.attributes[name] !== undefined && el.attributes[name] !== null) {
                return String(el.attributes[name]).trim();
            }
        } catch (e) {}
        try {
            if (typeof el.getAttribute === "function") {
                let v = el.getAttribute(name);
                if (v !== undefined && v !== null) return String(v).trim();
            }
        } catch (e) {}
        return "";
    }

    _text(el) {
        if (!el) return "";
        try { return String(el.text || "").replace(/\s+/g, " ").trim(); } catch (e) { return ""; }
    }

    _innerHtml(el) {
        if (!el) return "";
        try { if (el.innerHTML !== undefined && el.innerHTML !== null) return String(el.innerHTML); } catch (e) {}
        try { if (el.innerHtml !== undefined && el.innerHtml !== null) return String(el.innerHtml); } catch (e) {}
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

    _disposeDoc(doc) {
        if (!doc) return;
        try { if (typeof doc.dispose === "function") doc.dispose(); } catch (e) {}
    }

    qs(root, selectors) {
        let list = this.qsa(root, selectors);
        return list.length > 0 ? list[0] : null;
    }

    absUrl(url) {
        if (!url) return "";
        let u = String(url).trim().replace(/&amp;/g, "&");
        if (!u || u === "#" || u.startsWith("data:") || u.startsWith("javascript:")) return "";
        if (u.startsWith("//")) u = "https:" + u;
        if (!/^https?:\/\//i.test(u)) u = this.baseUrl + (u.startsWith("/") ? "" : "/") + u;
        // 站点正文图仍然指向 css100.alltucdn.cc，但该节点已 404；图片实际在 cover.alltucdn.cc
        let cm = u.match(/^https?:\/\/[a-z0-9.-]+\.alltucdn\.cc(\/images\/comic\/.*)$/i);
        if (cm) u = "https://cover.alltucdn.cc" + cm[1];
        // 图片 CDN 统一走 https，避免部分系统拒绝明文请求
        if (/^http:\/\/([a-z0-9-]+\.)?alltucdn\.cc\//i.test(u)) u = "https://" + u.slice(7);
        return u;
    }

    _looksImageUrl(v) {
        if (!v) return false;
        let s = String(v).trim();
        if (!s || s.startsWith("data:") || s.startsWith("javascript:")) return false;
        if (!/^https?:\/\/|^\/\//.test(s)) return false;
        return /\.(jpg|jpeg|png|webp|avif|bmp)(\?|#|$)/i.test(s) || /alltucdn/i.test(s);
    }

    _imgTagAttr(tag) {
        let attrs = {};
        let ar = /([a-zA-Z0-9_:.-]+)\s*=\s*["']([^"']*)["']/g;
        let am;
        while ((am = ar.exec(tag)) !== null) attrs[am[1].toLowerCase()] = am[2];
        let priority = ["data-original", "data-src", "data-lazy-src", "data-lazysrc", "data-echo", "data-url", "data-img", "src"];
        for (let k of priority) {
            if (attrs[k] && this._looksImageUrl(attrs[k])) return attrs[k];
        }
        for (let k in attrs) {
            if (this._looksImageUrl(attrs[k])) return attrs[k];
        }
        return "";
    }

    // 站点自带的占位/图标图，不能当封面
    _isBadCoverUrl(v) {
        if (!v) return true;
        let low = String(v).toLowerCase();
        if (/(92mh_m|logo|icon|avatar|qrcode|placeholder|default_|_default|blank|loading|spacer|lazy|banner|share)/.test(low)) return true;
        if (/(h5|www|m)\.92mh\.com\/(images|assets|static|css|js)\//.test(low)) return true;
        if (/\.gif(\?|$)/.test(low)) return true;
        return false;
    }

    _attrScore(name) {
        let n = String(name || "").toLowerCase();
        if (n === "data-original" || n === "data-origin") return 10;
        if (n === "data-src" || n === "data-lazy-src" || n === "data-lazysrc") return 9;
        if (n === "data-echo" || n === "data-url" || n === "data-img" || n === "data-cover") return 8;
        if (n === "srcset" || n === "data-srcset") return 7;
        if (n === "src") return 4;
        if (n === "style") return 5;
        if (n.indexOf("data-") === 0) return 6;
        return 0;
    }

    // 在一段 HTML 片段里挑最可能是封面的图片地址（懒加载属性优先，过滤站点占位图）
    _bestImageInHtml(html) {
        if (!html) return "";
        let best = "";
        let bestScore = -1;
        let re = /([a-zA-Z0-9_:.-]+)\s*=\s*["']([^"']+)["']/g;
        let m;
        while ((m = re.exec(html)) !== null) {
            let name = m[1];
            let val = String(m[2]).trim().replace(/&amp;/g, "&");
            if (!this._looksImageUrl(val)) continue;
            if (this._isBadCoverUrl(val)) continue;
            let score = this._attrScore(name);
            if (score > bestScore) {
                best = val;
                bestScore = score;
            }
        }
        // CSS 背景图
        let um = html.match(/url\(\s*['"]?([^)'"]+?\.(?:jpg|jpeg|png|webp|avif)[^)'"]*)['"]?\s*\)/i);
        if (um && !this._isBadCoverUrl(um[1]) && bestScore < 9) {
            best = um[1];
            bestScore = 9;
        }
        return best;
    }

    _elAttrsHtml(el) {
        if (!el) return "";
        let parts = [];
        try {
            let attrs = el.attributes || {};
            for (let k in attrs) parts.push(k + '="' + String(attrs[k] || "") + '"');
        } catch (e) {}
        let inner = this._innerHtml(el);
        if (inner) parts.push(inner);
        return parts.join(" ");
    }

    // 单个元素自身承载的封面：优先其中 <img> 的懒加载属性，再看自身属性/背景图
    _coverFromSelf(el) {
        if (!el) return "";
        let img = null;
        try {
            if (String(el.localName || "").toLowerCase() === "img") img = el;
            else img = el.querySelector("img");
        } catch (e) { img = null; }
        if (img) {
            let c = this._bestImageInHtml(this._elAttrsHtml(img));
            if (c) return c;
        }
        return this._bestImageInHtml(this._elAttrsHtml(el));
    }

    // 从元素自身往上找封面（最多 4 层）；遇到“列表容器”就停，避免取到相邻作品的图
    _coverFrom(el, depth) {
        if (depth === undefined) depth = 4;
        let cur = el;
        for (let i = 0; i <= depth && cur; i++) {
            // 这一层已经是列表容器（含多个作品链接）时，不要再从它里面取封面
            let ids = new Set();
            try {
                for (let x of cur.querySelectorAll("a")) {
                    let h = this._attr(x, "href");
                    if (!h || h.indexOf("/manhua/") < 0) continue;
                    let im = h.match(/\/manhua\/([^\/?#]+)/);
                    if (im) ids.add(im[1]);
                    if (ids.size > 1) break;
                }
            } catch (e) {}
            if (ids.size > 1) break;
            let c = this._coverFromSelf(cur);
            if (c) return c;
            try { cur = cur.parent; } catch (e) { cur = null; }
        }
        return "";
    }

    _cookieOverride() {
        try {
            let v = this.loadSetting("cookie");
            if (v === null || v === undefined) return "";
            return String(v).trim();
        } catch (e) { return ""; }
    }

    get headers() {
        let h = {
            "User-Agent": this._ua,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            "Referer": this.baseUrl + "/",
        };
        let c = this._cookieOverride();
        if (c) h["Cookie"] = c;
        return h;
    }

    get imageHeaders() {
        return {
            "User-Agent": this._ua,
            "Accept": "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
        };
    }

    _isChallenge(body) {
        if (!body) return false;
        let s = String(body).toLowerCase();
        if (s.length > 200000) s = s.slice(0, 200000);
        return s.includes("just a moment")
            || s.includes("cf_chl_opt")
            || s.includes("challenge-platform")
            || s.includes("challenge-form")
            || s.includes("challenge-error-text")
            || s.includes("cf-challenge")
            || s.includes("checking your browser")
            || s.includes("verify you are human");
    }

    _isBlank(body) {
        if (!body) return true;
        let raw = String(body);
        let stripped = raw.replace(/\s+/g, "");
        if (stripped.length === 0) return true;
        if (/<body[^>]*><\/body>/i.test(raw)) return true;
        if (stripped.length < 120 && !/<(img|a|p|div|ul|li|h1|h2|title|script)\b/i.test(raw)) return true;
        return false;
    }

    _bust(url, n) {
        let u = String(url);
        let sep = u.includes("?") ? "&" : "?";
        return u + sep + "_v=" + Date.now() + "" + n;
    }

    // 统一取页：识别 CF/空白/错误页；CloudflareException 原样抛出，App 才会弹「验证」
    // 站点对每个页面第一次请求会返回 403 + "set-cookie + window.location.href=同一URL" 的过盾页，
    // 带上刚下发的 cookie 立刻重试即可拿到 200。必须“立刻、同 URL”重试，等待只会更慢。
    _isAntiBotBody(body) {
        if (!body) return false;
        if (body.length > 4000) return false;
        let s = String(body);
        return /window\.location\.href\s*=/.test(s) && /<div><\/div>|set-cookie/i.test(s)
            || (/window\.location\.href\s*=/.test(s) && s.length < 800);
    }

    async getHtml(url, retries) {
        if (retries === undefined || retries === null) retries = 2;
        let lastErr = null;
        let attempt = 0;
        let maxAttempts = retries + 1;
        let bust = false;
        while (attempt < maxAttempts) {
            attempt++;
            let target = bust ? this._bust(url, attempt) : url;
            let antiBot = false;
            try {
                let res = await Network.get(target, this.headers);
                let status = res ? res.status : 0;
                let body = this._toStr(res ? res.body : "");
                if (this._isChallenge(body)) {
                    lastErr = new Error("被 Cloudflare 人机验证拦截（HTTP " + status + "）。请点「验证」完成验证后重试。");
                } else if (this._isAntiBotBody(body)) {
                    // 站点风控页：cookie 已随响应写入，同 URL 立刻重试
                    lastErr = new Error("站点风控跳转页（HTTP " + status + "）。");
                    antiBot = true;
                } else if (status === 403) {
                    lastErr = new Error("HTTP 403（被站点拒绝）。请稍后重试。");
                } else if (status !== 200) {
                    lastErr = new Error("服务器返回 HTTP " + status + "。");
                } else if (this._isBlank(body)) {
                    lastErr = new Error("站点返回了空白页面（" + body.length + " 字节），通常是 Cloudflare 验证尚未真正通过。");
                } else {
                    return body;
                }
            } catch (e) {
                let msg = String(e);
                if (msg.includes("CloudflareException")) throw e;
                lastErr = e;
            }
            if (attempt >= maxAttempts) break;
            if (antiBot) {
                await this._sleep(40);
                bust = false;
            } else {
                bust = true;
                await this._sleep(300 + attempt * 500);
            }
        }
        throw lastErr || new Error("请求失败，请稍后重试。");
    }

    async _mapLimit(items, limit, fn) {
        let out = new Array(items.length);
        let idx = 0;
        let workers = [];
        let n = Math.min(limit, items.length);
        for (let w = 0; w < n; w++) {
            workers.push((async () => {
                while (true) {
                    let i = idx++;
                    if (i >= items.length) return;
                    try { out[i] = await fn(items[i], i); } catch (e) { out[i] = null; }
                }
            })());
        }
        await Promise.all(workers);
        return out;
    }

    // ================= 列表解析 =================

    _isChapterHref(href) {
        return /\/manhua\/[^\/]+\/\d+(?:-\d+)?\.html(?:[?#].*)?$/i.test(href || "");
    }

    // 页头搜索框/热搜/导航/页脚这些区域里的 /manhua/ 链接不是列表条目
    _inChrome(el) {
        let cur = el;
        for (let i = 0; i < 6 && cur; i++) {
            let id = "";
            let cls = "";
            try { id = String(cur.id || ""); } catch (e) {}
            try { cls = String((cur.attributes && cur.attributes["class"]) || cur.className || ""); } catch (e) {}
            let tag = id + " " + cls;
            let low = tag.toLowerCase();
            if (id === "w2" || id === "search-results" || id === "search-box") return true;
            if (/(^|\s)(header|subheader|nav|search-box|serch|keytit|messagsjr|footer|tag)(\s|$)/.test(low)) return true;
            try { cur = cur.parent; } catch (e) { cur = null; }
        }
        return false;
    }

    _cleanDescription(t) {
        let s = String(t || "").replace(/\s+/g, " ").trim();
        s = s.replace(/^(简介|介绍|內容簡介|内容简介|劇情簡介|剧情简介)[:：]\s*/, "");
        s = s.replace(/^(92漫画网|本站).{0,40}(阅读|提供|更新).{0,30}[。！]\s*/, "");
        return s.trim();
    }

    _tagGroupOfPath(seg) {
        let v = String(seg || "").toLowerCase();
        if (["ertong", "shaonian", "shaonv", "qingnian"].indexOf(v) >= 0) return "读者";
        if (["wanjie", "lianzai"].indexOf(v) >= 0) return "进度";
        if (["riben", "dalu", "hongkong", "taiwan", "oumei", "hanguo", "qita"].indexOf(v) >= 0) return "地区";
        return "题材";
    }

    _sectionOf(el) {
        let cur = el;
        for (let i = 0; i < 7 && cur; i++) {
            let cls = "";
            try { cls = String((cur.attributes && cur.attributes["class"]) || "").toLowerCase(); } catch (e) {}
            if (cls.indexOf("comic-chapters") >= 0) {
                let t = null;
                try { t = cur.querySelector(".Title"); } catch (e) { t = null; }
                return this._cleanTitle(this._text(t));
            }
            try { cur = cur.parent; } catch (e) { cur = null; }
        }
        return "";
    }

    _cleanTitle(t) {
        let s = String(t || "").replace(/\s+/g, " ").trim();
        if (!s) return "";
        s = s.split(/作者[:：]|状态[:：]|更新[:：]|最新章节|人气[:：]|评分[:：]/)[0].trim();
        s = s.replace(/^(漫画|作品)[:：]/, "").trim();
        return s;
    }

    _skipTitle(t) {
        if (!t) return true;
        let s = String(t).replace(/\s+/g, "");
        if (s.length === 0 || s.length > 60) return true;
        let bad = ["下一页", "上一页", "首页", "尾页", "末页", "更多", "详情", "收藏", "排行", "登录", "注册", "搜索", "目录", "推荐", "更新", "分类", "完结"];
        for (let b of bad) if (s === b) return true;
        return false;
    }

    parseListDoc(doc) {
        return this._parseItems(doc);
    }

    _parseItems(root) {
        let comics = [];
        let byId = new Map();
        let anchors = this.qsa(root, ["a"]);

        for (let a of anchors) {
            let href = this._attr(a, "href");
            if (!href || href.indexOf("/manhua/") < 0) continue;
            if (this._isChapterHref(href)) continue;
            if (this._inChrome(a)) continue;
            let m = href.match(/\/manhua\/([^\/?#]+)/);
            if (!m) continue;
            let id = "";
            try { id = decodeURIComponent(m[1]); } catch (e) { id = m[1]; }
            if (!id) continue;

            let title = this._text(a);
            if (this._skipTitle(title)) {
                let imgEl = null;
                try { imgEl = a.querySelector("img"); } catch (e) { imgEl = null; }
                title = this._attr(imgEl, "alt") || this._attr(imgEl, "title") || this._attr(a, "title");
            }
            if (this._skipTitle(title)) {
                let block = null;
                try { block = a.parent; } catch (e) { block = null; }
                if (block) title = this._text(block).split("\n")[0];
            }
            title = this._cleanTitle(title);
            if (this._skipTitle(title)) continue;

            let cover = this.absUrl(this._coverFrom(a));
            let exist = byId.get(id);
            if (exist) {
                if (!exist.cover && cover) exist.cover = cover;
                continue;
            }
            let comic = new Comic({ id: id, title: title, cover: cover });
            byId.set(id, comic);
            comics.push(comic);
        }
        return comics;
    }

    _parseListRegex(html) {
        // 剔除页头“大家都在搜”（#w2）里的作品链接，避免被当成列表条目
        if (html && html.indexOf('id="w2"') >= 0) {
            html = String(html).replace(/<ul[^>]+id=["']w2["'][\s\S]*?<\/ul>/i, "");
        }
        let comics = [];
        let seen = new Set();
        let re = /<a\b[^>]*href=["']([^"']*\/manhua\/([^\/"']+)\/?)["'][^>]*>/gi;
        let m;
        while ((m = re.exec(html)) !== null) {
            let href = m[1];
            if (this._isChapterHref(href)) continue;
            let id = "";
            try { id = decodeURIComponent(m[2]); } catch (e) { id = m[2]; }
            if (!id || seen.has(id)) continue;

            let windowStart = Math.max(0, m.index - 500);
            let windowEnd = Math.min(html.length, re.lastIndex + 900);
            let win = html.slice(windowStart, windowEnd);

            // 标题：锚点内部文本，其次附近的 alt/title
            let title = "";
            let innerEnd = win.indexOf("</a>", m.index - windowStart);
            if (innerEnd > 0) {
                title = win.slice(m.index - windowStart, innerEnd).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
            }
            if (this._skipTitle(title)) {
                let am = win.match(/alt=["']([^"']{1,40})["']/i) || win.match(/title=["']([^"']{1,40})["']/i);
                if (am) title = am[1].trim();
            }
            title = this._cleanTitle(title);
            if (this._skipTitle(title)) continue;

            // 封面：窗口内按懒加载优先级挑，并过滤站点占位图
            let cover = this._bestImageInHtml(win);

            seen.add(id);
            comics.push(new Comic({ id: id, title: title, cover: this.absUrl(cover) }));
        }
        return comics;
    }

    parseListHtml(html) {
        let doc = null;
        try { doc = new HtmlDocument(html); } catch (e) { doc = null; }
        let comics = [];
        if (doc) {
            try { comics = this.parseListDoc(doc); } catch (e) { comics = []; }
            if (comics.length > 0) {
                this._disposeDoc(doc);
                return comics;
            }
        }
        this._disposeDoc(doc);
        // 站点明确表示“没有数据”，或页面确实是列表页（有 comic-items / imgBox）但没有条目：
        // 这是正常的空列表，绝不能再用正则兜底（否则会把页头“大家都在搜”的链接当作品）
        if (html.indexOf("没有找到数据") >= 0
            || /id=["']comic-items["']/i.test(html)
            || /class=["'][^"']*imgBox/i.test(html)) {
            return [];
        }
        return this._parseListRegex(html);
    }

    _detectMaxPage(html, page, hasNext) {
        let tp = html.match(/id=["']total-page["'][^>]*value=["'](\d+)["']/i);
        if (!tp) tp = html.match(/name=["']total-page["'][^>]*value=["'](\d+)["']/i);
        if (tp) {
            let total = parseInt(tp[1]);
            if (total && total > 0 && total < 100000) return total;
        }
        let max = 0;
        let re = /[?&]page=(\d+)/g;
        let m;
        while ((m = re.exec(html)) !== null) {
            let n = parseInt(m[1]);
            if (n && n > max && n < 10000) max = n;
        }
        if (max >= page) return max;
        return hasNext ? page + 1 : page;
    }

    _hasNext(html, page) {
        if (html.includes("下一页") || html.includes("下页")) return true;
        if (new RegExp("[?&]page=" + (page + 1) + "(?!\\d)").test(html)) return true;
        return false;
    }

    _embeddedUrl(html) {
        if (!html) return "";
        let m = html.match(/<iframe[^>]+src=["']([^"']+)["']/i);
        if (m && m[1]) return this.absUrl(m[1]);
        m = html.match(/<meta[^>]+http-equiv=["']refresh["'][^>]+content=["'][^"']*url=([^"'>\s]+)/i);
        if (m && m[1]) return this.absUrl(m[1]);
        return "";
    }

    _snippet(html) {
        let t = String(html || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
        if (!t) t = String(html || "").slice(0, 120);
        return t.slice(0, 100);
    }

    // 万一列表页的封面结构又变了：整页都没拿到封面时，用详情页的 pageImage 兜底补齐
    async _fillCoversFromDetail(comics) {
        let need = comics.filter(c => !c.cover).slice(0, 24);
        if (need.length === 0) return;
        await this._mapLimit(need, 3, async (c) => {
            try {
                let cached = this._coverCache.get(c.id);
                if (cached) { c.cover = cached; return; }
                let html = await this.getHtml(this.baseUrl + "/manhua/" + c.id + "/", 1);
                let cover = this._pickCover(html, null);
                if (cover) {
                    c.cover = this.absUrl(cover);
                    this._coverCache.set(c.id, c.cover);
                }
                await this._sleep(60);
            } catch (e) {}
        });
    }

    async loadList(url, page) {
        let html = await this.getHtml(url);
        let comics = this.parseListHtml(html);
        if (comics.length === 0) {
            let embed = this._embeddedUrl(html);
            if (embed && embed.indexOf(url) !== 0) {
                let inner = await this.getHtml(embed);
                let innerComics = this.parseListHtml(inner);
                if (innerComics.length > 0) {
                    return { comics: innerComics, maxPage: this._detectMaxPage(inner, page, this._hasNext(inner, page)) };
                }
            }
            // 组合筛选没有结果时，站点会返回“没有找到数据”，这是正常空列表
            if (html.indexOf("没有找到数据") >= 0
                || /id=['"]comic-items['"][^>]*>\s*<\/ul>/i.test(html)) {
                return { comics: [], maxPage: page };
            }
            throw new Error("列表解析失败：页面已取到（" + html.length + " 字节），但没有找到 /manhua/ 作品链接。"
                + "页面内容开头：" + this._snippet(html));
        }
        let missing = comics.filter(c => !c.cover).length;
        if (missing > 0 && missing <= 24) {
            await this._fillCoversFromDetail(comics);
        }
        return { comics: comics, maxPage: this._detectMaxPage(html, page, this._hasNext(html, page)) };
    }

    // ================= 发现页 / 分类 / 搜索 =================

    // 发现页 = 站点首页（/）的推荐分栏：近期必看 / 猜你喜欢 / 国漫也精彩 / 热门连载 / 最新上架 …
    // 结构：<div class="Sub_H2"><span class="Title">近期必看</span><a>更多+</a></div> + <ul class="…"> <li class="list-comic">…
    // 纯正则解析首页分栏：不依赖 App 的 DOM API（更稳，且可直接用真实 HTML 验证）
    _parseHomeSectionsRegex(html) {
        if (!html) return [];
        let text = String(html);
        let parts = [];
        let headerRe = /<div[^>]+class=["'][^"']*Sub_H2[^"']*["'][^>]*>([\s\S]{0,600}?)<\/div>/gi;
        let marks = [];
        let m;
        while ((m = headerRe.exec(text)) !== null) {
            let inner = m[1];
            let tm = inner.match(/class=["'][^"']*Title[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
            let title = tm ? this._cleanTitle(tm[1].replace(/<[^>]*>/g, " ")) : "";
            title = String(title || "").replace(/更多\+?$/, "").trim();
            let hm = inner.match(/<a[^>]+href=["']([^"']+)["']/i);
            marks.push({ title: title, href: hm ? hm[1] : "", start: m.index, end: headerRe.lastIndex });
        }
        if (marks.length === 0) return [];
        let seenTitles = new Set();
        for (let i = 0; i < marks.length; i++) {
            let cur = marks[i];
            if (!cur.title || cur.title.length > 12) continue;
            if (seenTitles.has(cur.title)) continue;
            let segEnd = i + 1 < marks.length ? marks[i + 1].start : text.length;
            let seg = text.slice(cur.end, segEnd);
            let comics = [];
            let seen = new Set();
            let liRe = /<li[^>]*class=["'][^"']*list-comic[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
            let lm;
            while ((lm = liRe.exec(seg)) !== null) {
                let block = lm[1];
                let idm = block.match(/data-key=["']([^"']+)["']/) || block.match(/\/manhua\/([^\/?#"']+)/);
                if (!idm) continue;
                let id = idm[1];
                if (seen.has(id)) continue;
                let coverM = block.match(/<img[^>]+(?:data-original|data-src|src)=["']([^"']+)["']/i);
                let titleM = block.match(/class=["'][^"']*txtA[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
                let t = titleM ? titleM[1].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : "";
                t = this._cleanTitle(t);
                if (!t || this._skipTitle(t)) continue;
                seen.add(id);
                comics.push(new Comic({ id: id, title: t, cover: this.absUrl(coverM ? coverM[1] : "") }));
            }
            if (comics.length === 0) continue;
            let viewMore = null;
            if (cur.href) {
                let full = this.absUrl(cur.href);
                if (full && full.indexOf("/manhua/") < 0) {
                    viewMore = { page: "category", attributes: { category: cur.title, param: full } };
                }
            }
            seenTitles.add(cur.title);
            parts.push({ title: cur.title, comics: comics, viewMore: viewMore });
        }
        return parts;
    }

    _parseHomeSections(html) {
        // 先用纯正则版本（不依赖 App 的 DOM 实现），成功就直接返回
        try {
            let r = this._parseHomeSectionsRegex(html);
            if (r && r.length > 0) return r;
        } catch (e) {}
        let doc = null;
        try { doc = new HtmlDocument(html); } catch (e) { doc = null; }
        if (!doc) return [];

        let headers = this.qsa(doc, [".Sub_H2", ".SubH2", ".sub_h2", ".section-hd", ".floor-title", ".index-title", ".section-title"]);
        if (headers.length === 0) {
            // 兜底：用 .Title 推断（去重同一父节点）
            let seenParent = new Set();
            let titles = this.qsa(doc, [".Title"]);
            for (let t of titles) {
                let p = null;
                try { p = t.parent; } catch (e) { p = null; }
                if (!p || seenParent.has(p)) continue;
                seenParent.add(p);
                headers.push(p);
            }
        }

        let parts = [];
        let seenTitles = new Set();

        for (let h of headers) {
            let titleEl = null;
            try { titleEl = h.querySelector(".Title"); } catch (e) { titleEl = null; }
            let title = this._cleanTitle(this._text(titleEl || h));
            title = String(title || "").replace(/更多\+?$/, "").trim();
            if (!title || title.length > 12) continue;
            if (seenTitles.has(title)) continue;

            let comics = [];
            let seenIds = new Set();

            // 优先用“父容器”定位本节作品（每个分栏通常各自包在一个 div 里），
            // 不依赖 nextSibling（App 里的 nextSibling 遇到文本节点可能返回 null）
            let container = this._sectionContainer(h);
            if (container) {
                for (let c of this._parseItems(container)) {
                    if (seenIds.has(c.id)) continue;
                    seenIds.add(c.id);
                    comics.push(c);
                }
            }

            let node = h;
            for (let i = 0; comics.length === 0 && i < 12; i++) {
                try { node = node.nextSibling; } catch (e) { node = null; }
                if (!node) break;
                // 遇到下一个分栏标题就停（注意：元素自身的 class 也要判断）
                let isHeader = false;
                try {
                    let cls = String((node.attributes && node.attributes["class"]) || "").toLowerCase();
                    if (cls.indexOf("sub_h2") >= 0 || cls.indexOf("subh2") >= 0) isHeader = true;
                    else if (this.qsa(node, [".Sub_H2", ".SubH2", ".section-hd"]).length > 0) isHeader = true;
                } catch (e) {}
                if (isHeader) break;
                for (let c of this._parseItems(node)) {
                    if (seenIds.has(c.id)) continue;
                    seenIds.add(c.id);
                    comics.push(c);
                }
                if (comics.length >= 18) break;
            }
            if (comics.length === 0) continue;

            let viewMore = null;
            let more = null;
            try { more = h.querySelector("a"); } catch (e) { more = null; }
            if (more) {
                let href = this._attr(more, "href");
                let full = href ? this.absUrl(href) : "";
                if (full && full.indexOf("/manhua/") < 0) {
                    viewMore = {
                        page: "category",
                        attributes: { category: title, param: full }
                    };
                }
            }

            seenTitles.add(title);
            parts.push({ title: title, comics: comics, viewMore: viewMore });
        }

        this._disposeDoc(doc);
        return parts;
    }

    // 找分栏容器：从标题往上最多 3 层，取第一个“包含作品且只含一个分栏标题”的祖先
    _sectionContainer(header) {
        let cur = header;
        for (let i = 0; i < 3 && cur; i++) {
            let p = null;
            try { p = cur.parent; } catch (e) { p = null; }
            if (!p) break;
            cur = p;
            let headerCount = 0;
            let itemCount = 0;
            try { headerCount = this.qsa(cur, [".Sub_H2", ".SubH2", ".sub_h2", ".section-hd"]).length; } catch (e) {}
            try { itemCount = this.qsa(cur, [".list-comic"]).length; } catch (e) {}
            if (itemCount === 0) {
                try { itemCount = this.qsa(cur, ["a[href*='/manhua/']"]).length; } catch (e) {}
            }
            if (itemCount > 0 && headerCount <= 1) return cur;
        }
        return null;
    }

    explore = [
        {
            title: "92漫画",
            type: "multiPartPage",
            load: async () => {
                let parts = [];
                let firstHtml = "";
                try {
                    firstHtml = await this.getHtml(this.baseUrl + "/");
                    parts = this._parseHomeSections(firstHtml);
                } catch (e) {
                    if (String(e).includes("CloudflareException")) throw e;
                    parts = [];
                }
                if (parts.length === 0) {
                    // 第一次拿到的可能是 App 缓存的“验证后 HTML”（WebView DOM），结构可能不同；
                    // 再取一次真实网络响应（带参数避开缓存）解析
                    try {
                        let html2 = await this.getHtml(this.baseUrl + "/?from=app", 1);
                        let p2 = this._parseHomeSections(html2);
                        if (p2.length > 0) parts = p2;
                    } catch (e) {
                        if (String(e).includes("CloudflareException")) throw e;
                    }
                }
                if (!parts || parts.length === 0) {
                    // 首页结构变化时退回热门列表，保证发现页不为空
                    let res = await this.loadList(this.baseUrl + "/list/click/?page=1", 1);
                    parts = [{ title: "热门漫画", comics: res.comics, viewMore: null }];
                }
                // 顺带预取分类页筛选（供「分类」页使用）
                this._prefetchFilters().catch(() => {});
                return parts;
            }
        }
    ]

    // ================= 分类筛选（题材一级 / 读者·进度·地区 二级，可叠加） =================

    _filterCache = null;

    // 站点「题材」标签（抓包日志里的真实列表；预取失败时用它兜底，保证一级页不空）
    _tagDefaults = [
        ["#百合","baihe"], ["#悬疑","xuanyi"], ["#爱情","aiqing"], ["#TL","TL"],
        ["#耽美","danmei"], ["冒险","maoxian"], ["#奇幻","qihuan"], ["#冒险","maoxian2"],
        ["恋爱","lianai"], ["奇幻","qihuan2"], ["欢乐向","huanlexiang"], ["#穿越","chuanyue"],
        ["#异世界","yishijie"], ["轻小说","qingxiaoshuo"], ["校园","xiaoyuan"], ["#节操","jiecao"],
        ["#治愈","zhiyu"], ["#后宫","hougong"], ["#校园","xiaoyuan2"], ["#轻小说","qingxiaoshuo2"],
        ["魔法","mofa"], ["爱情","aiqing2"], ["职场","zhichang"], ["#转生","zhuansheng"],
        ["#职场","zhichang2"], ["魔幻","mohuan"], ["治愈","zhiyu2"], ["格斗","gedou"],
        ["性转换","xingzhuanhuan"], ["搞笑","gaoxiao"], ["热血","rexue"], ["#神鬼","shengui"],
        ["神鬼","shengui2"], ["后宫","hougong2"], ["科幻","kehuan"], ["励志","lizhi"],
        ["体育","tiyu"], ["#竞技","jingji"], ["少年","shaonian"], ["震撼","zhenhan"],
        ["生活","shenghuo"], ["#魔幻","mohuan2"], ["#欢乐向","huanlexiang2"], ["#伪娘","weiniang"],
        ["悬疑","xuanyi2"], ["惊悚","jingsong"], ["恐怖","kongbu"], ["限制级","xianzhiji"],
        ["机甲","jijia"], ["#搞笑","gaoxiao2"], ["战斗","zhandou"], ["卖肉","mairou"],
        ["颜艺","yanyi"], ["#格斗","gedou2"], ["福瑞","furui"], ["灵异","lingyi"],
        ["日常","richang"], ["剧情","juqing"], ["绅士","shenshi"], ["运动","yundong"],
        ["#侦探","zhentan"], ["#生存","shengcun"], ["#其他","qita"], ["节操","jiecao2"],
        ["ゆり","unknown"], ["战争","zhanzheng"], ["#科幻","kehuan2"], ["#长条","changtiao"],
        ["四格","sige"], ["神魔","shenmo"], ["美食","meishi"], ["#都市","dushi"],
        ["#生活","shenghuo2"], ["竞技","jingji2"], ["#励志","lizhi2"], ["TS","TS"],
        ["侦探","zhentan2"], ["历史","lishi"], ["百合","baihe2"], ["#四格","sige2"],
        ["#战争","zhanzheng2"], ["西方魔幻","xifangmohuan"], ["#愛情","aiqing3"], ["#長條","zhangtiao"],
        ["彩虹","caihong"], ["#性转换","xingzhuanhuan2"], ["#重生","zhongsheng"], ["#美食","meishi2"],
        ["萌系","mengxi"], ["同人","tongren"], ["音乐舞蹈","yinyuewudao"], ["纯爱","chunai"],
        ["#机战","jizhan"], ["武侠","wuxia"], ["幻想","huanxiang"], ["#萌系","mengxi2"],
        ["机战","jizhan2"], ["其他","qita2"], ["#惊悚","jingsong2"], ["耽美","danmei2"],
        ["都市","dushi2"], ["泡泡","paopao"], ["宅系","zhaixi"], ["推理","tuili"],
        ["少女","shaonv"], ["#热血","rexue2"], ["泛爱","fanai"], ["#武侠","wuxia2"],
        ["#音乐舞蹈","yinyuewudao2"], ["伪娘","weiniang2"], ["乙女","yinv"], ["高清单行","gaoqingdanxing"],
        ["秀吉","xiuji"], ["#FATE","FATE"], ["#彩色","caise"], ["西幻","xihuan"],
        ["#C99","C99"], ["#C101","C101"], ["舰娘","jianniang"], ["---","unknown2"],
        ["#历史","lishi2"], ["#C102","C102"], ["总裁","zongcai"], ["#无修正","wuxiuzheng"],
        ["#AA","AA"], ["家庭","jiating"], ["改编","gaibian"], ["虐心","nuexin"],
        ["青年","qingnian"], ["#舰娘","jianniang2"], ["爆笑","baoxiao"], ["猎奇","lieqi"],
        ["宫斗","gongdou"], ["橘味","juwei"], ["装逼","zhuangbi"], ["东方","dongfang"],
        ["栏目","lanmu"], ["动作","dongzuo"], ["社会","shehui"], ["异世界","yishijie2"],
        ["恶搞","egao"], ["霸总","bazong"], ["古风","gufeng"], ["穿越","chuanyue2"],
        ["玄幻","xuanhuan"], ["日更","rigeng"], ["吸血","xixie"], ["萝莉","luoli"],
        ["漫改","mangai"], ["唯美","weimei"], ["青春","qingchun"], ["宅男腐女","zhainanfunv"],
        ["老师","laoshi"], ["诱惑","youhuo"], ["杂志","zazhi"], ["脑洞","naodong"],
        ["其它","qita3"], ["#恐怖","kongbu2"], ["#C105","C105"], ["#东方","dongfang2"],
        ["权谋","quanmou"], ["#C107","C107"], ["#C108","C108"],
    ];

    _parseQuery(q) {
        let out = {};
        if (!q) return out;
        for (let seg of String(q).split("&")) {
            if (!seg) continue;
            let i = seg.indexOf("=");
            let k = i < 0 ? seg : seg.slice(0, i);
            let v = i < 0 ? "" : seg.slice(i + 1);
            try { out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, " ")); } catch (e) { out[k] = v; }
        }
        return out;
    }

    _buildQuery(params) {
        let parts = [];
        for (let k in params) {
            if (params[k] === undefined || params[k] === null || params[k] === "") continue;
            parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(params[k]));
        }
        return parts.join("&");
    }

    _isNavSegment(seg) {
        return ["click", "update", "wanjie", "rank", "list", "search", "manhua", "page", "-post"].indexOf(String(seg).toLowerCase()) >= 0;
    }

    // 站点分类页结构：
    // <div class="filter-nav"><div class="filter-item"><label>题材</label><ul><li><a href="/list/baihe/">#百合</a></li>...
    _parseFilterGroups(html) {
        let groups = new Map();
        let doc = null;
        try { doc = new HtmlDocument(html); } catch (e) { doc = null; }
        if (!doc) return groups;

        let items = this.qsa(doc, [".filter-nav .filter-item", ".filter-item"]);
        for (let item of items) {
            let labelEl = null;
            try { labelEl = item.querySelector("label"); } catch (e) { labelEl = null; }
            let name = this._cleanTitle(this._text(labelEl));
            if (!name || name.length > 6) continue;
            let entries = [];
            for (let a of this.qsa(item, ["a"])) {
                let href = this._attr(a, "href");
                if (!href) continue;
                let label = this._cleanTitle(this._text(a));
                if (!label || label.length > 12) continue;
                let url = this.absUrl(href);
                if (!url) continue;
                let m = url.match(/\/list\/([^\/?#]+)\/?/);
                let value = m ? m[1] : "";
                entries.push({ label: label, value: value, url: url });
            }
            if (entries.length > 0 && !groups.has(name)) {
                groups.set(name, { key: name, items: entries });
            }
        }
        this._disposeDoc(doc);
        return groups;
    }

    async _prefetchFilters(force) {
        if (!force && this._filterCache && Date.now() - this._filterCache.at < 10 * 60 * 1000) {
            return this._filterCache;
        }
        let groups = new Map();
        let candidates = [this.baseUrl + "/list/", this.baseUrl + "/list/click/"];
        for (let u of candidates) {
            try {
                let html = await this.getHtml(u, 1);
                let g = this._parseFilterGroups(html);
                if (g && g.size > 0) { groups = g; break; }
            } catch (e) {}
        }
        this._filterCache = { at: Date.now(), groups: groups };
        return this._filterCache;
    }

    _tagGroup() {
        let cache = this._filterCache;
        if (!cache || !cache.groups || cache.groups.size === 0) return null;
        for (let entry of cache.groups) {
            if (entry[0] === "题材") return entry[1];
        }
        let best = null;
        for (let entry of cache.groups) {
            let g = entry[1];
            if (!best || g.items.length > best.items.length) best = g;
        }
        return best;
    }

    // 动态 part 的 loader 必须是同步的，所以这里只读预取缓存 / 内置表
    _categoryTagItems() {
        let out = [];
        out.push({ label: "全部", target: { page: "category", attributes: { category: "全部", param: this.baseUrl + "/list/" } } });
        let items = [];
        let g = this._tagGroup();
        if (g && g.items && g.items.length > 0) {
            items = g.items;
        } else {
            for (let t of this._tagDefaults) {
                items.push({ label: t[0], value: t[1], url: this.baseUrl + "/list/" + t[1] + "/" });
            }
        }
        for (let it of items) {
            if (!it || it.label === "全部" || !it.value) continue;
            out.push({ label: it.label, target: { page: "category", attributes: { category: it.label, param: it.url } } });
        }
        return out;
    }

    // App 用 "-" 分隔“值”和“显示名”，值里的 "-" 必须转义
    _encodeOption(group, seg) {
        return encodeURIComponent(String(group) + "|" + String(seg)).replace(/-/g, "%2D");
    }

    _decodeOption(opt) {
        let raw = String(opt || "").replace(/%2D/gi, "-");
        if (!raw) return null;
        try {
            let d = decodeURIComponent(raw);
            let i = d.indexOf("|");
            if (i <= 0) return null;
            return { group: d.slice(0, i), seg: d.slice(i + 1) };
        } catch (e) { return null; }
    }

    // 站点组合规则：/list/<题材>-<读者>-<进度>-<地区>/，空的段省略
    _categoryOrder() {
        return ["题材", "读者", "进度", "地区"];
    }

    _tagSegFromParam(param) {
        let m = String(param || "").match(/\/list\/([^\/?#]+)\/?/);
        if (!m) return "";
        let seg = m[1];
        if (this._isNavSegment(seg)) return "";
        return seg;
    }

    _buildCategoryUrl(param, options, page) {
        let p = String(param || "");
        if (p && !/\/list(\/|$)/.test(p)) {
            // 「更多+」指向排行等非分类页时，直接用它，只补页码
            let qi = p.indexOf("?");
            let path = qi >= 0 ? p.slice(0, qi) : p;
            let params = qi >= 0 ? this._parseQuery(p.slice(qi + 1)) : {};
            params["page"] = String(page);
            return path + "?" + this._buildQuery(params);
        }
        let map = {};
        let tag = this._tagSegFromParam(param);
        if (tag) map["题材"] = tag;
        for (let o of options || []) {
            let d = this._decodeOption(o);
            if (!d || !d.group) continue;
            if (d.seg) map[d.group] = d.seg;
            else delete map[d.group];
        }
        let segs = [];
        for (let k of this._categoryOrder()) {
            if (map[k]) segs.push(map[k]);
        }
        let path = this.baseUrl + "/list/" + (segs.length > 0 ? segs.join("-") + "/" : "");
        return path + "?page=" + page;
    }

    category = {
        title: "92漫画",
        parts: [
            {
                name: "题材",
                type: "dynamic",
                loader: () => this._categoryTagItems()
            }
        ]
    }

    categoryComics = {
        optionLoader: async (category, param) => {
            // 排行榜（/comic/rank/）这类页面没有分类筛选，直接不给选项
            if (param && String(param).indexOf("/list/") < 0) return [];
            // 筛选分组在每页都一样，优先用发现页预取到的缓存；没有才去抓当前页
            let groups = null;
            if (this._filterCache && this._filterCache.groups && this._filterCache.groups.size > 0) {
                groups = this._filterCache.groups;
            }
            if ((!groups || groups.size === 0) && param) {
                try {
                    groups = this._parseFilterGroups(await this.getHtml(param, 1));
                } catch (e) { groups = null; }
            }
            if (!groups || groups.size === 0) {
                let cache = await this._prefetchFilters(true);
                groups = cache.groups;
            }
            let res = [];
            for (let entry of groups) {
                let name = entry[0];
                let g = entry[1];
                if (name === "题材") continue;          // 题材留在上一级
                if (g.items.length > 12) continue;
                let opts = ["-全部"];
                for (let it of g.items) {
                    if (!it.value || it.label === "全部") continue;
                    opts.push(this._encodeOption(name, it.value) + "-" + it.label);
                }
                if (opts.length > 1) res.push({ label: name, options: opts });
            }
            return res;
        },
        // 站点支持叠加：/list/<题材>-<读者>-<进度>-<地区>/
        load: async (category, param, options, page) => {
            return await this.loadList(this._buildCategoryUrl(param, options, page), page);
        }
    }

    search = {
        load: async (keyword, options, page) => {
            let kw = encodeURIComponent((keyword || "").trim());
            return await this.loadList(this.baseUrl + "/search/?keywords=" + kw + "&page=" + page, page);
        },
        enableTagsSuggestions: false
    }

    // ================= 详情 =================

    _pickTitle(html, doc) {
        let og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
        if (og && og[1]) return og[1].trim();
        let pt = html.match(/var\s+pageTitle\s*=\s*["']([^"']+)["']/);
        if (pt && pt[1]) {
            let t = pt[1].replace(/漫画.*$/, "").replace(/\s*[-_|｜].*$/, "").trim();
            if (t) return t;
        }
        let h1 = this.qs(doc, ["h1", ".title", ".book-title", ".comic-title"]);
        if (h1 && this._text(h1)) return this._text(h1);
        let t = html.match(/<title>([^<]+)<\/title>/i);
        if (t && t[1]) {
            return t[1].replace(/\s*[-_|｜].*$/, "").replace(/漫画.*$/, "").trim();
        }
        return "";
    }

    _pickCover(html, doc) {
        let og = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
        if (og && og[1] && !this._isBadCoverUrl(og[1])) return og[1];
        let pi = html.match(/var\s+pageImage\s*=\s*["']([^"']+)["']/);
        if (pi && pi[1] && !this._isBadCoverUrl(pi[1])) return pi[1];
        let img = this.qs(doc, ["img.cover", ".cover img", ".book-cover img", ".detail img", "img"]);
        if (img) {
            let c = this._coverFromSelf(img) || this._attr(img, "src");
            if (c) return c;
        }
        let cm = html.match(/https?:\/\/[^"'\s>]*alltucdn[^"'\s>]*/i);
        return cm ? cm[0] : "";
    }

    comic = {
        loadInfo: async (id) => {
            let url = this.baseUrl + "/manhua/" + id + "/";
            let html = await this.getHtml(url);
            let doc = new HtmlDocument(html);

            let title = "";
            let nameEl = this.qs(doc, ["#comicName", ".BarTit"]);
            if (nameEl) title = this._cleanTitle(this._text(nameEl));
            if (!title) title = this._pickTitle(html, doc) || id;
            let cover = this.absUrl(this._pickCover(html, doc));

            let sub = this.qs(doc, [".Introduct_Sub .sub_r", ".sub_r", ".Info .sub_r"]);

            // 作者：.sub_r 里第一个没有链接的 .txtItme
            let author = "";
            if (sub) {
                for (let p of this.qsa(sub, [".txtItme"])) {
                    if (this.qsa(p, ["a"]).length > 0) continue;
                    let t = this._cleanTitle(this._text(p));
                    if (t && t.length <= 40) { author = t; break; }
                }
            }
            if (!author) {
                let am = html.match(/作者[:：\s]*([^<\n|]{1,30})/);
                if (am) author = am[1].trim();
            }

            let status = "未知";
            if (html.includes("连载中") || html.includes("连载")) status = "连载中";
            else if (html.includes("已完结") || html.includes("完结")) status = "已完结";

            // 更新时间：站点用 <span class="date">2024-12-06 18:07</span>
            let updateTime = "";
            let dateEl = null;
            try { dateEl = doc.querySelector(".date"); } catch (e) { dateEl = null; }
            if (dateEl) updateTime = this._text(dateEl);
            if (!updateTime) {
                let dtm = html.match(/(\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}(?::\d{2})?)?)/);
                if (dtm) updateTime = dtm[1];
            }

            // 简介：优先 #full-des，其次 .txtDesc，最后才用 meta，并去掉“介绍:”和 SEO 套话
            let description = "";
            let desEl = this.qs(doc, ["#full-des", ".txtDesc", "#simple-des"]);
            if (desEl) description = this._text(desEl);
            if (!description) {
                let de = this.qs(doc, [".Introduct_Sub", ".desc", ".description", ".intro", ".summary"]);
                if (de) description = this._text(de);
            }
            if (!description) {
                let dm = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
                if (dm && dm[1]) description = dm[1].trim();
            }
            description = this._cleanDescription(description);

            // 标签：.sub_r 里的 /list/ 链接，按路径归类到 题材/读者/进度/地区
            let tagBuckets = {};
            if (sub) {
                for (let a of this.qsa(sub, ["a"])) {
                    let href = this._attr(a, "href");
                    if (!href || href.indexOf("/list/") < 0) continue;
                    let label = this._cleanTitle(this._text(a));
                    if (!label || label.length > 12) continue;
                    let m = href.match(/\/list\/([^\/?#]+)/);
                    if (!m) continue;
                    let group = this._tagGroupOfPath(m[1]);
                    if (!tagBuckets[group]) tagBuckets[group] = [];
                    if (tagBuckets[group].indexOf(label) < 0) tagBuckets[group].push(label);
                }
            }

            let chapterMap = this._parseChapters(doc, id);
            if (chapterMap.size === 0) {
                this._disposeDoc(doc);
                throw new Error("没有解析到章节列表：页面已取到（" + html.length + " 字节），可能站点改版或需要登录。");
            }

            let tags = {};
            if (author) tags["作者"] = [author];
            for (let k of ["题材", "读者", "地区", "进度"]) {
                if (tagBuckets[k] && tagBuckets[k].length > 0) tags[k] = tagBuckets[k];
            }
            if (!tags["进度"]) tags["状态"] = [status];
            else tags["进度"] = [status];
            this._disposeDoc(doc);

            // 详情页的“热门推荐”整块 → recommend
            let recommend = [];
            try {
                let secs = this._parseHomeSectionsRegex(html);
                for (let sec of secs) {
                    if (sec.title.indexOf("推荐") >= 0 || sec.title.indexOf("猜你") >= 0) {
                        recommend = sec.comics.slice(0, 12);
                        break;
                    }
                }
            } catch (e) {}

            return new ComicDetails({
                title: title,
                cover: cover,
                description: description,
                tags: tags,
                chapters: chapterMap,
                recommend: recommend,
                updateTime: updateTime,
                url: url
            });
        },

        loadEp: async (comicId, epId) => {
            let parts = String(epId || "").split("/");
            let mangaId = parts[0] ? decodeURIComponent(parts[0]) : "";
            let chapId = parts[1] || "";
            if (!mangaId || !chapId) {
                mangaId = String(comicId || "");
                chapId = parts[0] || "";
            }
            // 兼容旧记录里的 “章节-页码” 形式
            chapId = String(chapId).replace(/-\d+$/, "");
            if (!mangaId || !chapId) throw new Error("章节参数无效，请重新进入该章节。");

            let cacheKey = mangaId + "/" + chapId;
            if (this._epCache.has(cacheKey)) {
                return { images: this._epCache.get(cacheKey) };
            }

            let firstUrl = this._chapterUrl(mangaId, chapId, 1);
            let html = await this.getHtml(firstUrl);

            let totalPages = this._totalPages(html, mangaId, chapId);

            let perPage = [this._chapterImages(html)];
            if (totalPages > 1) {
                let idxs = [];
                for (let i = 2; i <= totalPages; i++) idxs.push(i);
                let rest = await this._mapLimit(idxs, 5, async (i) => {
                    try {
                        let ph = await this.getHtml(this._chapterUrl(mangaId, chapId, i), 1);
                        return this._chapterImages(ph);
                    } catch (e) {
                        return null;
                    }
                });

                // 失败的分页再串行补一次（网络抖动/waf 偶发）
                let failed = [];
                for (let i = 0; i < idxs.length; i++) {
                    if (!rest[i] || rest[i].length === 0) failed.push(i);
                }
                for (let i of failed) {
                    try {
                        await this._sleep(80);
                        let ph = await this.getHtml(this._chapterUrl(mangaId, chapId, idxs[i]), 2);
                        rest[i] = this._chapterImages(ph);
                    } catch (e) {
                        rest[i] = [];
                    }
                }
                for (let r of rest) perPage.push(r || []);
            }

            let images = [];
            let seen = new Set();
            for (let list of perPage) {
                for (let u of list) {
                    if (u && !seen.has(u)) {
                        seen.add(u);
                        images.push(u);
                    }
                }
            }

            if (images.length === 0) {
                throw new Error("未从本章页面解析到图片（页面 " + html.length + " 字节）。可能是防盗链或页面改版。");
            }
            if (this._epCache.size > 30) this._epCache.clear();
            this._epCache.set(cacheKey, images);
            return { images: images };
        },

        onImageLoad: (url, comicId, epId) => {
            let parts = String(epId || "").split("/");
            let chap = parts.length === 2 ? parts[1] : parts[0];
            chap = String(chap || "").replace(/-\d+$/, "");
            let referer = this.baseUrl + "/manhua/" + (parts.length === 2 ? parts[0] : comicId) + "/" + chap + ".html";
            let headers = { ...this.imageHeaders, "Referer": referer };
            let c = this._cookieOverride();
            if (c) headers["Cookie"] = c;
            return { url: url, headers: headers };
        },

        onThumbnailLoad: (url) => {
            let headers = { ...this.imageHeaders, "Referer": this.baseUrl + "/" };
            let c = this._cookieOverride();
            if (c) headers["Cookie"] = c;
            return { headers: headers };
        },

        link: {
            domains: ["h5.92mh.com", "92mh.com", "www.92mh.com", "m.92mh.com", "wap.92mh.com"],
            linkToId: (url) => {
                let m = String(url).match(/\/manhua\/([^\/?#]+)/);
                if (m && m[1]) return decodeURIComponent(m[1]);
                return null;
            }
        }
    }

    // ================= 阅读页解析 =================

    _chapterUrl(mangaId, chapId, pageIndex) {
        if (!pageIndex || pageIndex <= 1) {
            return this.baseUrl + "/manhua/" + mangaId + "/" + chapId + ".html";
        }
        return this.baseUrl + "/manhua/" + mangaId + "/" + chapId + "-" + pageIndex + ".html";
    }

    _totalPages(html, mangaId, chapId) {
        let total = 1;
        let pm = html.match(/<p>\s*\d+\s*\/\s*(\d+)\s*<\/p>/i);
        if (pm) total = parseInt(pm[1]) || 1;
        if (!total || total < 1) total = 1;
        if (total > 60) total = 60;
        if (total === 1) {
            let re = new RegExp("/manhua/" + mangaId + "/" + chapId + "-(\\d+)\\.html", "g");
            let lm;
            let maxPage = 1;
            while ((lm = re.exec(html)) !== null) {
                let n = parseInt(lm[1]);
                if (n > maxPage && n < 60) maxPage = n;
            }
            total = maxPage;
        }
        return total;
    }

    _isUiImage(src, tag) {
        let low = String(src).toLowerCase();
        if (low.includes("loading") || low.includes("lazyload") || low.endsWith(".gif") || low.includes("blank.")) return true;
        if (/(logo|icon|avatar|qrcode|banner|share|advert|sprite|default)/.test(low)) return true;
        if (/h5\.92mh\.com\/(static|assets|images|css|js)\//.test(low)) return true;
        if (/id=["']manga-image["']/i.test(tag)) return false;
        return false;
    }

    _chapterImages(html) {
        let out = [];
        // 1) 站点正文图，优先且唯一
        let mainRe = /<img\b[^>]*id=["']manga-image["'][^>]*>/i;
        let mm = html.match(mainRe);
        if (mm) {
            let src = this._imgTagAttr(mm[0]);
            if (src) out.push(this.absUrl(src));
            if (out.length > 0) return out;
        }
        // 2) 没有 id 时，退化为“所有像图片的 <img>”，过滤站点图标/广告
        let imgRe = /<img\b[^>]*>/gi;
        let m;
        while ((m = imgRe.exec(html)) !== null) {
            let tag = m[0];
            let src = this._imgTagAttr(tag);
            if (!src) continue;
            if (this._isUiImage(src, tag)) continue;
            out.push(this.absUrl(src));
        }
        // 3) 脚本里的图片直链兜底
        if (out.length === 0) {
            let jsonRe = /["'](https?:\/\/[^"'\s\\]+?\.(?:jpg|jpeg|png|webp|avif))["']/gi;
            while ((m = jsonRe.exec(html)) !== null) {
                if (this._isUiImage(m[1], "")) continue;
                out.push(this.absUrl(m[1]));
            }
        }
        return out;
    }

    // 站点详情页有多个目录：连载列表 / 番外篇列表 / 卷列表 → 返回分组 Map（App 会显示成多目录）
    _parseChapters(doc, mangaId) {
        let groups = new Map();
        let seen = new Set();
        let anchors = this.qsa(doc, ["a[href*='/manhua/']"]);
        if (!anchors || anchors.length === 0) anchors = this.qsa(doc, ["a"]);

        for (let a of anchors) {
            let href = this._attr(a, "href");
            if (!href || href.indexOf("/manhua/") < 0) continue;
            let m = href.match(/\/manhua\/([^\/?#]+)\/(\d+)(?:-(\d+))?\.html/);
            if (!m) continue;
            let mid = "";
            try { mid = decodeURIComponent(m[1]); } catch (e) { mid = m[1]; }
            if (mid !== mangaId) continue;
            let pageIdx = m[3] ? parseInt(m[3]) : 1;
            if (pageIdx > 1) continue;
            let cid = m[2];
            if (!cid || seen.has(cid)) continue;

            let text = this._text(a);
            if (!text) continue;
            let sec = this._sectionOf(a);
            let name = String(sec || "").replace(/列表$/, "").trim();
            if (!name) name = "连载";
            if (name.indexOf("连载") >= 0) name = "连载";

            let num = 0;
            let tn = text.match(/(\d+(?:\.\d+)?)\s*(?:话|章|回|集|卷)/);
            if (tn) num = parseFloat(tn[1]);
            if (!num) {
                let tn2 = text.match(/^第?\s*(\d+(?:\.\d+)?)\s*$/);
                if (tn2) num = parseFloat(tn2[1]);
            }
            if (!num) num = parseInt(cid) || 0;

            seen.add(cid);
            if (!groups.has(name)) groups.set(name, []);
            groups.get(name).push({ cid: cid, num: num, text: text });
        }

        let result = new Map();
        for (let entry of groups) {
            let name = entry[0];
            let list = entry[1];
            if (name === "连载") {
                list.sort((x, y) => x.num - y.num);
            }
            let map = new Map();
            for (let it of list) {
                map.set(mangaId + "/" + it.cid, it.text);
            }
            if (map.size > 0) result.set(name, map);
        }
        return result;
    }

    // ================= 阅读页解析 =================

    _chapterUrl(mangaId, chapId, pageIndex) {
        if (!pageIndex || pageIndex <= 1) {
            return this.baseUrl + "/manhua/" + mangaId + "/" + chapId + ".html";
        }
        return this.baseUrl + "/manhua/" + mangaId + "/" + chapId + "-" + pageIndex + ".html";
    }

    _totalPages(html, mangaId, chapId) {
        let total = 1;
        let pm = html.match(/<p>\s*\d+\s*\/\s*(\d+)\s*<\/p>/i);
        if (pm) total = parseInt(pm[1]) || 1;
        if (!total || total < 1) total = 1;
        if (total > 60) total = 60;
        if (total === 1) {
            let re = new RegExp("/manhua/" + mangaId + "/" + chapId + "-(\\d+)\\.html", "g");
            let lm;
            let maxPage = 1;
            while ((lm = re.exec(html)) !== null) {
                let n = parseInt(lm[1]);
                if (n > maxPage && n < 60) maxPage = n;
            }
            total = maxPage;
        }
        return total;
    }

    _isUiImage(src, tag) {
        let low = String(src).toLowerCase();
        if (low.includes("loading") || low.includes("lazyload") || low.endsWith(".gif") || low.includes("blank.")) return true;
        if (/(logo|icon|avatar|qrcode|banner|share|advert|sprite|default)/.test(low)) return true;
        if (/h5\.92mh\.com\/(static|assets|images|css|js)\//.test(low)) return true;
        if (/id=["']manga-image["']/i.test(tag)) return false;
        return false;
    }

    _chapterImages(html) {
        let out = [];
        // 1) 站点正文图，优先且唯一
        let mainRe = /<img\b[^>]*id=["']manga-image["'][^>]*>/i;
        let mm = html.match(mainRe);
        if (mm) {
            let src = this._imgTagAttr(mm[0]);
            if (src) out.push(this.absUrl(src));
            if (out.length > 0) return out;
        }
        // 2) 没有 id 时，退化为“所有像图片的 <img>”，过滤站点图标/广告
        let imgRe = /<img\b[^>]*>/gi;
        let m;
        while ((m = imgRe.exec(html)) !== null) {
            let tag = m[0];
            let src = this._imgTagAttr(tag);
            if (!src) continue;
            if (this._isUiImage(src, tag)) continue;
            out.push(this.absUrl(src));
        }
        // 3) 脚本里的图片直链兜底
        if (out.length === 0) {
            let jsonRe = /["'](https?:\/\/[^"'\s\\]+?\.(?:jpg|jpeg|png|webp|avif))["']/gi;
            while ((m = jsonRe.exec(html)) !== null) {
                if (this._isUiImage(m[1], "")) continue;
                out.push(this.absUrl(m[1]));
            }
        }
        return out;
    }}
