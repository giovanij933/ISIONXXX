'use strict';

// How every page and sheet reads, on a year of sample data: each card and sheet of each app, from a small phone to a
// computer, against the rules in ARCHITECTURE.md 2zz. See README.md.
//   node look.test.js [APP...]   (default: all seven; an app's own run passes that app and ISIONXXX)
// AT=2027-01-04T09:45:00 sets another moment (the sample data runs up to it), WIDTHS=360,1280 other screens.
const { chromium } = require('playwright');
const fs = require('fs'), http = require('http'), path = require('path');
const SITE = path.resolve(process.env.SITE || path.join(__dirname, '../../site')), GH = !!process.env.GITHUB_ACTIONS, AT = process.env.AT || '2026-12-30T15:30:00';
// a small phone, an iPhone, an iPad mini and an iPad on its side, a computer; sheets on the smallest and the widest
const WIDTHS = (process.env.WIDTHS || '360,402,744,1024,1280').split(',').map(Number), SHEETS_AT = [WIDTHS[0], WIDTHS.at(-1)];
const EXT = /cdnjs|jsdelivr|fonts\.g|youtube|ytimg|googleapis|gstatic/;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };

// every sheet of every app, and what opens it
const tap = sel => `document.querySelector('${sel}').click()`, more = ['the ··· menu', tap('.ui-more-btn')], last = f => `(${f}).at(-1).id`;
const ACTS = { add: 'a new entry', note: 'the day\'s notes', review: 'the daily review', week: 'the weekly review', set: 'Settings' }, acts = (...a) => a.map(k => [ACTS[k], `ACT.${k}()`]);
const SHEETS = {
  ISIONXXX: [['Settings', tap('[data-tset]')], ['Sleep', tap('#today [data-ci=hist]')], ['an insight', tap('[data-ins="0"]')], ['Good night', 'slpOpen("night")'], ['Good morning', 'CI=ciDraft(ciToday());slpOpen("wake")'], ['Sync', tap('#isx-sync')]],
  JOURNAL: [...acts('add', 'note', 'review', 'week', 'set'), ['a trade', `ACT.edit(${last('S.trades.filter(t=>t.note)')})`], ['the plan', 'ACT.plan()'], more, ['a filter', tap('table.ui-lg thead .ui-lf')]],
  MEDITATE: [...acts('add', 'note', 'review', 'week', 'set'), ['a session\'s start', 'ACT.go()'], ['a session', `ACT.edit(${last('S.log')})`], more],
  TRAINING: [...acts('add', 'note', 'review', 'week', 'set'), ['a workout\'s start', 'ACT.go()'], ['a workout', `ACT.edit(${last('S.log')})`], more],
  nutrition: [['the cook-along', 'cookMode()'], ['a bowl', 'bowlForm()'], ['a quick add', 'quickForm()'], ['a meal', 'bowlForm(meals.find(m=>m.kind==="bowl"))'], ['the next meal', 'nextForm()'], ['the grocery list', 'groceryForm()'], ['a meal\'s nutrients', `info(${last('meals')})`], ['the daily review', 'reviewForm(rvDefault())'], ['the weekly review', 'weekRev()'], ['Settings', 'dataForm()'], more],
  'data-analytics': [['a session', 'sessionForm()'], ['the catalog', 'catalog()'], ['Rosetta', 'RI=0;rosetta()'], ['the tables', 'schemaModal()'], ['the daily review', 'reviewForm(rvDefault())'], ['the weekly review', 'weekRev()'], ['Settings', 'dataForm()'], more],
  rewire: [...acts('add', 'note', 'review', 'week', 'set'), ['an urge', 'ACT.urge()'], ['Habits', 'ACT.habits()'], ['an entry', `ACT.edit(${last('S.log.filter(e=>e.t!=="done")')})`], more],
};
const only = process.argv.slice(2), bad = only.filter(a => !SHEETS[a]);
if (bad.length) { console.error(`unknown app: ${bad.join(', ')} (one of ${Object.keys(SHEETS).join(' ')})`); process.exit(2) }

