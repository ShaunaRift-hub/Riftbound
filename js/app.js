import { loadCatalog, catalog, searchCards, printingsOf, cheapest, eur, norm, DOMAIN_ES, TYPE_ES, RARITY_ES } from './catalog.js';
import { readCollectionCSV, collectionToCSV } from './csv.js';
import { parseDeck, validateDeck, analyzeDeck, ownedCount, cardmarketWants, SECTION_ES } from './deck.js';
import { createStore, LocalStore } from './store.js';

// ---------- utilidades ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n0 = (n) => (n || 0).toLocaleString('es-ES');
const main = () => $('#main');

function toast(msg, action) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button class="link">${esc(action.label)}</button>` : ''}`;
  t.classList.add('show');
  if (action) t.querySelector('button').onclick = () => { t.classList.remove('show'); action.run(); };
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), action ? 8000 : 3000);
}

function download(name, content, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const readFile = (file) => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsText(file); });

// Excel (.xlsx/.xls) → texto CSV. SheetJS se descarga solo cuando hace falta.
const SHEETJS = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
function loadSheetJS() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return (loadSheetJS.p ||= new Promise((ok, ko) => {
    const s = document.createElement('script'); s.src = SHEETJS;
    s.onload = () => ok(window.XLSX); s.onerror = () => { loadSheetJS.p = null; ko(new Error('No se pudo cargar el lector de Excel (¿sin internet?). Exporta la hoja como CSV.')); };
    document.head.appendChild(s);
  }));
}
async function fileToText(file) {
  if (!/\.xlsx?$/i.test(file.name)) return readFile(file);
  const XLSX = await loadSheetJS();
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' }).filter((r) => r.some((c) => String(c).trim()));
  // Hoja de una sola columna donde cada celda ya es una línea CSV ("SFD-110a,Fiora, Peerless,1")
  if (rows.every((r) => r.filter((c) => String(c).trim()).length <= 1)) return rows.map((r) => r.find((c) => String(c).trim()) || '').join('\n');
  return XLSX.utils.sheet_to_csv(ws);
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copiado al portapapeles'); }
  catch { prompt('Copia este texto:', text); }
}

function stats(col) {
  let total = 0, value = 0, unpriced = 0;
  const keys = Object.keys(col);
  for (const k of keys) {
    const v = col[k]; const c = catalog.byKey.get(k);
    total += v.q + v.f;
    if (!c) continue;
    if (c.eur != null) value += c.eur * v.q; else if (v.q) unpriced += v.q;
    if (v.f) { const p = c.eurFoil ?? c.eur; if (p != null) value += p * v.f; else unpriced += v.f; }
  }
  return { total, distinct: keys.length, value, unpriced };
}

const img = (c, cls = '') => c?.img
  ? `<img class="${cls}" loading="lazy" src="${esc(c.img)}" alt="${esc(c.n)}" referrerpolicy="no-referrer">`
  : `<div class="${cls} noimg">${esc(c?.n || '?')}</div>`;

// ":rb_energy_1::rb_rune_fury:" → "①[Furia]"
const rulesText = (t) => String(t)
  .replace(/:rb_energy_(\d+):/g, (_, n) => `(${n})`)
  .replace(/:rb_rune_(\w+):/g, (_, d) => `[${DOMAIN_ES[d[0].toUpperCase() + d.slice(1)] || d}]`)
  .replace(/:rb_might:/g, '⚔').replace(/:rb_exhaust:/g, '↷').replace(/:rb_(\w+):/g, '[$1]');

const domains = (c) => (c.d || []).map((d) => `<span class="dom dom-${esc(d)}">${esc(DOMAIN_ES[d] || d)}</span>`).join('');

// ---------- estado ----------
const S = { store: null, col: {}, decks: [], friends: [], profile: { name: 'Yo' }, ui: { q: '', set: '', type: '', dom: '', show: 'mine', sort: 'name', limit: 60 } };

async function reload() {
  [S.col, S.decks, S.friends, S.profile] = await Promise.all([S.store.getCollection(), S.store.getDecks(), S.store.getFriends(), S.store.getProfile()]);
  header();
}

function header() {
  const st = stats(S.col);
  $('#hdr-stats').innerHTML = `${n0(st.total)} cartas · <b>${eur(st.value)}</b>`;
}

// ---------- router ----------
const routes = { coleccion: viewCollection, importar: viewImport, mazos: viewDecks, mazo: viewDeck, amigos: viewFriends, amigo: viewCollection, ajustes: viewSettings };
async function route() {
  const [name, arg] = (location.hash.slice(2) || 'coleccion').split('/');
  const fn = routes[name] || viewCollection;
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.dataset.r === (name === 'mazo' ? 'mazos' : name === 'amigo' ? 'amigos' : name)));
  try { await fn(decodeURIComponent(arg || ''), name); } catch (e) { console.error(e); main().innerHTML = `<div class="card err">Error: ${esc(e.message)}</div>`; }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

