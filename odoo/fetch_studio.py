import glob
import html
import os
import re
import subprocess
import time
import urllib.request

OUT = os.path.dirname(os.path.abspath(__file__))

# Fetch lessons dynamically from odoo slides page
url = "https://www.odoo.com/slides/studio-31"
req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
page_html = urllib.request.urlopen(req, timeout=15).read().decode('utf-8', errors='replace')
raw_lessons = re.findall(r'<a class="o_wslides_js_slides_list_slide_link" href="([^"]+)">\s*<span>([^<]+)</span>', page_html)
LESSONS = [html.unescape(title.strip()) for _, title in raw_lessons]

print(f"Found {len(LESSONS)} lessons from {url}:")
for i, l in enumerate(LESSONS, 1):
    print(f"  {i}. {l}")

BASE = ["yt-dlp", "--js-runtimes", "node", "--extractor-args", "youtube:player_client=android"]

def run(args):
    return subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace")

def choose_video(title):
    p = run(BASE + [f"ytsearch5:{title} Odoo Studio", "--flat-playlist", "--print", "%(id)s|||%(title)s|||%(channel)s", "--no-playlist"])
    rows = [line.split("|||", 2) for line in p.stdout.splitlines() if "|||" in line]
    candidates = [r for r in rows if len(r) == 3 and "odoo" in r[2].lower() and title.lower() in r[1].lower()]
    if not candidates:
        candidates = [r for r in rows if len(r) == 3 and "odoo" in r[2].lower()]
    if not candidates:
        # Fallback without channel filter
        candidates = [r for r in rows if len(r) == 3]
    return (candidates[0][0], candidates[0][1]) if candidates else (None, None)

def clean_vtt(path):
    seen, lines = set(), []
    with open(path, encoding="utf-8", errors="replace") as f:
        for raw in f:
            s = raw.strip()
            if not s or s.startswith(("WEBVTT", "Kind:", "Language:", "NOTE")) or re.fullmatch(r"\d+", s) or "-->" in s:
                continue
            s = re.sub(r"<[^>]+>", "", s).strip()
            if s and s not in seen:
                seen.add(s)
                lines.append(s)
    return " ".join(lines)

results = []
for n, title in enumerate(LESSONS, 1):
    vid, found_title = choose_video(title)
    if not vid:
        print(f"[{n}/{len(LESSONS)}] NOT FOUND: {title}", flush=True)
        results.append((title, None, None, "video not found"))
        continue
    print(f"[{n}/{len(LESSONS)}] {title} => {vid} ({found_title})", flush=True)
    prefix = os.path.join(OUT, f"Odoo-Studio-{vid}")
    p = run(BASE + ["--skip-download", "--write-sub", "--write-auto-sub", "--sub-lang", "en", "--sub-format", "vtt/best", "--output", prefix + ".%(ext)s", f"https://www.youtube.com/watch?v={vid}"])
    vtts = glob.glob(prefix + "*.vtt")
    text = clean_vtt(vtts[0]) if vtts else None
    results.append((title, vid, found_title, text))
    print(f"    {'OK: '+str(len(text))+' chars' if text else 'NO ENGLISH SUBTITLES'}", flush=True)
    if n < len(LESSONS):
        time.sleep(2)

out = os.path.join(OUT, "Odoo-Studio.txt")
with open(out, "w", encoding="utf-8") as f:
    for i, (title, vid, found_title, text) in enumerate(results):
        f.write(f"{title}\n{'='*len(title)}\n")
        if vid:
            f.write(f"https://www.youtube.com/watch?v={vid}\n")
            if found_title and title.lower() not in found_title.lower():
                f.write(f"Matched video title: {found_title}\n")
        f.write("\n" + (text if text else "[No English subtitles available or video not found]") + "\n")
        if i < len(results)-1:
            f.write("\n\n")
print(f"SAVED: {out}")
