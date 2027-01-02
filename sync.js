/* ISIONXXX // sync — keeps an app's data the same on every device.
   Shared, identical file in every app. Load it before the app's main script:
     <script src="sync.js" data-keys="isx.mind.v1"></script>
   data-keys = the localStorage keys holding that app's data (space separated).

   How it works
   - The app keeps saving to localStorage exactly as before; it works offline.
   - Each key is mirrored to one private GitHub gist, a file per key and one for what changed since,
     encrypted on the device (AES-GCM, key from your passphrase), so the gist holds nothing readable.
   - Sync is a merge, not an overwrite: records with an `id` are merged one by one, deletions
     travel as tombstones, and anything else is a three-way merge against the last synced copy.
     Entries made on two devices while offline both survive.
   - Runs on open, after every save (debounced), when the app comes back to the foreground and
     every few minutes. When another device changed something, the page reloads to show it, but
     never while a dialog is open.
   - Only what changed goes up, packed (gzip) before it is encrypted; a key the gist still holds
     as this page last saw it isn't decrypted or merged again (ARCHITECTURE.md 2qq, 2ww).
   - Setup is shared by every app on the same site: set it up once per browser.

   Storage budget
   - Every app on the site shares one localStorage quota (about 5 M characters). Every write goes through here, so
     this file tracks usage per key, warns when it passes 80% and, if a write does not fit, says so plainly
     (instead of the change vanishing) and fires an 'isx-storage' event: {used, budget, ratio, failed, key}.
     The error is still thrown, so an app's own catch keeps working. ISXSync.storage() reports usage per app. */
