#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
哔哩漫画 AVIF -> WebP/JPEG 本地转换代理（全手机方案，Termux 用）

在 Termux 里：
  pkg update && pkg upgrade -y
  pkg install -y python ffmpeg
  termux-wake-lock
  python avif-proxy-termux.py

Venera -> 哔哩漫画 -> 设置 -> AVIF 转换服务地址：
  http://127.0.0.1:8787

可选环境变量：
  PORT=8787
  HOST=127.0.0.1        # 只给本机 Venera 用；要局域网访问改 0.0.0.0
  MOCK=1                # 测试用，不真正转换，返回占位 WebP
  NO_CACHE=1            # 关闭内存缓存
"""

import os
import sys
import time
import shutil
import tempfile
import threading
import base64
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "8787"))
HOST = os.environ.get("HOST", "127.0.0.1")
MOCK = os.environ.get("MOCK") == "1"
NO_CACHE = os.environ.get("NO_CACHE") == "1"

UA = (
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Mobile Safari/537.36"
)
ALLOW_HOSTS = {
    "i.motiezw.com",
    "www.bilimanga.net",
    "www.bilicomic.net",
    "img3.readpai.com",
    "www.linovelib.com",
}

FFMPEG = shutil.which("ffmpeg")
HEIF = shutil.which("heif-convert")

CACHE = {}
CACHE_TTL = 10 * 60
CACHE_MAX = 80
CACHE_LOCK = threading.Lock()

MOCK_WEBP = bytes.fromhex("52494646100000005745425056503820")
LOG_FILE = os.environ.get("LOG_FILE", os.path.expanduser("~/avif-proxy.log"))


def log(msg):
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    print(line, flush=True)
    try:
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def allowed(url):
    try:
        u = urllib.parse.urlparse(url)
        return u.scheme in ("http", "https") and u.hostname in ALLOW_HOSTS
    except Exception:
        return False


def cache_get(key):
    if NO_CACHE:
        return None
    with CACHE_LOCK:
        item = CACHE.get(key)
        if not item:
            return None
        if time.time() > item[2]:
            CACHE.pop(key, None)
            return None
        return item


def cache_set(key, body, mime):
    if NO_CACHE:
        return
    with CACHE_LOCK:
        if len(CACHE) >= CACHE_MAX:
            CACHE.pop(next(iter(CACHE)))
        CACHE[key] = (body, mime, time.time() + CACHE_TTL)


def fetch_upstream(url, referer):
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9",
            "Referer": referer or "https://www.bilimanga.net/",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        status = getattr(resp, "status", 200)
        if status != 200:
            raise RuntimeError(f"upstream HTTP {status}")
        return resp.read()


def convert(data):
    if MOCK:
        return MOCK_WEBP, "image/webp"

    if not data or len(data) < 16:
        raise RuntimeError("upstream empty body")

    tmpdir = tempfile.mkdtemp(prefix="avif-")
    inp = os.path.join(tmpdir, "in.avif")
    with open(inp, "wb") as f:
        f.write(data)

    errors = []

    # 1) ffmpeg -> WebP
    if FFMPEG:
        out = os.path.join(tmpdir, "out.webp")
        cmds = [
            [FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-i", inp,
             "-frames:v", "1", "-c:v", "libwebp", "-quality", "82", out],
            [FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-i", inp,
             "-frames:v", "1", "-f", "webp", out],
        ]
        for cmd in cmds:
            try:
                subprocess_run(cmd)
                if os.path.exists(out) and os.path.getsize(out) > 16:
                    return open(out, "rb").read(), "image/webp"
            except Exception as e:
                errors.append(f"ffmpeg: {e}")
        # 2) ffmpeg -> JPEG（有些 Termux ffmpeg 没编进 libwebp）
        outj = os.path.join(tmpdir, "out.jpg")
        try:
            subprocess_run([
                FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-i", inp,
                "-frames:v", "1", "-q:v", "3", outj,
            ])
            if os.path.exists(outj) and os.path.getsize(outj) > 16:
                return open(outj, "rb").read(), "image/jpeg"
        except Exception as e:
            errors.append(f"ffmpeg-jpg: {e}")

    # 3) heif-convert -> JPEG
    if HEIF:
        outj = os.path.join(tmpdir, "heif.jpg")
        try:
            subprocess_run([HEIF, inp, outj])
            if os.path.exists(outj) and os.path.getsize(outj) > 16:
                return open(outj, "rb").read(), "image/jpeg"
        except Exception as e:
            errors.append(f"heif-convert: {e}")

    raise RuntimeError(
        "没有可用的 AVIF 转换器。请先执行：pkg install -y python ffmpeg"
        + ("；错误：" + " | ".join(errors[-3:]) if errors else "")
    )


def subprocess_run(cmd):
    import subprocess
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60)
    if p.returncode != 0:
        msg = (p.stderr or b"").decode("utf-8", "ignore")[-300:]
        raise RuntimeError(msg or f"exit {p.returncode}")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _send(self, code, body, mime="text/plain; charset=utf-8"):
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "public, max-age=600")
        self.end_headers()
        try:
            self.wfile.write(body)
        except BrokenPipeError:
            pass

    def do_GET(self):
        started = time.time()
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query)
        if parsed.path == "/health":
            return self._send(200, b"ok")
        if parsed.path not in ("/", ""):
            return self._send(404, b"not found")
        url = (qs.get("url") or [""])[0]
        referer = (qs.get("referer") or [""])[0]
        if not url:
            return self._send(400, b"missing url")
        if not allowed(url):
            return self._send(403, b"host not allowed")
        cached = cache_get(url)
        if cached:
            body, mime, _ = cached
            log(f"HIT  {mime} {len(body)}B {int((time.time()-started)*1000)}ms {url}")
            return self._send(200, body, mime)
        try:
            if MOCK:
                body, mime = convert(b"")
            else:
                data = fetch_upstream(url, referer)
                body, mime = convert(data)
            cache_set(url, body, mime)
            log(f"MISS {mime} {len(body)}B {int((time.time()-started)*1000)}ms {url}")
            return self._send(200, body, mime)
        except Exception as e:
            log(f"ERROR {e} {url}")
            return self._send(502, f"convert failed: {e}".encode("utf-8"))

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path != "/convert":
            return self._send(404, b"not found")
        try:
            length = int(self.headers.get("Content-Length", "0") or 0)
            raw = self.rfile.read(length) if length > 0 else b""
            data = base64.b64decode(raw)
            body, mime = convert(data)
            out = base64.b64encode(body)
            log(f"CONVERT {mime} in={len(data)}B out={len(body)}B")
            return self._send(200, out, "text/plain; charset=ascii")
        except Exception as e:
            log(f"CONVERT ERROR {e}")
            return self._send(500, f"convert failed: {e}".encode("utf-8"))

    def log_message(self, fmt, *args):
        pass


def main():
    if not FFMPEG and not HEIF and not MOCK:
        print("警告：未找到 ffmpeg / heif-convert，转换会失败。", flush=True)
        print("请先运行：pkg install -y python ffmpeg", flush=True)
    print(f"AVIF proxy (Termux) listening on http://{HOST}:{PORT}", flush=True)
    print(f"  ffmpeg: {FFMPEG or '未安装'}", flush=True)
    print(f"  heif-convert: {HEIF or '未安装'}", flush=True)
    print(f"  health: http://127.0.0.1:{PORT}/health", flush=True)
    print("Venera 设置：AVIF 转换服务地址 = http://127.0.0.1:%d" % PORT, flush=True)
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nbye", flush=True)


if __name__ == "__main__":
    main()
