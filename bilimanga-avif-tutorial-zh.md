# 哔哩漫画 AVIF 图片在 Venera 上显示

全手机 Termux 本地转换教程

**适用版本：**
漫画源 bilimanga.js v2.3.1 及以上
本地代理 avif-proxy-termux.py（带 /convert 接口）

**最终验证成功的配置：**
AVIF 转换服务地址 = http://127.0.0.1:8787
不需要电脑，不需要公网隧道，不需要公共图片代理。

### 0. 第一次成功之后，日常怎么看

**推荐：先创建一个一键启动脚本（只需做一次）**

```bash
cat > ~/start-proxy.sh <<'SH'
#!/data/data/com.termux/files/usr/bin/bash
termux-wake-lock
if ! curl -s --max-time 1 http://127.0.0.1:8787/health | grep -q ok; then
  nohup python ~/avif-proxy-termux.py > ~/avif-proxy.log 2>&1 &
  sleep 1
fi
curl -s http://127.0.0.1:8787/health
SH
chmod +x ~/start-proxy.sh
```

以后每次手机重启或代理被关，只要执行：

```bash
~/start-proxy.sh
```

输出 ok 就打开 Venera 看。

**情况 A：手机没重启，Termux 和代理还在跑**
- 直接打开 Venera 看即可；
- 想确认的话，执行 ~/start-proxy.sh，输出 ok 就正常；
- 不需要改源设置，不需要重新导入源。

**情况 B：手机重启过，或 Termux/代理被关了**
1. 打开 Termux；
2. 执行 ~/start-proxy.sh
（如果脚本还没创建，先按上面的“一键启动脚本”创建一次）
3. 看到 ok 后，打开 Venera 直接看，源设置仍然是 http://127.0.0.1:8787。

如果脚本启动失败，再手动执行：

```bash
     termux-wake-lock
     nohup python ~/avif-proxy-termux.py > ~/avif-proxy.log 2>&1 &
     curl http://127.0.0.1:8787/health
```

**情况 C：代理在跑，但 Venera 还是不显示**
- 先执行 ~/start-proxy.sh，确认输出 ok；
- 如果仍不是 ok：先 pkill -f avif-proxy-termux.py，再执行 ~/start-proxy.sh；
- 强停 Venera 再打开；
- 看 ~/avif-proxy.log 有没有 CONVERT；
- 确认设置是 http://127.0.0.1:8787，公共 wsrv 关闭。

**不需要每次做的事：**
- 不需要重新导入漫画源；
- 不需要重新填 AVIF 转换服务地址；
- 不需要 localhost.run / cloudflared 隧道；
- 不需要公共图片代理。

### 1. 原理（先看懂这个，后面不容易迷路）

哔哩漫画的章节图片是 AVIF 格式，Venera 当前的 Flutter 解码器不支持 AVIF，
所以直接看会报 "Could not decompress image"。

最终方案分成两半：

1) 漫画源（v2.3.1 及以上）用 Venera 自己的网络去图片站把 AVIF 原图取下来。
这一步带着 App 的 Cookie/Referer，和正常看图完全一样，不会被图床拦。

2) 源把 AVIF 转成 base64，POST 给手机本地 127.0.0.1:8787 的代理。
代理只用 ffmpeg 把 AVIF 解码并重新编码成 WebP，再把 WebP 的 base64 返回。
源解码后交给 Venera 显示。

代理不访问图床，只做纯转码，所以不会遇到图床风控、Cookie、限流的问题。
整个链路都在手机内部，不经过公网。

源取 AVIF（带 App 网络）
-> base64
-> POST http://127.0.0.1:8787/convert
-> 本地 ffmpeg 转 WebP
-> base64 返回
-> 源解码
-> Venera 显示

### 2. 准备文件

需要两个文件：

bilimanga.js              漫画源，版本必须是 2.3.1 及以上
avif-proxy-termux.py      本地转换代理

它们通常已经在手机的“下载”目录：

