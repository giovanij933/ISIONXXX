'use strict';

// LEARN's Tableau lessons quote figures from "the apps' samples": the other apps' sample years, as LEARN's tables show them
// (DATA.tab). This loads every sample on a clock the test sets, works each figure out again from LEARN's own tables
// and checks it against the number in the lesson's text. A sample that changes, or a lesson edited without working
// its figure out, fails here. The samples run a year back from today, so the figures move a little from day to day:
// the lessons round them ("about") and each check allows that much (the joins and the averages by energy: as far as
// they go over a year of dates). Run with: SITE=… node learn.test.js
// (CHROME=… for a specific browser; DATES=2026-11-28T18:00:00,2027-03-15T18:00:00 to try other days).
// Then what LEARN keeps of what you do: a lesson open inside TODAY, a done lesson's quiz, a key that can't be saved.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const SITE = path.resolve(process.env.SITE || path.join(__dirname, '../..'));
const DATES = (process.env.DATES || '2026-11-28T18:00:00').split(',');
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.png': 'image/png' };

// each app's sample, and the stored list that shows it has loaded
const SAMPLES = [
  ['JOURNAL', "document.querySelector('[data-a=sample]').click()", 'isx.journal.v1', 'trades'],
  ['MEDITATE', "document.querySelector('[data-a=sample]').click()", 'isx.mind.v1', 'log'],
  ['TRAINING', "document.querySelector('[data-a=sample]').click()", 'isx.training.v1', 'log'],
  ['nutrition', "doAct('demo')", 'nj.mealnut.v1', 'meals'],
  ['rewire', "document.querySelector('[data-a=sample]').click()", 'isx.rewire.v1', 'log'],
];

