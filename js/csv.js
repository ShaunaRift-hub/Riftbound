// Lectura de CSV de apps de escaneo (CardNexus, Riftmana, Riftarc…) o genéricos.
import { findCard, norm, printingsOf } from './catalog.js';

export function parseCSV(text) {
  text = String(text).replace(/^﻿/, '');
  const first = text.split(/\r?\n/).find((l) => l.trim()) || '';
  const count = (ch) => first.split(ch).length - 1;
  const sep = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows.map((r) => r.map((c) => c.trim()));
}

// Alias de cabeceras (normalizados con norm())
const COLS = {
  name: ['card name', 'name', 'nombre', 'card', 'carta', 'card title', 'title'],
  qty: ['quantity', 'qty', 'count', 'cantidad', 'amount', 'copies', 'copias', 'normal', 'non foil', 'nonfoil', 'regular', 'standard', 'owned', 'have', 'total'],
  foil: ['foil', 'foil qty', 'foil quantity', 'foils', 'cantidad foil', 'foil count'],
  code: ['variant number', 'card id', 'cardid', 'card code', 'code', 'codigo', 'riftbound id', 'id', 'card number id', 'sku'],
  number: ['collector number', 'number', 'numero', 'no', 'card number', 'collector no', 'num', 'collector'],
  set: ['expansion', 'set', 'set code', 'set name', 'edicion', 'expansion code', 'set id'],
  vtype: ['variant type', 'variant label type', 'art type', 'tipo de variante'],
  finish: ['finish', 'printing', 'foil normal', 'variant', 'treatment', 'acabado'],
};

function detect(header) {
  const h = header.map((x) => norm(x));
  const pick = (alias, used) => {
    for (const a of alias) { const i = h.indexOf(a); if (i >= 0 && !used.has(i)) return i; }
    return -1;
  };
  const used = new Set();
  const idx = {};
  for (const k of ['foil', 'code', 'number', 'set', 'vtype', 'finish', 'name', 'qty']) {
    idx[k] = pick(COLS[k], used);
    if (idx[k] >= 0) used.add(idx[k]);
  }
  return idx;
}

const VARIANT = { 'alternate art': 'alternate', alternate: 'alternate', 'alt art': 'alternate', overnumbered: 'overnumbered', signature: 'signature', showcase: 'showcase' };

const toInt = (v) => { const n = parseInt(String(v ?? '').replace(/[^\d-]/g, ''), 10); return Number.isFinite(n) && n > 0 ? n : 0; };

/**
 * Devuelve { format, items:[{card, qty, foil, raw}], unknown:[{line, name, code, qty, foil, raw}] }
 * Las filas repetidas de la misma carta se suman.
 */
