/**
 * 「源更新提醒」独立源（两文件版）
 * ============================================================
 * 启动后自动检查，有更新就弹**一个**汇总弹窗。
 *
 *   - 版本号：读 index.json（App 也读它，是唯一的版本权威）
 *   - 更新说明：读 changelog.json（只给你的弹窗用，index.json 保持标准）
 *
 * 它没有搜索、没有发现、没有详情页，只是借源文件这个唯一的 JS
 * 入口拿到一次启动执行权（init），然后用全局 UI API 弹窗。
 * 其它源一个字都不用改。
 *
 * 设置页（源列表 → 本来源 → 设置）：
 *   - 「更新提醒弹窗」开关，默认开；关掉后启动不再检查、也不弹
 *   - 「弹窗提醒频率」每次打开软件 / 距上次弹窗 12 小时 / 24 小时
 *   - 「立即检查更新」按钮，手动检查不受开关影响
 *
 * index.json（App 的源列表 + 版本判断）：
 *   [
 *     { "name":"禁漫天堂", "key":"jm", "version":"1.9.5",
 *       "fileName":"recode-jm.js", "description":"插件介绍……" }
 *   ]
 *
 * changelog.json（只给弹窗用的更新说明，按 key 索引）：
 *   {
 *     "jm":    { "version": "1.9.5", "notes": "v1.9.5 更新内容：\n- 修复签到误判" },
 *     "wenku8": { "version": "1.3.2", "notes": "v1.3.2 更新内容：\n- 修复分页" }
 *   }
 *
 * 为什么 changelog 里也写 version：
 *   防止「index 已发 1.9.5、说明还停在 1.9.4」时把过期说明弹给用户。
 *   版本对不上就当作没有说明，宁缺毋滥。
 */

console.log("[源更新提醒] v1.1.0 loaded");

class UpdateNoticeSource extends ComicSource {
    // 兜底：万一某些内核没按预期初始化类字段，至少保证 comic 存在
    constructor() {
        super();
        this.comic = this.comic || {};
    }

    name = "源更新提醒"
    key = "update_notice"
    version = "1.1.0"
    minAppVersion = "1.0.0"
    url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/update.js"

    updateConfig = {
        // 版本清单（数组），按顺序尝试
        indexUrls: [
            "https://ghfast.top/https://raw.githubusercontent.com/LX7kM9/venera-configs/refs/heads/main/index.json",
            "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/index.json",
            "https://raw.githubusercontent.com/LX7kM9/venera-configs/refs/heads/main/index.json",
        ],
        // 更新说明清单（对象），按顺序尝试；拉不到不影响版本检查
        changelogUrls: [
            "https://ghfast.top/https://raw.githubusercontent.com/LX7kM9/venera-configs/refs/heads/main/changelog.json",
            "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/changelog.json",
            "https://raw.githubusercontent.com/LX7kM9/venera-configs/refs/heads/main/changelog.json",
        ],
        // 单次请求超时
        timeoutMs: 6000,
        // 启动后延迟多久检查：等其它源都注册完
        startDelayMs: 4000,
        // 两次自动检查的最小间隔：防止「启动 + 数据同步/安装源触发的 reload」
        // 把 init 跑两遍、弹两次窗
        checkCooldownMs: 60000,
        // 每个源最多显示多少字说明；0 = 不限制
        maxNotesLength: 240,
    };

    // 框架解析源时会直接读 comic.loadThumbnails / comic.enableTagsTranslate
    // 这些路径，源里没有 comic 对象就会在「添加源」时报
    // TypeError: cannot read property 'loadThumbnails' of undefined。
    // 本来源不提供漫画，留个空壳让解析器跳过所有漫画相关钩子即可。
    comic = {};

    // 同理：parser 还会读 search.onTagSuggestionSelected 和
    // search.enableTagsSuggestions，没有 search 对象会报
    // "cannot read property 'onTagSuggestionSelected' of undefined"。
    // 给一个永远返回空结果的 search，既满足解析，也不会在聚合搜索里出错。
    search = {
        load: async (keyword, options, page) => ({ comics: [], maxPage: 1 }),
    };

