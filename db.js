/* ISIONXXX // db — every app's data in IndexedDB, the browser's own database for a site.
   Shared, identical file in every app. Load it first, and mark the app's own script so it can wait for the database:
     <script src="db.js"></script>
     <script src="sync.js" data-keys="isx.mind.v1"></script>
     <script src="ui.js"></script>
     <script type="isx/app">…the app…</script>

   How it works
   - Every key the apps save is kept in IndexedDB (database 'isx', store 'kv'). It has room for hundreds of MB, where
     localStorage holds about 5 M characters shared by all seven apps.
   - localStorage keeps a copy of each key while it fits. The apps read that copy, because it is instant, and it is
     written at once, so a change made just before the page closes is never lost (the database write lands a moment
     later). It also lets a copy of an app that hasn't updated yet keep reading and writing the same data.
   - On open, the two are compared: a key whose localStorage copy differs from the database was written by such an
     app, or after the database write was cut short, so the copy is taken into the database. A key the copy no longer
     has was deleted the same way. With no copy of anything, though, and a database that has data, nothing was deleted:
     the browser lost its localStorage. Everything is copied back, and the app's script waits for that.
   - A key that no longer fits in localStorage lives in the database alone (listed in isx.db.only): its copy is
     removed to free the space, the save succeeds instead of failing, and on the next open the app's script waits the
     few milliseconds it takes to read it back.
   - The apps keep calling localStorage.getItem / setItem / removeItem: this file routes them. Other open tabs and the
     apps inside TODAY hear about changes as before (a 'storage' event, sent over a BroadcastChannel for keys that live
     in the database alone). A key another page deletes reaches them a second later: that long, the deletion may still
     turn out to be a move into the database.
   - Without IndexedDB (rare: some private modes) everything stays in localStorage, as before this file existed.
   ISXDB.ready resolves once the database has been read; ISXDB.started once the app's script has run; ISXDB.info()
   reports what is stored. */
