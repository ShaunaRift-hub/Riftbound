// Catálogo de cartas (data/cards.json) + búsqueda y emparejamiento por código / nombre.

export const DOMAIN_ES = { Fury: 'Furia', Calm: 'Calma', Mind: 'Mente', Body: 'Cuerpo', Chaos: 'Caos', Order: 'Orden', Colorless: 'Incoloro' };
export const TYPE_ES = { Unit: 'Unidad', Spell: 'Hechizo', Gear: 'Equipo', Rune: 'Runa', Legend: 'Leyenda', Battlefield: 'Campo de batalla' };
export const RARITY_ES = { Common: 'Común', Uncommon: 'Infrecuente', Rare: 'Rara', Epic: 'Épica', Showcase: 'Showcase', Promo: 'Promo' };

export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

export const catalog = {
  cards: [], byKey: new Map(), byName: new Map(), byBase: new Map(), sets: [], updated: null, priceDate: null,
};

const VARIANT_RANK = { base: 0, '': 1, alternate: 2, overnumbered: 3, showcase: 4, signature: 5 };

export async function loadCatalog(url = 'data/cards.json') {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error('No se pudo cargar data/cards.json');
  const j = await r.json();
  catalog.cards = j.cards;
  catalog.sets = j.sets || [];
  catalog.updated = j.updated;
  catalog.priceDate = j.priceDate;
  for (const c of j.cards) {
    c.nb = norm(c.b || c.n);
    c.nn = norm(c.n);
    catalog.byKey.set(c.k, c);
    push(catalog.byName, c.nn, c);
    push(catalog.byBase, c.nb, c);
  }
  for (const list of [...catalog.byName.values(), ...catalog.byBase.values()]) {
    list.sort((a, b) => (VARIANT_RANK[a.v] ?? 9) - (VARIANT_RANK[b.v] ?? 9));
  }
  return catalog;
}

function push(map, k, v) { if (!map.has(k)) map.set(k, []); map.get(k).push(v); }

// Convierte "OGN-030", "ogn-030a-298", "OGN 30", "030" + set "Origins" → "ogn-030"
export function codeKey(code, set = '') {
  let s = String(code ?? '').trim().toLowerCase().replace(/\s+/g, '-').replace(/_/g, '-');
  if (!s) return '';
  if (/^tcg:\d+$/.test(s)) return s;
  let parts = s.split('-').filter(Boolean);
  if (parts.length === 1 && set) parts = [setId(set), parts[0]];
  if (parts.length < 2) return '';
  let [st, num] = parts;
  st = setId(st);
  const m = num.match(/^(\d+)(.*)$/);
  if (m) num = m[1].padStart(3, '0') + m[2];
  return `${st}-${num}`;
}

export function setId(s) {
  const t = String(s ?? '').trim();
  if (!t) return '';
  const low = t.toLowerCase();
  const byId = catalog.sets.find((x) => x.id.toLowerCase() === low);
  if (byId) return low;
  const n = norm(t);
  const byName = catalog.sets.find((x) => norm(x.name) === n);
  return byName ? byName.id.toLowerCase() : low;
}

// Busca una carta: primero por código, luego por nombre exacto (con variante), luego por nombre base.
export function findCard({ code = '', set = '', name = '' } = {}) {
  const k = codeKey(code, set);
  if (k && catalog.byKey.has(k)) return catalog.byKey.get(k);
  if (k && catalog.byKey.has(k.replace(/[a-z*]+$/, ''))) return catalog.byKey.get(k.replace(/[a-z*]+$/, ''));
  if (name) {
    const raw = String(name).toLowerCase();
    const exact = catalog.cards.filter((c) => c.n.toLowerCase() === raw);
    if (exact.length) return pickBySet(exact, set);
    const nn = norm(name);
    const list = catalog.byName.get(nn) || catalog.byBase.get(nn);
    if (list?.length) return pickBySet(list, set);
    // "Jinx - Loose Cannon" vs "Jinx, Loose Cannon" ya los iguala norm(); probamos sin "the"
    const alt = catalog.byBase.get(nn.replace(/\bthe\b/g, '').replace(/\s+/g, ' ').trim());
    if (alt?.length) return pickBySet(alt, set);
  }
  return null;
}

function pickBySet(list, set) {
  const sid = setId(set);
  return (sid && list.find((c) => c.s.toLowerCase() === sid)) || list[0];
}

export function searchCards(q, { limit = Infinity, filter } = {}) {
  const terms = norm(q).split(' ').filter(Boolean);
  const out = [];
  for (const c of catalog.cards) {
    if (filter && !filter(c)) continue;
    if (terms.length) {
      const hay = `${c.nn} ${c.k.replace('-', ' ')} ${c.s.toLowerCase()} ${norm(c.t)} ${(c.tags || []).map(norm).join(' ')}`;
      if (!terms.every((t) => hay.includes(t))) continue;
    }
    out.push(c);
    if (out.length >= limit) break;
  }
  return out;
}

// Impresiones de la misma carta (para mazos: cualquier impresión cuenta)
export const printingsOf = (card) => catalog.byBase.get(card.nb) || [card];

export const cheapest = (card) => printingsOf(card).filter((c) => c.eur != null).sort((a, b) => a.eur - b.eur)[0] || null;

export const eur = (v) => (v == null ? '—' : v.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' }));