    // ---------- 启动钩子 ----------
    async init() {
        // 注意：不要在 init 里同步读设置！
        // 源刚解析完时还没注册进 Dart 侧的 ComicSourceManager，
        // loadSetting 内部是 `ComicSource.find(key)!`，会抛
        // "Null check operator used on a null value"，
        // 导致整个 init 失败、自动弹窗永远不出现（日志里是 Init failed）。
        // 所以推迟到 setTimeout 里再读，那时源一定已经注册好。
        const delay = Number(this.updateConfig.startDelayMs) || 0;
        setTimeout(() => {
            this._resetStaleState();
            if (!this._noticeEnabled()) return;
            if (this._recentlyChecked()) {
                console.log("[源更新提醒] 刚检查过，跳过本次重复触发");
                return;
            }
            this.checkAndNotify(false)
                .catch(e => console.warn("源更新提醒：检查失败", e));
        }, delay);
    }

    // 启动时可能解析两次（启动扫描 + 数据同步/安装源后的 reload），
    // 每次都会跑 init，这里用时间戳压掉重复触发
    _recentlyChecked() {
        try {
            const last = Number(this.loadData('lastCheckAt')) || 0;
            return Date.now() - last < (Number(this.updateConfig.checkCooldownMs) || 60000);
        } catch (e) {
            return false;
        }
    }

    // 插件升级后清掉旧版本留下的「已提醒」记录，
    // 否则旧状态会把新版本的自动提醒压掉（v1.0.5 的手动检查就会留下它）
    _resetStaleState() {
        try {
            if (this.loadData('versionStamp') !== this.version) {
                this.deleteData('lastNotice');
                this.saveData('versionStamp', this.version);
            }
        } catch (e) {
            console.warn("源更新提醒：清理旧状态失败", e);
        }
    }

    // 读开关；读不到（启动早期/异常）按默认「开」处理
    _noticeEnabled() {
        try {
            if (this.loadSetting('showUpdateNotice') === false) return false;
            if (this.loadSetting('checkUpdateOnStart') === false) return false;
        } catch (e) {
            console.warn("源更新提醒：读取设置失败，按默认（开）处理", e);
        }
        return true;
    }

    // ---------- 核心 ----------
    // manual = true 时：忽略提醒间隔，且没有更新也提示一下
    async checkAndNotify(manual) {
        const cfg = this.updateConfig;
        // 记录本次检查时间，供 init 的冷却判断使用（手动检查也要记）
        try {
            this.saveData('lastCheckAt', Date.now());
        } catch (e) {}

        // 两个文件并发拉；changelog 失败不阻塞版本检查
        const [index, changelog] = await Promise.all([
            this._fetchJson(cfg.indexUrls),
            this._fetchJson(cfg.changelogUrls).catch(() => null),
        ]);

        if (!index) {
            if (manual) UI.showMessage("更新检查失败：版本清单下载失败");
            return 0;
        }

        const installed = ComicSource.sources || {};
        const entries = Array.isArray(index) ? index : [index];
        const updates = [];

        for (const entry of entries) {
            if (!entry || !entry.key || !entry.version) continue;
            const src = installed[entry.key];
            if (!src || !src.version) continue;                       // 没装这个源
            if (this.compareVersions(entry.version, src.version) <= 0) continue;

            // 说明只认版本号匹配的那条，避免过期说明
            const note = changelog ? changelog[entry.key] : null;
            let notes = "";
            if (note && String(note.version) === String(entry.version)) {
                notes = String(note.notes || note.changelog || "");
            } else if (note) {
                console.warn(`源更新提醒：${entry.key} 的说明版本(${note.version})与清单(${entry.version})不一致，已忽略`);
            }

            const max = Number(cfg.maxNotesLength) || 0;
            if (max > 0 && notes.length > max) {
                notes = notes.substring(0, max).trimEnd() + "…";
            }

            updates.push({
                key: entry.key,
                name: src.name || entry.name || entry.key,
                from: src.version,
                to: entry.version,
                notes: notes,
            });
        }

        if (updates.length === 0) {
            if (manual) UI.showMessage("所有已安装源都是最新的");
            return 0;
        }

        // 同一批更新去重：签名 = 排序后的 "key@版本"
        const signature = updates.map(u => `${u.key}@${u.to}`).sort().join(",");
        // 弹窗频率：always / 12 / 24（按「距上次弹窗」计时）
        let mode = 'always';
        try {
            mode = String(this.loadSetting('remindInterval') ?? 'always');
        } catch (e) {
            // 读不到就按「每次都弹」
        }
        const hours = mode === '12' ? 12 : (mode === '24' ? 24 : 0);
        if (!manual && hours > 0) {
            const last = this.loadData('lastNotice');
            if (last && last.signature === signature) {
                const elapsed = (Date.now() - (Number(last.time) || 0)) / 3600000;
                if (elapsed < hours) return updates.length;
            }
            // 只有自动检查才记录提醒时间；手动检查不消耗 12 小时窗口
            this.saveData('lastNotice', { signature, time: Date.now() });
        }

        const lines = updates.map(u => {
            let line = `· ${u.name}  ${u.from} → ${u.to}`;
            if (u.notes) {
                line += "\n" + u.notes.split("\n").map(n => "  " + n).join("\n");
            }
            return line;
        });
        const content =
            `本次有 ${updates.length} 个源可以更新：\n\n` +
            lines.join("\n\n") +
            `\n\n请前往「漫画源列表」更新`;

        UI.showDialog(
            "源更新提醒",
            content,
            [
                { text: "关闭", style: "text", callback: () => {} },
            ]
        );
        return updates.length;
    }

