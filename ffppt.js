/**
 * 飞翔漫画 (ffppt.com) Venera 漫画源
 *
 * 版本: 1.1.1
 * 站点: 飞翔漫画网 https://ffppt.com/ (帝国CMS / EmpireCMS, UTF-8)
 *
 * 1.1.1 (2026-11-26):
 * - 移除详情页的「预览」区块: 不再返回 thumbnails, 详情页不再显示封面大图预览.
 *
 * 1.1.0 修复 (2026-11-26):
 * - 章节目录改为「首次全量 + 之后增量」: 长篇作品(如《武炼巅峰》)有 79 页目录,
 *   旧实现每次打开都要重新请求全部 79 页, 网络稍差就会又慢又整页报错.
 *   现在首次成功后把完整目录缓存到本地, 之后只请求详情页 + 最后一页,
 *   秒级打开的同时也能发现新增章节.
 * - 目录分页 10 路并发 + 单页 15 秒超时 + 失败自动重试 + 旧缓存兜底,
 *   个别分页偶发失败不再让整个目录直接报错.
 * - 详情页不再为了「验证封面」去抓章节页和图片, 直接使用详情页封面,
 *   打开短篇漫画从 3-6 秒降到 1-2 秒.
 * - 首页不再为「最近更新」逐部抓详情页补封面, 只复用封面缓存与最新列表页,
 *   首页从 6 秒以上降到 1-2 秒.
 * - 新增链接解析: 浏览器/分享里打开 https://ffppt.com/novel27073/ 可直接进入 App.
 * - 网络异常统一为中文提示(超时/连接失败/HTTP 状态), 不再把 DioException 原文抛给界面.
 * - 图片地址折叠多余斜杠, 避免图床二次跳转; 封面请求不再阻塞详情页.
 *
 * 历史版本:
 * 1.0.8 (2026-11-19): 正文图片遵循原站 Referrer 策略; 识别图床 HTTP 200 的站点提示图.
 * 1.0.7 (2026-11-16): 最近更新优先使用已验证封面; 补图限制并发.
 * 1.0.6 (2026-11-14): 瓜子图床正文请求无 Referer.
 * 1.0.5 (2026-11-13): 正文改用已验证 CDN 地址; 去掉封面字节回调.
 * 1.0.4 (2026-11-13): img.dongman.la 改用其公布的 CDN 域名; 目录并发抓取并合并分页.
 * 1.0.3 (2026-10-13): 首页文字更新条目补封面缓存.
 * 1.0.2 (2026-10-13): 目录按 /novel{id}/?p=N 分页, 合并全部页面.
 * 1.0.1: 首页最近更新空封面改用 favicon 占位; 图片请求头按站点分流.
 *
 * 站点结构 (2026-08-26 取证, 2026-11-26 复核):
 * - 首页: 推荐区 .de-cu .normal-image1 (7 卡片) + 最近更新 .moi_cap_nhat ul li (20 条, 纯文字)
 * - 分类/列表页: /{slug}/ 与 /{slug}/index_N.html 分页, 卡片 .home-truyendecu, 每页 20 卡
 *   guoman hanman riman oumei gangtai latest release popular completed
 * - 搜索: GET /e/search/index.php?keyboard={kw}&show=title,writer,byr&searchget=1
 *   302 -> /e/search/result/?searchid=N
 * - 详情: /novel{id}/, 标题 h3.title[itemprop=name] / h2.single_title,
 *   封面 .info-holder img[itemprop=image] / og:image, 简介 .desc-text, 章节 #list-chapter,
 *   章节分页 /novel{id}/?p=N (每页 50 章, 分页导航在 .pagination-chap / #pagination)
 * - 章节: /novel{id}/chapter{N}.html, 图片为 img.comic_img 的 data-original,
 *   阅读页 meta[name=referrer] 为 never (部分图床必须无 Referer)
 * - 图片 CDN: img.dongman.la (改用 dmlimg.youjieke.host), t-nd2-1.6wm.top,
 *   c-nd3-1.6wm.top, f2-img.534zm.com, img.guazicdn.com, images.dmzj.com 等
 *
 * 已知限制:
 * - 长篇作品首次打开仍需抓取全部分页(最长约 20 秒), 之后走本地缓存;
 * - g-mh.online / 6wm.top 等图床偶发 TLS/传输很慢, 属外部 CDN 网络层问题;
 * - 搜索频率限制(Cookie zmauylastsearchtime), 频繁搜索可能被临时拦截.
 */

class Ffppt extends ComicSource {
    name = "飞翔漫画";
    key = "ffppt";
    version = "1.1.1";
    minAppVersion = "1.0.0";
    url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/ffppt.js";

    HOST = "https://ffppt.com";
    UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
    PLACEHOLDER_COVER = "https://ffppt.com/favicon.ico?venera-no-cover=1";
    NO_COVER_PNG = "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";

