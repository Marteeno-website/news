#!/usr/bin/env python3
"""Genera il sito news.martinocicerani.com dagli articoli in articoli/*.md.

Ogni articolo è un file markdown con un'intestazione così:

    ---
    titolo: Titolo dell'articolo
    data: 2026-12-03
    lingua: it            (it oppure en)
    sommario: Una o due frasi per l'elenco, i social e l'anteprima di LinkedIn.
    immagine: https://...  (facoltativa, oppure /immagini/nome.jpg)
    fonte: https://...     (facoltativa: da dove viene la notizia)
    tag: AI, strumenti     (facoltativi, separati da virgola)
    ---
    Testo in markdown.

Uscita in _site/: elenco IT (/) ed EN (/en/), una pagina per articolo, feed.json (letto dal sito principale e
dagli agenti social), rss.xml, sitemap.xml. L'HTML scritto dentro gli articoli non passa: viene mostrato come testo.
"""
import html
import json
import re
import shutil
import sys
from datetime import date, datetime, timezone
from pathlib import Path

import markdown

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "_site"
SITE = "https://news.martinocicerani.com"
MAIN = "https://www.martinocicerani.com"
AUTHOR = "Martino Cicerani"
e = html.escape

T = {
    "it": {"title": "News — Martino Cicerani", "h": "News", "home": "/", "main": MAIN + "/",
           "p": "Notizie su AI e strumenti digitali, scelte e commentate da Martino Cicerani. Dalla più recente.",
           "empty": "Le prime news arrivano a breve.", "read": "Leggi", "back": "Tutte le news", "source": "Fonte",
           "site": "Sito di Martino", "other": ("EN", "/en/"), "rss": "/rss.xml", "date": "%d/%m/%Y"},
    "en": {"title": "News — Martino Cicerani", "h": "News", "home": "/en/", "main": MAIN + "/en/",
           "p": "News on AI and digital tools, picked and commented by Martino Cicerani. Newest first.",
           "empty": "The first news is coming soon.", "read": "Read", "back": "All news", "source": "Source",
           "site": "Martino's website", "other": ("IT", "/"), "rss": "/en/rss.xml", "date": "%d %b %Y"},
}


def parse(path):
    """Intestazione 'chiave: valore' tra due righe '---', poi il testo."""
    raw = path.read_text(encoding="utf-8").replace("\r\n", "\n")
    meta, body = {}, raw
    m = re.match(r"^---\n(.*?)\n---\n?(.*)$", raw, re.S)
    if m:
        for line in m.group(1).split("\n"):
            if ":" in line:
                k, v = line.split(":", 1)
                meta[k.strip().lower()] = v.strip()
        body = m.group(2)
    return meta, body


def slugify(s):
    s = s.lower()
    for a, b in (("à", "a"), ("è", "e"), ("é", "e"), ("ì", "i"), ("ò", "o"), ("ù", "u")):
        s = s.replace(a, b)
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:80] or "articolo"


SAFE_URL = re.compile(r"^(https?://|/|#|mailto:)", re.I)


def render(body):
    # niente HTML scritto a mano: '<' diventa testo (gli articoli possono arrivare da agenti e fonti esterne)
    src = body.replace("&", "&amp;").replace("<", "&lt;")
    out = markdown.markdown(src, extensions=["extra", "sane_lists"], output_format="html")
    # solo link sicuri; quelli esterni si aprono in una nuova scheda
    def fix(m):
        url = html.unescape(m.group(1))
        if not SAFE_URL.match(url):
            return 'href="#"'
        ext = url.lower().startswith("http") and not url.startswith(SITE)
        return f'href="{e(url)}"' + (' target="_blank" rel="noopener nofollow"' if ext else "")
    out = re.sub(r'href="([^"]*)"', fix, out)
    out = re.sub(r'src="([^"]*)"', lambda m: f'src="{e(html.unescape(m.group(1)))}" loading="lazy"' if SAFE_URL.match(html.unescape(m.group(1))) else 'src=""', out)
    return out


