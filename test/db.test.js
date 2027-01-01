'use strict';

// Tests for db.js, the shared layer that keeps every app's data in IndexedDB. Run with: SITE=… node db.test.js
// (CHROME=… for a specific browser). Each check uses a fresh browser context, so a fresh localStorage and database.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const SITE = path.resolve(process.env.SITE || path.join(__dirname, '../..'));
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.png': 'image/png' };
// the browser's own localStorage methods, kept before db.js routes them: the way an app that hasn't updated (no db.js)
// reads and writes
const RAW = `window.__raw = { set: Storage.prototype.setItem, get: Storage.prototype.getItem, del: Storage.prototype.removeItem }`;
const sample = { MEDITATE: 'sample()', rewire: 'sample()', TRAINING: 'sample()' };   // the apps' own loaders (the button only shows on an empty app)
// everything in the database, as {key: value}
const dump = `new Promise((res, rej) => { const r = indexedDB.open('isx', 1); r.onsuccess = () => { const s = r.result.transaction('kv').objectStore('kv'), out = {};
  const c = s.openCursor(); c.onsuccess = () => { const x = c.result; if (x) { out[x.key] = x.value; x.continue() } else { r.result.close(); res(out) } }; c.onerror = () => rej(c.error) }; r.onerror = () => rej(r.error) })`;

