/** @type {import('./_venera_.js')} */
class Lanraragi extends ComicSource {
    name = "Lanraragi"
    key = "lanraragi"
    version = "1.3.1"   // 支持 Tankoubon；修复分页页数、分类标题与分类查询
    minAppVersion = "1.4.0"
    url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/lanraragi.js"

    settings = {
        api: { title: "API", type: "input", default: "http://lrr.tvc-16.science" },
        apiKey: { title: "APIKEY", type: "input", default: "" }
    }

    get baseUrl() { 
        const api = this.loadSetting('api') || this.settings.api.default
        return api.replace(/\/$/, '')
    }

    get headers() {
        const raw = this.loadSetting('apiKey')
        const headers = {}
        if (raw) {
            headers.Authorization = "Bearer " + Convert.encodeBase64(Convert.encodeUtf8(raw))
        }
        return headers
    }

    account = {
      loginWithCookies: {
        fields: ["apiKey"],
        validate: function(cookies) {
          var provided = (cookies && cookies.length > 0) ? cookies[0] : '';
          if (provided && provided.length > 0) {
            return true;
          }
          return false;
        }
      },
      logout: function() {
        this.deleteData("account");
      }
    }

    _serverPageSize() {
        const base = this._base()
        const cachedBase = String(this.loadData('archives_per_page_base') || '')
        if (cachedBase !== base) return 0
        return Number(this.loadData('archives_per_page') || 0)
    }

    _getStart(key, page) {
        if (page === 1) {
            this.saveData(key, 0)
            return 0
        }
        // 服务端每页数量以 /api/info 的 archives_per_page 为准；
        // 不能用“上一页返回了几条”当页大小，否则最后一页变短时
        // maxPage 会被算得越来越大，出现一页只有一个项目。
        const serverSize = this._serverPageSize()
        const size = serverSize > 0 ? serverSize : Number(this.loadData('page_size_' + key) || 0)
        if (size > 0) return (page - 1) * size
        return Number(this.loadData(key) || 0)
    }

    _getPageSize(key, page, returned, total) {
        const serverSize = this._serverPageSize()
        if (serverSize > 0) return serverSize
        const sizeKey = 'page_size_' + key
        if (page === 1) {
            let size = Number(returned) || 0
            if (size <= 0) size = Number(total) > 0 ? Number(total) : 1
            this.saveData(sizeKey, size)
            return size
        }
        const saved = Number(this.loadData(sizeKey) || 0)
        if (saved > 0) return saved
        return returned > 0 ? returned : 1
    }

    _updateStart(key, returned) {
        const cur = Number(this.loadData(key) || 0)
        this.saveData(key, cur + (returned || 0))
    }

    _toStarsFromValue(v) {
        if (v === null || v === undefined) return null
        const s = String(v).trim()
        if (s.length === 0) return null
        if (s.includes('⭐') || s.includes('★')) {
            const count = (s.match(/⭐/g) || s.match(/★/g) || []).length
            if (count >= 0) return Math.max(0, Math.min(5, count))
        }
        if (s.includes('/')) {
            const parts = s.split('/')
            const num = parseFloat(parts[0])
            const den = parseFloat(parts[1]) || 10
            if (!isNaN(num) && !isNaN(den) && den > 0) {
                const scaled = (num / den) * 5
                return Math.round(scaled * 2) / 2
            }
        }
        if (s.includes('%')) {
            const num = parseFloat(s.replace('%', ''))
            if (!isNaN(num)) {
                const scaled = (num / 100) * 5
                return Math.round(scaled * 2) / 2
            }
        }
        const n = parseFloat(s)
        if (isNaN(n)) return null
        if (n > 5) {
            const scaled = n / 2
            return Math.round(scaled * 2) / 2
        }
        return Math.round(n * 2) / 2
    }

