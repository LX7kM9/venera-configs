class CopyManga extends ComicSource {

    name = "拷贝漫画"
    key = "copy_manga"
    version = "2.3.9"   // 210 只对频率类/429 做全局等待；环境/参数/客户端不全局阻塞，避免整页一直弹 210
    minAppVersion = "1.6.0"
    url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/copy_manga.js"

    // 请求队列/去重/分页缓存（实例级）
    _requestTail = Promise.resolve()
    _inflight = new Map()
    _lastRequestAt = 0
    _pageLimits = new Map()
    _searchPath = "/api/kb/web/searchcl/comics"
    _searchOrigin = ""
    _searchAt = 0
    _searchValid = false
    _searchPromise = null

    // ========== 请求串行队列：同一时间只发送一个请求，同 URL GET 去重 ==========
    _requestInterval() {
        let interval = 1000
        try {
            let v = parseInt(this.loadSetting('request_interval'))
            if (v >= 600 && v <= 3000) interval = v
        } catch (e) {}
        return interval + Math.floor(Math.random() * Math.min(200, Math.round(interval * 0.15)))
    }

    _enqueue(task) {
        if (!this._requestTail) this._requestTail = Promise.resolve()
        let run = this._requestTail.catch(() => {}).then(async () => {
            let wait = this._requestInterval() - (Date.now() - (this._lastRequestAt || 0))
            if (wait > 0) await CopyManga._sleep(wait)
            this._lastRequestAt = Date.now()
            try { this.saveData("_last_req_time", this._lastRequestAt.toString()) } catch (e) {}
            return task()
        })
        this._requestTail = run.then(() => {}, () => {})
        return run
    }

    /**
     * 所有 App API 请求的统一入口。
     * - GET 同 URL/同账号并发时共享同一个 Promise；
     * - 所有请求串行执行，并遵守 request_interval；
     * - 请求前检查全局 210/429 等待，避免在限制期内继续发请求。
     */
    async _request(method, url, headers, body, options = {}) {
        this._checkRestriction()
        let h = headers || this.headers
        let auth = h && h.authorization ? h.authorization : ""
        let region = h && h.region ? h.region : ""
        let key = `${method} ${url} ${auth} ${region}`
        if (method === "GET" && !options.noDedup && this._inflight.has(key)) {
            return this._inflight.get(key)
        }
        let pending = this._enqueue(async () => {
            this._checkRestriction()
            let dispatchHeaders = this._headersAtDispatch(h)
            let res
            if (method === "GET") res = await Network.get(url, dispatchHeaders)
            else if (method === "POST") res = await Network.post(url, dispatchHeaders, body)
            else throw `Unsupported method: ${method}`

            // POST 也可能用 HTTP 200 + {code:210/429} 表示限制
            if (method === "POST" && res && Number(res.status) === 200 && this._isJsonBody(res.body)) {
                try {
                    let payload = JSON.parse(res.body);
                    let code = payload && payload.code !== undefined ? Number(payload.code) : 200;
                    if (code === 210 || code === 429) {
                        this._recordRestriction({ status: code, body: res.body, headers: res.headers });
                        res = { status: code, body: res.body, headers: res.headers };
                    }
                } catch (e) {}
            }

            if (res && Number(res.status) === 429) {
                try { this._recordRestriction(res) } catch (e) {}
                throw this._restrictionErrorFor(res, "429：访问过于频繁，请稍后再试");
            }
            if (res && Number(res.status) === 210) {
                try { this._recordRestriction(res) } catch (e) {}
            }
            return res
        })
        if (method === "GET" && !options.noDedup) {
            this._inflight.set(key, pending)
            try {
                return await pending
            } finally {
                if (this._inflight.get(key) === pending) this._inflight.delete(key)
            }
        }
        return await pending
    }

    // 兼容旧调用：真正的节流/排队在 _request 里，避免重复等待
    async throttle() {}

    // ========== Request ID（添加 region 判断） ==========
    async getReqID() {
        if (this.copyRegion === "0") return "";                // 新增：region=0 时跳过广告请求
        const reqIdUrl = "https://marketing.aiacgn.com/api/v2/adopr/query3/?format=json&ident=200100001";
        let reqId = "";
        try {
            const response = await this._request("GET", reqIdUrl, this.headers);
            if (response.status === 200 && this._isJsonBody(response.body)) {
                const data = JSON.parse(response.body);
                reqId = data.results.request_id;
            }
        } catch (e) {
            if (typeof e === 'string' && (e.startsWith("210") || e.startsWith("429"))) throw e;
        }
        return reqId;
    }

    // ========== 响应健壮性：识别网关返回的 "error"/HTML，并自动切换备用 API 节点 ==========
    // 官方接口在 IP 被限流/网关异常时会以 200 + text/html 返回字面量 "error"，
    // 旧代码直接 JSON.parse 会抛出 "SyntaxError: unexpected token: 'error'"，
    // 导致发现页整页报错。这里统一做内容校验、短重试与节点切换。
    static fallbackApiHosts = [
        'api.copy-manga.com',
        'api.copy202601.com',
        'api.copy2000.online',
        'api.2025copy.com',
        'api.2026copy.com',
        'api.2027copy.com',
        'mapi.copy20.com',
        'mapi.copy2000.site',
        'api.copy3000.com',
        'api.copy4000.com'
    ];

    static _sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    _apiBase() {
        let base = String(this.apiUrl || CopyManga.defaultApiUrl).trim();
        base = base.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
        return `https://${base || CopyManga.defaultApiUrl}`;
    }

    _apiCandidates() {
        let primary = this._apiBase();
        let list = [primary];
        let autoFailover = true;
        try {
            autoFailover = this.loadSetting('auto_node_failover') !== "0";
        } catch (e) {}
        if (!autoFailover) return list;

        // www./mapi. 节点优先换成对应的可用 api 域名
        let m = primary.match(/^https?:\/\/(www\.|mapi\.)(.+)$/);
        if (m) {
            let altHost;
            if (m[1] === 'www.' && (m[2] === 'copy20.com' || m[2] === 'copy2000.site')) {
                altHost = `mapi.${m[2]}`;
            } else {
                altHost = `api.${m[2]}`;
            }
            let alt = `https://${altHost}`;
            if (CopyManga.fallbackApiHosts.includes(altHost) && !list.includes(alt)) list.push(alt);
        }
        // 已知可用的静态节点优先，接口下发的最新节点作为最后兜底，避免把慢线路排在前面
        for (let host of CopyManga.fallbackApiHosts) {
            let url = `https://${host}`;
            if (!list.includes(url)) list.push(url);
        }
        if (Array.isArray(this._recommendedApiHosts)) {
            for (let host of this._recommendedApiHosts) {
                let url = `https://${host}`;
                if (!list.includes(url)) list.push(url);
            }
        }

        // 10 分钟内优先复用已经验证可用的备用节点；用户切换节点后自动失效
        if (this._failoverBase && this._failoverFor === primary &&
            Date.now() - (this._failoverTime || 0) < 10 * 60 * 1000) {
            let idx = list.indexOf(this._failoverBase);
            if (idx > 0) {
                list.splice(idx, 1);
                list.unshift(this._failoverBase);
            }
        }
        return list.slice(0, 3);
    }

    _bodySnippet(body) {
        let s = (typeof body === 'string' ? body : String(body === null || body === undefined ? "" : body))
            .replace(/\s+/g, " ").trim();
        if (!s) return "空响应";
        return s.length > 40 ? `${s.slice(0, 40)}…` : s;
    }

    _isJsonBody(body) {
        if (typeof body !== 'string') return false;
        let s = body.trim();
        return s.length > 0 && (s.charAt(0) === '{' || s.charAt(0) === '[');
    }

    _parseJsonSafe(body, label) {
        try {
            return JSON.parse(body);
        } catch (e) {
            throw `${label || "接口"}返回了无法解析的数据（${this._bodySnippet(body)}），可能被网关/风控拦截，请稍后重试`;
        }
    }

    // ========== 210/429 限制解析：Retry-After、中文等待时间与剩余等待 ==========
    _parseRetryAfter(value) {
        let s = String(value || "").trim();
        if (!s) return 0;
        if (/^\d+$/.test(s)) return Number(s) * 1000;
        let t = Date.parse(s);
        return isNaN(t) ? 0 : Math.max(0, t - Date.now());
    }

    _parseWaitMs(message, retryAfter) {
        let seconds = 0;
        let retryMs = this._parseRetryAfter(retryAfter);
        if (retryMs > 0) seconds = retryMs / 1000;
        let text = String(message || "");
        let expected = text.match(/Expected available in\s+(\d+)\s*seconds/i);
        if (expected) seconds = Math.max(seconds, Number(expected[1]));
        let wait = text.match(/(?:等待|等候|wait(?:\s+for)?|retry\s+in)\s*(\d+(?:\.\d+)?|一|半)\s*(小時|小时|分鐘|分钟|秒鐘|秒钟|秒|hours?|minutes?|seconds?)/i);
        if (wait) {
            let value = wait[1] === "一" ? 1 : wait[1] === "半" ? 0.5 : Number(wait[1]);
            let scale = /小時|小时|hour/i.test(wait[2]) ? 3600 : /分鐘|分钟|minute/i.test(wait[2]) ? 60 : 1;
            seconds = Math.max(seconds, value * scale);
        }
        return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds * 1000) : 0;
    }

    // ========== 210/429 分类：区分环境/参数/频率/客户端，并支持全局等待阻塞 ==========
    _classifyResponse(res, payload) {
        try {
            if (!payload && this._isJsonBody(res && res.body)) payload = JSON.parse(res.body);
        } catch (e) {}
        let status = Number(res && res.status) || 0;
        let code = payload && payload.code !== undefined ? Number(payload.code) : 0;
        let message = String(payload && (payload.message || payload.msg || (payload.results && payload.results.detail)) || "").slice(0, 400);
        let headers = (res && res.headers) || {};
        let retry = "";
        try {
            retry = headers["retry-after"] || headers["Retry-After"] || "";
        } catch (e) {}
        if (status === 429 || code === 429) return { type: "rate", code: 429, message, retry };
        if (status !== 210 && code !== 210) return null;
        let type = "unknown";
        if (/破解|身邊|身边/.test(message)) type = "environment";
        else if (/不是有效|invalid.{0,20}(choice|parameter)|參數|参数/i.test(message)) type = "parameter";
        else if (/Expected available|頻繁|频繁|throttl|too many/i.test(message)) type = "rate";
        else if (/升級|升级|更新.{0,10}APP|最新.{0,10}APP/i.test(message)) type = "client";
        return { type, code: 210, message, retry };
    }

    _restrictionReason(type) {
        return {
            environment: "服务器限制当前客户端或网络环境",
            parameter: "接口参数被拒绝",
            rate: "访问频率受限，请按原站提示等待",
            client: "服务器要求更新客户端",
            unknown: "服务器拒绝当前请求"
        }[type] || "";
    }

    _restrictionInfo(res) {
        let body = res && res.body;
        let payload = null;
        try {
            if (this._isJsonBody(body)) payload = JSON.parse(body);
        } catch (e) {}
        let issue = this._classifyResponse(res, payload);
        let headers = (res && res.headers) || {};
        let message = issue ? issue.message : String(payload && (payload.message || payload.msg || (payload.results && payload.results.detail)) || "").slice(0, 400);
        let retry = issue ? issue.retry : "";
        if (!retry) {
            try {
                retry = headers["retry-after"] || headers["Retry-After"] || "";
            } catch (e) {}
        }
        let wait = this._parseWaitMs(message, retry);
        let code = issue ? issue.code : (payload && payload.code !== undefined ? Number(payload.code) : Number(res && res.status) || 0);
        return { code, type: issue ? issue.type : "unknown", message, wait };
    }

    _checkRestriction() {
        let record = this._currentRestriction();
        if (record) throw this._restrictionMessage(record);
    }

    _currentRestriction() {
        let raw = null;
        try { raw = this.loadData("_server_restriction_v1"); } catch (e) {}
        let r = null;
        if (raw && typeof raw === "object") r = raw;
        else {
            try { r = JSON.parse(raw || "null"); } catch (e) {}
        }
        // 只有频率类 210 和 429 才全局阻塞；环境/参数/客户端类不缓存为全局等待
        let blockable = r && Number(r.until) > Date.now() &&
            (Number(r.code) === 429 || (Number(r.code) === 210 && r.type === "rate"));
        if (blockable) return r;
        if (raw !== null && raw !== undefined && raw !== "") {
            try { this.deleteData("_server_restriction_v1"); } catch (e) {}
        }
        return null;
    }

    _recordRestriction(res) {
        let info = this._restrictionInfo(res);
        let blockable = info.code === 429 || (info.code === 210 && info.type === "rate");
        if (!blockable || !(info.wait > 0)) return info;
        let record = {
            code: info.code,
            type: info.type || "unknown",
            message: info.message,
            at: Date.now(),
            until: Date.now() + info.wait
        };
        try {
            let old = this._currentRestriction();
            if (old && Number(old.until) > record.until) record = old;
            this.saveData("_server_restriction_v1", JSON.stringify(record));
        } catch (e) {}
        return record;
    }

    _restrictionMessage(record) {
        let seconds = Math.max(1, Math.ceil((Number(record.until) - Date.now()) / 1000));
        let remaining = Math.floor(seconds / 60) + "分" + (seconds % 60) + "秒";
        let reason = record.type && record.type !== "unknown" ? this._restrictionReason(record.type) : "";
        return `${record.code}：原站限制仍在等待中（剩余约 ${remaining}）` +
            (reason ? `。${reason}` : "") +
            (record.message ? `。原站提示：${String(record.message).slice(0, 200)}` : "");
    }

    _restrictionErrorFor(res, fallback) {
        let record = this._recordRestriction(res);
        if (record && record.until > Date.now()) return this._restrictionMessage(record);
        let info = this._restrictionInfo(res);
        let reason = info && info.type && info.type !== "unknown" ? this._restrictionReason(info.type) : "";
        if (reason) {
            if (info.type === "parameter" || info.type === "environment" || info.type === "client") {
                return `${info.code}：${reason}` + (info.message ? `。原站提示：${String(info.message).slice(0, 200)}` : "");
            }
            return `${fallback}（${reason}）`;
        }
        return fallback;
    }

    _restrictionWaitForRetry(res, fallback) {
        let record = this._recordRestriction(res);
        if (record && record.until > Date.now()) {
            let remaining = record.until - Date.now();
            if (remaining > 60000) throw this._restrictionMessage(record);
            return Math.max(fallback, remaining + 150);
        }
        return fallback;
    }

    /**
     * GET 请求统一入口：
     * - 200 且为合法 JSON：返回 { status: 200, data }
     * - 210/401/404 等业务状态：原样返回，交给调用方处理
     * - 200 却是 "error"/HTML、5xx、403/429、网络异常：自动换节点重试
     * 这样接口层的瞬时异常就不会再变成 JSON.parse 的 SyntaxError。
     */
    async _apiGet(path, headers, label) {
        let bases = this._apiCandidates();
        let primary = this._apiBase();
        let lastReason = "";
        let isAbsolute = /^https?:\/\//i.test(path);

        // 接口发现的新节点作为额外的兜底，只有前面的主节点/静态节点都失败时才会用到
        let allowFailover = true;
        try {
            allowFailover = this.loadSetting('auto_node_failover') !== "0";
        } catch (e) {}
        if (allowFailover && Array.isArray(this._recommendedApiHosts)) {
            for (let host of this._recommendedApiHosts) {
                let url = `https://${host}`;
                if (!bases.includes(url)) bases.push(url);
            }
        }

        for (let i = 0; i < bases.length; i++) {
            let url = isAbsolute ? path : `${bases[i]}${path}`;
            let res;
            try {
                res = await this._request("GET", url, headers || this.headers);
            } catch (e) {
                if (typeof e === 'string' && (e.startsWith("210") || e.startsWith("429"))) throw e;
                let msg = typeof e === 'string' ? e : (e && e.message ? e.message : String(e));
                lastReason = `网络异常（${msg}）`;
                await CopyManga._sleep(300 + i * 300);
                continue;
            }
            if (!res || typeof res.status !== 'number') {
                lastReason = "无有效响应";
                await CopyManga._sleep(300 + i * 300);
                continue;
            }

            if (res.status === 200) {
                if (this._isJsonBody(res.body)) {
                    try {
                        let data = JSON.parse(res.body);
                        let code = data && data.code !== undefined ? Number(data.code) : 200;
                        if (code === 210) {
                            this._recordRestriction({ status: 210, body: res.body, headers: res.headers });
                            return { status: 210, body: res.body, data: null };
                        }
                        if (code === 429) {
                            throw this._restrictionErrorFor({ status: 429, body: res.body, headers: res.headers }, "429：访问过于频繁，请稍后再试");
                        }
                        if (!isAbsolute) {
                            if (bases[i] !== primary) {
                                this._failoverBase = bases[i];
                                this._failoverFor = primary;
                                this._failoverTime = Date.now();
                            } else {
                                this._failoverBase = null;
                            }
                        }
                        return { status: 200, body: res.body, data: data };
                    } catch (e) {
                        if (typeof e === 'string' && (e.startsWith("210") || e.startsWith("429"))) throw e;
                        lastReason = `JSON 解析失败（${this._bodySnippet(res.body)}）`;
                    }
                } else {
                    lastReason = `返回非 JSON 内容（${this._bodySnippet(res.body)}），疑似网关/风控拦截`;
                }
                await CopyManga._sleep(500 + i * 400);
                continue;
            }

            // 429 是原站限流：记录剩余等待，不再用换节点的方式继续压测
            if (res.status === 429) {
                throw this._restrictionErrorFor(res, "429：访问过于频繁，请稍后再试");
            }

            // 网关类状态码：换节点重试
            if (res.status === 403 || res.status === 408 ||
                res.status === 500 || res.status === 502 || res.status === 503 || res.status === 504) {
                lastReason = `状态码 ${res.status}`;
                await CopyManga._sleep(500 + i * 400);
                continue;
            }

            // 210 风控：记录原站给出的等待时间，再把状态交给调用方处理
            if (res.status === 210) {
                this._recordRestriction(res);
                return { status: 210, body: res.body, data: null };
            }

            // 业务状态（401 未登录 / 404 等）不做节点切换
            return { status: res.status, body: res.body, data: null };
        }

        throw `${label || "接口"}请求失败：${lastReason || "未知错误"}。已自动切换节点重试，请切换网络/IP 后重试，或点击设置里的“重置设备指纹池”`;
    }

    _query(params) {
        return Object.keys(params || {})
            .filter(k => params[k] !== undefined && params[k] !== null)
            .map(k => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`)
            .join("&");
    }

    // 列表分页自适应：接口返回的 limit 与请求不一致时自动修正并重取当前页
    async _listData(urlOrPath, params, page, options = {}) {
        page = Math.max(1, Math.floor(Number(page) || 1));
        let auth = options.headers && options.headers.authorization ? options.headers.authorization : "";
        let key = options.key || `${urlOrPath}?${this._query(params)} ${auth}`;
        let limit = this._pageLimits.get(key) || options.limit || 30;

        let fetchPage = async (size) => {
            let query = this._query({ ...params, limit: size, offset: (page - 1) * size });
            let sep = String(urlOrPath).includes("?") ? "&" : "?";
            let target = `${urlOrPath}${sep}${query}`;
            let res = await this._apiGet(target, options.headers || this.headers, options.label || "列表");
            if (res.status === 210) {
                throw this._restrictionErrorFor(res, options.restrictionMessage || "210：访问过于频繁，已被官方风控限制，请等待后重试");
            }
            if (res.status !== 200) throw `Invalid status code: ${res.status}`;
            return res.data;
        };

        let raw = await fetchPage(limit);
        let result = raw && raw.results;
        if (!result || !Array.isArray(result.list)) throw "列表数据结构异常";

        let reported = Math.floor(Number(result.limit));
        if (reported > 0 && reported <= 1000 && reported !== limit) {
            limit = reported;
            if (page > 1) {
                raw = await fetchPage(limit);
                result = raw && raw.results;
            }
        }
        if (!result || !Array.isArray(result.list)) throw "列表数据结构异常";
        if (!Number.isFinite(Number(result.total)) || Number(result.total) < 0) throw "列表缺少有效总数";

        this._pageLimits.set(key, limit);
        if (this._pageLimits.size > 100) this._pageLimits.delete(this._pageLimits.keys().next().value);
        return { result, limit, maxPage: Math.max(1, Math.ceil(Number(result.total) / limit)) };
    }

    // ========== Headers（添加虚拟IP支持） ==========
    _headersForToken(token) {
        let secret = "M2FmMDg1OTAzMTEwMzJlZmUwNjYwNTUwYTA1NjNhNTM=";
        let now = new Date(Date.now());
        let year = now.getFullYear();
        let month = (now.getMonth() + 1).toString().padStart(2, '0');
        let day = now.getDate().toString().padStart(2, '0');
        let ts = Math.floor(now.getTime() / 1000).toString();

        if (!token) token = "";
        else token = " " + token;

        let sig = Convert.hmacString(
            Convert.decodeBase64(secret),
            Convert.encodeUtf8(ts),
            "sha256"
        );

        let h = {
            "User-Agent": "COPY/3.0.9",
            "source": "copyApp",
            "deviceinfo": this.deviceinfo,
            "dt": `${year}.${month}.${day}`,
            "platform": "3",
            "referer": "com.copymanga.app-3.0.9",
            "version": "3.0.9",
            "device": this.device,
            "pseudoid": this.pseudoid,
            "Accept": "application/json",
            "region": this.copyRegion,
            "authorization": `Token${token}`,
            "umstring": "b4c89ca4104ea9a97750314d791520ac",
            "x-auth-timestamp": ts,
            "x-auth-signature": sig,
        };

        // ===== 虚拟IP轮换（实验性） =====
        if (this.loadSetting('enable_virtual_ip') === "1") {
            const vip = this.virtualIp;
            if (vip) {
                h["X-Forwarded-For"] = vip;
                h["X-Real-IP"] = vip;
            }
        }
        return h;
    }

    get headers() {
        let token = this.loadData("account_token_0") || this.loadData("token") || "";
        if (token && !this.loadData("account_token_0")) {
            this.saveData("account_token_0", token);
            this.deleteData("token");
        }
        return this._headersForToken(token);
    }

    // 排队后真正发送前重建签名/指纹头：避免等待期间指纹被重置或时间戳过期
    _headersAtDispatch(headers) {
        if (!headers || typeof headers !== "object") return headers;
        if (headers.deviceinfo === undefined && headers["x-auth-signature"] === undefined) return headers;
        let auth = String(headers.authorization || "");
        let token = auth.indexOf("Token ") === 0 ? auth.slice(6) : "";
        let fresh = this._headersForToken(token);
        for (let key of Object.keys(headers)) {
            if (fresh[key] === undefined) fresh[key] = headers[key];
        }
        return fresh;
    }

    // ========== 静态配置 ==========
    static defaultCopyRegion = "0"
    static defaultImageQuality = "1500"
    static defaultApiUrl = 'api.copy-manga.com'
    static searchApi = "/api/kb/web/searchcl/comics"

    // ========== 真实设备指纹池（扩充至12组） ==========
    static realDevicePool = [
        { deviceinfo: "3371150V-9327", device: "EB0O.675141.548" },
        { deviceinfo: "4482161V-8412", device: "SM-S9180.827361.012" },
        { deviceinfo: "5593272V-7523", device: "23127PN0CC.918234.331" },
        { deviceinfo: "6604383V-6634", device: "V2309A.547182.194" },
        { deviceinfo: "7712265V-3218", device: "SM-S9110.332418.905" },
        { deviceinfo: "8823374V-2564", device: "2201123C.681220.114" },
        { deviceinfo: "9934483V-7412", device: "LIO-AL00.419362.207" },
        { deviceinfo: "1045592V-1856", device: "PHK110.755014.426" },
        { deviceinfo: "2156601V-6639", device: "V2183A.890227.538" },
        { deviceinfo: "3267710V-9475", device: "GX7A4.204516.772" },
        { deviceinfo: "4378829V-3027", device: "SM-A5460.135802.649" },
        { deviceinfo: "5489938V-8145", device: "PJA110.462917.381" }
    ];

    // ========== 真实公网IP池（海外/大陆） ==========
    static virtualIpPoolOverseas = [
        "1.1.1.1", "1.0.0.1", "1.1.1.2",
        "8.8.8.8", "8.8.4.4", "8.26.56.26",
        "9.9.9.9", "76.76.2.0",
        "208.67.222.222", "208.67.220.220",
        "77.88.8.8", "64.6.64.6", "91.239.100.100",
        "185.228.168.9", "146.112.61.2", "84.200.69.80"
    ];
    static virtualIpPoolMainland = [
        "114.114.114.114", "114.114.115.115",
        "223.5.5.5", "223.6.6.6",
        "180.76.76.76", "123.125.81.6",
        "119.29.29.29", "1.2.4.8", "210.2.4.8", "101.226.4.6"
    ];

    // ========== 设备指纹管理（自动重置、风控记录、智能选取） ==========
    /**
     * 重置设备指纹：删除本地存储，生成新指纹，并记录旧指纹用于排除
     */
    autoResetDeviceFingerprint() {
        const oldInfo = this.loadData("_deviceinfo");
        const oldDev = this.loadData("_device");
        this.deleteData("_deviceinfo");
        this.deleteData("_device");
        this.deleteData("_pseudoid");
        this.deleteData("_virtual_ip");
        if (oldInfo) this.saveData("_exclude_deviceinfo", oldInfo);
        if (oldDev) this.saveData("_exclude_device", oldDev);
        this.refreshAppApi();
    }

    /**
     * 获取本会话中被风控（210）的设备指纹列表
     */
    loadBlockedDevices() {
        let raw = this.loadData("_blocked_deviceinfos");
        if (Array.isArray(raw)) return raw;
        try {
            return JSON.parse(raw || "[]");
        } catch (e) {
            return [];
        }
    }

    saveBlockedDevices(list) {
        this.saveData("_blocked_deviceinfos", JSON.stringify(list.slice(-30)));
    }

    /**
     * 将当前设备标记为已被风控，加入黑名单
     */
    markDeviceBlocked() {
        const cur = this.loadData("_deviceinfo");
        if (!cur) return;
        const list = this.loadBlockedDevices();
        if (!list.includes(cur)) {
            list.push(cur);
            this.saveBlockedDevices(list);
        }
    }

    /**
     * 从指纹池中选取一个未被排除且未被风控的设备，全部排除时降级回退
     */
    pickDeviceItem() {
        const excludeInfo = this.loadData("_exclude_deviceinfo");
        const blocked = this.loadBlockedDevices();
        let pool = CopyManga.realDevicePool;
        let candidates = pool.filter(item =>
            item.deviceinfo !== excludeInfo && !blocked.includes(item.deviceinfo)
        );
        if (candidates.length === 0) {
            candidates = pool.filter(item => item.deviceinfo !== excludeInfo);
        }
        if (candidates.length === 0) {
            candidates = pool;
        }
        return candidates[Math.floor(Math.random() * candidates.length)];
    }

    // ========== 设备指纹 getter（使用智能选取） ==========
    get deviceinfo() {
        let info = this.loadData("_deviceinfo");
        if (!info) {
            let item = this.pickDeviceItem();
            info = item.deviceinfo;
            this.saveData("_deviceinfo", info);
            this.saveData("_device", item.device);
        }
        return info;
    }

    get device() {
        let dev = this.loadData("_device");
        if (!dev) {
            let item = this.pickDeviceItem();
            dev = item.device;
            this.saveData("_device", dev);
            this.saveData("_deviceinfo", item.deviceinfo);
        }
        return dev;
    }

    // ========== 虚拟IP getter ==========
    get virtualIp() {
        if (this.loadSetting('enable_virtual_ip') !== "1") {
            return "";
        }
        let ip = this.loadData("_virtual_ip");
        if (!ip) {
            const pool = this.copyRegion === "1"
                ? CopyManga.virtualIpPoolMainland
                : CopyManga.virtualIpPoolOverseas;
            ip = pool[Math.floor(Math.random() * pool.length)];
            this.saveData("_virtual_ip", ip);
        }
        return ip;
    }

    get pseudoid() {
        let pid = this.loadData("_pseudoid");
        if (!pid) {
            const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
            pid = '';
            for (let i = 0; i < 16; i++) {
                pid += chars.charAt(Math.floor(Math.random() * chars.length));
            }
            this.saveData("_pseudoid", pid);
        }
        return pid;
    }

    // ========== 动态 API URL ==========
    get automaticApi() {
        try {
            let node = this.loadSetting('node_selection');
            if (node && node !== 'custom') return false;
            let base = String(this.loadSetting('base_url') || "").trim().toLowerCase();
            return base === "" || base === "auto";
        } catch (e) {
            return false;
        }
    }

    _discoveredApiHost() {
        try {
            if (Array.isArray(this._recommendedApiHosts) && this._recommendedApiHosts.length > 0) {
                let h = String(this._recommendedApiHosts[0] || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
                if (/^[A-Za-z0-9.-]+$/.test(h)) return h;
            }
            let host = String(this.loadData("_api_discovered_host") || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
            if (/^[A-Za-z0-9.-]+$/.test(host)) return host;
        } catch (e) {}
        return "";
    }

    get apiUrl() {
        let node = this.loadSetting('node_selection');
        let base;
        if (node && node !== 'custom') {
            base = node;
        } else {
            base = this.loadSetting('base_url');
            // 填 auto（或留空）时使用自动发现到的官方线路
            if (!base || String(base).trim().toLowerCase() === "auto") {
                base = this._discoveredApiHost() || CopyManga.defaultApiUrl;
            }
        }
        // 兼容带协议/路径的地址，避免拼出 https://https://...
        base = String(base || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
        if (!base) base = CopyManga.defaultApiUrl;
        return `https://${base}`;
    }

    get copyRegion() {
        return this.loadSetting('region') || this.defaultCopyRegion
    }

    get imageQuality() {
        let q = String(this.loadSetting('image_quality') || this.defaultImageQuality)
        return ["800", "1200", "1500"].includes(q) ? q : this.defaultImageQuality
    }

    get imageFormat() {
        return this.loadSetting('image_format') === "webp" ? "webp" : "original"
    }

    _resizeImageUrl(url) {
        let s = String(url || "")
        if (!s || /[?#]/.test(s)) return s
        return s.replace(/([./])c\d+x\.([a-zA-Z]+)$/, (m, sep, ext) => {
            let format = this.imageFormat === "webp" ? "webp" : ext
            return `${sep}c${this.imageQuality}x.${format}`
        })
    }

    // 只给已知的图片 CDN 加 UA/Referer，绝不把账号、设备或签名头发给图片域名
    imageLoadingConfig(url) {
        if (!/^https?:\/\/(?:[a-z0-9-]+\.)*mangafunb\.fun(?::\d+)?(?:\/|$)/i.test(String(url))) return {}
        return { headers: { "User-Agent": "COPY/3.0.9", "Referer": "com.copymanga.app-3.0.9" } }
    }

    _processChapterImages(result) {
        let chapter = result && result.chapter
        let content = chapter && chapter.contents
        let words = chapter && chapter.words
        if (!chapter || !Array.isArray(content)) throw "章节未返回图片列表"
        let size = chapter.size === null || chapter.size === undefined ? NaN : Number(chapter.size)
        if (result.show_app === true && Number.isFinite(size) && content.length < size) {
            throw `403：原站仅返回 ${content.length} 张预览图，章节共 ${size} 张；请检查入口及原站阅读权限`
        }
        if (!content.length) throw `403：${result.is_lock ? "该章节受原站阅读权限限制" : "该章节暂未返回可阅读图片"}`
        if (Number.isFinite(size) && size >= 0 && size !== content.length) {
            throw `0：章节图片不完整：取得 ${content.length} / ${size} 张，请重新加载`
        }
        if (!Array.isArray(words) || words.length !== content.length) throw "章节图片排序数据不完整"
        let images = new Array(content.length)
        let seen = new Set()
        for (let i = 0; i < content.length; i++) {
            let index = Number(words[i])
            let validType = typeof words[i] === "number" || (typeof words[i] === "string" && /^\d+$/.test(words[i]))
            if (!validType || !Number.isInteger(index) || index < 0 || index >= content.length || seen.has(index)) {
                throw "章节图片排序异常，已停止以避免空白或错页"
            }
            let url = String(content[i] && content[i].url || "")
            if (url.startsWith("//")) url = "https:" + url
            if (!/^https?:\/\/[^\s]+$/i.test(url) || /[\u0000-\u0020\u007f]/.test(url)) throw "章节包含无效图片地址"
            images[index] = this._resizeImageUrl(url)
            seen.add(index)
        }
        if (new Set(images).size !== images.length) throw "章节图片出现重复，请核对原站章节"
        return images
    }

    // ========== 附属账号存储（仅使用 data，不依赖 setting） ==========
    _getSubAccounts() {
        let data = this.loadData('sub_accounts');
        if (data) {
            try {
                let arr = JSON.parse(data);
                if (Array.isArray(arr)) return arr;
            } catch(e) {}
        }
        return [];
    }

    _setSubAccounts(arr) {
        // 子账号只存 data，不依赖 setting，避免宿主报 “Setting not found”
        this.saveData('sub_accounts', JSON.stringify(arr));
    }

    // ========== 初始化 ==========
    init() {
        this.author_path_word_dict = {}
        this._clearMergeState();
        this._failoverBase = null;
        this._failoverFor = null;
        this._failoverTime = 0;
        this._recommendedApiHosts = null;
        this._apiDiscoverPromise = null;
        this._requestTail = Promise.resolve();
        this._inflight = new Map();
        this._lastRequestAt = 0;
        this._pageLimits = new Map();
        this._searchPromise = null;
        this._searchAt = 0;
        this._searchValid = false;
        this._searchOrigin = "";
        this._searchPath = CopyManga.searchApi;
        // 先复用 6 小时内已发现的线路，避免启动时每次都请求 network2
        try {
            let cachedHost = this.loadData("_api_discovered_host");
            let cachedAt = parseInt(this.loadData("_api_discovered_at")) || 0;
            if (cachedHost && /^[A-Za-z0-9.-]+$/.test(cachedHost) && Date.now() - cachedAt < 6 * 3600 * 1000) {
                this._recommendedApiHosts = [cachedHost];
            }
        } catch (e) {}
        this.refreshSearchApi()
        this.refreshAppApi()
        let oldToken = this.loadData("token");
        if (oldToken && !this.loadData("account_token_0")) {
            this.saveData("account_token_0", oldToken);
            this.deleteData("token");
        }
        // sub_accounts 只存 data；不调用 loadSetting，避免宿主报 Setting not found
        if (!this.loadData('sub_accounts')) {
            this.saveData('sub_accounts', '[]');
        }
    }

    // ========== 主账号 ==========
    account = {
        login: async (account, pwd) => {
            let salt = Math.floor(1000 + Math.random() * 9000);
            let base64 = Convert.encodeBase64(Convert.encodeUtf8(`${pwd}-${salt}`))
            let res = await this._request(
                "POST",
                `${this.apiUrl}/api/v3/login`,
                {
                    ...this.headers,
                    "Content-Type": "application/x-www-form-urlencoded;charset=utf-8"
                },
                `username=${account}&password=${base64}\n&salt=${salt}&authorization=Token+`
            );
            if (res.status === 200) {
                let data = this._parseJsonSafe(res.body, "登录")
                let token = data.results.token
                this.saveData('account_token_0', token)
                this.deleteData('token')
                return "ok"
            } else if (res.status === 210) {
                throw this._restrictionErrorFor(res, "210：登录请求被限制，请稍后重试");
            } else {
                throw `Invalid Status Code ${res.status}`
            }
        },
        logout: () => {
            this.deleteData('account_token_0')
            this.deleteData('token')
        },
        registerWebsite: null
    }

    // ========== 探索页（加入软风控重试） ==========
    explore = [
        {
            title: "拷贝漫画",
            type: "singlePageWithMultiPart",
            load: async () => {
                //====修改====首页软风控(200+results:null): 重置指纹+等待后重试1次
                // 若接口返回 "error"/HTML，由 _apiGet 自动重试并切换节点，不再抛 SyntaxError
                let data = null;
                for (let attempt = 0; attempt < 2; attempt++) {
                    let resp = await this._apiGet(
                        "/api/v3/h5/homeIndex",
                        this.headers,
                        "首页"
                    );
                    if (resp.status === 210) {
                        throw this._restrictionErrorFor(resp, "210：访问过于频繁，已被官方风控限制，请等待1小时、切换海外线路或尝试点击设置里的“重置设备指纹池”");
                    }
                    if (resp.status !== 200) {
                        throw `Invalid status code: ${resp.status}`
                    }
                    data = resp.data;
                    if (data && data.results) break;
                    // 软风控：返回空 results
                    this.autoResetDeviceFingerprint();
                    let waitTime = 10000;
                    console.log(`首页返回空数据(软风控)，等待 ${waitTime / 1000}s 后重试`);
                    await new Promise((resolve) => setTimeout(resolve, waitTime));
                }
                if (!data || !data.results) {
                    throw "首页返回空数据(软风控)，请稍后重试或点击设置里的“重置设备指纹池”";
                }
                //====结束修改====
                function parseComic(comic) {
                    if (comic["comic"] !== null && comic["comic"] !== undefined) comic = comic["comic"]
                    let tags = []
                    if (comic["theme"] !== null && comic["theme"] !== undefined) tags = comic["theme"].map(t => t["name"])
                    let author = null
                    if (Array.isArray(comic["author"]) && comic["author"].length > 0) author = comic["author"][0]["name"]
                    return { id: comic["path_word"], title: comic["name"], subTitle: author, cover: comic["cover"], tags: tags }
                }
                let res = {}
                res["推荐"] = data["results"]["recComics"]["list"].map(parseComic)
                res["热门"] = data["results"]["hotComics"].map(parseComic)
                res["最新"] = data["results"]["newComics"].map(parseComic)
                res["完结"] = data["results"]["finishComics"]["list"].map(parseComic)
                res["今日排行"] = data["results"]["rankDayComics"]["list"].map(parseComic)
                res["本周排行"] = data["results"]["rankWeekComics"]["list"].map(parseComic)
                res["本月排行"] = data["results"]["rankMonthComics"]["list"].map(parseComic)
                return res
            }
        }
    ]

    // ========== 分类 ==========
    static category_param_dict = {
        "全部": "", "愛情": "aiqing", "歡樂向": "huanlexiang", "冒險": "maoxian", "奇幻": "qihuan",
        "百合": "baihe", "校园": "xiaoyuan", "科幻": "kehuan", "東方": "dongfang", "耽美": "danmei",
        "生活": "shenghuo", "格鬥": "gedou", "轻小说": "qingxiaoshuo", "悬疑": "xuanyi", "其他": "qita",
        "神鬼": "shengui", "职场": "zhichang", "TL": "teenslove", "萌系": "mengxi", "治愈": "zhiyu",
        "長條": "changtiao", "四格": "sige", "节操": "jiecao", "舰娘": "jianniang", "竞技": "jingji",
        "搞笑": "gaoxiao", "伪娘": "weiniang", "热血": "rexue", "励志": "lizhi", "性转换": "xingzhuanhuan",
        "彩色": "COLOR", "後宮": "hougong", "美食": "meishi", "侦探": "zhentan", "AA": "aa",
        "音乐舞蹈": "yinyuewudao", "魔幻": "mohuan", "战争": "zhanzheng", "历史": "lishi", "异世界": "yishijie",
        "惊悚": "jingsong", "机战": "jizhan", "都市": "dushi", "穿越": "chuanyue", "恐怖": "kongbu",
        "C100": "comiket100", "重生": "chongsheng", "C99": "comiket99", "C101": "comiket101", "C97": "comiket97",
        "C96": "comiket96", "生存": "shengcun", "宅系": "zhaixi", "武侠": "wuxia", "C98": "C98",
        "C95": "comiket95", "FATE": "fate", "转生": "zhuansheng", "無修正": "Uncensored", "仙侠": "xianxia",
        "LoveLive": "loveLive"
    }

    category = {
        title: "拷贝漫画",
        parts: [
            { name: "拷贝漫画", type: "fixed", categories: ["排行"], categoryParams: ["ranking"], itemType: "category" },
            { name: "主题", type: "fixed", categories: Object.keys(CopyManga.category_param_dict), categoryParams: Object.values(CopyManga.category_param_dict), itemType: "category" }
        ]
    }

    categoryComics = {
        load: async (category, param, options, page) => {
            let data;
            let o = Array.isArray(options) ? options : [];
            if (category === "排行" || param === "ranking") {
                // 原站只接受 male/female；0/全部必须省略，不能传 "0"
                let audience = { "1": "male", "2": "female", male: "male", female: "female" }[o[0]];
                let dateType = ["day", "week", "month"].includes(o[1]) ? o[1] : "day";
                data = await this._listData("/api/v3/ranks", {
                    _update: true,
                    type: 1,
                    audience_type: audience,
                    date_type: dateType
                }, page, { label: "分类列表" });
            } else {
                if (category !== undefined && category !== null) param = CopyManga.category_param_dict[category] || "";
                o = o.map(e => e.replace("*", "-"));
                data = await this._listData("/api/v3/comics", {
                    ordering: o[1],
                    theme: param,
                    top: o[0]
                }, page, { label: "分类列表" });
            }
            function parseComic(comic) {
                let sort = null, popular = 0, rise_sort = 0;
                if (comic["sort"] !== null && comic["sort"] !== undefined) { sort = comic["sort"]; rise_sort = comic["rise_sort"]; popular = comic["popular"] }
                if (comic["comic"] !== null && comic["comic"] !== undefined) comic = comic["comic"]
                let tags = []
                if (comic["theme"] !== null && comic["theme"] !== undefined) tags = comic["theme"].map(t => t["name"])
                let author = null, author_num = 0
                if (Array.isArray(comic["author"]) && comic["author"].length > 0) { author = comic["author"][0]["name"]; author_num = comic["author"].length }
                if (sort !== null) {
                    return {
                        id: comic["path_word"], title: comic["name"], subTitle: author, cover: comic["cover"], tags: tags,
                        description: `${sort} ${rise_sort > 0 ? '▲' : rise_sort < 0 ? '▽' : '-'}\n${author_num > 1 ? `${author} 等${author_num}位` : author}\n🔥${(popular / 10000).toFixed(1)}W`
                    }
                } else {
                    return { id: comic["path_word"], title: comic["name"], subTitle: author, cover: comic["cover"], tags: tags, description: comic["datetime_updated"] }
                }
            }
            return { comics: data.result.list.map(parseComic), maxPage: data.maxPage };
        },
        optionList: [
            { options: ["-全部", "japan-日漫", "korea-韩漫", "west-美漫", "finish-已完结"], notShowWhen: null, showWhen: Object.keys(CopyManga.category_param_dict) },
            { options: ["*datetime_updated-时间倒序", "datetime_updated-时间正序", "*popular-热度倒序", "popular-热度正序"], notShowWhen: null, showWhen: Object.keys(CopyManga.category_param_dict) },
            { options: ["0-全部", "1-男性向", "2-女性向"], notShowWhen: null, showWhen: ["排行"] },
            { options: ["day-日榜", "week-周榜", "month-月榜"], notShowWhen: null, showWhen: ["排行"] }
        ]
    }

    // ========== 搜索（加入软风控检测） ==========
    search = {
        load: async (keyword, options, page) => {
            let author;
            if (keyword.startsWith("作者:")) author = keyword.substring("作者:".length).trim();
            let q_type = options && ["name", "author", "local"].includes(options[0]) ? options[0] : "";
            let data;

            if (author && author in this.author_path_word_dict) {
                data = await this._listData("/api/v3/comics", {
                    author: this.author_path_word_dict[author],
                    ordering: "-datetime_updated"
                }, page, { label: "搜索" });
            } else if (this.loadSetting('search_api') === "webAPI") {
                await this.refreshSearchApi();
                let runWebSearch = async () => {
                    let origin = this._searchOrigin || "https://www.copy4000.com";
                    let path = this._searchPath || CopyManga.searchApi;
                    let headers = {
                        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
                        "Accept": "application/json",
                        "Referer": origin + "/"
                    };
                    return await this._listData(`${origin}${path}`, { q: keyword, q_type }, page, { headers, label: "搜索" });
                };
                try {
                    data = await runWebSearch();
                } catch (e) {
                    if (String(e).includes("404")) {
                        await this.refreshSearchApi(true);
                        data = await runWebSearch();
                    } else {
                        throw e;
                    }
                }
            } else {
                data = await this._listData("/api/v3/search/comic", { q: keyword, q_type }, page, { label: "搜索" });
            }

            function parseComic(comic) {
                if (comic["comic"] !== null && comic["comic"] !== undefined) comic = comic["comic"]
                let tags = []
                if (comic["theme"] !== null && comic["theme"] !== undefined) tags = comic["theme"].map(t => t["name"])
                let author = null
                if (Array.isArray(comic["author"]) && comic["author"].length > 0) author = comic["author"][0]["name"]
                return { id: comic["path_word"], title: comic["name"], subTitle: author, cover: comic["cover"], tags: tags, description: comic["datetime_updated"] }
            }
            return { comics: data.result.list.map(parseComic), maxPage: data.maxPage };
        },
        optionList: [{ type: "select", options: ["-全部", "name-名称", "author-作者", "local-汉化组"], label: "搜索选项" }]
    }

    // ========== 收藏（完整多账号） ==========
    favorites = {
        multiFolder: true,
        singleFolderForSingleComic: true,

        loadFolders: async (comicId) => {
            let folders = new Map();
            folders.set("-1", "全部");
            folders.set("0", "主号");
            let subAccounts = this._getSubAccounts();
            for (let i = 0; i < subAccounts.length; i++) folders.set(String(i + 1), subAccounts[i].name);
            let favorited = [];
            if (comicId) favorited = await this._checkFavoriteAccounts(comicId);
            return { folders, favorited };
        },

        addOrDelFavorite: async (comicId, folderId, isAdding) => {
            let token;
            if (folderId === "-1") throw "无法收藏到'全部'";
            if (folderId === "0") token = this.loadData("account_token_0");
            else token = this.loadData(`account_token_${folderId}`);
            if (!token) throw "未登录";
            let is_collect = isAdding ? 1 : 0;
            let headers = this._headersForToken(token);
            let reqId = await this.getReqID();
            let comicData = await this._apiGet(`/api/v3/comic2/${comicId}?in_mainland=true&request_id=${reqId}&platform=3`, headers, "漫画信息");
            if (comicData.status === 210) throw this._restrictionErrorFor(comicData, "210：访问过于频繁，请稍后再试");
            if (comicData.status !== 200) throw `Invalid status code: ${comicData.status}`;
            let comic_id = comicData.data.results.comic.uuid;
            let res = await this._request("POST", `${this.apiUrl}/api/v3/member/collect/comic`, { ...headers, "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" }, `comic_id=${comic_id}&is_collect=${is_collect}&authorization=Token+${token}`);
            if (res.status === 401) throw `Login expired`;
            if (res.status === 210) throw this._restrictionErrorFor(res, "210：操作过于频繁，请稍后再试");
            if (res.status !== 200) throw `Invalid status code: ${res.status}`;
            return "ok";
        },

        loadComics: async (page, folder) => {
            if (String(folder) === "-1") return this._loadAllFavorites(page);
            let token;
            if (folder === "0") token = this.loadData("account_token_0");
            else token = this.loadData(`account_token_${folder}`);
            if (!token) throw "未登录";
            return this._loadSingleFavorites(token, page);
        }
    }

    // ---------- 辅助方法 ----------
    async _loadSingleFavorites(token, page) {
        let ordering = this.loadSetting('favorites_ordering') || '-datetime_updated';
        let result = await this._fetchFavoritesPage(token, (page - 1) * 30, ordering);
        function parseComic(comic) {
            if (comic["comic"] !== null && comic["comic"] !== undefined) comic = comic["comic"];
            let tags = [];
            if (comic["theme"] !== null && comic["theme"] !== undefined) tags = comic["theme"].map(t => t["name"]);
            let author = null;
            if (Array.isArray(comic["author"]) && comic["author"].length > 0) author = comic["author"][0]["name"];
            return { id: comic["path_word"], title: comic["name"], subTitle: author, cover: comic["cover"], tags: tags, description: comic["datetime_updated"] };
        }
        return { comics: result.list.map(parseComic), maxPage: Math.ceil(result.total / 30) };
    }

    async _fetchFavoritesPage(token, offset, ordering, name) {
        let url = `/api/v3/member/collect/comics?limit=30&offset=${offset}&free_type=1&ordering=${ordering}`;
        let res = await this._apiGet(url, this._headersForToken(token), "收藏列表");
        if (res.status === 401) throw `${name ? name + " " : ""}Login expired`;
        if (res.status === 210) throw this._restrictionErrorFor(res, "210：访问过于频繁，请稍后再试");
        if (res.status !== 200) throw `Invalid status code: ${res.status}`;
        let data = res.data;
        return { list: data.results.list, total: data.results.total };
    }

    async _checkFavoriteAccounts(comicId) {
        let subAccounts = this._getSubAccounts();
        let totalAccounts = 1 + subAccounts.length;
        let checks = [];
        for (let i = 0; i < totalAccounts; i++) {
            checks.push((async () => {
                let token = this.loadData(`account_token_${i}`);
                if (!token) return null;
                try {
                    let headers = this._headersForToken(token);
                    let res = await this._apiGet(`/api/v3/comic2/${comicId}/query`, headers, "收藏状态");
                    if (res.status === 210) throw this._restrictionErrorFor(res, "210：收藏状态查询频繁");
                    if (res.status === 200) {
                        let data = res.data;
                        if (data.results.collect != null) return String(i);
                    }
                } catch (e) {
                    if (typeof e === 'string' && (e.startsWith("210") || e.startsWith("429"))) throw e;
                }
                return null;
            })());
        }
        let results = await Promise.all(checks);
        return results.filter(r => r !== null);
    }

    // ---------- 合并收藏流 ----------
    _clearMergeState() { this._mergeState = null; }

    async _initStreams() {
        let streams = [];
        let mainToken = this.loadData('account_token_0');
        if (mainToken) streams.push({ name: '主号', token: mainToken, eliminated: 0, total: -1 });
        let subAccounts = this._getSubAccounts();
        for (let i = 0; i < subAccounts.length; i++) {
            let t = this.loadData(`account_token_${i + 1}`);
            if (!t) continue;
            streams.push({ name: subAccounts[i].name, token: t, eliminated: 0, total: -1 });
        }
        let pageCache = {};
        let seen = new Set();
        for (let s of streams) {
            try {
                let result = await this._fetchFavoritesPage(s.token, 0, '-datetime_updated', s.name);
                s.total = result.total;
                if (!pageCache[s.token]) pageCache[s.token] = {};
                pageCache[s.token][1] = result.list;
            } catch (e) {
                if (typeof UI !== 'undefined' && UI.showMessage) UI.showMessage(`${s.name}: ${e}`);
                else if (typeof APP !== 'undefined' && APP.toast) APP.toast(`${s.name}: ${e}`);
                else console.log(`${s.name}: ${e}`);
                s.total = 0;
            }
            await new Promise(r => setTimeout(r, 500));
        }
        this._mergeState = { streams, pageCache, seen };
    }

    async _getPage(token, pageNo) {
        let pc = this._mergeState.pageCache;
        if (!pc[token]) pc[token] = {};
        let cached = pc[token][pageNo];
        if (cached) return cached;
        let result = await this._fetchFavoritesPage(token, (pageNo - 1) * 30, '-datetime_updated', '');
        pc[token][pageNo] = result.list;
        return result.list;
    }

    async _proportionalFindKth(streams, k) {
        const PAGE_SIZE = 30;
        while (true) {
            let active = streams.filter(s => s.total > 0 && s.eliminated < s.total);
            if (active.length === 0) return null;
            let M = active.length;
            if (k === 1 || k - 1 < M) {
                let best = null, bestDate = '';
                for (let s of active) {
                    let idx = s.eliminated;
                    let page = await this._getPage(s.token, Math.floor(idx / PAGE_SIZE) + 1);
                    let item = page[idx % PAGE_SIZE];
                    let dt = item.comic.datetime_updated || '';
                    if (!best || dt > bestDate) { best = { stream: s, item }; bestDate = dt; }
                }
                best.stream.eliminated++;
                if (k === 1) return best.item;
                k--;
                continue;
            }
            let totalRemaining = active.reduce((sum, s) => sum + s.total - s.eliminated, 0);
            let E = k - 1 - M;
            for (let s of active) {
                let remaining = s.total - s.eliminated;
                let bonus = Math.floor(E * remaining / totalRemaining);
                s._step = Math.min(remaining, 1 + bonus);
                s._probeIdx = s.eliminated + s._step - 1;
            }
            for (let s of active) {
                let pageNo = Math.floor(s._probeIdx / PAGE_SIZE) + 1;
                let wasCached = this._mergeState.pageCache[s.token] && this._mergeState.pageCache[s.token][pageNo];
                await this._getPage(s.token, pageNo);
                if (!wasCached) await new Promise(r => setTimeout(r, 500));
            }
            let bestStream = null, bestDate = '';
            for (let s of active) {
                let pageNo = Math.floor(s._probeIdx / PAGE_SIZE) + 1;
                let item = this._mergeState.pageCache[s.token][pageNo][s._probeIdx % PAGE_SIZE];
                let dt = item.comic.datetime_updated || '';
                if (!bestStream || dt > bestDate) { bestStream = s; bestDate = dt; }
            }
            bestStream.eliminated += bestStream._step;
            k -= bestStream._step;
        }
    }

    async _loadAllFavorites(page) {
        if (page === 1) this._clearMergeState();
        if (!this._mergeState) await this._initStreams();
        for (let s of this._mergeState.streams) s.eliminated = 0;
        let skipCount = (page - 1) * 30;
        if (skipCount > 0) await this._proportionalFindKth(this._mergeState.streams, skipCount);
        let uniqueItems = [];
        for (let i = 0; i < 30; i++) {
            let item = await this._proportionalFindKth(this._mergeState.streams, 1);
            if (!item) break;
            if (!this._mergeState.seen.has(item.comic.uuid)) {
                this._mergeState.seen.add(item.comic.uuid);
                uniqueItems.push(item);
            }
        }
        function parseComic(item) {
            let comic = item.comic;
            let tags = [];
            if (comic.theme) tags = comic.theme.map(t => t.name);
            let author = null;
            if (Array.isArray(comic.author) && comic.author.length > 0) author = comic.author[0].name;
            return { id: comic.path_word, title: comic.name, subTitle: author, cover: comic.cover, tags: tags, description: comic.datetime_updated };
        }
        let sumTotal = this._mergeState.streams.reduce((s, st) => s + Math.max(0, st.total), 0);
        let maxPage = Math.max(1, Math.ceil(sumTotal / 30));
        return { comics: uniqueItems.map(parseComic), maxPage: maxPage };
    }

    // ========== 漫画详情（带重试循环，处理硬/软风控） ==========
    comic = {
        onImageLoad: (url) => this.imageLoadingConfig(url),
        onThumbnailLoad: (url) => this.imageLoadingConfig(url),
        loadInfo: async (id) => {
            let getChapters = async (id, groups) => {
                if (!groups || typeof groups !== "object" || Array.isArray(groups)) throw "漫画目录分组数据异常";
                let fetchSingle = async (id, path) => {
                    let reqId = await this.getReqID();
                    let entries = new Map();
                    let meta = [];
                    let total = null;
                    let offset = 0;
                    let limit = 100;
                    for (let pageNo = 0; ; pageNo++) {
                        if (pageNo >= 1000) throw "章节目录分页超过处理上限，请反馈作品名称";
                        // 与旧版一致：只有第一页带 in_mainland/request_id，后续页只带 limit/offset
                        let extra = pageNo === 0 ? `&in_mainland=true&request_id=${reqId}` : "";
                        let res = await this._apiGet(`/api/v3/comic/${id}/group/${path}/chapters?limit=${limit}&offset=${offset}${extra}`, this.headers, "章节列表");
                        if (res.status === 210) throw this._restrictionErrorFor(res, "210：章节列表访问过于频繁，已被官方风控限制，请尝试切换海外线路或点击设置里的“重置设备指纹池”");
                        if (res.status !== 200) throw `Invalid status code: ${res.status}`;
                        let data = res.data;
                        let results = data && data.results;
                        if (!results || !Array.isArray(results.list) || !Number.isFinite(Number(results.total)) || Number(results.total) < 0) {
                            throw "章节列表数据结构异常";
                        }
                        total = Number(results.total);
                        if (!results.list.length) {
                            if (offset < total) throw `目录分页为空，尚有 ${total - offset} 章未取得，请重新加载`;
                            break;
                        }
                        let before = entries.size;
                        for (let ep of results.list) {
                            if (!ep || !ep.uuid) throw "目录中有章节缺少 UUID";
                            let uuid = String(ep.uuid);
                            if (!entries.has(uuid)) {
                                entries.set(uuid, String(ep.name || "未命名章节"));
                                meta.push(ep);
                            }
                        }
                        if (entries.size === before) throw "目录重复返回同一页，已停止以避免漏章";
                        offset += results.list.length;
                        let reported = Math.floor(Number(results.limit));
                        if (reported > 0 && reported <= 100) limit = reported;
                        if (offset >= total) break;
                    }
                    if (total !== null && entries.size !== total) {
                        throw `目录未完整同步：取得 ${entries.size} / ${total} 章，请刷新重试`;
                    }
                    let allIndexed = meta.every(ep => ep.index !== null && ep.index !== undefined && Number.isFinite(Number(ep.index)));
                    if (allIndexed) meta.sort((a, b) => Number(a.index) - Number(b.index));
                    let sorted = new Map();
                    for (let ep of meta) sorted.set(String(ep.uuid), String(ep.name || "未命名章节"));
                    return sorted;
                };
                let keys = Object.keys(groups);
                let result = {};
                let futures = [];
                for (let group of keys) {
                    let path = groups[group] && groups[group]["path_word"];
                    if (!path) throw "漫画目录分组缺少标识";
                    futures.push((async () => { result[group] = await fetchSingle(id, path); })());
                }
                await Promise.all(futures);
                if (this.isAppVersionAfter("1.3.0")) {
                    let sortedResult = new Map();
                    for (let key of keys) {
                        let title = String(groups[key]["name"] || key);
                        if (sortedResult.has(title)) title += `（${key}）`;
                        sortedResult.set(title, result[key]);
                    }
                    return sortedResult;
                } else {
                    let merged = new Map();
                    for (let key of keys) for (let [k, v] of result[key]) merged.set(k, v);
                    return merged;
                }
            }

            // 获取收藏状态（多账号检查）
            let getFavoriteStatus = async (id) => {
                let favAccounts = await this._checkFavoriteAccounts(id);
                return favAccounts.length > 0;
            }

            //====修改====详情请求加重试: 硬风控210/软风控results:null都重置指纹+退避重试
            let results = null;
            let data = null;
            for (let attempt = 0; attempt < 3; attempt++) {
                let reqId = await this.getReqID();
                results = await Promise.all([
                    this._apiGet(`/api/v3/comic2/${id}?in_mainland=true&request_id=${reqId}&platform=3`, this.headers, "漫画详情"),
                    getFavoriteStatus.bind(this)(id)
                ]);
                if (results[0].status === 210) {
                    // 硬风控：优先按原站给出的等待时间处理；过长则直接提示，避免无意义重试
                    let waitTime = this._restrictionWaitForRetry(results[0], 10000 + attempt * 10000);
                    this.markDeviceBlocked();
                    this.autoResetDeviceFingerprint();
                    console.log(`详情触发210风控，等待 ${waitTime / 1000}s 后重试 (${attempt + 1}/3)`);
                    await new Promise((resolve) => setTimeout(resolve, waitTime));
                    continue;
                }
                if (results[0].status !== 200) {
                    throw `Invalid status code: ${results[0].status}`;
                }
                data = results[0].data.results;
                if (!data || !data.comic) {
                    // 软风控：重置指纹 + 退避重试
                    this.autoResetDeviceFingerprint();
                    let waitTime = 10000 + attempt * 10000;
                    console.log(`详情返回空数据(软风控)，等待 ${waitTime / 1000}s 后重试 (${attempt + 1}/3)`);
                    await new Promise((resolve) => setTimeout(resolve, waitTime));
                    continue;
                }
                break;
            }
            if (!data || !data.comic) {
                throw "210：漫画详情访问过于频繁，已被官方风控限制。请稍后重试或点击设置里的“重置设备指纹池”";
            }

            let comicData = data.comic;
            //====结束修改====
            let title = comicData.name;
            let cover = comicData.cover;
            let authors = comicData.author.map(e => e.name);
            if (Object.keys(this.author_path_word_dict).length > 100) this.author_path_word_dict = {};
            comicData.author.forEach(e => (this.author_path_word_dict[e.name] = e.path_word));
            let tags = comicData.theme.map(e => e?.name).filter(name => name !== undefined && name !== null);
            let updateTime = comicData.datetime_updated || "";
            let description = comicData.brief;
            let chapters = await getChapters(id, data.groups);
            let status = comicData.status.display;
            // 构造详情页链接
            let webDomain = this.link?.domains?.[0] || 'www.2025copy.com';
            let url = `https://${webDomain}/h5/details/comic/${id}`;
            return {
                title, cover, description,
                tags: { "作者": authors, "更新": [updateTime], "标签": tags, "状态": [status] },
                chapters, isFavorite: results[1], subId: comicData.uuid,
                url: url
            }
        },

        loadEp: async (comicId, epId) => {
            //====修改====读取配置：是否每一章强制重置指纹
            const autoResetEveryChapter = this.loadSetting('auto_reset_finger_every_ep') === "1";
            if (autoResetEveryChapter) {
                this.autoResetDeviceFingerprint();
            }
            //====结束修改====

            let attempt = 0, maxAttempts = 6, res, data;
            while (attempt < maxAttempts) {
                try {
                    let reqId = await this.getReqID();
                    res = await this._apiGet(`/api/v3/comic/${comicId}/chapter2/${epId}?in_mainland=true&request_id=${reqId}`, { ...this.headers }, "章节内容");
                    if (res.status === 210) {
                        let waitTime = this._restrictionWaitForRetry(res, 10000 + attempt * 5000);
                        this.markDeviceBlocked();
                        console.log(`检测到210风控，执行自动重置设备指纹`);
                        this.autoResetDeviceFingerprint();
                        console.log(`Chapter ${epId} 触发风控(210)，等待 ${waitTime / 1000}s 后重试 (${attempt + 1}/${maxAttempts})`);
                        await new Promise((resolve) => setTimeout(resolve, waitTime));
                        attempt++;
                        if (attempt >= maxAttempts) {
                            throw "210：章节内容加载频繁，已被官方风控限制。请尝试切换【海外线路】或点击设置里的“重置设备指纹池”。";
                        }
                        continue;
                    }
                    if (res.status !== 200) {
                        throw `Invalid status code: ${res.status}`;
                    }
                    data = res.data;
                    // 软风控检测：章节内容为空
                    if (!data.results || !data.results.chapter || !Array.isArray(data.results.chapter.contents)) {
                        //====修改====软风控(200+空章节数据): 重置指纹+退避重试, 与210同样处理
                        console.log(`检测到软风控(章节空数据)，执行自动重置设备指纹`);
                        this.autoResetDeviceFingerprint();
                        let waitTime = 10000 + attempt * 5000;
                        console.log(`Chapter ${epId} 触发软风控，等待 ${waitTime / 1000}s 后重试 (${attempt + 1}/${maxAttempts})`);
                        await new Promise((resolve) => setTimeout(resolve, waitTime));
                        attempt++;
                        if (attempt >= maxAttempts) {
                            throw "210：章节内容加载频繁，已被官方风控限制。请尝试切换【海外线路】或点击设置里的“重置设备指纹池”。";
                        }
                        continue;
                        //====结束修改====
                    }
                    // 成功获取数据：校验图片数量、顺序、重复与地址，再交给阅读器
                    let images = this._processChapterImages(data.results);
                    return { images };
                } catch (error) {
                    if (typeof error === 'string' && (error.startsWith("210") || error.startsWith("403") || error.startsWith("429"))) throw error;
                    attempt++;
                    if (attempt >= maxAttempts) throw error;
                    await new Promise((resolve) => setTimeout(resolve, 3000));
                }
            }
        },

        loadComments: async (comicId, subId, page, replyTo) => {
            let url = `/api/v3/comments?comic_id=${subId}&limit=20&offset=${(page - 1) * 20}`;
            if (replyTo) url = url + `&reply_id=${replyTo}&_update=true`;
            let res = await this._apiGet(url, this.headers, "评论");
            if (res.status === 210) throw this._restrictionErrorFor(res, "210：评论加载频繁，请尝试点击设置里的“重置设备指纹池”");
            if (res.status !== 200) throw `Invalid status code: ${res.status}`;
            let data = res.data;
            let total = data.results.total;
            return {
                comments: data.results.list.map(e => ({
                    userName: replyTo ? `${e.user_name}  👉  ${e.parent_user_name}` : e.user_name,
                    avatar: e.user_avatar, content: e.comment, time: e.create_at, replyCount: e.count, id: e.id
                })),
                maxPage: (total - (total % 20)) / 20 + 1
            }
        },

        sendComment: async (comicId, subId, content, replyTo) => {
            let token = this.loadData("account_token_0");
            if (!token) throw "未登录";
            if (!replyTo) replyTo = '';
            let res = await this._request("POST", `${this.apiUrl}/api/v3/member/comment`, { ...this.headers, "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" }, `comic_id=${subId}&comment=${encodeURIComponent(content)}&reply_id=${replyTo}`);
            if (res.status === 401) throw `Login expired`;
            if (res.status === 210) throw this._restrictionErrorFor(res, "210：发送评论过于频繁，请尝试点击设置里的“重置设备指纹池”");
            if (res.status !== 200) throw `Invalid status code: ${res.status}`;
            return "ok";
        },

        loadChapterComments: async (comicId, epId, page, replyTo) => {
            let url = `/api/v3/roasts?chapter_id=${epId}&limit=20&offset=${(page - 1) * 20}`;
            let res = await this._apiGet(url, this.headers, "吐槽");
            if (res.status === 210) throw this._restrictionErrorFor(res, "210：吐槽加载频繁，请尝试点击设置里的“重置设备指纹池”");
            if (res.status !== 200) throw `Invalid status code: ${res.status}`;
            let data = res.data;
            let total = data.results.total;
            return {
                comments: data.results.list.map(e => ({ userName: e.user_name, avatar: e.user_avatar, content: e.comment, time: e.create_at, replyCount: null, id: null })),
                maxPage: (total - (total % 20)) / 20 + 1
            }
        },

        sendChapterComment: async (comicId, epId, content, replyTo) => {
            let token = this.loadData("account_token_0");
            if (!token) throw "未登录";
            let res = await this._request("POST", `${this.apiUrl}/api/v3/member/roast`, { ...this.headers, "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" }, `chapter_id=${epId}&roast=${encodeURIComponent(content)}`);
            if (res.status === 401) throw `Login expired`;
            if (res.status === 210) throw this._restrictionErrorFor(res, "210：评论过于频繁，请尝试点击设置里的“重置设备指纹池”");
            if (res.status !== 200) throw `Invalid status code: ${res.status}`;
            return "ok";
        },

        onClickTag: (namespace, tag) => {
            if (namespace === "标签") return { action: 'category', keyword: tag, param: null };
            if (namespace === "作者") return { action: 'search', keyword: `${namespace}:${tag}`, param: null };
            throw "未支持此类Tag检索";
        },

        // ========== 链接解析 ==========
        link: {
            domains: [
                'www.2025copy.com', 'www.2026copy.com', 'www.2027copy.com',
                'www.copy20.com', 'www.mangacopy.com', 'www.copy-manga.com',
                'www.copymanga.tv', 'www.copy2000.online', 'www.copy2000.site',
                'www.copy3000.com', 'www.copy4000.com',
            ],
            linkToId: (url) => {
                let match = url.match(/\/h5\/details\/comic\/([^/?]+)/);
                if (match) return match[1];
                match = url.match(/\/details\/comic\/([^/?]+)/);
                if (match) return match[1];
                return null;
            }
        },

        idMatch: "^[A-Za-z0-9_-]+$",
    }

    // ========== 设置项（callback 放在最后） ==========
    settings = {
        help: {
            title: "使用帮助",
            type: "callback",
            buttonText: "查看帮助",
            callback: () => {
                if (typeof UI !== 'undefined' && UI.showDialog) {
                    UI.showDialog("拷贝漫画多账号帮助",
`• 主账号：通过APP标准登录入口（或插件设置中的主账号登录）登录，退出登录可清除主账号Token，不影响附属账号。
• 附属账号：点击「添加附属账号」依次输入显示名称、用户名、密码，配置后需点击「登录所有附属账号」获取Token。收藏文件夹中会按顺序显示主号、各附属号，以及一个「全部」合并视图（去重，按更新时间排序）。
• 收藏：可对单部漫画进行收藏/取消收藏，选择主号或某个附属号操作。「全部」视图自动合并所有账号的收藏，并按更新时间倒序排列，重复项自动去重。
• 节点与API：预置多个镜像节点（网页/API），也可选择「自定义」并填写API地址。默认 api.copy-manga.com；API地址填 auto 时使用自动发现的官方线路（缓存 6 小时），填具体域名则固定使用；设置里可点「刷新线路」。
• 图片质量：低(800)、中(1200)、高(1500)，影响加载清晰度与流量消耗。
• 图片格式：保留原站格式（推荐）或 WebP（旧版兼容）。图片请求头只发给已知图片 CDN，不会泄露账号/设备信息。
• 请求间隔：600 毫秒 / 1 秒 / 1.5 秒；所有接口请求串行并自动去重，遇到 210/429 时建议调大。
• 搜索方式：基础API（默认）或网页端API；网页端会自动发现 searchcl 接口，404 时自动刷新后重试。
• 收藏排序方式：可单独设置各账号收藏列表的排序（更新时间、收藏时间、阅读时间），仅对单个账号有效，「全部」固定按更新时间。
• CDN线路：海外线路（推荐防风控）或大陆线路，遇到风控时可尝试切换。
• 接口异常自动切换：接口返回 “error”/HTML 或 403/5xx 时，自动重试并切换备用 API 节点；使用自定义代理时可关闭。
• 原站限制：210/429 会区分环境/参数/频率/客户端；只有频率类 210/429 会全局等待，环境/参数/客户端只提示不阻塞。
• 设备指纹重置：默认仅遇到 210 时才自动重置；「每切换章节强制重置」默认关闭，减少无谓换指纹带来的风控风险。
• 密码以明文存储，请注意安全。`, [{text: "知道了", callback: () => {}}]);
                }
            }
        },

        favorites_ordering: {
            title: "收藏排序方式",
            type: "select",
            options: [
                { value: '-datetime_updated', text: '更新时间' },
                { value: '-datetime_modifier', text: '收藏时间' },
                { value: '-datetime_browse', text: '阅读时间' }
            ],
            default: '-datetime_updated',
        },

        //====修改====新增设置项：每章节自动重置指纹开关，放在callback项之前！
        auto_reset_finger_every_ep: {
            title: "每切换章节强制重置设备指纹 (谨慎开启)",
            type: "select",
            options: [
                { value: "0", text: "关闭（推荐，仅风控210才自动重置）" },
                { value: "1", text: "开启，每一章都重置指纹" }
            ],
            default: "0"
        },
        enable_virtual_ip: {
            title: "虚拟IP轮换 (实验性, 默认关闭)",
            type: "select",
            options: [
                { value: "0", text: "关闭 (推荐，官方App不带虚拟IP)" },
                { value: "1", text: "开启，每次重置指纹同时换虚拟IP" }
            ],
            default: "0"
        },
        //====结束修改====

        region: {
            title: "CDN线路",
            type: "select",
            options: [
                { value: "0", text: '海外线路 (推荐防风控)' },
                { value: "1", text: '大陆线路' }
            ],
            default: CopyManga.defaultCopyRegion,
        },
        image_quality: {
            title: "图片质量",
            type: "select",
            options: [
                { value: '800', text: '低 (800)' },
                { value: '1200', text: '中 (1200)' },
                { value: '1500', text: '高 (1500)' }
            ],
            default: CopyManga.defaultImageQuality,
        },
        image_format: {
            title: "图片格式",
            type: "select",
            options: [
                { value: 'original', text: '保留原站格式（推荐）' },
                { value: 'webp', text: 'WebP（旧版兼容）' }
            ],
            default: 'original',
        },
        request_interval: {
            title: "接口请求最小间隔",
            type: "select",
            options: [
                { value: '600', text: '600 毫秒' },
                { value: '1000', text: '1 秒（推荐）' },
                { value: '1500', text: '1.5 秒' }
            ],
            default: '1000',
        },
        search_api: {
            title: "搜索方式",
            type: "select",
            options: [
                { value: 'baseAPI', text: '基础API' },
                { value: 'webAPI', text: '网页端API（自动发现接口）' }
            ],
            default: 'baseAPI',
            description: "网页端API会自动发现 searchcl 接口，404 时刷新后重试"
        },
        auto_node_failover: {
            title: "接口异常自动切换节点",
            type: "select",
            options: [
                { value: "1", text: "开启（推荐）" },
                { value: "0", text: "关闭（只使用当前节点）" }
            ],
            default: "1",
            description: "接口返回非 JSON（如 “error”）、403/429/5xx 或网络异常时，自动换用备用 API 节点重试"
        },
        node_selection: {
            title: "节点选择",
            type: "select",
            options: [
                { value: 'www.2025copy.com', text: '2025copy.com（网页）' },
                { value: 'api.2025copy.com', text: '2025copy.com（api）' },
                { value: 'www.2026copy.com', text: '2026copy.com（网页）' },
                { value: 'api.2026copy.com', text: '2026copy.com（api）' },
                { value: 'api.copy202601.com', text: 'copy202601.com（api）' },
                { value: 'www.copy20.com', text: 'copy20.com（网页）' },
                { value: 'mapi.copy20.com', text: 'copy20.com（api）' },
                { value: 'www.mangacopy.com', text: 'mangacopy.com（网页）' },
                { value: 'www.copy-manga.com', text: 'copy-manga.com（网页）' },
                { value: 'api.copy-manga.com', text: 'copy-manga.com（api）' },
                { value: 'www.copymanga.tv', text: 'copymanga.tv（网页）' },
                { value: 'www.copy2000.online', text: 'copy2000.online（网页）' },
                { value: 'api.copy2000.online', text: 'copy2000.online（api）' },
                { value: 'www.copy2000.site', text: 'copy2000.site（网页）' },
                { value: 'mapi.copy2000.site', text: 'copy2000.site（api）' },
                { value: 'www.copy3000.com', text: 'copy3000.com（网页）' },
                { value: 'api.copy3000.com', text: 'copy3000.com（api）' },
                { value: 'www.copy4000.com', text: 'copy4000.com（网页）' },
                { value: 'api.copy4000.com', text: 'copy4000.com（api）' },
                { value: 'www.copy5000.com', text: 'copy5000.com（网页）' },
                { value: 'api.copy5000.com', text: 'copy5000.com（api）' },
                { value: 'custom', text: '自定义（使用API地址）' }
            ],
            default: 'custom',
            description: "选择预置节点，或选择“自定义”以使用下方“API地址”输入框中的域名"
        },
        base_url: {
            title: "API地址（输入 auto 使用自动发现）",
            type: "input",
            validator: '^(?:auto|(?!:\\/\\/)(?=.{1,253})([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\\.)+[a-zA-Z]{2,}\\/?)$',
            default: CopyManga.defaultApiUrl,
            description: "填 auto 时使用「刷新线路」自动发现的官方地址；填具体域名则固定使用该地址"
        },
        refresh_api: {
            title: "重新发现官方 API 线路",
            type: "callback",
            buttonText: "刷新线路",
            description: "auto 模式会更新主线路；固定地址时仅更新备用线路",
            callback: async () => {
                let msg;
                try {
                    let ok = await this.refreshAppApi(true);
                    msg = ok ? (this.automaticApi ? "已更新官方线路" : "已发现官方线路。将「API地址」设为 auto 即可使用") : "线路发现暂不可用，保留已有地址";
                } catch (e) {
                    msg = `刷新失败：${e && e.message ? e.message : e}`;
                }
                if (typeof UI !== 'undefined' && UI.showMessage) UI.showMessage(msg);
                else alert(msg);
            }
        },
        restriction_status: {
            title: "原站限制与剩余等待",
            type: "callback",
            buttonText: "查看",
            callback: () => {
                let record = this._currentRestriction();
                let msg = record ? this._restrictionMessage(record) : "当前未记录频率类等待；环境/参数/客户端限制只在对应请求提示";
                if (typeof UI !== 'undefined' && UI.showMessage) UI.showMessage(msg);
                else alert(msg);
            }
        },
        speedtest: {
            title: "节点速度测试",
            type: "callback",
            buttonText: "测试所有节点速度",
            callback: async () => {
                if (typeof UI !== 'undefined' && UI.showLoading) {
                    UI.showLoading('正在测试节点速度...');
                }
                try {
                    const hosts = [
                        'www.2025copy.com', 'api.2025copy.com', 'www.2026copy.com', 'api.2026copy.com',
                        'api.copy202601.com', 'www.copy20.com', 'mapi.copy20.com',
                        'www.mangacopy.com', 'www.copy-manga.com', 'api.copy-manga.com', 'www.copymanga.tv',
                        'www.copy2000.online', 'api.copy2000.online', 'www.copy2000.site', 'api.copy2000.site',
                        'www.copy3000.com', 'api.copy3000.com', 'www.copy4000.com', 'api.copy4000.com', 'www.copy5000.com', 'api.copy5000.com',
                    ];
                    const timeoutPromise = (ms) => new Promise(resolve => setTimeout(resolve, ms));
                    const testHost = async (host) => {
                        const start = Date.now();
                        try {
                            const fetchPromise = Network.get(`https://${host}/`, {
                                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
                            });
                            const res = await Promise.race([fetchPromise, timeoutPromise(5000)]);
                            if (res === undefined) {
                                return { host, success: false, latency: 999999, status: 0, timeout: true };
                            }
                            const latency = Date.now() - start;
                            const isSuccess = (res.status >= 200 && res.status < 400) && res.body && res.body.length > 0;
                            return { host, success: isSuccess, latency, status: res.status };
                        } catch (e) {
                            return { host, success: false, latency: 999999, status: 0 };
                        }
                    };
                    const promises = hosts.map(host => testHost(host));
                    const resultsArray = await Promise.allSettled(promises);
                    const results = {};
                    for (const result of resultsArray) {
                        if (result.status === 'fulfilled' && result.value) {
                            const r = result.value;
                            results[r.host] = { success: r.success, latency: r.latency, status: r.status };
                        }
                    }
                    let msg = "节点速度测试结果：\n";
                    const sorted = Object.entries(results).sort((a, b) => a[1].latency - b[1].latency);
                    for (const [host, result] of sorted) {
                        const status = result.success ? '✅' : '❌';
                        const latency = result.latency >= 999999 ? '超时' : `${result.latency}ms`;
                        msg += `${status} ${host} : ${latency}\n`;
                    }
                    if (typeof UI !== 'undefined' && UI.hideLoading) UI.hideLoading();
                    if (typeof UI !== 'undefined' && UI.showDialog) {
                        UI.showDialog("节点速度测试结果", msg, [{text: "确定", callback: () => {}}]);
                    } else {
                        alert(msg);
                    }
                } catch (e) {
                    if (typeof UI !== 'undefined' && UI.hideLoading) UI.hideLoading();
                    if (typeof UI !== 'undefined' && UI.showMessage) {
                        UI.showMessage('测试失败：' + e.message);
                    } else {
                        alert('测试失败：' + e.message);
                    }
                }
            }
        },

        clear_device_info: {
            title: "重置设备指纹池",
            type: "callback",
            buttonText: "点击切换真实设备指纹",
            callback: async () => {
                this.deleteData("_deviceinfo");
                this.deleteData("_device");
                this.deleteData("_pseudoid");
                this.deleteData("_virtual_ip");
                this.deleteData("_exclude_deviceinfo");
                this.deleteData("_exclude_device");
                this.deleteData("_blocked_deviceinfos");
                await this.refreshAppApi();
                if (typeof UI !== 'undefined' && UI.showMessage) {
                    UI.showMessage('设备指纹已重置');
                } else if (typeof APP !== 'undefined' && APP.toast) {
                    APP.toast('设备指纹已重置');
                } else {
                    alert('设备指纹已重置');
                }
            }
        },

        // ---------- 附属账号管理 ----------
        add_sub_account: {
            title: "添加附属账号",
            type: "callback",
            buttonText: "添加附属账号（弹窗输入）",
            callback: async () => {
                let name = await UI.showInputDialog("附属账号 - 显示名称", (v) => v && v.trim() ? null : "名称不能为空");
                if (!name) return;
                name = name.trim();
                let username = await UI.showInputDialog("附属账号 - 用户名", (v) => v && v.trim() ? null : "用户名不能为空");
                if (!username) return;
                username = username.trim();
                let password = await UI.showInputDialog("附属账号 - 密码", (v) => v ? null : "密码不能为空");
                if (!password) return;
                let subs = this._getSubAccounts();
                subs.push({ name, username, password });
                this._setSubAccounts(subs);
                UI.showMessage(`已添加附属账号「${name}」，请点击「登录所有附属账号」完成登录`);
            }
        },

        manage_sub_accounts: {
            title: "管理附属账号",
            type: "callback",
            buttonText: "查看 / 删除附属账号",
            callback: async () => {
                let subs = this._getSubAccounts();
                if (subs.length === 0) {
                    UI.showMessage("还没有附属账号，请先点「添加附属账号」");
                    return;
                }
                let options = subs.map((s, i) => `${i + 1}. ${s.name} (${s.username})`);
                options.push("清空全部附属账号");
                let idx = await UI.showSelectDialog("选择要删除的附属账号", options);
                if (idx === null || idx === undefined) return;
                if (idx === subs.length) {
                    UI.showDialog("确认清空", `将删除全部 ${subs.length} 个附属账号配置及其 token，确定？`, [
                        { text: "清空", style: "danger", callback: () => {
                            for (let i = 0; i < subs.length; i++) this.deleteData(`account_token_${i + 1}`);
                            this._setSubAccounts([]);
                            this._clearMergeState();
                            UI.showMessage("已清空全部附属账号");
                        }},
                        { text: "取消", callback: () => {} }
                    ]);
                    return;
                }
                let target = subs[idx];
                UI.showDialog("确认删除", `删除「${target.name}」(${target.username})？`, [
                    { text: "删除", style: "danger", callback: () => {
                        for (let i = idx; i < subs.length - 1; i++) {
                            let t = this.loadData(`account_token_${i + 2}`);
                            if (t) this.saveData(`account_token_${i + 1}`, t);
                        }
                        this.deleteData(`account_token_${subs.length}`);
                        subs.splice(idx, 1);
                        this._setSubAccounts(subs);
                        this._clearMergeState();
                        UI.showMessage(`已删除「${target.name}」`);
                    }},
                    { text: "取消", callback: () => {} }
                ]);
            }
        },

        login_sub_accounts: {
            title: "登录附属账号",
            type: "callback",
            buttonText: "登录所有附属账号",
            callback: async () => {
                let subAccounts = this._getSubAccounts();
                if (subAccounts.length === 0) {
                    UI.showMessage("没有附属账号，请先添加");
                    return;
                }
                if (typeof UI !== 'undefined' && UI.showMessage) {
                    UI.showMessage('正在登录附属账号...');
                } else if (typeof APP !== 'undefined' && APP.toast) {
                    APP.toast('正在登录附属账号...');
                }
                let ok = 0;
                for (let i = 0; i < subAccounts.length; i++) {
                    let acc = subAccounts[i];
                    let salt = Math.floor(1000 + Math.random() * 9000);
                    let base64 = Convert.encodeBase64(Convert.encodeUtf8(`${acc.password}-${salt}`));
                    let res = await this._request(
                        "POST",
                        `${this.apiUrl}/api/v3/login`,
                        {
                            ...this._headersForToken(""),
                            "Content-Type": "application/x-www-form-urlencoded;charset=utf-8"
                        },
                        `username=${acc.username}&password=${base64}\n&salt=${salt}&authorization=Token+`
                    );
                    if (res.status === 200) {
                        let data = this._parseJsonSafe(res.body, "附属账号登录");
                        this.saveData(`account_token_${i + 1}`, data.results.token);
                        ok++;
                    }
                }
                const msg = `附属账号登录: ${ok}/${subAccounts.length} 成功`;
                if (typeof UI !== 'undefined' && UI.showMessage) {
                    UI.showMessage(msg);
                } else if (typeof APP !== 'undefined' && APP.toast) {
                    APP.toast(msg);
                } else {
                    alert(msg);
                }
            }
        }
    }

    // ========== 工具方法 ==========
    isAppVersionAfter(target) {
        let currentArr = String(APP.version || "0").split('.')
        let targetArr = String(target || "0").split('.')
        let len = Math.max(3, currentArr.length, targetArr.length)
        for (let i = 0; i < len; i++) {
            let a = parseInt(currentArr[i] || "0")
            let b = parseInt(targetArr[i] || "0")
            if (isNaN(a)) a = 0
            if (isNaN(b)) b = 0
            if (a !== b) return a > b
        }
        return true
    }

    async refreshSearchApi(force = false) {
        if (this._searchPromise) return this._searchPromise;
        if (!force && this._searchAt && Date.now() - this._searchAt < (this._searchValid ? 30 * 60000 : 30000)) {
            return this._searchValid;
        }
        this._searchAt = Date.now();
        let run = (async () => {
            const origins = ["https://www.copy4000.com", "https://www.copy5000.com", "https://www.copy20.com"];
            for (let origin of origins) {
                try {
                    let res = await fetch(origin + "/search", {
                        headers: {
                            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
                            "Accept": "text/html,application/xhtml+xml"
                        }
                    });
                    if (!res || Number(res.status) !== 200) continue;
                    let text = await res.text();
                    let match = String(text).match(/(?:const|let|var)\s+countApi\s*=\s*["'](\/api\/kb\/web\/[a-z0-9_/]+)["']/i);
                    if (match && match[1]) {
                        this._searchPath = match[1];
                        this._searchOrigin = origin;
                        this._searchValid = true;
                        CopyManga.searchApi = match[1];
                        return true;
                    }
                } catch (e) {}
            }
            this._searchOrigin = "https://www.copy4000.com";
            this._searchPath = CopyManga.searchApi;
            this._searchValid = false;
            return false;
        })();
        this._searchPromise = run;
        try {
            return await run;
        } finally {
            this._searchPromise = null;
        }
    }

    async refreshAppApi(force = false) {
        if (this._apiDiscoverPromise) return this._apiDiscoverPromise;
        if (!force) {
            try {
                let cachedHost = this.loadData("_api_discovered_host");
                let cachedAt = parseInt(this.loadData("_api_discovered_at")) || 0;
                if (cachedHost && /^[A-Za-z0-9.-]+$/.test(cachedHost) && Date.now() - cachedAt < 6 * 3600 * 1000) {
                    this._recommendedApiHosts = [cachedHost];
                    return true;
                }
            } catch (e) {}
        }

        let run = (async () => {
            const origins = ["https://api.copy-manga.com", "https://api.manga-copy.com"];
            for (let origin of origins) {
                try {
                    let headers = { ...this.headers };
                    delete headers.authorization;
                    let res = await fetch(origin + "/api/v3/system/network2?platform=3", { headers });
                    if (!res || Number(res.status) !== 200) continue;
                    let text = await res.text();
                    if (!this._isJsonBody(text)) continue;
                    let data = this._parseJsonSafe(text, "节点接口");
                    if (!data || !data.results || !Array.isArray(data.results.api)) continue;

                    let hosts = [];
                    for (let item of data.results.api) {
                        let host = Array.isArray(item) ? item[0] : item;
                        host = String(host || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
                        if (/^[A-Za-z0-9.-]+$/.test(host) && !hosts.includes(host)) hosts.push(host);
                    }
                    if (hosts.length === 0) continue;
                    this._recommendedApiHosts = hosts.slice(0, 3);
                    try {
                        this.saveData("_api_discovered_host", hosts[0]);
                        this.saveData("_api_discovered_at", Date.now().toString());
                    } catch (e) {}

                    // 只作为备用线路，不覆盖用户当前/默认的主节点；避免把慢线路写死成主节点
                    return true;
                } catch (e) {
                    // 尝试下一个发现地址
                }
            }
            return false;
        })();

        this._apiDiscoverPromise = run;
        try { return await run; } finally { this._apiDiscoverPromise = null; }
    }
}