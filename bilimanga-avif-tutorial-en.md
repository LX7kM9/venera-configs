# Bilimanga AVIF Images in Venera

Full-phone Termux local conversion tutorial

**Applies to:**
- Comic source bilimanga.js v2.3.1 or later
- Local proxy avif-proxy-termux.py (with /convert)

**Final working configuration:**
- AVIF conversion service address = http://127.0.0.1:8787
- No PC, no public tunnel, no public image proxy.

### 0. Everyday use after the first success

Recommended: create a one-click start script (only once)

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

Every time the phone reboots or the proxy is stopped, run:

```bash
~/start-proxy.sh
```

If it prints ok, open Venera.

**Case A: the phone has not rebooted and Termux/proxy is still running**
- Just open Venera and read.
- To confirm, run ~/start-proxy.sh; if it prints ok, you are good.
- Do not change the source settings or re-import the source.

**Case B: the phone rebooted, or Termux/proxy was closed**
1. Open Termux.
2. Run ~/start-proxy.sh
(if the script does not exist yet, create it once with the block above)
3. When it prints ok, open Venera. The source setting stays http://127.0.0.1:8787.

If the script fails to start, run manually:

```bash
     termux-wake-lock
     nohup python ~/avif-proxy-termux.py > ~/avif-proxy.log 2>&1 &
     curl http://127.0.0.1:8787/health
```

**Case C: the proxy is running but Venera still does not show images**
- Run ~/start-proxy.sh and confirm it prints ok;
- If it still is not ok: pkill -f avif-proxy-termux.py, then run ~/start-proxy.sh again;
- Force-stop Venera and reopen;
- Check ~/avif-proxy.log for CONVERT;
- Confirm the address is http://127.0.0.1:8787 and public wsrv is OFF.

**You do NOT need to:**
- re-import the comic source;
- re-enter the AVIF conversion service address;
- use localhost.run / cloudflared;
- use a public image proxy.

### 1. How it works

Bilimanga serves chapter images as AVIF. Venera's current Flutter decoder
cannot decode AVIF, so it fails with "Could not decompress image".

The final solution:

1) The comic source (v2.3.1 or later) downloads the original AVIF using
Venera's own network stack, including the app's cookies and Referer.
This is the same path the app uses for normal images, so the image
host accepts it.

2) The source base64-encodes the AVIF and POSTs it to a local proxy on
127.0.0.1:8787. The proxy uses ffmpeg only to decode AVIF and
re-encode it as WebP, then returns the WebP as base64.
The source decodes it and hands it to Venera.

The proxy never fetches the image host itself, so there is no cookie,
hotlink, or rate-limit problem. Everything stays inside the phone.

Source downloads AVIF (app network)
-> base64
-> POST http://127.0.0.1:8787/convert
-> local ffmpeg converts to WebP
-> base64 response
-> source decodes
-> Venera displays

### 2. Files

bilimanga.js              comic source, version 2.3.1 or later
avif-proxy-termux.py      local conversion proxy

Usually in:

/storage/emulated/0/Download/bilimanga.js
/storage/emulated/0/Download/avif-proxy-termux.py

### 3. Install Termux

#### 3.1 Install Termux from F-Droid:
https://f-droid.org/packages/com.termux/

Do not use the outdated Play Store build.

#### 3.2 Update:

```bash
      pkg update
      pkg upgrade -y
```

If a configuration-file prompt appears
(openssl.cnf, sources.list, etc.), press N and Enter to keep
the existing configuration.

#### 3.3 Install Python and ffmpeg:

```bash
      pkg install -y python ffmpeg curl
```

Verify:

```bash
      python --version
      ffmpeg -version
```

### 4. Put the proxy script in Termux home

#### 4.1 Grant storage access:

```bash
      termux-setup-storage
```

Tap Allow when Android asks.

#### 4.2 Copy the script:

```bash
      cp /storage/emulated/0/Download/avif-proxy-termux.py ~/
```

#### 4.3 Verify:

```bash
      ls -l ~/avif-proxy-termux.py
```

If you get Permission denied, run termux-setup-storage again
and allow storage, then retry.

### 5. Start the local proxy

#### 5.1 Run in the background:

```bash
      nohup python avif-proxy-termux.py > ~/avif-proxy.log 2>&1 &
```

#### 5.2 Verify:

```bash
      curl http://127.0.0.1:8787/health
```

It should print ok. If curl is not installed, open
http://127.0.0.1:8787/health in the phone browser.

#### 5.3 Check the log:

cat ~/avif-proxy.log

Expected:

AVIF proxy (Termux) listening on http://127.0.0.1:8787

```bash
        ffmpeg: /data/data/com.termux/files/usr/bin/ffmpeg
```

#### 5.4 If "Address already in use":

```bash
      pkill -f avif-proxy-termux.py
      nohup python avif-proxy-termux.py > ~/avif-proxy.log 2>&1 &
```