// every figure, worked out from LEARN's tables the way the lesson says to build it
function figures() {
  const R = t => DATA.tab[t].map(row => Object.fromEntries(TBL[t].c.map(([n], i) => [n, row[i]])));
  const by = (a, f) => { const m = new Map(); a.forEach(x => { const k = f(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x) }); return m };
  const sum = (a, f) => a.reduce((s, x) => s + (+f(x) || 0), 0);
  const avg = (a, f) => { const v = a.map(f).filter(x => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null };
  const tr = R('trades'), ci = R('checkins'), wo = R('workouts'), me = R('meals'), mi = R('mind'), F = { src: DATA.src };
  const CI = Object.fromEntries(ci.map(c => [c.day, c])), inner = tr.filter(t => CI[t.day]);
  // tab2: entries, sets and RPE by type
  const T = by(wo, x => x.type);
  F.tab2 = { count: Object.fromEntries([...T].map(([k, v]) => [k, v.length])), rpe: Object.fromEntries([...T].map(([k, v]) => [k, avg(v, x => x.rpe)])) };
  // tab3: the relationship (each table on its own), then the inner and the left join on Day
  F.tab3 = { trades: tr.length, pnl: sum(tr, t => t.pnl), sleep: sum(ci, c => c.sleep), checkins: ci.length, energy: avg(ci, c => c.energy),
    inner: { n: inner.length, pnl: sum(inner, t => t.pnl), sleep: sum(inner, t => CI[t.day].sleep), energy: avg(inner, t => CI[t.day].energy) } };
  // tab13: profit factor, payoff ratio and the two $ per minute, per contract
  F.tab13 = [...by(tr, t => t.contract)].map(([c, v]) => {
    const w = v.filter(t => t.pnl > 0), l = v.filter(t => t.pnl < 0);
    return { c, n: v.length, pnl: sum(v, t => t.pnl), pf: l.length ? sum(w, t => t.pnl) / Math.abs(sum(l, t => t.pnl)) : null,
      po: l.length && w.length ? avg(w, t => t.pnl) / Math.abs(avg(l, t => t.pnl)) : null, apm: avg(v, t => t.minutes ? t.pnl / t.minutes : null) };
  });
  // tab14: a day's P&L on mornings with energy 1-2 against 4-5
  const DP = {}; tr.forEach(t => DP[t.day] = (DP[t.day] || 0) + t.pnl);
  const days = Object.keys(DP);
  const low = days.filter(d => CI[d] && CI[d].energy <= 2);
  F.tab14 = { lo: avg(low, d => DP[d]), loGreen: low.filter(d => DP[d] > 0).length, hi: avg(days.filter(d => CI[d] && CI[d].energy >= 4), d => DP[d]) };
  // tab15: kcal a logged day, a meal, a kind-day, and per kind
  const MD = {}, KD = {}; me.forEach(m => { MD[m.day] = (MD[m.day] || 0) + m.kcal; KD[m.kind + '|' + m.day] = (KD[m.kind + '|' + m.day] || 0) + m.kcal });
  const kd = Object.entries(KD);
  F.tab15 = { day: avg(Object.values(MD), x => x), meal: avg(me, m => m.kcal), kindDay: avg(kd, x => x[1]),
    bowl: avg(kd.filter(x => x[0].startsWith('bowl|')), x => x[1]), snack: avg(kd.filter(x => x[0].startsWith('snack|')), x => x[1]) };
  // tab17: days with at least 120 g of protein
  const PD = {}; me.forEach(m => PD[m.day] = (PD[m.day] || 0) + m.protein);
  F.tab17 = { hit: Object.values(PD).filter(v => v >= 120).length, days: Object.keys(PD).length };
  // tab18: the days each blend keeps
  const td = new Set(days), cd = new Set(ci.map(c => c.day));
  F.tab18 = { tradeDays: td.size, ciDays: cd.size, onlyTrades: [...td].filter(d => !cd.has(d)).length, onlyCi: [...cd].filter(d => !td.has(d)).length };
  // tab5: green and red days ({ FIXED [Day] : SUM([Pnl]) }), trades a day, and NQZ6 with and without context
  const side = D => { const s = new Set(D), x = tr.filter(t => s.has(t.day)); return { days: D.length, trades: x.length, perDay: x.length / D.length, avg: avg(x, t => t.pnl) } };
  const N = {}; tr.forEach(t => N[t.day] = (N[t.day] || 0) + 1);
  const hist = {}; Object.values(N).forEach(n => hist[n] = (hist[n] || 0) + 1);
  const nq = tr.filter(t => t.contract === 'NQZ6'), NQ = {}; nq.forEach(t => NQ[t.day] = (NQ[t.day] || 0) + t.pnl);
  const nd = Object.keys(NQ).sort();
  F.tab5 = { green: side(days.filter(d => DP[d] >= 0)), red: side(days.filter(d => DP[d] < 0)), hist,
    nqz6: { days: nd.length, first: nd[0], green: nd.filter(d => DP[d] >= 0).length, red: nd.filter(d => DP[d] < 0).length, flips: nd.filter(d => (DP[d] < 0) !== (NQ[d] < 0)).length } };
  // tab19: sets per exercise, per day you trained the type, and the type's share
  const all = sum(wo, w => w.sets);
  F.tab19 = Object.fromEntries([...by(wo.filter(w => w.sets != null), w => w.type)].map(([k, v]) => {
    const pd = {}; v.forEach(w => pd[w.day] = (pd[w.day] || 0) + w.sets);
    return [k, { perEx: avg(v, w => w.sets), perDay: avg(Object.values(pd), x => x), share: sum(v, w => w.sets) / all * 100 }];
  }));
  // tab6: weeks (Monday to Sunday) with mind sessions but no meditation
  const wk = d => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x.toDateString() };
  const W = {}; mi.forEach(m => { const k = wk(m.day); W[k] = (W[k] || 0) + (m.practice === 'Meditation' ? m.minutes : 0) });
  F.tab6 = { noMed: Object.values(W).filter(v => !v).length };
  // tab20: volume per exercise, all time and October 2026
  const V = {}, VO = {}; wo.forEach(w => { const v = (w.sets || 0) * (w.reps || 0) * (w.load || 0); V[w.exercise] = (V[w.exercise] || 0) + v; if (w.day.startsWith('2026-10')) VO[w.exercise] = (VO[w.exercise] || 0) + v });
  const top = Object.entries(V).sort((a, b) => b[1] - a[1]);
  F.tab20 = { top: top.slice(0, 5), others: top.length - 5, otherVol: sum(top.slice(5), x => x[1]), oct: Object.entries(VO).sort((a, b) => b[1] - a[1]).slice(0, 5).map(x => x[0]) };
  // tab7: the top meals, the top snacks, and their shares
  const NK = {}, SK = {}; me.forEach(m => { NK[m.name] = (NK[m.name] || 0) + m.kcal; if (m.kind === 'snack') { const s = SK[m.name] ??= { kcal: 0, n: 0 }; s.kcal += m.kcal; s.n++ } });
  const snk = sum(me.filter(m => m.kind === 'snack'), m => m.kcal), allK = sum(me, m => m.kcal);
  F.tab7 = { top: Object.entries(NK).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]), snackTotal: snk,
    snacks: Object.entries(SK).sort((a, b) => b[1].kcal - a[1].kcal).slice(0, 3).map(([name, s]) => ({ name, kcal: s.kcal, n: s.n, each: s.kcal / s.n, share: s.kcal / snk * 100, ofAll: s.kcal / allK * 100 })) };
  // the lessons' worked answers, as one line of text each
  F.text = Object.fromEntries(['tab2', 'tab3', 'tab13', 'tab14', 'tab15', 'tab17', 'tab18', 'tab5', 'tab19', 'tab6', 'tab20', 'tab7'].map(id => [id, LM[id].prac.sol.replace(/\s+/g, ' ')]));
  return F;
}

