'use strict';

// Tests for sync.js through a gist answered here (GitHub's API faked per browser context, the gist shared): REWIRE's
// data on a phone, another device and a device joining later. Run with: SITE=… node sync.test.js (CHROME=… for a
// specific browser). Sync is a merge (sync.js): records by id, deletions as tombstones, other values three ways
// against the last synced copy, and, with no last synced copy (a device joining), the gist's value over this one's.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const SITE = path.resolve(process.env.SITE || path.join(__dirname, '../..'));
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.png': 'image/png' };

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
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  let failed = 0, passed = 0;
  const errs = [];
  // one gist per check; each device is a browser context (its own storage) syncing to it with the same sync code
  const check = async (name, fn) => {
    // NET.failPatch: every upload fails (the connection dropped as iOS suspended the app, or GitHub said no)
    const GIST = {}, NET = { failPatch: false, failed: 0 }, ctxs = [];
    // init: a script each of the device's pages runs first (a database that fails, a localStorage that's full)
    const device = async (plant, init) => {
      const c = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
      ctxs.push(c);
      await c.route(/cdnjs|jsdelivr|youtube|ytimg|fonts\.g|gstatic/, r => r.abort());
      await c.route(/api\.github\.com\/gists\/g1/, r => {
        const q = r.request();
        if (q.method() === 'PATCH' && NET.failPatch) { NET.failed++; return r.abort() }
        if (q.method() === 'PATCH') { const f = JSON.parse(q.postData()).files; for (const k in f) { if (f[k] == null) delete GIST[k]; else GIST[k] = f[k].content } }
        r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'g1', files: Object.fromEntries(Object.entries(GIST).map(([k, v]) => [k, { filename: k, content: v, truncated: false }])) }) });
      });
      // sync set up (a pairing code entered) and, once, what this device holds before it first syncs
      await c.addInitScript(([plant]) => {
        if (!localStorage.getItem('isx.sync.cfg')) localStorage.setItem('isx.sync.cfg', JSON.stringify({ token: 't', gist: 'g1', pass: 'pw' }));
        if (plant && !localStorage.getItem('test.planted')) { for (const k in plant) localStorage.setItem(k, JSON.stringify(plant[k])); localStorage.setItem('test.planted', '1') }
      }, [plant || null]);
      if (init) await c.addInitScript(init);
      const p = await c.newPage();
      p.on('pageerror', e => errs.push(`${name}: ${e.message}`));
      return p;
    };
    try { await fn(device, GIST, NET); passed++; console.log('PASS ' + name); }
    catch (e) { failed++; console.log('FAIL ' + name + '\n  ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n  ')); }
    for (const c of ctxs) await c.close();
  };
  // REWIRE's data as a device holds it: its habits to break (with their swaps), its good habits, how many log entries
  const rewire = p => { const f = p.frames().find(f => /\/rewire\//.test(f.url())) || p.mainFrame();
    return f.evaluate(() => { const s = JSON.parse(localStorage.getItem('isx.rewire.v1') || '{}');
      return { bad: (s.bad || []).map(b => `${b.name} (${(b.reps || []).length} swaps)`), good: (s.good || []).map(g => g.name), log: (s.log || []).length, ids: (s.log || []).map(e => e.id) } }) };
  const openRewire = async p => { await p.goto(BASE + 'rewire/'); await p.waitForTimeout(5000) };
  const own = { 'isx.rewire.v1': { bad: [{ id: 'own1', name: 'Doomscrolling', why: '', cost: '', unit: '$', goal: 30, start: Date.parse('2026-11-20T09:00:00'), reps: [] }], good: [], log: [], notes: { '2026-11-21': 'Mine: a hard evening.' } } };
  const mine = p => { const f = p.frames().find(f => /\/rewire\//.test(f.url())) || p.mainFrame(); return f.evaluate(() => Object.values(JSON.parse(localStorage.getItem('isx.rewire.v1') || '{}').notes || {}).filter(n => /^Mine/.test(n)).length) };

  await check('Sample data from TODAY replaces your own habit and note on every device: no copy of the old ones comes back', async device => {
    const phone = await device(own); await openRewire(phone);
    assert.deepEqual((await rewire(phone)).bad, ['Doomscrolling (0 swaps)'], 'your own habit, synced');
    const mac = await device(); await openRewire(mac);
    assert.deepEqual((await rewire(mac)).bad, ['Doomscrolling (0 swaps)'], 'the other device has it');
    assert.deepEqual([await mine(phone), await mine(mac)], [1, 1], 'and your note');
    await phone.goto(BASE + 'ISIONXXX/#today'); await phone.waitForTimeout(2500);
    await phone.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close()));
    await phone.click('#today [data-tset]'); await phone.waitForTimeout(400); await phone.click('dialog.tsd [data-ts=sample]'); await phone.waitForTimeout(400);
    await phone.click('dialog.ui-cf:not(.tsd) [data-cf=yes]');
    await phone.waitForFunction(() => /Sample data loaded/.test(document.querySelector('.ui-toast')?.textContent || ''), null, { timeout: 60000 });
    await phone.waitForTimeout(8000);   // each app's save syncs 2.5 s later
    await openRewire(phone);
    const a = await rewire(phone);
    assert.deepEqual(a.bad, ['PMO (3 swaps)'], 'the phone has the sample\'s habit alone');
    assert.equal(a.good.length, 3, 'and its three good habits');
    await openRewire(mac);
    const b = await rewire(mac);
    assert.deepEqual([b.bad, b.good, b.log], [a.bad, a.good, a.log], 'the other device ends the same, with the old habit gone');
    assert.deepEqual([await mine(phone), await mine(mac)], [0, 0], 'your old note is gone from both');
  });

  await check('A device joining keeps the gist\'s good habits: the empty list it starts with doesn\'t wipe them anywhere', async device => {
    // the phone has habits to break, swaps and good habits (REWIRE's sample), synced
    const phone = await device(); await phone.goto(BASE + 'rewire/'); await phone.waitForTimeout(1200);
    await phone.evaluate(() => { sample(); save() }); await phone.waitForTimeout(6000);
    const a = await rewire(phone);
    assert.equal(a.good.length, 3);
    // a new device: REWIRE writes its empty state before its first sync, as it does on any first open
    const ipad = await device(); await openRewire(ipad); await ipad.waitForTimeout(2000);
    const c = await rewire(ipad);
    assert.deepEqual([c.bad, c.good], [a.bad, a.good], 'the new device gets the habits and the good habits');
    // and the phone still has them after its next sync (before, the new device's empty list reached it through the gist)
    await openRewire(phone);
    assert.deepEqual((await rewire(phone)).good, a.good, 'the phone keeps its good habits');
  });

  await check('A device joining keeps what it logged before: its entries and the gist\'s both stay', async device => {
    const phone = await device(); await phone.goto(BASE + 'rewire/'); await phone.waitForTimeout(1200);
    await phone.evaluate(() => { sample(); save() }); await phone.waitForTimeout(6000);
    const n = (await rewire(phone)).log;
    // logged on the tablet before it joined: one beaten urge
    const mine = { 'isx.rewire.v1': { bad: [], good: [], log: [{ id: 'tab1', t: 'resist', at: Date.now() - 36e5, b: 'x', int: 5 }] } };
    const tab = await device(mine); await openRewire(tab); await tab.waitForTimeout(2000);
    const t = await rewire(tab);
    assert.equal(t.log, n + 1, 'the gist\'s entries and the tablet\'s own');
    assert.ok(t.ids.includes('tab1'));
    await openRewire(phone);
    assert.ok((await rewire(phone)).ids.includes('tab1'), 'and the tablet\'s reaches the phone');
  });

  // LEARN: what's recorded is kept through what a phone does to sync (ARCHITECTURE.md 2kk)
  const learnReady = p => p.waitForFunction(() => typeof LM === 'object' && typeof sessions !== 'undefined' && document.documentElement.classList.contains('ui-ready') && window.ISXSync, null, { timeout: 30000 });
  const openLearn = async p => { await p.goto(BASE + 'data-analytics/'); await learnReady(p) };
  // the sync each save asks for (2.5 s later), and the reload one asks for when it changed what the page holds
  const quiet = async p => { await p.waitForTimeout(3500); await learnReady(p).catch(() => {}); await p.waitForFunction(() => ISXSync.state !== 'busy', null, { timeout: 20000 }).catch(() => {}) };
  const syncNow = async p => { await p.evaluate(() => ISXSync.sync()).catch(() => {}); await quiet(p); return p.evaluate(() => ISXSync.state) };
  const done = async (p, id) => { await p.evaluate(id => openLesson(id), id); await p.click(`.opt[data-v="${await p.evaluate(id => LM[id].quiz.a, id)}"]`); await p.click('.lvh [data-act=lclose]') };
  const learned = p => p.evaluate(() => { const P = JSON.parse(localStorage.getItem('xl.progress.v1') || '{}'), S = JSON.parse(localStorage.getItem('xl.settings.v1') || '{}');
    return { tab1: !!P.tab1?.done, tab2: !!P.tab2?.done, goal: S.goal } });
  const goal45 = p => p.evaluate(() => { settings.goal = 45; save() });

  await check('An upload that fails doesn\'t let the next sync undo what you recorded: a lesson done, a new daily goal', async (device, GIST, NET) => {
    const phone = await device(); await openLearn(phone);
    await done(phone, 'tab1'); await quiet(phone); assert.equal(await syncNow(phone), 'ok');
    // then the uploads fail (iOS suspends the app mid-upload): a lesson done and the goal set meanwhile
    NET.failPatch = true;
    await done(phone, 'tab2'); await goal45(phone); await quiet(phone);
    assert.equal(await syncNow(phone), 'error', 'the upload failed');
    assert.ok(NET.failed >= 1);
    NET.failPatch = false;
    assert.equal(await syncNow(phone), 'ok', 'the next sync works');
    await phone.reload(); await learnReady(phone);
    assert.deepEqual(await learned(phone), { tab1: true, tab2: true, goal: 45 }, 'the phone keeps both');
    const mac = await device(); await openLearn(mac); await syncNow(mac);
    assert.deepEqual(await learned(mac), { tab1: true, tab2: true, goal: 45 }, 'and a device joining gets them');
  });

  await check('A database connection the browser closed doesn\'t let sync undo what you recorded', async device => {
    // the connections the page opens, so the test can close them as iOS does to an app left in the background
    const conns = `window.__conns = []; { const o = IDBFactory.prototype.open; Object.defineProperty(IDBFactory.prototype, 'open', { configurable: true,
      value: function (...a) { const r = o.apply(this, a); r.addEventListener('success', () => __conns.push(r.result)); return r } }) }`;
    const phone = await device(null, conns); await openLearn(phone);
    // tab1 tried (a wrong answer), synced
    await phone.evaluate(() => openLesson('tab1')); const a = await phone.evaluate(() => LM.tab1.quiz.a);
    await phone.click(`.opt[data-v="${(a + 1) % 4}"]`); await phone.click('.lvh [data-act=lclose]'); await quiet(phone);
    assert.equal(await syncNow(phone), 'ok');
    await phone.evaluate(() => __conns.forEach(x => x.close()));
    await done(phone, 'tab1'); await goal45(phone); await quiet(phone);
    for (let i = 0; i < 2; i++) await syncNow(phone);
    assert.deepEqual(await learned(phone), { tab1: true, tab2: false, goal: 45 }, 'tab1 still done and the goal still 45 after two syncs');
    assert.equal(await phone.evaluate(() => ISXSync.state), 'ok');
  });

  await check('A merge this device can\'t save isn\'t uploaded, and the app doesn\'t reload over and over', async device => {
    const phone = await device(); await openLearn(phone); await done(phone, 'tab1'); await quiet(phone);
    assert.equal(await syncNow(phone), 'ok');
    // a tablet where LEARN's progress can't be saved: no room for it in localStorage, and no database to move it to
    const stuck = `sessionStorage.loads = (+sessionStorage.loads || 0) + 1;
      { const o = IDBFactory.prototype.open; Object.defineProperty(IDBFactory.prototype, 'open', { configurable: true,
        value: function (n, ...a) { if (n === 'isx') throw new DOMException('test: no database', 'UnknownError'); return o.call(this, n, ...a) } }) }
      { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) {
        if (this === localStorage && k === 'xl.progress.v1') throw new DOMException('test: full', 'QuotaExceededError'); return set.call(this, k, v) } }`;
    const tab = await device(null, stuck); await tab.goto(BASE + 'data-analytics/'); await tab.waitForTimeout(12000);
    const loads = await tab.evaluate(() => +sessionStorage.loads);
    assert.ok(loads <= 2, `LEARN opened ${loads} times in 12 s (each one a request to GitHub)`);
  });

  await check('A database that never answers is said: the cloud shows an error, where sync waited without a word', async device => {
    const hang = `{ const o = IDBFactory.prototype.open; Object.defineProperty(IDBFactory.prototype, 'open', { configurable: true,
      value: function (n, ...a) { return n === 'isx' ? { result: null, error: null } : o.call(this, n, ...a) } }) }`;
    const p = await device(null, hang); await p.goto(BASE + 'data-analytics/');
    await p.waitForFunction(() => window.ISXSync && ISXSync.state === 'error', null, { timeout: 20000 }).catch(() => {});
    assert.equal(await p.evaluate(() => window.ISXSync?.state), 'error', 'sync says so');
    assert.match(await p.evaluate(() => ISXSync.msg), /isn't answering/);
  });

  // TODAY on two devices: it stays open (a Home Screen app does) and takes what sync brings without reloading
  const openToday = async p => { await p.goto(BASE + 'ISIONXXX/#today'); await p.waitForFunction(() => typeof drawToday === 'function' && document.querySelector('#today .slpc') && window.ISXSync, null, { timeout: 15000 }); await p.waitForTimeout(1500) };
  const ciIds = p => p.evaluate(() => { const s = JSON.parse(localStorage.getItem('isx.checkin.v1') || 'null'); return s ? [...s.log, ...s.outs].map(e => e.id).sort() : [] });
  const shut = p => p.evaluate(() => { document.querySelectorAll('dialog[open]').forEach(d => d.close()); drawToday() });
  // a save syncs 2.5 s later; then the other device syncs
  const across = async (from, to) => { await from.waitForTimeout(4000); await to.evaluate(() => ISXSync.sync()); await to.waitForTimeout(800) };
  await check('TODAY on a second device keeps working once sync has brought it check-ins: Undo, a night checked out again, Delete check-ins', async device => {
    const phone = await device(), mac = await device();
    for (const p of [phone, mac]) await p.context().clock.install({ time: new Date('2026-12-26T22:30:00') });
    await openToday(phone); await openToday(mac);
    await shut(phone); await phone.click('#today [data-ci=out]'); await phone.waitForTimeout(500); await shut(phone);
    await across(phone, mac);
    assert.deepEqual(await ciIds(mac), ['co-2026-12-26'], 'the mac has the phone\'s check-out');
    // Undo on the mac's card: before, it said "Check-out cleared" and the check-out stayed, here and everywhere
    await shut(mac); await mac.click('#today [data-ci=unout]'); await mac.waitForTimeout(400);
    assert.deepEqual(await ciIds(mac), [], 'Undo takes it back on the mac');
    await across(mac, phone);
    assert.deepEqual(await ciIds(phone), [], 'and on the phone');
    // the same night checked out again: before, its id was among the deleted and the save was dropped
    await shut(mac); await mac.click('#today [data-ci=out]'); await mac.waitForTimeout(500); await shut(mac);
    assert.deepEqual(await ciIds(mac), ['co-2026-12-26'], 'the night checked out again is saved');
    await across(mac, phone);
    assert.deepEqual(await ciIds(phone), ['co-2026-12-26'], 'and reaches the phone');
    // Settings › Delete check-ins on the mac: before, nothing was deleted
    await shut(mac); await mac.click('#today [data-tset]'); await mac.waitForTimeout(400); await mac.click('dialog.tsd [data-ts=clear]'); await mac.waitForTimeout(400);
    await mac.click('dialog.ui-cf:not(.tsd) [data-cf=yes]'); await mac.waitForTimeout(400);
    assert.deepEqual(await ciIds(mac), [], 'Delete check-ins empties the mac');
    await across(mac, phone);
    assert.deepEqual(await ciIds(phone), [], 'and the phone');
  });

  await check('A device that lost an app\'s data gets it back from the gist, and its next entry doesn\'t delete the rest on every device', async device => {
    const mind = p => p.evaluate(() => JSON.parse(localStorage.getItem('isx.mind.v1') || 'null')?.log?.length ?? null);
    const openMind = async p => { await p.goto(BASE + 'MEDITATE/'); await p.waitForTimeout(5000) };
    const phone = await device(); await phone.goto(BASE + 'MEDITATE/'); await phone.waitForTimeout(1200);
    await phone.evaluate(() => { sample(); save() }); await phone.waitForTimeout(6000);
    const n = await mind(phone); assert.ok(n > 300, 'a year in MIND');
    const mac = await device(); await openMind(mac);
    assert.equal(await mind(mac), n, 'the mac has it');
    // the phone loses MIND's data (its last synced copy stays): before, the sync that brought it back uploaded every
    // one of its records as deleted with it, and the next merge on each device applied that
    await phone.evaluate(() => localStorage.removeItem('isx.mind.v1'));
    await openMind(phone);
    assert.equal(await mind(phone), n, 'the sync on opening brings it back');
    await phone.evaluate(() => { S.log.push({ id: 'new1', at: Date.now(), kind: 'M', tech: 'Breath counting', mins: 12, note: '' }); save() }); await phone.waitForTimeout(6000);
    await openMind(phone);
    assert.equal(await mind(phone), n + 1, 'the phone keeps the year and the new session');
    await openMind(mac);
    assert.equal(await mind(mac), n + 1, 'and so does the mac');
  });

  await check('Two entries the same in all but id, logged in the same minute, are both kept: sync merges twins made on two devices, not these', async device => {
    const phone = await device(); await openRewire(phone);
    const T = Math.floor(Date.now() / 6e4) * 6e4;
    // the same urge beaten twice in a minute (Log again does it in two taps)
    await phone.evaluate(T => { S.bad = [{ id: 'h1', name: 'Doomscrolling', why: '', cost: '', unit: '$', goal: 30, start: T - 864e5, reps: [] }];
      S.log.push({ id: 'u1', t: 'resist', at: T, b: 'h1', int: 5 }); save(); S.log.push({ id: 'u2', t: 'resist', at: T, b: 'h1', int: 5 }); save() }, T);
    await phone.waitForTimeout(6000);
    await openRewire(phone);
    assert.deepEqual((await rewire(phone)).ids.filter(i => /^u\d$/.test(i)).sort(), ['u1', 'u2'], 'both on the phone, after its sync');
    const mac = await device(); await openRewire(mac);
    assert.deepEqual((await rewire(mac)).ids.filter(i => /^u\d$/.test(i)).sort(), ['u1', 'u2'], 'and on the mac');
  });

  await check('no browser JavaScript errors', async () => { assert.deepEqual(errs, []) });
  await browser.close(); server.close();
  console.log(`\n${failed ? `FAIL: ${failed} sync check${failed === 1 ? '' : 's'} failed` : `PASS: ${passed} sync checks`}`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1) });
