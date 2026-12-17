// Almacenamiento con dos modos y la misma interfaz:
//  - LocalStore: localStorage + exportar/importar JSON (funciona sin cuenta ni internet).
//  - CloudStore: Supabase (enlace mágico por email, colección y mazos sincronizados, amigos por código).
// Colección = { [card_key]: { q: normales, f: foil } }

const LS = 'riftbound.v1';
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
const clean = (col) => Object.fromEntries(Object.entries(col).filter(([, v]) => (v.q || 0) + (v.f || 0) > 0));

export function applyItems(collection, items, mode) {
  const next = mode === 'replace' ? {} : { ...collection };
  for (const { card, qty, foil } of items) {
    const cur = next[card.k] || { q: 0, f: 0 };
    if (mode === 'remove') next[card.k] = { q: Math.max(0, cur.q - qty), f: Math.max(0, cur.f - foil) };
    else next[card.k] = { q: cur.q + qty, f: cur.f + foil };
  }
  return clean(next);
}

export class LocalStore {
  mode = 'local';
  constructor() {
    try { this.s = JSON.parse(localStorage.getItem(LS)) || {}; } catch { this.s = {}; }
    this.s.profile ||= { name: 'Yo' };
    this.s.collection ||= {};
    this.s.decks ||= [];
    this.s.friends ||= [];
  }
  save() { localStorage.setItem(LS, JSON.stringify(this.s)); }
  async init() { return { mode: 'local', user: null }; }
  async getProfile() { return { name: this.s.profile.name, shareCode: null }; }
  async setName(name) { this.s.profile.name = name || 'Yo'; this.save(); }
  async getCollection() { return this.s.collection; }
  async setCard(key, q, f) {
    if (q + f > 0) this.s.collection[key] = { q: Math.max(0, q), f: Math.max(0, f) }; else delete this.s.collection[key];
    this.save();
  }
  async importItems(items, mode) { this.s.collection = applyItems(this.s.collection, items, mode); this.save(); }
  async getDecks() { return this.s.decks; }
  async saveDeck(deck) {
    const d = { ...deck, id: deck.id || uid(), updated: new Date().toISOString() };
    const i = this.s.decks.findIndex((x) => x.id === d.id);
    if (i >= 0) this.s.decks[i] = d; else this.s.decks.unshift(d);
    this.save(); return d;
  }
  async deleteDeck(id) { this.s.decks = this.s.decks.filter((d) => d.id !== id); this.save(); }
  async getFriends() { return this.s.friends; }
  async addFriend({ name, collection, decks = [] }) {
    const ex = this.s.friends.find((f) => f.name.toLowerCase() === name.toLowerCase());
    if (ex) { ex.collection = collection; ex.decks = decks; ex.updated = new Date().toISOString(); }
    else this.s.friends.push({ id: uid(), name, collection, decks, updated: new Date().toISOString() });
    this.save();
  }
  async removeFriend(id) { this.s.friends = this.s.friends.filter((f) => f.id !== id); this.save(); }
  // Fichero para pasar a amigos
  shareFile() {
    return { type: 'riftbound-share', version: 1, name: this.s.profile.name, exported: new Date().toISOString(), collection: this.s.collection, decks: this.s.decks.map(({ name, list }) => ({ name, list })) };
  }
  backup() { return { type: 'riftbound-backup', version: 1, exported: new Date().toISOString(), ...this.s }; }
  async restore(data) {
    if (data?.type !== 'riftbound-backup') throw new Error('No es una copia de seguridad de esta app');
    const { type, version, exported, ...rest } = data;
    this.s = { profile: { name: 'Yo' }, collection: {}, decks: [], friends: [], ...rest };
    this.save();
  }
  async wipe() { localStorage.removeItem(LS); }
}

