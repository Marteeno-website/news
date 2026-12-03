# News — news.martinocicerani.com

Sito delle news di Martino Cicerani, pubblicato gratis con GitHub Pages. Ogni modifica a `main` rigenera il sito in circa un minuto
(`.github/workflows/pubblica.yml`). Pubblicare una news **non consuma crediti Netlify**.

## Come funziona
- **Bozze**: nella repo **privata** `news-bozze`, cartella `bozze/`. Le scrivono gli agenti o Martino.
- **Redazione**: <https://news.martinocicerani.com/editor/> (installabile sul telefono). Elenca le bozze, le fa correggere con anteprima,
  e con **Pubblica** sposta il file in `articoli/` di questa repo e lo toglie dalle bozze. **Ritira in bozza** fa il contrario.
- **Articoli pubblicati**: `articoli/*.md` in questa repo. Immagini caricate dall'editor: `immagini/` (ridotte a 1600 px).
- **Uscite** del sito: elenco IT `/`, elenco EN `/en/`, una pagina per articolo (con anteprima per LinkedIn), `feed.json`, `rss.xml`, `en/rss.xml`, `sitemap.xml`.
- Il sito principale (www.martinocicerani.com) legge `feed.json` per il riquadro NEWS.

## Formato di un articolo (uguale per bozze e pubblicati)
Nome file: `AAAA-MM-GG-titolo-breve.md` (la data nel nome non finisce nell'indirizzo).

```
---
titolo: Titolo dell'articolo
data: 2026-12-03
lingua: it
sommario: Una o due frasi: elenco, social e anteprima di LinkedIn.
immagine: https://… oppure /immagini/nome.jpg   (facoltativa)
fonte: https://…                                (facoltativa)
tag: AI, strumenti                              (facoltativi)
---
Testo in markdown: ## sottotitoli, **grassetto**, [link](https://…), elenchi con -.
```
Il codice HTML scritto dentro un articolo viene mostrato come testo e i link non http(s) vengono disattivati:
gli articoli possono arrivare da agenti e da fonti esterne.

## Per gli agenti
- **Scrivere una bozza**: `PUT https://api.github.com/repos/Marteeno-website/news-bozze/contents/bozze/<file>.md`
  con il contenuto in base64 e un token fine-grained limitato a `news-bozze` (Contents: read and write). Gli agenti non scrivono in `news`:
  la pubblicazione la decide Martino dall'editor.
- **Leggere quello che è stato pubblicato** (per LinkedIn, Instagram, TikTok, newsletter): `https://news.martinocicerani.com/feed.json`
  (campi: id, lang, date, title, summary, url, image, source, tags; dal più recente) oppure gli RSS.

## In locale
`pip install markdown && python3 tools/build.py` → sito in `_site/`.