    // 单次请求超时: 网络差时快速失败并重试, 而不是无限等待.
    REQUEST_TIMEOUT = 15000;
    // 目录分页并发数: 站点单页约 0.7-1.5 秒, 10 路并发可把 79 页压到 8-10 秒.
    PAGE_CONCURRENCY = 10;
    // 完整目录缓存, 最多保留的漫画数.
    DIR_CACHE_KEY = "ffpptDirectoryV2";
    DIR_CACHE_LIMIT = 6;
    // 封面缓存(供首页最近更新复用).
    COVER_CACHE_KEY = "ffpptCoverCacheV4";
    COVER_CACHE_LIMIT = 400;
    // 首页后台补封面的状态(不阻塞首页).
    coverPrefetching = false;
    lastCoverPrefetch = 0;

    /* ======================= 基础工具 ======================= */

    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /** 给 Promise 加超时; 注意 Venera 没有 clearTimeout, 用标志位防止二次 settle. */
    withTimeout(promise, ms, message) {
        return new Promise((resolve, reject) => {
            let done = false;
            setTimeout(() => {
                if (done) return;
                done = true;
                reject(new Error(message));
            }, ms);
            Promise.resolve(promise).then(value => {
                if (done) return;
                done = true;
                resolve(value);
            }, error => {
                if (done) return;
                done = true;
                reject(error);
            });
        });
    }

    /** 把底层网络异常转成可读的中文提示. */
    friendlyError(action, error) {
        const text = String(error && error.message ? error.message : (error || ""));
        if (text.indexOf("超时") >= 0 || /timeout/i.test(text)) {
            return new Error(action + "超时，请检查网络或代理后重试");
        }
        return new Error(action + "网络连接失败，请检查网络或代理后重试");
    }

    /** GET 文本页面, 带超时和友好错误. */
    async getText(url, headers, action) {
        let request = null;
        try {
            request = Network.get(url, headers);
            return await this.withTimeout(request, this.REQUEST_TIMEOUT, action + "超时");
        } catch (error) {
            console.log("ffppt " + action + " 失败: " + error);
            throw this.friendlyError(action, error);
        }
    }

    /** 构造请求头 */
    _headers(referer) {
        const h = { "User-Agent": this.UA };
        if (referer) h["Referer"] = referer;
        return h;
    }

    /** 图片的懒加载地址优先于占位src；仅返回可请求的HTTP地址。 */
    imageCover(img) {
        if (!img) return "";
        for (const key of ["data-original", "data-src", "src"]) {
            const value = String(img.attributes[key] || "").trim();
            if (!value || /^(?:data|javascript|about):/i.test(value)) continue;
            const cover = this.absoluteUrl(value);
            if (this.isRealCover(cover)) return cover;
        }
        return "";
    }