const n = s => +String(s).replace(/,/g, '');
// within a share of the quoted number (about), or within an amount of it
const near = (got, said, share, what) => assert.ok(Math.abs(got - said) <= Math.abs(said) * share, `${what}: ${Math.round(got * 100) / 100}, the lesson says ${said}`);
const within = (got, said, by, what) => assert.ok(Math.abs(got - said) <= by, `${what}: ${Math.round(got * 100) / 100}, the lesson says ${said}`);

// [lesson, the words in its answer (numbers captured), the check]
const FIGURES = [
  ['tab2', /Most logged: Weighted on both samples \(\d+ entries on the built-in sample, about ([\d,]+) on the apps' samples/, (m, F) => {
    const c = F.tab2.count; assert.equal(Object.keys(c).sort((a, b) => c[b] - c[a])[0], 'Weighted'); near(c.Weighted, n(m[1]), .06, 'Weighted entries');
  }],
  ['tab2', /on the apps' samples the two are level \(both about ([\d.]+), Bodyweight a shade ahead\)/, (m, F) => {
    const r = F.tab2.rpe; within(r.Weighted, n(m[1]), .1, 'Weighted RPE'); within(r.Bodyweight, n(m[1]), .1, 'Bodyweight RPE'); assert.ok(r.Bodyweight >= r.Weighted, 'Bodyweight ahead');
  }],
  ['tab2', /On the apps' samples Stretch has no RPE either/, (m, F) => { assert.ok(F.tab2.count.Stretch > 0); assert.equal(F.tab2.rpe.Stretch, null) }],
  ['tab3', /apps' samples: about ([\d,]+) trades, \$([\d,]+), ([\d,]+) h \(([\d,]+) check-ins\), ([\d.]+)/, (m, F) => {
    const x = F.tab3; near(x.trades, n(m[1]), .03, 'trades'); near(x.pnl, n(m[2]), .03, 'P&L'); near(x.sleep, n(m[3]), .03, 'sleep'); near(x.checkins, n(m[4]), .03, 'check-ins'); within(x.energy, n(m[5]), .1, 'energy');
  }],
  ['tab3', /apps' samples: about ([\d,]+) trades, \$([\d,]+), ([\d,]+) h, ([\d.]+)/, (m, F) => {
    const x = F.tab3.inner; near(x.n, n(m[1]), .04, 'inner join trades'); near(x.pnl, n(m[2]), .1, 'inner join P&L'); near(x.sleep, n(m[3]), .04, 'inner join sleep'); within(x.energy, n(m[4]), .15, 'inner join energy');
    assert.ok(x.n < F.tab3.trades, 'the inner join drops trades');
  }],
  ['tab3', /apps' samples about ([\d,]+) and \$([\d,]+)\)/, (m, F) => { near(F.tab3.trades, n(m[1]), .03, 'left join trades'); near(F.tab3.pnl, n(m[2]), .03, 'left join P&L') }],
  ['tab3', /apps' samples about ([\d,]+) h\), energy is still weighted by trades \([\d.]+; about ([\d.]+)\)/, (m, F) => {
    near(F.tab3.inner.sleep, n(m[1]), .04, 'left join sleep'); within(F.tab3.inner.energy, n(m[2]), .15, 'left join energy');
  }],
  ['tab13', /so (\d+) to (\d+) contracts/, (m, F) => assert.ok(F.tab13.length >= n(m[1]) && F.tab13.length <= n(m[2]), `${F.tab13.length} contracts`)],
  ['tab13', /The top profit factor \(above (\d+)\) belongs to a thin contract with fewer than (\d+) trades/, (m, F) => {
    const top = [...F.tab13].sort((x, y) => (y.pf ?? 0) - (x.pf ?? 0))[0];
    assert.ok(top.pf > n(m[1]) && top.n < n(m[2]), `${top.c}: profit factor ${top.pf.toFixed(2)} on ${top.n} trades`);
  }],
  ['tab13', /the busiest contract \(about (\d+) trades\) sits between about (\d) and (\d), and usually one to four sit below 1/, (m, F) => {
    const b = [...F.tab13].sort((x, y) => y.n - x.n)[0]; near(b.n, n(m[1]), .14, 'the busiest contract\'s trades');
    assert.ok(b.pf > n(m[2]) - .1 && b.pf < n(m[3]) + .3, `${b.c}'s profit factor: ${b.pf.toFixed(2)}`);
    const below = F.tab13.filter(c => c.pf != null && c.pf < 1).length; assert.ok(below >= 1 && below <= 6, `${below} below 1`);   // 1 to 4 on 98% of a year's dates
  }],
  ['tab13', /most between ([\d.]+) and ([\d.]+), at most one above (\d+)/, (m, F) => {
    const po = F.tab13.map(c => c.po).filter(v => v != null);
    assert.ok(po.filter(v => v >= n(m[1]) && v <= n(m[2])).length > po.length / 2, 'most payoff ratios in the range'); assert.ok(po.filter(v => v > n(m[3])).length <= 1, 'at most one above ' + m[3]);
  }],
  ['tab13', /on the apps' samples for most contracts, most of which made money too/, (m, F) => {
    const neg = F.tab13.filter(c => c.apm < 0); assert.ok(neg.length > F.tab13.length / 2, `${neg.length} of ${F.tab13.length} negative`);
    assert.ok(neg.filter(c => c.pnl > 0).length > neg.length / 2, 'most of them made money');
  }],
  ['tab14', /apps' samples: usually a loss of a few hundred vs about ([\d,]+)\), but some of them still finish green/, (m, F) => {
    // about 30 trading mornings a year are that low, so their average swings with the date: from about -875 to a little
    // over +150 (a loss on 95% of a year's dates); the high ones go from about 670 to 990
    near(F.tab14.hi, n(m[1]), .21, 'a high-energy day'); assert.ok(F.tab14.lo < 200 && F.tab14.lo > -900 && F.tab14.lo < F.tab14.hi / 3, `a low-energy day: ${Math.round(F.tab14.lo)}`);
    assert.ok(F.tab14.loGreen > 0, 'a low-energy day that finished green');
  }],
  ['tab15', /Apps' samples: about ([\d,]+) a day \(above it\) and about ([\d,]+)\./, (m, F) => {
    near(F.tab15.day, n(m[1]), .03, 'kcal a day'); assert.ok(F.tab15.day > 2400, 'above the target'); near(F.tab15.meal, n(m[2]), .03, 'kcal a meal');
  }],
  ['tab15', /apps' samples: about ([\d,]+) → ([\d,]+)\)/, (m, F) => { near(F.tab15.day, n(m[1]), .03, 'kcal a day'); near(F.tab15.kindDay, n(m[2]), .03, 'kcal a kind-day') }],
  ['tab15', /\(apps' samples: about ([\d,]+) and ([\d,]+),/, (m, F) => { near(F.tab15.bowl, n(m[1]), .05, 'a bowl day'); near(F.tab15.snack, n(m[2]), .08, 'a snack day') }],
  ['tab17', /about ([\d,]+) of ([\d,]+) on the apps' samples/, (m, F) => { near(F.tab17.hit, n(m[1]), .08, 'days at 120 g'); near(F.tab17.days, n(m[2]), .03, 'days with meals') }],
  ['tab18', /apps' samples: about ([\d,]+) trade days, about ([\d,]+) check-in days; about ([\d,]+) only in sheet 1, about ([\d,]+) only in sheet 2/, (m, F) => {
    const x = F.tab18; near(x.tradeDays, n(m[1]), .03, 'trade days'); near(x.ciDays, n(m[2]), .03, 'check-in days'); within(x.onlyTrades, n(m[3]), 4, 'only in sheet 1'); near(x.onlyCi, n(m[4]), .06, 'only in sheet 2');
  }],
  ['tab5', /Apps' samples: about ([\d,]+) green days \(about ([\d,]+) trades, ([\d.]+) a day, about \+([\d,]+) a trade\), about ([\d,]+) red \(about ([\d,]+) trades, ([\d.]+) a day, about -([\d,]+) a trade\)/, (m, F) => {
    const { green: g, red: r } = F.tab5;
    near(g.days, n(m[1]), .05, 'green days'); near(g.trades, n(m[2]), .05, 'green-day trades'); within(g.perDay, n(m[3]), .1, 'trades a green day'); near(g.avg, n(m[4]), .08, 'a green-day trade');
    near(r.days, n(m[5]), .05, 'red days'); near(r.trades, n(m[6]), .05, 'red-day trades'); within(r.perDay, n(m[7]), .1, 'trades a red day'); near(-r.avg, n(m[8]), .08, 'a red-day trade');
  }],
  ['tab5', /About the same number of trades either way/, (m, F) => within(F.tab5.red.perDay, F.tab5.green.perDay, .3, 'trades a red day against a green one')],
  ['tab5', /Apps' samples: (\d+) to (\d+) trades a day, (\d+) most often \(about ([\d,]+) days\); days with (\d+) or more are rare \(about (\d+)\)/, (m, F) => {
    const h = F.tab5.hist, k = Object.keys(h).map(Number);
    assert.equal(Math.min(...k), n(m[1])); assert.equal(Math.max(...k), n(m[2])); assert.equal(k.sort((a, b) => h[b] - h[a])[0], n(m[3]), 'most often');
    near(h[m[3]], n(m[4]), .08, `${m[3]}-trade days`); within(k.filter(x => x >= n(m[5])).reduce((s, x) => s + h[x], 0), n(m[6]), 3, `days with ${m[5]} or more`);
  }],
  ['tab5', /where NQZ6 is the front month only since September: about (\d+) days, most of them green/, (m, F) => {
    const q = F.tab5.nqz6; assert.equal(q.first.slice(5, 7), '09', 'NQZ6 from ' + q.first); near(q.days, n(m[1]), .1, 'NQZ6 days'); assert.ok(q.green > q.red, `${q.green} green, ${q.red} red`);
  }],
  ['tab5', /about (\d+) on the apps' samples\. Use context/, (m, F) => within(F.tab5.nqz6.flips, n(m[1]), 3, 'days that flip')],
  ['tab19', /about (\d+) on the apps' samples, where Stretch also goes from (\d+) to (\d+)\)/, (m, F) => {
    const x = F.tab19; near(x.Weighted.perDay, n(m[1]), .05, 'Weighted sets a day'); within(x.Stretch.perEx, n(m[2]), .1, 'Stretch sets an entry'); within(x.Stretch.perDay, n(m[3]), 1, 'Stretch sets a day');
  }],
  ['tab19', /Weighted is about \d+% of all sets on the sample, (\d+)% on apps/, (m, F) => within(F.tab19.Weighted.share, n(m[1]), 2.5, 'Weighted share of sets')],
  ['tab6', /On the apps' samples a couple of weeks in the year have no meditation/, (m, F) => assert.ok(F.tab6.noMed >= 1 && F.tab6.noMed <= 4, `${F.tab6.noMed} weeks`)],
  ['tab20', /Leg Press is your top exercise on both samples \(on the apps' samples the Other bar, over (\d+) exercises together, is bigger still\)/, (m, F) => {
    const x = F.tab20; assert.equal(x.top[0][0], 'Leg Press'); assert.ok(x.others > n(m[1]), `${x.others} others`); assert.ok(x.otherVol > x.top[0][1], 'Other is bigger');
  }],
  ['tab20', /On the apps' samples at most one place changes/, (m, F) => {
    const all = F.tab20.top.map(x => x[0]); assert.ok(F.tab20.oct.filter(e => all.includes(e)).length >= 4, `October: ${F.tab20.oct.join(', ')}; all time: ${all.join(', ')}`);
  }],
  ['tab7', /Eggs, Salmon and a third bowl on the apps' samples/, (m, F) => {
    const t = F.tab7.top; assert.deepEqual(t.slice(0, 2), ['Eggs bowl', 'Salmon bowl']); assert.match(t[2], / bowl$/);
  }],
  ['tab7', /apps' samples: Protein shake about ([\d,]+), then two foods you have less often but bigger \(([^:]+): which two depends on the day\)/, (m, F) => {
    const [a, ...b] = F.tab7.snacks, named = m[2].split(/, (?:a )?/).map(x => x.replace(/^a /, ''));
    assert.equal(a.name, 'Protein shake'); near(a.kcal, n(m[1]), .08, 'Protein shake');
    b.forEach(s => { assert.ok(named.includes(s.name), `${s.name} isn't named (${named.join(', ')})`); assert.ok(s.n < a.n && s.each > a.each, `${s.name}: ${s.n} times, ${Math.round(s.each)} kcal each`) });
  }],
  ['tab7', /Protein shake about ([\d.]+)% on the apps' samples/, (m, F) => within(F.tab7.snacks[0].ofAll, n(m[1]), .3, 'Protein shake of all kcal')],
  ['tab7', /about ([\d,]+) on the apps' samples\): Almonds/, (m, F) => near(F.tab7.snackTotal, n(m[1]), .08, 'snack kcal')],
  ['tab7', /apps' samples: Protein shake about (\d+)%, the next two under (\d+)% each/, (m, F) => {
    const [a, ...b] = F.tab7.snacks; within(a.share, n(m[1]), 2, 'Protein shake of snack kcal'); b.forEach(s => assert.ok(s.share < n(m[2]), `${s.name}: ${s.share.toFixed(1)}%`));
  }],
  ['tab7', /all three are far above 1,000 and stay/, (m, F) => F.tab7.snacks.forEach(s => assert.ok(s.kcal > 3000, `${s.name}: ${Math.round(s.kcal)}`))],
];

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
  for (const time of DATES) {
    const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await ctx.route(/cdnjs|jsdelivr|youtube|ytimg|fonts\.g|gstatic/, r => r.abort());
    const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(`${time}: ${e.message}`));
    p.on('dialog', d => d.accept());
    await p.clock.install({ time: new Date(time) });
    let F;
    try {
      // every app's sample year, then TODAY's check-ins (which follow JOURNAL's days), then LEARN's tables
      for (const [app, load, key, list] of SAMPLES) {
        await p.goto(BASE + app + '/'); await p.waitForLoadState('load'); await p.waitForTimeout(500);
        await p.evaluate(load);
        await p.waitForFunction(([k, l]) => { try { return (JSON.parse(localStorage.getItem(k))?.[l] || []).length > 50 } catch (e) { return false } }, [key, list], { timeout: 20000 });
        await p.waitForTimeout(300);
      }
      await p.goto(BASE + 'ISIONXXX/#today'); await p.waitForFunction(() => typeof ciSample === 'function');
      await p.evaluate(() => ciSample());
      await p.goto(BASE + 'data-analytics/'); await p.waitForFunction(() => typeof DATA === 'object' && typeof LM === 'object');
      F = await p.evaluate(figures);
      // the tables the figures use (study is LEARN's own sessions, and none of them uses it)
      assert.deepEqual(['trades', 'workouts', 'mind', 'meals', 'checkins'].filter(t => !F.src[t]), [], 'every table comes from its app, not LEARN\'s built-in sample');
      passed++; console.log(`PASS ${time}: every app's sample in LEARN's tables`);
    } catch (e) { failed++; console.log(`FAIL ${time}: loading the samples\n  ${String(e && e.stack || e).split('\n').slice(0, 3).join('\n  ')}`); await ctx.close(); continue; }
    for (const [id, re, fn] of FIGURES) {
      const name = `${time} ${id}: ${re.source.replace(/\\/g, '').slice(0, 70)}`;
      try {
        const m = F.text[id].match(re);
        assert.ok(m, `the lesson no longer says this: ${re}`);
        fn(m, F); passed++; console.log('PASS ' + name);
      } catch (e) { failed++; console.log('FAIL ' + name + '\n  ' + String(e && e.message || e).split('\n')[0]); }
    }
    await ctx.close();
  }
  // what LEARN keeps of what you do, on a phone, on a clock the test sets (ARCHITECTURE.md, 2u's *Later*)
  // a check still waiting after four minutes (on a question nobody answers, say) fails: it held the whole run up to its
  // time limit, without a word of which one it was
  const ended = f => { let t; return Promise.race([f, new Promise((_, no) => { t = setTimeout(() => no(new Error('still waiting after 4 minutes')), 24e4) })]).finally(() => clearTimeout(t)) };
  const check = async (name, fn) => {
    const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await ctx.route(/cdnjs|jsdelivr|youtube|ytimg|fonts\.g|gstatic/, r => r.abort());
    const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(`${name}: ${e.message}`)); p.on('dialog', d => d.accept());
    await p.clock.install({ time: new Date('2026-12-27T15:00:00') });
    try { await ended(fn(p)); passed++; console.log('PASS ' + name) }
    catch (e) { failed++; console.log('FAIL ' + name + '\n  ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n  ')) }
    await ctx.close();
  };
  const learn = async p => { await p.goto(BASE + 'data-analytics/'); await p.waitForFunction(() => typeof LM === 'object' && typeof sessions !== 'undefined' && document.documentElement.classList.contains('ui-ready')) };
  const kept = (p, k) => p.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null'), k);
  // LEARN's 500 ms timer runs on the test's clock: time moves on in steps, so it ticks as it would
  const pass = async (p, min) => { for (let i = 0; i < min * 2; i++) { await p.clock.runFor(30000); await p.waitForTimeout(20) } };
  await check('inside TODAY, an open lesson\'s minutes reach TODAY when you go to another tab, and time in another app isn\'t counted', async p => {
    await p.goto(BASE + 'ISIONXXX/#today'); await p.waitForFunction(() => typeof tExtract === 'function' && typeof drawToday === 'function'); await p.waitForTimeout(500);
    await p.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close()));
    await p.evaluate(() => show('learn')); await p.waitForFunction(() => document.getElementById('f-learn')?.dataset.ready, null, { timeout: 20000 }); await p.waitForTimeout(500);
    const f = p.frames().find(x => /\/data-analytics\//.test(x.url()));
    await f.evaluate(() => openLesson('tab2')); await pass(p, 10);
    // the Today tab, the lesson still open in LEARN's pane (hidden, so no visibilitychange reaches it)
    await p.evaluate(() => show('today')); await pass(p, 0.5); await p.evaluate(() => drawToday());
    const card = await p.evaluate(() => tExtract(ymd(new Date())));
    // (the test's clock also moves on with real time between its steps: a few seconds)
    assert.match(card?.big || '', /^1[01] min$/, `TODAY's LEARN card while the lesson is open shows its 10 minutes (was "${card?.big}")`);
    // 20 minutes in TRAINING, then back to the lesson: its timer stood still
    await p.evaluate(() => show('training')); await pass(p, 20);
    await p.evaluate(() => show('learn')); await pass(p, 0.5);
    const t = await f.evaluate(() => stSec());
    assert.ok(t >= 600 && t < 660, `the lesson's timer after 20 minutes in another app reads ${t} s, not about 600`);
    await f.click('.lvh [data-act=lclose]'); await p.waitForTimeout(300);
    const S = await f.evaluate(() => sessions.map(s => s.min));
    assert.ok(S.length === 1 && S[0] >= 10 && S[0] < 12, `one session of about 10 minutes, not 30 (${JSON.stringify(S)})`);
  });
  await check('a done lesson\'s quiz, answered outside a review, is recorded as study', async p => {
    await learn(p); await p.evaluate(() => sample(true)); await p.waitForTimeout(300);
    const id = await p.evaluate(() => (LESSONS.find(l => l.quiz && progress[l.id]?.done && !progress[l.id]?.sr) || LESSONS.find(l => l.quiz && progress[l.id]?.done)).id);
    const before = (await kept(p, 'xl.events.v1')).length;
    await p.evaluate(id => openLesson(id), id); await p.click(`.opt[data-v="${await p.evaluate(id => LM[id].quiz.a, id)}"]`); await p.waitForTimeout(300);
    assert.equal((await kept(p, 'xl.events.v1')).length, before + 1, `answering ${id}'s quiz added an event`);
  });
  await check('a key that can\'t be saved doesn\'t stop the others: the lesson just done is still your last one', async p => {
    await learn(p);
    // the sessions can't be written (a full disk, a database that refused them)
    await p.evaluate(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'xl.sessions.v1') throw new Error('test: no room'); return set.call(this, k, v) } });
    await p.evaluate(() => openLesson('tab3')); await p.click(`.opt[data-v="${await p.evaluate(() => LM.tab3.quiz.a)}"]`); await p.waitForTimeout(300);
    assert.equal((await kept(p, 'xl.settings.v1'))?.last, 'tab3', 'the settings (the last lesson, the plan) were saved');
    assert.equal((await kept(p, 'xl.progress.v1'))?.tab3?.done, true, 'and the progress');
  });
  await browser.close(); server.close();
  if (errs.length) { failed++; console.log('FAIL no browser JavaScript errors\n  ' + errs.join('\n  ')); } else { passed++; console.log('PASS no browser JavaScript errors'); }
  console.log(`\n${failed ? 'FAIL' : 'OK'}: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