/storage/emulated/0/Download/bilimanga.js
/storage/emulated/0/Download/avif-proxy-termux.py

### 3. 安装 Termux

#### 3.1 从 F-Droid 安装 Termux：
https://f-droid.org/packages/com.termux/

不要用应用商店里的旧版 Termux。

#### 3.2 打开 Termux，更新软件包：

```bash
      pkg update
      pkg upgrade -y
```

升级过程中如果出现 openssl.cnf、sources.list 之类的
“Configuration file ... (Y/I/N/O/D/Z) [default=N]” 提示，
直接按 N 再回车，保留现有配置即可。

#### 3.3 安装 Python 和 ffmpeg：

```bash
      pkg install -y python ffmpeg curl
```

安装完成后检查：

```bash
      python --version
      ffmpeg -version
```

能打印出版本号就说明好了。

### 4. 把代理脚本放进 Termux 的家目录

#### 4.1 给 Termux 存储权限：

```bash
      termux-setup-storage
```

弹出权限请求时选择“允许”。

#### 4.2 复制脚本：

```bash
      cp /storage/emulated/0/Download/avif-proxy-termux.py ~/
```

#### 4.3 确认文件存在：

```bash
      ls -l ~/avif-proxy-termux.py
```

应该能看到一个约 8KB 的文件。

如果提示 Permission denied：
- 重新执行 termux-setup-storage 并允许权限；
- 或者用文件管理器把脚本放到 Termux 能读的位置；
- 或者用 termux-setup-storage 后从 ~/storage/downloads 复制。

### 5. 启动本地代理

#### 5.1 后台启动：

```bash
      nohup python avif-proxy-termux.py > ~/avif-proxy.log 2>&1 &
```

#### 5.2 验证：

```bash
      curl http://127.0.0.1:8787/health
```

返回 ok 就说明代理在监听。

如果 curl 没装，也可以用手机浏览器打开：
http://127.0.0.1:8787/health

#### 5.3 看日志：

cat ~/avif-proxy.log

正常会看到：

AVIF proxy (Termux) listening on http://127.0.0.1:8787

```bash
        ffmpeg: /data/data/com.termux/files/usr/bin/ffmpeg
```

#### 5.4 如果报 Address already in use：

```bash
      pkill -f avif-proxy-termux.py
      nohup python avif-proxy-termux.py > ~/avif-proxy.log 2>&1 &
```

确保同一时间只有一个代理进程。

#### 5.5 如果想前台运行看错误：

```bash
      pkill -f avif-proxy-termux.py
      python avif-proxy-termux.py
```

终端会直接打印启动信息和错误，按 Ctrl+C 停止。

### 6. 让 Termux 不被系统杀掉

#### 6.1 获取 wake lock：

```bash
      termux-wake-lock
```

通知栏里应显示 wake lock held。

#### 6.2 华为/安卓电池设置：

设置 -> 电池 -> 应用启动管理 -> Termux
改为“手动管理”，允许：
自启动
关联启动
后台活动

设置 -> 电池 -> 更多电池设置/电池优化 -> Termux
设为“不限制”。

#### 6.3 最近任务里给 Termux 加锁（下拉卡片上的锁图标），
防止一键清理时把它杀掉。

#### 6.4 不要把 Termux 从最近任务里划掉；
代理和 SSH 都不要随便停。

### 7. 安装漫画源

#### 7.1 打开 Venera -> 漫画源。

#### 7.2 如果之前有旧的“哔哩漫画”源，先删除，避免版本冲突。

#### 7.3 导入新源：

来源库/从文件导入 -> 选择
/storage/emulated/0/Download/bilimanga.js

#### 7.4 确认源版本是 2.3.1 及以上。

#### 7.5 打开源的设置，填写：

AVIF 转换服务地址：
http://127.0.0.1:8787
（现在默认已经填好，一般不用改；如果被清空就重新填这个）

启用 AVIF 转换服务：
打开（默认打开；关闭后上面的地址和公共图片代理都无效）

