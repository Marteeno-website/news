/* Redazione delle news: legge le bozze dalla repo privata, le fa modificare e le pubblica nella repo pubblica.
   Tutto passa dall'API di GitHub con un token personale salvato solo in questo browser.
   Pubblicare = scrivere il file in news/articoli/ (GitHub Actions rigenera il sito in circa un minuto)
   e togliere la bozza da news-bozze/bozze/. */
'use strict';
(function () {
  const app = document.getElementById('app');
  const toastEl = document.getElementById('toast');
  const CFG_KEY = 'nw.cfg';
  const DEF = { owner: 'Marteeno-website', pub: 'news', drafts: 'news-bozze', token: '' };
  const SITE = 'https://news.martinocicerani.com';
  const cfg = () => Object.assign({}, DEF, JSON.parse(localStorage.getItem(CFG_KEY) || '{}'));

  /* ---------- utilità ---------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const k in attrs || {}) {
      if (k.startsWith('on')) n.addEventListener(k.slice(2), attrs[k]);
      else if (k === 'html') n.innerHTML = attrs[k];
      else if (attrs[k] !== false && attrs[k] != null) n.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    }
    kids.flat().forEach((c) => { if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(c)); });
    return n;
  }
  let toastT;
  function toast(msg, bad) {
    toastEl.textContent = msg; toastEl.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(toastT); toastT = setTimeout(() => { toastEl.className = ''; }, bad ? 7000 : 3500);
  }
  const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  function slugify(s) {
    return (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'articolo';
  }
  const b64enc = (text) => { const b = new TextEncoder().encode(text); let s = ''; b.forEach((x) => { s += String.fromCharCode(x); }); return btoa(s); };
  const b64dec = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, '')), (c) => c.charCodeAt(0)));

  /* ---------- formato dei file ---------- */
  const FIELDS = ['titolo', 'data', 'lingua', 'sommario', 'immagine', 'fonte', 'tag'];
  function parse(raw) {
    raw = raw.replace(/\r\n/g, '\n');
    const meta = {}; let body = raw;
    const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    if (m) {
      m[1].split('\n').forEach((line) => { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim(); });
      body = m[2];
    }
    return { meta, body };
  }
  function serialize(meta, body) {
    const lines = FIELDS.filter((k) => meta[k]).map((k) => k + ': ' + String(meta[k]).replace(/\n/g, ' ').trim());
    return '---\n' + lines.join('\n') + '\n---\n' + body.replace(/\r\n/g, '\n').trim() + '\n';
  }

  /* ---------- API GitHub ---------- */
  async function gh(method, repo, path, body) {
    const c = cfg();
    const r = await fetch(`https://api.github.com/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(repo)}/contents/${path}`, {
      method, headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      body: body ? JSON.stringify(body) : undefined, cache: 'no-store',
    });
    if (r.status === 404 && method === 'GET') return null;
    if (!r.ok) {
      let msg = r.status + '';
      try { msg += ' ' + (await r.json()).message; } catch (x) {}
      const err = new Error(msg); err.status = r.status; throw err;
    }
    return r.status === 204 ? null : r.json();
  }
  const getFile = async (repo, path) => { const f = await gh('GET', repo, path); return f ? { sha: f.sha, text: b64dec(f.content) } : null; };
  const putFile = (repo, path, text, sha, message) => gh('PUT', repo, path, { message, content: b64enc(text), sha: sha || undefined });
  const putBin = (repo, path, b64, message) => gh('PUT', repo, path, { message, content: b64 });
  const delFile = (repo, path, sha, message) => gh('DELETE', repo, path, { message, sha });
  async function listDir(repo, dir) {
    const r = await gh('GET', repo, dir);
    return (r || []).filter((f) => f.type === 'file' && f.name.endsWith('.md'));
  }
  function explain(err) {
    if (err.status === 401) return 'Token non valido o scaduto: aggiornalo in ⚙.';
    if (err.status === 403) return 'Il token non ha il permesso di scrivere in queste repo.';
    if (err.status === 409 || err.status === 422) return "Il file è stato modificato altrove: ricarica l'elenco e riprova.";
    return 'Errore: ' + err.message;
  }

  /* ---------- anteprima markdown (solo testo sicuro: niente HTML) ---------- */
  function inline(s) {
    s = esc(s);
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/!\[([^\]]*)\]\(((?:https:\/\/|\/)[^)\s]+)\)/g, '<img alt="$1" src="$2">');
    s = s.replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/|#)[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    return s;
  }
  function md(src) {
    const out = []; let list = null, para = [];
    const flush = () => { if (para.length) { out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; } if (list) { out.push('</' + list + '>'); list = null; } };
    src.replace(/\r\n/g, '\n').split('\n').forEach((line) => {
      let m;
      if (!line.trim()) return flush();
      if ((m = line.match(/^(#{1,3})\s+(.*)/))) { flush(); const n = Math.min(3, m[1].length + 1); out.push(`<h${n}>${inline(m[2])}</h${n}>`); return; }
      if ((m = line.match(/^>\s?(.*)/))) { flush(); out.push('<blockquote>' + inline(m[1]) + '</blockquote>'); return; }
      if ((m = line.match(/^\s*[-*]\s+(.*)/)) || (m = line.match(/^\s*\d+[.)]\s+(.*)/))) {
        if (para.length) { out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; }
        const t = /^\s*\d/.test(line) ? 'ol' : 'ul';
        if (list !== t) { if (list) out.push('</' + list + '>'); out.push('<' + t + '>'); list = t; }
        out.push('<li>' + inline(m[1]) + '</li>'); return;
      }
      if (list) { out.push('</' + list + '>'); list = null; }
      para.push(line.trim());
    });
    flush();
    return out.join('');
  }

  /* ---------- immagini: ridotte nel browser prima di caricarle ---------- */
  function shrink(file) {
    return new Promise((resolve, reject) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const max = 1600, k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.82).split(',')[1]);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('immagine non leggibile')); };
      img.src = url;
    });
  }

  /* ---------- viste ---------- */
  function setup() {
    const c = cfg();
    const f = el('form', { class: 'card', onsubmit: (ev) => {
      ev.preventDefault();
      const d = new FormData(f);
      const next = { owner: d.get('owner').trim(), pub: d.get('pub').trim(), drafts: d.get('drafts').trim(), token: d.get('token').trim() || c.token };
      localStorage.setItem(CFG_KEY, JSON.stringify(next)); toast('Impostazioni salvate'); location.hash = '#/';
    } },
      el('h1', null, 'Impostazioni'),
      el('p', { class: 'hint' }, 'Serve un token GitHub "fine-grained" che possa leggere e scrivere i contenuti delle due repo delle news. Resta salvato solo in questo browser.'),
      el('label', null, 'Token GitHub', el('input', { name: 'token', type: 'password', autocomplete: 'off', placeholder: c.token ? '•••• salvato (lascia vuoto per non cambiarlo)' : 'github_pat_…' })),
      el('label', null, 'Organizzazione o account', el('input', { name: 'owner', value: c.owner, required: true })),
      el('div', { class: 'row2' },
        el('label', null, 'Repo pubblica (sito)', el('input', { name: 'pub', value: c.pub, required: true })),
        el('label', null, 'Repo privata (bozze)', el('input', { name: 'drafts', value: c.drafts, required: true }))),
      el('div', { class: 'acts' }, el('button', { class: 'btn', type: 'submit' }, 'Salva'),
        c.token ? el('button', { class: 'btn ghost', type: 'button', onclick: () => { localStorage.removeItem(CFG_KEY); toast('Token rimosso da questo browser'); setup(); } }, 'Rimuovi token') : null));
    app.replaceChildren(f);
  }

  let cache = null; // { drafts: [...], pub: [...] }
  async function loadAll(force) {
    if (cache && !force) return cache;
    const c = cfg();
    const read = async (repo, dir, where) => {
      const files = await listDir(repo, dir);
      return Promise.all(files.map(async (f) => {
        const file = await getFile(repo, f.path);
        const p = parse(file.text);
        return { where, repo, path: f.path, name: f.name, sha: file.sha, meta: p.meta, body: p.body };
      }));
    };
    const [drafts, pub] = await Promise.all([read(c.drafts, 'bozze', 'bozza'), read(c.pub, 'articoli', 'pubblicato')]);
    const byDate = (a, b) => (b.meta.data || '').localeCompare(a.meta.data || '');
    cache = { drafts: drafts.sort(byDate), pub: pub.sort(byDate) };
    return cache;
  }

  async function list(tab) {
    tab = tab || 'bozze';
    app.replaceChildren(el('p', { class: 'hint' }, 'Carico…'));
    let data;
    try { data = await loadAll(); } catch (err) { app.replaceChildren(el('div', { class: 'card' }, el('p', null, explain(err)), el('a', { class: 'btn', href: '#/impostazioni' }, 'Impostazioni'))); return; }
    const items = tab === 'bozze' ? data.drafts : data.pub;
    const row = (a) => el('li', null, el('a', { href: '#/modifica/' + (a.where === 'bozza' ? 'b/' : 'p/') + encodeURIComponent(a.name) },
      el('span', { class: 'pill ' + (a.meta.lingua === 'en' ? 'en' : 'it') }, (a.meta.lingua || 'it').toUpperCase()),
      el('strong', null, a.meta.titolo || a.name),
      el('small', null, (a.meta.data || 'senza data') + (a.meta.sommario ? ' · ' + a.meta.sommario : ''))));
    app.replaceChildren(
      el('div', { class: 'head' },
        el('h1', null, 'Redazione'),
        el('a', { class: 'btn', href: '#/nuovo' }, '+ Nuovo articolo')),
      el('div', { class: 'tabs', role: 'tablist' },
        el('a', { href: '#/bozze', role: 'tab', 'aria-selected': tab === 'bozze' ? 'true' : 'false' }, `Bozze (${data.drafts.length})`),
        el('a', { href: '#/pubblicati', role: 'tab', 'aria-selected': tab === 'pubblicati' ? 'true' : 'false' }, `Pubblicati (${data.pub.length})`),
        el('button', { class: 'link', type: 'button', onclick: async () => { cache = null; list(tab); } }, '↻ Aggiorna')),
      items.length ? el('ul', { class: 'items' }, items.map(row))
        : el('p', { class: 'empty' }, tab === 'bozze' ? 'Nessuna bozza. Gli agenti le salvano in news-bozze/bozze/, oppure creane una con "+ Nuovo articolo".' : 'Ancora nessun articolo pubblicato.'));
  }

  async function edit(kind, name) {
    let art;
    if (kind === 'nuovo') art = { where: 'nuovo', meta: { data: today(), lingua: 'it' }, body: '' };
    else {
      const data = await loadAll().catch((err) => { toast(explain(err), true); return null; });
      if (!data) return;
      art = (kind === 'b' ? data.drafts : data.pub).find((a) => a.name === name);
      if (!art) { toast('Articolo non trovato: forse è stato spostato. Ricarico.', true); cache = null; location.hash = '#/'; return; }
    }
    const m = art.meta;
    const field = (k, label, attrs) => el('label', null, label, el('input', Object.assign({ name: k, value: m[k] || '' }, attrs || {})));
    const body = el('textarea', { name: 'body', rows: 18, spellcheck: 'true' }); body.value = art.body || '';
    const prev = el('div', { class: 'preview body', hidden: true });
    const imgIn = el('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
      const file = imgIn.files[0]; if (!file) return;
      const c = cfg(), slug = slugify(f.elements.titolo.value || 'immagine');
      try {
        toast('Carico l\'immagine…');
        const b64 = await shrink(file), path = `immagini/${slug}-${Date.now().toString(36)}.jpg`;
        await putBin(c.pub, path, b64, 'Immagine per ' + slug);
        f.elements.immagine.value = '/' + path; toast('Immagine caricata: sarà online con la prossima pubblicazione');
      } catch (err) { toast(explain(err), true); }
      imgIn.value = '';
    } });
    const isPub = art.where === 'pubblicato';
    const f = el('form', { class: 'card editor', onsubmit: (ev) => ev.preventDefault() },
      el('p', { class: 'state ' + (isPub ? 'pub' : 'draft') }, isPub ? 'Pubblicato' : art.where === 'nuovo' ? 'Nuovo articolo' : 'Bozza', art.name ? el('code', null, art.name) : null),
      field('titolo', 'Titolo', { required: true, maxlength: 140 }),
      el('div', { class: 'row3' },
        el('label', null, 'Lingua', el('select', { name: 'lingua' }, el('option', { value: 'it', selected: m.lingua !== 'en' }, 'Italiano'), el('option', { value: 'en', selected: m.lingua === 'en' }, 'English'))),
        field('data', 'Data', { type: 'date' }),
        field('tag', 'Tag (separati da virgola)')),
      el('label', null, 'Sommario (elenco, social, anteprima LinkedIn)', (() => { const t = el('textarea', { name: 'sommario', rows: 2, maxlength: 300 }); t.value = m.sommario || ''; return t; })()),
      el('div', { class: 'row2' },
        el('label', null, 'Immagine (link o carica)', el('span', { class: 'with-btn' }, el('input', { name: 'immagine', value: m.immagine || '', placeholder: 'https://… oppure /immagini/…' }),
          el('button', { class: 'btn ghost', type: 'button', onclick: () => imgIn.click() }, 'Carica'))),
        field('fonte', 'Fonte (link)', { type: 'url', placeholder: 'https://…' })),
      imgIn,
      el('div', { class: 'bodyhead' }, el('span', null, 'Testo (markdown: ## titolo, **grassetto**, [link](https://…), - elenco)'),
        el('button', { class: 'link', type: 'button', onclick: () => {
          const show = prev.hidden; prev.hidden = !show; body.hidden = show;
          if (show) prev.innerHTML = md(body.value);
        } }, 'Anteprima / Testo')),
      body, prev,
      el('div', { class: 'acts' },
        !isPub ? el('button', { class: 'btn ghost', type: 'button', onclick: () => save('bozza') }, 'Salva bozza') : null,
        el('button', { class: 'btn', type: 'button', onclick: () => save('pubblica') }, isPub ? 'Aggiorna online' : 'Pubblica'),
        isPub ? el('button', { class: 'btn ghost', type: 'button', onclick: () => save('ritira') }, 'Ritira in bozza') : null,
        art.where === 'bozza' ? el('button', { class: 'btn danger', type: 'button', onclick: () => remove() }, 'Elimina bozza') : null,
        el('a', { class: 'link', href: '#/' }, 'Annulla')));
    app.replaceChildren(f);

    function collect() {
      const meta = {};
      FIELDS.forEach((k) => { if (f.elements[k]) meta[k] = f.elements[k].value.trim(); });
      if (!meta.titolo) { toast('Serve almeno il titolo', true); f.elements.titolo.focus(); return null; }
      if (meta.fonte && !/^https?:\/\//i.test(meta.fonte)) { toast('La fonte deve essere un link http(s)', true); return null; }
      return { meta, text: serialize(meta, body.value) };
    }
    async function save(action) {
      const d = collect(); if (!d) return;
      const c = cfg();
      const name = art.name || (d.meta.data || today()) + '-' + slugify(d.meta.titolo) + '.md';
      const btns = f.querySelectorAll('button'); btns.forEach((b) => { b.disabled = true; });
      try {
        if (action === 'bozza') {
          await putFile(c.drafts, 'bozze/' + name, d.text, art.where === 'bozza' ? art.sha : null, 'Bozza: ' + d.meta.titolo);
          toast('Bozza salvata');
        } else if (action === 'pubblica') {
          const existing = await getFile(c.pub, 'articoli/' + name);
          if (existing && !isPub && !confirm('Esiste già un articolo pubblicato con questo nome file. Sostituirlo?')) { btns.forEach((b) => { b.disabled = false; }); return; }
          await putFile(c.pub, 'articoli/' + name, d.text, existing && existing.sha, (isPub ? 'Aggiorna: ' : 'Pubblica: ') + d.meta.titolo);
          if (art.where === 'bozza') await delFile(c.drafts, 'bozze/' + name, art.sha, 'Pubblicata: ' + d.meta.titolo);
          const url = SITE + (d.meta.lingua === 'en' ? '/en/' : '/') + slugify(name.replace(/\.md$/, '').replace(/^\d{4}-\d{2}-\d{2}-/, '')) + '/';
          toast((isPub ? 'Aggiornato' : 'Pubblicato') + ': online in circa un minuto');
          app.replaceChildren(el('div', { class: 'card done' }, el('h1', null, isPub ? 'Aggiornato' : 'Pubblicato'),
            el('p', null, 'GitHub sta rigenerando il sito: l\'articolo è online in circa un minuto.'),
            el('p', null, el('a', { href: url, target: '_blank', rel: 'noopener' }, url)),
            el('a', { class: 'btn', href: '#/' }, 'Torna alla redazione')));
          cache = null; return;
        } else if (action === 'ritira') {
          if (!confirm('Togliere l\'articolo dal sito e rimetterlo tra le bozze?')) { btns.forEach((b) => { b.disabled = false; }); return; }
          const ex = await getFile(c.drafts, 'bozze/' + name);
          await putFile(c.drafts, 'bozze/' + name, d.text, ex && ex.sha, 'Ritirato: ' + d.meta.titolo);
          await delFile(c.pub, 'articoli/' + name, art.sha, 'Ritira: ' + d.meta.titolo);
          toast('Ritirato: sparisce dal sito in circa un minuto');
        }
        cache = null; location.hash = action === 'ritira' ? '#/bozze' : '#/';
      } catch (err) { toast(explain(err), true); btns.forEach((b) => { b.disabled = false; }); }
    }
    async function remove() {
      if (!confirm('Eliminare questa bozza? Resta comunque nello storico della repo.')) return;
      try { await delFile(cfg().drafts, 'bozze/' + art.name, art.sha, 'Elimina bozza: ' + (art.meta.titolo || art.name)); toast('Bozza eliminata'); cache = null; location.hash = '#/'; }
      catch (err) { toast(explain(err), true); }
    }
  }

  /* ---------- navigazione ---------- */
  function route() {
    const h = location.hash.replace(/^#\/?/, '');
    if (!cfg().token && h !== 'impostazioni') return setup();
    if (h === 'impostazioni') return setup();
    if (h === 'nuovo') return edit('nuovo');
    let m;
    if ((m = h.match(/^modifica\/(b|p)\/(.+)$/))) return edit(m[1], decodeURIComponent(m[2]));
    if (h === 'pubblicati') return list('pubblicati');
    return list('bozze');
  }
  window.addEventListener('hashchange', route);
  route();
})();