/* ---------- the rules, run in the page: on its cards, or on the sheet that's open ---------- */
const READ = phone => {
  const out = [], gone = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return !r.width || !r.height || s.visibility === 'hidden' || s.display === 'none' || +s.opacity <= .05 };
  const sheet = [...document.querySelectorAll('dialog[open],.modal:not(.hidden)>.box')].pop(), root = sheet || document.querySelector('#today') || document.body;
  // the palest gray, as the browser writes it: for placeholders, what's switched off, and marks (▾ › and the ring's i, .q), not for words
  const pale = (() => { const e = document.body.appendChild(document.createElement('i')); e.style.color = 'var(--text-muted)'; const c = getComputedStyle(e).color; e.remove(); return c })();
  const short = (t, n = 44) => t.trim().replace(/\s+/g, ' ').slice(0, n), title = c => c.querySelector('h1,h2,h3,.h'), name = c => short(title(c)?.textContent || c.className, 30);
  let cards = [...root.querySelectorAll('.card,.ui-hero,#today>section,#today>div>section')].filter(c => !gone(c)); cards = sheet ? [sheet] : cards.filter(c => !cards.some(o => o !== c && o.contains(c)));

  // cards stand 14 px apart, and their titles are one size (the Today card's and TODAY's greeting are larger)
  if (!sheet) {
    cards.slice(1).forEach((c, i) => { const a = cards[i].getBoundingClientRect(), b = c.getBoundingClientRect(), g = Math.round((b.top - a.bottom) * 10) / 10;
      if (Math.abs(a.left - b.left) < 2 && Math.abs(a.width - b.width) < 2 && g > -2 && g < 40 && Math.abs(g - 14) > 1) out.push(['gap', `${g} px between "${name(cards[i])}" and "${name(c)}", not 14`]) });
    const size = c => { const s = getComputedStyle(title(c)); return `${parseFloat(s.fontSize)} px, ${s.fontWeight}` }, T = cards.filter(c => title(c) && !gone(title(c))).slice(1), want = document.querySelector('#today') ? '20 px, 700' : '17 px, 600';
    T.filter(c => size(c) !== want).forEach(c => out.push(['title', `"${name(c)}" is ${size(c)}, not ${want}`]));
    const w = document.documentElement.scrollWidth - innerWidth; if (w > 1) out.push(['wide', `the page is ${w} px wider than the screen`]);
    document.querySelectorAll('table.ui-lg').forEach(t => { for (let p = t; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1) { out.push(['wide', `the log scrolls sideways: ${p.scrollWidth} px in ${p.clientWidth}`]); break } });
  }
  // a sheet opens at its top, with its title in sight
  if (sheet) { const h = title(sheet), b = sheet.getBoundingClientRect(), r = h?.getBoundingClientRect(), down = [sheet, ...sheet.querySelectorAll('*')].find(e => e.scrollTop > 2 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.contains(h));
    if (down) out.push(['top', `opens ${Math.round(down.scrollTop)} px down`]); else if (r && !gone(h) && (r.top < b.top - 1 || r.bottom > innerHeight)) out.push(['top', 'its title is out of sight']) }

  for (const c of cards) {
    const say = (rule, what) => out.push([rule, `${name(c)}: ${what}`]), C = c.getBoundingClientRect(), texts = [], small = new Set(), code = e => e.closest('pre,code,textarea,.sql,.code');
    // the card's text, each piece with its lines as drawn (cut to what its parents let show)
    const walk = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
    for (let t; t = walk.nextNode();) { const e = t.parentElement; if (!t.data.trim() || gone(e) || e.closest('script,style,title,option,[hidden]')) continue;
      const r = document.createRange(); r.selectNodeContents(t); let q = [...r.getClientRects()].filter(x => x.width > 1 && x.height > 1);
      for (let p = e; p && p !== c; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible' && !(p instanceof SVGElement)) { const b = p.getBoundingClientRect();
        q = q.map(x => ({ left: Math.max(x.left, b.left), right: Math.min(x.right, b.right), top: Math.max(x.top, b.top), bottom: Math.min(x.bottom, b.bottom) })).filter(x => x.right - x.left > 1 && x.bottom - x.top > 1) }
      if (q.length) texts.push({ t, e, q, size: parseFloat(getComputedStyle(e).fontSize) }) }
    const scrolls = e => { for (let p = e.parentElement; p && p !== c.parentElement; p = p.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1) return true };
    const at = (t, i, n = 1) => { const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + n); return [...r.getClientRects()].filter(x => x.width > 0) };

    for (const { t, e, q } of texts) { const words = short(t.data);
      // nothing within 10 px of the card's edge, unless it scrolls there
      const r = q.find(r => r.right > C.right - 10 || r.left < C.left + 10); if (r && !scrolls(e)) say('edge', `"${words}" is ${Math.round(Math.min(r.left - C.left, C.right - r.right))} px from the card's edge`);
      // a number stays on one line with its minus, its fraction and its unit, a rating with its word
      for (const m of t.data.matchAll(/[−+]\$?\d|\d+\/\d+|[¼-¾⅐-⅞] [a-z]+|\d[\d.,]* (?:min|g|mg|mcg|kcal|lb|mi|h|m|sets?|reps?|XP|days?|lessons?|trades?|sessions?|nights?|AM|PM)\b|\b(?:depth|mood|RPE|urge|[Pp]age|max) \d\S*|\d ?→ ?\d/g))
        if (!code(e) && new Set(at(t, m.index, m[0].length).filter(x => x.width > 1).map(x => Math.round(x.top / 6))).size > 1) say('cut', `"${m[0]}" is on two lines, in "${words}"`);
      // a minus is a minus, not a hyphen; thousands have their comma
      if (!code(e) && /(?:^|[\s(])-\$?\d/.test(t.data)) say('minus', `a hyphen for a minus in "${words}"`);
      if (!code(e) && /\b\d{4,} (?:trades|meals|sessions|workouts|lessons|entries|sets|reps|kcal|XP|records|days)\b/.test(t.data)) say('comma', `"${words}"`);
      // every word is drawn large enough to read, in a chart too (its own units can shrink)
      const svg = e.closest('svg'), k = (svg ? e.getScreenCTM()?.a || 1 : 1) * parseFloat(getComputedStyle(e).fontSize); if (k < 8.5 && !small.has(svg || e)) { small.add(svg || e); say('tiny', `"${words}"${svg ? ' and the rest of its chart\'s labels' : ''} at ${k.toFixed(1)} px`) }
      // anything to read is dark enough to read in the sun (ARCHITECTURE.md 2c)
      const ink = getComputedStyle(e)[svg ? 'fill' : 'color']; if (ink === pale && /[a-z\d]/i.test(t.data) && !e.closest('[aria-hidden=true],:disabled,[aria-disabled=true],.q')) say('pale', `"${words}" is in the gray of placeholders`);
      // names in a phone's log are there in full
      if (phone && e.closest('table.ui-lg tbody') && /hidden|clip/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1) say('name', `"${words}" is cut short in the log`) }

    // an hour and a half is "1h 30m", not "90 min" (Sleep has its own "7 h 10 m", the week's cardio its "35 / 150 min")
    for (const m of c.innerText.matchAll(/(?<![\d.,–-]|\/ )([\d,]+) min\b|\b0h \d|\d+h 0m/g)) if (!m[1] || +m[1].replace(/,/g, '') >= 60) say('time', `"${m[0]}"`);

    // no line starts or ends with the dot between two parts
    const nodes = []; for (const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); w.nextNode();) if (w.currentNode.data.trim() && !gone(w.currentNode.parentElement)) nodes.push(w.currentNode);
    const block = e => { while (e && /^inline(?!-block)/.test(getComputedStyle(e).display)) e = e.parentElement; return e };
    nodes.forEach((t, n) => { if (!t.data.includes('·') || t.parentElement.closest('svg,.ui-part>i')) return;
      for (let i = t.data.indexOf('·'); i >= 0; i = t.data.indexOf('·', i + 1)) { const dot = at(t, i)[0]; if (!dot) continue;
        // the next letter that way, in the same block
        const near = d => { let u = t, k = i + d, j = n; for (let z = 0; z < 400; z++) { if (k < 0 || k >= u.data.length) { u = nodes[j += d]; if (!u || block(u.parentElement) !== block(t.parentElement)) return; k = d > 0 ? 0 : u.data.length - 1; continue } if (/[^\s\u00a0]/.test(u.data[k])) return at(u, k)[0]; k += d } }, a = near(1), b = near(-1);
        if (a && a.top > dot.bottom - 2) say('dot', `a line ends with the dot in "${short(t.data, 60)}"`); else if (b && b.bottom < dot.top + 2) say('dot', `a line starts with the dot in "${short(t.data, 60)}"`) } });

    // no text over other text (a sheet's buttons float over what scrolls under them, so only on the page)
    if (!sheet) texts.forEach((a, i) => { const ink = (x, f) => [x.top + (x.bottom - x.top - f * .92) / 2, x.bottom - (x.bottom - x.top - f * .92) / 2];
      for (const b of texts.slice(i + 1, i + 40)) if (a.q.some(x => b.q.some(y => { const [t1, b1] = ink(x, a.size), [t2, b2] = ink(y, b.size); return Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1.5 && Math.min(b1, b2) - Math.max(t1, t2) > 1 }))) say('over', `"${short(a.t.data, 24)}" and "${short(b.t.data, 24)}" overlap`) });

    // each day under a bar chart is right under its own bar
    for (const x of c.querySelectorAll('.ui-xl')) { const bars = [...(x.previousElementSibling?.querySelectorAll('rect') || [])].map(b => b.getBoundingClientRect()), foot = Math.max(...bars.map(b => b.bottom));
      [...x.children].forEach((s, i) => { if (gone(s) || !bars[i]) return; const r = document.createRange(); r.selectNodeContents(s); const l = r.getBoundingClientRect(), off = l.left + l.width / 2 - bars[i].left - bars[i].width / 2, under = l.top - foot;
        if (Math.abs(off) > 1.5 || under < 0 || under > 14) say('label', `"${short(s.textContent)}" is ${Math.round(Math.abs(off))} px beside its bar and ${Math.round(under)} px under it`) }) }

    // a row of figures that wraps leaves none alone on its last line
    if (!sheet) for (const e of c.querySelectorAll('.ui-stats,.stats,.figs,.tiles')) { const y = [...e.children].filter(k => !gone(k)).map(k => Math.round(k.getBoundingClientRect().top)); if (y.length > 3 && new Set(y).size > 1 && y.filter(v => Math.abs(v - y.at(-1)) < 4).length === 1) say('alone', `"${short(e.lastElementChild.textContent, 30)}" is on a line of its own`) }

    // a finger has 44 px for every button: where one looks thinner, the room above and below it counts. Not for rows
    // right across the card (a legend's, 36 px each), nor in a log, where the whole row answers
    if (phone) for (const b of c.querySelectorAll('button,a.btn,[role=button]')) { if (gone(b) || b.disabled || b.closest('svg,[aria-hidden=true],tbody tr')) continue; b.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = b.getBoundingClientRect(); if (r.height >= 37.5 || r.width > 200 || r.top < 60 || r.bottom > innerHeight - 110) continue; const x = r.left + r.width / 2, y = r.top + r.height / 2, at = y => document.elementFromPoint(x, y)?.closest('button,a,[role=button]');
      if (at(y) === b && !(at(y - 20) && at(y + 20))) say('thin', `"${short(b.getAttribute('aria-label') || b.textContent, 30)}" answers a finger on less than 44 px (${Math.round(r.height)} px tall)`) }
  }
  return out;
};