def load():
    arts, seen = [], set()
    for p in sorted((ROOT / "articoli").glob("*.md")):
        meta, body = parse(p)
        title = meta.get("titolo") or meta.get("title")
        if not title:
            print(f"! {p.name}: manca il titolo, saltato", file=sys.stderr)
            continue
        lang = (meta.get("lingua") or meta.get("lang") or "it").lower()
        lang = lang if lang in T else "it"
        try:
            d = date.fromisoformat((meta.get("data") or meta.get("date") or "")[:10])
        except ValueError:
            d = date.today()
        # il nome del file può iniziare con la data (2026-12-03-titolo.md): nell'indirizzo resta solo il titolo
        slug = slugify(meta.get("slug") or re.sub(r"^\d{4}-\d{2}-\d{2}-", "", p.stem))
        path = ("/en/" if lang == "en" else "/") + slug + "/"
        if path in seen:
            print(f"! {p.name}: indirizzo {path} già usato, saltato", file=sys.stderr)
            continue
        seen.add(path)
        img = meta.get("immagine") or meta.get("image") or ""
        if img and not SAFE_URL.match(img):
            img = ""
        src = meta.get("fonte") or meta.get("source") or ""
        if src and not src.lower().startswith(("http://", "https://")):
            src = ""
        arts.append({
            "file": p.name, "id": slug, "lang": lang, "date": d.isoformat(), "d": d, "title": title,
            "summary": meta.get("sommario") or meta.get("summary") or "",
            "image": (SITE + img) if img.startswith("/") else img, "source": src,
            "tags": [t.strip() for t in (meta.get("tag") or meta.get("tags") or "").split(",") if t.strip()],
            "path": path, "url": SITE + path, "html": render(body),
        })
    arts.sort(key=lambda a: (a["d"], a["title"]), reverse=True)
    return arts


def head(lang, title, desc, path, og_type="website", image="", extra=""):
    other = "en" if lang == "it" else "it"
    return f"""<!DOCTYPE html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' https: data:; style-src 'self'; font-src 'self'; script-src 'none'; base-uri 'none'; form-action 'none'">
<title>{e(title)}</title>
<meta name="description" content="{e(desc)}">
<link rel="canonical" href="{SITE}{path}">
<meta property="og:type" content="{og_type}">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:url" content="{SITE}{path}">
<meta property="og:site_name" content="Martino Cicerani · News">
<meta property="og:locale" content="{'it_IT' if lang == 'it' else 'en_GB'}">
{f'<meta property="og:image" content="{e(image)}">' if image else ''}
<meta name="twitter:card" content="{'summary_large_image' if image else 'summary'}">
<link rel="alternate" type="application/rss+xml" title="News" href="{T[lang]['rss']}">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
<link rel="preload" href="/fonts/space-grotesk.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">
{extra}
</head>"""


def header(lang, alt_href):
    t = T[lang]
    o_label, _ = t["other"]
    return f"""<header class="top"><div class="wrap bar">
<a class="brand" href="{t['home']}"><img src="/assets/logo.svg" alt="" width="34" height="34"><span>martino.cicerani <b>/ news</b></span></a>
<nav><a href="{alt_href}" lang="{o_label.lower()}" hreflang="{o_label.lower()}">{o_label}</a><a class="to-main" href="{t['main']}">{t['site']} →</a></nav>
</div></header>"""


def footer(lang):
    return f"""<footer class="foot"><div class="wrap">© {date.today().year} {AUTHOR} · <a href="{T[lang]['main']}">martinocicerani.com</a> · <a href="{T[lang]['rss']}">RSS</a></div></footer>
</body>
</html>
"""


def fmt(d, lang):
    if lang == "it":
        mesi = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"]
        return f"{d.day} {mesi[d.month - 1]} {d.year}"
    return d.strftime("%-d %b %Y")


def list_page(lang, arts):
    t = T[lang]
    items = []
    for a in arts:
        img = f'<img src="{e(a["image"])}" alt="" loading="lazy">' if a["image"] else ""
        tags = "".join(f"<span>{e(x)}</span>" for x in a["tags"])
        items.append(f"""<li class="item"><a href="{a['path']}">{img}<div>
<time datetime="{a['date']}">{fmt(a['d'], lang)}</time>
<h2>{e(a['title'])}</h2>
<p>{e(a['summary'])}</p>
{f'<p class="tags">{tags}</p>' if tags else ''}
</div></a></li>""")
    body = "".join(items) or f'<li class="empty">{e(t["empty"])}</li>'
    alt = T["en" if lang == "it" else "it"]["home"]
    return f"""{head(lang, t['title'], t['p'], t['home'])}
<body>
{header(lang, alt)}
<main class="wrap main">
<p class="eyebrow">martinocicerani.com</p>
<h1>{t['h']}</h1>
<p class="intro">{e(t['p'])}</p>
<ol class="list">{body}</ol>
</main>
{footer(lang)}"""