    _extractRatingFromTags(tags) {
        if (!tags) return null
        let arr = []
        if (Array.isArray(tags)) {
            arr = tags
        } else {
            arr = String(tags).split(',').map(t => t.trim()).filter(Boolean)
        }
        for (const t of arr) {
            if (typeof t !== 'string') continue
            const low = t.toLowerCase()
            if (low.startsWith('rating:')) {
                const raw = t.slice('rating:'.length).trim()
                if (raw.includes('⭐') || raw.includes('★')) {
                    const count = (raw.match(/⭐/g) || raw.match(/★/g) || []).length
                    return String(count)
                }
                return raw
            }
        }
        return null
    }

    _tagsToArray(tags) {
        if (!tags) return []
        if (Array.isArray(tags)) return tags.map(t => String(t).trim()).filter(Boolean)
        return String(tags).split(',').map(t => t.trim()).filter(Boolean)
    }

    _cleanListTags(tags) {
        const arr = this._tagsToArray(tags)
        const out = []
        for (let t of arr) {
            if (typeof t !== 'string') continue
            const lt = t.toLowerCase()
            if (lt.startsWith('rating:')) continue
            if (lt.startsWith('date_added:')) continue
            if (t.includes('://')) continue
            if (lt.startsWith('source:')) continue
            out.push(t)
        }
        return out
    }

    // ===== Tankoubon（TANK_xxx）支持 =====
    // Lanraragi 的搜索在 groupby_tanks=true 时会把多个档案合并成一个
    // 虚拟条目，arcid 形如 TANK_1783977104。这类 id 不能用于
    // /api/archives/<id>/... 接口（服务端会返回 400 String is too short），
    // 必须改用 /api/tankoubons/<id>/... 接口，并逐个成员档案拼装页面。

    _isTankId(id) {
        return typeof id === 'string' && id.indexOf('TANK_') === 0
    }

