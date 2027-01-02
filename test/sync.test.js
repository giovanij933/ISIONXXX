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
  // PART=2/2: every other check, from the second on, so that all.sh can run the two halves at once
  const [PART, PARTS] = (process.env.PART || '1/1').split('/').map(Number); let nth = 0;
  // a check still waiting after four minutes (on a question nobody answers, say) fails: it held the whole run up to its
  // time limit, without a word of which one it was
  const ended = f => { let t; return Promise.race([f, new Promise((_, no) => { t = setTimeout(() => no(new Error('still waiting after 4 minutes')), 24e4) })]).finally(() => clearTimeout(t)) };
  // one gist per check; each device is a browser context (its own storage) syncing to it with the same sync code
  const check = async (name, fn) => {
    if (nth++ % PARTS !== PART - 1) return;
    // NET.failPatch: every upload fails (the connection dropped as iOS suspended the app, or GitHub said no).
    // NET.answer(request): what GitHub answers instead (a status, or 'abort' for no connection). NET.slow: how long an
    // upload takes, ms. NET.ups: the uploads so far, NET.sent: their characters. NET.before(context): what happens while an
    // upload of that device is on its way. NET.lose(context): it gets there, and the device never hears (the signal gone,
    // the app closed). Like GitHub's, the gist has a version for each upload (VERS), and an answer lists them, the newest
    // first
    const GIST = {}, NET = { failPatch: false, failed: 0, answer: null, slow: 0, ups: 0, sent: 0, before: null, lose: null, lost: 0 }, VERS = [{ version: 'v0', files: {} }], ctxs = [];
    // init: a script each of the device's pages runs first (a database that fails, a localStorage that's full)
    const device = async (plant, init) => {
      const c = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
      ctxs.push(c);
      await c.route(/cdnjs|jsdelivr|youtube|ytimg|fonts\.g|gstatic/, r => r.abort());
      await c.route(/api\.github\.com\/gists\/g1/, async r => {
        const q = r.request(), at = /gists\/g1\/(v\d+)$/.exec(q.url()), no = NET.answer?.(q);
        if (no === 'abort') return r.abort();
        if (no) return r.fulfill({ status: no, contentType: 'application/json', body: '{"message":"test"}' });
        if (q.method() === 'PATCH' && NET.failPatch) { NET.failed++; return r.abort() }
        if (q.method() === 'PATCH') { const f = JSON.parse(q.postData()).files; NET.ups++; await NET.before?.(c); await new Promise(ok => setTimeout(ok, NET.slow / 2));
          for (const k in f) { if (f[k] == null) delete GIST[k]; else { GIST[k] = f[k].content; NET.sent += GIST[k].length } } VERS.push({ version: 'v' + VERS.length, files: { ...GIST } });
          if (NET.lose?.(c)) { NET.lost++; return r.abort() } }
        const files = Object.entries(at ? VERS.find(v => v.version === at[1]).files : GIST).map(([k, v]) => [k, { filename: k, content: v, truncated: false }]), history = VERS.slice().reverse().map(v => ({ version: v.version }));
        if (q.method() === 'PATCH') await new Promise(ok => setTimeout(ok, NET.slow / 2));
        r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'g1', history, files: Object.fromEntries(files) }) }).catch(() => {});
      });
      // sync set up (a pairing code entered) and, once, what this device holds before it first syncs
      // (not while sessionStorage.nosync says the browser has lost it)
      await c.addInitScript(([plant]) => {
        if (sessionStorage.nosync) return;
        if (!localStorage.getItem('isx.sync.cfg')) localStorage.setItem('isx.sync.cfg', JSON.stringify({ token: 't', gist: 'g1', pass: 'pw' }));
        if (plant && !localStorage.getItem('test.planted')) { for (const k in plant) localStorage.setItem(k, JSON.stringify(plant[k])); localStorage.setItem('test.planted', '1') }
      }, [plant || null]);
      if (init) await c.addInitScript(init);
      const p = await c.newPage();
      p.on('pageerror', e => errs.push(`${name}: ${e.message}`));
      return p;
    };
    try { await ended(fn(device, GIST, NET)); passed++; console.log('PASS ' + name); }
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

  // the rest is what relying on it every day asked for (ARCHITECTURE.md 2qq)
  const up = async (p, dir) => { await p.goto(BASE + dir + '/'); await p.waitForFunction(() => window.ISXSync && typeof S === 'object' && document.documentElement.classList.contains('ui-ready'), null, { timeout: 20000 }) };
  const settle = p => p.waitForFunction(() => window.ISXSync?.state === 'ok', null, { timeout: 20000 });   // (not there yet while a page that took something in reloads)
  const go = async p => { await p.evaluate(() => ISXSync.sync()).catch(() => {}); await p.waitForTimeout(400); await settle(p) };
  const stored = (p, k) => p.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null'), k);
  const sit = (id, m, o) => ({ id, at: Date.now() - m * 6e4, kind: 'M', tech: 'Breath counting', mins: 10, pre: null, post: null, depth: null, note: '', ...o });
  const mindOf = async p => { const s = await stored(p, 'isx.mind.v1'); return { ids: s.log.map(e => e.id).sort(), note: s.log.find(e => e.id === 'x')?.note, goal: s.goal } };

  await check('Two devices that upload in the same second both keep what they recorded: an edit, a deletion and a goal on one, a session on the other', async (device, GIST, NET) => {
    const start = { 'isx.mind.v1': { log: [sit('x', 60), sit('y', 50), sit('z', 40)], notes: {}, goal: 70 } };
    const phone = await device(start); await up(phone, 'MEDITATE'); await go(phone);
    const mac = await device(start); await up(mac, 'MEDITATE'); await go(mac); await go(phone);
    NET.slow = 1500;   // GitHub keeps the later of two uploads made together: the phone's went under the mac's
    await phone.evaluate(() => { S.log.find(e => e.id === 'x').note = 'Typed on the phone'; S.log = S.log.filter(e => e.id !== 'y'); S.goal = 120; save() });
    await mac.evaluate(e => { S.log.push(e); save() }, sit('new', 1));
    const a = phone.evaluate(() => ISXSync.sync()).catch(() => {}); await mac.waitForTimeout(250); await Promise.all([a, mac.evaluate(() => ISXSync.sync()).catch(() => {})]);
    NET.slow = 0; for (const p of [phone, mac, phone, mac]) { await p.waitForTimeout(500); await go(p) }
    const want = { ids: ['new', 'x', 'z'], note: 'Typed on the phone', goal: 120 };
    assert.deepEqual([await mindOf(phone), await mindOf(mac)], [want, want]);
  });

  const trade = (id, m, entry) => ({ id, account: 'A', contract: 'MNQH7', side: 'Long', qty: 1, entry, exit: entry + 10, open: Date.now() - m * 6e4, close: Date.now() - (m - 1) * 6e4, mult: 2, fee: 0, comm: 0, note: '' });
  await check('JOURNAL open twice on one device (in TODAY and in a tab of its own): a trade saved in each, and all of them stay', async device => {
    const one = await device(); await up(one, 'JOURNAL'); const two = await one.context().newPage(); await up(two, 'JOURNAL');
    for (const [p, t] of [[one, trade('t1', 30, 21000)], [two, trade('t2', 20, 21100)], [one, trade('t3', 10, 21200)]]) { await p.evaluate(t => { S.trades.push(t); save() }, t); await p.waitForTimeout(300) }
    assert.deepEqual((await stored(one, 'isx.journal.v1')).trades.map(t => t.id).sort(), ['t1', 't2', 't3'], 'on the device');
    await one.waitForTimeout(3500); await go(one); await go(two);
    const mac = await device(); await up(mac, 'JOURNAL'); await go(mac); await mac.waitForTimeout(600);
    assert.deepEqual((await stored(mac, 'isx.journal.v1')).trades.map(t => t.id).sort(), ['t1', 't2', 't3'], 'and on another');
  });

  await check('Four fills of the same second, price and size are four trades: imported, stored before they were numbered, and after a sync', async device => {
    const same = ['f1', 'f2', 'f3', 'f4'].map(id => ({ ...trade(id, 30, 21000), open: 1798800000000, close: 1798800060000 }));
    const phone = await device({ 'isx.journal.v1': { trades: same, notes: {}, plans: {}, reviews: {}, roll: 18, maxLoss: 0 } }); await up(phone, 'JOURNAL'); await phone.waitForTimeout(3500); await go(phone);
    const mac = await device(); await up(mac, 'JOURNAL'); await go(mac); await mac.waitForTimeout(600); await go(phone);
    const n = async p => (await stored(p, 'isx.journal.v1')).trades.length;
    assert.deepEqual([await n(phone), await n(mac)], [4, 4]);
    await mac.evaluate(() => importCSV('Account,Contract,Side,Qty,Entry,Exit,Opened,Closed,Fee\n' + Array(3).fill('B,MNQH7,Long,1,21500,21510,2027-01-04 09:31:05,2027-01-04 09:32:05,1.24').join('\n'))); await mac.waitForTimeout(3500); await go(mac); await go(phone); await phone.waitForTimeout(600);
    assert.deepEqual([await n(phone), await n(mac)], [7, 7], 'three more, imported on the mac');
  });

  await check('The browser emptying localStorage loses nothing: the database fills it again, and no device takes it for a deletion', async device => {
    const log = Array.from({ length: 12 }, (_, i) => sit('s' + i, 100 + i)), phone = await device(); await up(phone, 'MEDITATE');
    await phone.evaluate(log => { S.log = log; S.notes = { '2027-01-01': 'Kept' }; save() }, log); await phone.waitForTimeout(600); await go(phone);
    const mac = await device(); await up(mac, 'MEDITATE'); await go(mac); await mac.waitForTimeout(400);
    // every page of the site closed and localStorage gone, the sync setup with it; TODAY opened, then MIND, and one logged
    await phone.route('**/__none', r => r.fulfill({ contentType: 'text/html', body: '<p>' })); await phone.goto(BASE + '__none'); await phone.evaluate(() => { localStorage.clear(); sessionStorage.nosync = 1 });
    await phone.goto(BASE + 'ISIONXXX/#today'); await phone.waitForTimeout(2500); await up(phone, 'MEDITATE'); await phone.waitForTimeout(800);
    await phone.evaluate(e => { S.log.push(e); save() }, sit('after', 1)); await phone.waitForTimeout(600);
    // sync set up again (before, everything the phone had lost was then deleted from the gist, and from the mac)
    await phone.evaluate(() => { delete sessionStorage.nosync }); await up(phone, 'MEDITATE'); await phone.waitForTimeout(1500); await go(phone); await go(mac); await mac.waitForTimeout(400);
    const n = async p => { const s = await stored(p, 'isx.mind.v1'); return [s.log.length, s.notes['2027-01-01']] };
    assert.deepEqual([await n(phone), await n(mac)], [[13, 'Kept'], [13, 'Kept']]);
  });

  await check('The sample removed on one device goes from the other too, and what was added on each stays on both (2oo)', async device => {
    const APPS = ['MEDITATE', 'JOURNAL', 'TRAINING', 'nutrition', 'data-analytics', 'rewire'];
    const visit = async p => { for (const a of APPS) { await up(p, a); await go(p); await p.waitForTimeout(500); await settle(p) } await openToday(p); await shut(p) };
    const counts = p => p.evaluate(() => { const j = k => JSON.parse(localStorage.getItem(k) || 'null') || {}, n = x => (x || []).length;
      return [n(j('isx.mind.v1').log), n(j('isx.journal.v1').trades), n(j('isx.training.v1').log), n(j('nj.meals.v1')), n(j('xl.sessions.v1')) + n(j('xl.events.v1')), n(j('isx.rewire.v1').log), n(j('isx.checkin.v1').log)] });
    const ts = async (p, what) => { await p.click('#today [data-tset]'); await p.waitForTimeout(400); await p.click(`dialog.tsd [data-ts=${what}]`); await p.waitForTimeout(400); await p.click('dialog.ui-cf:not(.tsd) [data-cf=yes]') };
    const phone = await device(), mac = await device();
    await openToday(phone); await shut(phone); await ts(phone, 'sample'); await phone.waitForFunction(() => /Sample data loaded/.test(document.querySelector('.ui-toast')?.textContent || ''), null, { timeout: 60000 });
    await visit(phone); await visit(mac);
    const full = await counts(phone); assert.ok(full.every(n => n > 200), JSON.stringify(full)); assert.deepEqual(await counts(mac), full, 'the sample is on both');
    // one of your own on each
    await up(phone, 'MEDITATE'); await phone.evaluate(e => { S.log.push(e); save() }, sit('mine', 5)); await go(phone);
    await up(mac, 'JOURNAL'); await mac.evaluate(() => { S.trades.push({ id: 'mine', account: 'A1', contract: 'MNQH7', side: 'Long', qty: 1, entry: 21000, exit: 21010, open: Date.now() - 6e4, close: Date.now(), mult: 2, fee: 0, comm: 0, note: '' }); save() }); await go(mac);
    await openToday(phone); await shut(phone); await ts(phone, 'unsample'); await phone.waitForSelector('.ui-undo.ui-on', { timeout: 60000 });
    await visit(phone); await visit(mac); await visit(phone);
    assert.deepEqual([await counts(phone), await counts(mac)], [[1, 1, 0, 0, 0, 0, 0], [1, 1, 0, 0, 0, 0, 0]]);
  });

  await check('Two devices with the same records in another order don\'t upload them to each other for ever', async (device, GIST, NET) => {
    const L = [sit('a', 60), sit('b', 50), sit('c', 40)], of = log => ({ 'isx.mind.v1': { log, notes: {}, goal: 70 } });
    const phone = await device(of(L)), mac = await device(of([L[2], L[0], L[1]])); await up(phone, 'MEDITATE'); await go(phone); await up(mac, 'MEDITATE'); await go(mac); await go(phone);
    const before = NET.ups; for (let i = 0; i < 3; i++) { await go(mac); await go(phone) }
    assert.equal(NET.ups - before, 0, 'nothing changed, so nothing goes up');
  });

  await check('The cloud goes red only when it needs you: a dropped signal passes by itself, and a token that ran out is replaced in its sheet', async (device, GIST, NET) => {
    const p = await device({ 'isx.mind.v1': { log: [sit('x', 60)], notes: {}, goal: 70 } }); await up(p, 'MEDITATE'); await go(p);
    const red = () => p.evaluate(() => [...document.getElementById('isx-sync').classList].some(c => /^(err|error)$/.test(c)));
    NET.answer = () => 'abort'; await p.evaluate(() => ISXSync.sync()).catch(() => {}); await p.waitForTimeout(600);
    assert.equal(await red(), false, 'one request lost: it tries again first'); NET.answer = null; await settle(p);
    NET.answer = q => /new/.test(q.headers().authorization || '') ? 0 : 401; await p.evaluate(() => ISXSync.sync()).catch(() => {}); await p.waitForFunction(() => ISXSync.state === 'error', null, { timeout: 15000 });
    assert.equal(await red(), true); await p.click('#isx-sync'); await p.waitForTimeout(300);
    assert.match(await p.textContent('#isx-sd .st'), /no longer accepts the token/);
    await p.fill('#isx-sd .tok input', 'ghp_new'); await p.click('#isx-sd .tok button'); await settle(p); await p.waitForTimeout(300);
    assert.deepEqual([await red(), await p.evaluate(() => JSON.parse(localStorage.getItem('isx.sync.cfg')).token), (await stored(p, 'isx.mind.v1')).log.length], [false, 'ghp_new', 1]);
  });

  await check('A year of trades on a weak signal still goes up: an upload gets a minute, and more for its size', async (device, GIST, NET) => {
    const p = await device(); await p.context().clock.install({ time: new Date('2027-01-05T17:00:00') }); await up(p, 'JOURNAL'); await go(p);
    // sent, and no answer yet: the page's clock then goes on by 100 seconds
    NET.slow = 6000; const before = NET.ups;
    await p.evaluate(() => { const t0 = Date.now() - 3e10;   // 60 trades a day
      S.trades = Array.from({ length: 15000 }, (_, i) => ({ id: 'y' + i, account: 'APEX-1', contract: 'MNQH7', side: 'Long', qty: 3, entry: 21000 + i / 4, exit: 21005 + i / 4, open: t0 + i * 2e6, close: t0 + i * 2e6 + 9e4, mult: 2, fee: 2.22, comm: 0, note: '' }));
      save(); ISXSync.sync() });
    for (let i = 0; i < 200 && NET.ups === before; i++) await p.waitForTimeout(50);
    await p.clock.fastForward(100e3); await p.waitForFunction(() => ISXSync.state === 'ok', null, { timeout: 15000 });
    assert.equal(NET.ups - before, 1, 'one upload, not given up and started over');
  });

  // a year of it kept quick (ARCHITECTURE.md 2ww)
  const fails = p => p.evaluate(() => ISXSync.sync()).catch(() => {}).then(() => p.waitForFunction(() => ISXSync.state === 'error', null, { timeout: 20000 })).then(() => p.evaluate(() => ISXSync.msg));
  const deals = n => Array.from({ length: n }, (_, i) => ({ id: 'd' + i, account: 'APEX-1', contract: 'MNQH7', side: i % 3 ? 'Long' : 'Short', qty: 1 + i % 5, entry: 21000 + i % 997 / 4, exit: 21005 + i % 613 / 4, open: 1799e9 + i * 4e5, close: 1799e9 + i * 4e5 + 9e4, mult: 2, fee: 2.22, comm: 0, note: '' }));
  await check('From February 2027 what goes up is packed, a fifth of the size or less, and then only what changed; every device reads all kinds, and one that can\'t says so, sends nothing and keeps its own', async (device, GIST, NET) => {
    const F = 'isx.journal.v1.enc', C = 'isx.journal.v1.since', kind = () => JSON.parse(GIST[F]).v, n = async p => (await stored(p, 'isx.journal.v1')).trades.length;
    const at = async (p, day) => { await p.context().clock.install({ time: new Date(day + 'T12:00:00') }); await up(p, 'JOURNAL') };
    const add = async (p, id) => { await p.evaluate(t => { S.trades.push(t); save() }, { ...trade(id, 5, 21500), open: 18e11, close: 18e11 + 1e6 + id.length * 1e3 }); await go(p); await p.waitForTimeout(400); await settle(p) };
    const jan = await device({ 'isx.journal.v1': { trades: deals(2000), notes: {}, plans: {}, reviews: {}, roll: 18, maxLoss: null } }); await at(jan, '2027-01-20'); await go(jan);
    const plain = GIST[F].length; assert.equal(kind(), 1, 'in January as it was, which a device that hasn\'t updated can read');
    const feb = await device(); await at(feb, '2027-02-02'); await go(feb); await feb.waitForTimeout(400); await settle(feb); assert.equal(await n(feb), 2000, 'February reads January\'s');
    await add(feb, 'x'); assert.deepEqual([kind(), C in GIST], [3, false]); assert.ok(GIST[F].length < plain / 5, `packed: ${GIST[F].length} of ${plain} characters`);
    await go(jan); await jan.waitForTimeout(400); await settle(jan); assert.equal(await n(jan), 2001, 'and a device still on January\'s date reads the packed one');
    const whole = GIST[F]; await add(feb, 'y'); assert.equal(GIST[F], whole, 'the next one leaves the whole copy as it is'); assert.ok(GIST[C].length < 700, `and goes up by itself: ${GIST[C].length} characters`);
    await go(jan); await jan.waitForTimeout(400); await settle(jan); assert.equal(await n(jan), 2002, 'which is read as well');
    // a browser that can't pack sends it as before; the others go on
    const lite = await device(null, () => { delete window.CompressionStream }); await at(lite, '2027-02-02'); await go(lite); await lite.waitForTimeout(400); await settle(lite); await add(lite, 'xx'); assert.deepEqual([kind(), await n(lite)], [1, 2003]);
    await go(feb); await feb.waitForTimeout(400); await settle(feb); await add(feb, 'xxx'); assert.deepEqual([kind(), await n(feb)], [3, 2004]);
    // one that can't unpack, and a format newer than this version: said, nothing sent, nothing lost
    const before = NET.ups, file = GIST[F], none = await device({ 'isx.journal.v1': { trades: [trade('own', 5, 21000)], notes: {}, plans: {}, reviews: {}, roll: 18, maxLoss: null } }, () => { delete window.CompressionStream; delete window.DecompressionStream });
    await at(none, '2027-02-02'); assert.match(await fails(none), /too old to read/); assert.equal(await n(none), 1);
    GIST[F] = JSON.stringify({ ...JSON.parse(file), v: 4 }); assert.match(await fails(feb), /newer version/); assert.deepEqual([await n(feb), NET.ups - before], [2004, 0]);
    GIST[F] = file; await go(feb);
  });

  await check('Trades typed one by one send little, from February on: each goes up by itself, and another device and one that joins have them all', async (device, GIST, NET) => {
    const F = 'isx.journal.v1.enc', n = async p => (await stored(p, 'isx.journal.v1')).trades.map(t => t.id + (t.note || '')).sort().join();
    const at = async p => { await p.context().clock.install({ time: new Date('2027-02-02T12:00:00') }); await up(p, 'JOURNAL'); await go(p); await p.waitForTimeout(400); await settle(p) };
    const phone = await device({ 'isx.journal.v1': { trades: deals(2000), notes: {}, plans: {}, reviews: {}, roll: 18, maxLoss: null } }); await at(phone); const mac = await device(); await at(mac);
    const all = GIST[F].length, sent = NET.sent, ups = NET.ups;
    for (let i = 0; i < 20; i++) { await phone.evaluate(t => { S.trades.push(t); save(); return ISXSync.sync() }, { ...trade('t' + i, 5, 21500 + i), open: 1800e9 + i * 3e5, close: 1800e9 + i * 3e5 + 9e4 }) }
    // one of them corrected, one deleted, one of a month ago given a note
    await phone.evaluate(() => { S.trades.find(t => t.id === 't7').note = 'early'; S.trades = S.trades.filter(t => t.id !== 't3'); save(); return ISXSync.sync() });
    await phone.evaluate(() => { S.trades.find(t => t.id === 'd1900').note = 'late'; save(); return ISXSync.sync() });
    assert.equal(NET.ups - ups, 22); assert.ok(NET.sent - sent < all * 2, `22 uploads: ${NET.sent - sent} characters, where the whole file each time is ${all * 22}`);
    await go(mac); await mac.waitForTimeout(400); await settle(mac); const ipad = await device(); await at(ipad);
    const want = await n(phone); assert.equal(want.split(',').length, 2019); assert.ok(/t7early/.test(want) && /d1900late/.test(want)); assert.deepEqual([await n(mac) === want, await n(ipad) === want], [true, true]);
  });

  await check('With nothing changed a sync reads nothing again, and an entry goes up without it: only another device\'s change is decrypted', async (device, GIST, NET) => {
    const count = () => { const d = SubtleCrypto.prototype.decrypt; window.__read = 0; SubtleCrypto.prototype.decrypt = function (...a) { window.__read++; return d.apply(this, a) } };
    const phone = await device({ 'isx.mind.v1': { log: [sit('x', 60)], notes: {}, goal: 70 } }, count); await up(phone, 'MEDITATE'); await go(phone);
    const read = () => phone.evaluate(() => window.__read), r0 = await read(), u0 = NET.ups; for (let i = 0; i < 3; i++) await go(phone);
    assert.deepEqual([await read() - r0, NET.ups - u0], [0, 0], 'nothing changed');
    await phone.evaluate(e => { S.log.push(e); save() }, sit('new', 1)); await go(phone); assert.deepEqual([await read() - r0, NET.ups - u0], [0, 1], 'an entry of its own');
    const mac = await device(); await up(mac, 'MEDITATE'); await go(mac); await mac.waitForTimeout(400); await settle(mac); assert.deepEqual((await mindOf(mac)).ids, ['new', 'x']);
    await mac.evaluate(() => { S.log = S.log.filter(e => e.id !== 'x'); S.goal = 90; save() }); await go(mac);
    await go(phone); await phone.waitForTimeout(400); await settle(phone); assert.deepEqual([(await mindOf(phone)).ids, (await mindOf(phone)).goal], [['new'], 90], 'the other\'s deletion and goal');
    // the file gone from the gist is put back from what is here
    delete GIST['isx.mind.v1.enc']; await go(phone); assert.ok(GIST['isx.mind.v1.enc']);
  });

  await check('Four uploads in a row that each met another device\'s: what the last one brought together still goes up', async (device, GIST, NET) => {
    const start = { 'isx.mind.v1': { log: [sit('x', 60)], notes: {}, goal: 70 } }, phone = await device(start), mac = await device(start);
    await up(phone, 'MEDITATE'); await go(phone); await up(mac, 'MEDITATE'); await go(mac); await go(phone);
    for (const p of [phone, mac]) await p.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<dialog open></dialog>'));   // (a sheet open: no reload, which would read it all anew)
    let n = 0; NET.before = async c => { if (c !== phone.context() || n === 4) return; n++; await mac.evaluate(e => { S.log.push(e); save(); return ISXSync.sync() }, sit('m' + n, n)) };
    await phone.evaluate(e => { S.log.push(e); save() }, sit('p', 30)); await go(phone).catch(() => {}); assert.equal(n, 4); await phone.waitForTimeout(2500); await settle(phone);
    const ipad = await device(); await up(ipad, 'MEDITATE'); await go(ipad); await ipad.waitForTimeout(400); await settle(ipad);
    assert.deepEqual((await mindOf(ipad)).ids, ['m1', 'm2', 'm3', 'm4', 'p', 'x'], 'a third device has all of it');
  });

  // what a weak signal does to it, and leaving the app (ARCHITECTURE.md 2qq)
  for (const reopened of [false, true]) await check(`An upload that got there and was never answered${reopened ? ', the app closed meanwhile' : ''}: an entry corrected or deleted after it stays so, here and on the other device`, async (device, GIST, NET) => {
    const start = { 'isx.mind.v1': { log: [sit('x', 60), sit('y', 50)], notes: {}, goal: 70 } }, phone = await device(start), mac = await device(start);
    await up(phone, 'MEDITATE'); await go(phone); await up(mac, 'MEDITATE'); await go(mac); await go(phone);
    NET.lose = c => { if (c !== phone.context()) return false; NET.answer = () => 'abort'; return true };   // and then no signal
    await phone.evaluate(([a, b]) => { S.log.push(a, b); S.log.find(e => e.id === 'x').note = 'First'; save(); ISXSync.sync().catch(() => {}) }, [sit('new', 2), sit('slip', 1)]);
    for (let i = 0; i < 100 && !NET.lost; i++) await phone.waitForTimeout(50); assert.equal(NET.lost, 1); NET.lose = null; if (reopened) await up(phone, 'MEDITATE');
    await phone.evaluate(() => { S.log = S.log.filter(e => e.id !== 'slip'); S.log.find(e => e.id === 'x').note = 'Corrected'; S.log.find(e => e.id === 'new').mins = 25; save() });
    NET.answer = null; for (const p of [phone, mac, phone, mac]) { await go(p); await p.waitForTimeout(400); await settle(p) }
    const have = async p => (await stored(p, 'isx.mind.v1')).log.map(e => [e.id, e.mins, e.note].join(' ')).sort(), want = ['new 25 ', 'x 10 Corrected', 'y 10 '];
    assert.deepEqual([await have(phone), await have(mac)], [want, want]);
  });

  await check('An entry goes up as you leave the app: put away within 2.5 seconds it used to stay on that device until the app was opened again', async (device, GIST, NET) => {
    const phone = await device({ 'isx.mind.v1': { log: [sit('x', 60)], notes: {}, goal: 70 } }); await up(phone, 'MEDITATE'); await go(phone); await phone.waitForTimeout(3000); const before = NET.ups;
    const leave = e => phone.evaluate(e => { if (e) { S.log.push(e); save() } Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')) }, e);
    await leave(sit('new', 1)); await phone.waitForTimeout(1500); assert.equal(NET.ups - before, 1, 'on its way at once');
    await leave(null); await phone.waitForTimeout(3000); assert.equal(NET.ups - before, 1, 'and nothing more with nothing new');
    const mac = await device(); await up(mac, 'MEDITATE'); await go(mac); await mac.waitForTimeout(400); await settle(mac); assert.deepEqual((await mindOf(mac)).ids, ['new', 'x']);
  });

  await check('One entry listed twice is one entry: it isn\'t taken for a twin and deleted', async device => {
    const x = sit('x', 60), phone = await device({ 'isx.mind.v1': { log: [x, { ...x }, sit('y', 50)], notes: {}, goal: 70 } }); await up(phone, 'MEDITATE'); await go(phone);
    const mac = await device(); await up(mac, 'MEDITATE'); await go(mac); await mac.waitForTimeout(400); await settle(mac); await go(phone); await phone.waitForTimeout(400); await settle(phone);
    assert.deepEqual([await mindOf(phone), await mindOf(mac)].map(m => m.ids), [['x', 'y'], ['x', 'y']]);
  });

  // the merge by itself, on made-up edits on two devices from one copy (taken out of sync.js: no page needed)
  await check('The merge, on 12,000 made-up pairs of edits: nothing recorded is lost, nothing deleted comes back, both devices end the same', async () => {
    const src = await fs.readFile(path.join(SITE, 'ISIONXXX/sync.js'), 'utf8'), a = src.indexOf('/* ---------- merge ---------- */'), b = src.indexOf('/* ---------- crypto ---------- */'); assert.ok(a > 0 && b > a);
    const { merge, dedupe, same, ids } = new Function(src.slice(a, b) + '\nreturn { merge, dedupe, same, ids };')();
    let seed = 7919, uid = 0; const r = () => { let t = seed = seed + 0x6D2B79F5 | 0; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296 }, ri = n => Math.floor(r() * n), copy = x => JSON.parse(JSON.stringify(x));
    const rec = () => ({ id: 'r' + uid++, at: uid * 6e4, mins: ri(4) * 5, ...(r() < .3 ? { note: 'n' + ri(3) } : {}), ...(r() < .2 ? { reps: [{ id: 'q' + uid++, t: uid }] } : {}) });
    const doc = () => ({ log: Array.from({ length: ri(9) }, rec), goal: ri(4) * 10, notes: Object.fromEntries(Array.from({ length: ri(4) }, () => ['d' + ri(6), 'n' + ri(3)])) });
    const edit = x => { x = copy(x); for (let n = ri(5); n--;) { const L = x.log, i = ri(L.length || 1);
      [() => L[i] && (L[i].mins = ri(60)), () => L[i] && (L[i].note = 'e' + ri(9)), () => L.splice(i, 1), () => L.push(rec()), () => L.sort(() => r() - .5), () => { x.goal = ri(99) }, () => { x.notes['d' + ri(6)] = 'e' + ri(9) }][ri(7)]() } return x };
    for (let i = 0; i < 12000; i++) {
      const base = doc(), L = edit(base), R = edit(base), was = JSON.stringify([base, L, R]), had = ids(base), gone = [...had].filter(x => !ids(L).has(x) || !ids(R).has(x));
      const one = new Set(gone), two = new Set(gone), A = dedupe(merge(base, L, R, one), one), B = dedupe(merge(base, R, L, two), two), at = `round ${i}: ${was}`;
      assert.equal(JSON.stringify([base, L, R]), was, 'what came in is left alone');
      const want = [...new Set([...ids(L), ...ids(R)])].filter(x => !gone.includes(x)).sort(); assert.deepEqual([...ids(A)].sort(), want, at); assert.deepEqual([...ids(B)].sort(), want, at);
      // one device's edits alone are taken whole; brought together again, nothing moves
      assert.ok(same(dedupe(merge(base, L, base, new Set([...had].filter(x => !ids(L).has(x)))), new Set()), L) && same(dedupe(merge(base, base, R, new Set([...had].filter(x => !ids(R).has(x)))), new Set()), R), at);
      assert.ok(same(merge(A, A, copy(A), new Set()), A), at);
    }
  });

  // the whole exchange by itself, on made-up devices and a made-up GitHub that loses a part of it all (exchange.js)
  const exchange = require('./exchange.js'), code = await fs.readFile(path.join(SITE, 'ISIONXXX/sync.js'), 'utf8');
  for (const [devices, lost, rounds] of [[2, .12, 70], [3, .08, 40], [3, 0, 25]])
    await check(`${devices} devices at once, ${lost ? `${lost * 100} % of the requests and of the answers lost` : 'nothing lost'}: ${rounds} made-up weeks end with every entry and edit there, every deleted one gone, and nothing more to send`, async () => {
      const did = await exchange(code, { rounds, devices, lost, seed: 2027 + devices }); assert.ok(did.uploads > rounds * 5 && (!lost || did.lost > rounds * 3), JSON.stringify(did));
    });

  await browser.close(); server.close();
  if (errs.length) { failed++; console.log('FAIL browser JavaScript errors\n  ' + errs.slice(0, 5).join('\n  ')) } else { passed++; console.log('PASS no browser JavaScript errors') }
  console.log(`\n${failed ? `FAIL: ${failed} sync check${failed === 1 ? '' : 's'} failed` : `PASS: ${passed} sync checks${PARTS > 1 ? ` (part ${PART} of ${PARTS}, ${nth} in all)` : ''}`}`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1) });