    // ---------- 网络：按顺序尝试镜像 ----------
    async _fetchJson(urls) {
        for (const url of urls) {
            try {
                const data = await this._getJson(url);
                if (data) return data;
            } catch (e) {
                console.warn(`源更新提醒：${url} 请求失败`, e);
            }
        }
        return null;
    }

    async _getJson(url) {
        const ms = Number(this.updateConfig.timeoutMs) || 6000;
        const timeout = new Promise((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), ms)
        );

        if (typeof fetch === 'function') {
            const res = await Promise.race([fetch(url), timeout]);
            if (!res || res.status !== 200) return null;
            if (typeof res.json === 'function') return await res.json();
            return JSON.parse(await res.text());
        }
        // 老内核兜底
        if (typeof Network !== 'undefined' && Network.get) {
            const res = await Promise.race([Network.get(url, {}), timeout]);
            if (!res || res.status !== 200) return null;
            return JSON.parse(res.body);
        }
        return null;
    }

    compareVersions(a, b) {
        const pa = String(a).split('.').map(n => parseInt(n, 10) || 0);
        const pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
        for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
            const x = pa[i] || 0, y = pb[i] || 0;
            if (x > y) return 1;
            if (x < y) return -1;
        }
        return 0;
    }

    // ---------- 设置页 ----------
    settings = {
        showUpdateNotice: {
            title: "更新提醒弹窗",
            type: "switch",
            default: true,
        },
        remindInterval: {
            title: "弹窗提醒频率",
            type: "select",
            options: [
                { value: "always", text: "每次打开软件" },
                { value: "12", text: "距上次弹窗 12 小时" },
                { value: "24", text: "距上次弹窗 24 小时" },
            ],
            default: "always",
        },
        checkNow: {
            title: "立即检查更新",
            type: "callback",
            buttonText: "检查",
            callback: () => this.checkAndNotify(true),
        },
    };

    translation = {
        'zh_CN': {
            '更新提醒弹窗': '更新提醒弹窗',
            '弹窗提醒频率': '弹窗提醒频率',
            '每次打开软件': '每次打开软件',
            '距上次弹窗 12 小时': '距上次弹窗 12 小时',
            '距上次弹窗 24 小时': '距上次弹窗 24 小时',
            '立即检查更新': '立即检查更新',
            '检查': '检查',
        },
        'zh_TW': {
            '更新提醒弹窗': '更新提醒彈窗',
            '弹窗提醒频率': '彈窗提醒頻率',
            '每次打开软件': '每次開啟軟體',
            '距上次弹窗 12 小时': '距上次彈窗 12 小時',
            '距上次弹窗 24 小时': '距上次彈窗 24 小時',
            '立即检查更新': '立即檢查更新',
            '检查': '檢查',
        },
        'en': {
            '更新提醒弹窗': 'Update reminder popup',
            '弹窗提醒频率': 'Reminder frequency',
            '每次打开软件': 'Every app launch',
            '距上次弹窗 12 小时': '12 hours after last popup',
            '距上次弹窗 24 小时': '24 hours after last popup',
            '立即检查更新': 'Check now',
            '检查': 'Check',
        },
    };
}