    _base() {
        let b = (this.baseUrl || '').replace(/\/$/, '')
        if (!/^https?:\/\//i.test(b)) b = 'http://' + b
        return b
    }

    _coverUrl(id) {
        const base = this._base()
        if (this._isTankId(id)) {
            return `${base}/api/tankoubons/${encodeURIComponent(id)}/thumbnail`
        }
        return `${base}/api/archives/${encodeURIComponent(id)}/thumbnail`
    }

    async _getJson(url) {
        const res = await Network.get(url, this.headers)
        if (res.status !== 200) throw `Invalid status code: ${res.status}`
        try {
            return JSON.parse(res.body)
        } catch (_) {
            throw 'Invalid response body'
        }
    }

    // 读取服务端每页数量（archives_per_page），用于正确计算分页。
    async _ensureServerInfo() {
        const cached = this._serverPageSize()
        if (cached > 0) return cached
        try {
            const info = await this._getJson(`${this._base()}/api/info`)
            const per = Number(info.archives_per_page)
            if (per > 0) {
                this.saveData('archives_per_page_base', this._base())
                this.saveData('archives_per_page', per)
                return per
            }
        } catch (_) {}
        return 0
    }

    // 返回 tankoubon 的完整信息（result 里含 archives / full_data）
    async _getTankFull(id) {
        const base = this._base()
        const data = await this._getJson(`${base}/api/tankoubons/${encodeURIComponent(id)}/full`)
        return (data && (data.result || data)) || {}
    }

    // 递归展开 tankoubon，按阅读顺序返回成员档案的 metadata 数组
    async _collectTankArchives(id, seen, preloaded) {
        if (!seen) seen = []
        if (seen.indexOf(id) >= 0) return []
        seen.push(id)
        const result = preloaded || await this._getTankFull(id)
        const list = Array.isArray(result.archives) ? result.archives : []
        const full = Array.isArray(result.full_data) ? result.full_data : []
        const byId = {}
        for (const a of full) {
            if (a && a.arcid) byId[String(a.arcid)] = a
        }
        const out = []
        for (const raw of list) {
            const aid = String(raw)
            if (this._isTankId(aid)) {
                const nested = await this._collectTankArchives(aid, seen)
                for (const n of nested) out.push(n)
            } else {
                out.push(byId[aid] || { arcid: aid })
            }
        }
        // 少数服务端版本不返回 archives 顺序，退化为 full_data 顺序
        if (out.length === 0) {
            for (const a of full) {
                if (a && a.arcid) out.push(a)
            }
        }
        return out
    }

    _resolvePageUrl(page) {
        const s = String(page || '')
        if (!s) return null
        if (/^https?:\/\//i.test(s)) return s
        let p = s
        if (p.indexOf('./') === 0) p = p.slice(1)
        if (p.charAt(0) !== '/') p = '/' + p
        return `${this._base()}${p}`
    }

    async init() {
        try { await this._ensureServerInfo() } catch (_) {}
        try {
            const url = `${this._base()}/api/categories`
            const res = await Network.get(url, this.headers)
            if (res.status !== 200) { this.saveData('categories', []); return }
            let data = []
            try { data = JSON.parse(res.body) } catch (_) { data = [] }
            if (!Array.isArray(data)) data = []
            this.saveData('categories', data)
            this.saveData('categories_ts', Date.now())
            if (Array.isArray(data)) {
                const favorites = Array.isArray(data)
                    ? data.filter(c => c && (c.search === "" || c.search === null || typeof c.search === 'undefined'))
                    : []
                this.saveData('favorites', favorites)
                this.saveData('favorites_ts', Date.now())
            } else {
                this.saveData('favorites', [])
            }
        } catch (_) { this.saveData('categories', []) }
    }

    explore = [
        { title: "Lanraragi", type: "multiPageComicList", load: async (page = 1) => {
            const base = this._base()
            const exploreKey = 'explore_start'
            await this._ensureServerInfo()
            let start = this._getStart(exploreKey, page)
            const qp = []
            const add = (k, v) => qp.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
            add('sortby', 'date_added')
            add('order', 'desc')
            add('start', String(start))
            const url = `${base}/api/search?${qp.join('&')}`
            const res = await Network.get(url, this.headers)
            if (res.status !== 200) throw `Invalid status code: ${res.status}`
            const data = JSON.parse(res.body)
            const list = Array.isArray(data.data) ? data.data : []
            const parseComic = (item) => {
                const cover = this._coverUrl(item.arcid)
                const tagRating = this._extractRatingFromTags(item.tags)
                const stars = this._toStarsFromValue(tagRating ?? null)
                return new Comic({ id: item.arcid, title: item.title || item.filename || item.arcid, subTitle: '', cover, tags: this._cleanListTags(item.tags), description: '页数: ' + (item.pagecount || '') + ' | 新: ' + (item.isnew || '') + ' | 扩展: ' + (item.extension || ''), stars })
            }
            const returned = list.length
            this._updateStart(exploreKey, returned)
            const total = (typeof data.recordsFiltered === 'number' && data.recordsFiltered >= 0)
                ? data.recordsFiltered
                : (start + returned)
            const perPage = this._getPageSize(exploreKey, page, returned, total)
            const maxPage = Math.max(1, Math.ceil(total / perPage))
            return { comics: list.map(parseComic), maxPage }
        }}
    ]

    category = {
        title: "Lanraragi",
        parts: [ { name: "ALL", type: "dynamic", loader: () => {
            const data = this.loadData('categories')
            if (!Array.isArray(data) || data.length === 0) throw 'Please check your API settings or categories.'
            const items = []
            for (const cat of data) {
                if (!cat) continue
                const id = cat.id ?? cat._id ?? cat.name
                const label = cat.name ?? String(id)
                try { items.push({ label, target: new PageJumpTarget({ page: 'category', attributes: { category: label, param: id } }) }) }
                catch (_) { items.push({ label, target: { page: 'category', attributes: { category: label, param: id } } }) }
            }
            return items
        } } ],
        enableRankingPage: false,
    }

    categoryComics = {
        load: async (category, param, options, page) => {
            const base = this._base()
            const catId = param || category
            const key = 'category_start_' + String(catId || '')
            await this._ensureServerInfo()
            let start = this._getStart(key, page)
            const qp = []
            const add = (k, v) => qp.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
            add('category', catId || '')
            add('sortby', 'date_added')
            add('order', 'desc')
            add('start', String(start))
            const url = `${base}/api/search?${qp.join('&')}`
            const res = await Network.get(url, this.headers)
            if (res.status !== 200) throw `Invalid status code: ${res.status}`
            const data = JSON.parse(res.body)
            const list = Array.isArray(data.data) ? data.data : []
            const comics = list.map(item => {
                const cover = this._coverUrl(item.arcid)
                const tags = this._cleanListTags(item.tags)
                const tagRating = this._extractRatingFromTags(item.tags)
                const stars = this._toStarsFromValue(tagRating ?? null)
                return new Comic({
                    id: item.arcid,
                    title: item.title || item.filename || item.arcid,
                    subTitle: '',
                    cover,
                    tags,
                    description: '页数: ' + (item.pagecount || '') + ' | 新: ' + (item.isnew || '') + ' | 扩展: ' + (item.extension || ''),
                    stars
                })
            })
            const returned = list.length
            this._updateStart(key, returned)
            const total = typeof data.recordsFiltered === 'number' && data.recordsFiltered >= 0
                ? data.recordsFiltered
                : (start + returned)
            const perPage = this._getPageSize(key, page, returned, total)
            const maxPage = Math.max(1, Math.ceil(total / perPage))
            return { comics, maxPage }
        }
    }

    search = {
        load: async (keyword, options, page = 1) => {
            const base = this._base()
            await this._ensureServerInfo()

            const qp = []
            const add = (k, v) => qp.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
            const pick = (key, def) => {
                let v = options && (options[key])
                if (typeof v === 'string') {
                    const idx = v.indexOf('-');
                    if (idx > 0) v = v.slice(0, idx)
                }
                return (v === undefined || v === null || v === '') ? def : v
            }
            const sortby = pick(0, 'title')
            const order = pick(1, 'asc')
            // ===== 修复：转换为布尔值 =====
            const newonly = pick(2, 'false') === 'true'
            const untaggedonly = pick(3, 'false') === 'true'
            const groupby = pick(4, 'true') === 'true'

            add('filter', (keyword || '').trim())
            add('sortby', sortby)
            add('order', order)
            add('newonly', newonly)
            add('untaggedonly', untaggedonly)
            add('groupby_tanks', groupby)

            const searchKey = 'search_start_' + encodeURIComponent(String(keyword || ''))
            let start = this._getStart(searchKey, page)
            add('start', String(start))

            const url = `${base}/api/search?${qp.join('&')}`
            const res = await Network.get(url, this.headers)
            if (res.status !== 200) throw `Invalid status code: ${res.status}`
            const data = JSON.parse(res.body)
            const list = Array.isArray(data.data) ? data.data : []

            const comics = list.map(item => {
                const cover = this._coverUrl(item.arcid)
                const tags = this._cleanListTags(item.tags)
                const tagRating = this._extractRatingFromTags(item.tags)
                const stars = this._toStarsFromValue(tagRating ?? null)
                return new Comic({
                    id: item.arcid,
                    title: item.title || item.filename || item.arcid,
                    subTitle: '',
                    cover,
                    tags,
                    description: '页数: ' + (item.pagecount || '') + ' | 新: ' + (item.isnew || '') + ' | 扩展: ' + (item.extension || ''),
                    stars
                })
            })

            const returned = list.length
            this._updateStart(searchKey, returned)

            const total = (typeof data.recordsFiltered === 'number' && data.recordsFiltered >= 0)
                ? data.recordsFiltered
                : (start + returned)
            const perPage = this._getPageSize(searchKey, page, returned, total)
            const maxPage = Math.max(1, Math.ceil(total / perPage))
            return { comics, maxPage }
        },
        loadNext: async (keyword, options, next) => {
            const page = (typeof next === 'number' && next > 0) ? next : 1
            return await this.search.load(keyword, options, page)
        },
        optionList: [
            { type: "select", options: ["title-按标题","date_added-最新添加","lastread-最近阅读"], label: "sortby", default: "title" },
            { type: "select", options: ["asc-升序","desc-降序"], label: "order", default: "asc" },
            { type: "select", options: ["false-全部","true-仅新"], label: "newonly", default: "false" },
            { type: "select", options: ["false-全部","true-仅未打标签"], label: "untaggedonly", default: "false" },
            { type: "select", options: ["true-启用","false-禁用"], label: "groupby_tanks", default: "true" }
        ],
        enableTagsSuggestions: false,
    }

    favorites = {
        multiFolder: true,
        singleFolderForSingleComic: false,

        addOrDelFavorite: async (comicId, folderId, isAdding, favoriteId) => {
            const hdrs = this.headers || {}
            if (!hdrs || Object.keys(hdrs).length === 0) {
                throw 'API token required to modify favorites'
            }
            if (!folderId || String(folderId) === '-1') {
                throw 'Invalid folder id'
            }
            if (this._isTankId(comicId)) {
                throw 'Tankoubon（分组）不支持直接收藏，请收藏分组内的单独档案'
            }
            const base = (this.baseUrl || '').replace(/\/$/, '')
            const url = `${base}/api/categories/${folderId}/${comicId}`
            let res
            if (isAdding) {
                res = await Network.put(url, hdrs)
            } else {
                res = await Network.delete(url, hdrs)
            }
            if (res.status !== 200 && res.status !== 204) throw `Invalid status code: ${res.status}`
            return 'ok'
        },

        loadFolders: async (comicId) => {
            const data = this.loadData('favorites')
            const folders = {}
            if (Array.isArray(data)) {
                for (const cat of data) {
                    if (!cat) continue
                    const id = cat.id ?? cat._id ?? cat.name
                    const label = cat.name ?? String(id)
                    folders[String(id)] = label
                }
            }
            const favorited = []
            if (comicId) {
                try {
                    const info = await this.comic.loadInfo(comicId)
                    try {
                        if (info && (info.isFavorite === true || info.isFavorite === 'true')) {
                            const infoFolders = Array.isArray(info.folders) ? info.folders.map(f => String(f)) : null
                            const added = new Set(favorited)
                            if (infoFolders && infoFolders.length > 0) {
                                for (const f of infoFolders) {
                                    for (const [fid, fname] of Object.entries(folders)) {
                                        if (f === fid || f === fname) {
                                            added.add(fid)
                                        }
                                    }
                                }
                            }
                            favorited.length = 0
                            for (const v of added) favorited.push(v)
                        }
                    } catch (_) {}
                    const tags = info.tags || {}
                    const possibleKeys = Object.keys(tags)
                    for (const k of possibleKeys) {
                        if (String(k).toLowerCase() === 'category') {
                            const vals = tags[k]
                            if (Array.isArray(vals)) {
                                for (const v of vals) {
                                    for (const [fid, fname] of Object.entries(folders)) {
                                        if (String(v) === fid || String(v) === fname) {
                                            if (!favorited.includes(fid)) favorited.push(fid)
                                        }
                                    }
                                }
                            }
                        }
                    }
                } catch (_) {}
            }
            return { folders: folders, favorited: favorited }
        },

        loadComics: async (page, folder) => {
            return await this.categoryComics.load(folder, null, [], (typeof page === 'number' && page > 0) ? page : 1)
        },
    }

    comic = {
        loadInfo: async (id) => {
            const base = this._base()
            const isTank = this._isTankId(id)
            let data = {}
            let members = []
            let summary = ''
            let flatTags = []
            let pages = 0

            if (isTank) {
                data = await this._getTankFull(id)
                members = await this._collectTankArchives(id, null, data)
                const tagSet = []
                for (const t of this._tagsToArray(data.tags)) tagSet.push(t)
                for (const m of members) {
                    for (const t of this._tagsToArray(m.tags)) tagSet.push(t)
                }
                flatTags = []
                for (const t of tagSet) {
                    if (flatTags.indexOf(t) < 0) flatTags.push(t)
                }
                for (const m of members) pages += Number(m.pagecount) || 0
                summary = data.summary || ''
                if (!summary && members.length > 0) {
                    summary = '收录 ' + members.length + ' 个档案：' + members.map(m => m.title || m.filename || m.arcid).join(' / ')
                }
            } else {
                data = await this._getJson(`${base}/api/archives/${encodeURIComponent(id)}/metadata`)
                flatTags = this._tagsToArray(data.tags)
                pages = Number(data.pagecount) || 0
                summary = data.summary || ''
            }

            const cover = this._coverUrl(id)
            const rating = flatTags.find(t => t.startsWith('rating:'))
            if (rating) flatTags = flatTags.filter(t => !t.startsWith('rating:'))

            let uploadTime = null
            const dated = flatTags.filter(t => t.startsWith('date_added:'))
            if (dated.length > 0) {
                for (const t of dated) {
                    const v = t.slice('date_added:'.length).trim()
                    if (!v) continue
                    if (uploadTime === null || Number(v) < Number(uploadTime)) uploadTime = v
                }
                flatTags = flatTags.filter(t => !t.startsWith('date_added:'))
            }

                const nsMap = new Map();
                const nonNs = []
                for (const t of flatTags) {
                    const idx = t.indexOf(':')
                    if (idx > 0) {
                        const ns = t.slice(0, idx)
                        const val = t.slice(idx + 1)
                        if (!nsMap.has(ns)) nsMap.set(ns, [])
                        nsMap.get(ns).push(val)
                    } else {
                        nonNs.push(t)
                    }
                }

                const tagsObj = {}
                for (const [k, v] of nsMap.entries()) {
                    tagsObj[k] = v
                }
                tagsObj['Tags'] = nonNs
                tagsObj['Pages'] = [String(isTank ? pages : (data.pagecount || pages))]
                tagsObj['Extension'] = [isTank ? '.tank' : data.extension]

                const urlEntries = []
                const skipKeys = new Set(['Extension', 'Pages'])
                for (const key of Object.keys(tagsObj)) {
                    if (skipKeys.has(key)) continue
                    const arr = tagsObj[key]
                    if (!Array.isArray(arr)) continue
                    const keep = []
                    for (const val of arr) {
                        if (typeof val !== 'string') { keep.push(val); continue }
                        if (val.includes('://')) {
                            urlEntries.push(val)
                            continue
                        }
                        if (String(key).toLowerCase() === 'source') {
                            let corrected = val
                            if (corrected.startsWith('//')) corrected = 'https:' + corrected
                            else if (!/^https?:\/\//i.test(corrected)) corrected = 'https://' + corrected
                            urlEntries.push(corrected)
                            continue
                        }
                        keep.push(val)
                    }
                    tagsObj[key] = keep
                }

                if (urlEntries.length) {
                    if (summary) summary += '\n'
                    summary += '关联：' + urlEntries.join(', ')
                }

                let isFavorite = false
                let folders = []
                if (!isTank) {
                try {
                    const catUrl = `${base}/api/archives/${encodeURIComponent(id)}/categories`
                    const catRes = await Network.get(catUrl, this.headers)
                    if (catRes.status === 200) {
                        let catData = []
                        try { catData = JSON.parse(catRes.body) } catch (_) { catData = [] }
                        if (catData && typeof catData === 'object') {
                            if (Array.isArray(catData.categories)) catData = catData.categories
                            else if (Array.isArray(catData.data)) catData = catData.data
                            else if (!Array.isArray(catData)) catData = []
                        }
                        if (Array.isArray(catData) && catData.length > 0) {
                            const matched = []
                            for (const c of catData) {
                                const archives = Array.isArray(c.archives) ? c.archives : []
                                if (Array.isArray(archives) && archives.some(a => String(a) === String(id))) {
                                    matched.push(c)
                                }
                            }
                            if (matched.length > 0) {
                                isFavorite = true
                                folders = matched.map(c => String(c.id ?? c._id ?? c.name ?? c))
                            }
                        }
                    }
                } catch (_) { /* ignore category detection errors */ }
                }

                const chapters = new Map(); chapters.set(id, isTank ? (data.name || id) : (data.title || 'Local manga'))
                let stars = this._toStarsFromValue((rating ? rating.replace('rating:', '') : null))
                if (stars === null || stars === undefined) stars = 0

                const detailUrl = isTank ? `${base}/reader?id=${encodeURIComponent(id)}` : `${base}/view/${encodeURIComponent(id)}`

                return {
                    title: isTank ? (data.name || id) : (data.title || data.filename || id),
                    cover,
                    description: summary,
                    uploadTime: uploadTime,
                    tags: tagsObj,
                    stars,
                    chapters,
                    isFavorite: isFavorite,
                    folders: folders,
                    url: detailUrl
                }
        },
        loadThumbnails: async (id, next) => {
            const base = this._base()
            const thumbnails = []
            if (this._isTankId(id)) {
                const members = await this._collectTankArchives(id)
                for (const m of members) {
                    const pagecount = Number(m.pagecount) || 0
                    for (let i = 1; i <= pagecount; i++) {
                        thumbnails.push(`${base}/api/archives/${encodeURIComponent(m.arcid)}/thumbnail?page=${i}`)
                    }
                }
                return { thumbnails, next: null }
            }
            const data = await this._getJson(`${base}/api/archives/${encodeURIComponent(id)}/metadata`)
            const pagecount = data.pagecount || 1
            for (let i = 1; i <= pagecount; i++) {
                thumbnails.push(`${base}/api/archives/${encodeURIComponent(id)}/thumbnail?page=${i}`)
            }
            return { thumbnails, next: null }
        },
        starRating: async (id, rating) => {
            const hdrs = this.headers || {}
            if (!hdrs || Object.keys(hdrs).length === 0) {
                throw 'API token required to submit rating'
            }
            const base = this._base()

            if (this._isTankId(id)) {
                const tank = await this._getJson(`${base}/api/tankoubons/${encodeURIComponent(id)}`)
                let tagsArr = this._tagsToArray(tank.tags)
                tagsArr = tagsArr.filter(t => !(typeof t === 'string' && t.toLowerCase().startsWith('rating:')))
                if (rating > 0) tagsArr.push(`rating:${'⭐'.repeat(rating / 2)}`)
                const body = JSON.stringify({ metadata: { tags: tagsArr.join(', ') } })
                const putRes = await Network.put(
                    `${base}/api/tankoubons/${encodeURIComponent(id)}`,
                    Object.assign({}, hdrs, { 'Content-Type': 'application/json' }),
                    body
                )
                if (putRes.status !== 200 && putRes.status !== 204) throw `Invalid status code: ${putRes.status}`
                return 'ok'
            }

            const metaUrl = `${base}/api/archives/${encodeURIComponent(id)}/metadata`
            const getRes = await Network.get(metaUrl, hdrs)
            if (getRes.status !== 200) throw `Invalid status code: ${getRes.status}`
            let data = {}
            try { data = JSON.parse(getRes.body) } catch (_) { data = {} }
            let tagsArr = []
            if (data.tags) tagsArr = String(data.tags).split(',').map(t => t.trim()).filter(Boolean)
            tagsArr = tagsArr.filter(t => !(typeof t === 'string' && t.toLowerCase().startsWith('rating:')))
            if (rating > 0) {
                const starsStr = '⭐'.repeat(rating / 2)
                tagsArr.push(`rating:${starsStr}`)
            }
            const tagsStr = tagsArr.join(', ')
            const body = `tags=${encodeURIComponent(tagsStr)}`
            const putUrl = `${base}/api/archives/${encodeURIComponent(id)}/metadata`
            const putRes = await Network.put(putUrl, Object.assign({}, hdrs, { 'Content-Type': 'application/x-www-form-urlencoded' }), body)
            if (putRes.status !== 200 && putRes.status !== 204) throw `Invalid status code: ${putRes.status}`
            return 'ok'
        },
        loadEp: async (comicId, epId) => {
            const base = this._base()
            let archiveIds = [comicId]
            if (this._isTankId(comicId)) {
                const members = await this._collectTankArchives(comicId)
                archiveIds = members.map(m => m.arcid).filter(Boolean)
            }
            const images = []
            for (const aid of archiveIds) {
                let data
                try {
                    data = await this._getJson(`${base}/api/archives/${encodeURIComponent(aid)}/files?force=false`)
                } catch (e) {
                    throw `章节加载失败 (${aid}): ${e}`
                }
                const pages = Array.isArray(data.pages) ? data.pages : []
                for (const p of pages) {
                    const u = this._resolvePageUrl(p)
                    if (u) images.push(u)
                }
            }
            return { images }
        },
        onImageLoad: (url, comicId, epId) => {
            return { headers: this.headers }
        },
        onThumbnailLoad: (url) => {
            return { headers: this.headers }
        },
        onClickTag: (namespace, tag) => {
            const ns = namespace ? String(namespace) : ''
            const nsLower = ns.toLowerCase()
            if (nsLower === 'pages' || nsLower === 'extension') return null
            let t = String(tag)
            if (t.includes(' ')) t = `"${t}"`
            const keyword = ns ? `${ns}:${t}` : t
            return { action: 'search', keyword: keyword, param: null }
        },
        link: {
            domains: ['lrr.tvc-16.science', 'localhost', '127.0.0.1'],
            linkToId: (url) => {
                let path = url.replace(/^https?:\/\/[^\/]+/, '');
                let match = path.match(/[\/\?&]tankoubons\/(TANK_\d+)/);
                if (match) return match[1];
                match = path.match(/[?&]id=(TANK_\d+)/);
                if (match) return match[1];
                match = path.match(/[\/\?&]view[=\/]([^\/\&\?]+)/);
                if (match) return match[1];
                match = path.match(/\/archives?\/([^\/\&\?]+)/);
                if (match) return match[1];
                match = path.match(/\/([a-f0-9]{40})(?:\/|\?|$)/);
                if (match) return match[1];
                return null;
            }
        },
        enableTagsTranslate: true,
    }

    translation = {
        'zh_CN': {
            "language": "语言",
            "artist": "画师",
            "male": "男性",
            "female": "女性",
            "mixed": "混合",
            "other": "其它",
            "parody": "原作",
            "character": "角色",
            "group": "团队",
            "cosplayer": "Coser",
            "reclass": "重新分类",
            "uploader": "上传者",
            "Languages": "语言",
            "Artists": "画师",
            "Characters": "角色",
            "Groups": "团队",
            "Tags": "标签",
            "Parodies": "原作",
            "Categories": "分类",
            "Category": "分类",
            "series": "系列",
            "Series": "系列",
            "Pages": "页数",
            "Extension": "文件类型",
        },
        'en_US': {
            "language": "Language",
            "artist": "Artist",
            "male": "Male",
            "female": "Female",
            "mixed": "Mixed",
            "other": "Other",
            "parody": "Parody",
            "character": "Character",
            "group": "Group",
            "cosplayer": "Cosplayer",
            "reclass": "Reclass",
            "uploader": "Uploader",
            "Languages": "Languages",
            "Artists": "Artists",
            "Characters": "Characters",
            "Groups": "Groups",
            "Tags": "Tags",
            "Parodies": "Parodies",
            "Categories": "Categories",
            "Category": "Category",
            "series": "Series",
            "Series": "Series",
            "Pages": "Pages",
            "Extension": "Extension",
        }
    }
}