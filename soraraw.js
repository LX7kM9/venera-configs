/** @type {import('./_venera_.js')} */

class SoraRawSource extends ComicSource {
    name = "SoraRaw"

    key = "soraraw"

    version = "1.1.0"

    minAppVersion = "1.6.0"

    url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/soraraw.js"

    baseUrl = "https://soraraw.net"

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "ja-JP,ja;q=0.9,en-US;q=0.8,en;q=0.7",
        "Referer": "https://soraraw.net/",
        "Upgrade-Insecure-Requests": "1",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "same-origin",
        "Sec-Fetch-User": "?1",
        "sec-ch-ua": '"Chromium";v="126", "Google Chrome";v="126", "Not-A.Brand";v="99"',
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": '"Windows"',
    }

    jsonHeaders = {
        ...this.headers,
        "Accept": "application/json, text/plain, */*",
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
    }

    // 降低 Cloudflare 触发频率：请求串行 + 间隔 + 结果缓存
    requestGap = 1200
    _lastRequestTime = 0
    _memoryCache = {}

    async throttle() {
        let gap = this.requestGap + Math.floor(Math.random() * 500)
        let now = Date.now()
        let wait = this._lastRequestTime > 0
            ? Math.max(0, this._lastRequestTime + gap - now)
            : 0
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
        this._lastRequestTime = Date.now()
    }

    async request(url, json = false) {
        await this.throttle()
        let res = await Network.get(url, json ? this.jsonHeaders : this.headers)
        if (res.status === 403 && /challenge-platform|Just a moment|安全確認|security check/i.test(res.body)) {
            // 触发验证后主动冷却，避免紧接着的请求继续触发
            this._lastRequestTime = Date.now() + 5000
            throw `CloudflareException: ${url}`
        }
        if (res.status !== 200) {
            throw new Error(`SoraRaw 请求失败：HTTP ${res.status}`)
        }
        return res
    }

    async cached(key, ttl, loader) {
        let memory = this._memoryCache[key]
        if (memory && Date.now() - memory.time < ttl) return memory.value
        let saved = this.loadData("cache_" + key)
        if (saved) {
            try {
                let entry = JSON.parse(saved)
                if (entry && entry.time && Date.now() - entry.time < ttl) {
                    this._memoryCache[key] = entry
                    return entry.value
                }
            } catch (e) {}
        }
        let value = await loader()
        let entry = { time: Date.now(), value: value }
        this._memoryCache[key] = entry
        this.saveData("cache_" + key, JSON.stringify(entry))
        return value
    }

    genreData = [
        ["日本漫画", "nippon-manga"],
        ["ファンタジー", "fantajii"],
        ["コメディ", "komedi"],
        ["ロマンス", "romansu"],
        ["アクション", "akushon"],
        ["ドラマ", "dorama"],
        ["青年", "seinen"],
        ["恋愛", "renai"],
        ["冒険", "bouken"],
        ["少年", "shounen"],
        ["日常", "nichijou"],
        ["フルカラー", "furu-karaa"],
        ["SMARTOON", "smartoon"],
        ["異世界", "isekai"],
        ["オリジナル", "orijinaru"],
        ["超自然", "choujizen"],
        ["ハーレム", "haaremu"],
        ["少女", "shoujo"],
        ["女性マンガ", "nu-xingmanga"],
        ["ラブコメ", "rabu-kome"],
        ["転生", "tensei"],
        ["ミステリー", "misuterii"],
        ["コミカライズ", "komikaraizu"],
        ["ホラー", "horaa"],
        ["歴史", "rekishi"],
        ["女性", "josei"],
        ["心理", "shinri"],
        ["完結", "kanketsu"],
        ["学園", "gakuen"],
        ["現代", "gendai"],
        ["成熟", "seijuku"],
        ["スポーツ", "supootsu"],
        ["胸キュン", "mune-kyun"],
        ["王様・貴族", "ousama-kizoku"],
        ["復讐", "fukushuu"],
        ["異能力", "i-nouryoku"],
        ["ギャグ・コメディ", "gyagu-komedei"],
        ["溺愛", "dekiai"],
        ["片思い", "kataomoi"],
        ["女主人公", "jo-shujinkou"],
        ["ラブストーリー", "rabusutoorii"],
        ["ほのぼの", "honobono"],
        ["魔法", "mahou"],
        ["百合", "yuri"],
        ["結婚", "kekkon"],
        ["人外", "jingai"],
        ["高校生", "koukousei"],
        ["友情・仲間", "yuujou-nakama"],
        ["死に戻り", "shi-ni-modori"],
        ["悲劇", "higeki"],
        ["ヒューマンドラマ", "hyuuman-dorama"],
        ["幼馴染", "osananajimi"],
        ["悪役令嬢", "akuyaku-reijou"],
        ["ミステリー・サスペンス", "misuterii-sasupensu"],
        ["グルメ", "gurume"],
        ["切ない", "setsunai"],
        ["シリアス", "shiriasu"],
        ["初恋", "hatsukoi"],
        ["BL", "bl"],
        ["TL", "tl"],
    ]

    get genreMap() {
        let result = {}
        for (let item of this.genreData) result[item[0]] = item[1]
        return result
    }

    async getDocument(url) {
        let res = await this.request(url, false)
        return new HtmlDocument(res.body)
    }

    async getJson(url, cacheKey, ttl = 10 * 60 * 1000) {
        let key = cacheKey || url
        return this.cached(key, ttl, async () => {
            let res = await this.request(url, true)
            return JSON.parse(res.body)
        })
    }

    absoluteUrl(url) {
        if (!url) return ""
        if (url.startsWith("//")) return `https:${url}`
        if (url.startsWith("/")) return this.baseUrl + url
        return url
    }

    imageUrl(element) {
        if (!element) return ""
        let url = element.attributes["data-src"] || element.attributes["src"] || ""
        if (url.startsWith("/_next/image")) {
            let match = url.match(/[?&]url=([^&]+)/)
            if (match) url = decodeURIComponent(match[1])
        }
        return this.absoluteUrl(url)
    }

    isAdUrl(url) {
        return /doubleclick|googlesyndication|google-analytics|adservice|advert|sponsor|banner|\/ads?[\/_]/i.test(url)
    }

    nextData(doc) {
        let script = doc.querySelector("script#__NEXT_DATA__")?.text
        if (!script) return null
        try {
            return JSON.parse(script)
        } catch (e) {
            return null
        }
    }

    findComicList(value) {
        if (!value || typeof value !== "object") return []
        if (Array.isArray(value)) {
            if (value.length > 0 && value.every((item) => item?.slug && (item.name || item.title))) {
                return value
            }
            let best = []
            for (let child of value) {
                let result = this.findComicList(child)
                if (result.length > best.length) best = result
            }
            return best
        }
        let best = []
        for (let key of Object.keys(value)) {
            let result = this.findComicList(value[key])
            if (result.length > best.length) best = result
        }
        return best
    }

    findTotalPage(value) {
        if (!value || typeof value !== "object") return 0
        if (!Array.isArray(value)) {
            let total = parseInt(value.total_page || value.totalPage || 0)
            if (total > 0) return total
        }
        for (let key of Object.keys(value)) {
            let total = this.findTotalPage(value[key])
            if (total > 0) return total
        }
        return 0
    }

    parseComics(doc) {
        let comics = []
        let seen = new Set()
        let cards = [...doc.querySelectorAll("a.manga-grid-card")]
        if (cards.length === 0) cards = doc.querySelectorAll("a[href^='/manga/']")
        for (let card of cards) {
            let href = card.attributes["href"] || ""
            if (!href.startsWith("/manga/") || seen.has(href)) continue
            let image = card.querySelector("img")
            let title = ""
            for (let selector of ["h3", "h2", "[class*='line-clamp']"]) {
                title = card.querySelector(selector)?.text.trim() || ""
                if (title) break
            }
            if (!title) {
                title = (image?.attributes["alt"] || "").replace(/\s*raw｜Soraraw\s*$/i, "").trim()
            }
            if (!title) continue
            seen.add(href)
            let spans = card.querySelectorAll("p span")
            comics.push(new Comic({
                id: href,
                title: title,
                subTitle: spans.length > 0 ? spans[0].text.trim() : "",
                cover: this.imageUrl(image),
                tags: [],
                description: "",
            }))
        }
        if (comics.length === 0) {
            return this.parseComicList(this.findComicList(this.nextData(doc)))
        }
        return comics
    }

    parseComicList(list) {
        let comics = []
        let seen = new Set()
        for (let item of list) {
            if (!item.slug || seen.has(item.slug)) continue
            seen.add(item.slug)
            let image = item.image || item.thumbnail || ""
            if (image && !image.startsWith("http")) image = `https://i.mangaraw.lat/${image}`
            comics.push(new Comic({
                id: `/manga/${item.slug}`,
                title: item.name || item.title,
                subTitle: "",
                cover: image,
                tags: [],
                description: "",
            }))
        }
        return comics
    }

    parseMaxPage(doc, currentPage) {
        let maxPage = Math.max(currentPage, this.findTotalPage(this.nextData(doc)))
        for (let item of doc.querySelectorAll(".ant-pagination-item")) {
            let value = parseInt(item.text.trim())
            if (!isNaN(value)) maxPage = Math.max(maxPage, value)
        }
        for (let link of doc.querySelectorAll("[href]")) {
            let href = link.attributes["href"] || ""
            let match = href.match(/[?&]page=(\d+)/) || href.match(/\/page\/(\d+)/)
            let value = match?.[1]
            if (value) maxPage = Math.max(maxPage, parseInt(value))
        }
        return maxPage
    }

    explore = [
        {
            title: this.name + "-毎日更新",
            type: "singlePageWithMultiPart",
            load: async () => {
                let daily = await this.getJson(`${this.baseUrl}/daily/friday.json`, "daily_friday", 10 * 60 * 1000)
                return {
                    "毎日更新": this.parseComicList(daily.mangas || []),
                }
            },
        },
        {
            title: this.name + "-トレンド",
            type: "singlePageWithMultiPart",
            load: async () => {
                let rankings = [
                    ["今週", "last7Days"],
                    ["今月", "last30Days"],
                    ["急上昇", "rising"],
                    ["殿堂入り", "lifetime"],
                ]
                let result = {}
                // 顺序请求并缓存，避免同一时间并发 4 个请求触发 Cloudflare
                for (let item of rankings) {
                    let data = await this.getJson(`${this.baseUrl}/top/${item[1]}.json`, "top_" + item[1], 10 * 60 * 1000)
                    result[item[0]] = this.parseComicList(data.mangas || [])
                }
                return result
            },
        },
    ]

    category = {
        title: "SoraRaw",
        parts: [
            {
                name: "ジャンル",
                type: "fixed",
                categories: this.genreData.map((item) => item[0]),
                categoryParams: this.genreData.map((item) => item[1]),
                itemType: "category",
            },
        ],
        enableRankingPage: false,
    }

    categoryComics = {
        load: async (category, param, options, page) => {
            let slug = param || this.genreMap[category]
            if (!slug) throw new Error(`未知分类：${category}`)
            let url = page > 1
                ? `${this.baseUrl}/genre/${encodeURIComponent(slug)}/page/${page}`
                : `${this.baseUrl}/genre/${encodeURIComponent(slug)}`
            let doc = await this.getDocument(url)
            return {
                comics: this.parseComics(doc),
                maxPage: this.parseMaxPage(doc, page),
            }
        },
    }

    search = {
        load: async (keyword, options, page) => {
            let url = `${this.baseUrl}/search?q=${encodeURIComponent(keyword)}&page=${page}`
            let doc = await this.getDocument(url)
            return {
                comics: this.parseComics(doc),
                maxPage: this.parseMaxPage(doc, page),
            }
        },
        enableTagsSuggestions: false,
    }

    firstText(doc, selectors) {
        for (let selector of selectors) {
            let text = doc.querySelector(selector)?.text.trim()
            if (text) return text
        }
        return ""
    }

    decodeBase64Url(value) {
        let base64 = value.replace(/-/g, "+").replace(/_/g, "/")
        base64 += "=".repeat((4 - base64.length % 4) % 4)
        let decoded = Convert.decodeBase64(base64)
        if (!decoded) throw new Error("SoraRaw 数据解码失败")
        // Venera 的 Convert 返回 ArrayBuffer，这里统一转成 Uint8Array 才能 for...of / map
        return new Uint8Array(decoded)
    }

    xorBytes(data, key) {
        let bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
        let keyBytes = key instanceof Uint8Array ? key : new Uint8Array(key)
        return bytes.map((value, index) => value ^ keyBytes[index % keyBytes.length])
    }

    toArrayBuffer(bytes) {
        return (bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).buffer
    }

    decryptApiDomain(value) {
        let key = "202508055d0db38bae2e86cc41649f90"
        let salt = value.substring(0, 8)
        let data = this.decodeBase64Url(value.substring(8))
        let state = 2166136261
        for (let char of key + salt) {
            state ^= char.charCodeAt(0)
            state = (state + ((state << 1) + (state << 4) + (state << 7) + (state << 8) + (state << 24))) >>> 0
        }
        let output = []
        for (let byte of data) {
            state = (state ^ (state << 13)) >>> 0
            state = (state ^ (state >>> 17)) >>> 0
            state = (state ^ (state << 5)) >>> 0
            output.push(byte ^ (state & 0xff))
        }
        return Convert.decodeUtf8(this.toArrayBuffer(output))
    }

    aes256CtrDecrypt(input, keyHex) {
        let sboxHex = "637c777bf26b6fc53001672bfed7ab76ca82c97dfa5947f0add4a2af9ca472c0b7fd9326363ff7cc34a5e5f171d8311504c723c31896059a071280e2eb27b27509832c1a1b6e5aa0523bd6b329e32f8453d100ed20fcb15b6acbbe394a4c58cfd0efaafb434d338545f9027f503c9fa851a3408f929d38f5bcb6da2110fff3d2cd0c13ec5f974417c4a77e3d645d197360814fdc222a908846eeb814de5e0bdbe0323a0a4906245cc2d3ac629195e479e7c8376d8dd54ea96c56f4ea657aae08ba78252e1ca6b4c6e8dd741f4bbd8b8a703eb5664803f60e613557b986c11d9ee1f8981169d98e949b1e87e9ce5528df8ca1890dbfe6426841992d0fb054bb16"
        let sbox = Array.from({length: 256}, (_, i) => parseInt(sboxHex.substr(i * 2, 2), 16))
        let key = Array.from({length: 32}, (_, i) => parseInt(keyHex.substr(i * 2, 2), 16))
        let words = Array.from({length: 8}, (_, i) => key.slice(i * 4, i * 4 + 4))
        let rcon = 1
        let xtime = (x) => ((x << 1) ^ ((x & 0x80) ? 0x11b : 0)) & 0xff
        for (let i = 8; i < 60; i++) {
            let temp = words[i - 1].slice()
            if (i % 8 === 0) {
                temp = temp.slice(1).concat(temp[0]).map((x) => sbox[x])
                temp[0] ^= rcon
                rcon = xtime(rcon)
            } else if (i % 8 === 4) {
                temp = temp.map((x) => sbox[x])
            }
            words[i] = words[i - 8].map((x, j) => x ^ temp[j])
        }
        let encrypt = (input) => {
            let state = input.slice()
            let addKey = (round) => {
                for (let col = 0; col < 4; col++) {
                    for (let row = 0; row < 4; row++) {
                        state[col * 4 + row] ^= words[round * 4 + col][row]
                    }
                }
            }
            addKey(0)
            for (let round = 1; round <= 14; round++) {
                state = state.map((x) => sbox[x])
                let shifted = state.slice()
                for (let row = 1; row < 4; row++) {
                    for (let col = 0; col < 4; col++) {
                        shifted[col * 4 + row] = state[((col + row) % 4) * 4 + row]
                    }
                }
                state = shifted
                if (round !== 14) {
                    for (let col = 0; col < 4; col++) {
                        let i = col * 4
                        let a = state[i], b = state[i + 1], c = state[i + 2], d = state[i + 3]
                        state[i] = xtime(a) ^ (xtime(b) ^ b) ^ c ^ d
                        state[i + 1] = a ^ xtime(b) ^ (xtime(c) ^ c) ^ d
                        state[i + 2] = a ^ b ^ xtime(c) ^ (xtime(d) ^ d)
                        state[i + 3] = (xtime(a) ^ a) ^ b ^ c ^ xtime(d)
                    }
                }
                addKey(round)
            }
            return state
        }
        let counter = input.slice(0, 16)
        let output = []
        for (let offset = 16; offset < input.length; offset += 16) {
            let stream = encrypt(counter)
            for (let i = 0; i < 16 && offset + i < input.length; i++) {
                output.push(input[offset + i] ^ stream[i])
            }
            for (let i = 15; i >= 0; i--) {
                counter[i] = (counter[i] + 1) & 0xff
                if (counter[i] !== 0) break
            }
        }
        return output
    }

    decryptImagePath(value, uuid) {
        let fixedKey = new Uint8Array(Convert.encodeUtf8("202508055d0db38bae2e86cc41649f90"))
        let data = this.xorBytes(this.decodeBase64Url(value), fixedKey)
        return Convert.decodeUtf8(this.toArrayBuffer(this.aes256CtrDecrypt(data, uuid)))
    }

    buildUnscrambleScript(chapterId) {
        return `
function modifyImage(image) {
    let chapterId = ${JSON.stringify(String(chapterId))}
    let blockSize = 8
    let salt = "6a0248ad1ca4208275aed64d336e81595ecb149422a8e621f70e23b9f01b9c1c"
    let sha256 = (text) => {
        let constants = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]
        let hash = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]
        let rotate = (value, bits) => (value >>> bits) | (value << (32 - bits))
        let bytes = Array.from({length: text.length}, (_, i) => text.charCodeAt(i) & 0xff)
        let bitLength = bytes.length * 8
        bytes.push(0x80)
        while (bytes.length % 64 !== 56) bytes.push(0)
        for (let i = 7; i >= 0; i--) bytes.push(Math.floor(bitLength / Math.pow(2, i * 8)) & 0xff)
        for (let offset = 0; offset < bytes.length; offset += 64) {
            let words = new Array(64)
            for (let i = 0; i < 16; i++) {
                let at = offset + i * 4
                words[i] = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0
            }
            for (let i = 16; i < 64; i++) {
                let x = words[i - 15], y = words[i - 2]
                let s0 = rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3)
                let s1 = rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10)
                words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0
            }
            let a = hash[0], b = hash[1], c = hash[2], d = hash[3]
            let e = hash[4], f = hash[5], g = hash[6], h = hash[7]
            for (let i = 0; i < 64; i++) {
                let s1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)
                let temp1 = (h + s1 + ((e & f) ^ (~e & g)) + constants[i] + words[i]) >>> 0
                let s0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)
                let temp2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0
                h = g
                g = f
                f = e
                e = (d + temp1) >>> 0
                d = c
                c = b
                b = a
                a = (temp1 + temp2) >>> 0
            }
            hash = hash.map((value, i) => (value + [a,b,c,d,e,f,g,h][i]) >>> 0)
        }
        let result = []
        for (let value of hash) {
            for (let shift of [24,16,8,0]) result.push((value >>> shift) & 0xff)
        }
        return result
    }
    let firstHashBytes = sha256(chapterId + salt)
    let firstHash = firstHashBytes.map((byte) => byte.toString(16).padStart(2, "0")).join("")
    let seedHash = sha256(firstHash + ":nxn:" + blockSize + ":" + image.width + "x" + image.height)
    let randomState = ((seedHash[0] << 24) | (seedHash[1] << 16) | (seedHash[2] << 8) | seedHash[3]) >>> 0
    let random = () => {
        randomState = (randomState + 0x6D2B79F5) >>> 0
        let t = randomState
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    let columnWidths = Array.from({length: blockSize}, (_, i) => Math.floor(image.width / blockSize) + (i < image.width % blockSize ? 1 : 0))
    let rowHeights = Array.from({length: blockSize}, (_, i) => Math.floor(image.height / blockSize) + (i < image.height % blockSize ? 1 : 0))
    let tiles = []
    let tileY = 0
    for (let row = 0; row < blockSize; row++) {
        let tileX = 0
        for (let col = 0; col < blockSize; col++) {
            tiles.push({x: tileX, y: tileY, w: columnWidths[col], h: rowHeights[row]})
            tileX += columnWidths[col]
        }
        tileY += rowHeights[row]
    }
    let groups = []
    let groupLookup = Object.create(null)
    for (let i = 0; i < tiles.length; i++) {
        let tile = tiles[i]
        let groupKey = tile.w + "x" + tile.h
        if (groupLookup[groupKey] === undefined) {
            groupLookup[groupKey] = groups.length
            groups.push({w: tile.w, h: tile.h, indices: []})
        }
        groups[groupLookup[groupKey]].indices.push(i)
    }
    let mapping = new Array(tiles.length)
    let rotations = new Array(tiles.length)
    for (let group of groups) {
        let count = group.indices.length
        let permutation = Array.from({length: count}, (_, i) => i)
        for (let i = count; i > 1; i--) {
            let j = Math.floor(random() * i)
            let temp = permutation[i - 1]
            permutation[i - 1] = permutation[j]
            permutation[j] = temp
        }
        for (let i = 0; i < count; i++) {
            let sourceIndex = group.indices[permutation[i]]
            let destinationIndex = group.indices[i]
            mapping[destinationIndex] = sourceIndex
            rotations[destinationIndex] = group.w === group.h ? Math.floor(random() * 4) : (random() < 0.5 ? 0 : 2)
        }
    }
    let unscrambled = Image.empty(image.width, image.height)
    for (let i = 0; i < tiles.length; i++) {
        let destination = tiles[i]
        let source = tiles[mapping[i]]
        let tileImage = image.copyRange(source.x, source.y, source.w, source.h)
        let rotation = rotations[i]
        let turns = rotation === 1 ? 3 : rotation === 2 ? 2 : rotation === 3 ? 1 : 0
        for (let turn = 0; turn < turns; turn++) tileImage = tileImage.copyAndRotate90()
        unscrambled.fillImageAt(destination.x, destination.y, tileImage)
    }
    return unscrambled
}`
    }

    comic = {
        loadInfo: async (id) => {
            let url = this.absoluteUrl(id)
            let doc = await this.getDocument(url)
            let manga = this.nextData(doc)?.props?.pageProps?.data?.manga
            if (manga) {
                let tags = {}
                if (manga.genres?.length) {
                    tags["Genres"] = manga.genres.map((genre) => genre.name)
                }
                // 站点数据默认最新章在前，反转为从第 1 话到最新话
                let chapters = {}
                for (let chapter of [...(manga.chapters || [])].reverse()) {
                    let path = chapter.path_ja || chapter.path
                    if (!path) continue
                    let chapterId = `/manga/${manga.slug}/${chapter.name}話`
                    let title = chapter.title ? `${chapter.name}話 - ${chapter.title}` : `${chapter.name}話`
                    chapters[chapterId] = title
                }
                if (Object.keys(chapters).length === 0) throw new Error("未找到章节列表")
                let cover = manga.image || ""
                if (cover && !cover.startsWith("http")) cover = `https://i.mangaraw.lat/${cover}`
                return new ComicDetails({
                    title: manga.name,
                    subtitle: manga.author || "",
                    cover: cover,
                    description: manga.content || manga.description || "",
                    tags: tags,
                    chapters: chapters,
                    updateTime: manga.updated_at,
                    url: url,
                })
            }
            let title = this.firstText(doc, ["h1", ".manga-title", ".entry-title"])
            let description = this.firstText(doc, [
                ".manga-description",
                "#manga-description",
                ".description",
                ".summary",
            ])
            let cover = ""
            for (let selector of [".manga-detail-cover img", ".manga-cover img", "img[alt*='raw｜Soraraw']"]) {
                cover = this.imageUrl(doc.querySelector(selector))
                if (cover) break
            }

            let genres = []
            let genreSet = new Set()
            for (let link of doc.querySelectorAll("a[href^='/genre/']")) {
                let name = link.text.trim()
                if (name && !genreSet.has(name)) {
                    genreSet.add(name)
                    genres.push(name)
                }
            }
            let tags = {}
            if (genres.length) tags["Genres"] = genres

            // 页面上的章节通常也是最新在前，收集后反转为正序
            let chapterEntries = []
            let chapterSeen = new Set()
            for (let link of doc.querySelectorAll("a[href]")) {
                let href = link.attributes["href"] || ""
                let text = link.text.trim()
                let isChapter = href.includes("/chapter/") ||
                    (href.startsWith("/manga/") && href !== id && /(?:第\s*)?\d+(?:\.\d+)?\s*話/.test(text))
                if (isChapter && text && !chapterSeen.has(href)) {
                    chapterSeen.add(href)
                    chapterEntries.push([href, text])
                }
            }
            chapterEntries.reverse()
            let chapters = {}
            for (let entry of chapterEntries) chapters[entry[0]] = entry[1]
            if (Object.keys(chapters).length === 0) throw new Error("未找到章节列表")

            return new ComicDetails({
                title: title,
                subtitle: "",
                cover: cover,
                description: description,
                tags: tags,
                chapters: chapters,
                url: url,
            })
        },

        loadEp: async (comicId, epId) => {
            let chapterUrl = this.absoluteUrl(epId)
            let doc = await this.getDocument(chapterUrl)
            let chapter = this.nextData(doc)?.props?.pageProps?.data?.chapter
            if (!chapter?.id || !chapter?.manga?.id || !chapter?.uuid) {
                throw new Error("未找到章节数据")
            }

            let config = await this.getJson(`${this.baseUrl}/config.json`, "config", 30 * 60 * 1000)
            let apiDomain = this.decryptApiDomain(config.d)
            let apiUrl = `${apiDomain}/${chapter.manga.id}/${chapter.id}.json`
            if (chapter.updated_at) apiUrl += `?t=${new Date(chapter.updated_at).getTime()}`

            let payload = await this.getJson(apiUrl, "chapter_" + chapter.id, 10 * 60 * 1000)
            let xorKey = new Uint8Array(Convert.encodeUtf8("/fuCkYou!!!"))
            let decrypted = this.xorBytes(this.decodeBase64Url(payload.d), xorKey)
            let list = JSON.parse(Convert.decodeUtf8(this.toArrayBuffer(decrypted)).replace(/^\uFEFF/, "").replace(/\0/g, "").trim())
            list.sort((a, b) => a.order - b.order)

            let images = []
            let server = chapter._b || `https://lh${Number(chapter.id) % 4 + 1}.rawcontent.top`
            for (let item of list) {
                if (!item.b) continue
                let path = this.decryptImagePath(item.b, chapter.uuid)
                let url = `${server}/${path}`
                if (chapter.mode === "canva2") url += `#soraraw-canva2-${chapter.id}`
                images.push(url)
            }
            if (!images.length) throw new Error("未找到章节图片")
            return { images: images }
        },

        onImageLoad: (url) => {
            let result = {
                headers: {
                    "User-Agent": this.headers["User-Agent"],
                    "Accept": "image/webp,image/apng,image/*,*/*;q=0.8",
                },
            }
            let match = url.match(/#soraraw-canva2-(\d+)$/)
            if (match) result.modifyImage = this.buildUnscrambleScript(match[1])
            return result
        },

        onThumbnailLoad: (url) => {
            return { headers: this.headers }
        },

        onClickTag: (namespace, tag) => {
            let slug = this.genreMap[tag]
            if (namespace === "Genres" && slug) {
                return { action: "category", keyword: tag, param: slug }
            }
            return { action: "search", keyword: tag, param: null }
        },

        link: {
            domains: ["soraraw.net", "www.soraraw.net", "soraraw.com", "www.soraraw.com"],
            linkToId: (url) => {
                const match = String(url || "").match(/\/manga\/([^/?#]+)/)
                return match ? `/manga/${match[1]}` : null
            },
        },
        idMatch: "^(?:https?://[^/]+)?/manga/[^?#]+$",

        enableTagsTranslate: false,
    }
}