    isRealCover(cover) {
        return typeof cover === "string" && /^https?:\/\//i.test(cover)
            && !/\/favicon(?:\.[^/?#]+)?(?:[?#]|$)/i.test(cover);
    }

    /** 只取当前作品封面，不误取页面里的推荐作品图片。 */
    detailCover(doc) {
        const image = doc.querySelector(".info-holder img[itemprop=image]")
            || doc.querySelector(".info-holder img");
        const cover = this.imageCover(image);
        if (cover) return cover;
        const og = doc.querySelector("meta[property='og:image']");
        if (!og) return "";
        return this.imageCover({ attributes: { src: og.attributes.content } });
    }

    /* ======================= 封面缓存 ======================= */

    coverCache() {
        const cache = this.loadData(this.COVER_CACHE_KEY);
        return cache && typeof cache === "object" && !Array.isArray(cache) ? cache : {};
    }

    /** 批量记住封面, 供首页/列表页复用. pairs: [[id, cover], ...] */
    rememberCovers(pairs) {
        const cache = this.coverCache();
        let changed = false;
        for (const [id, cover] of pairs) {
            if (!id || !this.isRealCover(cover)) continue;
            const key = this.coverKey(cover);
            const old = cache[id];
            if (old && old.cover === key) continue;
            cache[id] = { cover: key, t: Date.now() };
            changed = true;
        }
        if (!changed) return;
        const ids = Object.keys(cache).sort((a, b) => (cache[b].t || 0) - (cache[a].t || 0));
        const limited = {};
        for (const id of ids.slice(0, this.COVER_CACHE_LIMIT)) limited[id] = cache[id];
        this.saveData(this.COVER_CACHE_KEY, limited);
    }

    cachedCover(id) {
        const item = this.coverCache()[id];
        return item && this.isRealCover(item.cover) ? item.cover : "";
    }

    /**
     * 首页"最近更新"是纯文字流, 站点列表页不含这些新作品的封面.
     * 这里在首页返回后, 用低并发在后台补几张详情页封面写进缓存,
     * 下次打开首页就能显示; 不阻塞首页, 也不会成批轰炸站点.
     */
    prefetchCovers(comics) {
        if (this.coverPrefetching) return;
        if (Date.now() - this.lastCoverPrefetch < 5 * 60 * 1000) return;
        const targets = comics.filter(c => c && !this.cachedCover(c.id)).slice(0, 8);
        if (!targets.length) return;
        this.coverPrefetching = true;
        this.lastCoverPrefetch = Date.now();
        let next = 0;
        const found = [];
        const worker = async () => {
            while (next < targets.length) {
                const comic = targets[next++];
                try {
                    const res = await this.getText(
                        this.HOST + "/novel" + comic.id + "/",
                        this._headers(this.HOST + "/"),
                        "封面"
                    );
                    if (res.status !== 200) continue;
                    const doc = new HtmlDocument(res.body);
                    try {
                        const cover = this.detailCover(doc);
                        if (cover) found.push([comic.id, cover]);
                    } finally {
                        doc.dispose();
                    }
                } catch (_) {
                    // 后台补封面失败无需打扰用户.
                }
            }
        };
        Promise.all(Array.from({ length: 2 }, () => worker())).then(() => {
            // 一次性写盘, 避免每补一张封面就把源数据重写一遍.
            if (found.length) this.rememberCovers(found);
        }).finally(() => { this.coverPrefetching = false; });
    }

    /* ======================= 编号 / 链接 ======================= */

    /** 从 /novel{id}/ 或完整URL中提取漫画ID */
    comicIdFromHref(href) {
        if (!href) return null;
        const m = String(href).match(/novel(\d+)/);
        return m ? m[1] : null;
    }

    /** 标准化漫画ID: 支持 "10532" / "novel10532" */
    normalizeComicId(id) {
        if (id === null || id === undefined) return null;
        if (typeof id === "number") return String(id);
        const s = String(id).trim();
        if (!s) return null;
        const m = s.match(/novel(\d+)/);
        if (m) return m[1];
        if (/^\d+$/.test(s)) return s;
        return null;
    }

    /** 标准化章节ID: 支持 "49" / 完整章节URL / "comicId|chapterId" 组合形态 */
    normalizeEpId(epId) {
        if (epId === null || epId === undefined) return null;
        if (typeof epId === "number") return String(epId);
        let s = String(epId).trim();
        if (!s) return null;
        const mUrl = s.match(/chapter(\d+)\.html/);
        if (mUrl) return mUrl[1];
        if (s.indexOf("|") >= 0) {
            const parts = s.split("|");
            s = parts[parts.length - 1].trim();
        }
        if (/^\d+$/.test(s)) return s;
        return null;
    }

    /** 从外部链接解析漫画ID: /novel27073/ 或 /novel27073/chapterN.html */
    comicIdFromLink(url) {
        const text = String(url || "").trim();
        if (!text) return null;
        const m = text.match(/(?:https?:\/\/)?(?:www\.|m\.)?ffppt\.com\/novel(\d+)(?:[/?#]|$)/i);
        if (m) return m[1];
        const n = text.match(/^novel(\d+)$/i);
        return n ? n[1] : null;
    }

    /** 补全相对URL */
    absoluteUrl(url) {
        if (!url) return "";
        const s = String(url).trim();
        if (s.indexOf("http://") === 0 || s.indexOf("https://") === 0) return s;
        if (s.indexOf("//") === 0) return "https:" + s;
        if (s.indexOf("/") === 0) return this.HOST + s;
        return this.HOST + "/" + s;
    }

    /* ======================= 列表解析 ======================= */

    /** 解析列表卡片 (分类页/搜索页/最新更新页同构, 均为 .home-truyendecu) */
    parseListCard(card) {
        let link = card.querySelector("a[itemprop=url]");
        if (!link) {
            const links = card.querySelectorAll("a[href*='/novel']");
            for (let i = 0; i < links.length; i++) {
                if (this.comicIdFromHref(links[i].attributes.href)) {
                    link = links[i];
                    break;
                }
            }
        }
        if (!link) return null;
        const id = this.comicIdFromHref(link.attributes.href);
        if (!id) return null;

        let title = "";
        const h3 = card.querySelector("h3[itemprop=name]");
        if (h3) title = h3.text.trim();
        if (!title) title = (link.attributes.title || "").trim();
        if (!title) title = link.text.trim();
        if (!title) return null;

        let cover = "";
        const img = card.querySelector("img[itemprop=image]");
        if (!img) {
            const imgs = card.querySelectorAll("img");
            for (let i = 0; i < imgs.length; i++) {
                const src = imgs[i].attributes.src || imgs[i].attributes["data-original"] || "";
                if (src && src.indexOf("/novel/images/") < 0) { cover = src; break; }
            }
        } else {
            cover = this.imageCover(img);
        }
        cover = this.absoluteUrl(cover) || this.PLACEHOLDER_COVER;

        const subParts = [];
        const cate = card.querySelector(".chuyen-muc");
        if (cate) {
            const t = cate.text.trim();
            if (t) subParts.push(t);
        }
        const tt = card.querySelector(".tt-status");
        if (tt) {
            const t = tt.text.trim();
            if (t) subParts.push(t);
        }

        return new Comic({
            id: id,
            title: title,
            subTitle: subParts.join(" · "),
            cover: this.coverKey(cover),
            description: "",
            tags: []
        });
    }

    parseListCards(doc) {
        const comics = [];
        const cards = doc.querySelectorAll(".home-truyendecu");
        for (let i = 0; i < cards.length; i++) {
            const c = this.parseListCard(cards[i]);
            if (c) comics.push(c);
        }
        return comics;
    }

    /** 解析首页推荐大图卡片 (.normal-image1, 与列表卡片字段同构) */
    parseHomeCard(card) {
        let link = card.querySelector("a[itemprop=url]");
        if (!link) {
            const links = card.querySelectorAll("a[href*='/novel']");
            for (let i = 0; i < links.length; i++) {
                if (this.comicIdFromHref(links[i].attributes.href)) {
                    link = links[i];
                    break;
                }
            }
        }
        if (!link) return null;
        const id = this.comicIdFromHref(link.attributes.href);
        if (!id) return null;

        let title = "";
        const h3 = card.querySelector("h3[itemprop=name]");
        if (h3) title = h3.text.trim();
        if (!title) title = (link.attributes.title || "").trim();
        if (!title) return null;

        let cover = "";
        const img = card.querySelector("img[itemprop=image]");
        if (img) cover = this.imageCover(img);
        cover = this.absoluteUrl(cover) || this.PLACEHOLDER_COVER;

        const subParts = [];
        const cate = card.querySelector(".chuyen-muc");
        if (cate) {
            const t = (cate.attributes.title || cate.text || "").trim();
            if (t) subParts.push(t);
        }

        return new Comic({
            id: id,
            title: title,
            subTitle: subParts.join(" · "),
            cover: this.coverKey(cover),
            description: "",
            tags: []
        });
    }

    /** 解析首页"最近更新"文字列表条目 (li.truyenhot_li_customcol, 无封面) */
    parseLatestItem(li) {
        let a = li.querySelector("h3 a");
        if (!a) a = li.querySelector("a[href*='/novel']");
        if (!a) return null;
        const id = this.comicIdFromHref(a.attributes.href);
        if (!id) return null;
        const title = a.text.trim();
        if (!title) return null;

        const parts = [];
        const cate = li.querySelector(".update_cate");
        const chapA = li.querySelector(".update_chap a");
        if (cate) {
            const t = cate.text.trim();
            if (t) parts.push(t);
        }
        if (chapA) {
            let t = (chapA.attributes.title || "").trim();
            if (!t) t = chapA.text.trim();
            const idx = t.indexOf(" - ");
            if (idx >= 0) t = t.substring(idx + 3).trim();
            if (t) parts.push(t);
        }

        const comic = new Comic({
            id: id,
            title: title,
            subTitle: parts.join(" · "),
            cover: this.PLACEHOLDER_COVER,
            description: "",
            tags: []
        });
        const href = chapA?.attributes.href || "";
        const chapter = href.match(/^(?:https?:\/\/(?:www\.)?ffppt\.com)?\/novel(\d+)\/chapter(\d+)\.html(?:[?#].*)?$/i);
        return { comic, episode: chapter?.[1] === id ? chapter[2] : null };
    }

    /** 从分页链接 /{slug}/index_N.html 中提取最大页码 */
    parseMaxPage(doc, current) {
        const links = doc.querySelectorAll("a[href*='index_']");
        let max = 0;
        for (let i = 0; i < links.length; i++) {
            const m = (links[i].attributes.href || "").match(/index_(\d+)\.html/);
            if (m) {
                const n = parseInt(m[1], 10);
                if (n > max) max = n;
            }
        }
        return max > 0 ? max : current;
    }

    /* ======================= 首页 ======================= */

    explore = [
        {
            title: "飞翔漫画",
            type: "multiPartPage",
            load: async () => {
                const parts = [];
                let doc = null;
                try {
                    const res = await this.getText(
                        this.HOST + "/",
                        Object.assign(this._headers(this.HOST + "/"), { "cache-time": "no" }),
                        "首页"
                    );
                    if (res.status !== 200) throw new Error("首页返回 HTTP " + res.status);
                    doc = new HtmlDocument(res.body);

                    const recommend = [];
                    const deCu = doc.querySelector(".de-cu");
                    if (deCu) {
                        const cards = deCu.querySelectorAll(".normal-image1");
                        for (let i = 0; i < cards.length; i++) {
                            const c = this.parseHomeCard(cards[i]);
                            if (c) recommend.push(c);
                        }
                    }
                    if (recommend.length > 0) {
                        this.rememberCovers(recommend.map(c => [c.id, c.cover]));
                        parts.push({ title: "推荐漫画", comics: recommend, viewMore: "热门排行" });
                    }

                    const latest = [];
                    const moiUl = doc.querySelector(".moi_cap_nhat ul.truyenhot_ul_customcol");
                    if (moiUl) {
                        const lis = moiUl.querySelectorAll("li");
                        for (let i = 0; i < lis.length; i++) {
                            const item = this.parseLatestItem(lis[i]);
                            if (item) latest.push(item);
                        }
                    }
                    if (latest.length > 0) {
                        for (const { comic } of latest) {
                            const cover = this.cachedCover(comic.id);
                            if (cover) comic.cover = cover;
                        }
                        parts.push({ title: "最近更新", comics: latest.map(item => item.comic), viewMore: "最新更新" });
                        // 首页先返回, 1.5 秒后再慢慢补封面.
                        setTimeout(() => this.prefetchCovers(latest.map(item => item.comic)), 1500);
                    }
                } catch (e) {
                    console.log("ffppt explore error: " + e);
                    throw e;
                } finally {
                    if (doc) doc.dispose();
                }
                return parts;
            }
        }
    ];

    category = {
        title: "飞翔漫画",
        parts: [
            {
                name: "漫画分类",
                type: "fixed",
                categories: ["国漫漫画", "韩国漫画", "日本漫画", "欧美漫画", "港台漫画"],
                itemType: "category",
                categoryParams: ["guoman", "hanman", "riman", "oumei", "gangtai"]
            },
            {
                name: "更新与状态",
                type: "fixed",
                categories: ["最新更新", "最新入库", "热门排行", "完本漫画"],
                itemType: "category",
                categoryParams: ["latest", "release", "popular", "completed"]
            }
        ],
        enableRankingPage: false
    };

    categoryComics = {
        load: async (category, param, options, page) => {
            return await this.loadListPage(param, page);
        }
    };

    /** 加载列表页: 首页 /{slug}/, 第N页 /{slug}/index_N.html */
    async loadListPage(slug, page) {
        if (!slug || page < 1) return { comics: [], maxPage: 1 };
        const p = parseInt(page, 10) || 1;
        const url = p <= 1
            ? this.HOST + "/" + slug + "/"
            : this.HOST + "/" + slug + "/index_" + p + ".html";
        const res = await this.getText(
            url,
            Object.assign(this._headers(this.HOST + "/" + slug + "/"), { "cache-time": "no" }),
            "列表页"
        );
        if (res.status !== 200) throw new Error("列表页返回 HTTP " + res.status);
        const doc = new HtmlDocument(res.body);
        try {
            const comics = this.parseListCards(doc);
            this.rememberCovers(comics.map(c => [c.id, c.cover]));
            return { comics: comics, maxPage: this.parseMaxPage(doc, p) };
        } finally {
            doc.dispose();
        }
    }

    /* ======================= 搜索 ======================= */

    search = {
        load: async (keyword, options, page) => {
            const kw = String(keyword || "").trim();
            if (!kw || page > 1) return { comics: [], maxPage: 1 };
            const url = this.HOST + "/e/search/index.php?keyboard=" + encodeURIComponent(kw)
                + "&show=title,writer,byr&searchget=1";
            const res = await this.getText(url, this._headers(this.HOST + "/"), "搜索");
            if (res.status !== 200) throw new Error("搜索返回 HTTP " + res.status);
            const doc = new HtmlDocument(res.body);
            try {
                return { comics: this.parseListCards(doc), maxPage: 1 };
            } finally {
                doc.dispose();
            }
        }
    };

    /* ======================= 详情 / 章节 ======================= */

    comic = {
        loadInfo: async (id) => {
            return await this.loadComicInfo(id);
        },
        loadEp: async (comicId, epId) => {
            return await this.loadChapterImages(comicId, epId);
        },
        onImageLoad: (url, comicId, epId) => this.onImageLoad(url, comicId, epId),
        onThumbnailLoad: (url) => this.onThumbnailLoad(url),
        // 链接解析: 在浏览器/分享里打开飞翔漫画作品页时直接跳到本 App.
        link: {
            domains: ["ffppt.com", "www.ffppt.com", "m.ffppt.com"],
            linkToId: (url) => this.comicIdFromLink(url)
        },
        idMatch: "^(?:novel)?\\d+$"
    };

    /** 目录必须重新取站点内容，避免更新后仍显示旧目录。 */
    directoryHeaders(comicId) {
        return Object.assign(this._headers(this.HOST + "/novel" + comicId + "/"), {
            "cache-time": "no"
        });
    }

    /* ---------- 目录缓存 ---------- */

    loadDirCache() {
        const cache = this.loadData(this.DIR_CACHE_KEY);
        return cache && typeof cache === "object" && !Array.isArray(cache) ? cache : {};
    }

    saveDirCache(cache) {
        const ids = Object.keys(cache).sort((a, b) => (cache[b].updatedAt || 0) - (cache[a].updatedAt || 0));
        const limited = {};
        for (const id of ids.slice(0, this.DIR_CACHE_LIMIT)) limited[id] = cache[id];
        this.saveData(this.DIR_CACHE_KEY, limited);
        return limited;
    }

    /* ---------- 目录解析 ---------- */

    /** 只解析本作品的目录和分页，排除推荐作品中的章节链接。 */
    parseChapterPage(doc, comicId, page, allowEmpty) {
        const list = doc.querySelector("#list-chapter");
        const chapters = [];
        if (list) {
            const seen = new Set();
            for (const link of list.querySelectorAll("a[href*='chapter']")) {
                let href = (link.attributes.href || "").trim();
                href = href.replace(/^https?:\/\/(?:www\.|m\.)?ffppt\.com/i, "");
                href = href.replace(/^\/\/(?:www\.|m\.)?ffppt\.com/i, "");
                const match = href.match(/^\/novel(\d+)\/chapter(\d+)\.html(?:[?#].*)?$/);
                const relative = href.match(/^chapter(\d+)\.html(?:[?#].*)?$/);
                const id = match && match[1] === comicId ? match[2] : (relative ? relative[1] : null);
                if (id === null || seen.has(id)) continue;
                seen.add(id);
                const text = link.querySelector(".chapter-text");
                const title = (text ? text.text : (link.attributes.title || link.text || "")).trim();
                chapters.push([id, title || ("章节" + id)]);
            }
        }
        if (!chapters.length && !allowEmpty) throw new Error("章节目录第" + page + "页为空，请重试");

        const pager = doc.querySelector(".pagination-chap") || doc.querySelector("#pagination");
        let maxPage = page;
        if (pager) {
            for (const active of pager.querySelectorAll("li.active")) {
                const number = active.text.trim();
                if (/^\d+$/.test(number) && Number(number) !== page) {
                    throw new Error("章节目录第" + page + "页未正确返回，请重试");
                }
            }
            for (const link of pager.querySelectorAll("a[href]")) {
                const href = (link.attributes.href || "").replace(/^https?:\/\/(?:www\.|m\.)?ffppt\.com/i, "");
                if (href.indexOf("/novel" + comicId + "/") !== 0) continue;
                const match = href.match(/[?&]p=(\d+)(?:[&#]|$)/);
                const number = match ? Number(match[1]) : 0;
                if (Number.isSafeInteger(number) && number > maxPage) maxPage = number;
            }
        }
        return { chapters: chapters, maxPage: maxPage };
    }

    async fetchDirectoryPage(comicId, page) {
        const url = this.HOST + "/novel" + comicId + "/" + (page > 1 ? "?p=" + page : "");
        const res = await this.getText(url, this.directoryHeaders(comicId), "章节目录第" + page + "页");
        if (res.status !== 200) throw new Error("章节目录第" + page + "页返回 HTTP " + res.status);
        const doc = new HtmlDocument(res.body);
        try {
            return this.parseChapterPage(doc, comicId, page, false);
        } finally {
            doc.dispose();
        }
    }

    /**
     * 并发抓取缺失的目录页:
     * - 单页失败会重试一次;
     * - 仍失败但有旧缓存时用旧缓存兜底, 不拖垮整章目录;
     * - 无缓存可兜底时立即停止派发新任务并抛出, 避免网络断开时等待大量超时.
     */
    async fetchDirectoryPages(comicId, pages, cachedPages, store) {
        let next = 0;
        let fatal = null;
        const worker = async () => {
            while (!fatal) {
                const index = next++;
                if (index >= pages.length) return;
                const page = pages[index];
                let parsed = null;
                let error = null;
                for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
                    try {
                        parsed = await this.fetchDirectoryPage(comicId, page);
                    } catch (e) {
                        error = e;
                        if (attempt === 0) await this.delay(400);
                    }
                }
                if (parsed) {
                    store[page] = parsed.chapters;
                } else if (Array.isArray(cachedPages[page - 1]) && cachedPages[page - 1].length) {
                    store[page] = cachedPages[page - 1];
                } else {
                    fatal = error || new Error("章节目录第" + page + "页加载失败，请重试");
                }
            }
        };
        await Promise.all(Array.from(
            { length: Math.min(this.PAGE_CONCURRENCY, pages.length) },
            () => worker()
        ));
        if (fatal) throw fatal;
    }

    /**
     * 取完整目录:
     * - 页 1 用详情页(同一次请求既拿元数据又拿前 50 章);
     * - 中间页命中缓存就不请求, 末页始终刷新以发现新章节;
     * - 抓完后按页序合并, 写入本地缓存.
     */
    async loadDirectory(comicId, firstDoc) {
        const first = this.parseChapterPage(firstDoc, comicId, 1, true);
        const maxPage = Math.max(1, first.maxPage);
        const cache = this.loadDirCache();
        const cached = cache[comicId];
        const cachedPages = cached && Array.isArray(cached.pages) ? cached.pages : [];

        // 用 null 占位而不是稀疏数组, 方便保存成 JSON 并区分"缺页".
        const pages = new Array(maxPage).fill(null);
        pages[0] = first.chapters;
        const missing = [];
        // 页数没变时只需刷新末页; 页数变了(新增/删除章节)时末页和倒数第二页都可能变化,
        // 两页都刷新, 避免"末页没满→新章节补进旧末页→旧末页缓存过期"的漏章.
        const keepUntil = !cached ? 0 : (cached.maxPage === maxPage ? maxPage - 1 : maxPage - 2);
        for (let page = 2; page <= maxPage; page++) {
            const hit = Array.isArray(cachedPages[page - 1]) && cachedPages[page - 1].length;
            if (page <= keepUntil && hit) {
                pages[page - 1] = cachedPages[page - 1];
            } else {
                missing.push(page);
            }
        }

        let error = null;
        // 目录内容没变化时不写盘, 避免每次打开都重写整份源数据.
        let dirty = !cached || cached.maxPage !== maxPage;
        if (missing.length) {
            const store = {};
            try {
                await this.fetchDirectoryPages(comicId, missing, cachedPages, store);
            } catch (e) {
                error = e;
            }
            for (const page of missing) {
                const fresh = Array.isArray(store[page]) ? store[page] : null;
                const old = Array.isArray(cachedPages[page - 1]) ? cachedPages[page - 1] : null;
                pages[page - 1] = fresh || old;
                if (!dirty) {
                    if (!old && fresh) dirty = true;
                    else if (old && JSON.stringify(old) !== JSON.stringify(fresh)) dirty = true;
                }
            }
        }

        let complete = true;
        for (let i = 0; i < maxPage; i++) {
            if (!Array.isArray(pages[i])) { complete = false; break; }
        }
        if (!complete) {
            if (maxPage > 1) {
                cache[comicId] = { updatedAt: Date.now(), maxPage: maxPage, pages: pages };
                this.saveDirCache(cache);
            }
            throw error || new Error("章节目录不完整，请检查网络后重试");
        }

        if (maxPage > 1) {
            if (dirty) {
                cache[comicId] = { updatedAt: Date.now(), maxPage: maxPage, pages: pages };
                this.saveDirCache(cache);
            } else if (cached) {
                // 只在内存里更新访问时间, 不触发写盘.
                cached.updatedAt = Date.now();
            }
        } else if (cached) {
            // 单页作品不需要目录缓存.
            delete cache[comicId];
            this.saveDirCache(cache);
        }

        const chapters = new Map();
        for (const pageChapters of pages) {
            for (const [id, title] of pageChapters) {
                if (!chapters.has(id)) chapters.set(id, title);
            }
        }
        return chapters;
    }

    /** 加载漫画详情和全部分页章节 */
    async loadComicInfo(id) {
        const comicId = this.normalizeComicId(id);
        if (!comicId) throw new Error("漫画编号无效");

        const res = await this.getText(
            this.HOST + "/novel" + comicId + "/",
            this.directoryHeaders(comicId),
            "漫画详情"
        );
        if (res.status === 404) throw new Error("漫画不存在或已下架");
        if (res.status !== 200) throw new Error("漫画详情返回 HTTP " + res.status);

        const body = res.body;
        if (body.indexOf("此信息不存在") >= 0 || body.indexOf("漫画不存在") >= 0 || body.indexOf("已被删除") >= 0) {
            throw new Error("漫画不存在或已下架");
        }

        const doc = new HtmlDocument(body);
        try {
            let title = "";
            const titleEl = doc.querySelector("h3.title[itemprop=name]");
            if (titleEl) title = titleEl.text.trim();
            if (!title) {
                const single = doc.querySelector("h2.single_title");
                if (single) title = single.text.trim();
            }
            if (!title) {
                // 站点对不存在的作品返回 HTTP 200 的"信息提示"页, 这里兜底识别.
                const ogTitle = doc.querySelector("meta[property='og:title']");
                if (ogTitle) title = String(ogTitle.attributes.content || "").trim();
            }
            if (!title && !doc.querySelector("#list-chapter")) {
                throw new Error("漫画不存在或已下架");
            }
            if (!title) title = "novel" + comicId;

            let author = "";
            const authorEl = doc.querySelector(".info a[itemprop=author]");
            if (authorEl) author = authorEl.text.trim();

            let genre = "";
            const genreEl = doc.querySelector(".info a[itemprop=genre]");
            if (genreEl) genre = genreEl.text.trim();

            let status = "";
            const spans = doc.querySelectorAll(".info-chitiet .text-primary");
            for (let i = 0; i < spans.length; i++) {
                const t = spans[i].text.trim();
                if (t.indexOf("连载") >= 0 || t.indexOf("完结") >= 0) { status = t; break; }
            }

            let description = "";
            const descEl = doc.querySelector(".desc-text");
            if (descEl) {
                description = descEl.text.trim();
                if (description.indexOf("漫画介绍") === 0) {
                    description = description.substring(4).trim();
                }
            }

            const tags = {};
            if (author) tags["作者"] = [author];
            if (genre) tags["分类"] = [genre];
            if (status) tags["状态"] = [status.split(/\s+/)[0]];

            const chapters = await this.loadDirectory(comicId, doc);

            // 直接使用详情页封面: 不再为了"验证"提交章节页/图片请求.
            const originalCover = this.detailCover(doc);
            const cover = originalCover ? this.coverKey(originalCover) : this.PLACEHOLDER_COVER;
            if (originalCover) this.rememberCovers([[comicId, originalCover]]);

            return new ComicDetails({
                title: title,
                subtitle: author ? author : (genre || ""),
                cover: cover,
                description: description,
                tags: tags,
                chapters: chapters,
                isFavorite: false,
                subId: comicId,
                recommend: [],
                updateTime: status,
                url: this.HOST + "/novel" + comicId + "/"
            });
        } finally {
            doc.dispose();
        }
    }

    /** 按阅读页顺序读取原站图片清单。 */
    async loadChapterImages(comicId, epId) {
        const cid = this.normalizeComicId(comicId);
        const eid = this.normalizeEpId(epId);
        if (!cid || eid === null) throw new Error("飞翔漫画章节编号无效。");

        const url = this.HOST + "/novel" + cid + "/chapter" + eid + ".html";
        const res = await this.getText(url, {
            ...this._headers(this.HOST + "/novel" + cid + "/"), "cache-time": "no",
        }, "章节页面");
        if (res.status !== 200) throw new Error("章节不存在或已下架 (HTTP " + res.status + ")");
        const doc = new HtmlDocument(res.body);
        try {
            // The site's browser reader uses "never", the legacy spelling of "no-referrer".
            const policy = doc.querySelector("meta[name='referrer']")?.attributes.content?.trim().toLowerCase();
            const noReferrer = policy === "never" || policy === "no-referrer";
            const images = [];
            for (const image of doc.querySelectorAll("img.comic_img")) {
                const src = image.attributes["data-original"] || image.attributes["data-src"] || image.attributes.src || "";
                const value = src.trim();
                if (/^(?:(?:https?:)?\/\/|\/)/i.test(value)) {
                    const address = this.readerImageUrl(this.absoluteUrl(value)).split("#", 1)[0];
                    images.push(address + (noReferrer ? "#ffppt-108-nr" : "#ffppt-108"));
                }
            }
            if (!images.length) {
                if (res.body.indexOf("此信息不存在") >= 0) throw new Error("章节不存在或已下架");
                throw new Error("飞翔漫画原站未返回此章的图片清单。");
            }
            return { images };
        } finally {
            doc.dispose();
        }
    }

    readerImageUrl(url) {
        let s = String(url || "");
        // img.dongman.la publishes this CDN hostname as its CNAME.
        s = s.replace(/^https?:\/\/img\.dongman\.la(?=\/)/i, "https://dmlimg.youjieke.host");
        // 折叠 host 后的重复斜杠, 避免图床 301 跳转.
        return s.replace(/^(https?:\/\/[^/]+)\/{2,}/i, "$1/");
    }

    coverKey(url) {
        if (url === this.PLACEHOLDER_COVER || /#ffppt-108(?:-nr)?$/.test(url)) return url;
        return this.readerImageUrl(url.split("#", 1)[0]) + "#ffppt-108";
    }

    isReadingNotice(bytes) {
        // The image server can return this WebP with HTTP 200 for multiple distinct addresses.
        if (bytes?.byteLength !== 9814) return false;
        const digest = new Uint8Array(Convert.sha256(new Uint8Array(bytes).buffer));
        const hex = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
        return hex === "4080ca5057dbf7f865082aec81e5e718045ff996dadd9c0021df31dcad418254";
    }

    onImageLoad(url, comicId, epId) {
        const cid = this.normalizeComicId(comicId);
        const eid = this.normalizeEpId(epId);
        const referer = cid && eid !== null ? this.HOST + "/novel" + cid + "/chapter" + eid + ".html" : this.HOST + "/";
        const address = this.readerImageUrl(url.split("#", 1)[0]);
        const noReferrer = url.endsWith("#ffppt-108-nr") || /^https?:\/\/img\.guazicdn\.com\//i.test(address);
        const headers = this._headers(noReferrer ? null : referer);
        headers.Accept = "image/avif,image/webp,image/*,*/*;q=0.8";
        const request = { url: address, headers, onResponse: bytes => {
            if (this.isReadingNotice(bytes)) throw new Error("图床返回了阅读提示，请在飞翔漫画原站打开本章。");
            return bytes;
        } };
        return { ...request, onLoadFailed: () => request };
    }

    onThumbnailLoad(url) {
        const address = this.readerImageUrl(url.split("#", 1)[0]);
        const noReferrer = url.endsWith("#ffppt-108-nr") || /^https?:\/\/img\.guazicdn\.com\//i.test(address);
        const headers = this._headers(noReferrer ? null : this.HOST + "/");
        if (url === this.PLACEHOLDER_COVER) {
            return { headers, onResponse: () => Convert.decodeBase64(this.NO_COVER_PNG) };
        }
        return { url: address, headers, onResponse: bytes =>
            this.isReadingNotice(bytes) ? Convert.decodeBase64(this.NO_COVER_PNG) : bytes
        };
    }
}