// Pruebas rápidas de la lógica (sin navegador): node tests/run-tests.mjs
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

globalThis.fetch = async (url) => ({ ok: true, json: async () => JSON.parse(await readFile(new URL('../' + url, import.meta.url))) });
const { loadCatalog, findCard, codeKey } = await import('../js/catalog.js');
const { readCollectionCSV } = await import('../js/csv.js');
const { parseDeck, validateDeck, analyzeDeck, cardmarketWants } = await import('../js/deck.js');
const { applyItems } = await import('../js/store.js');
await loadCatalog('data/cards.json');
const txt = (f) => readFile(new URL(f, import.meta.url), 'utf8');
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('✓', name); };

t('códigos', () => {
  assert.equal(codeKey('OGN-030'), 'ogn-030');
  assert.equal(codeKey('ogn-030a-298'), 'ogn-030a');
  assert.equal(codeKey('30', 'Origins'), 'ogn-030');
  assert.equal(findCard({ code: 'OGN-030' }).n, 'Jinx, Demolitionist');
  assert.equal(findCard({ name: 'jinx demolitionist' }).k, 'ogn-030');
  assert.equal(findCard({ name: 'Jinx - Loose Cannon' }).n, 'Jinx, Loose Cannon');
});

const nx = readCollectionCSV(await txt('sample-cardnexus.csv'));
t('CSV CardNexus', () => {
  assert.equal(nx.format, 'CardNexus');
  assert.equal(nx.unknown.length, 1);
  assert.equal(nx.items.find((i) => i.card.k === 'ogn-030').qty, 3); // 2 por número + 1 por nombre
  assert.ok(nx.items.some((i) => i.foil === 1));
});
const rm = readCollectionCSV(await txt('sample-riftmana.csv'));
t('CSV Riftmana', () => { assert.equal(rm.format, 'Riftmana'); assert.equal(rm.items.length, 6); assert.equal(rm.tokens, 1); assert.equal(rm.unknown.length, 1); });
const fr = readCollectionCSV(await txt('sample-amigo-ana.csv'));
t('CSV genérico con ;', () => { assert.equal(fr.unknown.length, 0); assert.equal(fr.items.length, 6); });

const sc = readCollectionCSV(await txt('sample-escaner.csv'));
t('CSV de escáner (code,name,count) con comas sin comillas, repetidas y fichas', () => {
  assert.equal(sc.unknown.length, 0);
  assert.equal(sc.tokens, 3);
  const by = Object.fromEntries(sc.items.map((i) => [i.card.k, i]));
  assert.equal(by['sfd-001'].qty, 3); // filas repetidas se suman
  assert.equal(by['sfd-110a'].card.n, 'Fiora, Peerless (Alternate Art)'); // variante exacta
  assert.equal(by['ogn-111'].card.n, 'Heimerdinger, Inventor');
  assert.equal(by['ogn-030'].qty, 2);
});

const fin = readCollectionCSV(await txt('sample-scanner-final.csv'));
t('CSV final del escáner (Variant Number, Foil true/false, Quantity)', () => {
  assert.equal(fin.unknown.length, 0);
  assert.equal(fin.items.length, 4);
  assert.equal(fin.items.reduce((a, i) => a + i.qty + i.foil, 0), 5);
  const by = Object.fromEntries(fin.items.map((i) => [i.card.k, i]));
  assert.deepEqual([by['ven-151'].qty, by['ven-151'].foil], [0, 1]); // Foil=true
  assert.equal(by['ven-151'].card.n, "Mel, Soul's Reflection");
  assert.deepEqual([by['ven-100'].qty, by['ven-100'].foil], [2, 0]);
  assert.ok(fin.items.every((i) => i.card.eur != null), 'todas con precio');
});
t('Variant Type sin letra en el código → impresión correcta o lista para elegir', () => {
  const head = 'Variant Number,Card Name,Set,Variant Type,Foil,Quantity\n';
  const r = readCollectionCSV(head + 'OGN-030,"Jinx, Demolitionist",Origins,Alternate Art,1,1\nOGN-030,"Jinx, Demolitionist",Origins,Signature,0,1\nOGN-001,Blazing Scorcher,Origins,Standard,no,2');
  assert.equal(r.items.find((i) => i.card.k === 'ogn-030a')?.foil, 1);
  assert.equal(r.unknown.length, 1); // no hay Jinx Signature en Origins → a la lista para elegir por foto
  assert.equal(r.items.find((i) => i.card.k === 'ogn-001')?.qty, 2);
});

