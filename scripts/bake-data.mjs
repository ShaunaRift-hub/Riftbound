// Genera data/cards.json con el catálogo de Riftbound + precios de Cardmarket.
// Uso: node scripts/bake-data.mjs   (Node 18+; sin dependencias)
//
// Fuentes (verificadas el 2026-12-17):
//  - RiftHunt bulk (principal): https://api.rifthunt.com/bulk/cards
//      { fetched, sets:[{id,name,released}], cards:[{ id:"ogn-030a-298", oracleId, variant, name,
//        type, supertype, rarity, domains[], tags[], set, setName, imgUrl, orientation, finishes[],
//        cardmarketId:"845712" (string), cardmarketUrl, energy, might, power, text }] }
//  - Riftcodex (respaldo si RiftHunt cae): https://api.riftcodex.com/cards?size=100&page=N
//  - Cardmarket price guide (juego 22 = Riftbound):
//      { createdAt, priceGuides:[{ idProduct, avg, low, trend, avg1, avg7, avg30, "avg-foil", "low-foil", "trend-foil", ... }] }
//  - Cardmarket product list (para emparejar las cartas sin cardmarketId por nombre+expansión):
//      { products:[{ idProduct, name, idExpansion, idMetacard }] }
import { mkdir, writeFile } from 'node:fs/promises';

const RIFTHUNT = 'https://api.rifthunt.com/bulk/cards';
const RIFTCODEX = 'https://api.riftcodex.com/cards';
const CM_PRICES = 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_22.json';
const CM_PRODUCTS = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_22.json';

const getJSON = async (url) => {
  const r = await fetch(url, { headers: { 'User-Agent': 'riftbound-collection-app' } });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.json();
};
// "ogn-030a-298" → "ogn-030a" ; "unl-229*-219" → "unl-229*" ; "rad-r01" → "rad-r01" ; "tcg:669250" → "tcg:669250"
const keyOf = (id) => String(id || '').toLowerCase().split('-').slice(0, 2).join('-');
const r2 = (v) => (typeof v === 'number' && v > 0 ? Math.round(v * 100) / 100 : null);
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const baseName = (s) => String(s || '').replace(/\s*\((alternate art|overnumbered|signature|showcase|metal|foil|promo)[^)]*\)\s*$/i, '').trim();

async function fromRiftHunt() {
  const j = await getJSON(RIFTHUNT);
  return {
    sets: j.sets || [],
    cards: (j.cards || []).map((x) => ({
      id: x.riftboundId || x.id, uid: x.id, oracle: x.oracleId || x.oracle_id || '', name: x.name, set: x.set, setName: x.setName,
      num: x.num, variant: x.variant, type: x.type, sup: x.supertype, rarity: x.rarity, domains: x.domains || [],
      tags: x.tags || [], img: x.imgUrl || '', land: x.orientation === 'landscape', energy: x.energy, might: x.might,
      power: x.power, text: x.text || '', cm: Number(x.cardmarketId) || null, cmUrl: x.cardmarketUrl || '',
      finishes: x.finishes || [],
    })),
  };
}

async function fromRiftcodex() {
  const out = [];
  for (let page = 1, pages = 1; page <= pages; page++) {
    const j = await getJSON(`${RIFTCODEX}?size=100&page=${page}`);
    pages = j.pages || 1;
    out.push(...(j.items || []));
  }
  return {
    sets: [],
    cards: out.map((x) => ({
      id: x.riftbound_id, oracle: '', name: x.name, set: x.set?.set_id, setName: x.set?.label, num: x.collector_number,
      variant: x.metadata?.alternate_art ? 'alternate' : x.metadata?.signature ? 'signature' : x.metadata?.overnumbered ? 'overnumbered' : 'base',
      type: x.classification?.type, sup: x.classification?.supertype, rarity: x.classification?.rarity,
      domains: x.classification?.domain || [], tags: x.tags || [], img: x.media?.image_url || '',
      land: x.orientation === 'landscape', energy: x.attributes?.energy, might: x.attributes?.might,
      power: x.attributes?.power, text: x.text?.plain || '', cm: null, cmUrl: '', finishes: [],
    })),
  };
}

let src;
try { src = await fromRiftHunt(); console.log(`RiftHunt: ${src.cards.length} impresiones`); }
catch (e) { console.warn('RiftHunt falló, uso Riftcodex:', e.message); src = await fromRiftcodex(); }

const [pg, prods] = await Promise.all([
  getJSON(CM_PRICES).catch((e) => (console.warn('Sin price guide:', e.message), null)),
  getJSON(CM_PRODUCTS).catch((e) => (console.warn('Sin product list:', e.message), null)),
]);
const priceById = new Map((pg?.priceGuides || []).map((p) => [p.idProduct, p]));

