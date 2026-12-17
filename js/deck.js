// Mazos: leer la lista, validar reglas de construido y calcular lo que falta.
import { findCard, printingsOf, cheapest, norm } from './catalog.js';

const SECTIONS = {
  legend: ['legend', 'leyenda'],
  champion: ['champion', 'campeon', 'chosen champion', 'campeon elegido'],
  main: ['maindeck', 'main deck', 'main', 'deck', 'mazo', 'mazo principal', 'principal'],
  battlefields: ['battlefields', 'battlefield', 'campos de batalla', 'campos', 'campo de batalla'],
  runes: ['runes', 'rune deck', 'rune', 'runas'],
  side: ['sideboard', 'side', 'banquillo'],
};
export const SECTION_ES = { legend: 'Leyenda', champion: 'Campeón', main: 'Mazo principal', battlefields: 'Campos de batalla', runes: 'Runas', side: 'Sideboard' };

function sectionOf(line) {
  const t = norm(line.replace(/[:#\-=*]+/g, ' ').replace(/\(\d+\)|\d+\s*cards?/gi, ''));
  for (const [k, al] of Object.entries(SECTIONS)) if (al.includes(t)) return k;
  return null;
}

/** "3x Jinx, Demolitionist (OGN-030)" → {qty:3, name:'Jinx, Demolitionist', code:'OGN-030'} */
function parseLine(line) {
  let s = line.trim().replace(/^[-*•]\s*/, '');
  let qty = 1;
  const m = s.match(/^(\d+)\s*x?\s+(.*)$/i) || s.match(/^(.*?)\s+x\s*(\d+)$/i);
  if (m) {
    if (/^\d/.test(m[1])) { qty = +m[1]; s = m[2]; } else { qty = +m[2]; s = m[1]; }
  }
  let code = '';
  const cm = s.match(/[([]\s*([A-Za-z]{2,5}[-\s]?\d{1,3}[a-z*]?)(?:[-\s]\d+)?\s*[)\]]\s*$/i) || s.match(/\s([A-Za-z]{2,5}-\d{1,3}[a-z*]?)\s*$/i);
  if (cm) { code = cm[1].replace(/\s/, '-'); s = s.slice(0, cm.index).trim(); }
  return { qty, name: s.trim(), code };
}

export function parseDeck(text) {
  const entries = [];
  const unknown = [];
  let sec = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    const s = sectionOf(line);
    if (s) { sec = s; continue; }
    const { qty, name, code } = parseLine(line);
    if (!name && !code) continue;
    const card = findCard({ code, name });
    if (!card) { unknown.push(line); continue; }
    let section = sec;
    if (!section || section === 'main') {
      if (card.t === 'Legend') section = 'legend';
      else if (card.t === 'Battlefield') section = 'battlefields';
      else if (card.t === 'Rune') section = 'runes';
      else section = 'main';
    }
    entries.push({ section, qty, card });
  }
  // Si no se indicó el campeón, elegimos la primera unidad campeona que encaje con la leyenda
  const legend = entries.find((e) => e.section === 'legend')?.card;
  if (legend && !entries.some((e) => e.section === 'champion')) {
    const tag = legend.tags?.[0];
    const e = entries.find((x) => x.section === 'main' && x.card.sup === 'Champion' && x.card.tags?.includes(tag));
    if (e) {
      if (e.qty > 1) { e.qty -= 1; entries.push({ section: 'champion', qty: 1, card: e.card, auto: true }); }
      else e.section = 'champion';
    }
  }
  return { entries, unknown };
}

const sum = (arr) => arr.reduce((a, e) => a + e.qty, 0);

export function validateDeck({ entries, unknown }) {
  const errors = [];
  const warns = [];
  const by = (s) => entries.filter((e) => e.section === s);
  const legends = by('legend');
  const champ = by('champion');
  const main = [...champ, ...by('main')];
  const runes = by('runes');
  const bfs = by('battlefields');
  const side = by('side');
  const legend = legends[0]?.card;

  if (unknown.length) errors.push(`${unknown.length} línea(s) no reconocidas: ${unknown.slice(0, 3).join(' · ')}${unknown.length > 3 ? '…' : ''}`);
  if (sum(legends) !== 1) errors.push(`Debe haber exactamente 1 Leyenda (hay ${sum(legends)}).`);
  if (sum(champ) !== 1) errors.push(`Debe haber exactamente 1 Campeón elegido (hay ${sum(champ)}).`);
  if (legend && champ[0]) {
    const c = champ[0].card;
    if (c.sup !== 'Champion') errors.push(`${c.n} no es una unidad Campeón.`);
    else if (!c.tags?.includes(legend.tags?.[0])) errors.push(`El campeón ${c.b} no corresponde a la leyenda (${legend.tags?.[0]}).`);
  }
  const nMain = sum(main);
  if (nMain < 40) errors.push(`El mazo principal tiene ${nMain} cartas (campeón incluido); deben ser 40.`);
  if (nMain > 40) errors.push(`El mazo principal tiene ${nMain} cartas (campeón incluido); deben ser 40.`);

  // Máx. 3 copias por carta (cualquier impresión cuenta igual); el sideboard cuenta junto al principal
  const copies = new Map();
  for (const e of [...main, ...side]) copies.set(e.card.nb, (copies.get(e.card.nb) || 0) + e.qty);
  for (const [nb, n] of copies) if (n > 3) errors.push(`Máximo 3 copias: ${printingsOf({ nb })[0]?.b || nb} tiene ${n}.`);

  const nR = sum(runes);
  if (nR !== 12) errors.push(`Las runas deben ser 12 (hay ${nR}).`);
  const bfNames = new Set(bfs.map((e) => e.card.nb));
  if (sum(bfs) !== 3 || bfNames.size !== 3) errors.push(`Hacen falta 3 campos de batalla distintos (hay ${sum(bfs)}, ${bfNames.size} distintos).`);
  if (sum(side) > 8) warns.push(`El sideboard suele ser de hasta 8 cartas (hay ${sum(side)}).`);

  if (legend) {
    const doms = new Set(legend.d || []);
    const off = [...main, ...runes, ...side].filter((e) => (e.card.d || []).some((d) => d !== 'Colorless' && !doms.has(d)));
    const names = [...new Set(off.map((e) => e.card.b))];
    if (names.length) errors.push(`Fuera de los dominios de la leyenda (${[...doms].join(' / ')}): ${names.slice(0, 5).join(', ')}${names.length > 5 ? '…' : ''}`);
    const sig = [...main, ...side].filter((e) => e.card.sup === 'Signature');
    if (sum(sig) > 3) errors.push(`Máximo 3 cartas Signature (hay ${sum(sig)}).`);
    const badSig = sig.filter((e) => !e.card.tags?.includes(legend.tags?.[0]));
    if (badSig.length) errors.push(`Cartas Signature de otro campeón: ${[...new Set(badSig.map((e) => e.card.b))].join(', ')}`);
  }
  for (const e of entries) if (e.card.sup === 'Token') errors.push(`${e.card.n} es un token, no va en el mazo.`);

  return { ok: errors.length === 0, errors, warns, counts: { main: nMain, runes: nR, battlefields: sum(bfs), side: sum(side) }, legend };
}

/**
 * Texto para pegar en Cardmarket → Wants (lo usa el Shopping Wizard).
 * format: 'x' → "2x Nombre" · 'plain' → "2 Nombre" · 'set' → "2x Nombre (Origins)"
 * Devuelve bloques de máx. 150 líneas (límite de Cardmarket por pegado).
 */
export function cardmarketWants(analysis, { format = 'x', subtractFriends = false, sets = [], max = 150 } = {}) {
  const lines = [];
  for (const r of analysis.rows) {
    let n = r.missing;
    if (subtractFriends) n -= r.friendsHave.reduce((a, f) => a + f.n, 0);
    if (n <= 0) continue;
    const base = printingsOf(r.card)[0] || r.card; // impresión normal de la carta
    const name = String(base.cmn || base.b || base.n).replace(/\s*\([^)]*\)\s*$/, '').trim();
    const setName = sets.find((s) => s.id === base.s)?.name || base.s;
    lines.push(format === 'plain' ? `${n} ${name}` : format === 'set' ? `${n}x ${name} (${setName})` : `${n}x ${name}`);
  }
  const chunks = [];
  for (let i = 0; i < lines.length; i += max) chunks.push(lines.slice(i, i + max).join('\n'));
  return { lines: lines.length, copies: lines.reduce((a, l) => a + parseInt(l, 10), 0), chunks };
}

/** Cantidad de una carta (todas sus impresiones) en una colección {key:{q,f}} */
export function ownedCount(collection, card) {
  let n = 0;
  for (const p of printingsOf(card)) { const v = collection?.[p.k]; if (v) n += (v.q || 0) + (v.f || 0); }
  return n;
}

/**
 * Para cada carta del mazo: cuántas necesito, cuántas tengo, cuántas faltan, precio más barato y amigos que la tienen.
 * friends: [{id, name, collection}]
 */
export function analyzeDeck(parsed, collection, friends = []) {
  const need = new Map();
  for (const e of parsed.entries) {
    const cur = need.get(e.card.nb) || { card: e.card, need: 0, sections: new Set() };
    cur.need += e.qty; cur.sections.add(e.section);
    need.set(e.card.nb, cur);
  }
  const rows = [];
  let missingTotal = 0, missingCost = 0, unpriced = 0, deckValue = 0;
  for (const r of need.values()) {
    const have = ownedCount(collection, r.card);
    const missing = Math.max(0, r.need - have);
    const cheap = cheapest(r.card);
    const friendsHave = friends.map((f) => ({ id: f.id, name: f.name, n: ownedCount(f.collection, r.card) })).filter((f) => f.n > 0);
    if (cheap) deckValue += cheap.eur * r.need;
    if (missing) {
      missingTotal += missing;
      if (cheap) missingCost += cheap.eur * missing; else unpriced += missing;
    }
    rows.push({ ...r, sections: [...r.sections], have: Math.min(have, r.need), haveTotal: have, missing, cheap, friendsHave });
  }
  const order = ['legend', 'champion', 'main', 'battlefields', 'runes', 'side'];
  rows.sort((a, b) => (b.missing > 0) - (a.missing > 0) || order.indexOf(a.sections[0]) - order.indexOf(b.sections[0]) || a.card.b.localeCompare(b.card.b));
  const total = parsed.entries.reduce((a, e) => a + e.qty, 0);
  return { rows, total, missingTotal, missingCost, unpriced, deckValue, haveTotal: total - missingTotal };
}