(() => {
  const ls = window.localStorage, P = Storage.prototype;
  const raw = { get: P.getItem, set: P.setItem, del: P.removeItem };
  const ONLYK = 'isx.db.only';
  const list = t => { try { const a = JSON.parse(t); return Array.isArray(a) ? a.filter(k => typeof k === 'string') : [] } catch (e) { return [] } };
  const readOnly = () => new Set(list(raw.get.call(ls, ONLYK)));
  const ONLY = readOnly();            // keys that live in the database alone
  const MEM = new Map();              // their values, once read
  const HELD = new Map();             // keys another page deleted, until this page knows whether they moved (below)
  // localStorage empty when the page opened: a first open, or a browser that lost it (hydrate, below, tells them apart)
  let bare = false; try { bare = !ls.length } catch (e) {}
  let db = null, hydrated = false, broken = false, early = false;
  const idb = (() => { try { return window.indexedDB || null } catch (e) { return null } })();
  let ok, fail; const ready = new Promise(r => { ok = r });
  let go; const started = new Promise(r => { go = r });
  const chan = 'BroadcastChannel' in window ? new BroadcastChannel('isx.db') : null;

  /* ---------- the database ---------- */
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) });
  function openDB() {
    return new Promise((res, rej) => {
      // WebKit can leave an open unanswered (the first after the app starts): a second is sent after 3 s, and the first
      // to answer is used
      let n = 0, done = false, t = 0;
      const one = () => {
        n++; const r = idb.open('isx', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        // a connection the browser closes under the page (iOS, back from the background: "Connection to Indexed Database
        // server lost") is let go at once, so the next write opens a new one (not counted as a refusal)
        r.onsuccess = () => { const d = r.result; if (done) return d.close(); done = true; clearTimeout(t); d.onversionchange = () => d.close(); d.onclose = () => { if (db === d) { reopens = 0; reopen() } }; res(d) };
        r.onerror = r.onblocked = () => { if (--n > 0 || done) return; done = true; clearTimeout(t); rej(r.error || new Error('blocked')) };
      };
      one(); t = setTimeout(() => done || one(), 3000);
    });
  }
  // writes are gathered and sent in one transaction a moment later; a page that is going away sends them at once
  const pend = new Map(); let flushT = 0, leaving = false, reopening = null, reopens = 0, sending = 0;
  // flush() answers once what is queued has landed (true), or can't land for now (false: no room in the database, or it
  // stopped answering): a page that reloads itself waits for that, or a write to a key that lives in the database alone is lost
  const waiting = [];
  const settle = () => { if (!sending && (!pend.size || !reopening)) waiting.splice(0).forEach(r => r(!pend.size)) };
  function flush() {
    clearTimeout(flushT); flushT = 0;
    const answered = new Promise(r => waiting.push(r));
    if (db && pend.size) {
      // kept until the database has them: a write it refuses (a connection the browser closed: iOS closes them in an
      // app left in the background) goes back in the queue, and the database is opened again
      const batch = new Map(pend); pend.clear(); sending++;
      const back = e => { sending--; batch.forEach((v, k) => { if (!pend.has(k)) pend.set(k, v) }); if (e?.name !== 'QuotaExceededError') reopen(); settle() };
      // commit() sends it at once: without it, a page that is going away loses the write (Chromium: in pagehide, always)
      try { const t = db.transaction('kv', 'readwrite'), s = t.objectStore('kv'); batch.forEach((v, k) => v == null ? s.delete(k) : s.put(v, k)); t.oncomplete = () => { reopens = 0; sending--; settle() }; t.onabort = () => back(t.error); t.commit?.() }
      catch (e) { back(e) }
    }
    settle();
    return answered;
  }
  function reopen() {
    if (reopening) return;
    // three tries in a row and still refused: the database is no use to this page, which says so (below) on the next save
    if (++reopens > 3) { broken = true; return }
    db = null;
    reopening = openDB().then(d => { db = d; reopening = null; flush() }, () => { reopening = null; broken = true; settle() });
  }
  // a page going away sends at once, and so does what its app saves after this file's own listener has run (LEARN
  // keeps the study session in its pagehide and visibilitychange): a timer set then may never fire
  const queue = (k, v) => { pend.set(k, v); if (db && leaving) flush(); else if (db && !flushT) flushT = setTimeout(flush, 0) };
  addEventListener('pagehide', () => { leaving = true; flush() });
  addEventListener('pageshow', () => { leaving = false });
  document.addEventListener('visibilitychange', () => { leaving = document.hidden; if (document.hidden) flush() });

  // the list is kept in both places: localStorage, so a page knows at once whether to wait for the database, and the
  // database, so a lost copy of the list can't make a key that lives there alone look deleted
  // other pages add to the list too (all at once when TODAY's Sample data fills every app): keep what they added since
  // this page read it, so a key one of them moved there isn't dropped. A key leaves the list only as one of gone
  const saveOnly = (gone = []) => { const s = new Set([...readOnly(), ...ONLY]); gone.forEach(k => s.delete(k)); const t = JSON.stringify([...s]); try { raw.set.call(ls, ONLYK, t) } catch (e) {} queue(ONLYK, t) };
  const tellOthers = (k, v) => { try { chan?.postMessage({ k, v }) } catch (e) {} };
  // a change other pages can't see as a 'storage' event (the key lives in the database alone): send one ourselves
  function fire(k, oldValue, newValue) {
    try { dispatchEvent(new StorageEvent('storage', { key: k, oldValue, newValue, storageArea: ls, url: location.href })) } catch (e) {}
  }

  /* ---------- localStorage, routed ---------- */
  const mine = s => s === ls;
  P.getItem = function (k) {
    if (!mine(this)) return raw.get.call(this, k);
    k = String(k);
    if (ONLY.has(k)) return MEM.has(k) ? MEM.get(k) : null;
    if (HELD.has(k)) return HELD.get(k).v;
    return raw.get.call(this, k);
  };
  P.setItem = function (k, v) {
    if (!mine(this)) return raw.set.call(this, k, v);
    k = String(k); v = String(v); unhold(k);
    if (k === ONLYK) return raw.set.call(this, k, v);
    // before the database has been read, a key that lives in it alone can't be written: that would replace data
    // this page hasn't seen yet
    if (ONLY.has(k) && broken) throw new Error('The database stopped answering; close the app and open it again');
    if (ONLY.has(k) && !hydrated) throw new Error('The database is still opening; try again in a moment');
    if (!ONLY.has(k)) {
      try { raw.set.call(this, k, v); queue(k, v); return }
      catch (e) {
        // full: the key moves into the database alone (only with a database to hold it; otherwise the error stands)
        if (!db || broken) throw e;
        // the copy goes first, which frees the space the list needs
        ONLY.add(k); try { raw.del.call(ls, k) } catch (x) {} saveOnly();
      }
    }
    MEM.set(k, v); queue(k, v); tellOthers(k, v);
  };
  P.removeItem = function (k) {
    if (!mine(this)) return raw.del.call(this, k);
    k = String(k); unhold(k);
    raw.del.call(this, k);
    if (ONLY.has(k)) { ONLY.delete(k); MEM.delete(k); saveOnly([k]); tellOthers(k, null) }
    queue(k, null);
  };

  const unhold = k => { const h = HELD.get(k); if (h) { clearTimeout(h.t); HELD.delete(k) } return h };
  // another page changed a key that lives in the database alone (or moved one there)
  chan && (chan.onmessage = e => {
    const { k, v } = e.data || {}; if (typeof k !== 'string') return;
    const h = unhold(k), old = MEM.get(k) ?? h?.v ?? null;
    // only added to: this page's copy of the list may be behind, and a key leaves the list only with a message of its own
    readOnly().forEach(x => ONLY.add(x));
    // a value is only ever sent for a key that lives in the database alone, even when the list hasn't caught up yet
    if (v == null) { ONLY.delete(k); MEM.delete(k) } else { ONLY.add(k); MEM.set(k, v) }
    fire(k, old, v);
  });
  // another page moved a key into the database alone: its localStorage copy disappears, which reaches this page as a
  // deletion. When a page runs in another browser process, the deletion, the new list and the message above reach it
  // one by one, in any order. Registered before the app's own listener, this keeps the key reading as what it was
  // until the new value arrives, so the app never sees its data vanish
  addEventListener('storage', e => {
    if (e.storageArea !== ls || !e.isTrusted || e.key == null) return;
    const k = e.key;
    // the list arrived: a key it lists moved into the database alone
    if (k === ONLYK) { const now = readOnly(); HELD.forEach((h, x) => { if (now.has(x)) { unhold(x); ONLY.add(x); if (!MEM.has(x)) MEM.set(x, h.v) } }); return }
    if (e.newValue != null) { unhold(k); return }
    if (ONLY.has(k)) return;
    if (readOnly().has(k)) { ONLY.add(k); if (!MEM.has(k) && e.oldValue != null) MEM.set(k, e.oldValue); return }
    if (e.oldValue == null) return;
    // not listed (yet): the app hears of the deletion only if neither the list nor the new value arrives in a second,
    // when it was a real deletion
    e.stopImmediatePropagation(); unhold(k);
    HELD.set(k, { v: e.oldValue, t: setTimeout(() => { if (unhold(k)) fire(k, e.oldValue, null) }, 1000) });
  }, true);

  /* ---------- open: read the database, compare it with localStorage ---------- */
  async function hydrate() {
    db = await openDB();
    const t = db.transaction('kv', 'readonly'), s = t.objectStore('kv');
    const [keys, vals] = await Promise.all([req(s.getAllKeys()), req(s.getAll())]);
    const D = new Map(keys.map((k, i) => [k, vals[i]]));
    list(D.get(ONLYK)).forEach(k => ONLY.add(k));
    const L = new Map(); for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k !== ONLYK) L.set(k, raw.get.call(ls, k)) }
    // localStorage was lost and no page has put it back yet (the mark below is the first thing written after that)
    const lost = bare && !L.has('isx.db.asked') && keys.some(k => !k.startsWith('isx.db.')), back = [];
    // a first open whose database was slow to answer started with all there is
    if (bare && !lost) early = false;
    L.forEach((v, k) => {
      if (ONLY.has(k) || lost && early && D.has(k)) {
        // an app that hasn't updated wrote a key that lives in the database alone (or this page's app, which couldn't
        // wait any longer, wrote its empty start): keep the database's (it holds everything this device saved), park
        // the other next to it, and free the space
        if (D.has(k) && D.get(k) !== v) queue('isx.db.parked.' + k + '.' + Date.now(), v);
        try { raw.del.call(ls, k) } catch (e) {}
        L.delete(k);
      } else if (D.get(k) !== v) queue(k, v);
    });
    D.forEach((v, k) => {
      if (ONLY.has(k)) MEM.set(k, v);
      else if (L.has(k) || k.startsWith('isx.db.')) return;
      else if (!lost) queue(k, null);
      else { try { raw.set.call(ls, k, v) } catch (e) { ONLY.add(k); MEM.set(k, v) } back.push([k, v]) }
    });
    // listed but missing from the database (it was cleared): nothing to read, so it is no longer "database only"
    const gone = [...ONLY].filter(k => !D.has(k)); gone.forEach(k => ONLY.delete(k)); saveOnly(gone);
    // an app that started without these keys (the 8 s below ran out) holds an empty copy of them: it must never save it
    // over the database's. They stay unwritable on this page, and it reloads once to start with them
    hydrated = !early; const sent = flush();
    try { if (!early) sessionStorage.removeItem('isx.db.late'); else if (!sessionStorage.getItem('isx.db.late')) { sessionStorage.setItem('isx.db.late', '1'); sent.then(() => location.reload()) } } catch (e) {}
    // ask the browser, once, to keep this site's data under storage pressure (installed apps usually get it; Firefox
    // asks the person, so not on every open)
    try { if (!raw.get.call(ls, 'isx.db.asked')) { raw.set.call(ls, 'isx.db.asked', '1'); navigator.storage?.persist?.() } } catch (e) {}
    // sync.js, which had read its setup and counted the storage before this, hears of what came back
    back.forEach(([k, v]) => fire(k, null, v));
  }
  // a first open WebKit fails is tried once more before the page runs without the database
  const opened = idb ? hydrate().catch(() => { try { db?.close() } catch (e) {} db = null; return new Promise(r => setTimeout(r, 300)).then(hydrate) })
    .catch(() => { broken = true; db = null }) : Promise.resolve(broken = true);
  // keys that live in the database alone can't be read without it: refuse to write them, so an empty page can't
  // replace them, and let the app run on what localStorage has
  opened.then(() => { if (broken) hydrated = false; ok() });

  /* ---------- the app's own script runs once its data can be read ---------- */
  function run() {
    document.querySelectorAll('script[type="isx/app"]').forEach(old => {
      const s = document.createElement('script');
      for (const a of old.attributes) if (a.name !== 'type') s.setAttribute(a.name, a.value);
      s.text = old.text; old.replaceWith(s);
    });
    go();
  }
  const parsed = new Promise(r => document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', r, { once: true }) : r());
  // nothing lives in the database alone: start as soon as the page is parsed, as before; otherwise, or with an empty
  // localStorage, wait for it to be read (a few ms), but never more than 8 s (4 with nothing to go by)
  Promise.all([parsed, ONLY.size || bare ? Promise.race([ready, new Promise(r => setTimeout(() => { if (!hydrated) early = true; r() }, ONLY.size ? 8000 : 4000))]) : null]).then(run);

  async function info() {
    await ready;
    const sz = v => v == null ? 0 : v.length;
    let n = 0, chars = 0;
    if (db) { const s = db.transaction('kv', 'readonly').objectStore('kv'); const vals = await req(s.getAll()); n = vals.length; chars = vals.reduce((a, v) => a + sz(v), 0) }
    const persisted = await navigator.storage?.persisted?.().catch(() => false) ?? false;
    return { on: !!db && !broken, keys: n, chars, only: [...ONLY], persisted };
  }
  window.ISXDB = { ready, started, info, flush, get on() { return !!db && !broken } };
})();