(() => {
  const KEYS = (document.currentScript?.dataset.keys || '').split(/\s+/).filter(Boolean);
  // data-noreload: the page re-reads its data itself (the ISIONXXX shell, whose reload would restart every app in it),
  // so a change from another device fires an 'isx-sync' event instead of reloading
  const NORELOAD = document.currentScript?.dataset.noreload != null;
  const CFG = 'isx.sync.cfg', BASE = k => 'isx.sync.base.' + k, DEL = k => 'isx.sync.del.' + k;
  const API = 'https://api.github.com/gists', EVERY = 5 * 60e3, DEBOUNCE = 2500;
  const ls = window.localStorage, setRaw = Storage.prototype.setItem;
  const get = (k, d = null) => { try { const v = ls.getItem(k); return v == null ? d : JSON.parse(v) } catch (e) { return d } };
  /* ---------- storage budget ---------- */
  // lengths per key, measured once and then kept current by our own writes and other pages' 'storage' events,
  // so a save never has to re-read everything to know how full storage is
  const QUOTA = 'isx.quota', WARN = .8, LEN = new Map(); let used = 0, warned = false;
  const track = (k, v) => { const n = v == null ? 0 : k.length + v.length; used += n - (LEN.get(k) || 0); if (n) LEN.set(k, n); else LEN.delete(k) };
  const scan = () => { LEN.clear(); used = 0; for (let i = 0; i < ls.length; i++) { const k = ls.key(i); track(k, ls.getItem(k)) } };
  try { scan() } catch (e) {}
  // ~5 M characters in Safari and Chrome; once a write fails here, the size it failed at is this device's real limit
  const DEF = 5 * 1024 * 1024, budget = () => { const q = +ls.getItem(QUOTA); return q > 1e5 ? q : DEF };
  const learn = n => { const v = String(n); try { setRaw.call(ls, QUOTA, v); track(QUOTA, v) } catch (e) {} };
  const isFull = e => e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);
  const APPS = [['isx.mind', 'MIND'], ['isx.training', 'TRAINING'], ['nj.', 'NUTRITION'], ['xl.', 'LEARN'], ['isx.journal', 'JOURNAL'],
    ['isx.rewire', 'REWIRE'], ['isx.checkin', 'Check-in'], ['isx.sync', 'Sync']];
  function storage() {
    const by = {};
    LEN.forEach((n, k) => { const a = (APPS.find(([p]) => k.startsWith(p)) || [, 'Other'])[1]; by[a] = (by[a] || 0) + n });
    const b = budget();
    return { used, budget: b, ratio: used / b, apps: Object.entries(by).map(([app, chars]) => ({ app, chars })).sort((x, y) => y.chars - x.chars) };
  }
  // sizes in characters, the unit browsers count this quota in ("5 MB" = 5 M characters)
  const kb = n => n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
  function tell(failed, key) {
    const s = storage();
    dispatchEvent(new CustomEvent('isx-storage', { detail: { used: s.used, budget: s.budget, ratio: s.ratio, failed, key } }));
    // the banner speaks for the user's own changes; background caches failing only raise the event
    if (!failed || !document.body || (KEYS.length && !KEYS.includes(key))) return;
    let n = document.getElementById('isx-full');
    if (!n) {
      n = document.createElement('div'); n.id = 'isx-full'; n.setAttribute('role', 'alert');
      n.addEventListener('click', e => { if (e.target.closest('button')) n.remove() });
      document.body.appendChild(n);
    }
    const top = s.apps.find(a => a.app !== 'Other' && a.app !== 'Sync' && a.chars >= s.used * .05);
    n.innerHTML = `<b>Storage is full: that change was not saved.</b> All ISIONXXX apps share this space${top ? `; ${esc(top.app)} uses the most (${kb(top.chars)})` : ''}.
      Take a backup, then delete old or sample data to make room.<button type="button" aria-label="Dismiss">✕</button>`;
  }
  function wrote(k, v) {
    track(k, v);
    // a write that fit past the learned limit proves it wrong (e.g. the disk had room again): forget it and go back
    // to the default; a device that really has less room learns it again on its next failed write
    const q = +ls.getItem(QUOTA); if (q > 1e5 && used > q) { try { rm.call(ls, QUOTA); track(QUOTA, null) } catch (e) {} }
    const r = used / budget();
    if (r >= WARN && !warned) { warned = true; tell(false, k) } else if (r < WARN - .05) warned = false;
  }
  function failed(k, v) {
    // remember where this device's limit is, so the warning level matches it from now on. The size that failed is an
    // upper bound on the limit, so keep the lowest one seen
    // capped at the default: one oversized import must not move the warnings past the real limit
    const at = Math.min(DEF, used - (LEN.get(k) || 0) + k.length + String(v).length), q = +ls.getItem(QUOTA);
    if (!(q > 1e5 && q <= at)) learn(Math.max(1e5, at));
    tell(true, k);
  }
  addEventListener('storage', e => { if (e.storageArea !== ls) return; if (e.key == null) { try { scan() } catch (x) {} } else track(e.key, e.newValue) });
  const rm = Storage.prototype.removeItem;
  Storage.prototype.removeItem = function (k) { rm.call(this, k); if (this === ls) track(String(k), null) };
  const clr = Storage.prototype.clear;
  Storage.prototype.clear = function () { clr.call(this); if (this === ls) { LEN.clear(); used = 0 } };

  const put = (k, v) => { const s = JSON.stringify(v); try { setRaw.call(ls, k, s); wrote(k, s); return true } catch (e) { if (isFull(e)) failed(k, s); return false } };
  let cfg = get(CFG), state = cfg ? 'idle' : 'off', msg = '', last = 0, timer = 0, busy = false, again = false, pending = false;
  // tries that failed in a row; whether GitHub refused the token (the sheet then takes a new one); a setup being made
  let tries = 0, refused = false, joining = false;
  // after a sync changed a key, the app's in-memory copy is stale until the page reloads: pre[k] is what it last knew
  const pre = {};

  /* ---------- merge ---------- */
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
  const isRec = x => isObj(x) && typeof x.id === 'string';
  const isRecArr = a => Array.isArray(a) && a.length > 0 && a.every(isRec);
  const recLike = a => Array.isArray(a) && (a.length === 0 || a.every(isRec));
  const deep = x => x !== null && typeof x === 'object';
  const byId = a => [...a].sort((p, q) => p.id < q.id ? -1 : p.id > q.id ? 1 : 0);
  // the same data whatever order its records and fields are in: an entry made on each of two devices leaves the two with
  // the same entries in a different order, and compared as text each then uploaded its own order for ever. Walked, not
  // compared as text: with a year of trades that held a phone for most of a second after every save
  function same(a, b) {
    if (a === b) return true;
    if (!deep(a) || !deep(b) || Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      if (isRecArr(a) && isRecArr(b) && a.some((x, i) => x.id !== b[i].id)) { a = byId(a); b = byId(b) }
      return a.every((x, i) => same(x, b[i]));
    }
    let n = 0;
    for (const k in a) { if (a[k] === undefined) continue; if (!same(a[k], b[k])) return false; n++ }
    for (const k in b) if (b[k] !== undefined) n--;
    return n === 0;
  }
  function ids(x, out = new Set()) {
    if (Array.isArray(x)) { for (const v of x) if (deep(v)) { if (isRec(v)) out.add(v.id); ids(v, out) } }
    else if (isObj(x)) for (const k in x) if (deep(x[k])) ids(x[k], out);
    return out;
  }
  // b = last synced copy, l = this device, r = the gist; del = ids deleted anywhere
  function merge(b, l, r, del) {
    if (recLike(l) && recLike(r) && (isRecArr(l) || isRecArr(r))) {
      // records: union by id minus deletions; a record on both sides is merged field by field
      const bm = new Map((Array.isArray(b) ? b : []).filter(isRec).map(x => [x.id, x]));
      const rm = new Map(r.map(x => [x.id, x])), seen = new Set(), out = [];
      l.forEach(x => { if (del.has(x.id)) return; seen.add(x.id); out.push(rm.has(x.id) ? merge(bm.get(x.id), x, rm.get(x.id), del) : x) });
      r.forEach(x => { if (!seen.has(x.id) && !del.has(x.id)) out.push(x) });
      return out;
    }
    if (same(l, r)) return l;
    // objects always merge key by key: "unchanged here, so take the gist" would drop records the gist lost
    // when two devices uploaded at the same moment
    if (isObj(l) && isObj(r)) {
      const o = {};
      new Set([...Object.keys(l), ...Object.keys(r)]).forEach(k => {
        const v = merge(isObj(b) ? b[k] : undefined, l[k], r[k], del);
        if (v !== undefined) o[k] = v;
      });
      return o;
    }
    if (same(l, b)) return r;
    if (same(r, b)) return l;
    // no last synced copy to tell who changed it (a device joining, or a key it never synced): the gist wins, so the
    // defaults an app writes before its first sync (an empty list of good habits, the usual goal) can't overwrite the
    // data every other device has. Records still merge one by one above, so entries made here before joining stay
    if (b === undefined) return r === undefined ? l : r;
    return l === undefined ? r : l;   // a real conflict on one value: this device wins
  }

  // the same entry made on two devices (a CSV imported twice, a sample loaded on both) gets two ids:
  // records equal in everything but id and note collapse into one. The lowest id wins everywhere, keeps
  // any note the other copy had, and the other id is deleted on every device.
  const SOFT = new Set(['id', 'note', 'notes', 'comment']);
  const fp = r => JSON.stringify(r, (k, v) => SOFT.has(k) ? undefined : v);
  // equal records have the same numbers, so only those whose numbers add up the same are compared as text (slow: with a
  // year of trades it was every one of them). What has no twins in it comes back as it is, not as a copy
  const sum = r => { let n = 0; for (const k in r) if (typeof r[k] === 'number') n += r[k]; return n };
  function dedupe(x, del) {
    if (!deep(x)) return x;
    if (!Array.isArray(x)) {
      let o = x;
      for (const k in x) { const v = x[k], w = deep(v) ? dedupe(v, del) : v; if (w !== v) { if (o === x) o = { ...x }; o[k] = w } }
      return o;
    }
    let a = x.map(v => dedupe(v, del)); if (a.every((v, i) => v === x[i])) a = x;
    if (!isRecArr(a)) return a;
    const by = new Map(); let out = null;
    a.forEach((r, i) => { const n = sum(r), g = by.get(n); if (g) g.push(i); else by.set(n, [i]) });
    by.forEach(g => {
      if (g.length < 2) return;
      const win = new Map();   // what a record says → where the one that stays is
      g.forEach(i => {
        const k = fp(a[i]), j = win.get(k); if (j === undefined) return win.set(k, i);
        out ??= [...a];
        const [at, gone] = out[j].id <= out[i].id ? [j, i] : [i, j], lose = out[gone], keep = { ...out[at] };
        SOFT.forEach(f => { if (f !== 'id' && !keep[f] && lose[f]) keep[f] = lose[f] });
        // (one record listed twice, with the same id, is just listed once)
        out[at] = keep; out[gone] = null; if (lose.id !== keep.id) del.add(lose.id); win.set(k, at);
      });
    });
    return out ? out.filter(Boolean) : a;
  }

  /* ---------- crypto ---------- */
  const enc = new TextEncoder(), dec = new TextDecoder();
  // in slices: spreading every byte as an argument overflows the call stack once a key's data passes ~65 KB (Safari's
  // argument limit), and then nothing syncs
  const b64 = u => { const a = new Uint8Array(u); let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s) };
  const unb64 = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u };
  /* What goes up is packed before it is encrypted (gzip), and it is what changed, not everything: a saved trade used to
     send JOURNAL's whole file, 4.2 MB after a year of 60 trades a day, and GitHub keeps every version of it for good.
     So a key has two files: its whole copy (NAME.enc) and, small, what has changed since (NAME.since): for each part of
     the data (JOURNAL's trades, its notes) where its text starts to differ and what stands there now. That one says which
     whole copy it belongs to (of: that one's iv) and how much the ones before it came to (sum, in characters). Once they
     would come to as much as the whole copy, that one goes up anew.
     v says how a file was written: 1 as it is, 2 packed, 3 packed and in two files. Versions from before January 2027
     read only 1 (and say the passphrase is wrong), the first of January 1 and 2. So every device reads all three from
     this version on, and writes the third only from ZIP on, when all of them have opened it. */
  const ZIP = Date.UTC(2027, 1, 1), NONE = '{"v":3}', packs = () => Date.now() >= ZIP && 'CompressionStream' in window;
  const through = async (u, S) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new S('gzip'))).arrayBuffer());
  let ck = null, ckFor = '';
  async function key() {
    const f = cfg.gist + '|' + cfg.pass;
    if (ck && ckFor === f) return ck;
    const raw = await crypto.subtle.importKey('raw', enc.encode(cfg.pass), 'PBKDF2', false, ['deriveKey']);
    ck = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: enc.encode('isx-sync:' + cfg.gist), iterations: 150000, hash: 'SHA-256' },
      raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    ckFor = f; return ck;
  }
  async function seal(text, more) {
    const iv = crypto.getRandomValues(new Uint8Array(12)), zip = packs();
    let u = enc.encode(text); if (zip) u = await through(u, CompressionStream);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(), u);
    return JSON.stringify({ v: zip ? 3 : 1, ...more, iv: b64(iv), ct: b64(ct) });
  }
  function envelope(text) {
    let o; try { o = JSON.parse(text) } catch (e) { throw oops('GitHub\'s answer was cut short', true) }
    if (o.v > 3) throw new Error('Another device has a newer version of this app. Close this one and open it again');
    if (o.v > 1 && !('DecompressionStream' in window)) throw new Error('This browser is too old to read what your other devices send. Update it');
    return o;
  }
  async function unseal(o) {
    let u; try { u = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, await key(), unb64(o.ct))) }
    catch (e) { throw new Error('Wrong passphrase for this gist') }
    return dec.decode(o.v > 1 ? await through(u, DecompressionStream) : u);
  }

  /* ---------- what changed ---------- */
  // a key's data in parts, each as text: its fields ('.trades'), or all of it ('*') when it is a list; '' the deletions
  const parts = ({ data, del }) => { const p = new Map([['', JSON.stringify(del || [])]]);
    if (isObj(data)) { for (const f in data) if (data[f] !== undefined) p.set('.' + f, JSON.stringify(data[f])) } else p.set('*', JSON.stringify(data));
    return p };
  const unite = p => { const o = {}; p.forEach((t, f) => { if (f[0] === '.') o[f.slice(1)] = JSON.parse(t) });
    return { data: p.has('*') ? JSON.parse(p.get('*')) : o, del: JSON.parse(p.get('')) } };
  // b as a change to a: where they start to differ, how much of a goes, what stands there instead
  const cut = (a, b) => { let i = 0, j = 0; const n = Math.min(a.length, b.length);
    while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
    while (j < n - i && a.charCodeAt(a.length - 1 - j) === b.charCodeAt(b.length - 1 - j)) j++;
    return [i, a.length - i - j, b.slice(i, b.length - j)] };
  const paste = (a, [i, n, t]) => a.slice(0, i) + t + a.slice(i + n);
  // the parts that are another (0: gone), and the parts once those are in
  const changes = (a, b) => { const x = {}; b.forEach((t, f) => { const was = a.get(f) ?? ''; if (was !== t) x[f] = cut(was, t) }); a.forEach((t, f) => { if (!b.has(f)) x[f] = 0 }); return x };
  const changed = (a, x) => { const p = new Map(a); for (const f in x) if (x[f]) p.set(f, paste(p.get(f) ?? '', x[f])); else p.delete(f); return p };
  // a part a line, its name first: JSON's text has no line breaks or tabs of its own
  const lines = p => [...p].map(([f, t]) => JSON.stringify(f) + '\t' + t).join('\n');
  const unlines = s => new Map(s.split('\n').map(l => { const i = l.indexOf('\t'); return [JSON.parse(l.slice(0, i)), l.slice(i + 1)] }));

  // the whole copy (w) the gist holds for a key, in parts, kept to compare the next save with. One from before version 3
  // has none: nothing can be added to it
  const WHOLE = new Map();
  async function whole(k, w) {
    const c = WHOLE.get(k); if (c?.w === w) return c;
    const o = envelope(w); if (!(o.v >= 3)) return null;
    const n = { w, iv: o.iv, p: unlines(await unseal(o)) }; WHOLE.set(k, n); return n;
  }
  // a key's two files are handled as one text, a line each (their own texts have no line breaks)
  const both = (w, s) => w ? s ? w + '\n' + s : w : null;
  async function open(k, text) {
    const [w, s] = text.split('\n'), a = await whole(k, w), e = envelope(w);
    if (!a) return { ...JSON.parse(await unseal(e)), n: e.n };
    const o = s ? envelope(s) : {};   // (changes to a whole copy that has been replaced say nothing any more)
    return o.of === a.iv ? { ...unite(changed(a.p, JSON.parse(await unseal(o)))), n: o.n } : { ...unite(a.p), n: e.n };
  }
  // what goes up for a key the gist holds as text: { s } what changed since its whole copy, or { w } a whole copy anew
  // (s then says nothing has changed since, if there was such a file)
  async function send(k, m, text) {
    const [w, s] = (text || '').split('\n');
    if (!packs()) return { w: await seal(`{"data":${m.raw},"del":${JSON.stringify(m.del)}}`, { n: m.n }), s: s && NONE };
    const p = parts(m), a = w ? await whole(k, w) : null;
    if (a) {
      const o = s ? envelope(s) : {}, sum = o.of === a.iv ? o.sum + s.length : 0, n = await seal(JSON.stringify(changes(a.p, p)), { n: m.n, of: a.iv, sum });
      if (sum + n.length < w.length) return { s: n };
    }
    const n = await seal(lines(p), { n: m.n }); WHOLE.set(k, { w: n, iv: envelope(n).iv, p });
    return { w: n, s: s && NONE };
  }

  /* ---------- gist ---------- */
  // soft: passing (no signal for a moment, GitHub busy, two uploads at once), so it is tried again before anyone is told
  const oops = (m, soft = false) => Object.assign(new Error(m), { soft });
  // a request nobody answers (a phone that slept through it) is given up after a minute: sync used to wait for it for
  // good. What goes up, and what comes down once GitHub has answered, gets the time a weak signal needs (20 KB a second):
  // a year of trades is about 4 MB unpacked, and given up halfway it would start over for ever
  async function ask(url, opt) {
    const stop = new AbortController(); let t = setTimeout(() => stop.abort(), 60e3 + (opt.body?.length || 0) / 20);
    try { const res = await fetch(url, { ...opt, signal: stop.signal }); clearTimeout(t); t = setTimeout(() => stop.abort(), 240e3); return { status: res.status, ok: res.ok, text: await res.text() } }
    catch (e) { throw oops(stop.signal.aborted ? 'GitHub didn\'t answer in time' : 'Couldn\'t reach GitHub', true) }
    finally { clearTimeout(t) }
  }
  // no-cache: the browser keeps the last answer and asks GitHub whether it still holds, so the seven apps in TODAY don't
  // each download the whole gist every time you come back to them
  async function gh(url, opt = {}) {
    const res = await ask(url, { cache: opt.method ? 'no-store' : 'no-cache', ...opt, headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + cfg.token, ...(opt.body ? { 'Content-Type': 'application/json' } : {}) } });
    let o = null; try { o = JSON.parse(res.text) } catch (e) {}
    if (res.status === 401) throw Object.assign(oops('GitHub no longer accepts the token (they run out)'), { token: true });
    if (res.status === 404) throw oops('Gist not found (check the sync code)');
    if (res.status === 403 && !/rate limit|abuse/i.test(o?.message || '')) throw Object.assign(oops('This GitHub token isn\'t allowed to write gists'), { token: true });
    if (!res.ok) throw oops(`GitHub is busy (${res.status})`, true);
    if (!o) throw oops('GitHub\'s answer was cut short', true);
    return o;
  }
  const fname = k => k.replace(/[^\w.-]/g, '_') + '.enc', sname = k => fname(k).replace(/enc$/, 'since');
  async function fileText(f) {
    if (!f) return null;
    if (!f.truncated) return f.content;
    // over 1 MB, at an address of its own for each version: once here, it needn't come again
    const r = await ask(f.raw_url, { cache: 'force-cache' });
    if (!r.ok) throw oops(`GitHub is busy (${r.status})`, true);
    return r.text;
  }
  const held = async (files, k) => both(await fileText(files[fname(k)]), await fileText(files[sname(k)]));

  /* ---------- last synced copies ----------
     The three-way merge needs the copy this device and the gist both started from. It is as big as the data itself, and
     every app on this site shares one ~5 MB localStorage: the data plus these copies outgrew it after about two years
     of heavy use, and then every save failed. So the copies live in IndexedDB; ones still in localStorage move over the
     first time they are read. While IndexedDB fails (rare) the last two are in localStorage instead.
     What goes up is kept before it goes: its answer may never come (no signal, the app closed meanwhile) and the gist
     have it all the same. Taken for not sent, an entry deleted after that came back, and a correction to it was undone.
     So each file in the gist says which uploads are in it (n: for each device, the time of its last one), and the
     newest copy kept here whose uploads are all in there is the one both started from. */
  // a connection the browser has closed (iOS closes them in an app left in the background) is opened again
  let idbP = null;
  const idb = () => idbP ??= new Promise((res, rej) => { const r = indexedDB.open('isx-sync', 1); r.onupgradeneeded = () => r.result.createObjectStore('base'); r.onsuccess = () => { r.result.onclose = () => { idbP = null }; res(r.result) }; r.onerror = () => { idbP = null; rej(r.error) } });
  const tx1 = (mode, f) => idb().then(db => new Promise((res, rej) => { const t = db.transaction('base', mode), q = f(t.objectStore('base')); t.oncomplete = () => res(q.result); t.onerror = t.onabort = () => rej(t.error) }));
  const tx = (mode, f) => tx1(mode, f).catch(() => { idbP = null; return tx1(mode, f) });
  const baseSet = (k, v) => tx('readwrite', s => s.put(v, k)).then(() => ls.removeItem(BASE(k)), () => put(BASE(k), v));
  // every app's, not only this page's: a copy another app kept made it read everything as deleted here the next time
  // this device joined. The lists of deletions go first, at once, and a copy without its list doesn't count (below)
  const forget = () => { SEEN.clear(); WHOLE.clear(); [...Object.keys(ls), ...(get('isx.db.only') || [])].filter(k => /^isx\.sync\.(base|del|at)\./.test(k)).forEach(k => ls.removeItem(k)); return tx('readwrite', s => s.clear()).catch(() => {}) };
  async function baseGet(k) {
    const old = get(BASE(k));
    if (old != null) { try { await tx('readwrite', s => s.put(old, k)); ls.removeItem(BASE(k)) } catch (e) {} return old }
    // a copy that can't be read is not "never synced": merged without it, the gist's older values would replace the
    // changes made here, so nothing is synced this time
    try { return (await tx('readonly', s => s.get(k))) ?? null } catch (e) { throw oops('Could not read the last synced copy, so nothing was synced', true) }
  }
  // six places a key, taken in turn. at: the last copy the gist is known to have had, those before it: the ones before
  // that; the place after it: what was sent and not answered yet. n: the uploads in each; all: those of every copy taken
  // in here; d: the deletions sent and not answered yet
  const AT = k => 'isx.sync.at.' + k, spot = (k, i) => i ? `${k}+${i}` : k, PLACES = 6, after = i => (i + 1) % PLACES;
  // no list of deletions: this app hasn't synced since this device was connected (or its data was lost here, below).
  // A list and no places: last synced by a version that kept one copy
  const kept = k => ls.getItem(DEL(k)) == null ? { at: PLACES - 1, n: [], d: [], all: {} } : get(AT(k)) || { at: 0, n: [{}], d: [], all: {} };
  const has = (a, b) => Object.keys(b).every(d => a[d] >= b[d]);   // all of b's uploads are in a
  const union = L => { const o = {}; for (const n of L) for (const d in n) o[d] = Math.max(o[d] || 0, n[d]); return o };
  const turnTo = (a, i) => { a.at = i; a.n[after(i)] = null; return a }, arrived = a => { a.d = []; return turnTo(a, after(a.at)) };
  let me = '';
  // one upload more, this device's. By the clock, not counted: a count can forget one that was never answered, and give
  // its number to another
  const next = (k, ...L) => {
    const n = union([kept(k).all, ...L]); me ||= get('isx.sync.me') || ''; if (!me) put('isx.sync.me', me = Math.random().toString(36).slice(2, 8));
    n[me] = Math.max(Date.now(), (n[me] || 0) + 1); return n;
  };
  // the copy both started from, for one in the gist with the uploads n in it: of those kept here, and those met in this
  // sync (near), the newest that is all in there, and what only an older one has (two made apart, both in there). In none
  // of them: the oldest. more: the records this device had after it; d: the deletions it sent, and no answer to that.
  // No n (from a version that doesn't say which uploads are in it): all that the gist is known to have had
  async function root(k, n, near = []) {
    const a = kept(k), sent = after(a.at), L = [...near], more = new Set(); n ||= a.n[a.at] || {};
    for (let d = PLACES; d > 0; d--) { const i = (a.at + 1 + d) % PLACES, m = a.n[i]; if (m && !L.some(c => has(c.n, m) && has(m, c.n))) L.push({ i, n: m, get: () => baseGet(spot(k, i)) }) }
    let j = L.findIndex(c => has(n, c.n)); if (j < 0) j = L.length - 1; if (j < 0) return null;
    const c = L[j]; for (const x of L.slice(0, j)) ids(await x.get(), more);
    let data = await c.get(); for (const x of L.slice(j + 1)) if (has(n, x.n) && !has(c.n, x.n)) data = merge(undefined, await x.get(), data, new Set());
    if (c.i === sent && has(n, c.n)) put(AT(k), arrived(a));
    return { data, n: c.n, more, d: a.d };
  }
  // one goes in the next place: what was read from the gist or, with the deletions it listed (sent), what is sent to it.
  // What the app saved lands first (a key that lives in the database alone has no other copy): next to one here with more
  // in it, the rest would read as deleted
  async function keep(k, c, sent, still) {
    const a = kept(k); let i = after(a.at); if (!sent && a.n[i]) i = after(i);   // (one sent without an answer stays: it may have got there)
    a.n[i] = null; if (!put(AT(k), a)) return false;
    const save = async () => { const landed = await window.ISXDB?.flush?.(); return landed === false && (get('isx.db.only') || []).includes(k) ? false : baseSet(spot(k, i), c.data) };
    const ok = await Promise.race([save(), new Promise(r => setTimeout(r, 8000, false))]); still(); if (ok === false) return false;
    if (ok) a.n.forEach((n, j) => { if (j !== i && j !== a.at) { a.n[j] = null; ls.removeItem(BASE(spot(k, j))) } });   // (true: in localStorage)
    a.n[i] = c.n; a.all = union([a.all, c.n]); if (sent) { const had = new Set(sent); a.d = c.del.filter(x => !had.has(x)) } else turnTo(a, i);
    return put(AT(k), a) && put(DEL(k), c.del || []);
  }

  /* ---------- sync ---------- */
  function setState(s, m = '') { state = s; msg = m; paint() }
  // set up, changed or stopped in another app: every open one follows, where it went on with the setup it had read when
  // it opened (an app went on syncing after "Stop syncing", or stayed off until it was closed and opened again)
  function reread() {
    if (joining) return;
    const c = get(CFG); if (same(c, cfg)) return;
    cfg = c; ck = null; SEEN.clear(); WHOLE.clear(); tries = 0; refused = false; clearTimeout(timer);
    if (cfg) { setState('idle'); schedule(200) } else setState('off');
  }
  addEventListener('storage', e => { if (e.storageArea === ls && (e.key === CFG || e.key == null)) reread() });
  // one page at a time: the apps open in TODAY uploaded at the same moment, and GitHub refused some of them. A page that
  // fell asleep with the turn is waited for 20 s, no longer
  async function turn(f) {
    if (!navigator.locks) return f();
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), 20e3); let mine = false;
    try { return await navigator.locks.request('isx-sync', { signal: stop.signal }, () => { mine = true; clearTimeout(t); return f() }) }
    catch (e) { if (mine) throw e; return f() }
    finally { clearTimeout(t) }
  }
  // what this page last saw the gist hold, key by key: the text there, what it says (remote), and the text of what was
  // saved here at that moment (raw). While the gist still has that text it needn't be decrypted and merged again: what was
  // saved here since is all there is to send, and with nothing saved there is nothing to do
  const SEEN = new Map();
  // one key brought together with what the gist holds (remote): from is the copy both started from, known the deletions
  // made before. What it gives is saved here first; null when there is nothing to upload
  function mix(k, from, known, remote) {
    const base = from?.data ?? null, more = from?.more || new Set();
    let raw = ls.getItem(k), local = null; try { local = raw == null ? null : JSON.parse(raw) } catch (e) {}
    const rDel = remote?.del || [], have = ids(local), had = ids(base);
    // ids that were in the copies kept here and are gone here were deleted on this device
    // nothing here at all (never written, or lost) deletes nothing: the gist's records come back below
    const gone = local == null ? [] : [...had, ...more, ...(from?.d || [])].filter(i => !have.has(i));
    // ids deleted before and here again since the last sync were brought back on purpose (a backup restored after
    // Clear all): they stay. A device with no synced copy yet can't tell, so its deletions still apply
    const back = base == null ? new Set() : new Set([...have].filter(i => !had.has(i) && !more.has(i)));
    const del = new Set([...known, ...gone, ...rDel].filter(i => !back.has(i)));
    const rData = remote ? remote.data : null;
    // the gist as both left it (one object, see SEEN), and nothing here that was deleted elsewhere: what's here stands
    const as = rData != null && rData === base && ![...del].some(i => have.has(i));
    const merged = dedupe(local == null ? rData : rData == null || as ? local : merge(base, local, rData, del), del);
    if (merged == null) return null;
    // a merge this device couldn't save isn't uploaded either: the next sync would read the copy here as deletions
    const moved = !same(merged, local);
    if (moved) { if (!(k in pre) && !NORELOAD) pre[k] = local; if (!put(k, merged)) return null; raw = ls.getItem(k) }
    return { data: merged, del: [...del], moved, raw };
  }
  const copy = ({ n, data }) => ({ n, get: () => data });
  async function pass() {
    const url = `${API}/${cfg.gist}`, mine = cfg, files = {}, done = {}, read = {}, there = {}, kin = {}, loose = new Set();
    // stopped, or set up anew, while this was under way: nothing more goes up, and what it knows isn't kept
    const still = () => { if (cfg !== mine || !same(get(CFG), mine)) throw oops('The sync setup changed', true) };
    let g = await gh(url), here = false;
    for (const k of KEYS) {
      const text = await held(g.files, k), old = SEEN.get(k), as = old && old.text === text ? old : null;
      // without its list of deletions, the last synced copy no longer counts (kept): read anew, as if just joined
      const joined = ls.getItem(DEL(k)) != null;
      if (as && joined && as.raw === ls.getItem(k)) continue;
      const remote = as ? as.remote : text ? await open(k, text) : null, from = as && joined ? remote : await root(k, remote?.n);
      there[k] = text;
      // a deletion lasts as long as the gist lists it: once another device brings the record back (mix), this one
      // forgets it too instead of deleting the record again
      const listed = new Set(remote?.del || []), known = get(DEL(k), []).filter(i => !remote || listed.has(i));
      const m = mix(k, from, known, remote); if (!m) continue;
      here ||= m.moved; done[k] = m;
      if (!remote || !same(m.data, remote.data) || m.del.length !== (remote.del || []).length) files[k] = m;
      if (remote) {
        // what the gist holds is in what is saved here now: that is where both start from next time
        const had = from?.data != null && (remote.n ? has(from.n, remote.n) : same(from.data, remote.data)); m.n = remote.n ??= from?.n || {};
        if (!had && !await keep(k, remote, null, still)) loose.add(k);
      }
      // the copies met in this sync, the newest first
      read[k] = { text, n: m.n || {}, del: remote?.del || [] }; kin[k] = [remote, from].filter(c => c?.data != null).map(copy);
    }
    // GitHub takes two uploads made at the same moment and keeps the later one. Its answer says which version the upload
    // replaced: another than the one read above, and a device's changes (an edit, a deletion) lie under this one's. They
    // are read from that version, brought together with what is here, and uploaded again
    for (let n = 0; n < 4 && Object.keys(files).length; n++) {
      const up = {}, sent = {}, on = {};   // on: the whole copy it held when this was sent
      // the gist's text for a key with what was sent in its place
      const now = (k, text) => { const [w, s] = (text || '').split('\n'); return both(sent[k].w ?? w, sent[k].s ?? s) };
      for (const k in files) {
        const c = files[k]; c.n = next(k, c.n); kin[k].unshift(copy(c)); if (await keep(k, c, read[k].del, still)) loose.delete(k); else loose.add(k);
        on[k] = there[k]?.split('\n')[0]; const o = sent[k] = await send(k, c, there[k]); delete files[k];
        if (o.w) up[fname(k)] = { content: o.w }; if (o.s) up[sname(k)] = { content: o.s };
      }
      still();
      const was = g.history?.[0]?.version, r = await gh(url, { method: 'PATCH', body: JSON.stringify({ files: up }) });
      for (const k in sent) { there[k] = now(k, there[k]); if (!loose.has(k)) put(AT(k), arrived(kept(k))) }
      const [top, under] = (r.history || []).map(h => h.version);
      if (!was || !under || top === was || under === was) break;
      const t = await gh(`${url}/${under}`);
      for (const k in sent) {
        const text = await held(t.files, k); if (!text || text === read[k].text) continue;
        // (from a version that doesn't say which uploads are in it: both started from what was read above. One of this
        // device's own, arrived late, has nothing new in it)
        const remote = await open(k, text), n = remote.n ??= read[k].n; if (has(done[k].n, n) && !has(read[k].n, n)) continue;
        const m = mix(k, await root(k, n, kin[k]), done[k].del, remote); if (!m) continue;
        kin[k].unshift(copy(remote)); if (!await keep(k, remote, null, still)) loose.add(k);
        // changes sent for a whole copy the other device had just replaced belong to none: they go up again
        const astray = !sent[k].w && text.split('\n')[0] !== on[k];
        here ||= m.moved; read[k] = { ...read[k], text, n }; there[k] = now(k, text); m.n = union([done[k].n, n]);
        if (astray || !same(m.data, done[k].data) || m.del.length !== done[k].del.length) files[k] = m;
        done[k] = m;
      }
      g = r;
    }
    still();
    // a copy that couldn't be kept: the ones from before don't count either (see kept), because next to an older one an
    // edit from another device would look like a conflict and lose
    for (const k in done) {
      const { data, del, n, raw } = done[k];
      if (loose.has(k)) ls.removeItem(DEL(k)); else put(DEL(k), del);
      // (four uploads in a row met another device's: what they brought together is still to go up, in half a second)
      if (files[k]) { SEEN.delete(k); again = true } else SEEN.set(k, { text: there[k], remote: { data, del, n }, raw });
    }
    return here;
  }
  async function sync() {
    if (joining) return; reread();
    if (!cfg || !KEYS.length) return;
    // with db.js, data that lives in the database alone reads as empty until it has been opened. One that never answers
    // (iOS, now and then, for an app back from the background) is said, where sync waited for it without a word
    if (window.ISXDB && !await Promise.race([window.ISXDB.ready.then(() => true), new Promise(r => setTimeout(r, 10000, false))]))
      return setState('error', 'The database on this device isn\'t answering, so nothing was synced. Close the app and open it again');
    if (busy) { again = true; return }
    if (!navigator.onLine) return setState('offline');
    busy = true; clearTimeout(timer); timer = 0; if (tries < 4) setState('busy');
    let next = 0;
    try {
      const here = await turn(() => cfg ? pass() : false);
      last = Date.now(); tries = 0; refused = false; if (cfg) setState('ok');
      if (here) { pending = true; reloadWhenIdle() }
    } catch (e) {
      if (!cfg) return setState('off');
      // passing trouble is tried again after 2, 8 and 20 seconds, the cloud still going; after that it goes red, says
      // why, and goes on trying every minute (it waited five)
      refused = !!e.token;
      if (e.soft && ++tries < 4) next = [2e3, 8e3, 20e3][tries - 1];
      else { setState('error', e.message || String(e)); if (e.soft) next = 60e3 }
    } finally {
      busy = false;
      if (again) { again = false; next = Math.max(next, 500) }
      if (next && cfg) schedule(next);
    }
  }
  function schedule(ms = DEBOUNCE) { clearTimeout(timer); timer = setTimeout(() => { timer = 0; sync() }, ms) }
  // another device changed the data: reload to show it, but not under an open dialog or mid-typing
  function reloadWhenIdle() {
    if (!pending) return;
    if (NORELOAD) { pending = false; dispatchEvent(new Event('isx-sync')); return }
    const busyUI = document.querySelector('dialog[open], .modal:not(.hidden), .po:not(.hidden)') ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    if (busyUI || document.hidden) return setTimeout(reloadWhenIdle, 2000);
    sessionStorage.setItem('isx.sync.reloaded', '1');
    // what this sync saved to a key that lives in the database alone (db.js) is lost if the page goes before it lands;
    // a database that doesn't answer in 4 s is not waited for
    Promise.race([Promise.resolve(window.ISXDB?.flush?.()), new Promise(r => setTimeout(r, 4000))]).then(() => location.reload());
  }
  // any save to a synced key queues a sync. While a reload is pending the app saves from a stale copy, so the save
  // is merged into what is stored instead of replacing it (otherwise the other device's entries would look deleted)
  Storage.prototype.setItem = function (k, v) {
    if (this === ls && cfg && KEYS.includes(k) && k in pre) {
      try {
        const w = JSON.parse(v), old = pre[k], del = new Set(get(DEL(k), []));
        const known = ids(w); ids(old).forEach(i => { if (!known.has(i)) del.add(i) });   // deleted in the app just now
        v = JSON.stringify(merge(old, w, get(k), del));
        put(DEL(k), [...del]); pre[k] = w;
      } catch (e) {}
    }
    if (this !== ls) return setRaw.call(this, k, v);
    k = String(k); v = String(v);
    // nothing here where this device has synced before: the data was lost (Clear all leaves an empty copy, never none).
    // The last synced copy goes with it, or all it holds would be read as deleted here, and deleted everywhere
    const lost = KEYS.includes(k) && ls.getItem(k) == null;
    try { setRaw.call(this, k, v) } catch (e) { if (isFull(e)) failed(k, v); throw e }
    wrote(k, v);
    if (lost) ls.removeItem(DEL(k));
    if (cfg && KEYS.includes(k)) schedule();
  };

  /* ---------- setup ---------- */
  const code = c => btoa(JSON.stringify({ t: c.token, g: c.gist, p: c.pass }));
  const uncode = s => { const o = JSON.parse(atob(s.trim())); if (!o.t || !o.g || !o.p) throw 0; return { token: o.t, gist: o.g, pass: o.p } };
  async function connect(c) {
    joining = true; clearTimeout(timer); cfg = c; ck = null; tries = 0; refused = false;
    try {
      if (!cfg.gist) {
        const g = await gh(API, { method: 'POST', body: JSON.stringify({ public: false, description: 'ISIONXXX sync (encrypted)', files: { 'README.md': { content: 'Encrypted data for the ISIONXXX apps. Do not edit.' } } }) });
        cfg.gist = g.id;
      } else {
        // a wrong passphrase is said now, by any of the apps' files, before an app that has none there uploads with it
        const g = await gh(`${API}/${cfg.gist}`), f = Object.keys(g.files || {}).find(n => /\.enc$/.test(n));
        if (f) await unseal(envelope(await fileText(g.files[f])));
      }
      // a fresh connection starts from "nothing synced yet": everything here is merged in, nothing is deleted. Before the
      // setup is kept: the other open apps start syncing the moment it is
      forget();
      put(CFG, cfg);
    } finally { joining = false }
    await sync();
    if (state === 'error') throw new Error(msg);
  }
  function disconnect() {
    cfg = null; tries = 0; refused = false; clearTimeout(timer); put(CFG, null); ls.removeItem(CFG); forget(); setState('off');
  }
  // a new GitHub token for the same gist and passphrase: they run out (after 30 days unless a longer time was chosen)
  async function renew(token) {
    const old = cfg; joining = true; cfg = { ...cfg, token };
    try { await gh(`${API}/${cfg.gist}`); put(CFG, cfg); refused = false; tries = 0 } catch (e) { cfg = old; throw e } finally { joining = false }
    await sync();
  }

  /* ---------- ui: a small badge, and a dialog ---------- */
  const css = document.createElement('style');
  /* the sync status, top right, is a cloud: a tick in it once synced, ! in red on an error, a line through it offline,
     breathing while it syncs, plain grey when sync is off. The button is a full-size tap target, and its label says the
     status in words. The sheet takes the everyday sheets' look (ARCHITECTURE.md 2t, 2ff). */
  css.textContent = `#isx-sync{position:fixed;top:calc(8px + env(safe-area-inset-top));right:max(8px,env(safe-area-inset-right));z-index:8;
    width:36px;height:36px;display:grid;place-items:center;padding:0;margin:0;background:none;border:0;border-radius:50%;cursor:pointer;flex:none;color:var(--text-muted)}
  #isx-sync.inl{position:static;margin:-4px -8px -4px 2px;order:9}header.top>.acts{margin-left:auto}
  #isx-sync svg,#isx-sd .st svg{width:22px;height:22px;display:block;overflow:visible;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
  #isx-sync svg :is(.k,.e,.x),#isx-sd .st svg :is(.k,.e,.x){display:none}
  #isx-sync:is(.ok,.busy,.idle,.offline),#isx-sd .st:is(.ok,.busy,.idle,.offline){color:var(--text-secondary)}
  :is(#isx-sync,#isx-sd .st).ok svg .k{display:inline;stroke:var(--success)}
  :is(#isx-sync,#isx-sd .st).error{color:var(--error-text)}:is(#isx-sync,#isx-sd .st).error svg .e{display:inline}
  :is(#isx-sync,#isx-sd .st).offline svg .x{display:inline}
  :is(#isx-sync,#isx-sd .st).busy svg{color:var(--accent);animation:isx-pulse 1s ease-in-out infinite alternate}
  #isx-sync:hover svg{opacity:.75}#isx-sync:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
  @keyframes isx-pulse{from{opacity:1}to{opacity:.35}}
  @media(prefers-reduced-motion:reduce){:is(#isx-sync,#isx-sd .st).busy svg{animation:none}}
  /* phones: the app's buttons wrap to their own row, so the cloud sits at the end of the name row (top right) */
  @media(max-width:640px){header.top:not(.th) #isx-sync.inl{order:0;margin-left:auto}}
  #isx-sd{--sd-fill:color-mix(in srgb,var(--text-muted) 13%,transparent);margin:auto;max-height:calc(100% - 24px);overflow:auto;background:var(--float-solid);color:var(--text-primary);
    border:1px solid var(--border-soft);padding:26px 22px 20px;width:min(460px,calc(100vw - 24px));box-sizing:border-box;font:15px/1.5 var(--ui-f);border-radius:28px}
  #isx-sd::backdrop{background:var(--scrim)}
  #isx-sd h3{margin:0 0 8px;font-size:22px;font-weight:700;letter-spacing:-.02em;line-height:1.2;color:var(--text-primary)}
  #isx-sd p{margin:0 0 12px;color:var(--text-secondary);font-size:14px}#isx-sd b{color:var(--text-primary);font-weight:600}#isx-sd a{color:var(--accent-text)}
  #isx-sd .st{display:flex;align-items:center;gap:12px;margin:6px 0 14px;padding:14px 16px;border-radius:16px;background:var(--sd-fill)}
  #isx-sd .st svg{width:28px;height:28px;flex:none}#isx-sd .st b{display:block;font-size:16px}#isx-sd .st small{display:block;font-size:13px;color:var(--text-secondary)}
  #isx-sd label{display:block;font-size:13px;font-weight:500;color:var(--text-secondary);margin:14px 0 6px}#isx-sd label span{font-weight:400;color:var(--text-secondary)}
  #isx-sd small.hint{display:block;margin:6px 2px 0;font-size:12px;color:var(--text-secondary)}
  #isx-sd :is(input,textarea){display:block;width:100%;box-sizing:border-box;min-height:48px;background:var(--sd-fill);color:var(--text-primary);border:1px solid transparent;
    padding:12px 14px;font:16px/1.4 var(--ui-f);border-radius:14px;margin:0}
  #isx-sd textarea{font:13px/1.45 var(--ui-mono,ui-monospace,monospace);resize:none}
  #isx-sd :is(input,textarea):focus{border-color:var(--accent);outline:0}
  #isx-sd .seg{display:flex;gap:2px;padding:3px;border-radius:13px;background:var(--sd-fill);margin:14px 0 16px}
  #isx-sd .seg button{flex:1 1 0;min-height:38px;border:0;border-radius:10px;background:none;color:var(--text-primary);font:500 14px var(--ui-f);cursor:pointer;padding:0 8px}
  #isx-sd .seg button.on{background:var(--thumb);font-weight:600;box-shadow:0 1px 3px color-mix(in srgb,#000 14%,transparent),0 0 0 .5px color-mix(in srgb,#000 6%,transparent)}
  #isx-sd .row{display:flex;gap:10px;margin-top:20px;flex-wrap:wrap}#isx-sd .row+.row{margin-top:10px}
  #isx-sd .row button{flex:1 1 0;min-width:0;min-height:50px;border-radius:999px;border:0;background:var(--sd-fill);color:var(--text-primary);font:600 16px var(--ui-f);cursor:pointer;padding:0 16px}
  #isx-sd .row.two button{min-height:46px;font-size:15px;font-weight:500}
  #isx-sd .row .pri{background:var(--accent);color:var(--on-accent)}#isx-sd .row .pri:disabled{opacity:.6}
  #isx-sd .row .ghost{flex:0 0 auto;background:none;color:var(--text-secondary);font-weight:500}
  #isx-sd button.off{display:block;margin:12px auto 0;min-height:44px;padding:0 16px;border:0;background:none;color:var(--error-text);font:500 15px var(--ui-f);cursor:pointer;border-radius:999px}
  #isx-sd .tok{margin:0 0 18px}#isx-sd .tok[hidden]{display:none}#isx-sd .tok .row{margin-top:14px}
  #isx-sd .err{color:var(--error-text);margin:12px 0 0}#isx-sd .err:empty{display:none}
  #isx-sd p.db{margin:18px 0 0;font-size:12px;color:var(--text-secondary);text-align:center}
  #isx-sd button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  /* phones: it rises as a sheet from the bottom, like every other sheet, with the grabber */
  @media(max-width:640px){html body #isx-sd[open]{margin:auto 0 0;width:100%;max-width:100%;max-height:calc(100dvh - 24px);border-radius:28px 28px 0 0;border-width:1px 0 0;
      padding:30px 20px calc(20px + env(safe-area-inset-bottom));animation:isx-sheet .5s cubic-bezier(.32,.72,0,1) both}
    html body #isx-sd[open]::before{content:'';position:absolute;top:9px;left:50%;width:38px;height:5px;margin-left:-19px;border-radius:3px;background:var(--border)}}
  @keyframes isx-sheet{from{transform:translateY(100%)}}
  @media(prefers-reduced-motion:reduce){html body #isx-sd[open]{animation:none}}
  #isx-full{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:2147483647;background:var(--float-solid);border:1px solid var(--error-line);color:var(--text-primary);
    padding:12px 40px 12px 14px;font:13px/1.5 var(--ui-f);box-shadow:var(--shadow-pop)}
  #isx-full b{color:var(--error-text);display:block;margin-bottom:2px}
  #isx-full button{position:absolute;top:6px;right:6px;width:32px;height:32px;background:none;border:0;color:var(--text-primary);font-size:14px;cursor:pointer}`;
  // the copy of the sheet that slides away when it closes (ui.js) has no id: its class gives it the same look
  css.textContent = css.textContent.replace(/#isx-sd(?![\w-])/g, ':is(#isx-sd,.isx-sd)');
  const badge = document.createElement('button');
  badge.id = 'isx-sync'; badge.type = 'button'; badge.setAttribute('aria-label', 'Sync settings');
  const ago = t => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? 'now' : s < 3600 ? Math.round(s / 60) + 'm' : Math.round(s / 3600) + 'h' };
  // the cloud: its outline, a tick (synced), ! (error) and a line through it (offline); the state's class shows one
  const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="c" d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/><path class="k" d="m9 14.25 2.1 2.1 3.9-4.1"/><path class="e" d="M12.5 10.5v3.25M12.5 16.4v.1"/><path class="x" d="m3 3 18 18"/></svg>';
  function paint() {
    badge.className = ({ ok: 'ok', busy: 'busy', error: 'error', offline: 'offline', idle: 'idle' }[state] || 'off') + (badge.parentNode?.matches?.('header.top, .acts') ? ' inl' : '');
    if (!badge.firstChild) badge.innerHTML = ICON;
    const said = { off: 'Sync is off', busy: 'Syncing', ok: ago(last) === 'now' ? 'Synced just now' : 'Synced ' + ago(last) + ' ago', error: 'Sync error', offline: 'Offline, will sync when back online', idle: 'Sync' }[state] || 'Sync';
    badge.setAttribute('aria-label', said + (msg ? ': ' + msg : '') + '. Sync settings');
    badge.title = said + (msg ? ': ' + msg : '');
    // the open sheet says the same as the cloud, as it changes
    const st = document.querySelector('#isx-sd[open] .st'); if (!st || !cfg) return;
    if (st.outerHTML !== status()) st.outerHTML = status();
    document.querySelector('#isx-sd .tok').hidden = !refused;
  }
  const status = () => {
    const said = state === 'ok' ? (ago(last) === 'now' ? 'Synced just now' : 'Synced ' + ago(last) + ' ago') : state === 'error' ? 'Not syncing' : state === 'busy' ? 'Syncing…'
      : state === 'offline' ? 'Offline' : 'Connected';
    const more = state === 'error' ? esc(msg) + '. What you record stays on this device until it syncs.' : state === 'offline' ? 'It will sync when you are back online.' : '';
    return `<div class="st ${({ ok: 'ok', busy: 'busy', error: 'error', offline: 'offline' })[state] || 'idle'}">${ICON}<div><b>${said}</b>${more ? `<small>${more}</small>` : ''}</div></div>`;
  };
  const NEWTOKEN = 'https://github.com/settings/tokens/new?scopes=gist&amp;description=ISIONXXX%20sync';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function dialog() {
    let d = document.getElementById('isx-sd');
    if (!d) { d = document.createElement('dialog'); d.id = d.className = 'isx-sd'; document.body.appendChild(d) }
    const draw = (mode, note = '') => {
      if (cfg) {
        d.innerHTML = `<h3>Sync</h3>
          ${status()}
          <div class="tok"${refused ? '' : ' hidden'}><p><a href="${NEWTOKEN}" target="_blank" rel="noopener">Make a new token on GitHub</a> (classic, scope <b>gist</b>, expiration <b>No expiration</b>) and paste it here. Do the same on your other devices. Nothing is lost meanwhile.</p>
            <label for="isx-sd-fresh">New GitHub token</label><input id="isx-sd-fresh" name="fresh" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ghp_…">
            <p class="err" role="alert"></p><div class="row"><button type="button" class="pri" data-x="token">Use this token</button></div></div>
          <p>All ISIONXXX apps on this site share this setup. Your data is encrypted before it leaves this device.</p>
          <label for="isx-sd-out">Sync code for your other devices</label><textarea id="isx-sd-out" rows="3" readonly>${esc(code(cfg))}</textarea>
          <small class="hint">Paste it on another device to connect it. Treat it like a password: it opens your data.</small>
          <div class="row two"><button type="button" data-x="copy">Copy code</button><button type="button" data-x="now">Sync now</button></div>
          <div class="row"><button type="button" class="pri" data-x="close" autofocus>Done</button></div>
          <button type="button" class="off" data-x="off">Stop syncing on this device</button>`;
      } else {
        d.innerHTML = `<h3>Sync across devices</h3>
          <p>Keep every app the same on your phone and your computer. Your data is encrypted on this device before it leaves.</p>
          <div class="seg" role="tablist" aria-label="How to connect"><button type="button" role="tab" aria-selected="${mode === 'new'}" data-m="new" class="${mode === 'new' ? 'on' : ''}">First device</button><button type="button" role="tab" aria-selected="${mode === 'code'}" data-m="code" class="${mode === 'code' ? 'on' : ''}">I have a sync code</button></div>
          ${mode === 'new' ? `<p>Your data goes to a private, encrypted gist on your GitHub. You need a GitHub token that can only touch gists:
            <a href="${NEWTOKEN}" target="_blank" rel="noopener">create one here</a> (classic token, scope <b>gist</b>, expiration <b>No expiration</b>: the 30&nbsp;days it offers would stop sync after a month).</p>
            <label for="isx-sd-token">GitHub token</label><input id="isx-sd-token" name="token" autocomplete="off" spellcheck="false" placeholder="ghp_…">
            <label for="isx-sd-pass">Passphrase</label><input id="isx-sd-pass" name="pass" type="password" autocomplete="new-password"><small class="hint">It encrypts your data. Write it down.</small>
            <label for="isx-sd-gist">Existing gist id <span>(optional)</span></label><input id="isx-sd-gist" name="gist" autocomplete="off" spellcheck="false"><small class="hint">Leave it blank to create one.</small>`
          : `<label for="isx-sd-code">Sync code from your other device</label><textarea id="isx-sd-code" name="code" rows="4" spellcheck="false"></textarea>`}
          <p class="err" role="alert">${esc(note)}</p>
          <div class="row"><button type="button" class="ghost" data-x="close">Cancel</button><button type="button" class="pri" data-x="go">Connect</button></div>`;
      }
      // where this device keeps the data (db.js): the browser's database, and whether the browser has promised to keep it
      if (window.ISXDB) {
        const p = document.createElement('p'); p.className = 'db'; d.append(p);
        ISXDB.info().then(i => { p.textContent = i.on ? `On this device, all ISIONXXX data is saved in the browser's database (IndexedDB): ${kb(i.chars)}${i.persisted ? ', kept even when the device runs low on space' : ''}.` : 'On this device, ISIONXXX data is saved in local storage (this browser has no database for the site).' }).catch(() => p.remove());
      }
      d.querySelectorAll('[data-m]').forEach(b => b.onclick = () => draw(b.dataset.m));
      d.querySelectorAll('[data-x]').forEach(b => b.onclick = async () => {
        const x = b.dataset.x, v = n => (d.querySelector(`[name=${n}]`)?.value || '').trim();
        if (x === 'close') return d.close();
        if (x === 'now') return void sync();
        if (x === 'token') {
          const err = d.querySelector('.tok .err'); if (!v('fresh')) { err.textContent = 'Paste the new token first'; return }
          b.textContent = 'Checking…'; b.disabled = true;
          try { await renew(v('fresh')); draw() } catch (e) { err.textContent = e.token ? 'GitHub didn\'t accept that token' : e.message; b.textContent = 'Use this token'; b.disabled = false }
          return;
        }
        if (x === 'copy') { try { await navigator.clipboard.writeText(code(cfg)); b.textContent = 'Copied' } catch (e) { d.querySelector('textarea').select() } return }
        if (x === 'off') {
          const msg = 'Your data stays here and in the gist.', go = ok => { if (ok) { disconnect(); draw('new') } };
          if (window.UI && UI.confirm) UI.confirm({ title: 'Stop syncing on this device?', body: msg, ok: 'Stop syncing', danger: true }).then(go);
          else go(confirm('Stop syncing on this device? ' + msg));
          return;
        }
        if (x === 'go') {
          let c;
          try { c = mode === 'code' ? uncode(v('code')) : { token: v('token'), pass: v('pass'), gist: v('gist') } } catch (e) { return draw(mode, 'That sync code is not valid') }
          if (!c.token || !c.pass) return draw(mode, 'Token and passphrase are both needed');
          if (c.pass.length < 8) return draw(mode, 'Use a passphrase of at least 8 characters');
          b.textContent = 'Connecting…'; b.disabled = true;
          try { await connect(c); draw() } catch (e) { cfg = null; ls.removeItem(CFG); setState('off'); draw(mode, e.message || 'Could not connect') }
        }
      });
    };
    draw('new'); if (!d.open) d.showModal();
  }
  badge.onclick = dialog;

  // the badge sits in the app's header; floating bottom-left only if there is no header
  function place() {
    // next to the app's name, just before its buttons, so sync status stays visible when the buttons scroll
    const acts = document.querySelector('header.top .acts');
    if (acts) { badge.classList.add('inl'); acts.before(badge) } else { badge.classList.remove('inl'); document.body.appendChild(badge) }
  }
  function start() {
    document.head.appendChild(css); place(); paint();
    // keep it there if the app re-renders its header
    new MutationObserver(() => { if (!badge.isConnected) place() }).observe(document.body, { childList: true, subtree: true });
    if (sessionStorage.getItem('isx.sync.reloaded')) { sessionStorage.removeItem('isx.sync.reloaded'); last = Date.now(); setState('ok', 'Updated from another device') }
    if (cfg) sync();
    // the setup came back with the rest of the data (db.js: a browser that lost its localStorage)
    window.ISXDB?.ready.then(reread);
    setInterval(() => { if (cfg && !document.hidden) sync() }, EVERY);
    // what is waiting goes up as you leave: an app in the background is put to sleep within seconds, and an entry made
    // just before stayed on the phone until that app was opened again
    document.addEventListener('visibilitychange', () => { if (document.hidden) { if (timer && cfg) sync(); return } reread(); if (cfg && Date.now() - last > 15e3) sync() });
    addEventListener('online', () => cfg && sync());
    setInterval(paint, 30e3);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.ISXSync = { sync, merge, dedupe, storage, get state() { return state }, get msg() { return msg } };   // for debugging and tests
})();