// Respaldo: cartas sin cardmarketId → buscar en product list por nombre normalizado.
// Solo si el nombre es único entre productos (evita ambigüedades entre ediciones / artes).
// Nombre exacto del producto en Cardmarket (para exportar listas de «Wants»)
const prodNameById = new Map((prods?.products || []).map((p) => [p.idProduct, p.name]));
const prodByName = new Map();
for (const p of prods?.products || []) {
  const k = norm(p.name);
  prodByName.set(k, prodByName.has(k) ? 'AMBIG' : p.idProduct);
}
// Expansión de cardmarket por set (aprendida de las cartas que sí traen cardmarketId)
let rescued = 0;
for (const c of src.cards) {
  if (c.cm) continue;
  const hit = prodByName.get(norm(c.name));
  if (hit && hit !== 'AMBIG') { c.cm = hit; rescued++; }
}

// Nombre base por oracle (para agrupar impresiones de la misma carta en los mazos)
const baseByOracle = new Map();
for (const c of src.cards) if (c.oracle && (c.variant === 'base' || !baseByOracle.has(c.oracle))) baseByOracle.set(c.oracle, baseName(c.name));

// Precio = trend; si trend es sospechoso frente a avg30 o al mínimo (pocas ventas), usar avg30 (o avg7 / low) y registrarlo
const suspicious = [];
function pickPrice(p, sfx, x) {
  const trend = r2(p['trend' + sfx]), avg30 = r2(p['avg30' + sfx]), avg7 = r2(p['avg7' + sfx]), low = r2(p['low' + sfx]), avg = r2(p['avg' + sfx]);
  if (trend == null) return avg30 ?? avg7 ?? avg ?? low;
  // (No comparamos con «low»: en comunes el mínimo es 0,02 € y casi todo saldría «sospechoso».)
  const ref = avg30 ?? avg7;
  if (ref && trend > 3 * ref) {
    const alt = ref;
    suspicious.push(`${x.id} ${x.name}${sfx}: trend ${trend} → ${alt} (avg30 ${avg30}, low ${low})`);
    return alt;
  }
  return trend;
}

const seen = new Set();
const cards = [];
for (const x of src.cards) {
  let k = keyOf(x.id);
  if (seen.has(k) && x.uid && keyOf(x.uid) !== k) k = keyOf(x.uid); // p.ej. versiones Metal de OPP comparten riftboundId
  if (!k || seen.has(k)) continue;
  seen.add(k);
  const p = x.cm ? priceById.get(x.cm) : null;
  const parts = String(x.id).toLowerCase().split('-');
  cards.push({
    k,
    n: x.name,
    b: (x.oracle && baseByOracle.get(x.oracle)) || baseName(x.name), // nombre base (agrupa artes alternativos)
    s: String(x.set || parts[0] || '').toUpperCase(),
    num: String(parts[1] || x.num || '').toUpperCase(),
    v: x.variant || '',
    t: x.type || '',
    sup: x.sup || '',
    r: x.rarity || '',
    d: x.domains,
    tags: x.tags,
    e: x.energy ?? null,
    m: x.might ?? null,
    tx: x.text,
    img: x.img,
    land: x.land || undefined,
    cm: x.cm || null,
    cmn: x.cm && prodNameById.get(x.cm) && prodNameById.get(x.cm) !== baseName(x.name) ? prodNameById.get(x.cm) : undefined,
    url: x.cmUrl || (x.cm ? `https://www.cardmarket.com/es/Riftbound/Products?idProduct=${x.cm}` : ''),
    // Cartas solo foil (todas las Rare/Epic/Showcase): los campos «normal» de Cardmarket salen de pocos anuncios mal marcados → usar el precio foil
    ...(() => {
      const foilOnly = x.finishes?.length && !x.finishes.includes('normal');
      const normal = p ? pickPrice(p, '', x) : null;
      const foil = p ? pickPrice(p, '-foil', x) : null;
      return { eur: foilOnly ? foil ?? normal : normal ?? foil, eurFoil: foil, low: p ? r2(foilOnly ? p['low-foil'] ?? p.low : p.low) : null, fo: foilOnly || undefined };
    })(),
  });
}

await mkdir('data', { recursive: true });
await writeFile('data/cards.json', JSON.stringify({
  updated: new Date().toISOString(),
  priceDate: pg?.createdAt || null,
  sets: src.sets.map((s) => ({ id: s.id, name: s.name, released: s.released })),
  cards,
}));

const playable = cards.filter((c) => c.sup !== 'Token');
const withPrice = cards.filter((c) => c.eur != null);
console.log(`${cards.length} impresiones · ${withPrice.length} con precio (${(100 * withPrice.length / cards.length).toFixed(1)}%)`);
console.log(`Sin tokens: ${playable.filter((c) => c.eur != null).length}/${playable.length} con precio (${(100 * playable.filter((c) => c.eur != null).length / playable.length).toFixed(1)}%)`);
console.log(`cardmarketId rescatados por nombre: ${rescued}`);
console.log(`Precios sospechosos corregidos: ${suspicious.length}`);
for (const s of suspicious.slice(0, 40)) console.log('  ' + s);
