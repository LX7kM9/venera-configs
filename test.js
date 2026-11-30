/**
 * 标准空源模板（v1.0.0）
 * ============================================================
 * 用途：验证「源更新提醒」弹窗。
 *
 * 工作原理：
 *   1. 装这个文件（version = 1.0.0）
 *   2. index.json 里把 test_source 的 version 写成 1.0.1
 *   3. 重启 App，提醒源会比对 1.0.0 < 1.0.1，弹出：
 *        测试源  1.0.0 → 1.0.1
 *
 * 它同时也是写新源的最小骨架：只保留框架必需字段，
 * comic / search 留空壳（框架解析时会直接读它们的子属性，
 * 不给对象会报 "cannot read property ... of undefined"）。
 */

console.log("[测试源] v1.0.0 loaded");

class TestSource extends ComicSource {
    name = "测试源"
    key = "test"
    version = "1.0.0"
    minAppVersion = "1.0.0"
    url = "https://cdn.jsdelivr.net/gh/LX7kM9/venera-configs@main/test.js"

    // 框架解析时会读 comic.loadThumbnails / comic.enableTagsTranslate 等路径
    comic = {};

    // 框架解析时还会读 search.onTagSuggestionSelected / search.enableTagsSuggestions
    // 给一个返回空结果的 search，避免出现在聚合搜索里报错
    search = {
        load: async (keyword, options, page) => ({ comics: [], maxPage: 1 }),
    };

    init() {
        console.log("[测试源] init 完成（当前版本 " + this.version + "）");
    }
}
