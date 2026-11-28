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
    const GIST = {}, ctxs = [];
    const device = async plant => {
      const c = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
      ctxs.push(c);
      await c.route(/cdnjs|jsdelivr|youtube|ytimg|fonts\.g|gstatic/, r => r.abort());
      await c.route(/api\.github\.com\/gists\/g1/, r => {
        const q = r.request();
        if (q.method() === 'PATCH') { const f = JSON.parse(q.postData()).files; for (const k in f) { if (f[k] == null) delete GIST[k]; else GIST[k] = f[k].content } }
        r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'g1', files: Object.fromEntries(Object.entries(GIST).map(([k, v]) => [k, { filename: k, content: v, truncated: false }])) }) });
      });
      // sync set up (a pairing code entered) and, once, what this device holds before it first syncs
      await c.addInitScript(([plant]) => {
        if (!localStorage.getItem('isx.sync.cfg')) localStorage.setItem('isx.sync.cfg', JSON.stringify({ token: 't', gist: 'g1', pass: 'pw' }));
        if (plant && !localStorage.getItem('test.planted')) { for (const k in plant) localStorage.setItem(k, JSON.stringify(plant[k])); localStorage.setItem('test.planted', '1') }
      }, [plant || null]);
      const p = await c.newPage();
      p.on('pageerror', e => errs.push(`${name}: ${e.message}`));
      return p;
    };
    try { await fn(device, GIST); passed++; console.log('PASS ' + name); }
    catch (e) { failed++; console.log('FAIL ' + name + '\n  ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n  ')); }
    for (const c of ctxs) await c.close();
  };
  // REWIRE's data as a device holds it: its habits to break (with their swaps), its good habits, how many log entries
  const rewire = p => { const f = p.frames().find(f => /\/rewire\//.test(f.url())) || p.mainFrame();
    return f.evaluate(() => { const s = JSON.parse(localStorage.getItem('isx.rewire.v1') || '{}');
      return { bad: (s.bad || []).map(b => `${b.name} (${(b.reps || []).length} swaps)`), good: (s.good || []).map(g => g.name), log: (s.log || []).length, ids: (s.log || []).map(e => e.id) } }) };
  const openRewire = async p => { await p.goto(BASE + 'rewire/'); await p.waitForTimeout(5000) };
  const own = { 'isx.rewire.v1': { bad: [{ id: 'own1', name: 'Doomscrolling', why: '', cost: '', unit: '$', goal: 30, start: Date.parse('2026-11-20T09:00:00'), reps: [] }], good: [], log: [] } };

  await check('Sample data from TODAY replaces your own habit on every device: no copy of the old one comes back', async device => {
    const phone = await device(own); await openRewire(phone);
    assert.deepEqual((await rewire(phone)).bad, ['Doomscrolling (0 swaps)'], 'your own habit, synced');
    const mac = await device(); await openRewire(mac);
    assert.deepEqual((await rewire(mac)).bad, ['Doomscrolling (0 swaps)'], 'the other device has it');
    await phone.goto(BASE + 'ISIONXXX/#today'); await phone.waitForTimeout(2500);
    await phone.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close()));
    await phone.click('#today [data-tset]'); await phone.waitForTimeout(400); await phone.click('dialog.tsd [data-ts=sample]'); await phone.waitForTimeout(400);
    await phone.click('dialog.ui-cf:not(.tsd) [data-cf=yes]');
    await phone.waitForFunction(() => /Sample data loaded/.test(document.querySelector('.ui-toast')?.textContent || ''), null, { timeout: 60000 });
    await phone.waitForTimeout(8000);   // each app's save syncs 2.5 s later
    await openRewire(phone);
    const a = await rewire(phone);
    assert.deepEqual(a.bad, ['Doomscrolling (3 swaps)'], 'the phone has the sample\'s habit alone');
    assert.equal(a.good.length, 6, 'and its six good habits');
    await openRewire(mac);
    const b = await rewire(mac);
    assert.deepEqual([b.bad, b.good, b.log], [a.bad, a.good, a.log], 'the other device ends the same, with the old habit gone');
  });

  await check('A device joining keeps the gist\'s good habits: the empty list it starts with doesn\'t wipe them anywhere', async device => {
    // the phone has habits to break, swaps and good habits (REWIRE's sample), synced
    const phone = await device(); await phone.goto(BASE + 'rewire/'); await phone.waitForTimeout(1200);
    await phone.evaluate(() => { sample(); save() }); await phone.waitForTimeout(6000);
    const a = await rewire(phone);
    assert.equal(a.good.length, 6);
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

  await check('no browser JavaScript errors', async () => { assert.deepEqual(errs, []) });
  await browser.close(); server.close();
  console.log(`\n${failed ? `FAIL: ${failed} sync check${failed === 1 ? '' : 's'} failed` : `PASS: ${passed} sync checks`}`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1) });
