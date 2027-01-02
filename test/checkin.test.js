'use strict';

// Tests for TODAY's sleep: the Sleep card, the night screen (check-out) and the wake screen (check-in) (index.html,
// isx.checkin.v1). Run with: SITE=… node checkin.test.js (CHROME=… for a specific browser). The page's clock is set by
// the test, so evenings, mornings and the hour after midnight are the same on every run.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const SITE = path.resolve(process.env.SITE || path.join(__dirname, '../..'));
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.png': 'image/png' };
const KEY = 'isx.checkin.v1';
const ms = s => new Date(s).getTime();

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
  const BASE = `http://127.0.0.1:${server.address().port}/ISIONXXX/`;
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  let failed = 0, passed = 0;
  const errs = [];
  // a check still waiting after four minutes (on a question nobody answers, say) fails: it held the whole run up to its
  // time limit, without a word of which one it was
  const ended = f => { let t; return Promise.race([f, new Promise((_, no) => { t = setTimeout(() => no(new Error('still waiting after 4 minutes')), 24e4) })]).finally(() => clearTimeout(t)) };
  // PART=2/4: every fourth check from the second on, so that all.sh can run the four parts at once
  const [PART, PARTS] = (process.env.PART || '1/1').split('/').map(Number); let nth = 0;
  const check = async (name, fn) => {
    if (nth++ % PARTS !== PART - 1) return;
    // American English whatever the machine's language: GitHub's isn't, and weights came out in kg there
    const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await ctx.route(/cdnjs|jsdelivr|youtube|ytimg|fonts\.g|gstatic/, r => r.abort());
    const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(`${name}: ${e.message}`));
    try { await ended(fn(p)); passed++; console.log('PASS ' + name); }
    catch (e) { failed++; console.log('FAIL ' + name + '\n  ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n  ')); }
    await ctx.close();
  };
  // the list look() gives once ok() has held for 0.4 s, or after 6 s whatever it is: a header button fading in or out
  // can take longer than any fixed wait on a busy machine
  const settled = async (p, look, ok) => {
    let got, since = 0;
    for (const end = Date.now() + 6000; Date.now() < end; await p.waitForTimeout(50)) {
      got = await look();
      if (!ok(got)) since = 0; else if (!since) since = Date.now(); else if (Date.now() - since >= 400) return got;
    }
    return ok(got) ? ['never still', ...got] : got;
  };
  // what look() gives once ok() holds, or after 6 s whatever it is: how soon a page shows what a tap did depends on the machine
  const until = async (p, look, ok, ms = 6000) => { let s; for (const end = Date.now() + ms; !ok(s = await look()) && Date.now() < end;) await p.waitForTimeout(50); return s };
  // JOURNAL draws the sample's pictures after the rest and then the page again, which takes a row from under a finger
  const pictured = async (p, name) => { if (name === 'JOURNAL') await p.waitForFunction(() => S.trades.some(t => t.pics?.length), null, { timeout: 20000 }) };
  // TODAY opened and drawn. Its script runs once the database is read, which on a busy machine is after the page's load event
  const today = async p => { await p.goto(BASE + '#today'); await p.waitForFunction(() => typeof drawToday === 'function'); await p.evaluate(() => drawToday()) };
  // open TODAY at a given local time, with these check-ins saved before the page's own scripts run
  const open = async (p, time, store) => {
    await p.clock.install({ time: new Date(time) });
    if (store) await p.addInitScript(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(store)]);
    await today(p);
    await p.waitForTimeout(400);
  };
  const at = async (p, time) => { await p.clock.setSystemTime(new Date(time)); await p.evaluate(() => drawToday()); await p.waitForTimeout(300); };
  const store = p => p.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null'), KEY);
  const card = p => p.evaluate(() => document.querySelector('#today .slpc')?.textContent.replace(/\s+/g, ' ').trim() || '');
  const tap = async (p, sel) => { await p.click(sel); await p.waitForTimeout(350); };
  // press a button that closes JOURNAL's sheet, and wait until the sheet says so. That comes a frame after it's gone, and
  // a picture sheet already open by then takes it for its own close: a tap can't be that quick, a test can
  const shut = async (p, sel) => { await p.evaluate(() => { window.__shut = new Promise(r => dlg.addEventListener('close', () => r(), { once: true })) }); await p.click(sel); await p.evaluate(() => window.__shut) };
  // a sheet closes at once, but a copy of it plays the closing for 0.3 s (.ui-ghost, ui.js): that one is never the sheet
  const screen = p => p.evaluate(() => { const d = document.querySelector('dialog.slp[open]:not(.ui-ghost)'); return d ? (d.classList.contains('slp-night') ? 'night' : 'wake') : null });

  await check('evening: Check out saves the bedtime in one tap and opens the night screen; the day\'s rating and Still up', async p => {
    await open(p, '2026-11-25T22:45:00');
    assert.ok(await p.$('#today .slpc [data-ci=out]'), 'Check out shows on the Sleep card at 10:45 PM');
    await tap(p, '#today [data-ci=out]');
    assert.equal(await screen(p), 'night');
    let s = await store(p);
    assert.equal(s.outs.length, 1); assert.equal(s.outs[0].night, '2026-11-25'); assert.equal(s.outs[0].id, 'co-2026-11-25'); assert.ok(Math.abs(s.outs[0].at - ms('2026-11-25T22:45:00')) < 60e3, 'bedtime is now');
    assert.match(await p.textContent('dialog.slp .slp-clock'), /10:45\s*PM/);
    const r = await p.$$('dialog.slp [role=radio]'); assert.equal(r.length, 5); await r[3].click(); await p.waitForTimeout(200);
    assert.equal((await store(p)).outs[0].day, 4, 'the day\'s rating is saved as you pick it');
    await tap(p, 'dialog.slp [data-slp=close]');
    assert.equal(await screen(p), null);
    assert.match(await card(p), /Sleeping since 10:45 PM/);
    await at(p, '2026-11-25T23:30:00'); await tap(p, '#today [data-ci=still]');
    s = await store(p);
    assert.equal(s.outs.length, 1, 'Still up moves the same night instead of adding one');
    assert.ok(Math.abs(s.outs[0].at - ms('2026-11-25T23:30:00')) < 60e3, 'bedtime moved to now'); assert.equal(s.outs[0].day, 4, 'and keeps the rating');
  });

  await check('Not yet on the night screen takes the check-out back (with Undo)', async p => {
    await open(p, '2026-11-25T22:45:00', { log: [], outs: [] });
    await tap(p, '#today [data-ci=out]');
    await tap(p, 'dialog.slp [data-slp=unout]');
    assert.equal((await store(p)).outs.length, 0);
    assert.ok(await p.$('#today [data-ci=out]'), 'Check out is back');
    await tap(p, '.ui-undo-b');
    assert.equal((await store(p)).outs.length, 1, 'Undo puts it back');
  });

  await check('morning after a check-out: the wake screen opens by itself, sleep from bedtime to now; a changed wake time counts', async p => {
    await open(p, '2026-11-26T07:10:00', { log: [], outs: [{ id: 'co-2026-11-25', night: '2026-11-25', at: ms('2026-11-25T23:30:00'), day: 4 }] });
    assert.equal(await screen(p), 'wake', 'opened by itself');
    const f = () => p.evaluate(() => ({ dur: document.querySelector('dialog.slp .slp-dur')?.textContent, bed: document.querySelector('[data-ci-t=bed]')?.value, wake: document.querySelector('[data-ci-t=wake]')?.value }));
    assert.deepEqual(await f(), { dur: '7 h 40 m', bed: '23:30', wake: '07:10' });
    await p.fill('[data-ci-t=wake]', '06:50'); await p.waitForTimeout(100);
    assert.equal((await f()).dur, '7 h 20 m');
    assert.match(await p.textContent('dialog.slp .slp-t-wake b'), /6:50\s*AM/);
    await tap(p, 'dialog.slp [data-slp=save]');
    assert.equal(await screen(p), null, 'Start my day closes it');
    const e = (await store(p)).log.find(x => x.day === '2026-11-26');
    assert.ok(e, 'saved');
    assert.equal(e.sleep, 7.3); assert.equal(e.bed, ms('2026-11-25T23:30:00')); assert.equal(e.wake, ms('2026-11-26T06:50:00'));
    // the shape every app that reads check-ins relies on
    for (const k of ['id', 'day', 'at', 'sleep', 'q', 'energy', 'w', 'u']) assert.ok(k in e, 'has ' + k);
    assert.match(await card(p), /7 h 20 m.*11:30 PM → 6:50 AM/);
    // only once a day: TODAY drawing again doesn't open it again (and it's saved anyway)
    await at(p, '2026-11-26T07:20:00'); assert.equal(await screen(p), null);
  });

  await check('without a check-out: Check in opens the wake screen with your usual bedtime, marked as a guess', async p => {
    const L = ['2026-11-22', '2026-11-23', '2026-11-24'].map(d => ({ id: 'ci-' + d, day: d, at: 0, sleep: 7.5, q: 3, energy: 3, w: null, u: 'lb',
      bed: ms(`${d}T00:00:00`) - 30 * 60e3, wake: ms(`${d}T07:00:00`) }));
    await open(p, '2026-11-26T07:10:00', { log: L, outs: [] });
    assert.equal(await screen(p), null, 'no check-out, so it waits to be asked');
    await tap(p, '#today [data-ci=wake]');
    assert.equal(await screen(p), 'wake');
    assert.equal(await p.inputValue('[data-ci-t=bed]'), '23:30', 'the usual bedtime');
    assert.match(await p.textContent('dialog.slp .slp-rv'), /bedtime guessed/);
  });

  await check('a bedtime after the wake time is refused, with nothing saved', async p => {
    await open(p, '2026-11-26T07:10:00', { log: [], outs: [{ id: 'co-2026-11-25', night: '2026-11-25', at: ms('2026-11-25T23:30:00') }] });
    await p.fill('[data-ci-t=bed]', '08:00'); await p.waitForTimeout(100);
    assert.equal(await p.textContent('dialog.slp .slp-dur'), 'Check the times');
    await tap(p, 'dialog.slp [data-slp=save]');
    assert.equal((await store(p)).log.length, 0);
    assert.equal(await screen(p), 'wake', 'the screen stays open to fix it');
  });

  await check('Clear on a saved check-in deletes it and Undo restores it', async p => {
    const e = { id: 'ci-2026-11-26', day: '2026-11-26', at: ms('2026-11-26T07:15:00'), sleep: 7.5, q: 4, energy: 4, w: 180, u: 'lb', bed: ms('2026-11-25T23:45:00'), wake: ms('2026-11-26T07:15:00') };
    await open(p, '2026-11-26T09:00:00', { log: [e] });
    await tap(p, '#today [data-ci=edit]');
    assert.equal(await screen(p), 'wake');
    await tap(p, 'dialog.slp [data-slp=clear]');
    assert.equal((await store(p)).log.length, 0, 'deleted');
    assert.ok(await p.$('#today [data-ci=wake]'), 'the card asks again');
    await tap(p, '.ui-undo-b');
    assert.deepEqual((await store(p)).log, [e], 'Undo puts it back as it was');
  });

  await check('after midnight a check-out belongs to the night before', async p => {
    await open(p, '2026-11-27T00:40:00', { log: [], outs: [] });
    await tap(p, '#today [data-ci=out]');
    assert.equal((await store(p)).outs[0].night, '2026-11-26');
    await tap(p, 'dialog.slp [data-slp=close]');
    await tap(p, '#today [data-ci=unout]');
    assert.equal((await store(p)).outs.length, 0, 'the card\'s Undo clears it');
  });

  // four ways the sleep screens failed (ARCHITECTURE.md 2q, Later), each walked on the clock
  const wakeF = p => p.evaluate(() => { const d = document.querySelector('dialog.slp[open]:not(.ui-ghost)');
    return d && { dur: d.querySelector('.slp-dur').textContent, sub: d.querySelector('.slp-rv span').textContent, bed: d.querySelector('[data-ci-t=bed]').value,
      wake: d.querySelector('[data-ci-t=wake]').value, day: d.querySelector('.slp-k').textContent, text: d.textContent.replace(/\s+/g, ' ') } });
  // three mornings: in bed by 11:30 PM, up at 6:40 AM
  const U = ['2026-11-22', '2026-11-23', '2026-11-24'].map(d => ({ id: 'ci-' + d, day: d, at: ms(`${d}T06:40:00`), sleep: 7.2, q: 3, energy: 3, w: null, u: 'lb',
    bed: ms(`${d}T00:00:00`) - 30 * 60e3, wake: ms(`${d}T06:40:00`) }));

  await check('Good night left open overnight gives way to the wake screen in the morning, once TODAY shows again', async p => {
    await open(p, '2026-11-25T22:45:00', { log: [], outs: [] });
    await tap(p, '#today [data-ci=out]');
    assert.equal(await screen(p), 'night');
    const back = async t => { await p.clock.setSystemTime(new Date(t)); await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(500) };
    await back('2026-11-26T03:00:00');
    assert.equal(await screen(p), 'night', 'at 3 AM it is still the night');
    await back('2026-11-26T07:05:00');
    assert.equal(await screen(p), 'wake', 'the morning: the check-in, not Good night');
    assert.equal(await p.evaluate(() => document.querySelectorAll('dialog.slp[open]:not(.ui-ghost)').length), 1, 'one screen open');
    assert.equal((await wakeF(p)).dur, '8 h 20 m');
  });

  await check('a late check-in (2:30 PM after a check-out) starts from your usual wake time, marked as a guess; a picked one counts', async p => {
    await open(p, '2026-11-26T14:30:00', { log: U, outs: [{ id: 'co-2026-11-25', night: '2026-11-25', at: ms('2026-11-25T22:30:00'), day: null }] });
    assert.equal(await screen(p), null, 'past 2 PM it waits to be asked');
    await tap(p, '#today [data-ci=wake]');
    let f = await wakeF(p);
    assert.deepEqual([f.dur, f.sub, f.bed, f.wake], ['8 h 10 m', 'wake time guessed', '22:30', '06:40'], 'not 16 h: bed 10:30 PM to your usual 6:40 AM');
    assert.match(f.text, /A late check-in, so this is your usual wake time/);
    await p.fill('[data-ci-t=wake]', '07:00'); await p.waitForTimeout(100);
    f = await wakeF(p);
    assert.deepEqual([f.dur, f.sub], ['8 h 30 m', 'of 8 h'], 'a picked wake time is no longer a guess');
    await tap(p, 'dialog.slp [data-slp=save]');
    const e = (await store(p)).log.find(x => x.day === '2026-11-26');
    assert.deepEqual([e.bed, e.wake, e.sleep], [ms('2026-11-25T22:30:00'), ms('2026-11-26T07:00:00'), 8.5]);
  });

  await check('without a check-out, Check in at 4 PM and Add at 9 PM start from your usual times, both marked; never "Invalid Date"', async p => {
    await open(p, '2026-11-26T16:00:00', { log: U, outs: [] });
    await tap(p, '#today [data-ci=wake]');
    let f = await wakeF(p);
    assert.deepEqual([f.dur, f.sub, f.bed, f.wake], ['7 h 10 m', 'times guessed', '23:30', '06:40']);
    assert.match(f.text, /these are your usual times/);
    assert.doesNotMatch(f.text, /Invalid/);
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    await at(p, '2026-11-26T21:00:00');
    assert.match(await card(p), /No check-in this morning/);
    await tap(p, '#today [data-ci=wake]');
    f = await wakeF(p);
    assert.deepEqual([f.dur, f.bed, f.wake], ['7 h 10 m', '23:30', '06:40'], 'Add in the evening: the same night, not 21 h');
    await tap(p, 'dialog.slp [data-slp=save]');
    const e = (await store(p)).log.find(x => x.day === '2026-11-26');
    assert.deepEqual([e.bed, e.wake, e.sleep], [ms('2026-11-25T23:30:00'), ms('2026-11-26T06:40:00'), 7.2]);
  });

  await check("after midnight the Sleep card is still on the day: this morning's check-in shows and a tap edits it", async p => {
    const e = { id: 'ci-2026-11-26', day: '2026-11-26', at: ms('2026-11-26T07:10:00'), sleep: 7.2, q: 4, energy: 4, w: null, u: 'lb', bed: ms('2026-11-25T23:58:00'), wake: ms('2026-11-26T07:10:00') };
    await open(p, '2026-11-27T00:30:00', { log: [e], outs: [] });
    assert.match(await card(p), /✓ Checked in.*7 h 12 m.*Check out/, 'not "No check-in this morning"');
    assert.equal(await p.$('#today [data-ci=wake]'), null, 'nothing to add');
    await tap(p, '#today [data-ci=edit]');
    const f = await wakeF(p);
    assert.deepEqual([f.day, f.bed, f.wake], ['Thursday, November 26', '23:58', '07:10'], "that morning's check-in");
  });

  await check('after midnight Add saves the day that is ending, from your usual times, and the coming morning still asks', async p => {
    await open(p, '2026-11-27T00:30:00', { log: U, outs: [] });
    assert.match(await card(p), /No check-in this morning/);
    await tap(p, '#today [data-ci=wake]');
    const f = await wakeF(p);
    assert.deepEqual([f.day, f.dur, f.bed, f.wake], ['Thursday, November 26', '7 h 10 m', '23:30', '06:40'], 'not a half-hour night for November 27');
    await tap(p, 'dialog.slp [data-slp=save]');
    const L = (await store(p)).log;
    assert.deepEqual(L.map(x => x.day).filter(d => d > '2026-11-24'), ['2026-11-26']);
    await at(p, '2026-11-27T07:30:00');
    assert.match(await card(p), /How did you sleep\?/, 'the morning of the 27th is still to check in');
  });

  await check('the wake screen is dark in the light appearance, fits a phone in Safari (390 × 664) whole, and on a shorter screen Start my day stays on it', async p => {
    await open(p, '2026-11-26T07:10:00', { log: [], outs: [{ id: 'co-2026-11-25', night: '2026-11-25', at: ms('2026-11-25T23:30:00'), day: null }] });
    assert.equal(await screen(p), 'wake');
    // the night sky, not the glass every other sheet wears (white glass under white text in the light appearance)
    const look = await p.evaluate(() => { const c = getComputedStyle(document.querySelector('dialog.slp[open]')); return { img: c.backgroundImage, blur: c.backdropFilter } });
    assert.match(look.img, /^radial-gradient/, 'its own background'); assert.equal(look.blur, 'none');
    // and its ratings in the dark appearance's colours: a number not picked is light on the dark track
    // a computed colour as 0-255 channels, whether the browser writes rgb(…) or, for a color-mix(), color(srgb …)
    const rgb = c => { const m = c.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/); return m ? m.slice(1, 4).map(v => Math.round(v * 255)) : c.match(/[\d.]+/g).slice(0, 3).map(Number) };
    const num = rgb(await p.evaluate(() => getComputedStyle(document.querySelector('dialog.slp [data-name=ci-q] [aria-checked=false]')).color));
    assert.ok(num.every(v => v > 200), `a number not picked is light (${num})`);
    const field = rgb(await p.evaluate(() => getComputedStyle(document.querySelector('#slpw')).backgroundColor));
    assert.ok(field.every(v => v < 80), `the weight field is dark under its white text (${field})`);
    for (const [w, h, whole] of [[390, 664, true], [375, 667, true], [375, 553, false]]) {
      await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(500);
      const r = await p.evaluate(() => { const d = document.querySelector('dialog.slp[open]'); return { over: d.scrollHeight - d.clientHeight, go: Math.round(d.querySelector('.slp-go').getBoundingClientRect().bottom) } });
      assert.ok(r.go <= h, `${w} × ${h}: Start my day ends at ${r.go}, past the screen`);
      if (whole) assert.ok(r.over <= 1, `${w} × ${h}: ${r.over} px to scroll`);
    }
  });

  // TODAY's Settings (the ··· in the header): its own data, the check-ins, can be backed up, restored and deleted
  const L3 = ['2026-11-23', '2026-11-24', '2026-11-25'].map(d => ({ id: 'ci-' + d, day: d, at: ms(`${d}T07:00:00`), sleep: 7.5, q: 4, energy: 4, w: null, u: 'lb',
    bed: ms(`${d}T00:00:00`) - 30 * 60e3, wake: ms(`${d}T07:00:00`) }));
  const O2 = [{ id: 'co-2026-11-24', night: '2026-11-24', at: ms('2026-11-24T23:30:00'), day: 4 }, { id: 'co-2026-11-25', night: '2026-11-25', at: ms('2026-11-25T23:30:00'), day: 3 }];

  await check('Settings › Clear all deletes every check-in and check-out after asking; Cancel keeps them, Undo brings them back', async p => {
    await open(p, '2026-11-26T15:00:00', { log: L3, outs: O2 });   // after 2 PM: the wake screen doesn't open by itself
    await tap(p, '#today [data-tset]');
    assert.match(await p.textContent('dialog.tsd'), /3 check-ins and 2 check-outs on this device/);
    await tap(p, 'dialog.tsd [data-ts=clear]');
    assert.match(await p.textContent('dialog.ui-cf:not(.tsd)'), /Delete all check-ins\?.*3 check-ins and 2 check-outs are deleted/s);
    await tap(p, 'dialog.ui-cf:not(.tsd) [data-cf=no]');
    assert.equal((await store(p)).log.length, 3, 'Cancel deletes nothing');
    await tap(p, 'dialog.tsd [data-ts=clear]');
    await tap(p, 'dialog.ui-cf:not(.tsd) [data-cf=yes]');
    let s = await store(p);
    assert.deepEqual([s.log.length, s.outs.length], [0, 0], 'everything gone');
    assert.equal(await p.$('dialog.tsd[open]:not(.ui-ghost)'), null, 'Settings closes');
    await tap(p, '.ui-undo-b');
    s = await store(p);
    assert.deepEqual(s.log.map(e => e.id), L3.map(e => e.id), 'Undo puts the check-ins back');
    assert.deepEqual(s.outs.map(o => o.id), O2.map(o => o.id), 'and the check-outs');
  });

  await check('Settings › Sample data: one ask, then every app loads its year; LEARN with progress asks nothing more; TODAY gets a year of sleep', async p => {
    // three mornings and two nights of your own, saved to the millisecond of the tap as the app does
    await open(p, '2026-11-26T15:00:00', { log: L3.map(e => ({ ...e, at: e.at + 21345 })), outs: O2.map(o => ({ ...o, at: o.at + 4321 })) });
    // LEARN with progress in it asks before its own sample replaces it: from TODAY, which has asked already, it mustn't
    await p.evaluate(() => localStorage.setItem('xl.progress.v1', JSON.stringify({ sql1: { att: 1, hint: 0, rev: 0, done: true, first: true, xp: 10, date: '2026-11-20' } })));
    await tap(p, '#today [data-tset]');
    await tap(p, 'dialog.tsd [data-ts=sample]');
    assert.match(await p.textContent('dialog.ui-cf:not(.tsd)'), /Load sample data in every app\?.*TODAY a year of sleep check-ins and check-outs, in place of what's there now/s);
    await tap(p, 'dialog.ui-cf:not(.tsd) [data-cf=yes]');
    await p.waitForFunction(() => /Sample data loaded/.test(document.querySelector('.ui-toast')?.textContent || ''), null, { timeout: 45000 });
    const r = await p.evaluate(() => {
      const n = k => { try { const v = JSON.parse(localStorage.getItem(k)); return (Array.isArray(v) ? v : v.log || v.trades || []).length } catch (e) { return 0 } };
      return { toast: document.querySelector('.ui-toast').textContent, mind: n('isx.mind.v1'), training: n('isx.training.v1'), journal: n('isx.journal.v1'), rewire: n('isx.rewire.v1'), nutrition: n('nj.meals.v1'), learn: n('xl.sessions.v1'),
        asked: [...document.querySelectorAll('iframe')].some(f => { try { return !!f.contentDocument.querySelector('dialog.ui-cf[open]') } catch (e) { return false } }) };
    });
    assert.equal(r.toast, 'Sample data loaded in all six apps');
    for (const k of ['mind', 'training', 'journal', 'rewire', 'nutrition', 'learn']) assert.ok(r[k] > 50, `${k} has its year of sample (${r[k]} rows)`);
    assert.equal(r.asked, false, 'no app asks again in its frame');
    // TODAY's own: a year of mornings and nights in place of the three planted ones, every record whole (UI.checkins
    // keeps them all), today's check-in there (its 6:35 AM wake is past) and last night's check-out
    const s = await store(p), c = await p.evaluate(() => UI.checkins());
    assert.ok(s.log.length > 300 && s.outs.length > 250, `a year of check-ins and check-outs (${s.log.length}, ${s.outs.length})`);
    assert.equal(c.log.length, s.log.length, 'every check-in reads back');
    assert.equal(c.outs.length, s.outs.length, 'every check-out reads back');
    assert.ok(c.log.every(e => e.bed && e.wake && e.q && e.energy && e.u), 'each with its times, quality, energy and unit');
    assert.ok(!s.log.some(e => e.at === ms('2026-11-23T07:00:00') + 21345), 'the planted check-ins are replaced');
    assert.ok(c.log.some(e => e.day === '2026-11-26') && c.outs.some(o => o.night === '2026-11-25'), 'today\'s check-in and last night\'s check-out');
    await p.evaluate(() => drawToday());
    assert.ok((await p.$$('#today .ring')).length >= 5, 'TODAY draws a ring for each app');
    assert.match(await card(p), /Checked in/, 'the Sleep card shows last night');
    const ins = await p.$$eval('#today .ins .in1', e => e.map(x => x.textContent).join(' | '));
    assert.match(ins, /after 7\+ h of sleep|energy/i, 'the insights read the sleep: ' + ins);
  });

  // an app's frame keeps the code it loaded, so after an update it can still be the version from before it answered
  // TODAY: here JOURNAL's page as it is, with its answer taken out (and its policy, whose fingerprint that changes)
  const journalOld = async () => {
    const real = await fs.readFile(path.join(SITE, 'JOURNAL/index.html'), 'utf8');
    const old = real.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '').replace("e.data.isx==='sample'", "e.data.isx==='sample-old'");
    assert.ok(!old.includes("isx==='sample'") && old !== real, "JOURNAL's answer to TODAY is where this test takes it out");
    return old;
  };
  const sampleAll = async p => { await tap(p, '#today [data-tset]'); await tap(p, 'dialog.tsd [data-ts=sample]'); await p.click('dialog.ui-cf:not(.tsd) [data-cf=yes]'); };
  const toast = p => p.evaluate(() => document.querySelector('.ui-toast')?.textContent || '');

  await check('Settings › Sample data: an app still on its previous version (it doesn\'t answer) reloads once onto its new one and loads its year', async p => {
    const old = await journalOld();
    let loads = 0;
    await p.route(/\/JOURNAL\/(index\.html)?$/, r => r.request().resourceType() === 'document' && loads++ === 0 ? r.fulfill({ status: 200, contentType: 'text/html', body: old }) : r.continue());
    await open(p, '2026-11-26T15:00:00');
    await p.evaluate(() => show('journal')); await p.waitForTimeout(1500); await p.evaluate(() => show('today'));   // opened before, as on a phone in use
    await sampleAll(p);
    await p.waitForFunction(() => /Sample data loaded/.test(document.querySelector('.ui-toast')?.textContent || ''), null, { timeout: 30000 });
    assert.equal(await toast(p), 'Sample data loaded in all six apps');
    assert.equal(loads, 2, 'JOURNAL reloads once, not again');
    assert.ok(await p.evaluate(() => JSON.parse(localStorage.getItem('isx.journal.v1')).trades.length) > 50, 'JOURNAL has its year of trades');
  });

  await check('Settings › Sample data: an app that never answers (still the old version after its reload) is named, to reopen', async p => {
    const old = await journalOld();
    let loads = 0;
    await p.route(/\/JOURNAL\/(index\.html)?$/, r => r.request().resourceType() === 'document' && ++loads ? r.fulfill({ status: 200, contentType: 'text/html', body: old }) : r.continue());
    await open(p, '2026-11-26T15:00:00');
    await sampleAll(p);
    await p.waitForFunction(() => document.getElementById('f-journal')?.dataset.ready && document.querySelectorAll('iframe').length >= 6, null, { timeout: 20000 });
    // the first ask, its 6 s, the one reload
    assert.equal(await until(p, async () => loads, n => n > 1, 30000), 2, 'JOURNAL reloads once'); await p.waitForTimeout(1500);
    await p.clock.fastForward('00:40');   // TODAY stops waiting after 40 s
    await p.waitForFunction(() => /Sample data loaded/.test(document.querySelector('.ui-toast')?.textContent || ''), null, { timeout: 20000 });
    assert.equal(await toast(p), 'Sample data loaded, except in Journal: reopen the app and try again');
    assert.equal(loads, 2, 'and not again');
  });

  // ---- the hero at the weekend (index.html heroHTML, planHTML, tJournal, weekHTML; ARCHITECTURE.md 2x) ----
  // an app's page that stays blank, so its own loader never rewrites the records a test plants
  const blank = (p, re) => p.route(re, r => r.request().resourceType() === 'document' ? r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>-</title>' }) : r.continue());

  // where each app lives, and how its own Load sample makes its year; when: the times of what it made
  const YEAR = {
    JOURNAL: ['JOURNAL', 'S.trades=[];S.notes={};sample()', 'S.trades.map(t=>t.close)'], MIND: ['MEDITATE', 'S.log=[];S.notes={};sample()', 'S.log.map(e=>e.at)'],
    TRAINING: ['TRAINING', 'S.log=[];S.notes={};sample()', 'S.log.map(e=>e.at)'], NUTRITION: ['nutrition', 'meals=[];demoData()', 'meals.map(m=>+new Date(m.time))'],
    LEARN: ['data-analytics', 'sample(true)', 'sessions.map(s=>+new Date(s.time))'], REWIRE: ['rewire', 'S.log=[];S.notes={};sample()', 'S.log.map(e=>e.at)'], TODAY: ['ISIONXXX', 'ciSample()', 'ciStore().log.map(e=>e.at)'] };
  const goApp = async (p, dir) => { await p.goto(BASE.replace(/ISIONXXX\/$/, dir + '/')); await p.waitForFunction(() => typeof ciSample === 'function' || typeof demoData === 'function' || typeof sample === 'function'); await p.waitForTimeout(400); };

  await check('Sample data runs to today in every app: in Christmas week every Today and Week has a figure (JOURNAL, TRAINING and LEARN had none)', async p => {
    await open(p, '2026-12-29T14:00:00'); await sampleAll(p);
    await p.waitForFunction(() => /Sample data loaded/.test(document.querySelector('.ui-toast')?.textContent || ''), null, { timeout: 45000 });
    assert.equal(await toast(p), 'Sample data loaded in all six apps'); assert.match(await card(p), /Checked in/, 'last night\'s sleep too');
    for (const dir of ['JOURNAL', 'MEDITATE', 'TRAINING', 'nutrition', 'data-analytics', 'rewire']) {
      await goApp(p, dir); await p.waitForSelector('.ui-stat b');
      const t = await p.$$eval('.ui-stat', e => e.slice(0, 2).map(x => x.innerText.replace(/\s+/g, ' ').trim()));
      assert.match(t[0], /^Today \D{0,3}[1-9]/, `${dir}: ${t.join(' | ')}`); assert.match(t[1], /^Week \D{0,3}[1-9]/, `${dir}: ${t.join(' | ')}`);
    }
  });

  await check('Sample data on other days and hours: every app has something today and this week, and nothing later than now; JOURNAL\'s today is empty only when its market is shut', async p => {
    // the time, and whether JOURNAL's trading day (from 6 PM on, the next day's) is a weekend or one of the three days futures are shut
    const WHEN = [['2026-12-26T10:00:00', 1], ['2026-12-27T19:00:00', 0], ['2027-01-01T14:00:00', 1], ['2027-01-04T00:24:00', 0], ['2027-01-18T05:30:00', 0], ['2027-03-12T14:00:00', 0], ['2027-03-26T09:00:00', 1],
      ['2027-07-05T07:00:00', 0], ['2027-08-02T00:45:00', 0], ['2027-08-04T14:00:00', 0], ['2027-08-06T23:30:00', 1], ['2027-09-15T19:00:00', 0], ['2027-11-25T05:01:00', 0], ['2027-12-24T14:00:00', 1]];
    await p.clock.install({ time: new Date(WHEN[0][0]) });
    for (const [app, [dir, make, when]] of Object.entries(YEAR)) {
      await goApp(p, dir); await p.evaluate(() => { window.save = window.boot = window.render = window.samplePics = () => { } });
      for (const [time, shut] of WHEN) {
        await p.clock.setFixedTime(new Date(time));
        const r = await p.evaluate(async ([app, make, when]) => { await (0, eval)(make); const T = (0, eval)(when), now = Date.now(), D = t => app === 'JOURNAL' ? tday(t) : ymdOf(t), pad = n => String(n).padStart(2, '0');
          function ymdOf(t) { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
          const t0 = D(now), m = new Date(t0 + 'T12:00'); m.setDate(m.getDate() - (m.getDay() + 6) % 7); const mon = ymdOf(m);
          return { n: T.length, today: T.filter(t => D(t) === t0).length, week: T.filter(t => D(t) >= mon).length, later: T.filter(t => t > now).length } }, [app, make, when]);
        const at = `${app} on ${time}: ${JSON.stringify(r)}`;
        assert.ok(r.n > 200, at); assert.equal(r.later, 0, at);
        // before 5 AM it's still last night: TODAY's check-in is the morning's to make
        if (app === 'TODAY' && new Date(time).getHours() < 5) { assert.equal(r.today, 0, at); continue; }
        assert.equal(r.today > 0, !(app === 'JOURNAL' && shut), at); assert.ok(r.week > 0, at);
      }
    }
  });

  await check('Sample data loaded again days later takes the first one\'s place whole: none of its notes stay on days that are no longer theirs', async p => {
    await p.clock.install({ time: new Date('2026-12-26T10:00:00') });
    for (const app of ['JOURNAL', 'MIND', 'TRAINING', 'REWIRE']) {
      await p.clock.setSystemTime(new Date('2026-12-26T10:00:00')); await goApp(p, YEAR[app][0]);
      // as TODAY asks for it
      const ask = () => p.evaluate(() => new Promise(done => { const on = e => { if (e.data?.isx === 'sampled') { removeEventListener('message', on); done(Object.keys(S.notes).sort()) } }; addEventListener('message', on); postMessage({ isx: 'sample' }, location.origin) }));
      const first = await ask(); await p.clock.setSystemTime(new Date('2026-12-29T14:00:00')); const again = await ask();
      const alone = await p.evaluate(make => { window.save = window.boot = window.render = window.samplePics = () => { }; (0, eval)(make); return Object.keys(S.notes).sort() }, YEAR[app][1]);
      assert.ok(first.length > 3 && alone.length > 3, `${app}: ${first.length} and ${alone.length} notes`); assert.deepEqual(again, alone, `${app}: the second sample's notes alone`);
    }
  });

  await check('weekend: JOURNAL\'s ring is the week\'s review; Next up opens it, and the review closes the ring', async p => {
    await open(p, '2026-11-28T14:30:00');   // a Saturday
    // JOURNAL's own year of sample, with this week not reviewed yet
    await p.evaluate(() => show('journal'));
    const jf = await (await p.waitForSelector('#f-journal[data-ready]')).contentFrame();
    await jf.waitForFunction(() => typeof sample === 'function');
    await jf.evaluate(() => { sample(); const R = { ...S.reviews }; delete R['2026-11-23']; S.reviews = R; save(); render() });
    await p.evaluate(() => show('today')); await p.waitForTimeout(600); await p.evaluate(() => drawToday());
    await p.waitForFunction(() => document.querySelector('#today .nx')?.dataset.act === 'week', null, { timeout: 15000 });
    const hero = () => p.evaluate(() => ({ ring: document.querySelector('#today .ring[data-go=journal]')?.getAttribute('aria-label').split(',')[0],
      nx: document.querySelector('#today .nx')?.innerText.replace(/\s+/g, ' ').trim(), row: document.querySelector('#today .pl-journal button')?.dataset.act }));
    assert.deepEqual(await hero(), { ring: 'Journal: 0%', nx: 'Next up · Journal ▶ Start', row: 'week' }, 'a ring for the review, and Next up does what the plan row does');
    await tap(p, '#today .nx');
    await jf.waitForSelector('dialog[open] [data-a=wkdone]');
    assert.match(await jf.textContent('dialog[open] h3'), /^Weekly review · Nov 23/);
    await jf.click('dialog[open] [data-a=wkdone]');
    await p.evaluate(() => show('today')); await p.waitForTimeout(600); await p.evaluate(() => drawToday());
    assert.equal((await hero()).ring, 'Journal: done', 'the review closes it');
    // a weekday keeps the day's notes as JOURNAL's ring
    await at(p, '2026-11-30T14:30:00');
    assert.match((await hero()).ring, /^Journal: (0|50)%$/);
  });

  await check('Next up does what the app\'s plan row does: REWIRE with a habit and no swap says Pick a swap, not Urge', async p => {
    await p.addInitScript(() => localStorage.setItem('isx.rewire.v1', JSON.stringify({ bad: [{ id: 'b1', name: 'PMO', start: Date.parse('2026-11-01'), reps: [] }], good: [], log: [] })));
    await open(p, '2026-11-26T15:00:00');
    await p.waitForFunction(() => document.querySelector('#today .pl-rewire .pl-t')?.textContent === 'Pick a swap', null, { timeout: 15000 });
    await p.evaluate(() => drawToday());
    const r = await p.evaluate(() => ({ nx: document.querySelector('#today .nx').dataset.act, row: document.querySelector('#today .pl-rewire button').dataset.act }));
    assert.deepEqual(r, { nx: 'swap', row: 'swap' });
  });

  await check('Your week: the best day is the highest share of rings closed, then the most closed (5 of 5 beats 4 of 4)', async p => {
    await blank(p, /\/(MEDITATE|TRAINING)\/(index\.html)?$/);
    const day = (d, h) => Date.parse(`2026-11-${d}T${h}:00:00`);
    // MIND Monday to Friday; TRAINING Monday to Thursday, four workouts that hit its weekly goal, so Friday is a rest day
    const mind = { log: [23, 24, 25, 26, 27].map(d => ({ id: 'm' + d, at: day(d, '07'), kind: 'M', mins: 10 })) };
    const train = { goal: 4, log: [23, 24, 25, 26].map(d => ({ id: 't' + d, at: day(d, 18), ex: 'Squat', type: 'W', sets: 3, reps: 5, load: 100 })) };
    await p.addInitScript(([a, b]) => { localStorage.setItem('isx.mind.v1', a); localStorage.setItem('isx.training.v1', b) }, [JSON.stringify(mind), JSON.stringify(train)]);
    await open(p, '2026-11-28T15:00:00');
    assert.equal(await p.textContent('#today .yw-s'), '9 of 10 rings closed · best day Thursday (2 of 2)', 'Monday to Thursday close both, Friday its one (TRAINING rests), Saturday not yet');
  });

  await check('NUTRITION\'s ring closes on protein (within 5 g of the target, as NUTRITION says "protein done"), not on the first meal', async p => {
    await blank(p, /\/nutrition\/(index\.html)?$/);
    const meals = JSON.stringify([{ id: 'a', time: '2026-11-28T08:00:00', kind: 'quick', name: 'Eggs', kcal: 400, p: 30 }, { id: 'b', time: '2026-11-28T12:30:00', kind: 'quick', name: 'Wrap', kcal: 500, p: 30 }]);
    const day = pr => JSON.stringify({ sig: meals.length + ':0', kcal: 2000, protein: 100, days: { '2026-11-28': { kcal: 900, p: pr } } });
    await p.addInitScript(([m, d]) => { localStorage.setItem('nj.meals.v1', m); localStorage.setItem('nj.daily.v1', d) }, [meals, day(60)]);
    await open(p, '2026-11-28T13:00:00');
    const ring = () => p.evaluate(() => document.querySelector('#today .ring[data-go=nutrition]').getAttribute('aria-label').split(',')[0]);
    assert.equal(await ring(), 'Nutrition: 60%', 'two meals and 60 of 100 g protein: the ring is the protein, not done');
    await p.evaluate(d => { localStorage.setItem('nj.daily.v1', d); drawToday() }, day(96));
    assert.equal(await ring(), 'Nutrition: done', '96 of 100 g closes it');
  });

  await check('Insights: lifting the day after you hit protein compares each exercise with its usual, not a leg day with an arm day', async p => {
    await blank(p, /\/(TRAINING|nutrition)\/(index\.html)?$/);
    // every other day a workout; the day before it, NUTRITION's protein: a hit (120 g of 100) or a miss (60 g)
    const ymd = d => d.toISOString().slice(0, 10), back = i => new Date(Date.UTC(2026, 10, 28) - i * 864e5);
    const year = load => {
      const log = [], meals = [];
      for (let i = 2, k = 0; i <= 120; i += 2, k++) {
        const w = ymd(back(i)), pre = ymd(back(i + 1)), hit = k % 2 === 0, set = (ex, s, r, l) => log.push({ id: ex + w, at: Date.parse(w + 'T18:00:00'), ex, type: 'W', sets: s, reps: r, load: l });
        meals.push(['m' + pre, pre + 'T12:00:00', 'quick', 'Lunch', 900, hit ? 120 : 60, 80, 30, 8]);
        load(set, hit);
      }
      return [JSON.stringify({ goal: 4, log }), JSON.stringify({ v: 1, meals })];
    };
    const lines = async ([t, m]) => {
      await p.evaluate(([t, m]) => { localStorage.setItem('isx.training.v1', t); localStorage.setItem('nj.mealnut.v1', m); localStorage.setItem('nj.settings.v1', '{"protein":100}'); drawToday() }, [t, m]);
      return p.evaluate(() => [...document.querySelectorAll('#today .ins .in1')].map(x => x.textContent.replace(/\s+/g, ' ').replace(/\s*›$/, '').trim()));
    };
    await open(p, '2026-11-28T15:00:00');
    // a hit before every arm day and a miss before every leg day: raw volume said "83% lower the day after you hit
    // protein"; each lift against its own usual, the days are the same
    const rot = year((set, hit) => hit ? (set('Curl', 3, 10, 15), set('Pushdown', 3, 10, 20)) : (set('Squat', 5, 5, 140), set('Deadlift', 3, 5, 180)));
    assert.deepEqual((await lines(rot)).filter(t => /lift/i.test(t)), [], 'no lifting line when only the workout differs');
    // the same squat each time, heavier the day after a hit: that is worth saying
    const real = year((set, hit) => set('Squat', 5, 5, hit ? 150 : 120));
    const L = (await lines(real)).filter(t => /lift/i.test(t));
    assert.deepEqual(L, ['You lift 25% more the day after you hit your protein target than the day after you miss it, each exercise against its usual.']);
    // its days: each one against its usual, and how they're counted
    await p.click('#today .ins .in1[data-ins]'); await p.waitForTimeout(300);
    const sheet = await p.evaluate(() => document.querySelector('dialog.dd[open]').textContent.replace(/\s+/g, ' '));
    assert.match(sheet, /Day after you hit protein\s*30 days · average \+11%/);
    assert.match(sheet, /Day after you miss it\s*30 days · average −11%/);
    assert.match(sheet, /a leg day and an arm day compare fairly/);
  });

  await check('REWIRE\'s danger hour through the day: Ready, Now, then how it went (beaten, got through, slipped); TODAY says what\'s left', async p => {
    await open(p, '2026-11-28T00:30:00');
    // REWIRE's own sample (a fixed seed): breaking PMO, its danger hour 10 PM ("Late night"), the swap a Mind session,
    // and nothing logged after 12:30 AM
    await p.evaluate(() => show('rewire'));
    const rf = await (await p.waitForSelector('#f-rewire[data-ready]')).contentFrame();
    await rf.waitForFunction(() => typeof sample === 'function');
    await rf.evaluate(() => { sample(); save(); render() });
    await p.evaluate(() => show('today'));
    // the row REWIRE's plan gives for the hour (as TODAY and Up next pick it), and whether it's done
    const row = async t => { await p.clock.setSystemTime(new Date(`2026-11-28T${t}:00`));
      return rf.evaluate(() => { const h = new Date().getHours(), R = planRows(), w = x => typeof x.h0 === 'number';
        const x = R.find(r => w(r) && (r.h0 <= r.h1 ? h >= r.h0 && h < r.h1 : h >= r.h0 || h < r.h1)) || R.find(r => !w(r)); return `${x.title} | ${x.sub}${x.done ? ' ✓' : ''}` }) };
    assert.equal(await row('18:00'), 'Danger hour 10 PM | Ready: Mind session instead of PMO');
    assert.equal(await row('21:30'), 'Danger hour 10 PM | Now: Mind session instead of PMO');
    assert.equal(await row('23:30'), 'Danger hour 10 PM | Got through it: no PMO ✓', 'the hour over, no slip: through it, not Ready to midnight');
    const log = e => rf.evaluate(e => { S.log = S.log.filter(x => x.id !== 'dh'); if (e) S.log.push({ id: 'dh', b: S.bad[0].id, ...e }); save() }, e);
    await log({ t: 'slip', at: Date.parse('2026-11-28T22:20:00'), int: 6 });
    assert.equal(await row('22:40'), 'Danger hour 10 PM | Slipped at 10:20 PM · next time: Mind session');
    assert.equal(await row('23:30'), 'Danger hour 10 PM | Slipped at 10:20 PM · next time: Mind session', 'a slip is never done');
    await log({ t: 'resist', at: Date.parse('2026-11-28T22:20:00'), int: 6, mins: 5 });
    assert.equal(await row('22:40'), 'Danger hour 10 PM | Now: Mind session instead of PMO', 'an urge beaten in the hour: done once it\'s over');
    assert.equal(await row('23:30'), 'Danger hour 10 PM | Beaten: urge surfed, no PMO ✓');
    await log({ t: 'done', g: 'Mind session', at: Date.parse('2026-11-28T21:40:00') });
    assert.equal(await row('21:50'), 'Danger hour 10 PM | Beaten: Mind session instead of PMO ✓', 'the swap done: Beaten, not Now');
    assert.equal(await row('23:30'), 'Danger hour 10 PM | Beaten: Mind session instead of PMO ✓', 'and to midnight, not Ready');
    // TODAY: the plan's tick is done, REWIRE's ring isn't (good habits left): it says how many, not "Not yet"
    await rf.evaluate(() => { render(); UI.replan() }); await p.waitForTimeout(800); await p.evaluate(() => drawToday());
    const t = await p.evaluate(() => document.querySelector('#today .pl-rewire').innerText.replace(/\s+/g, ' ').trim());
    assert.match(t, /^Rewire \d+ habits? left Done: Danger hour 10 PM Beaten: Mind session instead of PMO/, t);
  });

  await check('REWIRE\'s Training session "+ Done" logs today\'s TRAINING workout like the last one of its kind; REWIRE and TODAY count it, once', async p => {
    // REWIRE with your own setup, saved when the TRAINING habit was still "Workout" (lv 2), a swap of it logged
    // yesterday; TRAINING with its year of sample, today's entries taken out
    const rw = { bad: [{ id: 'b1', name: 'PMO', why: '', cost: '', unit: '$', goal: 90, start: Date.parse('2026-11-10T09:00:00'), reps: ['Mind session', 'Study session', 'Workout'] }],
      good: [{ name: 'Mind session', target: 1, link: 'mind' }, { name: 'Study session', target: 1, link: 'study' }, { name: 'Workout', target: 1, link: 'workout' }],
      log: [{ id: 'l1', at: Date.parse('2026-11-27T08:10:00'), t: 'resist', b: 'b1', int: 3, trig: 'Phone in hand', mins: 3, g: 'Workout', note: '' }], lv: 2 };
    await p.addInitScript(r => { if (!localStorage.getItem('isx.rewire.v1')) localStorage.setItem('isx.rewire.v1', r) }, JSON.stringify(rw));
    await open(p, '2026-11-28T18:00:00');
    await p.evaluate(() => show('training'));
    const tf = await (await p.waitForSelector('#f-training[data-ready]')).contentFrame();
    await tf.waitForFunction(() => typeof sample === 'function');
    await tf.evaluate(() => { sample(); const t0 = new Date().setHours(0, 0, 0, 0); S.log = S.log.filter(e => e.at < t0); save(); render() });
    const before = await tf.evaluate(() => S.log.length);
    await p.evaluate(() => show('rewire'));
    const rf = await (await p.waitForSelector('#f-rewire[data-ready]')).contentFrame();
    // it's a Training session now, like the other two: the habit, the swap it is for PMO and yesterday's swap moved with it
    const was = await rf.evaluate(() => { const s = JSON.parse(localStorage.getItem('isx.rewire.v1')); return { good: s.good.map(g => g.name), reps: s.bad[0].reps, g: s.log[0].g, lv: s.lv } });
    assert.deepEqual(was, { good: ['Mind session', 'Study session', 'Training session'], reps: ['Mind session', 'Study session', 'Training session'], g: 'Training session', lv: 3 }, JSON.stringify(was));
    await rf.waitForSelector('#top [data-a=done][data-v="Training session"]');
    assert.equal((await rf.textContent('#top [data-a=done][data-v="Training session"]')).trim(), '+ Done');
    await rf.click('#top [data-a=done][data-v="Training session"]');
    await tf.waitForSelector('dialog[open] #ap');
    assert.equal(await p.evaluate(() => location.hash), '#training', 'it opens TRAINING');
    const sheet = (await tf.textContent('dialog[open] #ap')).replace(/\s+/g, ' ');
    assert.match(sheet, /^Push day · like /, sheet);
    assert.match(sheet, /Bench Press\s*3×5 @ [\d.]+ (lb|kg)/);   // TRAINING's unit follows the browser's language
    await tf.click('dialog[open] button.pri');
    await tf.waitForFunction(() => !document.querySelector('dialog[open]'));
    const added = await tf.evaluate(b => S.log.slice(b), before);
    assert.ok(added.length >= 5 && added.some(e => e.ex === 'Bench Press'), `the workout is in TRAINING (${added.length} entries)`);
    assert.ok(await tf.evaluate(b => S.log.slice(b).every(e => new Date(e.at).toDateString() === new Date().toDateString() && e.at <= Date.now()), before), 'logged today, by now (the page\'s clock)');
    await p.evaluate(() => show('rewire')); await p.waitForTimeout(800);
    assert.match(await rf.evaluate(() => document.querySelector('#top .nxh').innerText.replace(/\s+/g, ' ')), /Done today: Training session/, 'REWIRE ticks it');
    await p.evaluate(() => show('today')); await p.waitForTimeout(400); await p.evaluate(() => drawToday());
    assert.match(await p.getAttribute('#today .ring[data-go=training]', 'aria-label'), /^Train: done/, 'TODAY\'s Train ring closes');
    // a second time it says so and logs nothing
    await p.evaluate(() => show('training')); await tf.evaluate(() => doAct('asplanned'));
    await tf.waitForSelector('dialog[open] #ap');
    assert.match(await tf.textContent('dialog[open] #ap'), /Already trained today/);
    assert.equal(await tf.evaluate(() => S.log.length), before + added.length, 'nothing logged twice');
  });

  await check('REWIRE\'s log: on a wide screen every value sits under its heading; on a phone a row says its swap and its note', async p => {
    await open(p, '2026-11-28T18:00:00');
    await p.evaluate(() => show('rewire'));
    const rf = await (await p.waitForSelector('#f-rewire[data-ready]')).contentFrame();
    await rf.waitForFunction(() => typeof sample === 'function');
    // REWIRE's sample, and the newest entry an urge beaten with a swap and a note
    await rf.evaluate(() => { sample(); S.log.push({ id: 'lg1', at: Date.now() - 6e4, t: 'resist', b: S.bad[0].id, int: 4, trig: 'Stress', mins: 5, g: 'Study session', note: 'Took a walk to the library instead.' }); save(); render() });
    const logRow = () => rf.evaluate(() => { const c = [...document.querySelectorAll('.card')].find(c => c.querySelector('.h')?.textContent === 'Log'), t = c.querySelector('table');
      const vis = x => getComputedStyle(x).display !== 'none', L = x => Math.round(x.getBoundingClientRect().left), r = t.querySelector(':scope>tbody>tr:not(.ui-dh)');   // the first entry, under its day's header (2gg)
      return { th: [...t.tHead.rows[0].cells].filter(vis).map(L), td: [...r.cells].filter(vis).map(L), lp: r.querySelector('.lp').innerText.replace(/\s+/g, ' ').replace(/ ?· ?/g, ' · ') } });
    await p.setViewportSize({ width: 1280, height: 900 }); await rf.evaluate(() => render()); await p.waitForTimeout(300);
    const w = await logRow();
    assert.deepEqual(w.td, w.th, 'each cell starts where its heading does');
    await p.setViewportSize({ width: 402, height: 874 }); await rf.evaluate(() => render()); await p.waitForTimeout(300);
    const n = await logRow();
    assert.match(n.lp, /urge 4\/10 · Stress · swap: Study session “Took a walk to the library instead\.”/, n.lp);
    // the sample's triggers are REWIRE's own, so editing an urge keeps its trigger
    assert.deepEqual(await rf.evaluate(() => [...new Set(S.log.map(e => e.trig).filter(Boolean))].filter(x => !TRIG.includes(x))), [], 'every trigger is one REWIRE offers');
  });

  await check('JOURNAL\'s New trade on a phone: the cursor in Entry, Save on the screen, costs folded into one line; an empty app shows only its welcome card', async p => {
    const J = BASE.replace(/ISIONXXX\/$/, 'JOURNAL/');
    await p.clock.install({ time: new Date('2026-11-27T13:10:00') });
    await p.goto(J); await p.waitForFunction(() => typeof render === 'function');
    // nothing logged: the welcome card alone, no filters over a page of zeros
    const empty = await p.evaluate(() => ({ cards: [...document.querySelectorAll('#app .card')].map(c => c.querySelector('.h')?.textContent), bar: getComputedStyle(document.querySelector('.bar')).display }));
    assert.deepEqual(empty, { cards: ['No trades logged'], bar: 'none' });
    await p.evaluate(() => { sample(); render() });
    assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.bar')).display === 'none'), false, 'with trades the filters are back');
    await p.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close()));
    await p.click('.ui-hero [data-a=add]'); await p.waitForTimeout(500);
    const f = await p.evaluate(() => { const s = [...document.querySelectorAll('#tf button')].find(b => b.textContent === 'Save').getBoundingClientRect();
      return { focus: document.activeElement.name, saveOnScreen: s.bottom <= innerHeight && s.top >= 0, costs: document.querySelector('#tcs').textContent, open: document.querySelector('#tf .tcost').open } });
    assert.equal(f.focus, 'entry', 'the cursor starts in Entry');
    assert.ok(f.saveOnScreen, 'Save is on the screen without scrolling');
    assert.match(f.costs, /^\$[\d.,]+ a point · \$[\d.,]+ fees$/); assert.equal(f.open, false);
    await p.fill('#tf [name=entry]', '24800'); await p.fill('#tf [name=exit]', '24810'); await p.click('#tf button.pri');
    // the sheet closes once the trade is saved; if it doesn't, say what it says (its line above the buttons)
    await p.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 5000 }).catch(() => {});
    const t = await p.evaluate(() => { const x = S.trades.at(-1); return { e: x.entry, x: x.exit, m: x.mult > 0, open: !!document.querySelector('dialog[open]'), said: document.querySelector('#pv')?.textContent || '' } });
    assert.deepEqual({ e: t.e, x: t.x, m: t.m, open: t.open }, { e: 24800, x: 24810, m: true, open: false }, `saved with the carried-over costs: ${JSON.stringify(t)}`);
    // a market with no known $ per point: the costs line opens by itself and says what it needs
    await p.click('.ui-hero [data-a=add]'); await p.waitForTimeout(400); await p.fill('#tf [name=contract]', 'ZZZ9');
    assert.deepEqual(await p.evaluate(() => [document.querySelector('#tf .tcost').open, document.querySelector('#tcs').textContent]), [true, '$ per point needed']);
  });

  await check('NUTRITION\'s weekly review on a phone: its side margins, and protein short on most days under what to look at, not what went well; one Cook on the first screen', async p => {
    await p.clock.install({ time: new Date('2026-11-29T13:38:00') });
    await p.goto(BASE.replace(/ISIONXXX\/$/, 'nutrition/')); await p.waitForFunction(() => typeof doAct === 'function');
    await p.evaluate(() => { doAct('demo') }); await p.waitForTimeout(1500);
    await p.evaluate(() => { document.querySelectorAll('dialog[open]').forEach(d => d.close()); settings.protein = 160; doAct('week') }); await p.waitForTimeout(600);
    const r = await p.evaluate(() => { const d = document.querySelector('dialog.ui-wr[open]'), b = d.getBoundingClientRect(), cs = getComputedStyle(d);
      const out = [...d.querySelectorAll('.ui-wr-d>b,[data-wr=done]')].filter(e => e.getBoundingClientRect().right > b.right - 12).length;
      const sec = h => [...d.querySelectorAll('.ui-wr-s')].find(s => s.querySelector('h4')?.textContent === h)?.textContent || '';
      return { pad: parseFloat(cs.paddingLeft) >= 16 && parseFloat(cs.paddingRight) >= 16, out, good: /Protein/.test(sec('What went well')), look: /Short of protein on \d+ of \d+ logged days: \d+ g a day against 160 g/.test(sec('What to look at')) } });
    assert.deepEqual(r, { pad: true, out: 0, good: false, look: true });
    // one Cook on the first screen, with a bowl suggested and with the targets met: the Today card's ▶ Cook, with the
    // header's stepping aside while it's on screen and Up next without one of its own (the card's cooks the bowl it
    // suggests); scrolled past the card, the header's ▶ Cook is back. + Food is in the ··· menu. With the targets met
    // the row says it once, and no Why this? with nothing to explain
    const filled = () => p.evaluate(() => [...document.querySelectorAll('button')].filter(b => { const r = b.getBoundingClientRect(); return (b.matches('.go,.pri,.ui-primary') || /Cook/.test(b.textContent)) && r.width > 1 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(b).visibility !== 'hidden' && !b.closest('dialog:not([open]),.ui-more-pop') })
      .map(b => (b.closest('header') ? 'header ' : '') + b.textContent.trim()));
    const down = async (y, want) => { await p.evaluate(y => scrollTo(0, y), y); return settled(p, filled, x => x.join() === want) };
    const first = async () => ({ top: await down(0, '▶ Cook'), scrolled: await down(1400, 'header ▶ Cook') });
    await p.evaluate(() => { document.querySelector('dialog.ui-wr[open]')?.close(); settings.protein = 100; render() }); await p.waitForTimeout(400);
    assert.deepEqual(await first(), { top: ['▶ Cook'], scrolled: ['header ▶ Cook'] }, 'a suggestion: one Cook');
    assert.ok(await p.evaluate(() => [...document.querySelectorAll('.ui-more-pop>button')].some(b => b.textContent.trim() === '+ Food')), '+ Food is in the ··· menu');
    // the card's ▶ Cook cooks the bowl Up next suggests
    const want = await p.evaluate(() => NX.items[0]?.kind === 'bowl' ? NX.items[0].protein : null);
    if (want) { await p.click('.ui-hero .ui-primary'); await p.waitForTimeout(400); assert.equal(await p.evaluate(() => CK.protein), want, 'Cook cooks the suggested bowl'); await p.evaluate(() => closeModal()); await p.waitForTimeout(300) }
    await p.evaluate(() => { const t = { kc: 0, p: 0 }; meals.filter(m => dayOf(m) === today()).forEach(m => { const x = NM(m).t; t.kc += x.kcal || 0; t.p += x.p || 0 }); settings.kcal = Math.round(t.kc / 100) * 100; settings.protein = Math.max(10, Math.round(t.p) - 2); render() });
    await p.waitForTimeout(400);
    assert.deepEqual(await first(), { top: ['▶ Cook'], scrolled: ['header ▶ Cook'] }, 'targets met: one Cook');
    const nx = await p.evaluate(() => { const c = document.querySelector('.card.ui-nx'); return { met: /Targets met/.test(c.textContent), twice: (c.textContent.match(/Targets met/g) || []).length, why: !!c.querySelector('[data-act=next]') } });
    assert.deepEqual(nx, { met: true, twice: 1, why: false });
  });

  await check('every app\'s first screen on a phone has one main button, empty and with a year of sample data, and nothing jumps as the page scrolls past it and back; REWIRE\'s rows have an Urge of their own only with two habits to break', async p => {
    await open(p, '2026-12-02T15:00:00');
    // the filled buttons on the first screen: the header's main one steps aside while the Today card's is on screen
    // (ui.js heroCta), and the everyday ones are plain or in the ··· menu
    const main = () => p.evaluate(() => [...document.querySelectorAll('.go,.pri,.ui-primary')].filter(b => { const r = b.getBoundingClientRect(), cs = getComputedStyle(b);
      return r.width > 1 && r.bottom > 0 && r.top < innerHeight && cs.visibility !== 'hidden' && !b.closest('[hidden],dialog:not([open]),.ui-more-pop') }).map(b => b.textContent.trim()));
    const app = async a => { await p.goto(BASE.replace(/ISIONXXX\/$/, a + '/')); await p.waitForSelector('.ui-hero .ui-primary'); await p.waitForTimeout(700) };
    // nothing in them yet: the header's, and in REWIRE the card's Start (its header's Urge needs a habit). LEARN had three
    const bare = {}, gaps = {}, gap = () => p.evaluate(() => { const e = document.querySelector('#app>.empty'), n = document.querySelector('#top>.ui-nx'); return e && n ? Math.round(e.getBoundingClientRect().top - n.getBoundingClientRect().bottom) : 'one card' });
    for (const a of ['JOURNAL', 'MEDITATE', 'TRAINING', 'nutrition', 'rewire', 'data-analytics']) { await goApp(p, a); bare[a] = (await settled(p, main, x => x.length === 1)).map(b => b.replace(/^\W+/, '')); gaps[a] = await gap() }
    assert.deepEqual(['JOURNAL', 'MEDITATE', 'TRAINING'].map(a => gaps[a] >= 12 && gaps[a] <= 24), [true, true, true], 'Up next and the card under it are two cards: ' + JSON.stringify(gaps));
    assert.deepEqual(bare, { JOURNAL: ['Trade'], MEDITATE: ['Start'], TRAINING: ['Start'], nutrition: ['Cook'], rewire: ['Start'], 'data-analytics': ['Start'] }, 'one main button in each empty app');
    await today(p); await p.waitForTimeout(400); await sampleAll(p);
    await p.waitForFunction(() => /Sample data loaded/.test(document.querySelector('.ui-toast')?.textContent || ''), null, { timeout: 30000 });
    const got = {};
    await today(p); await p.waitForTimeout(700); got.TODAY = await settled(p, main, x => x.length < 2);
    // the header takes the main button over as the card's leaves the screen: while it grew in, the header broke onto a
    // second line, and the whole page went down 18 px and up again
    const still = () => p.evaluate(async () => { const c = document.querySelector('#top'), at = [], look = () => at.push(Math.round(c.getBoundingClientRect().top + scrollY)); let on = true;
      const watch = () => { look(); if (on) requestAnimationFrame(watch) }; watch(); for (const y of [500, 1200, 500, 0]) { scrollTo(0, y); await new Promise(r => setTimeout(r, 280)) } on = false; return Math.max(...at) - Math.min(...at) });
    const moved = {};
    for (const a of ['JOURNAL', 'MEDITATE', 'TRAINING', 'nutrition', 'rewire', 'data-analytics']) { await app(a); got[a] = await settled(p, main, x => x.length === 1); moved[a] = await still() }
    assert.deepEqual(Object.values(moved), [0, 0, 0, 0, 0, 0], 'the page keeps still: ' + JSON.stringify(moved));
    // TODAY's is Check in until you have (then its Next up tile, which isn't a filled button), so at most one there
    assert.deepEqual(Object.keys(got).filter(k => got[k].length > 1 || (k !== 'TODAY' && got[k].length !== 1)), [], 'one main button in each app: ' + JSON.stringify(got));
    // REWIRE breaking one habit: the card's Urge is the only one. With two, each row has a plain Urge that opens the
    // form on its habit, and the card's is still the only filled button
    const rows = () => p.evaluate(() => [...document.querySelectorAll('.nxh .trow [data-a=urge]')].map(b => ({ v: b.dataset.v, pri: b.matches('.go,.pri,.ui-primary') })));
    await app('rewire');
    assert.ok(await p.$('.nxh .trow'), 'REWIRE shows its habits under Up next');
    assert.deepEqual(await rows(), [], 'one habit to break: no Urge in its row');
    await p.evaluate(() => { S.bad.push({ ...S.bad[0], id: 'b2', name: 'Scrolling' }); save(); render() }); await p.waitForTimeout(700);
    assert.deepEqual(await rows(), [{ v: await p.evaluate(() => S.bad[0].id), pri: false }, { v: 'b2', pri: false }], 'two: a plain Urge in each row');
    assert.deepEqual((await settled(p, main, x => x.length === 1)).map(b => b.replace(/^\W+/, '')), ['Urge'], 'two: still one main button');
    await p.click('.nxh .trow [data-v=b2]'); await p.waitForTimeout(400);
    assert.equal(await p.evaluate(() => document.querySelector('#ub .on')?.dataset.b), 'b2', "a row's Urge opens the form on its habit");
  });

  await check("JOURNAL's pictures: the sample's last two weeks charted; added from a file and removed; in the log and the picture sheet; Back up JSON, Clear all, Restore; a backup's SVG refused", async p => {
    await p.clock.install({ time: new Date('2026-12-11T16:00:00') });
    await p.goto(BASE.replace(/ISIONXXX\/$/, 'JOURNAL/')); await p.waitForFunction(() => typeof sample === 'function');
    // the sample: one chart for each trade of its last ten trading days, none before; each kept as a JPEG and a thumbnail
    await p.evaluate(() => sample()); await p.waitForFunction(() => S.trades.some(t => t.pics?.length), null, { timeout: 20000 }); await p.waitForTimeout(500);
    const sm = await p.evaluate(async () => { const D = [...new Set(S.trades.map(t => tday(t.close)))].sort().slice(-10), R = await PIC.all();
      return { recent: S.trades.filter(t => D.includes(tday(t.close))).every(t => t.pics?.length === 1), older: S.trades.filter(t => !D.includes(tday(t.close))).some(t => t.pics), n: S.trades.filter(t => t.pics).length,
        stored: R.length, jpeg: R.every(r => r.full.type === 'image/jpeg' && r.thumb.type === 'image/jpeg' && r.thumb.size < r.full.size) } });
    assert.deepEqual({ ...sm, n: sm.n > 15 }, { recent: true, older: false, n: true, stored: sm.n, jpeg: true }, JSON.stringify(sm));
    // the log's newest row has its thumbnail; it opens the picture sheet with the trade above the picture
    const thumb = () => p.evaluate(() => { const i = document.querySelector('table.ui-lg tbody tr button.tpb img'); return !!i && i.src.startsWith('blob:') && i.complete && i.naturalWidth > 0 });
    await p.waitForFunction(() => document.querySelector('table.ui-lg tbody tr button.tpb img')?.complete); assert.ok(await thumb(), 'a thumbnail in the log');
    await p.click('table.ui-lg tbody tr button.tpb'); await p.waitForFunction(() => document.querySelector('dialog.pvd .pvi img')?.complete);
    const pv = await p.evaluate(() => { const t = S.trades.find(x => x.id === document.querySelector('[data-a=pedit]').dataset.v), i = document.querySelector('dialog.pvd .pvi img');
      return { w: i.naturalWidth, pnl: document.querySelector('dialog.pvd .pvh').textContent.includes(usd(net(t), 1)) } });
    assert.deepEqual(pv, { w: 1200, pnl: true });
    await p.click('dialog.pvd .pvi img'); assert.ok(await p.$('dialog.pvd .pvi.zoom'), 'a tap on the picture zooms it');
    // Edit trade from the sheet: its picture in the form; a PNG added from a file is kept as a JPEG; saved, the trade has two
    await p.click('dialog.pvd [data-a=pedit]'); await p.waitForSelector('#tf #tpics .tpt img');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mP8z8Dwn4GBgYGJAQoAAB6aAgFGHPrwAAAAAElFTkSuQmCC', 'base64');
    await p.setInputFiles('#tpics input[type=file]', { name: 'shot.png', mimeType: 'image/png', buffer: png }); await p.waitForFunction(() => document.querySelectorAll('#tpics .tpt').length === 2);
    const id = await p.evaluate(() => document.querySelector('[data-rm]') && S.trades.find(t => t.pics?.includes(document.querySelector('[data-rm]').dataset.rm)).id);
    await p.click('#tf button.pri'); await p.waitForFunction(id => !document.querySelector('dialog[open]') && S.trades.find(t => t.id === id).pics.length === 2, id);
    const two = await p.evaluate(async id => { const t = S.trades.find(x => x.id === id), r = await PIC.get(t.pics[1]); return { type: r.full.type, n: (await PIC.all()).length } }, id);
    assert.deepEqual(two, { type: 'image/jpeg', n: sm.n + 1 });
    // removed in the form and saved: gone from the trade and from the device
    await p.evaluate(id => tradeForm(S.trades.find(t => t.id === id)), id); await p.waitForSelector('#tpics .tpt:nth-child(2)');
    await p.click('#tpics .tpt:nth-child(2) [data-rm]'); await p.click('#tf button.pri'); await p.waitForFunction(id => S.trades.find(t => t.id === id).pics.length === 1, id); await p.waitForTimeout(300);
    assert.equal(await p.evaluate(async () => (await PIC.all()).length), sm.n, 'the removed picture is deleted');
    // Back up JSON carries the pictures; Clear all deletes them with the trades; Restore brings both back
    await p.evaluate(() => settingsForm());
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('dialog [data-a=bak]')]);
    const backup = await fs.readFile(await dl.path(), 'utf8'), bj = JSON.parse(backup);
    assert.equal(Object.keys(bj.pics).length, sm.n, 'the backup has every picture'); assert.match(Object.values(bj.pics)[0].full, /^data:image\/jpeg;base64,/);
    await p.click('dialog [data-a=clear]'); await tap(p, 'dialog.ui-cf [data-cf=yes]'); await p.waitForTimeout(300);
    assert.deepEqual(await p.evaluate(async () => [S.trades.length, (await PIC.all()).length]), [0, 0], 'Clear all: no trades, no pictures');
    await p.setInputFiles('#file', { name: 'journal-backup.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
    await p.waitForSelector('dialog.ui-cf[open]'); assert.match(await p.textContent('dialog.ui-cf[open]'), new RegExp(`trades and ${sm.n} pictures`));
    await tap(p, 'dialog.ui-cf [data-cf=yes]'); await p.waitForFunction(() => S.trades.length > 0); await p.waitForTimeout(400);
    assert.deepEqual(await p.evaluate(async () => [S.trades.filter(t => t.pics).length, (await PIC.all()).length]), [sm.n, sm.n], 'restored with its pictures');
    await p.waitForFunction(() => document.querySelector('table.ui-lg tbody tr button.tpb img')?.complete); assert.ok(await thumb(), 'the thumbnail is back');
    // a backup whose picture is an SVG (it could carry a script) or not a picture at all: those are left out, the trades
    // come back, and the sheet says the picture isn't on this device
    const [a, b] = Object.keys(bj.pics), bad = { ...bj, pics: { ...bj.pics, [a]: { full: 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>parent.x=1</script></svg>').toString('base64'), thumb: bj.pics[a].thumb }, [b]: { full: 'javascript:alert(1)', thumb: 'x' } } };
    await p.setInputFiles('#file', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bad)) });
    await p.waitForSelector('dialog.ui-cf[open]'); await tap(p, 'dialog.ui-cf [data-cf=yes]'); await p.waitForTimeout(500);
    assert.deepEqual(await p.evaluate(async ([a, b]) => { const K = (await PIC.all()).map(r => r.id); return [K.length, K.includes(a), K.includes(b), S.trades.filter(t => t.pics).length] }, [a, b]), [sm.n - 2, false, false, sm.n]);
    await shut(p, '#dlg [data-a=x]'); await p.evaluate(a => picView(S.trades.find(t => t.pics?.includes(a)).id), a); await p.waitForSelector('dialog.pvd .pvi p');
    assert.match(await p.textContent('dialog.pvd .pvi'), /on the device it was added on/);
    // on the next open, a picture no trade lists is deleted once it's a day old; a newer one (a trade still being
    // saved elsewhere) stays, and so do the trades' own
    await p.evaluate(async () => { const b = new Blob(['x'], { type: 'image/jpeg' }); await PIC.put([{ id: 'old1', at: Date.now() - 2 * 864e5, full: b, thumb: b }, { id: 'new1', at: Date.now(), full: b, thumb: b }]) });
    await p.reload(); await p.waitForFunction(() => typeof PIC === 'object'); await p.clock.fastForward(5000); await p.waitForTimeout(400);
    assert.deepEqual(await p.evaluate(async () => { const K = (await PIC.all()).map(r => r.id); return [K.includes('old1'), K.includes('new1'), K.length] }), [false, true, sm.n - 2 + 1]);
  });

  await check("JOURNAL's sample year: a net of $125,000.00, a 63.0% win rate and a 1.90 profit factor on any date, every trade closed and the daily stop kept; the ring, the tiles and a phone's calendar hold the figures", async p => {
    await p.clock.install({ time: new Date('2026-12-29T16:00:00') });
    const open = async () => { await p.goto(BASE.replace(/ISIONXXX\/$/, 'JOURNAL/')); await p.waitForFunction(() => typeof sample === 'function' && document.documentElement.classList.contains('ui-ready')) };
    await open();
    // the trades alone, on 24 dates over a year and at other hours, then where the year ends in the days it takes off
    // further back (Christmas week, the first full week of August): nothing saved, nothing drawn
    await p.evaluate(() => { window.save = () => { }; window.boot = () => { }; window.samplePics = () => { } });
    const when = [...Array(24)].map((_, i) => new Date(2026, 11, 29 + i * 15, i * 5 % 24, 10));
    when.push(...['2026-12-29T14:00', '2026-12-30T19:40', '2027-01-05T09:30', '2027-01-07T00:20', '2027-08-04T14:00', '2027-08-09T19:30', '2027-08-13T11:00'].map(t => new Date(t)));
    for (const at of when) {
      await p.clock.setFixedTime(at);
      const y = await p.evaluate(() => { S.trades = []; S.notes = {}; sample();
        const T = S.trades, P = T.map(net), sum = f => r2(P.filter(f).reduce((a, x) => a + x, 0)), days = {};
        // the rule my note sets on the turnaround day, in its own figures: two losses, or that many dollars down
        const [from, note] = Object.entries(S.notes).find(([, v]) => /New rule from today/.test(v)) || [], down = +(note || '').match(/\$([\d,]+) down/)?.[1].replace(',', '');
        const past = T.filter((t, j) => { const k = tday(t.close), d = days[k] ??= { p: 0, l: 0 }, no = k >= from && (d.l >= 2 || d.p <= -down); d.p += P[j]; if (P[j] < 0) d.l++; return no }).length;
        return { net: sum(() => true), won: (P.filter(x => x > 0).length / T.length * 100).toFixed(1), pf: (sum(x => x > 0) / -sum(x => x < 0)).toFixed(2), down, past, open: T.filter(t => t.close > Date.now()).length, split: T.filter(t => t.open >= t.close || tday(t.open) !== tday(t.close)).length } });
      assert.deepEqual(y, { net: 125000, won: '63.0', pf: '1.90', down: 1400, past: 0, open: 0, split: 0 }, `${at}: ${JSON.stringify(y)}`);
    }
    // on the page: the ring's net clear of its ring, no tile cut, and every day's and week's amount inside its cell
    await p.clock.setFixedTime(new Date('2026-12-29T16:00:00')); await open(); await p.evaluate(() => sample()); await p.waitForSelector('[data-v^="mis:"]');
    for (const w of [1440, 402, 375, 360, 320]) {
      await p.setViewportSize({ width: w, height: 874 }); await p.waitForTimeout(150);
      const v = await p.evaluate(() => { const box = e => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect() };
        const ring = [...document.querySelectorAll('.gauge')].map(g => g.querySelector('text')).find(t => t.textContent.includes('$')), out = [], seen = [];
        for (let k = 0; k < 12; k++) { U.month = { y: 2026, m: k }; render();
          document.querySelectorAll('.cal .cd b').forEach(b => { const t = box(b), c = b.closest('.cd').getBoundingClientRect(); if (/\dk?$/.test(b.innerText)) seen.push(b.innerText.trim()); if (t.left < c.left - .5 || t.right > c.right + .5) out.push(b.innerText + ' in ' + Math.round(c.width)) }) }
        return { ring: ring.textContent, room: 88 - ring.getBBox().width, cut: [...document.querySelectorAll('.ui-stat b')].filter(b => b.scrollWidth > b.clientWidth).map(b => b.textContent), out, seen: seen.length, k: seen.some(x => /k$/.test(x)), full: seen.some(x => /\d,\d{3}$/.test(x)) } });
      assert.deepEqual([v.ring, v.room > 10, v.cut, v.out], ['+$125,000', true, [], []], `${w} px: ${JSON.stringify(v)}`);
      assert.ok(v.seen > 200, `${w} px: ${v.seen} amounts`); assert.deepEqual([v.k, v.full], w > 560 ? [false, true] : [true, false], `${w} px: thousands as 1.3k on a phone only`);
    }
  });

  await check("JOURNAL's mistakes: the sample's; the Mistakes card, each row a filter; ticked in the form, counted in the log, in the CSV out and in; no setup asked for or shown, one saved before kept; a restored file's tags kept as text", async p => {
    await p.clock.install({ time: new Date('2026-12-11T16:00:00') });
    await p.goto(BASE.replace(/ISIONXXX\/$/, 'JOURNAL/')); await p.waitForFunction(() => typeof sample === 'function');
    // the sample: mistakes on some trades, no setups. The Mistakes card adds them up from the trades: each one's net,
    // count and win rate, the costliest first, then the trades with none against those with one
    await p.evaluate(() => sample()); await p.waitForSelector('[data-v^="mis:"]'); await p.waitForTimeout(300);
    const sm = await p.evaluate(() => { const T = view(), amt = e => +e.textContent.replace('−', '-').replace(/[^\d.-]/g, '');
      const sum = f => { const X = T.filter(f); return [Math.round(X.reduce((a, t) => a + t.pnl, 0) * 100) / 100, X.length, Math.round(X.filter(t => t.pnl > 0).length / X.length * 100) + '% won'] };
      const read = r => [amt(r.querySelector('b span')), amt(r.querySelector('.dim')), r.querySelector('b .dim').textContent];
      const rows = [...document.querySelectorAll('[data-v^="mis:"]')], card = rows[0].closest('.card'), all = [...card.querySelectorAll('.ev2')], has = t => !!t.mistakes?.length;
      return { setups: T.filter(t => t.setup).length, withM: T.filter(has).length, n: rows.length, big: amt(card.querySelector('.big')),
        shown: all.map(read), want: [...rows.map(r => sum(t => t.mistakes?.includes(r.dataset.v.slice(4)))), sum(t => !has(t)), sum(has)] } });
    assert.ok(sm.setups === 0 && sm.withM > 40 && sm.n >= 4, JSON.stringify(sm));
    assert.deepEqual(sm.shown, sm.want, 'each row says what its trades add up to'); assert.equal(sm.big, sm.want.at(-1)[0]);
    assert.ok(sm.shown.slice(0, sm.n).every(([v], i, a) => !i || v >= a[i - 1][0]), 'the costliest first');
    // a mistake's row filters every card and the log to it, with its chip, and stays among the others; again, and it's off
    const mrow = '[data-v="mis:Moved the stop"]'; await p.click(mrow); await p.waitForSelector('#xf [data-v=mis]');
    assert.deepEqual(await p.evaluate(q => [view().every(t => t.mistakes?.includes('Moved the stop')), view().length > 3, document.querySelector(q).getAttribute('aria-pressed'), document.querySelectorAll('[data-v^="mis:"]').length], mrow), [true, true, 'true', sm.n]);
    // the log counts each trade's mistakes once: a phone at the end of the row's second line, a wide screen in the row's
    // last cell (which names them on hover). No column is headed Setup
    const log = () => p.evaluate(() => { const t = document.querySelector('table.ui-lg'), vis = e => e?.getClientRects().length ? e : null;
      return { heads: [...t.querySelectorAll('thead .ui-lf')].map(e => e.textContent.slice(0, -1)), n: t.rows[0].cells.length, cells: [...new Set([...t.querySelectorAll('tbody tr:not(.ui-dh)')].map(r => r.querySelectorAll('td:not(.lp)').length))],
        rows: [...t.querySelectorAll('tbody tr:not(.ui-dh)')].map(r => { const M = S.trades.find(x => x.id === r.querySelector('[data-a=edit]').dataset.v).mistakes, k = vis(r.querySelector('.lmk')), l = vis(r.querySelector('.lp')), say = M.length === 1 ? '1 mistake' : M.length + ' mistakes';
          return [k && k.textContent === say && k.title === M.join(', '), l && [...l.querySelectorAll('.ui-part')].some(x => x.textContent === ' · ' + say)] }) } });
    const heads = ['Time (local)', 'Account', 'Contract', 'Side', 'Qty', 'Entry', 'Exit', 'Duration', 'Fee', 'Comm', 'P&L (net)'];
    for (const [w, want] of [[1440, [true, null]], [402, [null, true]]]) { await p.setViewportSize({ width: w, height: 874 }); await p.waitForTimeout(200); const l = await log();
      assert.deepEqual([l.heads, l.n, l.cells], [heads, 12, [12]], `${w} px: the log's columns`); assert.ok(l.rows.length > 3); for (const r of l.rows) assert.deepEqual(r, want, `${w} px: a trade's mistakes`) }
    await p.click(mrow); assert.equal(await p.$('#xf [data-v=mis]'), null, 'a second click takes it off');
    // the form: no setup to fill in; two mistakes ticked and one more added with Enter (which doesn't save the trade)
    await p.evaluate(() => tradeForm()); await p.waitForSelector('#tf [name=mx]');
    assert.equal(await p.$('#tf [name=setup], #tf [list=setups]'), null); assert.doesNotMatch(await p.textContent('#tf'), /setup/i);
    await p.fill('#tf [name=entry]', '24800'); await p.fill('#tf [name=exit]', '24790');
    await p.click('#tf label.tmc:has(input[value="Chased the entry"])'); await p.click('#tf label.tmc:has(input[value="Oversized"])');
    await p.fill('#tf [name=mx]', 'Traded the news'); await p.press('#tf [name=mx]', 'Enter');
    assert.ok(await p.$('dialog[open] #tf input[name=mis][value="Traded the news"]:checked'), 'Enter adds a ticked chip, the form stays open');
    await p.click('#tf button.pri'); await p.waitForFunction(() => !document.querySelector('dialog[open]'));
    const nt = await p.evaluate(() => S.trades.at(-1)); assert.deepEqual(['setup' in nt, nt.mistakes], [false, ['Chased the entry', 'Oversized', 'Traded the news']]);
    // edited back to none: the field goes, not saved empty
    await p.evaluate(id => tradeForm(S.trades.find(t => t.id === id)), nt.id); await p.waitForSelector('#tf [name=mx]');
    for (const m of nt.mistakes) await p.click(`#tf label.tmc:has(input[value="${m}"])`);
    await shut(p, '#tf button.pri');
    assert.equal(await p.evaluate(id => 'mistakes' in S.trades.find(x => x.id === id), nt.id), false);
    // a trade with a setup from when the form had one: nothing shows it (the log, the picture sheet), and an edit keeps it
    const old = await p.evaluate(() => { const t = [...S.trades].sort((a, b) => b.close - a.close).find(t => t.pics?.length); t.setup = 'Opening drive'; t.mistakes = ['Oversized']; save(); render(); return t.id });
    assert.equal(await p.evaluate(() => document.querySelector('#app').outerHTML.includes('Opening drive')), false, 'not in the log');
    await p.evaluate(id => picView(id), old); await p.waitForSelector('dialog.pvd[open] .pvh'); const pv = await p.textContent('dialog.pvd .pvh'); assert.match(pv, /Oversized$/); assert.doesNotMatch(pv, /Opening drive/);
    await p.click('dialog.pvd [data-a=pedit]'); await p.waitForSelector('dialog[open] #tf [name=note]'); await p.fill('#tf [name=note]', 'Kept');
    await p.click('#tf button.pri'); await p.waitForFunction(() => !document.querySelector('dialog[open]'));
    assert.deepEqual(await p.evaluate(id => { const t = JSON.parse(localStorage.getItem(KEY)).trades.find(x => x.id === id); return [t.note, t.setup, t.mistakes] }, old), ['Kept', 'Opening drive', ['Oversized']]);
    // Export CSV has the mistakes, and a setup column only while a trade in it has one; a CSV with either brings them in
    const out = async () => { const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-a=csv]')]); const c = (await fs.readFile(await dl.path(), 'utf8')).split('\n'); return [c[0].split(',').slice(-3), c.find(l => /,Kept,/.test(l)).split(',Kept,')[1], c.some(l => /Took profit early$/.test(l))] };
    assert.deepEqual(await out(), [['note', 'setup', 'mistakes'], 'Opening drive,Oversized', true]);
    await p.evaluate(id => { delete S.trades.find(t => t.id === id).setup; save(); render() }, old);
    assert.deepEqual(await out(), [['pnl_net', 'note', 'mistakes'], 'Oversized', true]);
    const imp = 'closed,account,contract,side,qty,entry,exit,fee,setup,mistakes\n2026-12-10 10:30:00,SIM-1,ESZ6,Long,1,6700,6705,4,Pullback,Chased the entry; Oversized\n';
    await p.setInputFiles('#file', { name: 'trades.csv', mimeType: 'text/csv', buffer: Buffer.from(imp) }); await p.waitForFunction(() => S.trades.some(t => t.account === 'SIM-1'));
    assert.deepEqual(await p.evaluate(() => { const t = S.trades.find(x => x.account === 'SIM-1'); return [t.setup, t.mistakes] }), ['Pullback', ['Chased the entry', 'Oversized']]);
    // a restored (or synced) file can hold anything in them: text kept as text, 40 characters at most, a mistake once,
    // eight at most; whatever isn't text is dropped. Shown, nothing in them becomes markup
    const bak = await p.evaluate(() => JSON.parse(JSON.stringify(S))), x = bak.trades.at(-1);
    x.setup = '<img src=x onerror="window.pwn=1">' + 'y'.repeat(60); x.mistakes = ['<b>bold</b>', '<b>bold</b>', 7, null, { a: 1 }, ...'abcdefghij'.split('')];
    bak.trades.at(-2).setup = 42; bak.trades.at(-2).mistakes = 'Moved the stop';
    await p.setInputFiles('#file', { name: 'journal-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bak)) });
    await p.waitForSelector('dialog.ui-cf[open]'); await tap(p, 'dialog.ui-cf [data-cf=yes]'); await p.waitForTimeout(500);
    const rs = await p.evaluate(id => { const t = S.trades.find(x => x.id === id), u = S.trades.at(-2); render(); const k = document.querySelector(`table.ui-lg [data-a=edit][data-v="${id}"]`).closest('tr').querySelector('.lmk');
      return { setup: t.setup, mis: t.mistakes, u: [u.setup, u.mistakes, /"(setup|mistakes)"/.test(JSON.stringify(JSON.parse(localStorage.getItem(KEY)).trades.at(-2)))], pwn: !!window.pwn, img: !!document.querySelector('.card:has([data-v^="mis:"]) :is(img, b b), table.ui-lg td:not(.la) img, .lmk *'), row: [k.textContent, k.title] } }, x.id);
    assert.deepEqual(rs, { setup: ('<img src=x onerror="window.pwn=1">' + 'y'.repeat(60)).slice(0, 40), mis: ['<b>bold</b>', 'a', 'b', 'c', 'd', 'e', 'f', 'g'], u: [undefined, undefined, false], pwn: false, img: false, row: ['8 mistakes', '<b>bold</b>, a, b, c, d, e, f, g'] });
    assert.ok(await p.evaluate(() => [...document.querySelectorAll('[data-v^="mis:"]')].some(e => e.textContent.includes('<b>bold</b>'))), 'the mistake shown as text in its card');
  });

  await check("JOURNAL's account (2nn): picked on the Today card, which adds up that account's trades like the rest of the page, and remembered; a new trade starts in it; one saved or imported under another takes the card there, and TODAY's day or week never opens empty for it; one account, no menu; on a computer the menu keeps the focus and a busy day's tiles stay under the title", async p => {
    const A = 'LIVE-6513891', B = 'MFF-50K-204417', LONG = 'TRADEIFY-SELECT-150K-1234567';
    const start = async p => { await p.clock.install({ time: new Date('2026-12-16T14:00:00') }); await p.goto(BASE.replace(/ISIONXXX\/$/, 'JOURNAL/')); await p.waitForFunction(() => typeof sample === 'function'); await p.evaluate(() => { sample(); boot() }) };   // a Wednesday
    // trades in B: today (one from the evening before), on Monday, earlier in the month, in October and last year
    const second = p => p.evaluate(B => {
      [['2026-12-16T09:35:00', 30], ['2026-12-16T10:10:00', -12.25], ['2026-12-15T19:40:00', 8], ['2026-12-14T11:00:00', -40], ['2026-12-03T10:30:00', 55], ['2026-10-06T10:00:00', -21], ['2025-11-05T10:00:00', 90]].forEach(([d, pts], i) => { const at = new Date(d).getTime();
        S.trades.push({ id: 'b' + i, account: B, contract: 'MNQH7', side: i % 2 ? 'Short' : 'Long', qty: 2, entry: 24000, exit: 24000 + (i % 2 ? -pts : pts), open: at - 6e4, close: at, mult: 2, fee: 1.48, comm: 0, note: '' }) });
      save(); boot() }, B);
    // what the card has to say, added up here from the saved trades (a trading day starts at 6 PM, a week on Monday)
    const want = (p, acct) => p.evaluate(acct => {
      const T = JSON.parse(localStorage.getItem('isx.journal.v1')).trades.filter(t => acct === 'all' || t.account === acct), two = n => String(n).padStart(2, '0'), now = '2026-12-16', pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
      const day = ms => { const d = new Date(ms); if (d.getHours() >= 18) d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` }, net = t => (t.exit - t.entry) * (t.side === 'Short' ? -1 : 1) * t.qty * t.mult - t.fee - t.comm;
      const tile = (label, from) => { const X = T.filter(t => day(t.close) >= from && day(t.close) <= now), D = {}; X.forEach(t => { D[day(t.close)] = (D[day(t.close)] || 0) + net(t) }); if (!X.length) return [label, '—', 'no trades yet'];
        const v = Math.round(X.reduce((a, t) => a + net(t), 0) * 100) / 100, won = X.filter(t => net(t) > 0).length, green = Object.values(D).filter(v => v > 0).length;
        return [label, (v > 0 ? '+' : v < 0 ? '−' : '') + '$' + Math.abs(Math.round(v)).toLocaleString('en-US'), label === 'Today' ? `${pl(X.length, 'trade')} · ${won} won` : `${pl(Object.keys(D).length, 'day')} · ${green} green`] };
      return { menu: acct, tiles: [tile('Today', now), tile('Week', '2026-12-14'), tile('Month', '2026-12-01'), tile('Year', '2026-01-01')], log: T.filter(t => day(t.close) === now).length } }, acct);
    const look = p => p.evaluate(() => ({ menu: document.querySelector('#top .ui-hero-top>.acc')?.value ?? null, log: document.querySelectorAll('#top .ui-hero-log li').length,
      tiles: [...document.querySelectorAll('#top .ui-stat')].map(b => ['.ui-stat-l', 'b', 'small'].map(q => b.querySelector(q).textContent)) }));
    // (a drawing asked for as a sheet closes comes a frame later, and a busy machine takes its time)
    const says = async (p, acct, why) => { const w = await want(p, acct), same = g => JSON.stringify([g.menu, g.tiles, g.log]) === JSON.stringify([w.menu, w.tiles, w.log]); let got = await look(p);
      for (const end = Date.now() + 5000; !same(got) && Date.now() < end; got = await look(p)) await p.waitForTimeout(50);
      assert.deepEqual(got, w, why || acct) };
    const pick = (p, acct) => p.selectOption('#top .acc', acct);

    // the sample's year is in one account: nothing to pick, on the card or among the filters
    await start(p);
    assert.equal(await p.locator('.acc').count(), 0, 'one account, no menu'); assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.bar select')].map(s => s.dataset.f)), ['stat', 'range']);
    await second(p); assert.deepEqual(await p.locator('.acc option').allTextContents(), ['All accounts', A, B]); assert.equal(await p.locator('.bar .acc').count(), 0);
    await says(p, 'all'); assert.doesNotMatch(await p.textContent('#scope'), /LIVE|MFF/);
    for (const acct of [A, B]) {
      await pick(p, acct); await says(p, acct);
      assert.ok((await p.textContent('#scope')).startsWith(acct + ' · '), 'the line under the filters names it');
      // the page below agrees: each tile shows its period there, with the tile's own amount to the cent
      for (const k of ['today', 'week', 'month', 'year']) {
        const got = await p.evaluate(k => { document.querySelector(`#top [data-v=${k}]`).click(); UI.paint.flush(); const t = document.querySelector(`#top [data-v=${k}]`).getAttribute('aria-label').match(/[+−]?\$[\d,]+\.\d\d/)[0].replace('+', '');
          return [t, [...document.querySelectorAll('#app .card')].find(c => c.querySelector('.h')?.textContent === 'Equity curve').querySelector('.big').textContent] }, k);
        assert.equal(got[1], got[0], `${acct}, ${k}`);
      }
      await p.click('#top [data-v=year]');
    }
    const T = await Promise.all([A, B, 'all'].map(a => want(p, a))); for (let i = 0; i < 4; i++) assert.equal(new Set(T.map(t => t.tiles[i][1])).size, 3, 'the accounts differ in every tile, or this proves nothing');

    // remembered: iOS closes the app, and a sync reloads the page
    await p.reload(); await p.waitForFunction(() => typeof sample === 'function'); await says(p, B, 'after a reload');

    // TODAY adds up every account. Sent from there to its day or its week's review, an account that didn't trade in it
    // gives way to all of them (it's picked again when the page next opens); one that did stays
    await p.evaluate(() => { S.trades.push({ ...S.trades.find(t => t.id === 'b5'), id: 'old', account: 'OLD-1' }); save(); render() });
    for (const act of ['today', 'week']) for (const [acct, then] of [[B, B], ['OLD-1', 'all']]) {
      await pick(p, acct); await p.evaluate(act => { U.range = 'all'; render(); postMessage({ isx: 'do', act }, location.origin) }, act);
      await p.waitForFunction(act => act === 'week' ? document.querySelector('dialog.rvd[open]') : U.range === '2026-12-16', act); await says(p, then, `${act} from TODAY with ${acct} picked`);
      if (act === 'week') { assert.match(await p.textContent('dialog.rvd[open] .rvh h3'), /^Weekly review · Dec 14 – 1\d, 2026/); await shut(p, 'dialog.rvd [data-a=wkdone]') } else assert.match(await p.textContent('#scope'), /Dec 16, 2026$/);
    }
    assert.equal(await p.evaluate(() => localStorage.getItem('isx.journal.acct')), 'OLD-1'); await p.evaluate(() => ACT.del('old')); await pick(p, B);

    // on the title's row, 44 px to the finger, clear of the title and inside the card, the longest name cut short
    await p.evaluate(([B, L]) => { S.trades.push({ ...S.trades.find(t => t.account === B), id: 'long', account: L }); save(); pickA(L); render() }, [B, LONG]);
    for (const w of [402, 360, 320]) {
      await p.setViewportSize({ width: w, height: 780 }); await p.waitForTimeout(150);
      const m = await p.evaluate(() => { const b = q => document.querySelector('#top ' + q).getBoundingClientRect(), a = b('.acc'), h = b('h2'), s = b('.ui-sub'), c = b('.ui-hero');
        const r = document.createRange(); r.selectNodeContents(document.querySelector('#top h2')); const o = { h: a.height, row: Math.abs(a.top + a.height / 2 - h.top - h.height / 2), gap: a.left - r.getBoundingClientRect().right, right: c.right - a.right, under: s.top - a.bottom, over: document.documentElement.scrollWidth - innerWidth };
          for (const k in o) o[k] = Math.round(o[k]); return o });
      assert.ok(m.h >= 44 && m.row <= 2 && m.gap >= 8 && m.right >= 16 && m.right <= 24 && m.under >= 0 && m.over <= 0, `${w} px: ${JSON.stringify(m)}`);
    }
    await p.setViewportSize({ width: 402, height: 874 });
    await p.evaluate(() => ACT.del('long')); await says(p, 'all', 'its last trade deleted: all accounts');

    // + Trade starts in the account picked, in a market of its own, whichever account traded last
    const form = async () => { await p.click('#top [data-a=add]'); await p.waitForSelector('#tf [name=entry]'); return p.evaluate(() => [tf.account.value, /^M/.test(tf.contract.value)]) };
    for (const [acct, micro] of [[A, false], [B, true]]) { await pick(p, acct); assert.deepEqual(await form(), [acct, micro], 'a new trade in ' + acct); await shut(p, '#tf [data-a=x]') }
    // saved in it, the card counts it; saved under another account, the card goes there
    for (const acct of [B, 'SIM-9']) {
      await form(); await p.fill('#tf [name=account]', acct); await p.fill('#tf [name=entry]', '24000'); await p.fill('#tf [name=exit]', '24010'); await shut(p, '#tf button.pri');
      await says(p, acct, 'a trade saved under ' + acct);
    }
    // an import: a file without an account column is offered the account picked; new trades in another take the card
    // there, in several, to all accounts
    const imp = async (csv, n) => { await p.setInputFiles('#file', { name: 't.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }); if (!/account/.test(csv)) { await p.waitForSelector('dialog.ui-cf[open] input'); assert.equal(await p.inputValue('dialog.ui-cf input'), await p.evaluate(() => U.acct)); await tap(p, 'dialog.ui-cf [data-cf=yes]') }
      await p.waitForFunction(n => S.trades.filter(t => t.contract === 'ESZ6' && t.qty === 7).length === n, n) };
    const row = (h, acct) => `2026-12-16 ${h}:30:00,${acct ? acct + ',' : ''}ESZ6,Long,7,6700,6705,35\n`;
    await pick(p, B); await imp('closed,contract,side,qty,entry,exit,fee\n' + row(11), 1); await says(p, B, 'imported into the account picked');
    await imp('closed,account,contract,side,qty,entry,exit,fee\n' + row(12, 'SIM-1'), 2); await says(p, 'SIM-1', 'imported into another');
    await imp('closed,account,contract,side,qty,entry,exit,fee\n' + row(12, A) + row(13, 'SIM-1'), 4); await says(p, 'all', 'imported into two');

    // on a computer: picked from the list, or with an arrow key, the focus stays on the menu; and 60 trades in a day
    // leave the tiles and the button under the title (the list beside them pushed them 700 px down), folded to the last
    // eight or all of them shown
    const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' }), q = await ctx.newPage(); q.on('pageerror', e => errs.push(`JOURNAL's account, computer: ${e.message}`));
    try {
      await start(q); await second(q); const on = () => q.evaluate(() => document.activeElement === document.querySelector('#top .acc'));
      // one with nothing this year: the line under the title changes too, so the title's row, menu and all, is drawn anew
      await q.evaluate(() => { S.trades.push({ ...S.trades.find(t => t.id === 'b6'), id: 'demo', account: 'DEMO-1' }); save(); render() });
      // (reached first and clicked once it's at rest: the driver scrolls while it looks for a page still arriving, and a scroll closes the menu)
      await q.hover('#top .acc'); await q.waitForTimeout(200); await q.click('#top .acc'); await q.click(`.ui-sel-pop .ui-sel-opt:text-is("${B}")`); await says(q, B, 'picked from the list'); assert.ok(await on(), 'the focus is on the menu after a pick');
      for (const acct of [A, 'DEMO-1', A]) { await q.keyboard.press(acct === 'DEMO-1' || await q.inputValue('#top .acc') === B ? 'ArrowUp' : 'ArrowDown'); await says(q, acct, 'picked with an arrow key'); assert.ok(await on(), `and after an arrow key (${acct})`) }
      await q.evaluate(B => { const t = S.trades.find(t => t.id === 'b0'); for (let i = 0; i < 60; i++) S.trades.push({ ...t, id: 'c' + i, close: t.close + i * 6e4 }); save(); pickA(B); render() }, B); await says(q, B);
      const look = () => q.evaluate(() => { const b = q => document.querySelector('#top ' + q).getBoundingClientRect(); return [b('.ui-stats').top - b('.ui-sub').bottom, b('.ui-actions').top - b('.ui-stats').bottom, b('.ui-hero-side').height, [...document.querySelectorAll('#top .ui-hero-log>li')].filter(x => x.offsetHeight).length] });
      let y = await look(); assert.ok(y[0] < 40 && y[1] < 40 && y[2] < 500, `a busy day, folded: ${y}`);
      const more = await q.textContent('#top .ui-hl-b'), rows = y[3]; assert.match(more, /^Show \d\d earlier$/);
      assert.deepEqual(await settled(q, () => q.evaluate(() => { const b = document.querySelector('#top .ui-hl-b'), r = document.createRange(); r.selectNodeContents(b); const li = [...document.querySelectorAll('#top .ui-hero-log>li')].at(-1).children[2]; return [getComputedStyle(b).backgroundColor, Math.round(r.getBoundingClientRect().left - li.getBoundingClientRect().left)] }), x => x[1] === 0), ['rgba(0, 0, 0, 0)', 0], 'the button that shows the rest is a plain link, in line with the entries');
      await q.click('#top .ui-hl-b'); y = await look(); assert.ok(y[0] < 40 && y[1] < 40 && y[2] > 1000, `a busy day, all of it: ${y}`); assert.equal(y[3], rows + +more.match(/\d+/)[0], 'every trade of it');
      await q.click('#top .ui-hl-b'); assert.equal((await look())[3], rows, 'folded again');
    } finally { await ctx.close() }
  });

  await check("TODAY's header: ⋮ and the sync cloud side by side however TODAY opens (first, after another tab, with a database slow to open), and ⋮ opens Settings", async p => {
    // sync.js looks for TODAY's header once, as the page loads. After another tab, or while the app's script waits for a
    // key kept in the database alone, it isn't drawn yet: the cloud stayed in the window's corner, over ⋮, and took its taps
    const look = () => p.evaluate(() => { const B = q => document.querySelector(q).getBoundingClientRect(), c = B('#isx-sync'), m = B('#today .tset'), y = m.top + m.height / 2;
      return { home: document.querySelector('#isx-sync').parentNode.className, gap: Math.round(c.left - m.right), off: Math.round(c.top + c.height / 2 - y), menu: [m.width, m.height].map(Math.round), cloud: [c.width, c.height].map(Math.round),
        tap: document.elementFromPoint(m.left + m.width / 2, y).closest('button').className } });
    const load = async hash => { await p.goto('about:blank'); await p.goto(BASE + hash) }, there = () => p.waitForSelector('#today.on .th .tset').then(() => p.waitForTimeout(300));
    const phone = { home: 'th top', gap: 8, off: 0, menu: [44, 44], cloud: [44, 44], tap: 'tset' };
    await load('#today'); await there(); assert.deepEqual(await look(), phone, 'TODAY first');
    await load('#journal'); await p.waitForSelector('body.app-on'); assert.equal(await p.isVisible('#isx-sync'), false, "an open app shows its own cloud, not the shell's");
    await p.click('#tabs [data-t=today]'); await there(); assert.deepEqual(await look(), phone, 'after JOURNAL');
    await p.click('#today .tset'); await p.waitForSelector('dialog.tsd[open]'); assert.equal(await p.$('#isx-sd[open]'), null, 'not Sync');
    await p.addInitScript(() => {   // a key in the database alone, and every opening answered half a second late
      if (location.protocol === 'about:') return;
      localStorage.setItem('isx.db.only', '["isx.none"]'); const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (...a) { const r = open.apply(this, a); Object.defineProperty(r, 'onsuccess', { set: f => r.addEventListener('success', e => setTimeout(() => f.call(r, e), 500)) }); return r };
      document.addEventListener('DOMContentLoaded', () => setTimeout(() => { window.__early = !document.querySelector('#today .th') }, 100)) });
    await load('#today'); await there(); assert.equal(await p.evaluate(() => window.__early), true, 'the page had loaded before TODAY was drawn');
    assert.deepEqual(await look(), phone, 'with a slow database');
    await p.setViewportSize({ width: 1440, height: 900 }); await load('#journal'); await p.waitForSelector('body.app-on'); await p.click('#tabs [data-t=today]'); await there();
    const w = await look(); assert.ok(w.home === 'th top' && w.gap >= 0 && w.gap < 20 && w.off === 0 && w.tap === 'tset', 'a wide screen: ' + JSON.stringify(w));
  });

  await check('Sleep history: the week strip opens Today / Week / Month / Year, each with its nights and averages', async p => {
    // 40 mornings to Nov 26, every fifth skipped: 7.5 h on even days, 6.5 h on odd, bed 11 PM (or 12 AM), quality 4, energy 3
    const L = [];
    for (let k = 0; k < 40; k++) {
      if (k % 5 === 4) continue;
      const d = new Date(2026, 10, 26 - k), day = `2026-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, h = k % 2 ? 6.5 : 7.5;
      const wake = new Date(2026, 10, 26 - k, 6, 30).getTime(), bed = wake - h * 36e5;
      L.push({ id: 'ci-' + day, day, at: wake, sleep: h, q: 4, energy: 3, w: 180 - k * .1, u: 'lb', bed, wake });
    }
    await open(p, '2026-11-26T15:00:00', { log: L, outs: [] });
    assert.match(await p.textContent('#today [data-ci=hist]'), /History ›/);
    await tap(p, '#today [data-ci=hist]');
    const body = () => p.evaluate(() => document.querySelector('dialog.slh .slh-body').innerText.replace(/\s+/g, ' '));
    const pick = async v => { await p.click(`dialog.slh [role=radio][data-value='"${v}"']`); await p.waitForTimeout(250) };
    // Week (the default): the last 7 nights, Nov 20 to 26: 6 logged (Nov 22 skipped), 3 at 7 h+
    let b = await body();
    assert.match(b, /Average night 7 h 6 of 7 nights logged 7 h or more 3 of 6/, b);
    assert.match(b, /Bedtime ~11:\d\d PM/); assert.match(b, /Sleep quality Good \(4\)/); assert.match(b, /Weight 180 lb \+0\.6 since Nov 20/);
    assert.equal(await p.$$eval('dialog.slh .slh-bars .slh-b', e => e.length), 7, 'a bar for each night of the week');
    assert.equal(await p.$$eval('dialog.slh .slh-l li', e => e.length), 6, 'a row for each night logged');
    await pick('month'); b = await body();
    assert.match(b, /24 of 30 nights logged/); assert.equal(await p.$$eval('dialog.slh .slh-bars .slh-b', e => e.length), 30);
    await pick('year'); b = await body();
    assert.equal(await p.$$eval('dialog.slh .slh-bars .slh-b', e => e.length), 12, 'a bar for each month');
    assert.match(b, /November 21 nights 6 h 59 m/, b);
    await pick('day'); b = await body();
    assert.match(b, /^7 h 30 m 11:00 PM → 6:30 AM · good sleep · steady energy/, b);
    assert.match(b, /more than your 30-night average/);
    // the range is remembered while TODAY is open; the arrow keys move it; Done gives focus back to the strip
    await p.keyboard.press('ArrowRight'); await p.waitForTimeout(200);
    assert.equal(await p.getAttribute('dialog.slh [role=radio][aria-checked=true]', 'data-value'), '"week"');
    await tap(p, 'dialog.slh [value=ok]'); await p.waitForTimeout(450);
    assert.equal(await p.$('dialog.slh'), null);
    assert.equal(await p.evaluate(() => document.activeElement?.dataset.ci), 'hist', 'focus is back on the strip');
  });

  await check('Settings › Back up JSON then Restore: the same check-ins come back; a file without any is refused', async p => {
    await open(p, '2026-11-26T15:00:00', { log: L3, outs: O2 });   // after 2 PM: the wake screen doesn't open by itself
    await tap(p, '#today [data-tset]');
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('dialog.tsd [data-ts=bak]')]);
    assert.match(dl.suggestedFilename(), /^checkins-backup-2026-11-26\.json$/);
    const backup = await fs.readFile(await dl.path(), 'utf8');
    assert.deepEqual(JSON.parse(backup), await store(p), 'the backup is the stored check-ins');
    // empty it, then restore the file
    await p.evaluate(k => localStorage.setItem(k, JSON.stringify({ log: [], outs: [] })), KEY);
    await p.setInputFiles('dialog.tsd [data-ts-file]', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
    await p.waitForTimeout(400);
    const s = await store(p);
    assert.deepEqual([s.log.length, s.outs.length], [3, 2], 'restored');
    assert.match(await p.textContent('dialog.tsd'), /3 check-ins and 2 check-outs/, 'the sheet shows the new count');
    await p.setInputFiles('dialog.tsd [data-ts-file]', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
    await p.waitForTimeout(400);
    assert.deepEqual((await store(p)).log.length, 3, 'a file with no check-ins changes nothing');
  });

  // Restore takes a file from anywhere: every record is rebuilt with its own types (UI.checkins), and the apps read
  // check-ins only through UI.checkins, so nothing in a backup reaches a page as it is
  const restoreFile = async (p, body) => {
    if (!await p.$('dialog.tsd[open]:not(.ui-ghost)')) await tap(p, '#today [data-tset]');
    await p.setInputFiles('dialog.tsd [data-ts-file]', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) });
    await p.waitForTimeout(400);
  };
  const EVIL = '<img src=x onerror="window.__hit=1">';

  await check('Restore keeps only well-formed records: markup, numbers as text, impossible values and missing times', async p => {
    await open(p, '2026-11-26T15:00:00', { log: [], outs: [] });
    await restoreFile(p, { log: [
      { day: '2026-11-24', at: 1, sleep: EVIL, q: 4, energy: 4 },
      { day: '2026-11-23', at: 2, sleep: '7.5', q: '4', energy: 9, w: 'abc', u: EVIL },
      { day: '2026-02-30', at: 3, sleep: 7 } ],
      outs: [{ night: '2026-11-25', at: null, day: 3 }, { night: '2026-11-22', at: ms('2026-11-22T23:00:00'), day: EVIL }] });
    const s = await store(p), raw = JSON.stringify(s);
    assert.ok(!raw.includes('<img') && !raw.includes('onerror'), 'no markup stored: ' + raw);
    assert.deepEqual(s.log.map(e => [e.day, e.sleep, e.q, e.energy, e.w, e.u]), [['2026-11-23', 7.5, 4, null, null, null]]);
    assert.deepEqual(s.outs.map(o => [o.night, o.day]), [['2026-11-22', null]], 'a check-out without its time is left out');
    assert.match(await p.textContent('.ui-toast, .ui-undo, body'), /Restored 2 records/);
  });

  await check('Restore never replaces a newer check-in with an older one; it fills what is missing, and says when nothing is new', async p => {
    const mine = { id: 'ci-2026-11-25', day: '2026-11-25', at: ms('2026-11-25T07:30:00'), sleep: 7.9, q: 5, energy: 5, w: 180, u: 'lb' };
    await open(p, '2026-11-26T15:00:00', { log: [mine], outs: [] });
    await restoreFile(p, { log: [{ ...mine, at: ms('2026-11-20T07:00:00'), sleep: 5 }, { day: '2026-11-24', at: ms('2026-11-24T07:00:00'), sleep: 6.5, q: 3, energy: 3 }], outs: [] });
    let s = await store(p);
    assert.equal(s.log.find(e => e.day === '2026-11-25').sleep, 7.9, 'the newer check-in stays');
    assert.equal(s.log.find(e => e.day === '2026-11-24')?.sleep, 6.5, 'the missing day is added');
    await restoreFile(p, { log: [{ ...mine, at: ms('2026-11-25T09:00:00'), sleep: 8.2 }], outs: [] });
    assert.equal((await store(p)).log.find(e => e.day === '2026-11-25').sleep, 8.2, 'a check-in saved later does replace it');
    await restoreFile(p, { log: [{ ...mine, at: ms('2026-11-25T09:00:00'), sleep: 8.2 }], outs: [] });
    assert.match(await p.textContent('body'), /Nothing new in that backup/);
  });

  await check('Restore reads a whole-storage export (the stored text under its key)', async p => {
    await open(p, '2026-11-26T15:00:00', { log: [], outs: [] });
    await restoreFile(p, { [KEY]: JSON.stringify({ log: [{ id: 'ci-2026-11-21', day: '2026-11-21', at: 1, sleep: 7, q: 3, energy: 3 }], outs: [] }) });
    assert.deepEqual((await store(p)).log.map(e => e.day), ['2026-11-21']);
  });

  await check("a check-in field holding markup never becomes markup in JOURNAL's review or on TODAY", async p => {
    // stored as an old or tampered copy might hold it, bypassing Restore's own check
    await p.addInitScript(([k, v]) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1') } },
      [KEY, JSON.stringify({ log: [{ id: 'ci-2026-11-25', day: '2026-11-25', at: 1, sleep: EVIL, q: 4, energy: 4 }, { id: 'ci-2026-11-24', day: '2026-11-24', at: 1, sleep: '6', q: 3, energy: 3, u: EVIL, w: 70 }], outs: [] })]);
    await p.clock.install({ time: new Date('2026-11-26T15:00:00') });
    await p.goto(BASE.replace('/ISIONXXX/', '/JOURNAL/'));
    await p.waitForTimeout(700);
    await p.evaluate(() => document.querySelector('[data-a=sample]')?.click());
    await p.waitForTimeout(1500);
    await p.evaluate(() => { reviewForm('2026-11-25'); });
    await p.waitForTimeout(600);
    assert.equal(await p.evaluate(() => !!document.querySelector('img[src=x]') || !!window.__hit), false, 'no live markup in JOURNAL');
    await today(p); await p.waitForTimeout(400);
    assert.equal(await p.evaluate(() => !!document.querySelector('img[src=x]') || !!window.__hit), false, 'none on TODAY');
    assert.ok(!/NaN/.test(await card(p)), 'the week of sleep has no NaN: ' + await card(p));
  });

  // ---------- the premium pass (ARCHITECTURE.md 2ff) ----------
  const app = name => BASE.replace(/ISIONXXX\/$/, name + '/');
  await check('Logs (2ff): one chevron a row and no Edit or X; a tap on a row opens its entry; Delete is in the entry, with Undo', async p => {
    await p.clock.install({ time: new Date('2026-12-11T16:00:00') });
    for (const [name, list] of [['JOURNAL', 'S.trades'], ['MEDITATE', 'S.log'], ['TRAINING', 'S.log'], ['rewire', 'S.log']]) {
      await p.goto(app(name)); await p.waitForFunction(() => typeof sample === 'function');
      await p.evaluate(() => { sample(); if (typeof render === 'function') render() }); await p.waitForSelector('table.ui-lg>tbody>tr .ui-open');
      // the log: the table whose rows open (MEDITATE's sessions by practice is a table too, rows to read)
      const rows = await p.evaluate(() => [...document.querySelectorAll('table.ui-lg:has(.ui-open)>tbody>tr:not(.ui-dh)')].map(tr => [tr.querySelectorAll('.ui-open').length, [...tr.querySelectorAll('button')].filter(b => /^(Edit|X)$/.test(b.textContent.trim())).length]));
      assert.ok(rows.length > 3 && rows.every(([o, x]) => o === 1 && x === 0), `${name}: every row has one chevron and no Edit or X`);
      const n0 = await p.evaluate(list + '.length');
      // a tap on the row's own text, not on its chevron
      const i = await p.evaluate(() => [...document.querySelectorAll('table.ui-lg:has(.ui-open)>tbody>tr:not(.ui-dh)')].findIndex(tr => tr.querySelector('button.ui-open')));
      await p.locator('table.ui-lg:has(.ui-open)>tbody>tr:not(.ui-dh)').nth(i).locator('td.lm').tap();
      await p.locator('#dlg[open] .ui-del').waitFor();
      await p.locator('#dlg[open] .ui-del').click();
      await p.locator('#dlg').waitFor({ state: 'hidden' });
      assert.equal(await p.evaluate(list + '.length'), n0 - 1, `${name}: Delete in the entry deletes it`);
      await p.locator('.ui-undo.ui-on .ui-undo-b').click();
      assert.equal(await p.evaluate(list + '.length'), n0, `${name}: and Undo brings it back`);
    }
    // NUTRITION: the meal opens (its Delete was already there); LEARN: the lesson opens
    await p.goto(app('nutrition')); await p.evaluate(() => doAct('demo')); await p.waitForSelector('table.ui-lg>tbody>tr .ui-open');
    await p.locator('table.ui-lg>tbody>tr:not(.ui-dh)').first().locator('td.lm').tap();
    await p.locator('#mbox [data-act=del]').waitFor();
    await p.goto(app('data-analytics')); await p.waitForFunction(() => typeof sample === 'function');
    await p.evaluate(() => { sample(); render() }); await p.waitForSelector('table.ui-lg>tbody>tr .ui-open');
    const lesson = await p.locator('table.ui-lg>tbody>tr:not(.ui-dh)').first().locator('.ui-open').getAttribute('data-v');
    await p.locator('table.ui-lg>tbody>tr:not(.ui-dh)').first().locator('td.lm').tap();
    await p.waitForFunction(v => CUR === v, lesson);
  });

  await check('Logs (2gg): newest first under a header for each day with its totals, the time alone on each row, 20 to a page (a day over two pages heads both; focus stays on the arrow), no days when sorted by another column, a summary line that wraps only between its parts', async p => {
    await p.clock.install({ time: new Date('2026-12-11T16:00:00') });
    await p.setViewportSize({ width: 360, height: 780 });
    // the log sits low on the page and its card can be drawn again just after sample() (UI.paint puts off-screen cards
    // in later; JOURNAL draws once more when the trades' thumbnails have loaded): scroll to its pager, and wait until the
    // Next arrow has stayed the same button for 600 ms, then read the log and press it
    const NEXT = '.ui-pg button[aria-label="Next page"]', PREV = '.ui-pg button[aria-label="Previous page"]';
    const still = () => p.waitForFunction(sel => new Promise(res => {
      const b = document.querySelector(sel); if (!b) return res(false);
      b.scrollIntoView({ block: 'center' });
      setTimeout(() => res(b.isConnected && b === document.querySelector(sel)), 600);
    }), NEXT, { timeout: 15000 });
    const log = () => p.evaluate(() => {
      const t = [...document.querySelectorAll('table.ui-lg:has(.ui-open)')].at(-1), B = [...t.tBodies], dh = B.map(b => b.rows[0]).filter(r => r.classList.contains('ui-dh'));
      const rows = [...t.querySelectorAll(':scope>tbody>tr:not(.ui-dh)')], lh = parseFloat(getComputedStyle(rows[0].querySelector('td.lp')).lineHeight) || 18;
      // a part (UI.segs) is one line unless it is wider than the line itself
      const broken = rows.flatMap(r => [...r.querySelectorAll('td.lp .ui-part')]).filter(x => x.offsetHeight > lh * 1.5 && x.scrollWidth < x.closest('td').clientWidth - 2).map(x => x.textContent);
      return { bodies: B.length, heads: dh.map(r => r.textContent.trim().replace(/\s+/g, ' ')), days: dh.map(r => r.querySelector('.ui-dh-in>span').textContent), tots: dh.map(r => r.querySelector('.ui-dh-t')?.textContent || ''),
        rows: rows.length, lp: rows.map(r => r.querySelector('td.lp')?.textContent.trim()), broken,
        foot: t.closest('.tw').nextElementSibling.textContent.trim().replace(/\s+/g, ' ') };
    });
    // JOURNAL first, on its own sample (the other apps' samples write trades too): a day's total is all of its trades in
    // the view, those on other pages too; sorted by P&L there are no days
    await p.goto(app('JOURNAL')); await p.waitForFunction(() => typeof sample === 'function'); await p.evaluate(() => { sample(); render() });
    await p.waitForSelector('tr.ui-dh'); await still();
    const [head, want] = await p.evaluate(() => { const h = document.querySelector('tr.ui-dh'), V = view(), d = new Date(Math.max(...V.map(t => t.close))).toDateString();
      const T = V.filter(t => new Date(t.close).toDateString() === d); return [h.textContent, usd(r2(T.reduce((s, t) => s + t.pnl, 0)), 1) + ' · ' + T.length + ' trade' + (T.length === 1 ? '' : 's')] });
    assert.ok(head.includes(want), `the first day's header adds up all its trades: ${head} / ${want}`);
    await p.locator('.ui-lf', { hasText: 'P&L' }).click(); await p.locator('.ui-lf-pop [data-s="-1"]').click(); await p.locator('.ui-lf-pop [data-x=done]').click();
    const S2 = await log();
    assert.equal(S2.heads.length, 0, 'sorted by P&L: no days');
    assert.ok(S2.lp.every(x => /^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M/.test(x)), `and each row gives its full date: ${S2.lp[0]}`);
    await p.locator('.ui-lf-clear').click(); await p.waitForSelector('tr.ui-dh');
    for (const name of ['JOURNAL', 'MEDITATE', 'TRAINING', 'rewire', 'nutrition', 'data-analytics']) {
      await p.goto(app(name));
      if (name === 'nutrition') await p.evaluate(() => doAct('demo'));
      else { await p.waitForFunction(() => typeof sample === 'function'); await p.evaluate(() => { sample(); render() }) }
      await p.waitForSelector('table.ui-lg>tbody>tr .ui-open'); await still();
      const L = await log();
      assert.equal(L.heads.length, L.bodies, `${name}: every day of the log starts with its header`);
      assert.ok(L.heads.every(h => /^(Today|Yesterday|[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}(, \d{4})?)/.test(h)), `${name}: days read Today, Yesterday, Mon, Dec 7: ${L.heads.slice(0, 3)}`);
      assert.equal(L.rows, 20, `${name}: 20 rows to start`);
      assert.ok(L.lp.every(x => /^\d{1,2}:\d{2} [AP]M/.test(x)), `${name}: under a day, a row gives its time alone: ${L.lp[0]}`);
      const m = L.foot.match(/^< Page 1 of (\d+) >(\d{1,3}(?:,\d{3})*) records?/), all = m && +m[2].replace(/,/g, '');
      assert.ok(m && +m[1] === Math.ceil(all / 20) && +m[1] > 1, `${name}: the pager, Page 1 of as many twenties as there are rows: ${L.foot}`);
      assert.deepEqual(L.broken, [], `${name}: no part of a summary line breaks in two`);
      assert.ok(await p.locator(PREV).isDisabled(), `${name}: on page 1, Previous is off`);
      // a keyboard press on Next: page 2, focus still on Next; a day that runs over from page 1 heads page 2 with the
      // same totals (all of its rows)
      const go = async (sel, want) => {
        const b = p.locator(sel); await b.focus();
        assert.ok(await b.evaluate(x => x === document.activeElement), `${name}: ${sel} takes focus`);
        await p.keyboard.press('Enter');
        await p.waitForFunction(w => new RegExp('Page ' + w + ' of').test(document.querySelector('.ui-pg')?.textContent || ''), want, { timeout: 10000 })
          .catch(() => { throw new Error(`${name}: Enter on ${sel} did not show page ${want}`) });
        await p.waitForFunction(() => document.activeElement?.closest('.ui-pg'), null, { timeout: 10000 })
          .catch(async () => { throw new Error(`${name}: focus left the pager; it is on ${await p.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))}`) });
        return p.evaluate(() => document.activeElement.getAttribute('aria-label'));
      };
      assert.equal(await go(NEXT, 2), 'Next page', `${name}: after Next, focus stays on Next`);
      const L2 = await log();
      assert.equal(L2.rows, Math.min(20, all - 20), `${name}: page 2 holds the next 20 rows`);
      assert.equal(L2.heads.length, L2.bodies, `${name}: page 2: every day starts with its header`);
      assert.ok(L2.lp.every(x => /^\d{1,2}:\d{2} [AP]M/.test(x)), `${name}: page 2: a row gives its time alone`);
      assert.notDeepEqual(L2.lp, L.lp, `${name}: page 2 shows other rows`);
      if (L2.days[0] === L.days.at(-1)) assert.equal(L2.tots[0], L.tots.at(-1), `${name}: ${L.days.at(-1)} runs over to page 2, and heads it with the whole day's totals`);
      // back to page 1: Previous is off there, so focus moves to Next
      assert.equal(await go(PREV, 1), 'Next page', `${name}: back on page 1, focus moves to Next (Previous is off)`);
    }
  });

  await check('Touch (2hh): a finger slid across a chart reads the column under it (every column says what it is and a value) and filters nothing, a quick tap still filters; a sideways swipe turns a calendar\'s month; card titles blur under the phone header', async p => {
    await p.clock.install({ time: new Date('2026-12-16T15:00:00') });
    // a real finger, through Chrome's touch input: touch-action and the tap a browser makes from a touch both apply
    const cdp = await p.context().newCDPSession(p), T = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const slide = async (x0, y, dx, steps) => { await T('touchStart', [{ x: x0, y }]); for (let k = 1; k <= steps; k++) { await T('touchMove', [{ x: x0 + dx * k / steps, y }]); await p.waitForTimeout(16) } };
    const lift = async () => { await T('touchEnd', []); await p.waitForTimeout(450) };
    const cards = () => p.evaluate(() => [...document.querySelectorAll('.card')].map(c => c.innerText).join('|'));
    for (const name of ['JOURNAL', 'MEDITATE', 'TRAINING', 'nutrition', 'data-analytics', 'rewire']) {
      await p.goto(app(name));
      if (name === 'nutrition') await p.evaluate(() => doAct('demo'));
      else { await p.waitForFunction(() => typeof sample === 'function'); await p.evaluate(() => { sample(); render() }) }
      await p.waitForSelector('svg.chart title', { state: 'attached' }); await pictured(p, name); await p.waitForTimeout(1500);
      // every column of every chart says what it is and a value ("Dec 9, 2026: +$1,173.00"), a stretch of days too
      const bare = await p.evaluate(() => [...document.querySelectorAll('svg.chart,svg.radar')].flatMap(s => [...s.querySelectorAll('title')].filter(t => t.parentElement !== s))
        .map(t => UI.readout(t.textContent)).filter(r => !r[0] || !r[1]).map(r => r[1]));
      assert.deepEqual(bare.slice(0, 3), [], `${name}: a chart column whose title gives no value`);
      // a chart whose columns filter when tapped (NUTRITION's charts don't: its first), in the middle of the screen
      const box = await p.evaluate(() => { const s = [...document.querySelectorAll('svg.chart')].find(s => s.querySelector('.hit.pick')) || document.querySelector('svg.chart:has(title)');
        s.scrollIntoView({ block: 'center' }); const b = s.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, pick: !!s.querySelector('.hit.pick') } });
      await p.waitForTimeout(300);
      const before = await cards(), y = box.y + box.h / 2;
      // the reading: in the card's headline when it's on the screen (2ii: what over the value, the value the first " · "
      // part, a long one cut with "…"), else in the pill
      const reading = () => p.evaluate(() => { const q = document.querySelector('.ui-rd-pop'), on = document.querySelectorAll('svg.chart .ui-rd-on'), lab = document.querySelector('.ui-rd-lab'), big = document.querySelector('.ui-rd-big');
        const w = on[0] && UI.readout(on[0].querySelector(':scope>title').textContent), parts = w && w[1].split(' · ');
        return { show: !!big || !!q && q.classList.contains('ui-rd-show'), head: !!big, k: big ? lab.textContent : q?.querySelector('.ui-rd-k').textContent, v: big ? big.textContent : q?.querySelector('.ui-rd-v').textContent, on: on.length,
          want: w && (big ? [[w[0], ...parts.slice(1)].filter(Boolean).join(' · '), parts[0]] : w), i: on[0] ? [...on[0].parentElement.children].indexOf(on[0]) : -1 } });
      const says = (got, want) => got === want || got.endsWith('…') && want.startsWith(got.slice(0, -1).trimEnd());
      await slide(box.x + box.w * .2, y, box.w * .2, 6);
      const r1 = await until(p, reading, r => r.show);
      assert.ok(r1.show && r1.on === 1 && r1.v && says(r1.k, r1.want[0]) && says(r1.v, r1.want[1]), `${name}: a slide reads the column under the finger: ${JSON.stringify(r1)}`);
      for (let k = 1; k <= 6; k++) { await T('touchMove', [{ x: box.x + box.w * (.4 + k * .07), y }]); await p.waitForTimeout(16) }
      const r2 = await until(p, reading, r => r.show && r.i > r1.i);
      assert.ok(r2.show && r2.i > r1.i, `${name}: and follows it to the right: ${r1.i} → ${r2.i}`);
      await lift();
      const r3 = await until(p, reading, r => !r.show && r.on === 0);
      assert.ok(!r3.show && r3.on === 0, `${name}: lifting the finger puts the reading away`);
      assert.equal(await cards(), before, `${name}: reading a chart filters nothing`);
      if (box.pick) {
        // found again just before the tap (the page can move under the test: in REWIRE a weekly chart once sat where the
        // hour chart had been), and one that filters (an empty column has nothing to show)
        const hit = await p.evaluate(() => { const H = [...[...document.querySelectorAll('svg.chart')].find(s => s.querySelector('.hit.pick')).querySelectorAll('.hit.pick')], r = H[H.length >> 1].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } });
        await p.touchscreen.tap(hit.x, hit.y); await p.waitForTimeout(700);
        assert.notEqual(await until(p, cards, c => c !== before), before, `${name}: a quick tap on a column still filters to it`);
      }
      // the calendar: a swipe to the left is the next month, to the right the month before; a short drag springs back
      const cal = await p.evaluate(() => { const c = document.querySelector('.cal'); c.scrollIntoView({ block: 'center' }); const b = c.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } });
      await p.waitForTimeout(300);
      const month = () => p.evaluate(() => (document.querySelector('.cal').closest('.card').querySelector('button[aria-label="Next month"]').parentElement.textContent.match(/[A-Z][a-z]+ \d{4}/) || [''])[0]);
      const m0 = await month(), cy = cal.y + cal.h / 2, d = new Date(m0 + ' 1'), m1 = new Date(d.getFullYear(), d.getMonth() + 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
      await slide(cal.x + cal.w * .8, cy, -cal.w * .6, 8); await lift();
      assert.equal(await until(p, month, m => m === m1), m1, `${name}: a swipe to the left shows the next month (from ${m0})`);
      await slide(cal.x + cal.w * .5, cy, 30, 3); await lift();
      assert.equal(await month(), m1, `${name}: a short drag springs back`);
      assert.equal(await until(p, () => p.evaluate(() => document.querySelector('.cal').style.transform), t => !t), '', `${name}: and leaves the calendar where it was`);
      await slide(cal.x + cal.w * .2, cy, cal.w * .6, 8); await lift();
      assert.equal(await until(p, month, m => m === m0), m0, `${name}: a swipe to the right goes back to ${m0}`);
    }
    // the edge under the phone header: blurred and faded enough that a card title under the buttons can't be read
    const edge = await p.evaluate(() => { const e = document.querySelector('.ui-edge'), s = e && getComputedStyle(e); return s ? [s.display, s.backdropFilter || s.webkitBackdropFilter, parseFloat(s.height)] : null });
    assert.ok(edge && edge[0] !== 'none' && /blur\((1[0-9]|[2-9]\d)px\)/.test(edge[1]) && edge[2] >= 70, `the header's edge blurs the page under it: ${edge}`);
  });

  await check('Touch (2ii): a chart\'s reading takes its card\'s headline (nothing moves, lifting puts it back); a log row swiped left shows Delete, deletes with Undo, and a full swipe deletes at once; a tap still opens it', async p => {
    await p.clock.install({ time: new Date('2026-12-16T15:00:00') });
    const cdp = await p.context().newCDPSession(p), T = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const slide = async (x0, y, dx, steps) => { await T('touchStart', [{ x: x0, y }]); for (let k = 1; k <= steps; k++) { await T('touchMove', [{ x: x0 + dx * k / steps, y: y + (k % 2) }]); await p.waitForTimeout(16) } };
    const lift = async (ms = 450) => { await T('touchEnd', []); await p.waitForTimeout(ms) };
    for (const name of ['JOURNAL', 'MEDITATE', 'TRAINING', 'nutrition', 'data-analytics', 'rewire']) {
      await p.goto(app(name));
      if (name === 'nutrition') await p.evaluate(() => doAct('demo'));
      else { await p.waitForFunction(() => typeof sample === 'function'); await p.evaluate(() => { sample(); render() }) }
      await p.waitForSelector('svg.chart title', { state: 'attached' }); await pictured(p, name); await p.waitForTimeout(1500);
      // the headline: the first chart card with a big number and a label above it, both on the screen
      const hb = await p.evaluate(() => { const s = [...document.querySelectorAll('svg.chart,svg.radar')].filter(s => s.querySelector('title')).find(s => { const c = s.closest('.card'), b = c && [...c.querySelectorAll('.big')].filter(e => e.compareDocumentPosition(s) & 4).at(-1); return b && b.previousElementSibling });
        s.scrollIntoView({ block: 'center' }); const r = s.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } });
      await p.waitForTimeout(300);
      const card = () => p.evaluate(() => { const s = [...document.querySelectorAll('svg.chart,svg.radar')].filter(s => s.querySelector('title')).find(s => { const c = s.closest('.card'), b = c && [...c.querySelectorAll('.big')].filter(e => e.compareDocumentPosition(s) & 4).at(-1); return b && b.previousElementSibling }), c = s.closest('.card');
        return { html: c.innerHTML.replace(/ class="[^"]*\bui-rd[-\w]*[^"]*"/g, ''), boxes: [...c.children].map(e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join() }).join('|') } });
      const c0 = await card();
      await slide(hb.x + hb.w * .2, hb.y + hb.h / 2, hb.w * .3, 6);
      const h1 = await p.evaluate(() => ({ head: !!document.querySelector('.ui-rd-big'), pill: !!document.querySelector('.ui-rd-pop.ui-rd-show'), v: document.querySelector('.ui-rd-big')?.textContent }));
      const c1 = await card();
      assert.ok(h1.head && !h1.pill && h1.v, `${name}: the reading is in the card's headline, not the pill: ${JSON.stringify(h1)}`);
      assert.equal(c1.boxes, c0.boxes, `${name}: nothing in the card moves while it reads`);
      await lift();
      assert.equal((await p.evaluate(() => document.querySelector('.ui-rd-big,.ui-rd-lab'))), null, `${name}: lifting ends the headline reading`);
      // (the card as it was: its text, and no reading's style or class left on it)
      const c2 = await card();
      assert.equal(c2.html.replace(/ style=""/g, ''), c0.html.replace(/ style=""/g, ''), `${name}: lifting puts the headline back as it was`);
      // the log: LEARN's lessons can't be deleted, so they don't swipe
      const ROWS = 'table.ui-lg>tbody>tr:has(.ui-lgdel)';
      const row = (i = 0) => p.evaluate(([S, i]) => { const tr = document.querySelectorAll(S)[i] || document.querySelector('table.ui-lg>tbody>tr:not(.ui-dh)'); tr.scrollIntoView({ block: 'center' }); const r = tr.getBoundingClientRect(), d = tr.querySelector('.ui-lgdel'); return { x: r.x, y: r.y, w: r.width, h: r.height, id: d ? d.dataset.v || d.dataset.id : null } }, [ROWS, i]);
      const state = () => p.evaluate(S => { const a = document.querySelector('.ui-lg-act'); return { act: a ? Math.round(parseFloat(a.style.width)) : null, go: !!a && a.classList.contains('ui-lg-go'), ed: !!document.querySelector('dialog[open]:not(.ui-ghost),#modal:not(.hidden)'),
        undo: !!document.querySelector('.ui-undo.ui-on'), ids: [...document.querySelectorAll(S)].map(tr => { const d = tr.querySelector('.ui-lgdel'); return d.dataset.v || d.dataset.id }) } }, ROWS);
      await p.waitForTimeout(200);
      let b = await row(); await p.waitForTimeout(200); b = await row();
      if (name === 'data-analytics') {
        assert.equal(b.id, null, 'LEARN: a lesson has no delete of its own');
        await slide(b.x + b.w * .8, b.y + b.h / 2, -140, 8); await lift(300);
        assert.equal((await state()).act, null, 'LEARN: a lesson doesn\'t swipe');
        continue;
      }
      const y = b.y + b.h / 2, x0 = b.x + b.w * .8, id0 = b.id;
      // a partial swipe: the row stays open over its Delete (88 px), and opens no entry
      await slide(x0, y, -70, 8); await lift();
      let s = await until(p, state, s => s.act === 88);
      assert.ok(s.act === 88 && !s.ed, `${name}: a partial swipe leaves the row open over Delete: ${JSON.stringify({ act: s.act, ed: s.ed })}`);
      // a tap on the open row closes it, and opens nothing
      await p.touchscreen.tap(b.x + 40, y); await p.waitForTimeout(450); s = await until(p, state, s => s.act === null);
      assert.ok(s.act === null && !s.ed, `${name}: a tap on the open row closes it and opens nothing`);
      // Delete: the row goes, with Undo; Undo brings it back
      await slide(x0, y, -70, 8); await lift(); await p.touchscreen.tap(b.x + b.w - 30, y); await p.waitForTimeout(600); s = await until(p, state, s => s.undo && !s.ids.includes(id0));
      assert.ok(!s.ids.includes(id0) && s.undo && !s.ed, `${name}: Delete deletes the row and offers Undo`);
      await p.locator('.ui-undo.ui-on .ui-undo-b').tap(); await p.waitForTimeout(500);
      assert.ok((await until(p, state, s => s.ids.includes(id0))).ids.includes(id0), `${name}: Undo brings it back`);
      // a full swipe deletes at once
      b = await row(); await slide(b.x + b.w * .8, b.y + b.h / 2, -b.w * .75, 10); s = await until(p, state, s => s.go);
      assert.ok(s.go, `${name}: past half the row, Delete says it will delete`);
      await lift(600); s = await until(p, state, s => s.undo && !s.ids.includes(b.id));
      assert.ok(!s.ids.includes(b.id) && s.undo, `${name}: a full swipe deletes the row at once, with Undo`);
      await p.locator('.ui-undo.ui-on .ui-undo-b').tap(); await p.waitForTimeout(500);
      // an upright tablet's log is in the same rows (2zz), and they swipe too
      await p.setViewportSize({ width: 820, height: 1180 }); await p.waitForTimeout(300); await row(2); await p.waitForTimeout(200); b = await row(2);
      await slide(b.x + b.w * .8, b.y + b.h / 2, -70, 8); await lift(); s = await until(p, state, s => s.act === 88);
      assert.ok(s.act === 88 && !s.ed, `${name}: on an upright tablet a partial swipe leaves the row open over Delete: ${JSON.stringify({ act: s.act, ed: s.ed })}`);
      await p.touchscreen.tap(b.x + 40, b.y + b.h / 2); await until(p, state, s => s.act === null); await p.setViewportSize({ width: 402, height: 874 }); await p.waitForTimeout(300);
      // a quick tap on a row still opens its entry
      b = await row(1); await p.touchscreen.tap(b.x + 60, b.y + b.h / 2); await p.waitForTimeout(500);
      assert.ok((await until(p, state, s => s.ed)).ed, `${name}: a tap on a row still opens its entry`);
    }
  });

  await check('Touch (2jj): a log row swiped right opens a new entry like it (Log again), never adding one by itself; one held opens a menu by it (Edit, Log again, Delete), as do a right-click and the menu key; a tap still opens the entry', async p => {
    await p.clock.install({ time: new Date('2026-12-16T15:00:00') });
    const cdp = await p.context().newCDPSession(p), T = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const slide = async (x0, y, dx, steps) => { await T('touchStart', [{ x: x0, y }]); for (let k = 1; k <= steps; k++) { await T('touchMove', [{ x: x0 + dx * k / steps, y: y + (k % 2) }]); await p.waitForTimeout(16) } };
    const lift = async (ms = 450) => { await T('touchEnd', []); await p.waitForTimeout(ms) };
    const hold = async b => { await T('touchStart', [{ x: b.x + b.w * .4, y: b.y + b.h / 2 }]); await p.waitForTimeout(650) };
    // what a new entry "like it" carries over, per app: [the form's field, the entry's own]
    const LIKE = {
      JOURNAL: id => [document.querySelector('#tf [name=contract]')?.value, S.trades.find(x => x.id === id).contract],
      MEDITATE: id => [document.querySelector('#tf [name=mins]')?.value, String(S.log.find(x => x.id === id).mins)],
      TRAINING: id => [document.querySelector('#tf [name=ex]')?.value, S.log.find(x => x.id === id).ex],
      nutrition: id => { const m = meals.find(x => x.id === id); return m.kind === 'bowl' ? [document.querySelector('#f_servings')?.value, String(m.servings)] : [document.querySelector('#q_name')?.value, m.name] },
      rewire: id => { const e = S.log.find(x => x.id === id), f = document.querySelector('#ef,#df'); return e.t === 'done' ? [f?.elements.amt?.value, String(e.amt ?? '')] : [f?.elements.t?.value, e.t] },
    };
    for (const name of ['JOURNAL', 'MEDITATE', 'TRAINING', 'nutrition', 'data-analytics', 'rewire']) {
      await p.goto(app(name));
      if (name === 'nutrition') await p.evaluate(() => doAct('demo'));
      else { await p.waitForFunction(() => typeof sample === 'function'); await p.evaluate(() => { sample(); render() }) }
      await p.waitForSelector('table.ui-lg>tbody>tr:not(.ui-dh)', { state: 'attached' }); await pictured(p, name); await p.waitForTimeout(1200);
      const ROWS = 'table.ui-lg>tbody>tr:has(.ui-lgagain)';
      const row = (i = 0) => p.evaluate(([S, i]) => { const tr = document.querySelectorAll(S)[i] || document.querySelector('table.ui-lg>tbody>tr:not(.ui-dh)'); tr.scrollIntoView({ block: 'center' }); const r = tr.getBoundingClientRect(), a = tr.querySelector('.ui-lgagain'); return { x: r.x, y: r.y, w: r.width, h: r.height, id: a ? a.dataset.v || a.dataset.id : null } }, [ROWS, i]);
      const state = () => p.evaluate(() => { const a = document.querySelector('.ui-lg-lead'), pop = document.querySelector('.ui-cm-pop'), its = pop ? [...pop.querySelectorAll('[role=menuitem]')] : [], r = pop?.getBoundingClientRect();
        return { lead: a ? Math.round(parseFloat(a.style.width)) : null, go: !!a && a.classList.contains('ui-lg-go'), ed: !!document.querySelector('dialog[open]:not(.ui-ghost),#modal:not(.hidden)'),
          title: document.querySelector('dialog[open] h3,#modal:not(.hidden) h3')?.textContent || '', n: typeof meals !== 'undefined' ? meals.length : (S.trades || S.log || []).length,
          menu: its.map(b => b.textContent).join(), at: its.map(b => { const q = b.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2] }), box: r && [r.x, r.y, r.width, r.height].map(Math.round),
          lit: !!document.querySelector('tr.ui-cm-row'), undo: !!document.querySelector('.ui-undo.ui-on'), focus: document.activeElement?.textContent.trim() } });
      const close = () => p.evaluate(() => { const d = document.querySelector('dialog[open]'); if (d) d.close(); else if (typeof closeModal === 'function') closeModal() }).then(() => p.waitForTimeout(400));
      await p.waitForTimeout(200);
      let b = await row(); await p.waitForTimeout(200); b = await row();
      if (name === 'data-analytics') {   // LEARN's lessons: neither logged again nor deleted, so no swipe right and no menu
        assert.equal(b.id, null, 'LEARN: a lesson has no Log again of its own');
        await slide(b.x + b.w * .2, b.y + b.h / 2, 140, 8); await lift(300); await hold(b); const s = await state(); await lift(300);
        assert.ok(s.lead === null && !s.menu, `LEARN: a lesson doesn't swipe right, and a hold opens no menu: ${JSON.stringify({ lead: s.lead, menu: s.menu })}`);
        continue;
      }
      const n0 = (await state()).n;
      // a partial swipe right: the row stays open over Log again (88 px), and opens nothing
      await slide(b.x + b.w * .2, b.y + b.h / 2, 70, 8); await lift(); let s = await until(p, state, s => s.lead === 88);
      assert.ok(s.lead === 88 && !s.ed, `${name}: a partial swipe right leaves the row open over Log again: ${JSON.stringify({ lead: s.lead, ed: s.ed })}`);
      // a tap on it: the row slides back, and the app's own form opens on a new entry like that one, for now
      await p.touchscreen.tap(b.x + 40, b.y + b.h / 2); await p.waitForTimeout(700); s = await until(p, state, s => s.ed && s.lead === null);
      let [got, want] = await p.evaluate(LIKE[name], b.id);
      assert.ok(s.ed && s.lead === null && got === want && !/^Edit/.test(s.title), `${name}: Log again opens a new entry like it: ${JSON.stringify({ title: s.title, got, want, lead: s.lead })}`);
      await close(); assert.equal((await state()).n, n0, `${name}: Log again, closed, adds nothing`);
      // a full swipe right opens it at once
      b = await row(1); await slide(b.x + b.w * .2, b.y + b.h / 2, b.w * .7, 10); s = await until(p, state, s => s.go);
      assert.ok(s.go, `${name}: past half the row, Log again says it will open`);
      await lift(700); s = await until(p, state, s => s.ed); [got, want] = await p.evaluate(LIKE[name], b.id);
      assert.ok(s.ed && got === want, `${name}: a full swipe right opens a new entry like it at once: ${JSON.stringify({ got, want })}`);
      await close();
      // held still: its menu, by the row and not under the finger, the row lit; it stays open when the finger lifts
      b = await row(0); await hold(b); s = await until(p, state, s => s.menu && s.lit); await lift(300); const s2 = await state();
      assert.ok(s.menu === 'Edit,Log again,Delete' && s.lit && s2.menu && !s2.ed && (s.box[1] >= b.y + b.h || s.box[1] + s.box[3] <= b.y),
        `${name}: a held row opens its menu by it, and lifting keeps it open: ${JSON.stringify({ menu: s.menu, lit: s.lit, after: s2.menu, ed: s2.ed, box: s.box, row: [b.y, b.h] })}`);
      // Log again from it
      await p.touchscreen.tap(...s2.at[1]); await p.waitForTimeout(700); s = await until(p, state, s => s.ed && !s.menu); [got, want] = await p.evaluate(LIKE[name], b.id);
      assert.ok(s.ed && !s.menu && got === want && !/^Edit/.test(s.title), `${name}: the menu's Log again opens a new entry like it: ${JSON.stringify({ title: s.title, got, want })}`);
      await close();
      // held, then the finger slid onto Edit and lifted there: the entry opens to edit
      b = await row(1); await hold(b); s = await until(p, state, s => s.menu); const [ex, ey] = s.at[0], fx = b.x + b.w * .4, fy = b.y + b.h / 2;
      for (let k = 1; k <= 6; k++) { await T('touchMove', [{ x: fx + (ex - fx) * k / 6, y: fy + (ey - fy) * k / 6 }]); await p.waitForTimeout(20) }
      await lift(700); s = await until(p, state, s => s.ed && !s.menu);
      assert.ok(s.ed && !s.menu && !/^New|^Log /.test(s.title), `${name}: sliding onto Edit and lifting opens the entry: ${JSON.stringify({ title: s.title, menu: s.menu })}`);
      await close();
      // a tap beside it closes it, and opens nothing (even on another row)
      b = await row(0); await hold(b); s = await until(p, state, s => s.menu); await lift(300);
      await p.touchscreen.tap(Math.min(395, s.box[0] + s.box[2] + 30), s.box[1] + 30); await p.waitForTimeout(500); s = await until(p, state, s => !s.menu && !s.lit);
      assert.ok(!s.menu && !s.lit && !s.ed, `${name}: a tap beside the menu closes it and opens nothing: ${JSON.stringify({ menu: s.menu, ed: s.ed })}`);
      // Delete from it: the entry goes, with Undo
      b = await row(0); await hold(b); s = await until(p, state, s => s.menu); await lift(300); await p.touchscreen.tap(...s.at[2]); await p.waitForTimeout(600); s = await until(p, state, s => s.undo && s.n === n0 - 1);
      assert.ok(s.n === n0 - 1 && s.undo && !s.ed, `${name}: the menu's Delete deletes, with Undo: ${JSON.stringify({ n: s.n, n0, undo: s.undo })}`);
      await p.locator('.ui-undo.ui-on .ui-undo-b').tap(); await p.waitForTimeout(500);
      assert.equal((await until(p, state, s => s.n === n0)).n, n0, `${name}: Undo brings it back`);
      // a right-click opens it at the pointer; Escape closes it
      b = await row(0); await p.mouse.click(b.x + 150, b.y + b.h / 2, { button: 'right' }); await p.waitForTimeout(300); s = await until(p, state, s => s.menu);
      assert.ok(s.menu === 'Edit,Log again,Delete' && Math.abs(s.box[0] - (b.x + 150)) <= 1 && Math.abs(s.box[1] - (b.y + b.h / 2)) <= 1 && !s.ed, `${name}: a right-click opens the menu at the pointer: ${JSON.stringify({ box: s.box, at: [b.x + 150, b.y + b.h / 2] })}`);
      await p.keyboard.press('Escape'); await p.waitForTimeout(200);
      assert.equal((await until(p, state, s => !s.menu)).menu, '', `${name}: Escape closes it`);
      // the menu key on a row's chevron: focus on Edit, the arrows move it, Escape goes back to the chevron
      await p.evaluate(S => document.querySelector(S + ' .ui-open').focus(), ROWS); await p.keyboard.press('ContextMenu'); await p.waitForTimeout(300);
      const f1 = (await until(p, state, s => s.focus === 'Edit')).focus; await p.keyboard.press('ArrowDown'); const f2 = (await state()).focus; await p.keyboard.press('End'); const f3 = (await state()).focus;
      await p.keyboard.press('Escape'); await p.waitForTimeout(200);
      const back = await p.evaluate(() => document.activeElement.classList.contains('ui-open'));
      assert.ok(f1 === 'Edit' && f2 === 'Log again' && f3 === 'Delete' && back, `${name}: the menu key opens it on the row, arrows move, Escape goes back: ${JSON.stringify({ f1, f2, f3, back })}`);
      // a quick tap on a row still opens its entry
      b = await row(1); await p.touchscreen.tap(b.x + 60, b.y + b.h / 2); await p.waitForTimeout(500);
      assert.ok((await until(p, state, s => s.ed)).ed, `${name}: a tap on a row still opens its entry`);
    }
  });

  await check('Numbers (2jj): every number field opens a number pad (numeric for whole numbers, decimal for the rest, as a text field); a comma typed in a decimal one becomes a point, one out of range or off its step stops Save, and NUTRITION catches one that is no number', async p => {
    for (const name of ['JOURNAL', 'MEDITATE', 'TRAINING', 'nutrition', 'data-analytics', 'rewire']) {
      const src = await (await p.request.get(app(name))).text(), tags = src.match(/<input[^>]*>/g).filter(t => /type="number"|inputmode="decimal"/.test(t));
      const bad = tags.filter(t => /type="number"/.test(t) ? !/inputmode="numeric"/.test(t) || /step="(any|\d*\.\d+)"|min="\d*\.\d+"/.test(t) : /type="(?!text")/.test(t));
      assert.deepEqual(bad, [], `${name}: a number field without its pad, or a decimal one a phone's comma can't type in`);
    }
    await p.clock.install({ time: new Date('2026-12-16T15:00:00') });
    await p.goto(app('MEDITATE')); await p.waitForFunction(() => typeof sample === 'function'); await p.evaluate(() => { sample(); render(); entryForm() });
    const f = p.locator('#tf [name=pre]'), msg = () => p.evaluate(() => document.querySelector('#tf [name=pre]').validationMessage);
    await f.click(); await f.pressSequentially('7,5');
    assert.equal(await f.inputValue(), '7.5', 'MEDITATE: a comma typed in a rating becomes a point');
    assert.equal(await msg(), '', 'MEDITATE: 7.5 is a rating');
    for (const [v, m] of [['7,3', 'steps of 0.5, like 7 or 7.5'], ['11', 'from 1 to 10'], ['abc', 'Enter a number']]) {
      await f.fill(''); await f.pressSequentially(v);
      assert.ok((await msg()).includes(m), `MEDITATE: "${v}" is caught: ${await msg()}`);
    }
    await p.locator('#tf [name=mins]').fill('20'); const n0 = await p.evaluate(() => S.log.length);
    await f.fill(''); await f.pressSequentially('7,3'); await p.locator('#tf button:not([type=button])').last().click(); await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => S.log.length), n0, 'MEDITATE: a rating off its step stops Save');
    await f.fill(''); await f.pressSequentially('7,5'); await p.locator('#tf button:not([type=button])').last().click(); await p.waitForTimeout(300);
    assert.deepEqual(await p.evaluate(() => [S.log.length, S.log.at(-1).pre]), [n0 + 1, 7.5], 'MEDITATE: "7,5" saves as 7.5');
    await p.goto(app('nutrition')); await p.evaluate(() => { doAct('demo'); quickForm() }); await p.waitForTimeout(300);
    await p.locator('#q_name').fill('Test food'); await p.locator('#q_kcal').click(); await p.locator('#q_kcal').pressSequentially('120,5');
    assert.equal(await p.locator('#q_kcal').inputValue(), '120.5', 'NUTRITION: a comma typed in kcal becomes a point');
    await p.locator('#q_p').fill('abc'); const m0 = await p.evaluate(() => meals.length);
    await p.evaluate(() => saveQuick('')); await p.waitForTimeout(300);
    assert.ok(await p.evaluate(m0 => meals.length === m0 && document.activeElement?.id === 'q_p', m0), 'NUTRITION: a number that can\'t be read stops Save, and is focused');
  });

  await check('Haptics (2ff): a main button and a choice tick, an everyday button does not, a delete ticks twice, nothing before the first touch; an iPhone ticks by its switch', async p => {
    const kit = '<div style="position:fixed;left:0;top:220px;z-index:99999;background:#fff"><button class="pri" id="h1">Save</button> <button id="h2">Export</button> <button id="h3" aria-pressed="false">Long</button></div>';
    // Android: navigator.vibrate, recorded. The page's "touched yet" is the test's: Playwright's evaluate counts as a touch
    await p.addInitScript(() => { window.__hap = []; navigator.vibrate = v => (window.__hap.push(JSON.stringify(v)), true);
      window.__act = false; Object.defineProperty(Navigator.prototype, 'userActivation', { configurable: true, get: () => ({ hasBeenActive: window.__act, isActive: window.__act }) }) });
    await p.goto(app('JOURNAL')); await p.waitForFunction(() => window.UI && UI.haptic);
    await p.evaluate(() => UI.undo('Nothing', () => {}));
    assert.deepEqual(await p.evaluate(() => __hap.splice(0)), [], 'nothing before the page is touched');
    await p.evaluate(() => { window.__act = true });
    await p.evaluate(k => document.body.insertAdjacentHTML('beforeend', k), kit);
    const taps = [];
    for (const id of ['h1', 'h2', 'h3']) { await p.click('#' + id); await p.waitForTimeout(90); taps.push(await p.evaluate(() => __hap.splice(0))); }
    assert.deepEqual(taps, [['12'], [], ['8']], 'a main button, an everyday one, a choice');
    await p.evaluate(() => UI.undo('Trade deleted', () => {}));
    assert.deepEqual(await p.evaluate(() => __hap.splice(0)), ['[20,70,20]'], 'a delete');
    // an iPhone: no vibration API; a hidden switch control flips, which iOS answers with a tick
    const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1' });
    await ctx.route(/cdnjs|jsdelivr|youtube|ytimg|fonts\.g|gstatic/, r => r.abort());
    const q = await ctx.newPage();
    await q.addInitScript(() => { delete Navigator.prototype.vibrate; window.__sw = 0; const c = HTMLElement.prototype.click;
      HTMLElement.prototype.click = function () { if (this.tagName === 'LABEL' && this.querySelector('input[switch]')) window.__sw++; return c.call(this) } });
    await q.goto(app('JOURNAL')); await q.waitForFunction(() => window.UI && UI.haptic);
    await q.evaluate(k => document.body.insertAdjacentHTML('beforeend', k), kit);
    const ticks = [];
    for (const id of ['h1', 'h2', 'h3']) { await q.click('#' + id); await q.waitForTimeout(90); ticks.push(await q.evaluate(() => { const n = __sw; __sw = 0; return n })); }
    await q.evaluate(() => UI.undo('Trade deleted', () => {})); await q.waitForTimeout(250);
    ticks.push(await q.evaluate(() => __sw));
    assert.equal(await q.evaluate(() => document.head.querySelectorAll('input[switch]').length), 0, 'the switch is gone again');
    await ctx.close();
    assert.deepEqual(ticks, [1, 0, 1, 2], 'iPhone: a main button, an everyday one, a choice, a delete (two ticks)');
  });

  await check("A row's i (2ff): a tap says what it means in a toast, and leaves its row alone", async p => {
    await p.goto(app('data-analytics')); await p.waitForFunction(() => typeof sample === 'function'); await p.evaluate(() => { sample(); render() });
    const pick = p.locator('.pick:has(i.q[title])').first(); await pick.waitFor();
    const q = pick.locator('i.q'); await q.scrollIntoViewIfNeeded();
    // the header's own Start comes back once the page's has scrolled away, and the rows move 16 px as it does, almost the
    // i's own size: the tap waits until the i has been still for 0.4 s
    let was; await settled(p, async () => [(await q.boundingBox()).y], ([y]) => { const still = y === was; was = y; return still });
    const [title, before] = [await q.getAttribute('title'), await pick.getAttribute('aria-pressed')];
    await q.tap(); await p.waitForTimeout(300);
    assert.ok((await p.locator('.ui-toast:not(.ui-undo)').textContent()).includes(title), 'the toast says what its title says');
    assert.equal(await p.locator('.pick:has(i.q[title])').first().getAttribute('aria-pressed'), before, 'the row is not toggled');
  });

  await check('The month bar (2ff): on a 360 px phone the arrows, the month, Today and Week sit on one line, September too; a long account number fits its field', async p => {
    await p.setViewportSize({ width: 360, height: 780 });
    await p.clock.install({ time: new Date('2026-12-11T16:00:00') });
    for (const name of ['JOURNAL', 'nutrition']) {
      await p.goto(app(name));
      if (name === 'nutrition') await p.evaluate(() => doAct('demo')); else { await p.waitForFunction(() => typeof sample === 'function'); await p.evaluate(() => sample()) }
      const bar = p.locator('.calf>div:has(>[aria-label="Previous month"])').first(); await bar.waitFor();
      for (let i = 0; i < 3; i++) await p.locator('.calf [aria-label="Previous month"]').first().click();
      const r = await bar.evaluate(d => ({ m: d.querySelector('b').textContent, mid: [...d.children].map(e => { const b = e.getBoundingClientRect(); return Math.round(b.top + b.height / 2) }) }));
      assert.match(r.m, /^September/, name);
      assert.ok(Math.max(...r.mid) - Math.min(...r.mid) <= 2, `${name}: one line (${r.mid})`);
    }
    await p.goto(app('JOURNAL')); await p.waitForFunction(() => typeof sample === 'function'); await p.evaluate(() => sample());
    await p.evaluate(() => tradeForm(S.trades.find(t => t.account === 'LIVE-6513891'))); await p.locator('#tf [name=account]').waitFor();
    assert.ok(await p.locator('#tf [name=account]').evaluate(i => i.value === 'LIVE-6513891' && i.scrollWidth <= i.clientWidth), 'LIVE-6513891 shows whole');
  });

  await check('A check-out, or Sample data\'s year of sleep, that can\'t be saved says why: before, Check out did nothing and Sample data said it had all loaded', async p => {
    await open(p, '2026-12-26T22:30:00');
    // the check-ins live in the database alone and it has stopped answering (db.js refuses the save, and says why)
    await p.evaluate(() => { const s = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) {
      if (this === localStorage && k === 'isx.checkin.v1') throw new Error('The database stopped answering; close the app and open it again'); return s.call(this, k, v) } });
    await p.evaluate(() => { document.querySelectorAll('dialog[open]').forEach(d => d.close()); drawToday() });
    await tap(p, '#today [data-ci=out]');
    assert.equal(await screen(p), null, 'no night screen: nothing was saved');
    assert.match(await p.evaluate(() => document.querySelector('.ui-toast')?.textContent || ''), /^Not saved: The database stopped answering/, 'and it says why');
    await tap(p, '#today [data-tset]'); await tap(p, 'dialog.tsd [data-ts=sample]'); await p.click('dialog.ui-cf:not(.tsd) [data-cf=yes]');
    await p.waitForFunction(() => /Sample data loaded/.test(document.querySelector('.ui-toast')?.textContent || ''), null, { timeout: 60000 });
    assert.match(await p.evaluate(() => document.querySelector('.ui-toast').textContent), /, but not your sleep: The database stopped answering/, 'Sample data says the sleep wasn\'t saved');
  });

  // ---- ready for every day (ARCHITECTURE.md 2oo to 2uu) ----
  // one app alone at this time, holding only this
  const alone = async (p, dir, time, data = {}) => {
    await p.clock.install({ time: new Date(time) });
    await p.addInitScript(d => { if (self !== top) return; if (!sessionStorage.planted) { sessionStorage.planted = 1; for (const k in d) localStorage.setItem(k, JSON.stringify(d[k])) } }, data);
    await goApp(p, dir);
  };
  const text = (p, sel) => p.evaluate(s => (document.querySelector(s)?.innerText || '').replace(/\s+/g, ' ').trim(), sel);
  const shutAll = p => p.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close()));
  const J0 = o => ({ 'isx.journal.v1': { trades: [], notes: {}, plans: {}, reviews: {}, roll: 18, maxLoss: 0, ...o } });
  const deal = (id, time, entry, exit) => ({ id, account: 'A1', contract: 'MNQH7', side: 'Long', qty: 1, entry, exit, open: ms(time) - 6e4, close: ms(time), mult: 2, fee: 0, comm: 0, note: '' });

  await check('Settings › Remove (2oo): the sample goes from every app and your sleep, what you added stays, REWIRE counts from today; Undo puts it all back', async p => {
    await open(p, '2027-01-01T15:00:00'); await sampleAll(p);
    await p.waitForFunction(() => /Sample data loaded/.test(document.querySelector('.ui-toast')?.textContent || ''), null, { timeout: 45000 });
    // one of your own in four of them: a session, a trade, an urge, and this morning's sleep put right
    const fr = dir => p.frames().find(f => f !== p.mainFrame() && f.url().includes('/' + dir + '/'));
    await fr('MEDITATE').evaluate(() => { S.log.push({ id: uid(), at: Date.now(), kind: 'M', tech: 'Breath counting', mins: 12, pre: null, post: null, depth: null, note: 'mine' }); save() });
    await fr('JOURNAL').evaluate(() => { S.trades.push({ id: uid(), account: 'A1', contract: 'MNQH7', side: 'Long', qty: 1, entry: 21000, exit: 21010, open: Date.now() - 6e4, close: Date.now(), mult: 2, fee: 0, comm: 0, note: 'mine' }); save() });
    await fr('rewire').evaluate(() => { S.log.push({ id: uid(), t: 'resist', at: Date.now(), b: S.bad[0].id, int: 5 }); save() });
    await p.waitForTimeout(1300); await tap(p, '#today [data-ci=edit]'); await tap(p, 'dialog.slp [data-slp=save]'); await shutAll(p);
    const count = () => p.evaluate(() => { const j = k => JSON.parse(localStorage.getItem(k) || 'null'), c = j('isx.checkin.v1'), w = j('isx.rewire.v1');
      return { mind: j('isx.mind.v1').log.length, training: j('isx.training.v1').log.length, nutrition: j('nj.meals.v1').length, learn: j('xl.sessions.v1').length + j('xl.events.v1').length, journal: j('isx.journal.v1').trades.length, rewire: w.log.length, habits: w.bad.length + w.good.length, nights: c.log.length, outs: c.outs.length } });
    const before = await count(); assert.ok(Object.entries(before).every(([k, n]) => k === 'habits' ? n === 4 : n > 200), JSON.stringify(before));
    await tap(p, '#today [data-tset]'); await tap(p, 'dialog.tsd [data-ts=unsample]');
    assert.match(await text(p, 'dialog.ui-cf[open]:not(.tsd)'), /What you added stays: Mind 1, Journal 1, Rewire 1, Sleep 1\. Your REWIRE habits stay, counting from today\./);
    await tap(p, 'dialog.ui-cf:not(.tsd) [data-cf=yes]'); await p.waitForSelector('.ui-undo.ui-on', { timeout: 45000 }); await p.waitForTimeout(400);
    assert.deepEqual(await count(), { mind: 1, training: 0, nutrition: 0, learn: 0, journal: 1, rewire: 1, habits: 4, nights: 1, outs: 0 }, 'yours alone');
    assert.equal(await p.$eval('.ui-toast:not(.ui-undo)', e => e.classList.contains('ui-on') && e.textContent), false, 'the toast that said it was under way is gone');
    assert.ok(await p.evaluate(() => Date.now() - JSON.parse(localStorage.getItem('isx.rewire.v1')).bad[0].start) < 36e5, 'clean from today, not since last year');
    await p.click('.ui-undo-b'); await p.waitForTimeout(1500);
    assert.deepEqual(await count(), before, 'Undo');
  });

  await check('Remove (2oo) with two old samples, one loaded on each device before they synced: both go whole, the habit they doubled is one again, and an import and a repeated workout of mine stay', async p => {
    const KEYS = ['isx.mind.v1', 'isx.journal.v1', 'isx.training.v1', 'nj.meals.v1', 'nj.settings.v1', 'xl.progress.v1', 'xl.events.v1', 'xl.sessions.v1', 'isx.rewire.v1', 'isx.checkin.v1'];
    // a device's sample as it was before its records were marked: the same ids without the mark
    const load = async () => { await shutAll(p); await p.evaluate(() => drawToday()); await sampleAll(p); await p.waitForFunction(() => /Sample data loaded/.test(document.querySelector('.ui-toast')?.textContent || ''), null, { timeout: 45000 }); await p.waitForTimeout(1200);
      return p.evaluate(K => Object.fromEntries(K.map(k => [k, JSON.parse((localStorage.getItem(k) || 'null').replace(/"smp([0-9a-z]{9,})"/g, '"$1"'))])), KEYS) };
    await open(p, '2026-12-30T20:10:00'); const phone = await load();
    await tap(p, '#today [data-tset]'); await tap(p, 'dialog.tsd [data-ts=unsample]'); await tap(p, 'dialog.ui-cf:not(.tsd) [data-cf=yes]'); await p.waitForSelector('.ui-undo.ui-on', { timeout: 45000 });
    await p.clock.setSystemTime(new Date('2026-12-31T16:40:00')); await p.reload(); await today(p); await p.waitForTimeout(600); const mac = await load();
    const id = (time, n) => Date.parse(time + '-05:00').toString(36) + 'own' + n, at = (d, h) => Date.parse(`2026-12-${d}T${h}:00-05:00`);
    await p.evaluate(([phone, mac, mine]) => {   // what sync makes of the two (sync.js)
      for (const k in phone) { const del = new Set(), x = ISXSync.dedupe(ISXSync.merge(undefined, phone[k], mac[k], del), del); mine[k]?.forEach(([f, r]) => x[f].push(...r)); localStorage.setItem(k, JSON.stringify(x)) }
    }, [phone, mac, {
      // mine, each made in one moment: three sessions from a file, Thursday's workout logged again, and a trade
      'isx.mind.v1': [['log', [28, 29, 30].map(d => ({ id: id('2026-12-31T21:00:00', d), at: at(d, '07:30'), kind: 'M', tech: 'Breath counting', mins: 12, pre: 5, post: 6, depth: 5, note: '' }))]],
      'isx.training.v1': [['log', [0, 1, 2, 3, 4].map(i => ({ id: id('2026-12-31T18:00:00', i), at: at(31, '17:24') + i * 9 * 6e4, ex: 'Bench press', type: 'W', sets: 1, reps: 5, load: 135, dist: 0, mins: 0, rpe: null, note: '' }))]],
      'isx.journal.v1': [['trades', [deal(id('2026-12-31T15:00:00', 1), '2026-12-31T14:59:00', 21000, 21010)]]] }]);
    await p.clock.setSystemTime(new Date('2027-01-01T08:00:00')); await p.reload(); await today(p); await p.waitForTimeout(800); await shutAll(p);
    const has = () => p.evaluate(() => { const j = k => JSON.parse(localStorage.getItem(k) || 'null') || {}, n = x => (x || []).length, w = j('isx.rewire.v1');
      return { mind: n(j('isx.mind.v1').log), training: n(j('isx.training.v1').log), journal: n(j('isx.journal.v1').trades), nutrition: n(j('nj.meals.v1')), learn: n(j('xl.sessions.v1')) + n(j('xl.events.v1')), rewire: n(w.log), nights: n(j('isx.checkin.v1').log), habits: [...w.bad, ...w.good].map(h => h.name).join() } });
    const both = await has(); assert.equal(both.habits.split(',')[0], both.habits.split(',')[1], 'the two samples doubled the habit: ' + both.habits);
    await tap(p, '#today [data-tset]'); await tap(p, 'dialog.tsd [data-ts=unsample]');
    assert.match(await text(p, 'dialog.ui-cf[open]:not(.tsd)'), /What you added stays: Mind 3, Train 5, Journal 1\. Your REWIRE habits stay/);
    await tap(p, 'dialog.ui-cf:not(.tsd) [data-cf=yes]'); await p.waitForSelector('.ui-undo.ui-on', { timeout: 45000 }); await p.waitForTimeout(400);
    assert.deepEqual(await has(), { mind: 3, training: 5, journal: 1, nutrition: 0, learn: 0, rewire: 0, nights: 0, habits: both.habits.split(',').slice(1).join() });
    await p.click('.ui-undo-b'); await p.waitForTimeout(1500); assert.deepEqual(await has(), both, 'Undo');
  });

  await check('A session on the bar (2rr) leaves the other sheet alone: a note typed while a rest, a meditation or an urge runs out is kept, and what comes next waits for it', async p => {
    const type = async words => { await p.evaluate(() => ACT.note()); await p.waitForTimeout(400); await p.locator('dialog[open] textarea').first().pressSequentially(words) };
    const note = () => p.evaluate(() => document.querySelector('dialog[open] textarea')?.value), saved = k => p.evaluate(k => Object.values(JSON.parse(localStorage.getItem(k)).notes), k), head = () => text(p, 'dialog[open] h3');
    // TRAINING: a set logged, its rest on the bar
    await alone(p, 'TRAINING', '2027-01-04T07:30:00', { 'isx.training.v1': { log: [], notes: {}, wu: 'lb', du: 'mi', goal: 4 } });
    await tap(p, '[data-ui-nx=go]'); await tap(p, '#sf button.pri'); await p.fill('#ir', '5'); await p.fill('#il', '135'); await tap(p, '#ls'); await p.keyboard.press('Escape'); await p.waitForTimeout(500);
    await type('Right shoulder tight'); await p.clock.runFor(95000); await p.waitForTimeout(300);
    assert.equal(await note(), 'Right shoulder tight', 'TRAINING: the rest is over'); await tap(p, 'dialog[open] button.pri'); await p.waitForTimeout(500);
    assert.deepEqual(await saved('isx.training.v1'), ['Right shoulder tight']); await tap(p, '[data-ui-nx=go]'); assert.match(await text(p, 'dialog[open] #ls'), /^Log set/, 'and Return opens the workout');
    // MIND: five minutes of breathing on the bar, ending under the note
    await goApp(p, 'MEDITATE');
    await p.evaluate(() => { R = { kind: 'M', tech: 'Breath focus', target: 5, bells: 0, lb: 0, pi: -1, settle: false, voice: false, note: '', intent: '', pre: 5, start: Date.now(), t0: Date.now(), paused: null }; keepRun(); runView() }); await p.waitForTimeout(400);
    await p.keyboard.press('Escape'); await p.waitForTimeout(400); await type('Calm before the open'); await p.clock.runFor(302000); await p.waitForTimeout(300);
    assert.equal(await note(), 'Calm before the open', 'MIND: the session is over'); await tap(p, 'dialog[open] button.pri'); await p.waitForTimeout(1200);
    assert.deepEqual(await saved('isx.mind.v1'), ['Calm before the open']); assert.ok(await p.$('dialog[open] #wf'), 'then the session asks how it went');
    // REWIRE: an urge surfed for ten minutes
    await goApp(p, 'rewire');
    await p.evaluate(() => { S.bad = [{ id: 'h1', name: 'Scrolling', why: '', cost: '', unit: '$', goal: 30, start: Date.now() - 864e5, reps: ['Go for a walk'] }]; save(); render(); ACT.urge() }); await p.waitForTimeout(500);
    await tap(p, 'dialog[open] [data-n=int] [data-r="7"]'); await tap(p, '#uf .pri'); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    await type('Tired after work'); await p.clock.runFor(11 * 6e4); await p.waitForTimeout(300);
    assert.equal(await note(), 'Tired after work', 'REWIRE: the ten minutes are over'); await tap(p, 'dialog[open] button.pri'); await p.waitForTimeout(1200);
    assert.deepEqual(await saved('isx.rewire.v1'), ['Tired after work']); assert.match(await head(), /./, 'then the urge asks how it went'); assert.ok(await p.$('dialog[open] #of'));
  });

  await check('The first days are judged fairly (2ss): a week begun on a Friday has no missed Monday, one still running is not behind, and a day at 2 PM says what is left of it', async p => {
    const sit = (day, h) => ({ id: 'm' + day, at: ms(`2027-01-0${day}T0${h}:00:00`), kind: 'M', tech: 'Breath counting', mins: 10, pre: 5, post: 7, depth: 6, note: '' });
    await alone(p, 'MEDITATE', '2027-01-03T10:00:00', { 'isx.mind.v1': { log: [sit(1, 8), sit(2, 8)], notes: {}, goal: 70 },
      'nj.meals.v1': [{ id: 'q1', time: new Date(ms('2027-01-03T08:00:00')).toISOString(), kind: 'quick', name: 'Oats', kcal: 600, p: 30, c: 80, f: 15 }], 'xl.sessions.v1': [{ id: 's1', time: new Date(ms('2027-01-03T08:30:00')).toISOString(), min: 10, lessons: [], tracks: [] }],
      ...J0({ trades: [deal('t1', '2027-01-04T10:00:00', 21000, 21010), deal('t2', '2027-01-05T10:00:00', 21000, 21020)] }) });
    await p.evaluate(() => ACT.week()); await p.waitForTimeout(400); const week = await text(p, '.ui-wr');
    assert.match(week, /20 min over 2 sessions on 2 days: 29% of my 1h 10m goal/); assert.doesNotMatch(week, /No practice on|short of|Fewer minutes/, 'MIND'); await shutAll(p);
    // TODAY's Your week the same Sunday: rings from the first day on, not from Monday
    await today(p); await p.waitForTimeout(500);
    const mine = await p.evaluate(() => [...document.querySelectorAll('#today .card, #today section')].map(c => c.innerText.replace(/\s+/g, ' ')).find(t => /^Your week/.test(t)) || ''); assert.match(mine, /3 of 5 rings closed/, mine);
    // the afternoon of the first day in NUTRITION and LEARN
    await p.clock.setSystemTime(new Date('2027-01-03T14:00:00'));
    for (const [dir, what, not] of [['nutrition', /kcal to go\. Protein is at 30 g/, /kcal under|short on time|came up/], ['data-analytics', /20 minutes to go to my 30-minute goal/, /got in the way|20 minutes short/]]) {
      await goApp(p, dir); assert.equal(await text(p, '#ctx'), 'Jan 3, 2027', dir + ': one day, one date');
      if (dir === 'nutrition') { const tiles = () => p.$$eval('.ui-hero .ui-stat', e => e.slice(1).map(x => x.innerText.trim().split('\n').pop())); assert.deepEqual(await tiles(), ['today so far', 'today so far', 'today so far'], 'a day still being eaten is not a miss');
        await p.clock.setSystemTime(new Date('2027-01-04T08:00:00')); await p.evaluate(() => render()); assert.deepEqual(await tiles(), ['nothing logged', '0 of 1 day on target', '0 of 1 day on target'], 'the next morning it counts'); await p.clock.setSystemTime(new Date('2027-01-03T14:00:00')); await p.evaluate(() => render()) }
      await p.evaluate(() => reviewForm()); await p.waitForTimeout(400); const t = await p.evaluate(() => document.querySelector('#rvb').innerText.replace(/\s+/g, ' ')); assert.match(t, what, dir + ': ' + t); assert.doesNotMatch(t, not, dir) }
    // JOURNAL on the Tuesday
    await p.clock.setSystemTime(new Date('2027-01-05T16:30:00')); await goApp(p, 'JOURNAL'); await p.evaluate(() => ACT.week()); await p.waitForTimeout(400); const j = await text(p, '#rvb');
    assert.match(j, /I traded 2 days and am at \+\$60\.00 net so far/); assert.match(j, /The week is at its high so far/); assert.doesNotMatch(j, /finished/, 'JOURNAL');
  });

  await check('A focus ring is for the keyboard (2vv): none on what TODAY opens with a tap, or on a workout open again after a reload; opened with Enter, the first button has it', async p => {
    await alone(p, 'JOURNAL', '2027-01-04T16:20:00', { ...J0({ trades: [deal('t1', '2027-01-04T10:00:00', 21000, 21010)] }), 'isx.training.v1': { log: [], notes: {}, wu: 'lb', du: 'mi', goal: 4 } });
    const ring = f => f.evaluate(() => { const r = [...document.querySelectorAll(':focus-visible')].filter(e => !e.matches('input,textarea,select')); return [document.querySelectorAll('dialog[open]:not(.ui-ghost)').length, r.map(e => e.getAttribute('aria-label') || e.textContent.trim()).join()] });
    const notes = async how => { await goApp(p, 'JOURNAL'); await today(p); await shutAll(p); await p.waitForSelector('#today .pl-journal button'); await how(p.locator('#today .pl-journal button')); const f = () => p.frames().find(x => x !== p.mainFrame() && x.url().includes('/JOURNAL/'));
      await p.waitForFunction(() => document.querySelector('#f-journal')?.contentDocument?.querySelector('dialog[open]')); await p.waitForTimeout(500); return ring(f()) };
    assert.deepEqual(await notes(b => b.click()), [1, ''], 'a tap: the notes are open, no button rung');
    const [open1, rung] = await notes(async b => { await b.focus(); await p.keyboard.press('Enter') }); assert.equal(open1, 1); assert.match(rung, /\w/, 'Enter: the focus shows where it is');
    // a workout begun, and the page opened again
    await goApp(p, 'TRAINING'); await tap(p, '[data-ui-nx=go]'); await tap(p, '#sf button.pri'); await p.fill('#ir', '5'); await p.fill('#il', '135'); await tap(p, '#ls'); await tap(p, '#rs'); await goApp(p, 'TRAINING'); await p.waitForSelector('dialog[open] #ls');
    assert.deepEqual(await ring(p.mainFrame()), [1, ''], 'the workout is back, no button rung');
  });

  await check('JOURNAL reads what a platform exports (2tt): Tradovate, NinjaTrader and TopstepX, each side, size, fee and time right; a price pasted or typed with its comma', async p => {
    await alone(p, 'JOURNAL', '2027-01-04T16:05:00', J0());
    const at = t => new Date(`2027-01-04T${t}`).getTime(), ny = t => Date.parse(`2027-01-04T${t}-05:00`);
    const read = async (name, csv, ...says) => { await p.evaluate(() => { S.trades = []; save(); render() }); await p.setInputFiles('#file', { name, mimeType: 'text/csv', buffer: Buffer.from(csv) });
      if (says.length) { const F = p.locator('dialog.ui-cf[open] input'); await F.first().waitFor(); assert.equal(await F.count(), says.length, name + ': what it asks'); for (const [i, v] of says.entries()) await F.nth(i).fill(v); await tap(p, 'dialog.ui-cf [data-cf=yes]') } await p.waitForFunction(() => S.trades.length === 2, null, { timeout: 8000 });
      return p.evaluate(() => S.trades.slice().sort((a, b) => a.open - b.open).map(t => [t.account, t.contract, t.side, t.qty, t.entry, t.exit, t.mult, Math.round((t.fee + t.comm) * 100) / 100, t.open, net(t)])) };
    assert.deepEqual(await read('Position History.csv', `Position ID,Timestamp,Trade Date,Net Pos,Net Price,Bought,Avg. Buy,Sold,Avg. Sell,Account,Contract,Product,Product Description,_priceFormat,_priceFormatType,_tickSize,Pair ID,Buy Fill ID,Sell Fill ID,Paired Qty,Buy Price,Sell Price,P/L,Currency,Bought Timestamp,Sold Timestamp
1,01/04/2027 09:45:00,2027-01-04,0,,3,21450.25,3,21460.25,APEX1,MNQH7,MNQ,Micro,-2,0,0.25,5001,6001,6002,3,21450.25,21460.25,60.00,USD,01/04/2027 09:31:05,01/04/2027 09:33:10
1,01/04/2027 09:45:00,2027-01-04,0,,2,21440.00,2,21455.00,APEX1,MNQH7,MNQ,Micro,-2,0,0.25,5002,6003,6004,2,21440.00,21455.00,60.00,USD,01/04/2027 09:44:30,01/04/2027 09:40:00
`, '1.24'), [['APEX1', 'MNQH7', 'Long', 3, 21450.25, 21460.25, 2, 3.72, at('09:31:05'), 56.28], ['APEX1', 'MNQH7', 'Short', 2, 21455, 21440, 2, 2.48, at('09:40:00'), 57.52]], 'Tradovate: sold first is a short, and its fees, which the file leaves out');
    assert.deepEqual(await read('NinjaTrader Grid.csv', `Trade number,Instrument,Account,Strategy,Market pos.,Qty,Entry price,Exit price,Entry time,Exit time,Entry name,Exit name,Profit,Cum. net profit,Commission,Clearing Fee,Exchange Fee,IP Fee,NFA Fee,MAE,MFE,ETD,Bars,
1,MNQ 03-27,APEX-1,,Long,3,21450.25,21460.25,1/4/2027 9:31:05 AM,1/4/2027 9:33:10 AM,Entry,Profit target1,$60.00,$60.00,$3.12,$0.00,$0.00,$0.00,$0.00,$12.00,$66.00,$6.00,3,
2,MNQ MAR27,APEX-1,,Short,2,21455.00,21461.00,1/4/2027 9:40:00 AM,1/4/2027 9:44:30 AM,Entry,Stop loss1,($24.00),$36.00,$2.08,$0.00,$0.00,$0.00,$0.00,$24.00,$8.00,$32.00,5,
`), [['APEX-1', 'MNQH7', 'Long', 3, 21450.25, 21460.25, 2, 3.12, at('09:31:05'), 56.88], ['APEX-1', 'MNQH7', 'Short', 2, 21455, 21461, 2, 2.08, at('09:40:00'), -26.08]], 'NinjaTrader: both ways it writes a month, and its commission');
    assert.deepEqual(await read('trades_export.csv', `Id,ContractName,EnteredAt,ExitedAt,EntryPrice,ExitPrice,Fees,PnL,Size,Type,TradeDay,TradeDuration,Commissions
1080563498,MNQH7,01/04/2027 09:31:05 -05:00,01/04/2027 09:33:10 -05:00,21450.250000000,21460.250000000,2.22000,60.000000000,3,Long,01/04/2027 00:00:00 -05:00,00:02:05.1230000,
1080563499,MNQH7,01/04/2027 09:40:00 -05:00,01/04/2027 09:44:30 -05:00,21455.000000000,21461.000000000,1.48000,-24.000000000,2,Short,01/04/2027 00:00:00 -05:00,00:04:30.0000000,
`, 'TOPSTEP-1'), [['TOPSTEP-1', 'MNQH7', 'Long', 3, 21450.25, 21460.25, 2, 2.22, ny('09:31:05'), 57.78], ['TOPSTEP-1', 'MNQH7', 'Short', 2, 21455, 21461, 2, 1.48, ny('09:40:00'), -25.48]], 'TopstepX: its time with an offset, and its fees');
    // by hand: pasted with its comma, and typed key by key
    await p.evaluate(() => { document.querySelector('[data-a=add]').click() }); await p.waitForTimeout(400); await p.fill('#tf [name=entry]', '21,450.25'); await p.click('#tf [name=exit]'); await p.keyboard.type('21,460.25');
    assert.deepEqual([await p.inputValue('#tf [name=entry]'), await p.inputValue('#tf [name=exit]')], ['21450.25', '21460.25']);
  });

  await check('The trading day (2pp): New Year\'s Day is closed by name, Sunday 6 PM is Monday\'s session, and a Monday stays on the page until the evening\'s first trade; then its notes go by its name', async p => {
    await alone(p, 'JOURNAL', '2027-01-01T10:00:00', J0({ trades: [deal('t1', '2027-01-04T10:00:00', 21000, 21010)] }));
    const sub = async (time, wait) => { await p.clock.setSystemTime(new Date(time)); await p.evaluate(() => { render(); UI.replan() }); await p.waitForTimeout(300); await p.evaluate(() => render()); return [await text(p, '.ui-hero .ui-sub'), (await text(p, '.ui-nx')).replace(/\s*·\s*/g, ' · ')] };
    assert.match((await sub('2027-01-01T10:00:00'))[0], /^New Year's Day · markets closed$/);
    assert.match((await sub('2027-01-03T18:30:00'))[0], /^Monday's session, since 6/);
    // left open overnight, it's today's by itself on Monday (it went on saying Monday's session, since 6 PM)
    await p.clock.setSystemTime(new Date('2027-01-04T09:45:00')); await p.clock.runFor(61e3); assert.match(await text(p, '.ui-hero .ui-sub'), /^Today's notes still to write$/);
    assert.match((await sub('2027-01-04T15:00:00'))[1], /^Up next Today's notes 1 trade · \+\$20/);
    let eve = await sub('2027-01-04T19:30:00'); assert.match(eve[0], /^Today's notes still to write$/); assert.match(eve[1], /^Up next Today's notes 1 trade · \+\$20/);
    await p.evaluate(t => { S.trades.push(t); save() }, deal('t2', '2027-01-04T19:20:00', 21000, 21005)); eve = await sub('2027-01-04T19:31:00');
    assert.match(eve[0], /^Tuesday's session, since 6/); assert.match(eve[1], /^Up next Monday's notes 1 trade · \+\$20/);
    // a day that ends early beside a holiday has its name
    assert.match((await sub('2027-11-26T09:00:00'))[0], /^Day after Thanksgiving · short session$/);
  });

  await check('An import asks once for what its file leaves out (2xx): the account, and what a contract costs in each market; then it takes the last fees by itself, says so, and comes off whole with Undo. What was imported without them gets them from the same file, and nothing comes in twice', async p => {
    await alone(p, 'JOURNAL', '2027-01-05T16:10:00', J0());
    const give = (name, csv) => p.setInputFiles('#file', { name, mimeType: 'text/csv', buffer: Buffer.from(csv) }), F = p.locator('dialog.ui-cf[open] input');
    const asked = async () => { await F.first().waitFor(); await p.waitForTimeout(350); return p.evaluate(() => [...document.querySelectorAll('dialog.ui-cf[open] input')].map(i => [i.closest('label')?.textContent.trim() || '', i.value])) };
    const n = k => p.waitForFunction(k => S.trades.length === k, k), fees = () => p.evaluate(() => S.trades.map(t => [t.account, root(t.contract), t.fee + t.comm])), yes = () => tap(p, 'dialog.ui-cf[open] [data-cf=yes]');
    // Tradovate's Performance: no account, no fees, no side
    const perf = rows => 'symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp,duration\n' + rows.map(([s, q, a, b, d, t, u], i) => `${s},-2,0,0.25,${i}1,${i}2,${q},${a},${b},$1.00,${d} ${t},${d} ${u},2min 5sec`).join('\n') + '\n';
    await give('Performance.csv', perf([['MNQH7', 3, 21450.25, 21460.25, '01/04/2027', '09:31:05', '09:33:10'], ['NQH7', 1, 21440, 21445, '01/04/2027', '10:44:30', '10:50:00']]));
    assert.deepEqual(await asked(), [['Account', ''], ['MNQ, $ a contract', ''], ['NQ, $ a contract', '']]);
    await F.nth(0).fill('6513891'); await F.nth(1).fill('1.24'); await F.nth(2).fill('$4.50'); await yes(); await n(2);
    assert.deepEqual(await fees(), [['6513891', 'MNQ', 3.72], ['6513891', 'NQ', 4.5]], 'a contract\'s fees, times the contracts');
    // the next day's file: everything is there, and one tap imports it; Cancel doesn't
    const next = perf([['MNQH7', 2, 21450.25, 21460.25, '01/05/2027', '09:31:05', '09:33:10']]);
    await give('Performance.csv', next); assert.deepEqual(await asked(), [['Account', '6513891'], ['MNQ, $ a contract', '1.24']]); await tap(p, 'dialog.ui-cf[open] [data-cf=no]'); await p.waitForTimeout(450); assert.equal((await fees()).length, 2);
    await give('Performance.csv', next); await asked(); await yes(); await n(3); assert.deepEqual((await fees())[2], ['6513891', 'MNQ', 2.48]);
    // a file with its account and no fees: nothing to ask, and it says what it took. Undo takes the whole import back
    const H = 'Account,Contract,Paired Qty,Buy Price,Sell Price,Bought Timestamp,Sold Timestamp\n', hist = H + '6513891,MNQH7,4,21470,21480,01/05/2027 10:51:05,01/05/2027 10:53:10\n6513891,MNQH7,1,21480,21490,01/05/2027 11:51:05,01/05/2027 11:53:10\n';
    await give('Position History.csv', hist); await n(5); assert.match(await text(p, '.ui-undo'), /^Imported 2 trades · \$1\.24 fees a contract as last time/); assert.deepEqual((await fees()).slice(3).map(x => x[2]), [4.96, 1.24]);
    await tap(p, '.ui-undo-b'); await n(3); await give('Position History.csv', hist); await n(5); await give('Position History.csv', hist); await p.waitForFunction(() => /Nothing new to import · 2 already here/.test(document.body.innerText)); assert.equal((await fees()).length, 5);
    // a platform that says $0 (NinjaTrader without a commission template) is asked about, the last fees filled in
    await give('NinjaTrader Grid.csv', 'Instrument,Account,Market pos.,Qty,Entry price,Exit price,Entry time,Exit time,Commission\nMNQ 03-27,SIM,Long,2,21450.25,21460.25,1/5/2027 1:31:05 PM,1/5/2027 1:33:10 PM,$0.00\n');
    assert.deepEqual(await asked(), [['MNQ, $ a contract', '1.24']]); await F.nth(0).fill('0'); await yes(); await n(6); assert.deepEqual((await fees())[5], ['SIM', 'MNQ', 0]);
    // imported before it asked: under DEFAULT, at $0. The same file again gives them their account and fees and brings in only what's new; Undo puts both back
    const A = [['MNQH7', 3, 21450.25, 21460.25, '01/04/2027', '09:31:05', '09:33:10'], ['NQH7', 1, 21440, 21445, '01/04/2027', '10:44:30', '10:50:00']], B = [['MNQH7', 2, 21450.25, 21460.25, '01/05/2027', '09:31:05', '09:33:10']];
    await p.evaluate(() => { S.trades = S.trades.slice(0, 2).map(t => ({ ...t, account: 'DEFAULT', fee: 0 })); save(); render() });
    await give('Performance.csv', perf([...A, ...B])); assert.deepEqual(await asked(), [['Account', ''], ['MNQ, $ a contract', ''], ['NQ, $ a contract', '']]);
    await F.nth(0).fill('6513891'); await F.nth(1).fill('1.24'); await F.nth(2).fill('4.5'); await yes(); await n(3); assert.deepEqual(await fees(), [['6513891', 'MNQ', 3.72], ['6513891', 'NQ', 4.5], ['6513891', 'MNQ', 2.48]]);
    await p.waitForFunction(() => /^Imported 1 trade · 2 already here, now with their account and fees/.test([...document.querySelectorAll('.ui-undo')].at(-1)?.textContent)); await tap(p, '.ui-undo-b'); await n(2); assert.deepEqual(await fees(), [['DEFAULT', 'MNQ', 0], ['DEFAULT', 'NQ', 0]]);
    await give('Position History.csv', H + '6513891,NQH7,1,21440,21445,01/04/2027 10:44:30,01/04/2027 10:50:00\n'); await asked(); await F.nth(0).fill('4.5'); await yes(); await p.waitForFunction(() => S.trades[1].account === '6513891'); assert.deepEqual(await fees(), [['DEFAULT', 'MNQ', 0], ['6513891', 'NQ', 4.5]], 'from a file with accounts too');
    // the same fills in a second account are trades of their own; and a file that has some trades already starts from their account
    await give('Performance.csv', perf(A)); await asked(); await F.nth(1).fill('1.24'); await yes(); await p.waitForFunction(() => S.trades[0].fee === 3.72); await give('Performance.csv', perf(A)); await asked(); await F.nth(0).fill('APEX-2'); await yes(); await n(4);
    await p.evaluate(() => { S.trades.push({ ...S.trades[3], id: 'later', account: 'APEX-3', open: Date.now() - 1e5, close: Date.now() }); S.trades.splice(2, 2); save(); render() }); await give('Performance.csv', perf([...A, ...B])); assert.deepEqual((await asked())[0], ['Account', '6513891']); await yes(); await n(4); assert.deepEqual((await fees())[3], ['6513891', 'MNQ', 2.48]);
    // the sample's fees aren't mine
    await p.evaluate(() => { S.trades = []; sample() }); const k = await p.evaluate(() => S.trades.length); await give('Position History.csv', H + '6513891,NQH7,1,21470,21480,01/05/2027 10:51:05,01/05/2027 10:53:10\n');
    assert.deepEqual(await asked(), [['NQ, $ a contract', '']]); await yes(); await n(k + 1);
  });

  await check('JOURNAL works each trade out once after a change (2ww): a filter, a month, the plan and the Today card go over thousands without doing it again; and after an edit, a deletion, a new one and another rollover the page is what a fresh one shows', async p => {
    const t0 = ms('2026-05-04T09:31:00'), many = Array.from({ length: 2400 }, (_, i) => ({ id: 'k' + i, account: i % 3 ? 'A1' : 'A2', contract: i % 4 ? 'MNQH7' : 'ESH7', side: i % 5 ? 'Long' : 'Short', qty: 1 + i % 3, entry: 21000, exit: 21000 + i * 7 % 23 - 10, open: t0 + i * 88e5, close: t0 + i * 88e5 + 12e4, mult: i % 4 ? 2 : 50, fee: 1.5, comm: 0, note: '' }));
    await alone(p, 'JOURNAL', '2027-01-05T12:00:00', J0({ trades: many }));
    await p.evaluate(() => { const f = tday; window.__n = 0; tday = x => { window.__n++; return f(x) } });
    const cost = f => p.evaluate(f => { window.__n = 0; (0, eval)(f); return window.__n }, f);
    for (const f of ["U.stat='win';render()", "U.x={wd:2};render()", "U.stat='all';U.x={};U.range='month';render()", 'shift(-1)', "U.range='all';render()", "U.acct='A2';render()", "U.acct='all';render()", 'planRows()', 'review(rvDefault())', 'weekReview(wkDefault())']) { const n = await cost(f); assert.ok(n < 60, `${f}: ${n} trading days worked out`) }
    const once = await cost('S.trades[7].exit+=10;save();render()'); assert.ok(once >= 2400 && once < 2500, `after an edit, each once: ${once}`);
    const page = () => p.evaluate(() => [...document.querySelectorAll('#top,#app')].map(x => x.innerText).join('\n').replace(/\s+/g, ' '));
    for (const f of ['S.trades.splice(40,3);save();render()', "S.trades.push({...S.trades.at(-1),id:'z1',close:S.trades.at(-1).close+6e4,qty:9});save();render()", 'S.roll=0;save();render()', 'S.roll=17;S.trades[9].account="A9";save();render()']) {
      await p.evaluate(f => { setMonth(Date.now()); (0, eval)(f) }, f); await p.waitForTimeout(700); const now = await page(); await p.waitForTimeout(300); await p.reload(); await p.waitForFunction(() => document.documentElement.classList.contains('ui-ready')); await p.waitForTimeout(900);
      assert.equal(await page(), now, f) }
  });

  await check('Every sheet ends in reach (2uu): the row of buttons of the forms, Settings, both reviews and TODAY\'s sheets is on screen on a computer and on a phone, the title keeps off the edge, its date on one line, a rating\'s 5 in its track', async p => {
    const HOW = { review: ['ACT.review()', 'review'], week: ['ACT.week()', 'week'], set: ['ACT.set()', 'data'], add: ['ACT.add()', { nutrition: 'quick', 'data-analytics': 'startnext' }] }, bad = [];
    await p.setViewportSize({ width: 402, height: 874 }); await open(p, '2027-01-05T16:20:00'); await sampleAll(p);
    await p.waitForFunction(() => /Sample data loaded/.test(document.querySelector('.ui-toast')?.textContent || ''), null, { timeout: 30000 });
    // TODAY's: its Settings, the sleep history, the days behind a pattern; and the 1 to 5 in the morning's check-in
    for (const [width, height] of [[402, 874], [1440, 900]]) {
      await p.setViewportSize({ width, height }); await p.waitForTimeout(150);
      for (const [k, sel] of [['settings', '[data-tset]'], ['history', '[data-ci=hist]'], ['pattern', '[data-ins]'], ['check-in', '[data-ci=edit]']]) {
        await p.evaluate(sel => document.querySelector('#today ' + sel).click(), sel);
        const r = await p.evaluate(async () => {
          const wait = ms => new Promise(r => setTimeout(r, ms)), sheet = () => document.querySelector('dialog[open]');
          for (let i = 0, was = null; i < 40; i++) { await wait(80); const r = sheet()?.getBoundingClientRect(); if (r && r.top === was && r.bottom <= innerHeight + 1) break; was = r?.top }
          const d = sheet(), D = d.getBoundingClientRect(), pin = d.querySelector('.ui-pin')?.getBoundingClientRect(), font = e => getComputedStyle(e).fontFamily, out = { font: [...d.querySelectorAll('button')].every(b => font(b) === font(d)) };
          if (pin) out.row = pin.top > D.top + 100 && pin.bottom <= Math.min(D.bottom, innerHeight) + 1;
          else out.five = [...d.querySelectorAll('.ui-rating .ui-seg')].every(s => s.lastElementChild.getBoundingClientRect().right <= s.getBoundingClientRect().right);
          d.close(); await wait(260); return out;
        });
        for (const what in r) if (!r[what]) bad.push(`TODAY ${k} ${what} at ${width}`);
      }
    }
    for (const a of ['JOURNAL', 'MEDITATE', 'TRAINING', 'nutrition', 'rewire', 'data-analytics']) {
      await goApp(p, a);
      for (const [width, height] of [[402, 874], [1440, 900]]) {
        await p.setViewportSize({ width, height }); await p.waitForTimeout(150);
        for (const [k, [js, act]] of Object.entries(HOW)) {
          const r = await p.evaluate(async ([js, act]) => {
            if (typeof ACT === 'object' && ACT.review) (0, eval)(js); else document.querySelector(`[data-act=${act}]`).click();
            const wait = ms => new Promise(r => setTimeout(r, ms)), sheet = () => document.querySelector('dialog[open]') || document.querySelector('.modal:not(.hidden) .box');
            for (let i = 0, was = null; i < 40; i++) { await wait(80); const r = sheet()?.getBoundingClientRect(); if (r && r.top === was && r.bottom <= innerHeight + 1) break; was = r?.top }   // it slides up on a phone
            const d = sheet(), D = d.getBoundingClientRect(), row = [...d.querySelectorAll('.fa2,.mact,.ui-wr-a')].at(-1).getBoundingClientRect(), t = d.querySelector('h3'), nb = t.querySelector('.ui-nb');
            const out = { row: row.top > D.top + 100 && row.bottom <= Math.min(D.bottom, innerHeight) + 1, title: t.getBoundingClientRect().top - D.top >= 16, date: !nb || nb.getClientRects().length === 1 };
            document.querySelectorAll('dialog[open]').forEach(d => d.close()); if (typeof closeModal === 'function') closeModal();
            await wait(260); return out;
          }, [js, typeof act === 'string' ? act : act[a]]);
          for (const what in r) if (!r[what]) bad.push(`${a} ${k} ${what} at ${width}`);
        }
      }
    }
    assert.deepEqual(bad, []);
  });

  await check('What the apps say (2zz): a note as the word note, AM and PM once under the hours, no busiest hour from one urge, goal weeks since the first session, a picture beside a review that is due; LEARN\'s bar stays as a lesson scrolls, with one set of step buttons', async p => {
    const look = async (w, h) => { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(250) };
    // JOURNAL, Tuesday evening: a trade with a note, and trades from the 9 AM hour to the 1 PM one
    const T = ['09:41:00', '10:12:00', '11:05:00', '12:40:00', '13:10:00'].map((t, i) => deal('h' + i, '2027-01-05T' + t, 21000, 21010 - i)); T[4].note = 'Waited for the pullback';
    await alone(p, 'JOURNAL', '2027-01-05T17:30:00', J0({ trades: T }));
    const row = () => p.evaluate(() => { const r = [...document.querySelectorAll('table.ui-lg>tbody>tr:not(.ui-dh)')][0], on = e => !!e?.getClientRects().length; return [...r.querySelectorAll('.lp .ui-part,.lmk')].filter(on).map(e => e.textContent.replace(/^ · /, '')).at(-1) });
    await look(402, 874); assert.equal(await row(), 'note', 'a phone has it at the end of the second line'); await look(1440, 900); assert.equal(await row(), 'note', 'a computer at the end of the row');
    assert.deepEqual(await p.evaluate(() => [...document.querySelector('.hl').children].map(e => e.textContent)), ['8 AM', '9', '10', '11', '12 PM', '1', '2']);
    // its plan rows: the day's P&L beside the notes, the week's beside Friday's review
    const plan = async time => { await p.clock.setSystemTime(new Date(time)); await p.evaluate(() => { render(); UI.replan() }); await p.waitForTimeout(500); return p.evaluate(() => JSON.parse(localStorage.getItem('isx.plan.journal')).items.map(x => [x.title, /^<svg[^>]*>.*pa-/.test(x.art || '')])) };
    for (const [time, title] of [['2027-01-05T17:31:00', "Today's notes"], ['2027-01-09T11:00:00', 'Weekly review']]) { const R = await plan(time); assert.deepEqual(R.find(x => x[0] === title), [title, true], `${title}'s picture: ${JSON.stringify(R)}`) }
    // REWIRE: one urge makes no busiest hour, two in the same hour do, two hours with two each don't
    await goApp(p, 'rewire');
    const hour = at => p.evaluate(at => { if (!S.bad.length) sample(); S.log = at.map((t, i) => ({ id: 'u' + i, at: t, t: 'resist', b: S.bad[0].id, int: 5, trig: 'Stress', mins: 5, note: '' })); save(); render(); return [...document.querySelectorAll('.ev')].find(e => /^Busiest hour/.test(e.textContent)).textContent }, at.map(ms));
    assert.equal(await hour(['2027-01-08T15:10:00']), 'Busiest hourNo pattern yet'); assert.equal(await hour(['2027-01-08T15:10:00', '2027-01-07T15:20:00', '2027-01-07T20:20:00']), 'Busiest hour3 PM');
    assert.equal(await hour(['2027-01-08T15:10:00', '2027-01-07T15:20:00', '2027-01-07T20:20:00', '2027-01-06T20:20:00']), 'Busiest hourNo pattern yet');
    // MIND: the weeks since the first session, not eight from the start
    await goApp(p, 'MEDITATE');
    const goal = at => p.evaluate(at => { if (!S.log.length) sample(); const e = S.log.at(-1); S.log = at.map((t, i) => ({ ...e, id: 'm' + i, at: t, mins: 5 })); save(); render(); return [...document.querySelectorAll('.ev')].map(e => e.textContent.trim()).find(t => /^Weekly goal hit/.test(t)) }, at.map(ms));
    assert.equal(await goal(['2027-01-08T07:10:00']), 'Weekly goal hit—', 'no week is over yet'); assert.equal(await goal(['2026-12-22T07:10:00', '2027-01-08T07:10:00']), 'Weekly goal hit0 / 1');
    assert.equal(await goal(['2026-05-05T07:10:00', '2027-01-08T07:10:00']), 'Weekly goal hit (last 7 weeks)0 / 7');
    // LEARN: today's session, its first lesson scrolled to its end
    await goApp(p, 'data-analytics'); await p.evaluate(() => { sessionForm(true); document.querySelector('#mbox [data-act=sgo]').click() }); await p.waitForSelector('.lvh');
    for (const [w, h, where] of [[402, 874, 'bottom'], [1440, 900, 'top']]) {
      await look(w, h); await p.evaluate(() => { const o = document.querySelector('#po'); o.scrollTop = o.scrollHeight }); await p.waitForTimeout(250);
      const r = await p.evaluate(() => { const q = s => [...document.querySelectorAll(s)].filter(e => e.getClientRects().length), t = e => Math.round(e.getBoundingClientRect().top), at = q('#po .ssn').map(e => t(e) < innerHeight / 2 ? 'top' : e.getBoundingClientRect().bottom <= innerHeight ? 'bottom' : 'off');
        return { down: document.querySelector('#po').scrollTop > 200, bar: q('.lvh').map(t), close: q('.lvh [data-act=lclose]').length, at } });
      assert.deepEqual(r, { down: true, bar: [0], close: 1, at: [where] }, `${w} px: LEARN's bar and its step buttons`) }
  });

  await check('What chance alone makes isn\'t said (2aaa): a fair coin flipped 60 times a day has no weak spot on most mornings and seldom a good high given back; TODAY finds no pattern in days that have none; a real weak hour, a real give-back and losers held longer are still named', async p => {
    await alone(p, 'JOURNAL', '2027-02-01T08:00:00', J0());
    const r = await p.evaluate(() => {
      let sd = 11; const R = () => (sd = sd * 16807 % 2147483647) / 2147483647, out = {};
      // trading days of about 60 trades each, every one a coin flip; in the hour `bad` two in three are lost
      const trader = (days, bad) => { const T = []; for (let d = new Date(2027, 0, 29, 12), got = 0; got < days; d.setDate(d.getDate() - 1)) { if (!(d.getDay() % 6)) continue; got++;
        for (let i = 0, m = 9 * 60 + 32, n = 52 + Math.floor(R() * 16); i < n && m < 15 * 60 + 50; i++, m += 3 + Math.floor(R() * 7)) { const open = +new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, m), win = R() < (Math.floor(m / 60) === bad ? .33 : .5), pts = (1.5 + R() * 7) * (win ? 1 : -1) + .3;
          T.push({ id: 't' + T.length, account: 'A1', contract: 'MNQH7', side: 'Long', qty: 1 + Math.floor(R() * 3), entry: 24800, exit: 24800 + pts, open, close: open + 2e4 + R() * 16e4, mult: 2, fee: 0, comm: 0, note: '' }) } } return T };
      const plan = T => { S.trades = T; const P = premkt('2027-02-01'); return P.proc ? [] : P.R.map(r => r.rule + ' ' + r.why) }, N = 40;
      const coin = Array.from({ length: N }, () => plan(trader(10))), real = Array.from({ length: 15 }, () => plan(trader(20, 11)));
      out.none = coin.filter(R => !R.length).length / N; out.each = coin.flat().length / N; out.real = real.filter(R => R.some(r => /11/.test(r))).length / 15; out.sayReal = real[0];
      const days = Array.from({ length: 300 }, () => { const T = trader(1).map(t => ({ ...t, pnl: (t.exit - t.entry) * 2 * t.qty })); return dayLook(T, null) });
      out.gave = days.filter(d => d.gaveBig).length / 300; out.held = days.filter(d => d.hold.side).length / 300;
      const run = a => a.map((pnl, i) => ({ id: 'x' + i, pnl, open: i * 6e5, close: i * 6e5 + (pnl > 0 ? 2 : 9) * 6e4 + i * 1e3 })), d = dayLook(run([...Array(20).fill(50), ...Array(16).fill(-50)]), null); out.up = d.gaveBig; out.longer = d.hold.side; return out;
    });
    assert.ok(r.none >= .35 && r.each <= 1, `a plan names a weak spot only where there is one: none on ${Math.round(r.none * 100)}% of mornings, ${r.each} a morning`);
    assert.ok(r.real >= .9, `the 11 AM hour, two in three lost for 20 days, is named on ${Math.round(r.real * 100)}%: ${r.sayReal}`);
    assert.ok(r.gave <= .25, `a good high given back by a coin on ${Math.round(r.gave * 100)}% of days`); assert.ok(r.held <= .2, `winners or losers held longer on ${Math.round(r.held * 100)}%`);
    assert.equal(r.up, true, 'up $1,000, $800 of it gone'); assert.equal(r.longer, -1, 'losers held 9 minutes, winners 2');
    // TODAY: 60 days of sessions, workouts, trades, urges and nights that have nothing to do with each other
    await today(p);
    const t = await p.evaluate(() => {
      let sd = 5; const R = () => (sd = sd * 16807 % 2147483647) / 2147483647, g = () => R() + R() + R() + R() - 2, set = (k, v) => localStorage.setItem(k, JSON.stringify(v)), lines = [], N = 25;
      for (let n = 0; n < N; n++) { const mind = [], tr = [], tj = [], rw = [], log = [], outs = [];
        for (let i = 60; i; i--) { const d = new Date(2027, 1, 1 - i), at = (h, m = 0) => +new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m), day = ymd(d), pre = 4 + Math.floor(R() * 7) / 2, sleep = Math.round((7.5 + g()) * 10) / 10, pnl = Math.round(g() * 300);
          if (R() < .6) mind.push({ id: 'm' + i, at: at(8), kind: 'M', mins: 10, pre, post: pre + Math.round((.6 + g()) * 2) / 2 }); if (R() < .55) tr.push({ id: 't' + i, at: at(7), type: 'W', ex: 'Bench Press', sets: 3, reps: 8, load: Math.round(150 * (1 + g() * .1)) });
          if (d.getDay() % 6) tj.push({ id: 'j' + i, account: 'A1', contract: 'MNQH7', side: 'Long', qty: 1, entry: 100, exit: 100 + pnl, mult: 1, fee: 0, comm: 0, open: at(10), close: at(10, 5) });
          for (let k = Math.round(3.5 + g() * 2); k > 0; k--) rw.push({ id: 'u' + i + k, at: at(9 + k), t: 'resist', b: 'b1', int: Math.max(1, Math.min(10, Math.round(7 + g() * 2))) });
          log.push({ id: 'ci-' + day, day, at: at(6, 50), sleep, q: 1 + Math.floor(R() * 5), energy: 1 + Math.floor(R() * 5), bed: at(6) - sleep * 36e5, wake: at(6) }); outs.push({ id: 'co-' + day, night: day, at: at(23), day: 1 + Math.floor(R() * 5) }) }
        set('isx.mind.v1', { log: mind }); set('isx.training.v1', { log: tr }); set('isx.journal.v1', { trades: tj, roll: 18 }); set('isx.rewire.v1', { bad: [{ id: 'b1', name: 'Scrolling', start: +new Date(2026, 11, 1) }], good: [], log: rw }); set('isx.checkin.v1', { log, outs });
        lines.push((insights().list || []).map(x => x.t.replace(/<[^>]+>/g, ''))) }
      return { each: lines.flat().length / N, some: lines.flat().slice(0, 3) };
    });
    assert.ok(t.each <= .5, `${t.each} patterns a day found in days that have none: ${t.some.join(' | ')}`);
  });

  await check('A first week is told as it stands (2aaa): the review says when I started and lists no day before it, a day still running isn\'t averaged in, one of a thing makes no habit, and after a slip TODAY\'s ring has nothing left to close', async p => {
    const at = (d, t) => ms(`2027-01-0${d}T${t}:00`), iso = (d, t) => new Date(at(d, t)).toISOString(), sit = (d, t) => ({ id: 'm' + d, at: at(d, t), kind: 'M', tech: 'Breath counting', mins: 10, pre: 5, post: 6, depth: 6, note: '' });
    const meal = (d, t, kcal, p) => ({ id: 'q' + d + t, time: iso(d, t), kind: 'quick', name: 'Oats', kcal, p, c: 80, f: 15 });
    await alone(p, 'MEDITATE', '2027-01-03T14:00:00', { 'isx.mind.v1': { log: [sit(1, '08:00'), sit(2, '08:00')], notes: {}, goal: 70 }, 'nj.meals.v1': [meal(1, '12:00', 2400, 120), meal(2, '12:00', 2300, 110), meal(3, '08:00', 500, 30)], 'nj.settings.v1': { kcal: 2400, protein: 110 },
      'xl.sessions.v1': [{ id: 's2', time: iso(2, '18:00'), min: 40, lessons: [], tracks: [] }], 'isx.rewire.v1': { bad: [{ id: 'b1', name: 'Scrolling', start: at(1, '07:00'), goal: 90 }], good: [{ name: 'Reading', target: 1 }, { name: 'Walk', target: 1 }], notes: {}, log: [{ id: 'd1', at: at(3, '08:10'), t: 'done', g: 'Reading' }, { id: 'sl', at: at(3, '11:00'), t: 'slip', b: 'b1', int: 6, trig: 'Boredom', note: '' }] } });
    const week = async (js = 'ACT.week()') => { await p.evaluate(js => (0, eval)(js), js); await p.waitForTimeout(400); const r = await p.evaluate(() => ({ t: document.querySelector('.ui-wr').innerText.replace(/\s+/g, ' '), days: [...document.querySelectorAll('.ui-wr-dn')].map(e => e.textContent.trim()) })); await shutAll(p); return r };
    let w = await week(); assert.match(w.t, /My first week: I started on Friday\./); assert.deepEqual(w.days, ['Fri, Jan 1', 'Sat, Jan 2', 'Sun, Jan 3']);
    await p.clock.setSystemTime(new Date('2027-01-11T09:00:00')); await p.evaluate(at => { S.log.push({ ...S.log[0], id: 'm9', at }); save(); render() }, ms('2027-01-11T08:00:00'));
    w = await week(); assert.match(w.t, /Nothing logged the week before\./, 'an empty week isn\'t left out'); assert.equal(w.days.length, 1); assert.match(w.t, /in the one session I rated/); assert.doesNotMatch(w.t, /Sessions lifted my mood|1 of 1/);
    // NUTRITION at 2 PM: yesterday and Friday, and today told apart
    await p.clock.setSystemTime(new Date('2027-01-03T14:00:00')); await goApp(p, 'nutrition'); w = await week('weekRev()'); assert.match(w.t, /I logged 3 days\. Not counting today yet, I had 2,350 kcal and 115 g protein a day/); assert.doesNotMatch(w.t, /Short of protein/);
    await p.clock.setSystemTime(new Date('2027-01-03T21:00:00')); w = await week('weekRev()'); assert.doesNotMatch(w.t, /Not counting today/, 'from 8 PM the day counts');
    // REWIRE, one urge: its strength is said, not judged
    await p.clock.setSystemTime(new Date('2027-01-04T12:00:00')); await goApp(p, 'rewire');
    await p.evaluate(([old, now]) => { S.log = [...old.map((at, i) => ({ id: 'o' + i, at, t: 'resist', b: 'b1', int: 8, trig: 'Stress', mins: 5, note: '' })), { id: 'n1', at: now, t: 'resist', b: 'b1', int: 5, trig: 'Stress', mins: 5, note: '' }]; save(); render() }, [[1, 2, 2, 3, 3, 3].map((d, i) => at(d, `1${i}:30`)), at(4, '09:30')]);
    await p.evaluate(() => ACT.review()); await p.waitForTimeout(400); const day = await text(p, 'dialog[open]'); assert.match(day, /Its strength was 5\.0\/10 against my usual 8\.0\./); assert.doesNotMatch(day, /weaker|losing its grip/); await shutAll(p);
    // TODAY the afternoon of the slip: not done, not to go, not next, and never a full ring
    await p.clock.setSystemTime(new Date('2027-01-03T14:00:00')); await p.evaluate(([done, slip]) => { S.log = [done, slip]; save() }, [{ id: 'd1', at: at(3, '08:10'), t: 'done', g: 'Reading' }, { id: 'sl', at: at(3, '11:00'), t: 'slip', b: 'b1', int: 6, trig: 'Boredom', note: '' }]);
    await today(p); await p.waitForTimeout(400);
    const c = await p.evaluate(() => { const c = tRewire(ymd(new Date())), r = document.querySelector('#today .ring[data-go=rewire]'); return { done: c.done, over: c.over, full: c.ring >= 1, label: r.getAttribute('aria-label'), next: document.querySelector('#today .nx')?.textContent || '' } });
    assert.deepEqual([c.done, c.over, c.full], [false, true, false]); assert.match(c.label, /slipped today/); assert.doesNotMatch(c.next, /Rewire/i, 'a ring that can\'t close isn\'t what\'s next');
  });

  await check('Every calendar marks today (2aaa): its number in the accent, underlined once the day has a colour of its own', async p => {
    await p.setViewportSize({ width: 402, height: 874 }); await open(p, '2027-01-12T16:30:00'); await sampleAll(p);
    await p.waitForFunction(() => /Sample data loaded/.test(document.querySelector('.ui-toast')?.textContent || ''), null, { timeout: 30000 });
    for (const dir of ['JOURNAL', 'MEDITATE', 'TRAINING', 'nutrition', 'rewire', 'data-analytics']) { await goApp(p, dir);
      const r = await p.evaluate(() => { const C = [...document.querySelectorAll('.cd.now,.cell.now')].filter(e => e.getClientRects().length), n = c => c.querySelector('span') || c, st = e => { const s = getComputedStyle(n(e)); return [s.color, s.textDecorationLine] }; if (C.length !== 1) return { n: C.length };
        const was = st(C[0]), plain = C[0].cloneNode(true); plain.classList.remove('now'); C[0].after(plain); const o = { n: 1, day: n(C[0]).textContent.trim(), differs: was[0] !== st(plain)[0] || was[1] !== st(plain)[1] }; plain.remove(); return o });
      assert.deepEqual([r.n, parseInt(r.day), r.differs], [1, 12, true], `${dir}: ${JSON.stringify(r)}`) }
  });

  await browser.close(); server.close();
  if (errs.length) { failed++; console.log('FAIL browser JavaScript errors\n  ' + errs.slice(0, 5).join('\n  ')); } else { passed++; console.log('PASS no browser JavaScript errors'); }
  console.log(failed ? `\nFAIL: ${failed} sleep check${failed === 1 ? '' : 's'} failed` : `\nPASS: ${passed} sleep checks${PARTS > 1 ? ` (part ${PART} of ${PARTS}, ${nth} in all)` : ''}`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