const serve = root => new Promise(ok => { const s = http.createServer((q, r) => { let f = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!f.startsWith(root + path.sep)) { r.writeHead(403); return r.end() }
  if (f.endsWith('/')) f += 'index.html'; fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(b) }) }); s.listen(0, '127.0.0.1', () => ok(s)) });
const SHUT = () => { [...document.querySelectorAll('dialog[open]')].reverse().forEach(d => d.close()); document.querySelectorAll('.modal:not(.hidden)').forEach(() => typeof closeModal === 'function' && closeModal()); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) };

// read once at rest: a sheet takes half a second to rise, longer on a busy machine (what goes on for good, or moves with
// the scrolling, has no end and isn't waited for)
const MOVES = () => document.getAnimations().some(a => a.playState === 'running' && a.effect.getComputedTiming().endTime < 1e7);
const rest = async p => { for (let i = 0; i < 100 && await p.evaluate(MOVES); i++) await p.waitForTimeout(50) };

(async () => {
  if (!fs.existsSync(SITE)) { console.error(`no site at ${SITE}: run site.sh first, or set SITE`); process.exit(2) }
  const srv = await serve(SITE), BASE = `http://127.0.0.1:${srv.address().port}/`, b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const open = async (app, w, store) => { const touch = w <= 1024, c = await b.newContext({ viewport: { width: w, height: w < 700 ? 800 : 900 }, isMobile: touch, hasTouch: touch, serviceWorkers: 'block', locale: 'en-US' }); await c.route(EXT, r => r.abort());
    const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message.slice(0, 200))); await p.clock.install({ time: new Date(AT) });
    if (store) { await p.route('**/__put', r => r.fulfill({ contentType: 'text/html', body: '<p>' })); await p.goto(BASE + '__put'); await p.evaluate(s => { for (const k in s) localStorage.setItem(k, s[k]) }, store) }
    await p.goto(BASE + app + '/' + (app === 'ISIONXXX' ? '#today' : '')); await p.waitForTimeout(store ? 1400 : 800); await rest(p); return p };

  // the year Settings › Sample data loads, in every app and TODAY's sleep: made once, then each page starts with it
  const first = await open('ISIONXXX', 402); await first.evaluate(() => { window.__said = []; const t = UI.toast; UI.toast = (m, ...a) => { __said.push(m); return t(m, ...a) }; sampleAll() });
  await first.waitForFunction(() => __said.some(m => /^Sample data loaded/.test(m)), null, { timeout: 90000 }); await first.waitForTimeout(800);
  const year = await first.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter(k => !/^isx\.db\./.test(k)).map(k => [k, localStorage.getItem(k)]))); await first.context().close();

  const apps = Object.keys(SHEETS).filter(a => !only.length || only.includes(a)), R = new Map(apps.map(a => [a, new Map()])), seen = new Map(apps.map(a => [a, [0, 0]])), jobs = apps.flatMap(a => WIDTHS.map(w => [a, w]));
  const work = async () => { for (let j; j = jobs.shift();) { const [app, w] = j, say = (rule, what) => { const m = R.get(app), k = rule + '\t' + what; m.set(k, [...(m.get(k) || []), w]) };
    try { const p = await open(app, w, year); (await p.evaluate(READ, w < 700)).forEach(x => say(...x)); seen.get(app)[0]++;
      if (SHEETS_AT.includes(w)) for (const [name, js] of SHEETS[app]) {
        try { await p.evaluate(js + ';1'); await p.waitForTimeout(500); await rest(p); if (await p.evaluate(() => !!document.querySelector('dialog[open],.modal:not(.hidden)>.box'))) { (await p.evaluate(READ, w < 700)).forEach(([r, t]) => say(r, `${name} · ${t}`)); seen.get(app)[1]++ } else if (!/menu|filter/.test(name)) say('open', `${name} didn't open`) }
        catch (e) { say('open', `${name}: ${e.message.split('\n')[0].slice(0, 140)}`) }
        await p.evaluate(SHUT); await p.waitForTimeout(250) }
      p.errs.forEach(e => say('error', e)); await p.context().close() }
    catch (e) { say('open', e.message.split('\n')[0].slice(0, 160)) } } };
  await Promise.all([work(), work(), work()]); await b.close(); srv.close();

  let n = 0; for (const [app, m] of R) { console.log(`${app}: ${m.size ? `${m.size} to fix` : 'reads well'} (${seen.get(app)[0]} pages, ${seen.get(app)[1]} sheets)`);
    for (const [k, w] of m) { n++; const [rule, what] = k.split('\t'); console.log(`  ${rule.padEnd(6)} at ${[...new Set(w)].join(', ')}: ${what}`); if (GH) console.log(`::error title=Look · ${app} · ${rule}::at ${w.join(', ')}: ${what.replace(/%/g, '%25')}`) } }
  console.log(n ? `\nFAIL: ${n} to fix` : '\nPASS: every page and sheet reads well'); process.exitCode = n ? 1 : 0;
})().catch(e => { console.error(e); process.exit(2) });