async function main() {
  const server = http.createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      let file = path.resolve(SITE, '.' + pathname);
      if (!file.startsWith(SITE + path.sep)) { res.writeHead(403).end(); return; }
      if ((await fs.stat(file)).isDirectory()) file = path.join(file, 'index.html');
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(await fs.readFile(file));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const BASE = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  let checks = 0;
  const pass = name => { checks++; console.log('PASS', name); };
  const errors = [];
  const fresh = async (init = '', serviceWorkers = 'block') => {
    const c = await browser.newContext({ serviceWorkers, viewport: { width: 1280, height: 900 } });
    await c.route(/fonts\.g|gstatic|cdnjs|jsdelivr|youtube|ytimg|googleapis/, r => r.abort());
    await c.addInitScript(RAW + ';' + init);
    return c;
  };
  const open = async (c, app) => {
    const p = await c.newPage(); p.on('pageerror', e => errors.push(`${app}: ${e.message}`)); p.on('dialog', d => d.accept());
    await p.goto(BASE + app + '/'); await p.waitForFunction(() => window.ISXDB && document.documentElement.classList.contains('ui-ready'));
    await p.evaluate(() => ISXDB.ready); return p;
  };
  const settle = p => p.evaluate(() => new Promise(r => setTimeout(() => { ISXDB.flush(); setTimeout(r, 150) }, 50)));
  // fill localStorage until only `room` characters are left, written the old way so db.js doesn't manage the filler
  const fill = (p, room) => p.evaluate(room => {
    let lo = 0, hi = 6e6;
    while (hi - lo > 4) { const m = (lo + hi) >> 1; try { __raw.set.call(localStorage, 'zz.fill', 'x'.repeat(m)); lo = m } catch (e) { hi = m } }
    __raw.set.call(localStorage, 'zz.fill', 'x'.repeat(Math.max(0, lo - room)));
  }, room);
  try {
    {
      // 1. existing data moves into the database the first time an app opens with db.js
      const c = await fresh(`if (!sessionStorage.seeded) { sessionStorage.seeded = 1;
        __raw.set.call(localStorage, 'isx.mind.v1', JSON.stringify({ log: [{ id: 'a1', at: Date.now() - 864e5, kind: 'M', tech: 'Breath counting', mins: 10, pre: 5, post: 6, depth: 6, note: '' }], notes: {}, goal: 70 })) }`);
      const p = await open(c, 'MEDITATE'); await settle(p);
      const d = await p.evaluate(dump), ls = await p.evaluate(() => __raw.get.call(localStorage, 'isx.mind.v1'));
      assert.equal(d['isx.mind.v1'], ls, 'the database holds what localStorage held');
      assert.equal(await p.evaluate(() => S.log.length), 1);
      pass('existing data moves into the database on first open');
      // 2. saves land in both
      await p.evaluate(sample.MEDITATE); await settle(p);
      const d2 = await p.evaluate(dump), ls2 = await p.evaluate(() => __raw.get.call(localStorage, 'isx.mind.v1'));
      assert.equal(d2['isx.mind.v1'], ls2); assert.ok(JSON.parse(ls2).log.length > 300);
      pass('every save lands in the database and in the localStorage copy');
      // 3. an app without db.js writes and deletes directly in localStorage: the next open takes both into the database
      await p.evaluate(() => { const s = JSON.parse(__raw.get.call(localStorage, 'isx.mind.v1')); s.log.push({ id: 'old-app', at: Date.now() - 6e4, kind: 'J', tech: 'Free write', mins: 5, pre: null, post: null, depth: null, note: 'written by an old copy' });
        __raw.set.call(localStorage, 'isx.mind.v1', JSON.stringify(s)); __raw.set.call(localStorage, 'isx.mind.run', '{"x":1}') });
      await settle(p); await p.evaluate(() => __raw.del.call(localStorage, 'isx.mind.run'));
      await p.reload(); await p.waitForFunction(() => window.ISXDB); await p.evaluate(() => ISXDB.ready); await settle(p);
      const d3 = await p.evaluate(dump);
      assert.ok(JSON.parse(d3['isx.mind.v1']).log.some(e => e.id === 'old-app'), 'the old copy\'s write reached the database');
      assert.ok(!('isx.mind.run' in d3), 'the old copy\'s deletion reached the database');
      assert.ok(await p.evaluate(() => S.log.some(e => e.id === 'old-app')));
      pass('writes and deletions by an app without db.js are taken into the database on the next open');
      await c.close();
    }
    {
      // 4. full localStorage: the key lives in the database alone, the save succeeds, and the data is all there after a
      // reload (the app waits for the database) and in the other apps that read it
      const c = await fresh();
      const p = await open(c, 'rewire'); await fill(p, 60000);
      await p.evaluate(sample.rewire); await settle(p);
      const st = await p.evaluate(() => ({ n: S.log.length, only: JSON.parse(__raw.get.call(localStorage, 'isx.db.only') || '[]'), copy: __raw.get.call(localStorage, 'isx.rewire.v1'), full: !!document.getElementById('isx-full') }));
      assert.ok(st.n > 400, 'the sample loaded'); assert.deepEqual(st.only, ['isx.rewire.v1']); assert.equal(st.copy, null, 'the copy was removed to free the space');
      assert.equal(st.full, false, 'no "storage is full" banner: nothing was lost');
      const d = await p.evaluate(dump); assert.equal(JSON.parse(d['isx.rewire.v1']).log.length, st.n);
      await p.reload(); await p.waitForFunction(() => document.documentElement.classList.contains('ui-ready'));
      assert.equal(await p.evaluate(() => S.log.length), st.n, 'after a reload the app reads it from the database');
      pass('past the localStorage limit a key lives in the database alone, and the app reads it back on open');
      // the shell and LEARN read REWIRE's data too
      const l = await open(c, 'data-analytics');
      assert.ok(await l.evaluate(() => DATA.src.habits === 'REWIRE' && DATA.tab.habits.length > 400), 'LEARN reads REWIRE from the database');
      pass('other apps read a key that lives in the database alone');
      // 5. a save to it keeps it there; another open tab of the app sees the change
      const q = await open(c, 'rewire');
      await p.evaluate(() => { S.log.push({ id: 'live', at: Date.now() - 6e4, t: 'done', g: 'Drink water', note: '' }); save() }); await settle(p);
      await q.waitForFunction(() => S.log.some(e => e.id === 'live'), null, { timeout: 5000 });
      pass('another open tab of the app hears about the change');
      await c.close();
    }
    {
      // 6. a key moving into the database in one tab never reads as empty in another (the 'storage' deletion may arrive
      // before the new value)
      const c = await fresh();
      const a = await open(c, 'TRAINING'); await a.evaluate(sample.TRAINING); await settle(a);
      const b = await open(c, 'TRAINING'), n0 = await b.evaluate(() => S.log.length);
      await b.evaluate(() => { window.__min = Infinity; addEventListener('storage', () => { __min = Math.min(__min, S.log.length) }) });
      await fill(a, 0);   // no room left: even the one entry this save adds doesn't fit
      await a.evaluate(() => { S.log.push({ id: 'moved', at: Date.now() - 6e4, ex: 'Plank', type: 'S', sets: 2, reps: 45, load: 0, dist: 0, mins: 0, rpe: null, note: '' }); save() });
      await settle(a); await b.waitForFunction(() => S.log.some(e => e.id === 'moved'), null, { timeout: 5000 });
      assert.ok(await b.evaluate(() => __min) >= n0, 'the other tab never saw its data vanish');
      assert.deepEqual(await a.evaluate(() => JSON.parse(__raw.get.call(localStorage, 'isx.db.only'))), ['isx.training.v1']);
      pass('a key moving into the database never reads as empty in another tab');
      await c.close();
    }
    {
      // 6b. the same move, reaching a tab whose copy of the list is behind: another browser process gets the deletion,
      // the list and the new value one by one, in any order. __behind() freezes this page's view of isx.db.only until
      // the list's own 'storage' event arrives (a capture listener registered before db.js's)
      const c = await fresh(`{ const g = Storage.prototype.getItem; let frozen;
        window.__behind = () => { frozen = { v: g.call(localStorage, 'isx.db.only') } };
        addEventListener('storage', e => { if (e.key === 'isx.db.only') frozen = undefined }, true);
        Storage.prototype.getItem = function (k) { return frozen && this === localStorage && k === 'isx.db.only' ? frozen.v : g.call(this, k) } }`);
      const a = await open(c, 'TRAINING'); await a.evaluate(sample.TRAINING); await settle(a);
      const b = await open(c, 'TRAINING'), n0 = await b.evaluate(() => S.log.length);
      await b.evaluate(() => { window.__min = Infinity; addEventListener('storage', () => { __min = Math.min(__min, S.log.length) }); __behind() });
      await fill(a, 0);
      await a.evaluate(() => { S.log.push({ id: 'moved', at: Date.now() - 6e4, ex: 'Plank', type: 'S', sets: 2, reps: 45, load: 0, dist: 0, mins: 0, rpe: null, note: '' }); save() });
      await settle(a); await b.waitForFunction(() => S.log.some(e => e.id === 'moved'), null, { timeout: 5000 });
      assert.ok(await b.evaluate(() => __min) >= n0, 'the other tab never saw its data vanish, though its list was behind');
      assert.equal(await b.evaluate(() => JSON.parse(localStorage.getItem('isx.training.v1')).log.length), n0 + 1);
      pass('a key moving into the database never reads as empty in a tab whose list is behind');
      // a real deletion still reaches the other tab
      await a.evaluate(() => __raw.set.call(localStorage, 'zz.fill', 'x'));   // room again
      await a.evaluate(() => localStorage.setItem('isx.t', '1'));
      await b.waitForFunction(() => localStorage.getItem('isx.t') === '1', null, { timeout: 5000 });
      await b.evaluate(() => { window.__gone = 0; addEventListener('storage', e => { if (e.key === 'isx.t' && e.newValue == null && localStorage.getItem('isx.t') == null) __gone++ }) });
      await a.evaluate(() => localStorage.removeItem('isx.t'));
      await b.waitForFunction(() => __gone === 1, null, { timeout: 5000 });
      pass('a real deletion still reaches the other tab');
      await c.close();
    }
    {
      // 7. no IndexedDB: everything works on localStorage, as before db.js
      const c = await fresh(`Object.defineProperty(window, 'indexedDB', { value: undefined })`);
      const p = await open(c, 'MEDITATE'); await p.evaluate(sample.MEDITATE); await settle(p);
      assert.equal(await p.evaluate(() => ISXDB.on), false);
      assert.ok(await p.evaluate(() => JSON.parse(localStorage.getItem('isx.mind.v1')).log.length > 300));
      await p.reload(); await p.waitForFunction(() => document.documentElement.classList.contains('ui-ready'));
      assert.ok(await p.evaluate(() => S.log.length > 300));
      pass('without IndexedDB everything stays in localStorage');
      await c.close();
    }
    {
      // 8. TODAY's storage card measures the real limit. A year of data in every app, with 3.45 M characters no app owns
      // in localStorage too: 84% of its ~5 M, as on a phone that showed "Storage 84% full" and named only NUTRITION,
      // TRAINING and JOURNAL, 0.6 MB of the 4.2. With the database on, past the localStorage copy a key lives in the
      // database alone and saves as before (4. above), so there is no card
      const other = n => `if (!localStorage.getItem('zz.other')) __raw.set.call(localStorage, 'zz.other', 'x'.repeat(${n}))`;
      const year = { JOURNAL: 'sample()', MEDITATE: 'sample()', TRAINING: 'sample()', nutrition: "doAct('demo')", 'data-analytics': 'sample(true)', rewire: 'sample()' };
      const card = t => t.evaluate(() => document.querySelector('.ins.sto')?.textContent.replace(/\s+/g, ' ').trim() || null);
      const today = async c => { const t = await open(c, 'ISIONXXX'); await t.waitForTimeout(600); return t };
      const c = await fresh(other(3450000));
      for (const [app, load] of Object.entries(year)) { const p = await open(c, app); await p.evaluate(load); await p.waitForTimeout(800); await settle(p); await p.close() }
      let t = await today(c);
      const st = await t.evaluate(() => ISXSync.storage());
      assert.ok(st.ratio >= .8 && st.ratio < .97, `localStorage is ${Math.round(st.ratio * 100)}% full, as on the phone`);
      assert.ok(['NUTRITION', 'TRAINING', 'JOURNAL'].every(a => st.apps.find(x => x.app === a)?.chars > 120000), 'a year of data in the apps');
      assert.equal(await card(t), null, 'no storage card with the database on');
      pass('a year of data in every app, with localStorage 84% full, shows no storage card: the database holds what doesn\'t fit');
      await c.close();
      // the site's real room running low (the browser's own count) does show it
      const c2 = await fresh(`navigator.storage.estimate = () => Promise.resolve({ usage: 900 * 1048576, quota: 1000 * 1048576 })`);
      t = await today(c2);
      assert.match(await card(t) || '', /^Storage 90% full ?900\.0 MB of 1000\.0 MB All apps share this space/);
      pass('the storage card speaks when the room the browser gives the site runs low');
      await c2.close();
      // without a database, localStorage is the limit: the card names the biggest, whatever it is
      const c3 = await fresh(`Object.defineProperty(window, 'indexedDB', { value: undefined });` + other(4200000));
      const m = await open(c3, 'MEDITATE'); await m.evaluate(sample.MEDITATE); await m.waitForTimeout(500); await m.close();
      t = await today(c3);
      assert.match(await card(t) || '', /^Storage 8\d% full ?.* Biggest: other data on this site 4\.0 MB · MIND \d+ KB/);
      pass('without a database the storage card names what fills localStorage, whatever it is');
      await c3.close();
    }
    {
      // 9. what an app saves reaches the database whatever the browser does to the connection: iOS closes it in an app
      // left in the background, and a page going away has a moment at most. MIND's data lives in the database alone
      // here (localStorage full, 4. above), so the database is the only place it is kept
      const conns = `window.__conns = []; { const o = IDBFactory.prototype.open; Object.defineProperty(IDBFactory.prototype, 'open', { configurable: true,
        value: function (...a) { const r = o.apply(this, a); r.addEventListener('success', () => __conns.push(r.result)); return r } }) }`;
      // the database answers 10 s late, once (the first open of the session): the app starts without it at 8 s
      const slow = `if ((() => { try { return document.cookie.includes('slow=1') } catch (e) { return false } })() && !sessionStorage.slowed) { sessionStorage.slowed = 1; const o = IDBFactory.prototype.open;
        Object.defineProperty(IDBFactory.prototype, 'open', { configurable: true, value: function (...a) { const r = o.apply(this, a), w = { result: null, error: null };
          r.onupgradeneeded = e => w.onupgradeneeded && (w.result = r.result, w.onupgradeneeded(e));
          r.onsuccess = () => setTimeout(() => { w.result = r.result; w.onsuccess && w.onsuccess() }, 10000); r.onerror = () => { w.error = r.error; w.onerror && w.onerror() }; return w } }) }`;
      // settle, where a flush that throws (a closed connection, before this was fixed) fails the check, not the run
      const settle = p => p.evaluate(() => new Promise(r => setTimeout(() => { try { ISXDB.flush() } catch (e) {} setTimeout(r, 150) }, 50)));
      const c = await fresh(conns + ';' + slow);
      let p = await open(c, 'MEDITATE'); await fill(p, 60000);
      await p.evaluate(sample.MEDITATE); await settle(p);
      const mark = (p, m) => p.evaluate(m => localStorage.setItem('isx.mind.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('isx.mind.v1')), mark: m })), m);
      assert.deepEqual((await p.evaluate(() => ISXDB.info())).only, ['isx.mind.v1'], 'MIND lives in the database alone');
      // the connection closed under the page, then a save: it waits, the database is opened again, and it lands
      await p.evaluate(() => __conns.forEach(x => x.close()));
      await mark(p, 'after the connection closed'); await p.waitForTimeout(300); await settle(p);
      await p.close(); p = await open(c, 'MEDITATE');
      assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('isx.mind.v1')).mark), 'after the connection closed', 'the save made after the connection closed');
      pass('a save made after the browser closed the database connection is kept');
      // a save the app makes as the page goes away (after db.js's own pagehide): sent at once, and committed
      await p.evaluate(() => addEventListener('pagehide', () => localStorage.setItem('isx.mind.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('isx.mind.v1')), mark: 'pagehide' }))));
      await p.goto('about:blank'); await p.close();
      p = await open(c, 'MEDITATE');
      assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('isx.mind.v1')).mark), 'pagehide', 'the save made in pagehide');
      pass('a save made as the page goes away is kept');
      await p.close();
      // the database answering after the app started without it: the empty copy the app started with is never saved
      // over it, and the page starts again, once, with its data
      await c.addCookies([{ name: 'slow', value: '1', url: BASE }]);
      p = await c.newPage(); p.on('pageerror', e => errors.push(`MEDITATE: ${e.message}`));
      await p.goto(BASE + 'MEDITATE/'); await p.waitForFunction(() => document.documentElement.classList.contains('ui-ready'), null, { timeout: 15000 });
      assert.equal(await p.evaluate(() => S.log.length), 0, 'MIND started without its data (the database not answering yet)');
      assert.match(await p.evaluate(() => { try { localStorage.setItem('isx.mind.v1', '{"log":[]}'); return 'saved' } catch (e) { return e.message } }), /still opening/, 'its empty copy can\'t be saved');
      await p.waitForEvent('load', { timeout: 8000 }).catch(() => assert.fail('the page did not start again once the database answered'));
      await p.waitForFunction(() => document.documentElement.classList.contains('ui-ready') && typeof S === 'object' && S.log.length > 300, null, { timeout: 10000 });
      assert.equal((JSON.parse((await p.evaluate(dump))['isx.mind.v1'])).log.length > 300, true, 'the database still holds the year');
      pass('a database that answers after the app started without it is never overwritten by its empty copy, and the page starts again with it');
      await c.close();
    }
    {
      // 10. TODAY's Settings › Sample data on a phone with localStorage nearly full: each app's year, and TODAY's year of
      // sleep last, moves into the database alone as it stops fitting (4. above). A phone-sized TODAY, its six apps in
      // their frames, and 4.4 M characters no app owns (Chromium's limit is 5.2 M)
      const conns = `window.__conns = []; { const o = IDBFactory.prototype.open; Object.defineProperty(IDBFactory.prototype, 'open', { configurable: true,
        value: function (...a) { const r = o.apply(this, a); r.addEventListener('success', () => __conns.push(r.result)); return r } }) }`;
      const phone = async init => {
        const c = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true });
        await c.route(/fonts\.g|gstatic|cdnjs|jsdelivr|youtube|ytimg|googleapis/, r => r.abort());
        await c.addInitScript(RAW + `;if (!localStorage.getItem('zz.other')) __raw.set.call(localStorage, 'zz.other', 'x'.repeat(4400000));` + init);
        return c;
      };
      const today = async c => {
        const t = await c.newPage(); t.on('pageerror', e => errors.push(`TODAY: ${e.message}`)); t.on('dialog', d => d.accept());
        await t.goto(BASE + 'ISIONXXX/#today'); await t.waitForFunction(() => typeof drawToday === 'function' && document.querySelector('#today .slpc') && window.ISXDB);
        await t.evaluate(() => ISXDB.ready); await t.waitForTimeout(1500); return t;
      };
      const sampleAll = async t => {
        await t.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close()));
        await t.click('#today [data-tset]'); await t.waitForTimeout(400); await t.click('dialog.tsd [data-ts=sample]'); await t.waitForTimeout(400);
        await t.click('dialog.ui-cf:not(.tsd) [data-cf=yes]');
        await t.waitForFunction(() => /Sample data loaded/.test(document.querySelector('.ui-toast')?.textContent || ''), null, { timeout: 60000 });
        await t.waitForTimeout(3000);
        return t.evaluate(() => document.querySelector('.ui-toast')?.textContent);
      };
      // and Settings › Remove, which stands in Load's place while there is a sample: everything it loaded, in every app
      const unsampleAll = async t => {
        await t.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close()));
        await t.click('#today [data-tset]'); await t.waitForTimeout(400); await t.click('dialog.tsd [data-ts=unsample]'); await t.waitForTimeout(400);
        await t.click('dialog.ui-cf:not(.tsd) [data-cf=yes]'); await t.waitForSelector('.ui-undo.ui-on', { timeout: 45000 }); await t.waitForTimeout(1500);
      };
      // how many records each app and TODAY hold up to last night, as a page opening now reads them (today's come with
      // the minute: a sample stops at now)
      const years = t => t.evaluate(() => { const t0 = new Date().setHours(0, 0, 0, 0), past = L => L.filter(x => new Date(x.at ?? x.close ?? x.time) < t0).length;
        const n = (k, f) => { try { return past(f(JSON.parse(localStorage.getItem(k)))) } catch (e) { return 0 } };
        return { sleep: past(UI.checkins().log), MIND: n('isx.mind.v1', s => s.log), TRAINING: n('isx.training.v1', s => s.log), JOURNAL: n('isx.journal.v1', s => s.trades),
          REWIRE: n('isx.rewire.v1', s => s.log), NUTRITION: n('nj.meals.v1', s => s) } });
      // the year of sleep after iOS dropped every page's connection (an app left in the background): the sample's
      // check-ins are written last, don't fit, and live in the database alone. Before, the write the closed connection
      // refused was forgotten: the history showed until the app was opened again, and then there was none
      let c = await phone(conns);
      let t = await today(c);
      await t.evaluate(() => TABS.filter(x => !x.pane).forEach(x => preload(x.id)));
      await t.waitForFunction(() => TABS.filter(x => !x.pane).every(x => document.getElementById('f-' + x.id)?.dataset.ready), null, { timeout: 30000 });
      await t.waitForTimeout(1500);
      for (const f of t.frames()) await f.evaluate(() => (window.__conns || []).forEach(x => x.close())).catch(() => {});
      await sampleAll(t); await t.close();
      t = await today(c);
      let y = await years(t);
      assert.ok(Object.values(y).every(n => n > 300), `every year is there when the app opens again: ${JSON.stringify(y)}`);
      assert.ok(await t.$('#today [data-ci=hist]'), 'and the Sleep card has its week and History');
      pass('Sample data on a nearly full phone whose database connections iOS dropped: the year of sleep, and every app\'s, is there when TODAY opens again');
      await c.close();
      // loaded, taken out and loaded again: nothing is left between the two, and the second year is the first one to the
      // record, in every app. Before, pages moving keys into the database at the same moment each saved the list of
      // those keys without the others': the next page to open deleted what had dropped off it (MIND and TRAINING). And
      // MIND skipped a draw for each day the first load had left a note on, so its second year was another one, a few
      // percent longer or shorter
      c = await phone('');
      t = await today(c); await sampleAll(t); await t.close();
      t = await today(c); const once = await years(t);
      assert.ok(Object.values(once).every(n => n > 300), `a year everywhere: ${JSON.stringify(once)}`);
      await unsampleAll(t); await t.close(); t = await today(c);
      assert.deepEqual(await years(t), Object.fromEntries(Object.keys(once).map(k => [k, 0])), 'taken out, nothing is left of it when the app opens again');
      await sampleAll(t); await t.close();
      for (let i = 0; i < 2; i++) { t = await today(c); if (i === 0) await t.close() }
      y = await years(t);
      assert.deepEqual(y, once, 'records after the second load, as after the first');
      pass('Sample data loaded, removed and loaded again on a nearly full phone: nothing is left in between, then one year in every app');
      await c.close();
      // a save to a key in the database alone, then a reload straight after it (sync.js reloads a page after a merge,
      // db.js after a late start), on a slow device where a write takes 400 ms to land (its transaction kept busy), as a
      // year's save can on a phone: the reload waits for it. Before, the reload cut the write short and it was lost
      const slowTx = `{ const o = IDBDatabase.prototype.transaction; IDBDatabase.prototype.transaction = function (...a) { const t = o.apply(this, a);
        if (a[1] === 'readwrite') { const s = t.objectStore('kv'), end = Date.now() + 400, spin = () => { if (Date.now() < end) s.get('').onsuccess = spin }; spin(); t.commit = () => {} }
        return t } }`;
      c = await fresh(slowTx);
      let p = await open(c, 'MEDITATE'); await fill(p, 60000); await p.evaluate(sample.MEDITATE); await p.waitForTimeout(1500);
      assert.deepEqual((await p.evaluate(() => ISXDB.info())).only, ['isx.mind.v1'], 'MIND lives in the database alone');
      const loaded = p.waitForEvent('load');
      await p.evaluate(() => { localStorage.setItem('isx.mind.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('isx.mind.v1')), mark: 'reload' })); Promise.resolve(ISXDB.flush()).then(() => location.reload()) });
      await loaded; await p.close(); p = await open(c, 'MEDITATE');
      assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('isx.mind.v1') || '{}')?.mark), 'reload', 'the save made just before the reload');
      pass('a save the page reloads straight after is kept, for a key that lives in the database alone');
      await c.close();
    }

    // an app's script waits for the database, which a year of data makes slower than the page: the worker that makes the
    // app open offline is registered all the same (it waited for the page's load event, which had passed by then)
    {
      const slow = `{ const d = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'onsuccess');
        Object.defineProperty(IDBOpenDBRequest.prototype, 'onsuccess', { configurable: true, get() { return d.get.call(this) }, set(f) { d.set.call(this, e => setTimeout(() => f.call(this, e), 1500)) } }) }`;
      const got = await Promise.all(['ISIONXXX', 'JOURNAL', 'MEDITATE', 'TRAINING', 'nutrition', 'rewire', 'data-analytics'].map(async app => {
        const c = await fresh(slow, 'allow'), p = await c.newPage(); await p.goto(BASE + app + '/');
        const late = await p.evaluate(() => !!document.querySelector('script[type="isx/app"]'));
        const on = await p.evaluate(() => Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise(r => setTimeout(() => r(false), 9000))]));
        await c.close(); return [app, late, on];
      }));
      assert.deepEqual(got.filter(x => !x[1]), [], 'each app starts after its page has loaded');
      assert.deepEqual(got.filter(x => !x[2]).map(x => x[0]), [], 'and registers its offline worker');
      pass('a database slower than the page: every app still registers the worker that makes it open offline');
    }
    assert.deepEqual(errors, [], 'no page errors');
    pass('no browser JavaScript errors');
    console.log(`PASS: ${checks} database checks`);
  } finally {
    await browser.close(); server.close();
  }
}
main().catch(e => { console.error('FAIL', e.message); process.exit(1); });