t('precios: cartas solo foil usan el precio foil de Cardmarket', () => {
  const seal = findCard({ code: 'OGN-163' }); // Seal of Strength, Epic, solo existe en foil
  assert.equal(seal.fo, true);
  assert.equal(seal.eur, seal.eurFoil);
  assert.ok(seal.eur < 10, `precio ${seal.eur}`); // antes salía 11,38 € (campo «normal», sin ventas reales)
  const common = findCard({ code: 'OGN-001' });
  assert.ok(!common.fo && common.eur < 1);
});

t('sumar / restar / reemplazar', () => {
  let col = applyItems({}, nx.items, 'add');
  const before = Object.values(col).reduce((a, v) => a + v.q + v.f, 0);
  col = applyItems(col, rm.items, 'add');
  const after = Object.values(col).reduce((a, v) => a + v.q + v.f, 0);
  assert.equal(after - before, rm.items.reduce((a, i) => a + i.qty + i.foil, 0));
  col = applyItems(col, rm.items, 'remove');
  assert.equal(Object.values(col).reduce((a, v) => a + v.q + v.f, 0), before);
  col = applyItems(col, rm.items, 'replace');
  assert.equal(Object.keys(col).length, rm.items.length);
});

const deck = parseDeck(await txt('sample-deck.txt'));
t('mazo de ejemplo legal', () => {
  const v = validateDeck(deck);
  assert.deepEqual(v.errors, []);
  assert.equal(v.counts.main, 40);
});
t('mazo ilegal detectado', () => {
  const v = validateDeck(parseDeck('Legend:\n1 Jinx, Loose Cannon\nMainDeck:\n4 Cleave\n1 Calm Rune'));
  assert.ok(v.errors.some((e) => e.includes('Máximo 3')));
  assert.ok(v.errors.some((e) => e.includes('runas')));
  assert.ok(v.errors.some((e) => e.includes('Campeón')));
});
t('faltantes y amigos', () => {
  const col = applyItems(applyItems({}, nx.items, 'add'), rm.items, 'add');
  const friend = { id: 'a', name: 'Ana', collection: Object.fromEntries(fr.items.map((i) => [i.card.k, { q: i.qty, f: i.foil }])) };
  const a = analyzeDeck(deck, col, [friend]);
  assert.ok(a.missingTotal > 0);
  assert.ok(a.missingCost > 0);
  const withAna = a.rows.filter((r) => r.missing && r.friendsHave.length);
  assert.ok(withAna.length >= 3);
  console.log(`   faltan ${a.missingTotal} cartas (${a.missingCost.toFixed(2)} €), Ana tiene ${withAna.length} de ellas`);
});
t('exportar faltantes a Cardmarket', () => {
  const col = applyItems(applyItems({}, nx.items, 'add'), rm.items, 'add');
  const friend = { id: 'a', name: 'Ana', collection: Object.fromEntries(fr.items.map((i) => [i.card.k, { q: i.qty, f: i.foil }])) };
  const a = analyzeDeck(deck, col, [friend]);
  const w = cardmarketWants(a);
  assert.equal(w.copies, a.missingTotal);
  assert.ok(w.chunks[0].split('\n').every((l) => /^\d+x [^()]+$/.test(l)), w.chunks[0]);
  assert.ok(w.chunks[0].includes('3x Hextech Ray'));
  assert.ok(cardmarketWants(a, { subtractFriends: true }).copies < w.copies);
  assert.ok(cardmarketWants(a, { format: 'set', sets: [{ id: 'OGN', name: 'Origins' }] }).chunks[0].includes('(Origins)'));
  assert.equal(cardmarketWants(a, { max: 3 }).chunks[0].split('\n').length, 3);
  const z = analyzeDeck(parseDeck('1 Ziggs, Short-Fused (RAD-023A)'), {}, []);
  assert.equal(cardmarketWants(z).chunks[0], '1x Ziggs, Short Fused'); // nombre exacto del producto en Cardmarket
});
console.log(`\n${n} pruebas OK`);
