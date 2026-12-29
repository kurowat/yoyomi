#!/usr/bin/env python3
"""Download official publisher icons for series -> assets/publishers/<slug>.png (96x96).
Re-runnable: overwrites existing files. Sources are official sites'
apple-touch-icon / favicon; Google's favicon service only for sites that 403 bots."""
import subprocess, sys, urllib.request
from pathlib import Path

UA = {'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36'}
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'assets' / 'tags'
OUT.mkdir(parents=True, exist_ok=True)

def gws(domain):
    return f'https://www.google.com/s2/favicons?domain={domain}&sz=128'

# tag name -> (slug, source url)
SOURCES = {
    "HERO's Web": ('heros-web', gws('heros-web.com')),
    'pixivコミック': ('pixiv', 'https://www.pixiv.net/apple-touch-icon.png'),
    'ReadRealm': ('readrealm', 'https://readrealm.co/favicon-icon.png'),
    'なろう': ('narou', 'https://static.syosetu.com/view/images/apple-touch-icon-precomposed.png'),
    'アルファポリス': ('alphapolis', gws('www.alphapolis.co.jp')),
    'カクヨム': ('kakuyomu', 'https://kakuyomu.jp/images/brand/favicons/ios-180.png'),
    'カドコミ': ('kadocomi', 'https://comic-walker.com/favicons/apple-touch-icon.png'),
    'コミックDAYS': ('comic-days', 'https://comic-days.com/_next/static/images/apple-touch-icon.8ef0832f.png'),
    'コミックガルド': ('comic-gardo', 'https://comic-gardo.com/images/apple-touch-icon.png'),
    'コミックトレイル': ('comic-trail', 'https://cdn.comic-trail.com/images/apple-touch-icon.png'),
    'コロナEX': ('corona-ex', 'https://to-corona-ex.com/apple-touch-icon.png'),
    'サンデーうぇぶり': ('sunday-webry', 'https://cdn.www.sunday-webry.com/images/apple-touch-icon.png'),
    'チャンピオンクロス': ('champion-cross', gws('championcross.jp')),
    'マガポケ': ('magapoke', 'https://pocket.shonenmagazine.com/img/apple-touch-icon.png'),
    'ヤンジャン＋': ('yanjan-plus', 'https://public.ynjn.jp/web/img/common/favicon.ico'),
    'ヤンチャンWEB': ('yanchan-web', gws('youngchampion.jp')),
    'ヤンマガWEB': ('yanmaga-web', 'https://yanmaga.jp/apple-touch-icon.png'),
    '漫画UP!': ('manga-up', 'https://www.manga-up.com/apple-icon.png'),
    '竹コミ': ('takecomic', gws('takecomic.jp')),
}

for name, (slug, url) in SOURCES.items():
    dst = OUT / f'{slug}.png'
    try:
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=20) as r:
            data = r.read()
            ctype = r.headers.get('Content-Type', '')
        if len(data) < 200 or 'text/html' in ctype:
            print(f'SKIP {name}: suspicious response ({ctype}, {len(data)}b)'); continue
        tmp = OUT / f'.{slug}.src'
        tmp.write_bytes(data)
        r = subprocess.run(['magick', str(tmp), '-resize', '96x96', '-background', 'none',
                            '-gravity', 'center', '-extent', '96x96', str(dst)],
                           capture_output=True, text=True)
        tmp.unlink(missing_ok=True)
        if r.returncode != 0:
            print(f'FAIL {name}: {r.stderr.strip()[:160]}'); continue
        size = subprocess.run(['magick', 'identify', '-format', '%wx%h', str(dst)],
                              capture_output=True, text=True).stdout
        print(f'OK   {name:18s} -> {slug}.png ({size}, {dst.stat().st_size}b)')
    except Exception as e:
        print(f'ERR  {name}: {e}')
