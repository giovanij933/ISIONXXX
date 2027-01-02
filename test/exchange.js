'use strict';

// Made-up devices and a made-up GitHub around sync.js's own code (taken out of the file, from the merge to the pass: no
// page needed). Entries are made, edited and deleted at random on two or three devices that sync at the same moment,
// requests and answers get lost, a browser's database fails for a while, pages are opened anew. In the end every device holds the same: every entry but the
// deleted ones, every edit made on one device alone, and nothing goes up any more; a device that joins gets it all.
// A round that fails says what happened to its entry. Used by sync.test.js (ARCHITECTURE.md 2qq, 2ww)
const assert = require('node:assert/strict');
const DATA = ['isx.mind.v1', 'nj.meals.v1'], CFG = JSON.stringify({ token: 't', gist: 'g1', pass: 'pw' }), FEB = Date.UTC(2027, 1, 20), JAN = Date.UTC(2027, 0, 20);

// one device's page: sync.js between its merge and its timers, with the browser's things handed to it
function build(src) {
  const a = src.indexOf('/* ---------- merge ---------- */'), b = src.indexOf('  async function sync() {'); assert.ok(a > 0 && b > a, 'sync.js has its parts where this looks for them');
  return new Function('env', `const { window, ls, indexedDB, fetch, Date, KEYS } = env, { crypto } = globalThis, navigator = {}, NORELOAD = true, pre = {};
    const CFG = 'isx.sync.cfg', BASE = k => 'isx.sync.base.' + k, DEL = k => 'isx.sync.del.' + k, API = 'https://api.github.com/gists';
    const get = (k, d = null) => { const v = ls.getItem(k); return v == null ? d : JSON.parse(v) }, put = (k, v) => { ls.setItem(k, JSON.stringify(v)); return true };
    let cfg = get(CFG), state, msg, timer = 0, again = false, tries = 0, refused = false, joining = false; const paint = () => {}, schedule = () => {}, addEventListener = () => {};
    ${src.slice(a, b)}
    return { pass, same, open };`);
}