// ---------- COLECCIÓN (propia o de un amigo) ----------
async function viewCollection(friendId, name) {
  const friend = name === 'amigo' ? S.friends.find((f) => f.id === friendId) : null;
  if (name === 'amigo' && !friend) { location.hash = '#/amigos'; return; }
  const col = friend ? friend.collection : S.col;
  const st = stats(col);
  const u = S.ui;
  if (friend && u.show === 'missing') u.show = 'mine';
  main().innerHTML = `
    ${friend ? `<div class="crumb"><a href="#/amigos">← Amigos</a></div><h2>Colección de ${esc(friend.name)}</h2>` : ''}
    <div class="kpis">
      <div class="kpi"><span>Cartas</span><b>${n0(st.total)}</b></div>
      <div class="kpi"><span>Distintas</span><b>${n0(st.distinct)}</b></div>
      <div class="kpi"><span>Valor (Cardmarket)</span><b>${eur(st.value)}</b>${st.unpriced ? `<small>${st.unpriced} sin precio</small>` : ''}</div>
    </div>
    ${!friend && !st.total ? `<div class="card hint"><b>Tu colección está vacía.</b> Escanea tus cartas con una app (Riftarc, CardNexus, Riftmana…), exporta el CSV y <a href="#/importar">impórtalo aquí</a>. También puedes buscar abajo en «Catálogo» y sumar cartas a mano.</div>` : ''}
    <div class="filters">
      <input id="f-q" type="search" placeholder="Buscar nombre, código (ogn-030), etiqueta…" value="${esc(u.q)}">
      <div class="seg" id="f-show">
        <button data-v="mine" class="${u.show === 'mine' ? 'on' : ''}">${friend ? 'Sus cartas' : 'Mis cartas'}</button>
        <button data-v="all" class="${u.show === 'all' ? 'on' : ''}">Catálogo</button>
        ${friend ? `<button data-v="theyhave" class="${u.show === 'theyhave' ? 'on' : ''}">Tiene y yo no</button>` : `<button data-v="missing" class="${u.show === 'missing' ? 'on' : ''}">No tengo</button>`}
      </div>
      <div class="row">
        <select id="f-set"><option value="">Todas las ediciones</option>${catalog.sets.map((s) => `<option value="${esc(s.id)}" ${u.set === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
        <select id="f-type"><option value="">Todos los tipos</option>${Object.entries(TYPE_ES).map(([k, v]) => `<option value="${k}" ${u.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <select id="f-dom"><option value="">Todos los dominios</option>${Object.entries(DOMAIN_ES).map(([k, v]) => `<option value="${k}" ${u.dom === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <select id="f-sort">
          <option value="name" ${u.sort === 'name' ? 'selected' : ''}>Orden: nombre</option>
          <option value="code" ${u.sort === 'code' ? 'selected' : ''}>Orden: código</option>
          <option value="price" ${u.sort === 'price' ? 'selected' : ''}>Orden: precio ↓</option>
          <option value="qty" ${u.sort === 'qty' ? 'selected' : ''}>Orden: cantidad ↓</option>
        </select>
      </div>
    </div>
    <div id="grid-info" class="muted"></div>
    <div id="grid" class="grid"></div>
    <div class="center"><button id="more" class="btn ghost" hidden>Ver más</button></div>`;

  const draw = () => {
    const has = (c) => (col[c.k]?.q || 0) + (col[c.k]?.f || 0);
    const filter = (c) => (!u.set || c.s === u.set) && (!u.type || c.t === u.type) && (!u.dom || (c.d || []).includes(u.dom))
      && (u.show === 'all' || (u.show === 'mine' ? has(c) > 0
        : u.show === 'missing' ? ownedCount(S.col, c) === 0 && c.sup !== 'Token'
        : has(c) > 0 && ownedCount(S.col, c) === 0));
    let list = searchCards(u.q, { filter });
    const cmp = { name: (a, b) => a.n.localeCompare(b.n), code: (a, b) => a.k.localeCompare(b.k, 'es', { numeric: true }), price: (a, b) => (b.eur ?? -1) - (a.eur ?? -1), qty: (a, b) => has(b) - has(a) || a.n.localeCompare(b.n) }[u.sort];
    list = list.sort(cmp);
    $('#grid-info').textContent = `${n0(list.length)} resultado(s)`;
    $('#grid').innerHTML = list.slice(0, u.limit).map((c) => {
      const v = col[c.k];
      const mine = friend ? ownedCount(S.col, c) : 0;
      return `<button class="tile ${v ? 'own' : ''}" data-card="${esc(c.k)}">
        ${img(c, 'cimg' + (c.land ? ' land' : ''))}
        ${v ? `<span class="badge">${v.q ? '×' + v.q : ''}${v.f ? ` <i>✦${v.f}</i>` : ''}</span>` : ''}
        ${friend && mine ? `<span class="badge mine">yo ${mine}</span>` : ''}
        <span class="tname">${esc(c.n)}</span>
        <span class="tmeta">${esc(c.k.toUpperCase())} · ${eur(c.eur)}</span>
      </button>`;
    }).join('') || `<p class="muted">Nada por aquí.</p>`;
    $('#more').hidden = list.length <= u.limit;
  };
  let t;
  $('#f-q').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { u.q = e.target.value; u.limit = 60; draw(); }, 150); };
  for (const [id, k] of [['#f-set', 'set'], ['#f-type', 'type'], ['#f-dom', 'dom'], ['#f-sort', 'sort']]) $(id).onchange = (e) => { u[k] = e.target.value; u.limit = 60; draw(); };
  $('#f-show').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; u.show = b.dataset.v; u.limit = 60; $('#f-show').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); draw(); };
  $('#more').onclick = () => { u.limit += 60; draw(); };
  $('#grid').onclick = (e) => { const b = e.target.closest('[data-card]'); if (b) cardModal(catalog.byKey.get(b.dataset.card), draw); };
  draw();
}

// ---------- ficha de carta ----------
function cardModal(c, onChange) {
  const dlg = $('#modal');
  const render = () => {
    const v = S.col[c.k] || { q: 0, f: 0 };
    const others = printingsOf(c).filter((p) => p.k !== c.k);
    const fr = S.friends.map((f) => ({ f, n: ownedCount(f.collection, c) })).filter((x) => x.n);
    dlg.innerHTML = `<div class="sheet">
      <button class="x" data-close>✕</button>
      <div class="cm-top">
        ${img(c, 'big' + (c.land ? ' land' : ''))}
        <div class="cm-info">
          <h3>${esc(c.n)}</h3>
          <p class="muted">${esc(c.k.toUpperCase())} · ${esc(catalog.sets.find((s) => s.id === c.s)?.name || c.s)} · ${esc(RARITY_ES[c.r] || c.r)}</p>
          <p>${esc(TYPE_ES[c.t] || c.t)}${c.sup && c.sup !== 'Basic' ? ' · ' + esc(c.sup) : ''} ${domains(c)}</p>
          ${c.e != null || c.m != null ? `<p class="muted">Energía ${c.e ?? '—'} · Poder ${c.m ?? '—'}</p>` : ''}
          ${c.tx ? `<p class="txt">${esc(rulesText(c.tx))}</p>` : ''}
          <p class="price">Normal <b>${eur(c.eur)}</b> · Foil <b>${eur(c.eurFoil)}</b>${c.low != null ? ` · desde ${eur(c.low)}` : ''}</p>
          ${c.url ? `<a class="btn small" target="_blank" rel="noopener" href="${esc(c.url)}">Ver en Cardmarket ↗</a>` : '<p class="muted">Sin enlace a Cardmarket</p>'}
        </div>
      </div>
      <div class="qty">
        <div><span>Normal</span><button data-d="q" data-n="-1">−</button><b>${v.q}</b><button data-d="q" data-n="1">+</button></div>
        <div><span>Foil ✦</span><button data-d="f" data-n="-1">−</button><b>${v.f}</b><button data-d="f" data-n="1">+</button></div>
      </div>
      ${fr.length ? `<p><b>Amigos que la tienen:</b> ${fr.map((x) => `<span class="chip">${esc(x.f.name)} (${x.n})</span>`).join(' ')}</p>` : ''}
      ${others.length ? `<p><b>Otras impresiones</b> (cuentan igual para los mazos):</p><div class="mini">${others.map((p) => `<button data-card="${esc(p.k)}">${img(p, 'cimg')}<small>${esc(p.k.toUpperCase())}${S.col[p.k] ? ` · tengo ${S.col[p.k].q + S.col[p.k].f}` : ''}<br>${eur(p.eur)}</small></button>`).join('')}</div>` : ''}
    </div>`;
  };
  render();
  dlg.onclick = async (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) { dlg.close(); return; }
    const other = e.target.closest('[data-card]');
    if (other) { c = catalog.byKey.get(other.dataset.card); render(); return; }
    const b = e.target.closest('[data-d]');
    if (!b) return;
    const v = { ...(S.col[c.k] || { q: 0, f: 0 }) };
    v[b.dataset.d] = Math.max(0, v[b.dataset.d] + Number(b.dataset.n));
    try {
      await S.store.setCard(c.k, v.q, v.f);
      if (v.q + v.f) S.col[c.k] = v; else delete S.col[c.k];
      header(); render(); onChange?.();
    } catch (err) { toast(err.message); }
  };
  dlg.showModal();
}

// ---------- IMPORTAR CSV ----------
let pending = null; // { result, fileName }
async function viewImport() {
  main().innerHTML = `
    <h2>Importar cartas</h2>
    <div class="card">
      <p>Sube el CSV que exporta tu app de escaneo (CardNexus, Riftmana, Riftarc…) o cualquier CSV con columnas de <b>nombre</b> o <b>código</b> y <b>cantidad</b>. También vale pegar una lista tipo <code>3 Jinx, Demolitionist</code>.</p>
      <label class="drop" id="drop"><input type="file" id="file" accept=".csv,.txt,.tsv,.xlsx,.xls,text/csv,text/plain" hidden><span>📄 Elegir o soltar archivo CSV o Excel (.xlsx)</span></label>
      <details><summary>…o pegar el texto</summary><textarea id="paste" rows="6" placeholder="Card ID,Normal,Foil&#10;OGN-030,2,0"></textarea><button class="btn" id="analyze">Analizar texto</button></details>
    </div>
    <div id="preview"></div>
    <div class="card">
      <h3>Exportar</h3>
      <p class="muted">Tu colección como CSV (Card ID, Card Name, Set, Normal, Foil), compatible para volver a importarla.</p>
      <button class="btn ghost" id="exp">Descargar mi colección (.csv)</button>
    </div>`;
  const run = (text, fileName) => { pending = { result: readCollectionCSV(text), fileName }; drawPreview(); };
  $('#file').onchange = async (e) => { const f = e.target.files[0]; if (f) { try { run(await fileToText(f), f.name); } catch (err) { toast('Error: ' + err.message); } } };
  const drop = $('#drop');
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = async (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) { try { run(await fileToText(f), f.name); } catch (err) { toast('Error: ' + err.message); } } };
  $('#analyze').onclick = () => run($('#paste').value, 'texto pegado');
  $('#exp').onclick = () => download(`riftbound-coleccion-${new Date().toISOString().slice(0, 10)}.csv`, collectionToCSV(S.col, catalog.byKey), 'text/csv');
  if (pending) drawPreview();
}

function drawPreview() {
  const { result: r, fileName } = pending;
  const copies = r.items.reduce((a, i) => a + i.qty + i.foil, 0);
  const val = r.items.reduce((a, i) => a + (i.card.eur || 0) * i.qty + (i.card.eurFoil ?? i.card.eur ?? 0) * i.foil, 0);
  const isNew = r.items.filter((i) => !S.col[i.card.k]).length;
  $('#preview').innerHTML = `<div class="card">
    <h3>Vista previa · ${esc(fileName)}</h3>
    <p>Formato detectado: <b>${esc(r.format)}</b></p>
    <div class="kpis">
      <div class="kpi"><span>Reconocidas</span><b>${n0(r.items.length)}</b><small>${n0(copies)} copias · ${isNew} nuevas para ti</small></div>
      <div class="kpi"><span>Valor</span><b>${eur(val)}</b></div>
      <div class="kpi ${r.unknown.length ? 'warn' : ''}"><span>No reconocidas</span><b>${r.unknown.length}</b>${r.tokens ? `<small>${r.tokens} fichas (tokens) ignoradas</small>` : ''}</div>
    </div>
    ${r.unknown.length ? `<h4>Filas no reconocidas — corrígelas o se ignorarán</h4><div id="unk">${r.unknown.map((u, i) => `
      <div class="unk" data-i="${i}">
        <div><b>${esc(u.name || u.code || '(vacía)')}</b> <span class="muted">línea ${u.line} · ×${u.qty}${u.foil ? ` ✦${u.foil}` : ''}</span><br><small class="muted">${esc(u.raw)}</small></div>
        <input type="search" placeholder="Buscar la carta correcta…" value="${esc(u.name || u.code)}">
        <div class="sugs"></div>
      </div>`).join('')}</div>` : ''}
    <h4>¿Qué hago con estas cartas?</h4>
    <div class="modes">
      <label><input type="radio" name="mode" value="add" checked> <b>Sumar</b> a mi colección <small class="muted">(lo normal al añadir cartas nuevas)</small></label>
      <label><input type="radio" name="mode" value="remove"> <b>Restar</b> de mi colección <small class="muted">(vendidas o cambiadas)</small></label>
      <label><input type="radio" name="mode" value="replace"> <b>Reemplazar</b> toda mi colección <small class="muted">(borra lo que hay y deja solo este CSV)</small></label>
    </div>
    <details><summary>Ver las ${r.items.length} cartas reconocidas</summary><table class="tbl"><tr><th>Carta</th><th>Código</th><th>Normal</th><th>Foil</th></tr>${r.items.map((i) => `<tr><td>${esc(i.card.n)}</td><td>${esc(i.card.k.toUpperCase())}</td><td>${i.qty}</td><td>${i.foil}</td></tr>`).join('')}</table></details>
    <div class="row"><button class="btn" id="do-import">Importar</button><button class="btn ghost" id="cancel">Cancelar</button></div>
  </div>`;

  document.querySelectorAll('.unk').forEach((el) => {
    const i = +el.dataset.i;
    const inp = el.querySelector('input');
    const sugs = el.querySelector('.sugs');
    const show = () => {
      const res = searchCards(inp.value, { limit: 6 });
      sugs.innerHTML = res.map((c) => `<button data-k="${esc(c.k)}">${img(c, 'cimg')}<small>${esc(c.n)}<br>${esc(c.k.toUpperCase())}</small></button>`).join('') || '<small class="muted">Sin resultados</small>';
    };
    inp.oninput = show; show();
    sugs.onclick = (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      const u = r.unknown[i]; const card = catalog.byKey.get(b.dataset.k);
      const ex = r.items.find((x) => x.card.k === card.k);
      if (ex) { ex.qty += u.qty; ex.foil += u.foil; } else r.items.push({ card, qty: u.qty, foil: u.foil });
      r.unknown.splice(i, 1);
      toast(`${u.name || u.code} → ${card.n}`);
      drawPreview();
    };
  });
  $('#cancel').onclick = () => { pending = null; $('#preview').innerHTML = ''; };
  $('#do-import').onclick = async () => {
    const mode = document.querySelector('input[name=mode]:checked').value;
    if (mode === 'replace' && !confirm(`Se borrará tu colección actual (${stats(S.col).total} cartas) y quedará solo este CSV. Podrás deshacerlo justo después. ¿Seguir?`)) return;
    const before = { ...S.col };
    try {
      await S.store.importItems(r.items, mode);
      await reload();
      pending = null;
      const undo = { label: 'Deshacer', run: async () => { await S.store.importItems(Object.entries(before).map(([k, v]) => ({ card: { k }, qty: v.q, foil: v.f })), 'replace'); await reload(); toast('Importación deshecha'); route(); } };
      toast(`${{ add: 'Sumadas', remove: 'Restadas', replace: 'Colección reemplazada:' }[mode]} ${n0(r.items.reduce((a, i) => a + i.qty + i.foil, 0))} cartas`, undo);
      location.hash = '#/coleccion';
    } catch (e) { toast('Error: ' + e.message); }
  };
}

// ---------- MAZOS ----------
async function viewDecks() {
  main().innerHTML = `
    <div class="row between"><h2>Mis mazos</h2><a class="btn" href="#/mazo/nuevo">+ Nuevo mazo</a></div>
    <div class="decks">${S.decks.map((d) => {
      const p = parseDeck(d.list); const v = validateDeck(p); const a = analyzeDeck(p, S.col, S.friends);
      return `<a class="card deck" href="#/mazo/${esc(d.id)}">
        ${v.legend ? img(v.legend, 'dthumb') : '<div class="dthumb noimg">?</div>'}
        <div><b>${esc(d.name)}</b><br>
          <span class="${v.ok ? 'ok' : 'bad'}">${v.ok ? '✓ Legal' : '✗ ' + v.errors.length + ' problema(s)'}</span> ·
          ${a.missingTotal ? `<span class="bad">faltan ${a.missingTotal} · ${eur(a.missingCost)}</span>` : '<span class="ok">¡Lo tienes todo!</span>'}
          <br><small class="muted">${a.haveTotal}/${a.total} cartas · valor ${eur(a.deckValue)}</small></div>
      </a>`;
    }).join('') || '<div class="card hint">Aún no tienes mazos. Pulsa <b>+ Nuevo mazo</b> y pega la lista (de Riftmana, Piltover Archive, TCG Arena…).</div>'}</div>`;
}

const DECK_TEMPLATE = `Legend:
1 Jinx, Loose Cannon

Champion:
1 Jinx, Demolitionist

MainDeck:
3 Nombre de carta
3x Otra carta (OGN-030)

Battlefields:
1 ...

Runes:
6 Fury Rune
6 Chaos Rune

Sideboard:
`;

async function viewDeck(id) {
  const deck = id === 'nuevo' ? { name: '', list: '' } : S.decks.find((d) => d.id === id);
  if (!deck) { location.hash = '#/mazos'; return; }
  main().innerHTML = `
    <div class="crumb"><a href="#/mazos">← Mazos</a></div>
    <div class="card">
      <input id="d-name" class="title-in" placeholder="Nombre del mazo" value="${esc(deck.name)}">
      <textarea id="d-list" rows="12" spellcheck="false" placeholder="${esc(DECK_TEMPLATE)}">${esc(deck.list)}</textarea>
      <div class="row">
        <button class="btn" id="d-save">Guardar</button>
        <button class="btn ghost" id="d-run">Analizar</button>
        ${deck.id ? '<button class="btn danger ghost" id="d-del">Borrar</button>' : ''}
      </div>
      <p class="muted small">Formato: secciones <code>Legend / Champion / MainDeck / Battlefields / Runes / Sideboard</code> y líneas <code>3 Nombre</code> o <code>3x Nombre (OGN-030)</code>. Si no pones secciones, se deducen por el tipo de carta. Cualquier impresión (arte alternativo, foil…) cuenta como la carta.</p>
    </div>
    <div id="d-out"></div>`;
  const analyze = () => {
    const text = $('#d-list').value;
    if (!text.trim()) { $('#d-out').innerHTML = ''; return; }
    const p = parseDeck(text); const v = validateDeck(p); const a = analyzeDeck(p, S.col, S.friends);
    const missing = a.rows.filter((r) => r.missing);
    const ask = {};
    for (const r of missing) for (const f of r.friendsHave) (ask[f.name] ||= []).push(`${Math.min(r.missing, f.n)}x ${r.card.b}`);
    $('#d-out').innerHTML = `
      <div class="card ${v.ok ? 'okbox' : 'badbox'}">
        <h3>${v.ok ? '✓ Mazo legal (construido)' : '✗ El mazo no cumple las reglas'}</h3>
        <p class="muted">Principal ${v.counts.main}/40 · Runas ${v.counts.runes}/12 · Campos ${v.counts.battlefields}/3 · Sideboard ${v.counts.side}${v.legend ? ' · Leyenda: ' + esc(v.legend.b) + ' ' + domains(v.legend) : ''}</p>
        ${v.errors.length ? `<ul>${v.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
        ${v.warns.length ? `<ul class="muted">${v.warns.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
      </div>
      <div class="kpis">
        <div class="kpi"><span>¿Puedo montarlo?</span><b class="${a.missingTotal ? 'bad' : 'ok'}">${a.missingTotal ? 'Aún no' : '¡Sí!'}</b><small>${a.haveTotal}/${a.total} cartas</small></div>
        <div class="kpi"><span>Me faltan</span><b>${a.missingTotal}</b><small>${missing.length} cartas distintas</small></div>
        <div class="kpi"><span>Coste de lo que falta</span><b>${eur(a.missingCost)}</b><small>${a.unpriced ? a.unpriced + ' sin precio · ' : ''}mazo entero ${eur(a.deckValue)}</small></div>
      </div>
      ${missing.length ? `<div class="card">
        <div class="row between"><h3>Lo que me falta</h3><button class="btn small" id="go-cm">🛒 Exportar a Cardmarket</button></div>
        <table class="tbl miss"><tr><th></th><th>Carta</th><th>Falta</th><th>Precio (más barata)</th><th>Amigos que la tienen</th></tr>
        ${missing.map((r) => `<tr>
          <td>${img(r.card, 'thumb')}</td>
          <td><b>${esc(r.card.b)}</b><br><small class="muted">${r.sections.map((s) => SECTION_ES[s]).join(', ')} · tengo ${r.haveTotal}/${r.need}</small></td>
          <td class="num">${r.missing}</td>
          <td>${r.cheap ? `${eur(r.cheap.eur)} <small class="muted">×${r.missing} = ${eur(r.cheap.eur * r.missing)}</small><br><a target="_blank" rel="noopener" href="${esc(r.cheap.url)}">Cardmarket ↗</a> <small class="muted">${esc(r.cheap.k.toUpperCase())}</small>` : '<span class="muted">sin precio</span>'}</td>
          <td>${r.friendsHave.map((f) => `<span class="chip">${esc(f.name)} (${f.n})</span>`).join(' ') || '<span class="muted">nadie</span>'}</td>
        </tr>`).join('')}</table>
      </div>` : ''}
      ${missing.length ? `<div class="card" id="cm-export"><h3>🛒 Exportar faltantes a Cardmarket</h3>
        <div class="row"><select id="cm-fmt"><option value="x">2x Nombre</option><option value="plain">2 Nombre</option><option value="set">2x Nombre (Edición)</option></select>
        <label class="row"><input type="checkbox" id="cm-fr" style="width:auto"> Restar lo que me pueden prestar mis amigos</label></div>
        <div id="cm-out"></div>
        <ol class="small muted"><li>Pulsa <b>Copiar</b> (si hay más de 150 cartas, copia y pega cada bloque).</li><li>En Cardmarket: <b>Wants → Crear lista</b> (inicia sesión).</li><li>Pega el texto en el cuadro para añadir una lista de cartas y pulsa <b>Añadir</b>.</li><li>Revisa las cartas en rojo (no reconocidas) y corrígelas; si no reconoce ninguna, prueba otro formato arriba.</li><li>Pulsa <b>Shopping Wizard</b>, elige España y «precio mínimo incluyendo envío».</li></ol>
      </div>` : ''}
      ${Object.keys(ask).length ? `<div class="card"><h3>Pedir a amigos</h3>${Object.entries(ask).map(([name, list]) => {
        const msg = `¡Hola ${name}! Estoy montando el mazo «${$('#d-name').value || 'nuevo'}» de Riftbound. ¿Me cambiarías o venderías estas cartas?\n${list.map((l) => '• ' + l).join('\n')}`;
        return `<div class="ask"><b>${esc(name)}</b> tiene ${list.length} de las que te faltan<pre>${esc(msg)}</pre><button class="btn small ghost" data-copy="${esc(msg)}">Copiar mensaje</button></div>`;
      }).join('')}</div>` : ''}
      <details class="card"><summary>Lista completa (${a.rows.length} cartas distintas)</summary><table class="tbl"><tr><th>Carta</th><th>Necesito</th><th>Tengo</th><th>Precio</th></tr>
        ${a.rows.map((r) => `<tr><td>${esc(r.card.b)}</td><td class="num">${r.need}</td><td class="num ${r.missing ? 'bad' : 'ok'}">${r.haveTotal}</td><td>${eur(r.cheap?.eur)}</td></tr>`).join('')}</table></details>`;
    $('#go-cm')?.addEventListener('click', () => $('#cm-export').scrollIntoView({ behavior: 'smooth' }));
    const drawExport = () => {
      const out = $('#cm-out'); if (!out) return;
      const w = cardmarketWants(a, { format: $('#cm-fmt').value, subtractFriends: $('#cm-fr').checked, sets: catalog.sets });
      if (!w.lines) { out.innerHTML = '<p class="ok">Nada que comprar: tus amigos te pueden prestar todo lo que falta.</p>'; return; }
      out.innerHTML = `<p class="muted">${w.copies} cartas (${w.lines} líneas)${w.chunks.length > 1 ? ` · ${w.chunks.length} bloques de máx. 150 líneas` : ''}</p>` +
        w.chunks.map((t, i) => `<textarea readonly rows="${Math.min(8, t.split('\n').length + 1)}">${esc(t)}</textarea>
        <div class="row"><button class="btn small" data-cm="${i}">Copiar${w.chunks.length > 1 ? ` bloque ${i + 1}` : ''}</button>
        ${i === 0 ? `<button class="btn small ghost" id="cm-dl">Descargar .txt</button><a class="btn small ghost" target="_blank" rel="noopener" href="https://www.cardmarket.com/es/Riftbound/Wants">Abrir Cardmarket Wants ↗</a>` : ''}</div>`).join('');
      out.querySelectorAll('[data-cm]').forEach((b) => (b.onclick = () => copy(w.chunks[+b.dataset.cm])));
      $('#cm-dl').onclick = () => download(`faltantes-${norm($('#d-name').value || 'mazo').replace(/ /g, '-')}.txt`, w.chunks.join('\n'), 'text/plain');
    };
    $('#cm-fmt')?.addEventListener('change', drawExport);
    $('#cm-fr')?.addEventListener('change', drawExport);
    drawExport();
    $('#d-out').querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => copy(b.dataset.copy)));
  };
  let t;
  $('#d-list').oninput = () => { clearTimeout(t); t = setTimeout(analyze, 400); };
  $('#d-run').onclick = analyze;
  $('#d-save').onclick = async () => {
    const name = $('#d-name').value.trim() || parseDeck($('#d-list').value).entries.find((e) => e.section === 'legend')?.card.b || 'Mazo sin nombre';
    try {
      const d = await S.store.saveDeck({ id: deck.id, name, list: $('#d-list').value });
      S.decks = await S.store.getDecks();
      toast('Mazo guardado');
      if (!deck.id) location.hash = `#/mazo/${d.id}`;
    } catch (e) { toast('Error: ' + e.message); }
  };
  $('#d-del')?.addEventListener('click', async () => {
    if (!confirm(`¿Borrar el mazo «${deck.name}»?`)) return;
    await S.store.deleteDeck(deck.id); S.decks = await S.store.getDecks(); location.hash = '#/mazos';
  });
  analyze();
}

// ---------- AMIGOS ----------
const inviteLink = () => `${location.origin}${location.pathname}#amigo=${S.profile.shareCode}`;
async function viewFriends() {
  const cloud = S.store.mode === 'cloud';
  main().innerHTML = `
    <h2>Amigos</h2>
    ${cloud ? `<div class="card">
      <h3>Tu código de amigo: <span class="code">${esc(S.profile.shareCode)}</span> <button class="btn small ghost" id="cp-code">Copiar</button></h3>
      <p class="muted">Solo se puede crear cuenta con una invitación: usa <b>Invitar a un amigo</b> y pásale el enlace. Al registrarse con él, o al abrirlo si ya tiene cuenta, quedáis como amigos y os veis colecciones y mazos (siempre actualizados).</p>
      <div class="row"><input readonly id="inv-link" value="${esc(inviteLink())}"><button class="btn small" id="cp-link">Invitar a un amigo (copiar enlace)</button>${navigator.share ? '<button class="btn small ghost" id="sh-link">Compartir…</button>' : ''}</div>
      <div class="row"><input id="fcode" placeholder="Código de tu amigo (p. ej. 3FA9C21B)" maxlength="12"><button class="btn" id="fadd">Añadir</button></div>
    </div>` : ''}
    <div class="card">
      <h3>${cloud ? 'Compartir por archivo (sin cuenta)' : 'Compartir con amigos'}</h3>
      <p class="muted">${cloud ? 'Para amigos que no usan la nube.' : 'En modo local no hay servidor: cada uno descarga su archivo y se lo pasa al otro (WhatsApp, Drive…). Vuelve a importarlo cuando lo actualice.'}</p>
      <button class="btn" id="share">Descargar mi archivo para amigos</button>
      <hr>
      <p><b>Añadir la colección de un amigo</b> — su archivo <code>.json</code> de esta app, o directamente el CSV de su app de escaneo:</p>
      <div class="row"><input id="fname" placeholder="Nombre del amigo (para CSV)"><label class="btn ghost">Elegir archivo<input type="file" id="ffile" accept=".json,.csv,.txt,.xlsx,.xls" hidden></label></div>
    </div>
    <div class="friends">${S.friends.map((f) => {
      const st = stats(f.collection);
      return `<div class="card friend">
        <div><b>${esc(f.name)}</b> ${f.cloud ? '<span class="chip">nube</span>' : `<small class="muted">archivo del ${f.updated ? new Date(f.updated).toLocaleDateString('es-ES') : '?'}</small>`}<br>
        <small class="muted">${n0(st.total)} cartas · ${n0(st.distinct)} distintas · ${eur(st.value)}</small></div>
        <div class="row"><a class="btn small" href="#/amigo/${esc(f.id)}">Ver colección</a><button class="btn small ghost danger" data-rm="${esc(f.id)}">Quitar</button></div>
      </div>`;
    }).join('') || '<p class="muted">Todavía no has añadido amigos.</p>'}</div>`;

  $('#share').onclick = () => download(`riftbound-${norm(S.profile.name).replace(/ /g, '-') || 'yo'}.json`, JSON.stringify(S.store.shareFile()));
  $('#ffile').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const text = await fileToText(f);
    try {
      let data;
      try { data = JSON.parse(text); } catch { data = null; }
      if (data?.type === 'riftbound-share') {
        await S.store.addFriend({ name: $('#fname').value.trim() || data.name || f.name.replace(/\.\w+$/, ''), collection: data.collection || {}, decks: data.decks || [] });
      } else if (data) throw new Error('Ese JSON no es un archivo de amigo de esta app');
      else {
        const name = $('#fname').value.trim();
        if (!name) { toast('Escribe primero el nombre del amigo'); e.target.value = ''; return; }
        const r = readCollectionCSV(text);
        const collection = {};
        for (const i of r.items) collection[i.card.k] = { q: i.qty, f: i.foil };
        await S.store.addFriend({ name, collection });
        if (r.unknown.length) toast(`${r.unknown.length} filas del CSV no se reconocieron`);
      }
      S.friends = await S.store.getFriends();
      toast('Amigo añadido'); viewFriends();
    } catch (err) { toast('Error: ' + err.message); }
  };
  main().querySelectorAll('[data-rm]').forEach((b) => (b.onclick = async () => {
    if (!confirm('¿Quitar este amigo?')) return;
    await S.store.removeFriend(b.dataset.rm); S.friends = await S.store.getFriends(); viewFriends();
  }));
  if (cloud) {
    $('#cp-code').onclick = () => copy(S.profile.shareCode);
    $('#cp-link').onclick = () => copy(inviteLink());
    $('#sh-link')?.addEventListener('click', () => navigator.share({ title: 'Riftbound · Mis cartas', text: 'Añádeme en la app de cartas de Riftbound:', url: inviteLink() }).catch(() => {}));
    $('#fadd').onclick = async () => {
      try { const p = await S.store.addFriendByCode($('#fcode').value); S.friends = await S.store.getFriends(); toast(`Añadido: ${p.username}`); viewFriends(); }
      catch (e) { toast(e.message); }
    };
  }
}

// ---------- AJUSTES ----------
async function viewSettings() {
  const st = S.store;
  main().innerHTML = `
    <h2>Ajustes</h2>
    <div class="card">
      <label>Tu nombre (lo verán tus amigos)<div class="row"><input id="s-name" value="${esc(S.profile.name)}"><button class="btn" id="s-save">Guardar</button></div></label>
    </div>
    <div class="card">
      <h3>Modo de guardado: ${st.mode === 'cloud' ? '☁️ Nube (Supabase)' : '💾 Local (este navegador)'}</h3>
      ${st.mode === 'cloud' ? `<p>Sesión iniciada como <b>${esc(st.user?.email)}</b>. Tu colección y mazos se sincronizan entre dispositivos.</p>
        <div class="row"><button class="btn ghost" id="s-up">Subir lo que tenía en modo local</button><button class="btn ghost" id="s-out">Cerrar sesión</button><button class="btn ghost" id="s-local">Usar modo local</button></div>`
      : `<p class="muted">Los datos se guardan solo en este navegador. Haz copias de seguridad de vez en cuando.</p>
        ${st.cloudAvailable ? '<button class="btn" id="s-cloud">Activar la nube</button>' : '<p class="muted small">Para sincronizar entre dispositivos y compartir con código de amigo, configura Supabase (ver README → «Modo nube»).</p>'}`}
    </div>
    <div class="card">
      <h3>Copia de seguridad</h3>
      <div class="row"><button class="btn ghost" id="s-bk">Descargar copia (.json)</button><label class="btn ghost">Restaurar copia<input type="file" id="s-rs" accept=".json" hidden></label></div>
      <p class="muted small">Incluye colección, mazos y amigos del modo local.</p>
    </div>
    <div class="card">
      <h3>Datos de cartas</h3>
      <p class="muted">${n0(catalog.cards.length)} cartas en el catálogo · ${n0(catalog.cards.filter((c) => c.eur != null).length)} con precio.<br>
      Catálogo: ${catalog.updated ? new Date(catalog.updated).toLocaleString('es-ES') : '?'} · Precios Cardmarket: ${catalog.priceDate ? new Date(catalog.priceDate.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')).toLocaleString('es-ES') : '?'}<br>
      Para actualizar: <code>node scripts/bake-data.mjs</code>. Precio = tendencia (trend) de Cardmarket.</p>
    </div>
    <div class="card"><button class="btn danger ghost" id="s-wipe">Borrar todos los datos locales</button></div>`;
  $('#s-save').onclick = async () => { await st.setName($('#s-name').value.trim()); S.profile = await st.getProfile(); toast('Guardado'); };
  $('#s-bk').onclick = () => download(`riftbound-copia-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(st.mode === 'cloud' ? { ...st.backup(), collection: S.col, decks: S.decks } : st.backup()));
  $('#s-rs').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await readFile(f));
      if (st.mode === 'cloud') {
        await st.importItems(Object.entries(data.collection || {}).map(([k, v]) => ({ card: { k }, qty: v.q, foil: v.f })), 'replace');
        for (const d of data.decks || []) await st.saveDeck({ name: d.name, list: d.list });
      } else await st.restore(data);
      await reload(); toast('Copia restaurada');
    } catch (err) { toast('Error: ' + err.message); }
  };
  $('#s-wipe').onclick = async () => { if (confirm('Se borrará la colección, mazos y amigos guardados en este navegador. ¿Seguro?')) { await new LocalStore().wipe(); location.reload(); } };
  $('#s-cloud')?.addEventListener('click', () => { localStorage.removeItem('riftbound.forceLocal'); location.reload(); });
  $('#s-local')?.addEventListener('click', () => { localStorage.setItem('riftbound.forceLocal', '1'); location.reload(); });
  $('#s-out')?.addEventListener('click', async () => { await st.logout(); });
  $('#s-up')?.addEventListener('click', async () => { try { const r = await st.uploadLocal(); await reload(); toast(`Subidas ${r.cards} cartas y ${r.decks} mazos`); } catch (e) { toast(e.message); } });
}

function loginScreen() {
  document.body.classList.add('nonav');
  const invite = sessionStorage.getItem('rb.invite');
  let mode = invite ? 'signup' : 'login';
  const draw = () => {
    main().innerHTML = `<div class="card login">
      <h2>${mode === 'login' ? 'Entrar' : 'Crear cuenta'}</h2>
      ${invite ? `<p class="hint card">Te han invitado (código <b class="code">${esc(invite)}</b>). Crea tu cuenta, o entra si ya tienes una, y quedaréis como amigos.</p>` : ''}
      <div class="seg"><button data-m="login" class="${mode === 'login' ? 'on' : ''}">Entrar</button><button data-m="signup" class="${mode === 'signup' ? 'on' : ''}">Crear cuenta</button></div>
      ${mode === 'signup' ? `<input id="l-name" placeholder="Tu nombre (lo verán tus amigos)" autocomplete="nickname">`: ''}
      <input id="l-email" type="email" placeholder="tu@email.com" autocomplete="email">
      <input id="l-pass" type="password" placeholder="Contraseña (mín. 6 caracteres)" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}">
      ${mode === 'signup' ? `<input id="l-code" placeholder="Código de invitación (te lo da un amigo)" value="${esc(invite || '')}" autocomplete="off" style="text-transform:uppercase"><p class="muted small">Solo se puede crear cuenta con la invitación de alguien que ya la use.</p>` : ''}
      <button class="btn" id="l-go">${mode === 'login' ? 'Entrar' : 'Crear cuenta'}</button>
      <p id="l-msg" class="small"></p>
      <hr>
      <button class="btn ghost" id="l-local">Seguir sin cuenta (solo en este navegador)</button>
      <p class="muted small">Con cuenta, tu colección se guarda en la nube, la ves en el móvil y en el PC, y tus amigos pueden verla con tu código.</p>
    </div>`;
    main().querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => { mode = b.dataset.m; draw(); }));
    const msg = (t, ok) => { const m = $('#l-msg'); m.textContent = t; m.className = 'small ' + (ok ? 'ok' : 'bad'); };
    const go = async () => {
      const email = $('#l-email').value.trim(), pass = $('#l-pass').value;
      if (!email || !pass) return msg('Escribe email y contraseña.');
      $('#l-go').disabled = true;
      try {
        if (mode === 'login') await S.store.login(email, pass);
        else {
          const code = $('#l-code').value.trim();
          if (!code) return msg('Necesitas una invitación válida de un amigo (su enlace o su código).');
          const r = await S.store.signup(email, pass, $('#l-name').value.trim(), code);
          sessionStorage.removeItem('rb.invite'); // el servidor ya os hace amigos al registrarte con su código
          if (r.needsConfirm) { msg('Cuenta creada. Revisa tu correo para confirmarla y luego pulsa «Entrar».', true); mode = 'login'; return; }
        }
        msg('¡Dentro! Cargando…', true); // onAuthStateChange recarga la página
      } catch (e) { msg(e.message); } finally { const b = $('#l-go'); if (b) b.disabled = false; }
    };
    $('#l-go').onclick = go;
    $('#l-pass').onkeydown = (e) => { if (e.key === 'Enter') go(); };
    $('#l-local').onclick = () => { localStorage.setItem('riftbound.forceLocal', '1'); location.reload(); };
  };
  draw();
}

// Enlace de invitación: <url>/#amigo=CODIGO
function captureInvite() {
  const m = location.hash.match(/^#\/?amigo=([A-Za-z0-9]{4,16})/);
  if (!m) return false;
  sessionStorage.setItem('rb.invite', m[1].toUpperCase());
  history.replaceState(null, '', location.pathname + location.search + '#/amigos');
  return true;
}
async function applyInvite() {
  const code = sessionStorage.getItem('rb.invite');
  if (!code) return;
  if (S.store.mode !== 'cloud') { toast('Para añadir amigos por código necesitas una cuenta (Ajustes → Activar la nube).'); return; }
  sessionStorage.removeItem('rb.invite');
  if (code === S.profile.shareCode) { toast('Ese enlace es el tuyo: pásaselo a tus amigos.'); return; }
  try { const p = await S.store.addFriendByCode(code); S.friends = await S.store.getFriends(); toast(`Añadido a tus amigos: ${p.username}`); }
  catch (e) { toast(e.message); }
}

// Primera vez en una cuenta y hay datos en modo local en este navegador → ofrecer subirlos (sumando, sin borrar nada)
function offerUpload() {
  if (S.store.mode !== 'cloud') return;
  const local = new LocalStore();
  const nCards = Object.values(local.s.collection).reduce((a, v) => a + v.q + v.f, 0);
  const flag = 'riftbound.uploadAsked.' + S.store.user.id;
  if ((!nCards && !local.s.decks.length) || localStorage.getItem(flag)) return;
  const dlg = $('#modal');
  dlg.innerHTML = `<div class="sheet"><h3>¿Subir tu colección de este navegador?</h3>
    <p>En este navegador tienes <b>${n0(nCards)} cartas</b> y <b>${local.s.decks.length} mazos</b> guardados sin cuenta.</p>
    <p class="muted">Se <b>sumarán</b> a tu cuenta; no se borra nada (la copia local se queda aquí).</p>
    <div class="row"><button class="btn" id="up-yes">Subir a mi cuenta</button><button class="btn ghost" id="up-no">Ahora no</button></div></div>`;
  dlg.onclick = null;
  dlg.showModal();
  $('#up-no').onclick = () => { localStorage.setItem(flag, 'no'); dlg.close(); toast('Puedes subirla cuando quieras en Ajustes'); };
  $('#up-yes').onclick = async () => {
    $('#up-yes').disabled = true;
    try { const r = await S.store.uploadLocal(); localStorage.setItem(flag, 'yes'); await reload(); dlg.close(); toast(`Subidas ${r.cards} cartas distintas y ${r.decks} mazos`); route(); }
    catch (e) { toast('Error: ' + e.message); $('#up-yes').disabled = false; }
  };
}
// ---------- arranque ----------
(async function boot() {
  try {
    await loadCatalog();
  } catch (e) {
    main().innerHTML = `<div class="card err"><b>No se pudo cargar el catálogo.</b><br>Abre la app con un servidor local (no con doble clic en el archivo). Ver README.</div>`;
    return;
  }
  captureInvite();
  S.store = await createStore();
  if (S.store.mode === 'cloud' && !S.store.user) { loginScreen(); return; }
  await reload();
  await applyInvite();
  route();
  offerUpload();
  window.addEventListener('hashchange', async () => { if (captureInvite()) { await applyInvite(); route(); } });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