def article_page(a, arts):
    lang, t = a["lang"], T[a["lang"]]
    ld = {"@context": "https://schema.org", "@type": "BlogPosting", "headline": a["title"], "description": a["summary"],
          "datePublished": a["date"], "inLanguage": lang, "mainEntityOfPage": a["url"],
          "author": {"@type": "Person", "name": AUTHOR, "url": MAIN + "/"}}
    if a["image"]:
        ld["image"] = a["image"]
    ld_json = json.dumps(ld, ensure_ascii=False).replace("</", "<\\/")
    extra = f'<script type="application/ld+json">{ld_json}</script>'
    img = f'<img class="hero" src="{e(a["image"])}" alt="">' if a["image"] else ""
    src = f'<p class="source">{t["source"]}: <a href="{e(a["source"])}" target="_blank" rel="noopener nofollow">{e(a["source"])}</a></p>' if a["source"] else ""
    tags = "".join(f"<span>{e(x)}</span>" for x in a["tags"])
    return f"""{head(lang, a['title'] + ' — Martino Cicerani', a['summary'] or a['title'], a['path'], 'article', a['image'], extra)}
<body>
{header(lang, T['en' if lang == 'it' else 'it']['home'])}
<main class="wrap main art">
<p><a class="back" href="{t['home']}">← {t['back']}</a></p>
<time datetime="{a['date']}">{fmt(a['d'], lang)}</time>
<h1>{e(a['title'])}</h1>
{f'<p class="lead">{e(a["summary"])}</p>' if a['summary'] else ''}
{img}
<div class="body">{a['html']}</div>
{src}
{f'<p class="tags">{tags}</p>' if tags else ''}
<p class="by">{AUTHOR} · <a href="{t['main']}">martinocicerani.com</a></p>
</main>
{footer(lang)}"""


def rss(lang, arts):
    t = T[lang]
    items = "".join(f"""<item><title>{e(a['title'])}</title><link>{a['url']}</link><guid>{a['url']}</guid>
<pubDate>{datetime(a['d'].year, a['d'].month, a['d'].day, 8, tzinfo=timezone.utc).strftime('%a, %d %b %Y %H:%M:%S +0000')}</pubDate>
<description>{e(a['summary'])}</description></item>""" for a in arts if a["lang"] == lang)
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>{e(t['title'])}</title><link>{SITE}{t['home']}</link><description>{e(t['p'])}</description><language>{lang}</language>
{items}
</channel></rss>
"""


def write(rel, text):
    p = OUT / rel.lstrip("/")
    if rel.endswith("/"):
        p = p / "index.html"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    for d in ("fonts", "assets", "editor", "immagini"):
        if (ROOT / d).exists():
            shutil.copytree(ROOT / d, OUT / d)
    for f in ("style.css", "CNAME", "robots.txt", "404.html"):
        if (ROOT / f).exists():
            shutil.copy(ROOT / f, OUT / f)
    arts = load()
    for lang in T:
        mine = [a for a in arts if a["lang"] == lang]
        write(T[lang]["home"], list_page(lang, mine))
        write("/rss.xml" if lang == "it" else "/en/rss.xml", rss(lang, arts))
    for a in arts:
        write(a["path"], article_page(a, arts))
    # feed per il sito principale e per gli agenti social
    feed = [{k: a[k] for k in ("id", "lang", "date", "title", "summary", "url", "image", "source", "tags")} for a in arts]
    (OUT / "feed.json").write_text(json.dumps(feed, ensure_ascii=False, indent=1), encoding="utf-8")
    urls = [SITE + "/", SITE + "/en/"] + [a["url"] for a in arts]
    (OUT / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                                     + "".join(f"<url><loc>{u}</loc></url>" for u in urls) + "</urlset>\n", encoding="utf-8")
    print(f"ok: {len(arts)} articoli")


if __name__ == "__main__":
    main()