Only one proxy may listen on port 8787.

#### 5.5 To see errors in the foreground:

```bash
      pkill -f avif-proxy-termux.py
      python avif-proxy-termux.py
```

Press Ctrl+C to stop.

### 6. Keep Termux alive

#### 6.1 Acquire the wake lock:

```bash
      termux-wake-lock
```

The notification should say "wake lock held".

#### 6.2 On Huawei/Android battery settings:

Settings -> Battery -> App launch -> Termux
Set to manual management and allow:
Auto-launch
Secondary launch
Run in background

Settings -> Battery -> Battery optimization -> Termux
Set to "Don't restrict".

#### 6.3 Lock Termux in the recent-apps screen.

#### 6.4 Do not swipe Termux away from recents and do not stop the proxy.

### 7. Install the comic source

#### 7.1 Open Venera -> Comic Sources.

#### 7.2 Delete any old "哔哩漫画" source first.

#### 7.3 Import:

Source library / Import from file -> choose
/storage/emulated/0/Download/bilimanga.js

#### 7.4 Confirm the source version is 2.3.1 or later.

#### 7.5 Open the source settings and set:

AVIF conversion service address:
http://127.0.0.1:8787
(pre-filled by default; normally no need to change; if cleared, fill it again)

Enable AVIF conversion service:
ON (default; when OFF, the address and public image proxy above are ignored)

Notes:
- http, not https;
- 127.0.0.1, not localhost;
- no trailing slash;
- do not enter the xxxx placeholder.

"Use public wsrv.nl conversion": OFF.

Font size, theme, etc. are independent of this tutorial.

### 8. Open a chapter and verify

#### 8.1 Important: after changing settings, remove Venera from recents
or force-stop it, then reopen. Otherwise the running source
instance may still use the old address.

#### 8.2 Open chapter 1 of the test manga.

#### 8.3 Check the proxy log:

cat ~/avif-proxy.log

A successful conversion looks like:

CONVERT image/webp in=274493B out=...

#### 8.4 Venera should start displaying pages and the progress should
move from 1/51 onward.

#### 8.5 The first image is slower (download AVIF, base64, convert).
Later images use the proxy cache and are faster.

### 9. Troubleshooting

#### 9.1 http://127.0.0.1:8787/health does not return ok

- Proxy not running:

```bash
        ps -ef | grep avif-proxy
```

Start it again if missing.
- Port already in use:

```bash
        pkill -f avif-proxy-termux.py, then start again.
```

- Startup error:
Run it in the foreground to see the traceback.

#### 9.2 No CONVERT in the proxy log

- The source is not posting to the proxy:
Check the address is http://127.0.0.1:8787;
force-stop Venera and reopen.
- The source is not 2.3.1 or later:
Re-import Download/bilimanga.js.
- The proxy receives the request but ffmpeg fails:
Check for CONVERT ERROR in the log.

#### 9.3 CONVERT ERROR

- Verify ffmpeg:

```bash
        ffmpeg -version
```

- Reinstall:

```bash
        pkg install -y ffmpeg
```

- Make sure the proxy script is the latest version
with the /convert endpoint.

#### 9.4 Venera shows 502 / DioException

- Force-stop Venera and reopen;
- Confirm the proxy is on 127.0.0.1:8787;
- Confirm the setting has no https, no trailing slash, no spaces;
- Confirm the source is 2.3.1 or later.

#### 9.5 Still getting AVIF decode errors

- The request is not going through the new proxy;
- Check CONVERT in the log;
- Force-stop Venera;
- Delete the old source and import 2.3.1 or later again.

#### 9.6 Old localhost.run / cloudflared / wsrv setups

- They are no longer needed;
- Stop the cloudflared/SSH tunnels;
- Use only http://127.0.0.1:8787 in the source;
- Keep the public wsrv option OFF.

#### 9.7 After a phone reboot

- Open Termux;
- termux-wake-lock;
- nohup python avif-proxy-termux.py > ~/avif-proxy.log 2>&1 &
- curl http://127.0.0.1:8787/health
- Open Venera; no source changes needed.

### 10. Maintenance

- Keep Termux running in the background;
- Keep the wake lock;
- Battery optimization off;
- Clear the proxy log if it grows:

```bash
    > ~/avif-proxy.log
```

- Stop the proxy when not needed:

```bash
    pkill -f avif-proxy-termux.py
```

- Clear the source setting to disable the proxy.

### 11. Security

- The proxy listens on 127.0.0.1 only;
- Do not change HOST to 0.0.0.0 and expose it to the internet;
- /convert only accepts local AVIF data; it does not fetch arbitrary URLs;
- Comic images never leave the phone.

### 12. One-line summary

The source fetches AVIF with the app's own network; ffmpeg in Termux
only converts AVIF to WebP; everything runs on 127.0.0.1.
No PC, no tunnel, no public proxy.
Final setting: http://127.0.0.1:8787
