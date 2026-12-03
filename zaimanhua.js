class Zaimanhua extends ComicSource {
  // 基础信息
  name = "再漫画";
  key = "zaimanhua";
  version = "1.3.4";   // 修复源重载瞬间 saveData 抛 Null check 导致「签到成功却提示失败」；本地读写全部改为安全包装
  minAppVersion = "1.0.0";
  url =
    "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/zaimanhua.js";

  // 初始化请求头
  init() {
    this.headers = {
      "User-Agent": "Mozilla/5.0 (Linux; Android) Mobile",
      "authorization": `Bearer ${this.loadData("token") || ""}`,
    };
    // 打开 App 就签到：Venera 在 App 启动/源重新加载时会调用一次 init()，
    // 这里延迟几秒后台跑一次（等网络就绪），不依赖是否进入发现页或看漫画。
    // 今天已签过（lastSign=今天）时直接跳过，连状态请求都不发。
    const self = this;
    const kick = async () => {
      try {
        if (!self._loggedIn()) return;
        if (!self._getSetting("signTask")) return;
        if (self._signCheckedDay === self.localDate()) return;
        if (self._getData("lastSign") === self.localDate()) return;
        await self.signTask();
      } catch (e) {
        console.log("[签到] 启动自动签到异常:", e);
      }
    };
    // 个别精简版 JS 环境没有 setTimeout，此时不排程（进页面时 buildUrl 仍会触发签到）
    if (typeof setTimeout === "function") setTimeout(kick, 3000);
  }

  // 构建 URL
  buildUrl(path) {
    this.signTask();
    return `https://v4api.zaimanhua.com/app/v1/${path}`;
  }

  // ========== 每日签到 ==========
  // 三个域名提供同一套签到/任务接口，按顺序降级，避免单个域名被墙/被 CDN 拒绝时整个签到失败
  static SIGN_IN_URLS = [
    "https://i.zaimanhua.com/lpi/v1/task/sign_in",
    "https://m.zaimanhua.com/lpi/v1/task/sign_in",
    "https://account-api.zaimanhua.com/v1/task/sign_in",
  ];
  static TASK_LIST_URLS = [
    "https://i.zaimanhua.com/lpi/v1/task/list",
    "https://m.zaimanhua.com/lpi/v1/task/list",
    "https://account-api.zaimanhua.com/v1/task/list",
  ];
  // 必须带请求体：VeneraX 3.x 的 Rust HTTP 客户端在 POST 空 body 时不发 Content-Length，
  // 服务端会直接断开连接（peer closed connection without sending TLS close_notify）。
  static SIGN_BODY = "_v=2.3.8";
  static FORM_HEADERS = { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" };

  // 本地日期（YYYY-MM-DD）：签到按本机时区（北京时间）的自然日计算，
  // 不能用 toISOString()（UTC），否则 00:00-08:00 会被当成前一天而漏签。
  localDate() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  // Venera 在「源被重载」的瞬间，桥接读写本地数据会抛
  // "Null check operator used on a null value"（内部 ComicSource.find(key)! 为空）。
  // 所有本地读写都走这几个安全包装：最多丢一次本地标记，绝不能把「已签到成功」变成报错。
  _getData(key) {
    try { return this.loadData(key); } catch (e) { return null; }
  }

  _setData(key, value) {
    try {
      this.saveData(key, value);
      return true;
    } catch (e) {
      console.log("[再漫画] 本地数据写入被跳过（源可能正在重载）:", key);
      // 源重载只需要几百毫秒，2 秒后补写一次
      try {
        const self = this;
        if (typeof setTimeout === "function") {
          setTimeout(() => { try { self.saveData(key, value); } catch (e2) {} }, 2000);
        }
      } catch (e2) {}
      return false;
    }
  }

  _getSetting(key) {
    try { return this.loadSetting(key); } catch (e) { return undefined; }
  }

  _loggedIn() {
    try { return this.isLogged === true; } catch (e) { return false; }
  }

  // 拉取任务中心的原始数据（签到状态、连续天数、各档奖励、当前积分都在这里）
  // 依次尝试多个域名，任何一个成功即返回
  async fetchTaskData() {
    let lastErr = "接口无响应";
    for (const url of Zaimanhua.TASK_LIST_URLS) {
      let data = null;
      try {
        const res = await Network.get(url, this.headers);
        if (!res || res.status !== 200) {
          lastErr = `HTTP ${res ? res.status : "无响应"}`;
          continue;
        }
        data = JSON.parse(res.body);
      } catch (e) {
        lastErr = e.message || String(e);
        continue;
      }
      if (!data) {
        lastErr = "返回内容为空";
        continue;
      }
      const errno = Number(data.errno);
      if (errno === 0) return data.data || {};
      if (errno === 99) throw new Error(data.errmsg || "登录已失效");
      lastErr = data.errmsg || `errno ${errno}`;
    }
    throw new Error(lastErr);
  }

  // 读取并整理签到状态：今天是否已签、连续/累计天数、当天奖励积分、当前总积分
  async querySignStatus() {
    try {
      const d = await this.fetchTaskData();
      const task = d.task || {};
      const signInfo = task.signInfo || {};
      const sum = task.sumSignTask || {};
      const currency = d.userCurrency || {};
      const list = Array.isArray(signInfo.list) ? signInfo.list : [];
      const day = Number(signInfo.currentDay) || 0;
      const item = list[day - 1] || null;
      return {
        signed: signInfo.currentSign === true,
        day: day,
        cycle: list.length || 7,
        continuous: Number(sum.continuousSignDays) || 0,
        totalDays: Number(sum.sumSignDays) || 0,
        reward: item && item.currency ? Number(item.currency.credits) || 0 : 0,
        credits: Number(currency.credits) || 0,
      };
    } catch (e) {
      console.log("[签到] 查询状态失败:", e);
      return null;
    }
  }

  // 发起一次签到请求，返回 { errno, msg }；errno: 0=成功 1=今天已签 99=未登录
  // 带请求体 + 多域名降级；网络层异常不会抛出，而是记录在 msg 里
  async requestSignIn() {
    const headers = { ...this.headers, ...Zaimanhua.FORM_HEADERS };
    let lastErr = "签到接口无响应";
    for (const url of Zaimanhua.SIGN_IN_URLS) {
      try {
        const res = await Network.post(url, headers, Zaimanhua.SIGN_BODY);
        if (!res || res.status !== 200) {
          lastErr = `HTTP ${res ? res.status : "无响应"}`;
          continue;
        }
        let data = {};
        try { data = JSON.parse(res.body) || {}; } catch (e) {
          lastErr = "返回内容无法解析";
          continue;
        }
        const errno = Number(data.errno);
        // 99 = 登录失效，换域名也没用，直接返回
        return { errno, msg: data.errmsg || "" };
      } catch (e) {
        lastErr = e.message || String(e);
      }
    }
    return { errno: -1, msg: lastErr };
  }

  // 把签到状态拼成对话框文本
  formatSignStatus(st) {
    const lines = [];
    lines.push(`今天签到了吗：${st.signed ? "已签到 ✅" : "未签到 ❌"}`);
    lines.push(`连续签到：${st.continuous} 天`);
    lines.push(`累计签到：${st.totalDays} 天`);
    lines.push(`本轮进度：第 ${st.day || "-"} 天 / 共 ${st.cycle} 天`);
    lines.push(`${st.signed ? "今日签到积分" : "今天签到可得"}：+${st.reward} 积分`);
    lines.push(`当前总积分：${st.credits}`);
    lines.push("");
    lines.push(`（${this.localDate()} 查询）`);
    return lines.join("\n");
  }

  // 手动签到：先看服务端状态（已签直接提示），否则请求一次再回显结果 + 最新状态
  async manualSignIn() {
    if (!this._loggedIn()) {
      UI.showMessage("请先登录再签到");
      return;
    }
    const today = this.localDate();

    // 1) 先查服务端：今天已经签过就不要再去请求签到接口
    const before = await this.querySignStatus();
    if (before && before.signed) {
      this._setData("lastSign", today);
      this._signCheckedDay = today;
      UI.showDialog(
        "再漫画 · 每日签到",
        `今天已经签到过了 ✅\n\n${this.formatSignStatus(before)}`,
        [{ text: "知道了", style: "text", callback: () => {} }]
      );
      return;
    }

    // 2) 未签到（或状态查不到）→ 请求签到
    let result;
    try {
      result = await this.requestSignIn();
    } catch (e) {
      result = { errno: -1, msg: e.message || String(e) };
    }

    // 3) 综合“接口返回”与“服务端最新状态”判断成败（状态可能有延迟，别互相打架）
    const after = (await this.querySignStatus()) || before;
    const signedNow = after && after.signed;
    if (result.errno === 0 || result.errno === 1 || signedNow) {
      this._setData("lastSign", today);
      this._signCheckedDay = today;
    }

    let head;
    if (result.errno === 0) head = "✅ 签到成功";
    else if (signedNow || result.errno === 1) head = "今天已经签到过了 ✅";
    else if (result.errno === 99) head = "❌ 签到失败：登录已过期，请重新登录";
    else head = `❌ 签到失败：${result.msg || "errno " + result.errno}`;

    let content;
    if (result.errno === 0 && after && !after.signed) {
      // 刚签完状态还没刷新，不要一边显示“成功”一边显示“未签到”
      content = `${head}\n\n（签到状态可能有延迟，稍后点“查看签到状态”确认）`;
    } else if (after) {
      content = `${head}\n\n${this.formatSignStatus(after)}`;
    } else {
      content = `${head}\n\n（签到状态查询失败，请稍后重试）`;
    }
    UI.showDialog("再漫画 · 每日签到", content, [{ text: "知道了", style: "text", callback: () => {} }]);
  }

  // 查看签到状态
  async showSignStatus() {
    if (!this._loggedIn()) {
      UI.showMessage("请先登录再查看签到状态");
      return;
    }
    const st = await this.querySignStatus();
    if (!st) {
      UI.showMessage("查询签到状态失败，请检查网络或重新登录");
      return;
    }
    UI.showDialog("再漫画 · 签到状态", this.formatSignStatus(st), [{ text: "关闭", style: "text", callback: () => {} }]);
  }

  // 每日签到（自动）：buildUrl 每次都会调用，内部做单飞与当天去重
  async signTask() {
    if (!this._loggedIn()) return;
    if (!this._getSetting("signTask")) return;
    const today = this.localDate();
    // 本次运行已经确认过今天的状态，不再重复请求
    if (this._signCheckedDay === today) return;
    // 单飞：buildUrl 会在短时间内被调用多次，避免并发重复签到
    if (this._signPromise) return this._signPromise;
    // 失败后 5 分钟内不再自动重试，避免每个请求都去撞一次登录失效
    if (this._signAttemptAt && Date.now() - this._signAttemptAt < 5 * 60 * 1000) return;

    this._signPromise = (async () => {
      let done = false;
      try {
        // 1) 以服务端状态为准（本地 lastSign 可能被上一次失败误写成“已签到”）
        const status = await this.querySignStatus();
        if (status && status.signed) {
          // 本机今天第一次发现“已经签过”（例如在另一台设备/官方 App 签的）→ 提示一次
          const firstKnown = this._getData("lastSign") !== today;
          this._setData("lastSign", today);
          this._signCheckedDay = today;
          done = true;
          if (firstKnown && this._getSetting("signNotice") !== false) {
            UI.showMessage(`再漫画：今天已签到（连续 ${status.continuous} 天，积分 ${status.credits}）`);
          }
          return;
        }

        // 2) 发起签到
        const result = await this.requestSignIn();
        if (result.errno === 0 || result.errno === 1) {
          done = true;
          this._setData("lastSign", today);
          this._signCheckedDay = today;
          if (result.errno === 0) UI.showMessage("签到成功");
        } else if (result.errno === 99) {
          console.log("[签到] 登录已失效:", result.msg);
          // 登录失效每天只提示一次，免得每个请求都弹
          if (this._signAuthNotifiedDay !== today) {
            this._signAuthNotifiedDay = today;
            UI.showMessage("签到失败: 登录已过期，请重新登录");
          }
        } else {
          console.log("[签到] 失败:", result.errno, result.msg);
          UI.showMessage(`签到失败: ${result.msg || "errno " + result.errno}`);
        }
      } catch (e) {
        const msg = e && e.message ? e.message : String(e || "");
        console.log("[签到] 异常:", msg);
        // 源重载瞬间的本地读写异常不代表签到失败（签到请求可能已经成功），静默跳过
        if (/Null check operator|Failed to handle message|Setting not found/.test(msg)) {
          return;
        }
        UI.showMessage(`签到失败: ${msg}`);
      } finally {
        if (!done) this._signAttemptAt = Date.now();
        this._signPromise = null;
      }
    })();
    return this._signPromise;
  }

  // 账户管理
  account = {
    login: async (username, password) => {
      try {
        const encryptedPwd = Convert.hexEncode(Convert.md5(Convert.encodeUtf8(password)));
        const res = await Network.post(
          "https://account-api.zaimanhua.com/v1/login/passwd",
          { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
          `username=${username}&passwd=${encryptedPwd}`
        );
        const data = JSON.parse(res.body);
        if (data.errno !== 0) throw new Error(data.errmsg);
        this.saveData("token", data.data.user.token);
        this.headers.authorization = `Bearer ${data.data.user.token}`;
        return true;
      } catch (e) {
        UI.showMessage(`登录失败: ${e.message}`);
        throw e;
      }
    },
    logout: () => { this.deleteData("token"); },
  };

  // 状态检查
  checkResponseStatus(res) {
    if (res.status === 401) throw new Error("登录失效");
    if (res.status !== 200) throw new Error(`请求失败: ${res.status}`);
  }

  // 漫画解析
  parseComic(comic) {
    const safeString = (value) => (value != null ? value.toString() : "");
    const resolveId = () => [comic.comic_id, comic.id].find((id) => id && id !== "0") || "";
    const resolveTags = () =>
      [comic.status, ...safeString(comic.types).split("/")].filter(Boolean);
    const resolveDescription = () => {
      const candidates = [comic.description, comic.last_update_chapter_name, comic.last_name];
      return candidates.find((text) => text) || "";
    };
    return {
      id: safeString(resolveId()),
      title: comic.title || comic.name,
      subTitle: comic.authors,
      cover: comic.cover,
      tags: resolveTags(),
      description: resolveDescription(),
    };
  }

  // 探索页面
  explore = [
    {
      title: "再漫画",
      type: "multiPageComicList",
      load: async (page) => {
        const res = await Network.get(this.buildUrl(`comic/update/list/0/${page}`), this.headers);
        const data = JSON.parse(res.body).data;
        return { comics: data.map((item) => this.parseComic(item)) };
      },
    },
  ];

  static categoryParamMap = {
    "全部": "0", "冒险": "4", "欢乐向": "5", "格斗": "6", "科幻": "7",
    "爱情": "8", "侦探": "9", "竞技": "10", "魔法": "11", "神鬼": "12",
    "校园": "13", "惊悚": "14", "其他": "16", "四格": "17", "亲情": "3242",
    "百合": "3243", "秀吉": "3244", "悬疑": "3245", "纯爱": "3246",
    "热血": "3248", "泛爱": "3249", "历史": "3250", "战争": "3251",
    "萌系": "3252", "宅系": "3253", "治愈": "3254", "励志": "3255",
    "武侠": "3324", "机战": "3325", "音乐舞蹈": "3326", "美食": "3327",
    "职场": "3328", "西方魔幻": "3365", "高清单行": "4459", "TS": "4518",
    "东方": "5077", "魔幻": "5806", "奇幻": "5848", "节操": "6219",
    "轻小说": "6316", "颜艺": "6437", "搞笑": "7568", "仙侠": "23388",
    "舰娘": "7900", "动画": "13627", "AA": "17192", "福瑞": "18522",
    "生存": "23323", "日常": "23388", "画集": "30788", "C100": "31137",
  };

  // 分类页面
  category = {
    title: "再漫画",
    parts: [
      {
        name: "排行榜",
        type: "fixed",
        categories: ["日排行", "周排行", "月排行", "总排行"],
        itemType: "category",
        categoryParams: ["0", "1", "2", "3"],
      },
      {
        name: "分类",
        type: "fixed",
        categories: Object.keys(Zaimanhua.categoryParamMap),
        categoryParams: Object.values(Zaimanhua.categoryParamMap),
        itemType: "category",
      },
    ],
  };

  // 分类漫画加载
  categoryComics = {
    load: async (category, param, options, page) => {
      if (category.includes("排行")) {
        let res = await Network.get(
          this.buildUrl(`comic/rank/list?page=${page}&rank_type=${options}&by_time=${param}`),
          this.headers
        );
        return {
          comics: JSON.parse(res.body).data.map((item) => this.parseComic(item)),
          maxPage: 10,
        };
      } else {
        param = Zaimanhua.categoryParamMap[category] || "0";
        let res = await Network.get(
          this.buildUrl(
            `comic/filter/list?status=${options[2]}&theme=${param}&zone=${options[3]}&cate=${options[1]}&sortType=${options[0]}&page=${page}&size=20`
          ),
          this.headers
        );
        const data = JSON.parse(res.body).data;
        return {
          comics: data.comicList.map((item) => this.parseComic(item)),
          maxPage: Math.ceil(data.totalNum / 20),
        };
      }
    },
    optionList: [
      {
        options: ["1-更新", "2-人气"],
        notShowWhen: null,
        showWhen: Object.keys(Zaimanhua.categoryParamMap),
      },
      {
        options: ["0-全部", "3262-少年漫画", "3263-少女漫画", "3264-青年漫画", "13626-女青漫画"],
        notShowWhen: null,
        showWhen: Object.keys(Zaimanhua.categoryParamMap),
      },
      {
        options: ["0-全部", "2309-连载中", "2310-已完结", "29205-短篇"],
        notShowWhen: null,
        showWhen: Object.keys(Zaimanhua.categoryParamMap),
      },
      {
        options: ["0-全部", "2304-日本", "2305-韩国", "2306-欧美", "2307-港台", "2308-内地", "8435-其他"],
        notShowWhen: null,
        showWhen: Object.keys(Zaimanhua.categoryParamMap),
      },
      {
        options: ["0-人气", "1-吐槽", "2-订阅"],
        notshowWhen: null,
        showWhen: ["日排行", "周排行", "月排行", "总排行"],
      },
    ],
  };

  // 搜索 —— 支持纯数字 ID 跳转
  search = {
    load: async (keyword, options, page) => {
      const trimmed = keyword.trim();
      if (/^\d+$/.test(trimmed)) {
        try {
          const id = trimmed;
          const res = await Network.get(this.buildUrl(`comic/detail/${id}?channel=android`), this.headers);
          this.checkResponseStatus(res);
          const response = JSON.parse(res.body);
          if (response.errno !== 0) throw new Error(response.errmsg || "加载失败");
          const data = response.data.data;
          const comicItem = {
            id: id,
            title: data.title,
            cover: data.cover,
            authors: (data.authors || []).map(a => a.tag_name).join(','),
            status: (data.status || []).map(s => s.tag_name).join('/'),
            types: (data.types || []).map(t => t.tag_name).join('/'),
            description: data.description,
          };
          const parsed = this.parseComic(comicItem);
          return { comics: [parsed], maxPage: 1 };
        } catch (e) {
          UI.showMessage(`查找失败: ${e.message}`);
          return { comics: [] };
        }
      }

      // 关键词搜索
      const res = await Network.get(
        this.buildUrl(`search/index?keyword=${encodeURIComponent(keyword)}&page=${page}&sort=0&size=20`),
        this.headers
      );
      const data = JSON.parse(res.body).data.list;
      return {
        comics: data.map((item) => this.parseComic(item)),
        maxPage: data.length < 20 ? page : page + 1,
      };
    },
    optionList: [],
  };

  // 收藏
  favorites = {
    multiFolder: false,
    addOrDelFavorite: async (comicId, folderId, isAdding) => {
      const path = isAdding ? "add" : "del";
      const res = await Network.get(this.buildUrl(`comic/sub/${path}?comic_id=${comicId}`), this.headers);
      const data = JSON.parse(res.body);
      if (data.errno !== 0) throw new Error(data.errmsg || "操作失败");
      return "ok";
    },
    loadComics: async (page) => {
      try {
        const res = await Network.get(this.buildUrl(`comic/sub/list?status=0&page=${page}&size=20`), this.headers);
        const data = JSON.parse(res.body).data;
        return {
          comics: data.subList.map((item) => this.parseComic(item)) ?? [],
          maxPage: Math.ceil(data.total / 20),
        };
      } catch (e) {
        console.error("加载收藏失败:", e);
        return { comics: [], maxPage: null };
      }
    },
  };

  // 时间戳转换
  formatTimestamp(ts) {
    const date = new Date(ts * 1000);
    return date.toISOString().split("T")[0];
  }

  // 漫画详情（含章节评论）
  comic = {
    loadInfo: async (id) => {
      const getFavoriteStatus = async (id) => {
        try {
          let res = await Network.get(
            this.buildUrl(`comic/sub/checkIsSub?objId=${id}&source=1`),
            this.headers
          );
          if (res.status === 401) return false;
          this.checkResponseStatus(res);
          return JSON.parse(res.body).data.isSub;
        } catch (e) {
          console.warn("获取收藏状态失败，视为未收藏:", e);
          return false;
        }
      };
      let results = await Promise.all([
        Network.get(this.buildUrl(`comic/detail/${id}?channel=android`), this.headers),
        getFavoriteStatus.bind(this)(id),
      ]);
      const response = JSON.parse(results[0].body);
      if (response.errno !== 0) throw new Error(response.errmsg || "加载失败");
      const data = response.data.data;

      function processChapters(groups) {
        return (groups || []).reduce((result, group) => {
          const groupTitle = group.title || "默认";
          const chapters = (group.data || [])
            .reverse()
            .map((ch) => [
              String(ch.chapter_id),
              `${ch.chapter_title.replace(/^(?:连载版?)?(\d+\.?\d*)([话卷])?$/, (_, n, t) => `第${n}${t || "话"}`)}`,
            ]);
          result.set(groupTitle, new Map(chapters));
          return result;
        }, new Map());
      }
      const { authors, status, types } = data;
      const tagMapper = (arr) => arr.map((t) => t.tag_name);
      return {
        title: data.title,
        cover: data.cover,
        description: data.description,
        tags: {
          "作者": tagMapper(authors),
          "状态": [...tagMapper(status), data.last_update_chapter_name],
          "标签": tagMapper(types),
        },
        updateTime: this.formatTimestamp(data.last_updatetime),
        chapters: processChapters(data.chapters),
        isFavorite: results[1],
        subId: id,
        url: `https://www.zaimanhua.com/comic/${id}`,
      };
    },

    loadEp: async (comicId, epId) => {
      const res = await Network.get(this.buildUrl(`comic/chapter/${comicId}/${epId}`), this.headers);
      const data = JSON.parse(res.body).data.data;
      return { images: data.page_url_hd || data.page_url };
    },

    // ========== 章节评论（移植自 zaimanhuachange） ==========
    loadChapterComments: async (comicId, epId, page, replyTo) => {
      try {
        const url = this.buildUrl(`viewpoint/list?comicId=${comicId}&chapterId=${epId}`);
        const res = await Network.get(url, this.headers);
        this.checkResponseStatus(res);
        const response = JSON.parse(res.body);
        const data = response.data;
        if (!data || !data.list || data.list.length === 0) {
          return { comments: [], maxPage: 0 };
        }
        const comments = data.list.map((item, index) => {
          // 倒数第二个元素为用户ID，最后一个为内容
          const userId = item.length >= 2 ? String(item[item.length - 2]) : "";
          const content = item[item.length - 1] || "";
          // 生成伪唯一评论ID（章节ID + 用户ID + 索引）
          const commentId = `${epId}_${userId}_${index}`;
          return new Comment({
            userName: userId ? `用户${userId}` : "匿名用户",
            avatar: "",          // 接口不提供头像
            content: content,
            time: "",            // 接口无时间
            replyCount: 0,
            score: 0,
            id: commentId,
            parentId: null,
          });
        });
        return { comments: comments, maxPage: 1 };
      } catch (e) {
        console.error("章节评论加载失败:", e);
        return { comments: [], maxPage: 0 };
      }
    },

    // ========== 发送章节评论 ==========
    sendChapterComment: async (comicId, epId, content, replyTo) => {
      const res = await Network.post(
        this.buildUrl(`viewpoint/add`),
        {
          ...this.headers,
          "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
        },
        `comicId=${comicId}&chapterId=${epId}&content=${encodeURIComponent(content)}`
      );
      this.checkResponseStatus(res);
      const response = JSON.parse(res.body);
      if (response.errno !== 0) throw new Error(response.errmsg || "发送失败");
      return "ok";
    },

    // ========== 作品评论（原有） ==========
    loadComments: async (comicId, subId, page, replyTo) => {
      try {
        const url = this.buildUrl(
          `comment/list?page=${page}&size=30&type=4&objId=${subId || comicId}&sortBy=1`
        );
        const res = await Network.get(url, this.headers);
        this.checkResponseStatus(res);
        const response = JSON.parse(res.body);
        const data = response.data;
        if (!data || !data.commentIdList || !data.commentList) {
          UI.showMessage("暂时没有评论，快来发表第一条吧~");
          return { comments: [], maxPage: 0 };
        }
        const rawIds = Array.isArray(data.commentIdList) ? data.commentIdList : [];
        const allCommentIds = rawIds
          .map((idStr) => `${idStr || ""}`.split(","))
          .flat()
          .filter((id) => id.trim() !== "");
        const processComments = () => {
          const validIds = [...new Set(allCommentIds)].filter((id) =>
            data.commentList.hasOwnProperty(id)
          );
          const filteredIds = replyTo
            ? validIds.filter((id) => data.commentList[id]?.to_comment_id == replyTo)
            : validIds;
          return filteredIds.map((id) => {
            const comment = data.commentList[id];
            return new Comment({
              userName: comment.nickname || "匿名用户",
              avatar: comment.photo || "",
              content: comment.content || "[内容已删除]",
              time: this.formatTimestamp(comment.create_time),
              replyCount: comment.reply_amount || 0,
              score: comment.like_amount || 0,
              id: String(id),
              parentId: comment.to_comment_id || null,
            });
          });
        };
        const comments = processComments();
        if (comments.length === 0) {
          UI.showMessage(replyTo ? "该评论暂无回复" : "这里还没有评论哦~");
        }
        return {
          comments: comments,
          maxPage: Math.ceil((data.total || 0) / 30),
        };
      } catch (e) {
        console.error("评论加载失败:", e);
        UI.showMessage(`加载评论失败: ${e.message}`);
        return { comments: [], maxPage: 0 };
      }
    },

    sendComment: async (comicId, subId, content, replyTo) => {
      if (!replyTo) replyTo = 0;
      let res = await Network.post(
        this.buildUrl(`comment/add`),
        {
          ...this.headers,
          "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
        },
        `obj_id=${subId}&content=${encodeURIComponent(content)}&to_comment_id=${replyTo}&type=4`
      );
      this.checkResponseStatus(res);
      let response = JSON.parse(res.body);
      if (response.errno !== 0) throw new Error(response.errmsg || "加载失败");
      return "ok";
    },

    likeComment: async (comicId, subId, commentId, isLike) => {
      let res = await Network.post(
        this.buildUrl(`comment/addLike`),
        {
          ...this.headers,
          "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
        },
        `commentId=${commentId}&type=4`
      );
      this.checkResponseStatus(res);
      return "ok";
    },

    // ========== 链接解析 ==========
    link: {
      domains: ["zaimanhua.com", "www.zaimanhua.com"],
      linkToId: (url) => {
        const match = url.match(/\/comic\/(\d+)/);
        return match ? match[1] : null;
      },
    },

    idMatch: "^\\d+$",
  };

  settings = {
    signTask: {
      title: "每日签到（打开 App 自动签）",
      type: "switch",
      default: false,
    },
    signNotice: {
      title: "已签到时也提示（每天一次）",
      type: "switch",
      default: true,
    },
    manualSign: {
      title: "手动签到（立即签一次）",
      type: "callback",
      buttonText: "立即签到",
      callback: () => this.manualSignIn(),
    },
    signStatus: {
      title: "签到状态（今天是否已签 / 天数 / 积分）",
      type: "callback",
      buttonText: "查看",
      callback: () => this.showSignStatus(),
    },
  };
}