export function readCollectionCSV(text) {
  const rows = parseCSV(text);
  if (!rows.length) return { format: 'vacío', items: [], unknown: [] };
  let header = rows[0];
  let idx = detect(header);
  let body = rows.slice(1);
  // Sin cabecera reconocible: intentamos "cantidad,nombre" o "nombre,cantidad"
  if (idx.name < 0 && idx.code < 0 && idx.number < 0) {
    const looksQtyFirst = /^\d+x?$/i.test(header[0]);
    idx = looksQtyFirst ? { qty: 0, name: 1, foil: -1, code: -1, number: -1, set: -1, vtype: -1, finish: -1 } : { name: 0, qty: header.length > 1 ? 1 : -1, foil: -1, code: -1, number: -1, set: -1, vtype: -1, finish: -1 };
    body = rows;
    header = [];
  }
  const h = header.map(norm);
  const format = h.includes('card id') && h.includes('normal') ? 'Riftmana'
    : h.includes('collector number') && h.includes('expansion') ? 'CardNexus'
    : h.includes('variant number') && h.includes('quantity') ? 'Escáner (Variant Number, Quantity, Foil)'
    : header.length ? 'Genérico' : 'Lista simple';
  // ¿La columna Foil es sí/no (true/false, 1/0) en lugar de una cantidad? Solo si hay una columna de cantidad total.
  const BOOL = /^(true|false|yes|no|si|sí|y|n|x|1|0|foil|)$/i;
  const foilIsBool = idx.foil >= 0 && idx.qty >= 0 && !/normal|non ?foil|regular|standard/.test(h[idx.qty] || '')
    && body.every((r) => BOOL.test(String(r[idx.foil] ?? '').trim()));

  const merged = new Map();
  const unknown = [];
  let tokens = 0;
  body.forEach((r, i) => {
    // Nombres con comas sin comillas ("SFD-110a,Fiora, Peerless,1"): la fila trae campos de más.
    // Juntamos los sobrantes en la columna del nombre para que el resto de columnas quede en su sitio.
    if (header.length && r.length > header.length && idx.name >= 0) {
      const extra = r.length - header.length;
      r = [...r.slice(0, idx.name), r.slice(idx.name, idx.name + extra + 1).join(', ').replace(/\s+/g, ' '), ...r.slice(idx.name + extra + 1)];
    }
    const get = (k) => (idx[k] >= 0 ? r[idx[k]] ?? '' : '');
    const name = get('name').replace(/^\d+x?\s+/i, '');
    const code = get('code');
    const number = get('number');
    const set = get('set');
    const finish = norm(get('finish'));
    let qty = idx.qty >= 0 ? toInt(get('qty')) : 1;
    let foil = idx.foil >= 0 && !foilIsBool ? toInt(get('foil')) : 0;
    // Columna "Foil" con sí/no en lugar de cantidad
    if (idx.foil >= 0 && /^(yes|si|sí|true|y|x|foil)$/i.test(get('foil').trim()) || (foilIsBool && get('foil').trim() === '1')) { foil = qty; qty = 0; }
    if (finish && /foil/.test(finish) && !/non ?foil|normal/.test(finish)) { foil += qty; qty = 0; }
    if (idx.qty < 0 && idx.foil >= 0 && !foil) qty = 1;
    if (!qty && !foil) return;
    if (!name && !code && !number) return;
    // Fichas (tokens, p. ej. SFD-T01 Mech): no son cartas coleccionables → se ignoran con una nota
    if (/(^|-)t\d+$/i.test(String(code || number).trim())) { tokens += qty + foil; return; }
    let card = findCard({ code: code || (number ? number : ''), set, name });
    // Variante (Alternate Art, Overnumbered…) indicada aparte y el código no la distingue → buscarla dentro de la edición
    const want = VARIANT[norm(get('vtype'))];
    if (card && want && card.v !== want) {
      const opts = printingsOf(card).filter((p) => p.v === want && p.s === card.s);
      if (opts.length === 1) card = opts[0];
      else { unknown.push({ line: i + 2, name: `${name || card.b} (${get('vtype')})`, code, qty, foil, raw: r.join(' · ') }); return; }
    }
    if (card?.sup === 'Token') { tokens += qty + foil; return; }
    if (!card) { unknown.push({ line: i + (header.length ? 2 : 1), name, code: code || [set, number].filter(Boolean).join(' '), qty, foil, raw: r.join(' · ') }); return; }
    const prev = merged.get(card.k) || { card, qty: 0, foil: 0 };
    prev.qty += qty; prev.foil += foil;
    merged.set(card.k, prev);
  });
  return { format, items: [...merged.values()], unknown, tokens };
}

export function collectionToCSV(collection, cardsByKey) {
  const lines = ['Card ID,Card Name,Set,Normal,Foil'];
  for (const [k, v] of Object.entries(collection)) {
    const c = cardsByKey.get(k);
    const name = c ? c.n : k;
    lines.push([k.toUpperCase(), `"${name.replace(/"/g, '""')}"`, c?.s || '', v.q || 0, v.f || 0].join(','));
  }
  return lines.join('\n');
}
