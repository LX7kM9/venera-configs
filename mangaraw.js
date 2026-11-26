/** @type {import('./_venera_.js')} */

class MangaRawSource extends ComicSource {
    name = "MangaRaw"

    key = "mangaraw"

    version = "1.0.0"

    minAppVersion = "1.6.0"

    url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/mangaraw.js"

    apiBase = "https://api.mangarw.com/api/v1"

    website = "https://mangaraw.co.uk"

    genreMap = {
        "Action": "1",
        "Adventure": "4",
        "Business": "21",
        "Comedy": "2",
        "Cooking": "26",
        "Drama": "16",
        "Ecchi": "10",
        "Fantasy": "5",
        "Harem": "6",
        "Historical": "18",
        "Horror": "13",
        "Isekai": "7",
        "Martial Arts": "15",
        "Mature": "32",
        "Mecha": "28",
        "Medical": "31",
        "Military": "30",
        "Music": "23",
        "Mystery": "22",
        "Psychological": "25",
        "Romance": "3",
        "School": "11",
        "Sci-Fi": "24",
        "Seinen": "14",
        "Shoujo": "17",
        "Shounen": "9",
        "Slice of Life": "8",
        "Sports": "20",
        "Supernatural": "12",
        "Thriller": "19",
        "Yaoi": "29",
        "Yuri": "27",
    }

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept": "application/json",
        "Referer": "https://mangaraw.co.uk/",
    }

    imageHeaders = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Referer": "https://mangaraw.co.uk/",
    }

    async getJson(path) {
        let res = await Network.get(`${this.apiBase}${path}`, this.headers)
        if (res.status !== 200) {
            throw new Error(`MangaRaw 请求失败：HTTP ${res.status}`)
        }
        let json = JSON.parse(res.body)
        if (json.error) {
            throw new Error(json.error.message || "MangaRaw 返回错误")
        }
        return json
    }

    parseComic(item) {
        return new Comic({
            id: String(item.id),
            title: item.title,
            subTitle: item.latestChapter?.title || "",
            cover: item.image || "",
            tags: item.status ? [item.status] : [],
            description: "",
        })
    }

    parseListPage(json, page) {
        let comics = (json.data || []).map((item) => this.parseComic(item))
        return {
            comics: comics,
            maxPage: json.pagination?.hasMore ? page + 1 : page,
        }
    }

    async loadBrowse(page, sort, genre) {
        let path = `/browse/?page=${page}&limit=24&sort=${sort || "latest"}`
        if (genre) path += `&genres=${encodeURIComponent(genre)}`
        let json = await this.getJson(path)
        return this.parseListPage(json, page)
    }

    // 更新页，与网站 /browse 的更新顺一致
    explore = [
        {
            title: this.name + "-最新更新",
            type: "multiPageComicList",
            load: async (page) => {
                return this.loadBrowse(page || 1, "latest", null)
            },
        },
    ]

    category = {
        title: "MangaRaw",
        parts: [
            {
                name: "Genres",
                type: "fixed",
                categories: Object.keys(this.genreMap),
                categoryParams: Object.values(this.genreMap),
                itemType: "category",
            },
        ],
        enableRankingPage: false,
    }

    categoryComics = {
        load: async (category, param, options, page) => {
            let sort = options?.[0] || "latest"
            return this.loadBrowse(page, sort, param || this.genreMap[category])
        },
        optionList: [
            {
                label: "排序",
                options: [
                    "latest-更新顺",
                    "views_day-日间人气",
                    "views_week-周间人气",
                    "views_month-月间人气",
                ],
            },
        ],
    }

    search = {
        load: async (keyword, options, page) => {
            let json = await this.getJson(`/search/?keyword=${encodeURIComponent(keyword)}`)
            return {
                comics: (json.data || []).map((item) => this.parseComic(item)),
                maxPage: 1,
            }
        },
        enableTagsSuggestions: false,
    }

    comic = {
        loadInfo: async (id) => {
            let [detailResponse, chapterResponse] = await Promise.all([
                this.getJson(`/manga/${id}`),
                this.getJson(`/manga/${id}/chapters?order=asc`),
            ])
            let detail = detailResponse.data
            let tags = {}
            if (detail.genres?.length) {
                tags["Genres"] = detail.genres.map((genre) => genre.name)
            }
            if (detail.tags?.length) {
                tags["Tags"] = detail.tags.map((tag) => tag.name)
            }

            let chapters = {}
            for (let chapter of chapterResponse.data || []) {
                chapters[String(chapter.id)] = chapter.title
            }

            return new ComicDetails({
                title: detail.title,
                subtitle: detail.alternative || "",
                cover: detail.image || "",
                description: detail.description || "",
                tags: tags,
                chapters: chapters,
                updateTime: detail.updatedAt,
                url: `${this.website}/manga/${detail.id}`,
            })
        },

        loadEp: async (comicId, epId) => {
            let response = await this.getJson(`/chapter/${epId}`)
            let chapter = response.data
            let storageUrl = chapter.storageUrl || ""
            let images = []

            for (let part of chapter.content || []) {
                if (part.type === "selfhosted") {
                    let data = part.data
                    for (let page = data.from; page <= data.to; page++) {
                        images.push(storageUrl + data.url.replace("{page}", String(page)))
                    }
                } else if (part.type === "hotlink") {
                    images.push(...part.data)
                } else if (part.type === "external") {
                    for (let path of part.data) {
                        images.push(storageUrl + path)
                    }
                }
            }

            return { images: images }
        },

        onImageLoad: (url) => {
            return { headers: this.imageHeaders }
        },

        onThumbnailLoad: (url) => {
            return { headers: this.imageHeaders }
        },

        onClickTag: (namespace, tag) => {
            if (namespace === "Genres" && this.genreMap[tag]) {
                return {
                    action: "category",
                    keyword: tag,
                    param: this.genreMap[tag],
                }
            }
            return {
                action: "search",
                keyword: tag,
                param: null,
            }
        },

        link: {
            domains: ["mangaraw.co.uk", "www.mangaraw.co.uk", "mangaraw.biz", "www.mangaraw.biz"],
            linkToId: (url) => {
                return url.match(/\/manga\/(\d+)/)?.[1] || null
            },
        },
        idMatch: "^\\d+$",

        enableTagsTranslate: false,
    }
}