// lost: the share of requests, and of answers, that don't arrive
module.exports = async function exchange(src, { rounds, devices, lost = 0, seed = 1 }) {
  const page = build(src); let uid = 0, tick = 0; const did = { rounds: 0, uploads: 0, lost: 0 };
  // (mulberry32: a generator whose numbers don't start over within a run, as a simpler one's did)
  const r = () => { let t = seed = seed + 0x6D2B79F5 | 0; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296 };
  const ri = n => Math.floor(r() * n), nap = n => new Promise(ok => { let i = ri(n); const f = () => i-- > 0 ? setImmediate(f) : ok(); f() });
  const clock = day => class extends Date { static now() { return day + ++tick } };
  const note = () => ['a', 'Übung\n2. Zeile', '“quote” \\ \t tab', '🏋️‍♀️ emoji 😀', 'x\u2028y', '😃'][ri(6)] + ri(9);
  const entry = () => ({ id: 'r' + (uid++).toString(36) + ri(1e6).toString(36), at: 17e11 + uid * 6e4, mins: ri(60), ...(r() < .3 ? { note: note() } : {}), ...(r() < .1 ? { reps: [{ id: 'q' + uid++, t: uid }] } : {}) });
  const sorted = o => JSON.stringify(Object.entries(o).sort());

  // GitHub: a version for each upload, long files cut short with an address for the whole, as the real one answers
  const github = () => {
    const files = {}, V = [{ version: 'v0', files: {} }], story = [], G = { V, story, lost };
    const shown = f => Object.fromEntries(Object.entries(f).map(([k, c]) => [k, c.length > 2500 ? { filename: k, truncated: true, content: c.slice(0, 2500), raw_url: 'raw:' + Buffer.from(c).toString('base64') } : { filename: k, truncated: false, content: c }]));
    G.fetch = async (who, url, opt = {}) => {
      const ok = t => ({ status: 200, ok: true, text: async () => t }), at = /\/(v\d+)$/.exec(url)?.[1], gone = what => { if (r() >= G.lost) return; did.lost++; story.push(`${who} ${opt.method || 'GET'}: ${what} lost`); throw new Error(what + ' lost') };
      if (url.startsWith('raw:')) { await nap(3); return ok(Buffer.from(url.slice(4), 'base64').toString()) }
      await nap(6); gone('request');
      if (opt.method === 'PATCH') { const f = JSON.parse(opt.body).files; for (const k in f) files[k] = f[k].content; did.uploads++; V.push({ version: 'v' + V.length, files: { ...files } }); story.push(`${who} sends v${V.length - 1} (${Object.keys(f).join(' ')})`) }
      else story.push(`${who} reads ${at || 'v' + (V.length - 1)}`);
      const body = JSON.stringify({ id: 'g1', files: shown(at ? V.find(v => v.version === at).files : files), history: V.map(v => ({ version: v.version })).reverse() });
      await nap(6); gone('answer'); return ok(body);
    };
    return G;
  };
  // the browser's database, as much of it as the last synced copies need; down: it fails for now, as an iPhone's does at times
  const database = () => { const m = new Map(), later = f => queueMicrotask(f), db = { down: false, open() { const q = {}; later(() => q.onsuccess?.()); q.result = { createObjectStore() {}, transaction() {
    const t = { objectStore: () => ({ put: (v, k) => { if (!db.down) m.set(k, structuredClone(v)); return {} }, get: k => ({ result: structuredClone(m.get(k)) }), clear: () => { m.clear(); return {} } }) }; later(() => db.down ? t.onerror?.() : t.oncomplete?.()); return t } }; return q } }; return db };
  const device = (G, name, day, packs = true) => {
    const m = new Map([['isx.sync.cfg', CFG], ['isx.sync.me', JSON.stringify(name)]]), ls = { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => { m.set(k, String(v)) }, removeItem: k => { m.delete(k) } };
    const db = database(), env = { ls, indexedDB: db, KEYS: DATA, Date: clock(day), window: { DecompressionStream, ...(packs ? { CompressionStream } : {}) }, fetch: (...a) => G.fetch(name, ...a) };
    const d = { name, ls, db, open: () => { d.page = page(env) }, has: () => DATA.map(k => JSON.parse(ls.getItem(k) || 'null')) }; d.open(); return d;
  };

  async function round() {
    // most devices on a day in February (packed, in two files), some still on one in January, some that can't pack
    const G = github(), D = Array.from({ length: devices }, (_, i) => device(G, 'ABC'[i], r() < .06 ? JAN : FEB, r() > .08)), made = new Map(), gone = new Set();
    const wrote = (d, e) => { const was = made.get(e.id); made.set(e.id, { by: (was?.by || new Set()).add(d.name), now: JSON.stringify(e) }); G.story.push(`${d.name} ${was ? 'edits' : 'makes'} ${JSON.stringify(e)}`) };
    D.forEach((d, i) => { if (i && r() > .3) return; const n = i ? 4 : r() < .3 ? 60 : 8, [log, meals] = [0, 0].map(() => Array.from({ length: ri(n) }, entry)); [...log, ...meals].forEach(e => wrote(d, e));
      d.ls.setItem(DATA[0], JSON.stringify({ log, goal: 70, notes: {} })); if (meals.length) d.ls.setItem(DATA[1], JSON.stringify(meals)) });
    const edit = d => {
      const k = DATA[r() < .7 ? 0 : 1], x = JSON.parse(d.ls.getItem(k) || 'null') || (k === DATA[0] ? { log: [], goal: 70, notes: {} } : []), list = Array.isArray(x), L = list ? x : x.log;
      for (let c = 1 + ri(r() < .1 ? 40 : 3); c--;) {
        const i = ri(L.length || 1), e = L[i], add = () => { const n = entry(); L.splice(r() < .8 ? L.length : i, 0, n); wrote(d, n) };
        [add, add, add, () => { if (e) { e.mins = ri(600); wrote(d, e) } }, () => { if (e) { e.note = note(); wrote(d, e) } }, () => { if (e) { L.splice(i, 1); gone.add(e.id); G.story.push(`${d.name} deletes ${e.id}`) } },
          () => { if (!list) x.goal = ri(99) }, () => { if (!list) x.notes['2027-02-0' + (1 + ri(9))] = note() }, () => { if (!list) r() < .5 ? x['f' + ri(3)] = ri(5) : delete x['f' + ri(3)] }][ri(9)]();
      }
      d.ls.setItem(k, JSON.stringify(x));
    };
    const sync = d => d.page.pass().catch(e => { if (!/lost|reach GitHub|last synced copy/.test(e.message)) throw e });
    for (let s = 6 + ri(14); s--;) await Promise.all(D.filter(() => r() < .6).map(async d => {
      await nap(8); d.db.down = lost > 0 && r() < .06; if (r() < .15) d.open(); if (r() < .8) edit(d); await nap(4); const p = sync(d); if (r() < .3) { await nap(10); edit(d) } await p;
    }));
    // the signal back, each syncs in turn until nothing goes up
    G.lost = 0; D.forEach(d => { d.db.down = false }); let turns = 0; for (let was = -1; was !== did.uploads && turns < 12; turns++) { was = did.uploads; for (const d of D) await sync(d) }
    let id = null; const fail = why => { const e = new Error(why); e.tell = { G, id }; throw e };
    if (turns === 12) fail('they never stop uploading to each other');
    const all = D.map(d => d.has()), same = D[0].page.same, have = new Map([...(all[0][0]?.log || []), ...(all[0][1] || [])].map(e => [e.id, e]));
    if (!all.every(x => same(x, all[0]))) fail('the devices don\'t hold the same');
    for (const [x, m] of made) { id = x; if (gone.has(x) !== !have.has(x)) fail(gone.has(x) ? 'a deleted entry is back' : 'an entry is lost'); if (!gone.has(x) && m.by.size === 1 && sorted(have.get(x)) !== sorted(JSON.parse(m.now))) fail('an edit is lost') }
    const n = did.uploads, last = device(G, 'new', FEB); id = null; await last.page.pass();
    if (!same(last.has(), all[0])) fail('a device that joins gets something else'); if (did.uploads !== n) fail('a device that joins with nothing uploads something');
  }
  // what the devices did, and what became of the entry in each version
  async function tell({ G, id }) {
    const d = device(G, 'x', FEB), out = []; let was = '';
    const then = async v => { for (const k of DATA) { const w = v.files[k + '.enc'], s = v.files[k + '.since']; if (!w) continue; const o = await d.page.open(k, s ? w + '\n' + s : w), e = (Array.isArray(o.data) ? o.data : o.data.log).find(e => e.id === id); if (e || o.del.includes(id)) return e ? JSON.stringify(e) : 'deleted' } return 'not there' };
    for (const l of G.story) { const v = / sends (v\d+)/.exec(l)?.[1], now = v && id ? await then(G.V.find(x => x.version === v)) : was; if (v || !/ (makes|edits|deletes) /.test(l) || id && l.includes(id)) out.push(now === was ? l : `${l}: ${now}`); was = now }
    return out.slice(-70).join('\n    ');
  }
  for (; did.rounds < rounds; did.rounds++) { const from = seed; try { await round() } catch (e) { if (e.tell) e.message = e.stack = `${e.message} (round ${did.rounds}, seed ${from}, entry ${e.tell.id})\n    ${await tell(e.tell)}`; throw e } }
  return did;
};