注意：
- 必须是 http，不是 https；
- 地址是 127.0.0.1，不是 localhost；
- 末尾不要加 /；
- 不要填 xxxx 占位符。

“使用公共图片转换 wsrv.nl”：
关闭。

其他设置（字号、主题等）按自己喜好，不影响本教程。

### 8. 打开章节验证

#### 8.1 重要：改完设置后，把 Venera 从最近任务里划掉，
或者 设置 -> 应用 -> Venera -> 强行停止，
再重新打开。否则运行中的源实例可能还在用旧地址。

#### 8.2 进入《飯罪系寫真偶像毫無抵抗力!?》第 1 餐。

#### 8.3 看 Termux 代理日志：

cat ~/avif-proxy.log

成功时会出现：

CONVERT image/webp in=274493B out=...

#### 8.4 同时 Venera 里应该开始显示图片，底部进度会从 1/51 往后走。

#### 8.5 第一张图会稍慢（源要先下载 AVIF，再 base64，再转码），
后面会走代理缓存，快很多。

### 9. 常见问题排查

#### 9.1 浏览器打开 http://127.0.0.1:8787/health 没有 ok

- 代理没启动：

```bash
        ps -ef | grep avif-proxy
```

没有就重新启动。
- 端口被占用：

```bash
        pkill -f avif-proxy-termux.py
```

再启动。
- 启动报错：
前台运行 python avif-proxy-termux.py 看报错。

#### 9.2 代理日志没有 CONVERT

- 源没有把请求发到代理：
检查 Venera 设置里的地址是不是 http://127.0.0.1:8787；
强停 Venera 再打开。
- 源版本不是 2.3.1 及以上：
重新导入 Download/bilimanga.js。
- 代理收到请求但转码失败：
看日志里的 CONVERT ERROR，通常是 ffmpeg 没装好。

#### 9.3 CONVERT ERROR

- 确认 ffmpeg 可用：

```bash
        ffmpeg -version
```

- 重新安装：

```bash
        pkg install -y ffmpeg
```

- 确认脚本是最新版（带 /convert 接口）。

#### 9.4 Venera 报 502 / DioException

- 强停 Venera 再打开；
- 确认代理在 127.0.0.1:8787；
- 确认设置里没有 https、没有末尾 /、没有空格；
- 确认源版本 2.3.1 及以上。

#### 9.5 图片还是 AVIF 报错

- 说明请求没有走新代理，或者源还是旧版；
- 检查代理日志有没有 CONVERT；
- 强停 Venera；
- 删除旧源，重新导入 2.3.1 及以上。

#### 9.6 之前配置过 localhost.run / cloudflared / wsrv

- 这些现在都不需要了；
- 停掉 cloudflared/SSH 隧道；
- 源地址只用 http://127.0.0.1:8787；
- 公共 wsrv 关闭。

#### 9.7 手机重启后

- 重新打开 Termux；
- termux-wake-lock；
- nohup python avif-proxy-termux.py > ~/avif-proxy.log 2>&1 &
- curl http://127.0.0.1:8787/health 确认 ok；
- Venera 直接看，不用改源设置。

### 10. 日常维护

- Termux 保持后台；
- wake lock 保持；
- 电池优化设为不限制；
- 代理日志变大时可以清空：

```bash
    > ~/avif-proxy.log
```

- 不需要时停止代理：

```bash
    pkill -f avif-proxy-termux.py
```

- 不再使用时，把源设置里的地址清空即可。

### 11. 安全说明

- 代理只监听 127.0.0.1，只有本机可以访问；
- 不要在脚本里把 HOST 改成 0.0.0.0 后暴露到公网；
- /convert 只接收本机源发来的 AVIF，不访问任意 URL；
- 漫画图片不会经过第三方服务器。

### 12. 一句话总结

源用 App 的网络取 AVIF，Termux 里的 ffmpeg 只负责把 AVIF 转成 WebP，
全程 127.0.0.1，不需要电脑、不需要隧道、不需要公共代理。
最终设置只有一行：http://127.0.0.1:8787