function authMsg(e) {
  const m = String(e?.message || e);
  if (/invitaci|database error saving new user/i.test(m)) return 'Necesitas una invitación válida de un amigo (su enlace o su código).';
  if (/invalid login credentials/i.test(m)) return 'Email o contraseña incorrectos.';
  if (/already registered|already exists/i.test(m)) return 'Ya existe una cuenta con ese email: pulsa «Entrar».';
  if (/email not confirmed/i.test(m)) return 'Tienes que confirmar el email antes de entrar (revisa tu correo).';
  if (/password.*(at least|short|characters)/i.test(m)) return 'La contraseña debe tener al menos 6 caracteres.';
  if (/rate limit|too many/i.test(m)) return 'Demasiados intentos. Espera un poco y vuelve a probar.';
  if (/invalid.*email|email.*invalid/i.test(m)) return 'Ese email no es válido.';
  return m;
}

export class CloudStore extends LocalStore {
  mode = 'cloud';
  constructor(cfg) { super(); this.cfg = cfg; this.sb = null; this.user = null; this.cache = null; }

  async init() {
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
    this.sb = createClient(this.cfg.SUPABASE_URL, this.cfg.SUPABASE_ANON_KEY);
    const { data } = await this.sb.auth.getSession();
    this.user = data.session?.user || null;
    addEventListener('pagehide', () => { this.flush().catch(() => {}); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.flush().catch(() => {}); });
    this.sb.auth.onAuthStateChange((_e, s) => { const was = this.user?.id; this.user = s?.user || null; if (was !== this.user?.id) location.reload(); });
    return { mode: 'cloud', user: this.user };
  }
  // Email + contraseña (el correo gratuito de Supabase solo manda ~2 emails/hora; no dependemos de él)
  async login(email, password) {
    const { error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw new Error(authMsg(error));
  }
  // Registro solo por invitación: el servidor exige un código válido (código de amigo de un miembro o código maestro)
  async signup(email, password, username, invite) {
    const { data, error } = await this.sb.auth.signUp({ email, password, options: { data: { username: username || email.split('@')[0], invite: String(invite || '').trim().toUpperCase() } } });
    if (error) throw new Error(authMsg(error));
    return { needsConfirm: !data.session };
  }
  async logout() { await this.sb.auth.signOut(); }
  need() { if (!this.user) throw new Error('Inicia sesión para usar la nube'); }
  chk({ data, error }) { if (error) throw new Error(error.message); return data; }

  async getProfile() {
    this.need();
    const p = this.chk(await this.sb.from('profiles').select('username, share_code').eq('id', this.user.id).single());
    return { name: p.username, shareCode: p.share_code };
  }
  async setName(name) { this.need(); this.chk(await this.sb.from('profiles').update({ username: name || 'Jugador' }).eq('id', this.user.id)); }

  async fetchCollection(userId) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const page = this.chk(await this.sb.from('collection').select('card_key, qty, foil_qty').eq('user_id', userId).range(from, from + 999));
      rows.push(...page);
      if (page.length < 1000) break;
    }
    return Object.fromEntries(rows.filter((r) => r.qty + r.foil_qty > 0).map((r) => [r.card_key, { q: r.qty, f: r.foil_qty }]));
  }
  async getCollection() { this.need(); this.cache = await this.fetchCollection(this.user.id); return this.cache; }
  // Cambios a mano (+/−): se aplican al momento en pantalla y se guardan en lote tras una pausa
  async setCard(key, q, f) {
    this.need();
    this.cache ||= {};
    if (q + f > 0) this.cache[key] = { q, f }; else delete this.cache[key];
    (this.pending ||= new Set()).add(key);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush().catch((e) => console.error('Error al sincronizar', e)), 700);
  }
  async flush() {
    clearTimeout(this.timer);
    if (!this.pending?.size) return;
    const keys = [...this.pending]; this.pending.clear();
    const now = new Date().toISOString();
    const up = keys.filter((k) => this.cache[k]).map((k) => ({ user_id: this.user.id, card_key: k, qty: this.cache[k].q, foil_qty: this.cache[k].f, updated_at: now }));
    const del = keys.filter((k) => !this.cache[k]);
    try {
      if (up.length) this.chk(await this.sb.from('collection').upsert(up));
      if (del.length) this.chk(await this.sb.from('collection').delete().eq('user_id', this.user.id).in('card_key', del));
    } catch (e) { keys.forEach((k) => this.pending.add(k)); throw e; }
  }
  async importItems(items, mode) {
    this.need();
    await this.flush();
    const before = this.cache || await this.fetchCollection(this.user.id);
    const next = applyItems(before, items, mode);
    const now = new Date().toISOString();
    const gone = Object.keys(before).filter((k) => !next[k]);
    const rows = Object.entries(next).filter(([k, v]) => before[k]?.q !== v.q || before[k]?.f !== v.f)
      .map(([k, v]) => ({ user_id: this.user.id, card_key: k, qty: v.q, foil_qty: v.f, updated_at: now }));
    for (let i = 0; i < rows.length; i += 500) this.chk(await this.sb.from('collection').upsert(rows.slice(i, i + 500)));
    for (let i = 0; i < gone.length; i += 200) this.chk(await this.sb.from('collection').delete().eq('user_id', this.user.id).in('card_key', gone.slice(i, i + 200)));
    this.cache = next;
  }
  async getDecks() {
    this.need();
    return this.chk(await this.sb.from('decks').select('id, name, list, updated_at').eq('user_id', this.user.id).order('updated_at', { ascending: false }))
      .map((d) => ({ id: d.id, name: d.name, list: d.list, updated: d.updated_at }));
  }
  async saveDeck(deck) {
    this.need();
    const row = { user_id: this.user.id, name: deck.name, list: deck.list, updated_at: new Date().toISOString() };
    if (deck.id) row.id = deck.id;
    const d = this.chk(await this.sb.from('decks').upsert(row).select().single());
    return { id: d.id, name: d.name, list: d.list, updated: d.updated_at };
  }
  async deleteDeck(id) { this.need(); this.chk(await this.sb.from('decks').delete().eq('id', id)); }

  // Amigos: los de la nube (por código) + los importados desde fichero, que siguen en local
  async getFriends() {
    this.need();
    const fr = this.chk(await this.sb.from('friendships').select('owner_id').eq('viewer_id', this.user.id));
    const ids = fr.map((f) => f.owner_id);
    const out = [];
    if (ids.length) {
      const profs = this.chk(await this.sb.from('profiles').select('id, username').in('id', ids));
      for (const p of profs) out.push({ id: p.id, name: p.username, cloud: true, collection: await this.fetchCollection(p.id) });
    }
    return [...out, ...this.s.friends];
  }
  async addFriendByCode(code) { this.need(); return this.chk(await this.sb.rpc('add_friend', { code })); }
  async removeFriend(id) {
    if (this.s.friends.some((f) => f.id === id)) return super.removeFriend(id);
    this.need(); this.chk(await this.sb.from('friendships').delete().eq('viewer_id', this.user.id).eq('owner_id', id));
  }
  shareFile() { return { ...super.shareFile(), collection: this.cache || {} }; }
  async uploadLocal() {
    // Sube la colección y mazos que había en este navegador (modo local) a la cuenta
    const local = new LocalStore();
    const items = Object.entries(local.s.collection).map(([k, v]) => ({ card: { k }, qty: v.q, foil: v.f }));
    if (items.length) await this.importItems(items, 'add');
    for (const d of local.s.decks) await this.saveDeck({ name: d.name, list: d.list });
    return { cards: items.length, decks: local.s.decks.length };
  }
}

export async function createStore() {
  let cfg = null;
  try { cfg = (await import('../config.js')).default; } catch { /* sin config.js → modo local */ }
  const forceLocal = localStorage.getItem('riftbound.forceLocal') === '1';
  if (cfg?.SUPABASE_URL && cfg?.SUPABASE_ANON_KEY && !forceLocal) {
    const s = new CloudStore(cfg);
    try { await s.init(); return s; } catch (e) { console.warn('Nube no disponible, uso modo local', e); }
  }
  const s = new LocalStore();
  s.cloudAvailable = !!(cfg?.SUPABASE_URL && cfg?.SUPABASE_ANON_KEY);
  await s.init();
  return s;
}
