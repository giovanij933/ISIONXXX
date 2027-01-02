/* ISIONXXX // ui — shared, accessible UI components for the ISIONXXX apps.

   How it works
   - Every component is a function: props in, an HTML string out. Text is always escaped, so props can carry user
     data safely. Components hold no state: the app keeps it and renders again.
   - UI.mount(root) is called once per page. It handles clicks and keys for every component under root through
     delegation (so it survives innerHTML re-renders), keeps ARIA state in step, and fires one event:
       root.addEventListener('ui-change', e => { e.detail.name, e.detail.value })
   - Styles live in ui.css; tokens are --ui-* custom properties so an app can retheme without touching the file.

   Components: card, meter, week, status, segmented, rating, choiceList, stepper, button, emptyState, skeleton,
   plus UI.toast(message) for announcements, and UI.confirm / UI.ask / UI.undo in place of the browser's confirm() and
   prompt(). See ui.html for every component, its props and its states.
   UI.haptic(kind) is a tick under the finger; choices, main buttons, deletes and a sheet's swipe already tick on their own.
   UI.appearance() is the Settings row for Auto / Light / Dark; UI.theme() reads the choice, UI.theme(v) sets it.
   UI.checkins() is the one reader of TODAY's check-ins (isx.checkin.v1): every record rebuilt with its own types.
   UI.market(day) says whether US futures trade that day; UI.sampleIn / sampled / sampleRow take a loaded sample out again.
   UI.gl(canvas, setup) draws a 3D moment with Three.js where the device can, and gives null where it can't; on it,
   UI.orb (the breathing orb), and UI.bloom (light rising from what was just done).
*/
(() => {
  'use strict';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const attr = o => Object.entries(o).filter(([, v]) => v != null && v !== false).map(([k, v]) => v === true ? k : `${k}="${esc(v)}"`).join(' ');
  const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
  let seq = 0;
  const uid = p => `ui-${p}-${(++seq).toString(36)}`;
  const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const sr = t => `<span class="ui-sr">${esc(t)}</span>`;   // read by screen readers, not shown

  /* ---------- status: a small labelled badge ----------
     { text, tone: 'ok' | 'bad' | 'live' | 'neutral' }                                                  */
  function status({ text, tone = 'neutral' } = {}) {
    if (!text) return '';
    return `<span class="ui-status ui-${esc(tone)}">${tone === 'live' ? '<i aria-hidden="true"></i>' : ''}${esc(text)}</span>`;
  }

  /* ---------- meter: progress toward a goal ----------
     { label, value, max, display?, tone? }  display = the text shown (defaults to "value / max").
     Edge cases: missing or non-numeric value or max shows "—" and an empty bar; values past max fill the
     bar and turn it 'done'; negatives count as 0.                                                         */
  function meter({ label = '', value, max, display, tone } = {}) {
    const v = num(value), m = num(max), ok = v != null && m != null && m > 0;
    const pct = ok ? Math.min(100, Math.max(0, v / m * 100)) : 0, done = ok && v >= m;
    const text = display ?? (ok ? `${v} / ${m}` : '—'), id = uid('m');
    return `<div class="ui-meter${done ? ' ui-done' : ''}${tone ? ' ui-' + esc(tone) : ''}">
      <div class="ui-meter-row"><span id="${id}">${esc(label)}</span><b aria-hidden="true">${esc(text)}</b></div>
      <div class="ui-meter-bar" ${attr({ role: 'progressbar', 'aria-labelledby': id, 'aria-valuemin': 0, 'aria-valuemax': ok ? m : 100, 'aria-valuenow': ok ? Math.max(0, Math.min(v, m)) : 0, 'aria-valuetext': ok ? text + (done ? ', goal met' : '') : 'no data' })}><i style="width:${pct.toFixed(1)}%"></i></div></div>`;
  }

  /* ---------- week: the last N days as a strip ----------
     { days: [{ date: Date|'YYYY-MM-DD', state: ''|'on'|'pos'|'neg'|'half'|'live' }], label?, words? }
     words maps a state to what a screen reader hears (defaults below); the last day is marked as today.     */
  const WORDS = { '': 'nothing', on: 'done', pos: 'good', neg: 'missed', half: 'partly', live: 'in progress' };
  function week({ days = [], label = 'Last 7 days', words = {} } = {}) {
    if (!days.length) return '';
    const W = { ...WORDS, ...words };
    return `<ol class="ui-week" aria-label="${esc(label)}">${days.map((d, i) => {
      const dt = d.date instanceof Date ? d.date : new Date(String(d.date) + 'T12:00:00'), today = i === days.length - 1;
      const name = isNaN(dt) ? '' : DAY[dt.getDay()];
      return `<li class="${today ? 'ui-today' : ''}"><i class="ui-${esc(d.state || 'none')}" aria-hidden="true"></i><span aria-hidden="true">${name.charAt(0)}</span>${sr(`${today ? 'Today' : name}: ${W[d.state || ''] ?? d.state}`)}</li>`;
    }).join('')}</ol>`;
  }

  /* ---------- button ----------
     { label, act?, variant: 'primary'|'secondary'|'ghost', busy?, disabled?, attrs? }
     busy shows a spinner, keeps the width, sets aria-busy and blocks clicks (loading state).               */
  function button({ label, act, variant = 'secondary', busy = false, disabled = false, attrs = {} } = {}) {
    return `<button type="button" class="ui-btn ui-${esc(variant)}${busy ? ' ui-busy' : ''}" ${attr({ 'data-act': act, disabled: disabled || busy, 'aria-busy': busy ? 'true' : null, ...attrs })}><span>${esc(label)}</span></button>`;
  }

  /* ---------- card: one app's summary ----------
     { id, title, status?, big?, bigTone?, sub?: string[], rows?: [label, value][], meters?: meter props[],
       week?: week props, actions?: button props[], openLabel? }
     The whole card opens its app (one real button stretched over the card), while its action buttons stay
     separate controls; nested interactive elements would confuse screen readers.                         */
  function card({ id, title, status: st, big, bigTone, sub = [], rows = [], meters = [], week: wk, actions = [], openLabel } = {}) {
    const h = uid('h');
    return `<article class="ui-card" ${attr({ 'data-card': id, 'aria-labelledby': h })}>
      <div class="ui-card-head"><h3 id="${h}"><button type="button" class="ui-card-open" data-open="${esc(id)}" aria-label="${esc(openLabel || `Open ${title}`)}">${esc(title)}</button></h3>${status(st || {})}</div>
      ${big != null ? `<p class="ui-big${bigTone ? ' ui-' + esc(bigTone) : ''}">${esc(big)}</p>` : ''}
      ${sub.filter(Boolean).length ? `<p class="ui-sub">${sub.filter(Boolean).map(esc).join(' · ')}</p>` : ''}
      ${rows.length ? `<dl class="ui-rows">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
      ${meters.filter(Boolean).map(meter).join('')}
      ${wk ? week(wk) : ''}
      ${actions.length ? `<div class="ui-actions">${actions.map(a => button({ ...a, attrs: { 'data-go': id, ...(a.attrs || {}) } })).join('')}</div>` : ''}
    </article>`;
  }

  /* ---------- segmented: pick one of a few (radio group) ----------
     { name, label, options: [{ value, label, hint? }], value, disabled? }
     Keyboard: arrows / Home / End move and select (standard radio-group behaviour); Tab leaves the group. */
  function segmented({ name, label, options = [], value, disabled = false, className = 'ui-seg' } = {}) {
    if (!options.length) return '';
    const sel = options.findIndex(o => o.value === value), tab = sel >= 0 ? sel : 0;
    return `<div class="${className}" role="radiogroup" ${attr({ 'aria-label': label, 'data-ui': 'radio', 'data-name': name, 'aria-disabled': disabled ? 'true' : null })}>${options.map((o, i) =>
      `<button type="button" role="radio" ${attr({ 'aria-checked': i === sel ? 'true' : 'false', tabindex: i === tab ? 0 : -1, 'data-value': JSON.stringify(o.value), 'aria-label': o.hint ? `${o.label}, ${o.hint}` : null, disabled, title: o.hint })}>${esc(o.label)}</button>`).join('')}</div>`;
  }

  /* ---------- rating: a 1–N scale, optionally with words ----------
     { name, label, min=1, max=5, value, words?: string[] (indexed by value) }                            */
  function rating({ name, label, min = 1, max = 5, value, words = [] } = {}) {
    const options = [];
    for (let v = min; v <= max; v++) options.push({ value: v, label: String(v), hint: words[v] });
    const w = words[value];
    return `<div class="ui-rating"><div class="ui-field-label"><span>${esc(label)}</span>${w ? `<em aria-hidden="true">${esc(w)}</em>` : ''}</div>${segmented({ name, label, options, value })}</div>`;
  }

  /* ---------- choiceList: a vertical list of choices ----------
     { name, label, options: [{ value, label, detail?, disabled? }], value, multiple? }
     One pick: a radio group (dot). Several (multiple: true, value = array): checkboxes (tick box).
     Keyboard: arrows / Home / End move; one-pick lists select as they move; Space toggles in multi lists.   */
  function choiceList({ name, label, options = [], value, multiple = false, empty = 'Nothing to choose from' } = {}) {
    if (!options.length) return `<p class="ui-empty-inline">${esc(empty)}</p>`;
    const on = o => multiple ? (Array.isArray(value) && value.includes(o.value)) : o.value === value;
    const first = Math.max(0, options.findIndex(o => on(o) && !o.disabled)), firstOk = options.findIndex(o => !o.disabled);
    const tab = on(options[first]) ? first : firstOk;
    return `<div class="ui-list${multiple ? ' ui-multi' : ''}" ${attr({ role: multiple ? 'group' : 'radiogroup', 'aria-label': label, 'data-ui': multiple ? 'check' : 'radio', 'data-name': name })}>${options.map((o, i) =>
      `<button type="button" ${attr({ role: multiple ? 'checkbox' : 'radio', 'aria-checked': on(o) ? 'true' : 'false', tabindex: i === tab ? 0 : -1, 'data-value': JSON.stringify(o.value), disabled: o.disabled })}><span class="ui-list-label">${esc(o.label)}</span>${o.detail ? `<em>${esc(o.detail)}</em>` : ''}</button>`).join('')}</div>`;
  }

  /* ---------- stepper: a number with − / + ----------
     { name, label, value, min, max, step=1, unit?, format?(v) }
     The value itself is a spinbutton: focus it and use Up / Down (Page Up / Down = 5 steps, Home / End =
     limits). The buttons do the same and disable at the limits.                                          */
  function stepper({ name, label, value, min = -Infinity, max = Infinity, step = 1, unit = '', format } = {}) {
    const v = num(value) ?? (isFinite(min) ? min : 0), txt = (format ? format(v) : String(v)) + (unit ? ' ' + unit : '');
    return `<div class="ui-stepper" role="group" ${attr({ 'aria-label': label, 'data-ui': 'step', 'data-name': name, 'data-min': isFinite(min) ? min : null, 'data-max': isFinite(max) ? max : null, 'data-step': step, 'data-unit': unit || null })}>
      <button type="button" data-d="-1" ${attr({ 'aria-label': `Decrease ${label}`, disabled: v - step < min - 1e-9 })}>−</button>
      <output role="spinbutton" tabindex="0" ${attr({ 'aria-label': label, 'aria-valuenow': v, 'aria-valuemin': isFinite(min) ? min : null, 'aria-valuemax': isFinite(max) ? max : null, 'aria-valuetext': txt })}>${esc(txt)}</output>
      <button type="button" data-d="1" ${attr({ 'aria-label': `Increase ${label}`, disabled: v + step > max + 1e-9 })}>+</button></div>`;
  }

  /* ---------- emptyState ----------
     { title, body?, action?: button props }                                                               */
  function emptyState({ title, body, action } = {}) {
    return `<div class="ui-empty"><p class="ui-empty-title">${esc(title)}</p>${body ? `<p class="ui-sub">${esc(body)}</p>` : ''}${action ? button({ variant: 'primary', ...action }) : ''}</div>`;
  }

  /* ---------- skeleton: loading placeholder ----------
     { label='Loading', lines=3 }  Announced once to screen readers; the shimmer stops under Reduce Motion.  */
  function skeleton({ label = 'Loading', lines = 3 } = {}) {
    return `<div class="ui-skeleton" role="status" aria-live="polite" aria-busy="true">${sr(label + '…')}${Array.from({ length: Math.max(1, lines) }, (_, i) => `<i aria-hidden="true" style="width:${[92, 70, 84, 60][i % 4]}%"></i>`).join('')}</div>`;
  }

  /* ---------- toast: a short announcement ----------
     UI.toast('Saved') — shown for 3 s and read by screen readers (polite).                                 */
  let toastEl, toastT;
  // a toast shows above an open sheet too: a <dialog> sits in the page's top layer, above any z-index, so the toast is a
  // popover, shown (again) last to be on top of it; it leaves the top layer once it has faded
  const pop = el => { if (!el.showPopover) return; try { if (el.matches(':popover-open')) el.hidePopover(); el.showPopover() } catch (e) {} };
  /* ---------- haptic: a tick under the finger (ARCHITECTURE.md 2ff) ----------
     UI.haptic(kind)   'select' a choice changed · 'tap' a main button · 'warn' something deleted (with Undo) ·
     'success' something finished. An iPhone's Safari has no vibration API, but its switch control (<input type=checkbox
     switch>) ticks when it flips (iOS 18 and later), so a hidden one in <head> is flipped; on Android, navigator.vibrate.
     A desktop, or a phone with System Haptics off, feels nothing. Called from the tap's own handler (the click below),
     since a browser may only allow it in answer to a touch. At most one every 60 ms. */
  const IOS = !('vibrate' in navigator) && (/iP(hone|od|ad)/.test(navigator.userAgent) || /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);   // an iPad says Macintosh
  let hapT = 0, hapIn = false;
  function tick() {
    hapIn = true;
    try { const l = document.createElement('label'), i = document.createElement('input'); i.type = 'checkbox'; i.setAttribute('switch', ''); l.hidden = true; l.setAttribute('aria-hidden', 'true'); l.append(i); document.head.append(l); l.click(); l.remove() } catch (e) {}
    hapIn = false;
  }
  function haptic(kind = 'select') {
    const now = Date.now(); if (now - hapT < 60) return;
    const n = { select: 1, tap: 1, warn: 2, success: 2 }[kind] || 1;
    // a page no one has touched yet can't vibrate (Chrome refuses it, and says so in the console); only a tick that
    // happens starts the 60 ms
    if ('vibrate' in navigator) { if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return; hapT = now; try { navigator.vibrate({ select: 8, tap: 12, warn: [20, 70, 20], success: [10, 60, 14] }[kind] || 8) } catch (e) {} return }
    if (!IOS) return;
    hapT = now; tick(); if (n > 1) setTimeout(tick, 110);
  }
  // a row's small "i" (i.q) explains the row in its title, which a phone never shows: a tap on it says it in a toast,
  // instead of acting on the row it sits in (a filter, mostly)
  document.addEventListener('click', e => {
    const q = e.target.closest?.('i.q[title]'); if (!q) return;
    e.preventDefault(); e.stopPropagation(); toast(q.title);
  }, true);
  // a log row opens its entry: a tap anywhere on it (not on a control of its own) is a tap on its chevron (.ui-open)
  document.addEventListener('click', e => {
    const tr = e.target.closest?.('table.ui-lg>tbody>tr'); if (!tr || e.target.closest('button,a,input,select,textarea,label,summary,[role=button],[contenteditable]')) return;
    const o = tr.querySelector('.ui-open'); if (o && !getSelection().toString()) o.click();
  });
  // which taps tick: a choice (segmented controls, ratings, chips, tabs, switches, checkboxes, radio rows, a pressed
  // filter row) and the main buttons. Everyday buttons and links don't: haptics mean something only when they're rare
  const PICK = '.ui-seg button,.ui-seg [role=radio],[role=radio],[role=tab],[role=switch],[aria-pressed],.chips>button,.chip,.pick,input[type=checkbox],input[type=radio]';
  const MAIN = '.pri,.go,.ui-primary,.ui-danger-fill';
  document.addEventListener('click', e => {
    if (hapIn || !e.isTrusted) return;   // the apps' own .click() calls (a keyboard's Enter) aren't a finger
    const t = e.target.closest?.('button,a,input,[role=button],[role=radio],[role=tab],[role=switch],[aria-pressed],.pick'); if (!t || t.disabled || t.closest('head')) return;
    if (t.matches(MAIN)) haptic('tap'); else if (t.matches(PICK)) haptic('select');
  }, true);

  function toast(msg, { tone } = {}) {
    if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'ui-toast'; toastEl.setAttribute('role', 'status'); toastEl.setAttribute('aria-live', 'polite'); toastEl.setAttribute('popover', 'manual'); document.body.appendChild(toastEl) }
    toastEl.textContent = msg; pop(toastEl); toastEl.className = 'ui-toast ui-on' + (tone ? ' ui-' + tone : '');
    clearTimeout(toastT); toastT = setTimeout(() => { toastEl.classList.remove('ui-on'); toastT = setTimeout(() => { try { toastEl.hidePopover?.() } catch (e) {} }, 300) }, 3000);
  }

  /* ---------- confirm, ask, undo: the app's own versions of confirm(), prompt() and "are you sure?" ----------
     The browser's dialogs are grey system alerts titled with the site's address, on an iPhone home-screen app too.
       UI.confirm({ title, body, ok = 'OK', cancel = 'Cancel', danger }) → Promise<boolean>
       UI.ask({ title, body, value, placeholder, ok, cancel }) → Promise<string | null>   (null when cancelled)
       UI.ask({ title, body, fields: [{ label, value, placeholder, num }], … }) → Promise<string[] | null>   several at
         once, each with its label (num: an amount, typed on the number pad); the first one still empty has the focus
       UI.undo(message, undoFn, { ms = 6000 })   a toast with an Undo button (⌘Z / Ctrl+Z too) while it shows
     A single delete should happen at once and offer UI.undo; UI.confirm is for what can't be taken back (delete
     everything, replace from a backup, discard a session in progress). The sheet is a <dialog>, so it gets the
     apps' glass, rises as a sheet on phones, closes on Escape, a tap outside or a swipe down, and gives focus back. */
  function sheet({ title, body, ok, cancel, danger, input, fields }) {
    return new Promise(resolve => {
      const back = document.activeElement, d = document.createElement('dialog'), id = uid('cf'), F = fields || (input ? [input] : []), no = F.length ? null : false;
      const field = f => { const i = `<input class="ui-cf-in" type="text" autocomplete="off"${f.num ? ' inputmode="decimal"' : ''}${f.label ? '' : ` aria-labelledby="${id}t"`} value="${esc(f.value ?? '')}" placeholder="${esc(f.placeholder || '')}">`; return f.label ? `<label class="ui-cf-l">${esc(f.label)}${i}</label>` : i };
      d.className = 'ui-cf'; d.setAttribute('aria-labelledby', id + 't'); if (body) d.setAttribute('aria-describedby', id + 'b');
      d.innerHTML = `<form><h3 id="${id}t" class="ui-cf-t">${esc(title)}</h3>${body ? `<p id="${id}b" class="ui-cf-b">${esc(body)}</p>` : ''}${F.map(field).join('')}
        <div class="ui-cf-a"><button type="button" class="ui-btn ui-secondary" data-cf="no">${esc(cancel)}</button><button type="submit" class="ui-btn ${danger ? 'ui-danger-fill' : 'ui-primary'}" data-cf="yes">${esc(ok)}</button></div></form>`;
      const inps = [...d.querySelectorAll('input')], inp = inps.find(x => !x.value) || inps[0];
      let done = false;
      const finish = v => {
        if (done) return; done = true; if (d.open) d.close(); setTimeout(() => d.remove(), 400);
        try { if (back && back.isConnected) back.focus({ preventScroll: true }) } catch (e) {}
        resolve(v);
      };
      d.querySelector('form').addEventListener('submit', e => { e.preventDefault(); const v = inps.map(x => x.value.trim()); finish(fields ? v : input ? v[0] : true) });
      d.querySelector('[data-cf=no]').addEventListener('click', () => finish(no));
      d.addEventListener('close', () => finish(no));   // Escape, a swipe down, or closed by the page
      d.addEventListener('click', e => {               // a tap on the backdrop, outside the sheet
        if (e.target !== d) return; const r = d.getBoundingClientRect();
        if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) finish(no);
      });
      document.body.appendChild(d); d.showModal();
      // the safe choice has focus: Cancel when it destroys something, the field when asking
      (inp || (danger ? d.querySelector('[data-cf=no]') : d.querySelector('[data-cf=yes]'))).focus();
      if (inp) inp.select();
    });
  }
  const confirmSheet = ({ title, body, ok = 'OK', cancel = 'Cancel', danger = false } = {}) => sheet({ title, body, ok, cancel, danger });
  const ask = ({ title, body, value = '', placeholder = '', fields, ok = 'OK', cancel = 'Cancel' } = {}) => sheet({ title, body, ok, cancel, fields, input: { value, placeholder } });
  let undoEl, undoT, undoFn;
  // while it shows, the app's other toasts sit above it (ui.css, html.ui-has-undo): one drawn over it hid the button
  function undoHide() { clearTimeout(undoT); undoFn = null; if (undoEl) undoEl.classList.remove('ui-on'); document.documentElement.classList.remove('ui-has-undo') }
  function undo(msg, fn, { ms = 6000 } = {}) {
    haptic('warn');
    // this is the answer to a toast that said something was under way ("Removing the sample data…")
    if (toastEl && toastEl.textContent.endsWith('…')) { clearTimeout(toastT); toastEl.classList.remove('ui-on'); toastT = setTimeout(() => { try { toastEl.hidePopover?.() } catch (e) {} }, 300) }
    if (!undoEl) {
      undoEl = document.createElement('div'); undoEl.className = 'ui-toast ui-undo'; undoEl.setAttribute('role', 'status');
      undoEl.innerHTML = '<span></span><button type="button" class="ui-undo-b">Undo</button>'; document.body.appendChild(undoEl);
      undoEl.lastChild.addEventListener('click', () => { const f = undoFn; undoHide(); if (f) f() });
      document.addEventListener('keydown', e => {
        if (!undoFn || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== 'z' || e.target.closest('input,textarea,select,[contenteditable]')) return;
        e.preventDefault(); const f = undoFn; undoHide(); f();
      });
    }
    if (!undoEl.isConnected) document.body.appendChild(undoEl);
    clearTimeout(undoT); undoFn = fn; undoEl.firstChild.textContent = msg;
    document.documentElement.style.setProperty('--ui-undo-h', undoEl.offsetHeight + 'px'); document.documentElement.classList.add('ui-has-undo');
    requestAnimationFrame(() => undoEl.classList.add('ui-on')); undoT = setTimeout(undoHide, ms);
  }

  /* ---------- behaviour ---------- */
  const fire = (el, name, value) => el.dispatchEvent(new CustomEvent('ui-change', { bubbles: true, detail: { name, value } }));
  const val = b => { try { return JSON.parse(b.dataset.value) } catch (e) { return b.dataset.value } };
  const items = g => [...g.querySelectorAll(':scope > [role=radio], :scope > [role=checkbox]')].filter(b => !b.disabled);
  function pick(g, b, focus) {
    if (!b || b.disabled || g.getAttribute('aria-disabled') === 'true') return;
    const multi = g.dataset.ui === 'check';
    if (multi) b.setAttribute('aria-checked', b.getAttribute('aria-checked') === 'true' ? 'false' : 'true');
    else items(g).forEach(x => x.setAttribute('aria-checked', x === b ? 'true' : 'false'));
    roam(g, b, focus);
    fire(g, g.dataset.name, multi ? items(g).filter(x => x.getAttribute('aria-checked') === 'true').map(val) : val(b));
  }
  function roam(g, b, focus) { items(g).forEach(x => x.tabIndex = x === b ? 0 : -1); if (focus) b.focus() }
  function stepBy(g, dir, big) {
    const out = g.querySelector('output'), step = +g.dataset.step || 1, min = g.dataset.min != null ? +g.dataset.min : -Infinity, max = g.dataset.max != null ? +g.dataset.max : Infinity;
    const cur = +out.getAttribute('aria-valuenow'), dec = n => (String(n).split('.')[1] || '').length;
    // add exactly one step to whatever value is there (6.75 + 0.5 = 7.25, no snapping to the step grid), then round to
    // the decimals in play so 0.2 + 0.1 is 0.3, not 0.30000000000000004
    const next = dir === 'min' ? min : dir === 'max' ? max : +Math.min(max, Math.max(min, cur + dir * step * (big ? 5 : 1))).toFixed(Math.max(dec(step), dec(cur)));
    if (!isFinite(next) || next === cur) return;
    const txt = String(+next.toFixed(6)) + (g.dataset.unit ? ' ' + g.dataset.unit : '');
    out.setAttribute('aria-valuenow', next); out.setAttribute('aria-valuetext', txt); out.textContent = txt;
    g.querySelector('[data-d="-1"]').disabled = next - step < min - 1e-9; g.querySelector('[data-d="1"]').disabled = next + step > max + 1e-9;
    fire(g, g.dataset.name, next);
  }
  function mount(root = document) {
    if (root.__ui) return root; root.__ui = true;
    root.addEventListener('click', e => {
      const s = e.target.closest('[data-ui=step] [data-d]'); if (s) return stepBy(s.parentElement, +s.dataset.d);
      const b = e.target.closest('[data-ui=radio] > [role=radio], [data-ui=check] > [role=checkbox]'); if (b) pick(b.parentElement, b, false);
      const busy = e.target.closest('.ui-busy'); if (busy) { e.preventDefault(); e.stopImmediatePropagation() }
    }, true);
    root.addEventListener('keydown', e => {
      const out = e.target.closest('[data-ui=step] > output');
      if (out) {
        const k = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 1, PageDown: -1, Home: 'min', End: 'max' }[e.key];
        if (k != null) { e.preventDefault(); stepBy(out.parentElement, k, e.key.startsWith('Page')) }
        return;
      }
      const b = e.target.closest('[data-ui] > [role=radio], [data-ui] > [role=checkbox]'); if (!b) return;
      const g = b.parentElement, L = items(g), i = L.indexOf(b), multi = g.dataset.ui === 'check';
      const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: L.length - 1 }[e.key];
      if (to != null) { e.preventDefault(); const n = L[(to + L.length) % L.length]; multi ? roam(g, n, true) : pick(g, n, true); return }
      if (multi && e.key === ' ') { e.preventDefault(); pick(g, b, true) }
    });
    return root;
  }

  /* ---------- hero: an app's day at a glance ----------
     { key, title, sub?, big?: {value, label?, tone?: 'pos'|'neg'}, rings: [{ key, label, value, max, display?, done? }], action?: button props,
       stats?: [{ label, value, tone?, sub?, attrs? (makes it a button), on? (chosen) }] — tiles in place of rings, e.g. P&L by period,
       log?: today's entries, listed in the card in time order ({ at, tag?, text, tone? }, as in timeline) }
     Rings fill toward each goal (done = full + tick). key makes UI.animate fill them from where they were and notice a
     ring that just completed. Rings are read as "Calories: 1,420 of 2,000".                                    */
  // timeline rows, shared by hero's log and timeline()
  /* ---------- nobr: values stay whole in running text ----------
     UI.nobr(html) — a browser may end a line after the minus of "−$382.50" (a loss then read as a gain), inside "4-7-8",
     between a number and its word ("10" and "AM", "1 ½" and "cup"), and before a "·". Each of those is kept on one line
     (.ui-nb), and so is a short part of "a · b · c" ("45 g protein"); the words are the same, and tags, fields and
     pictures are left alone. The reviews, JOURNAL's plan, NUTRITION's sheets, Up next and TODAY's lines pass through it. */
  const NB = /[−+-]?\$\d(?:[\d,.]*\d)?[kM]?(?: → [−+-]?\$\d(?:[\d,.]*\d)?)?|\d+(?:-\d+)+|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?) \d{1,2}(?:, \d{4})?(?!\d)|RPE \d(?:\.\d+)?|~?(?:\d(?:[\d,.:]*\d)?(?: ?[¼-¾⅐-⅞])?|[¼-¾⅐-⅞])(?: ?[→/×–] ?\d(?:[\d,.]*\d)?)?(?: [A-Za-z]{1,12}(?![\w-]))?/g;
  const nb1 = t => `<span class="ui-nb">${t}</span>`, nobr = h => String(h).replace(/<(textarea|select|svg|style|script)\b[\s\S]*?<\/\1>|<[^>]*>|[^<]+/g, t => t[0] === '<' ? t : t.split(' · ').map((p, i, a) => a.length > 1 && p.length < 17 && / /.test(p.trim()) ? nb1(p)
    : p.replace(NB, m => /^~?[\d,.:]+$|^\$[\d,.]+[kM]?$/.test(m) ? m : nb1(m))).join(nb1(' ·') + ' '));
  /* UI.rvTitle(name, day, more) — what goes in the <h3> of a sheet about a day or a week (the reviews, JOURNAL's notes and
     plan): its name, and under it the day ('YYYY-MM-DD' reads "Sat, Jan 2, 2027"; anything else is used as it is), then
     more (the app's own HTML). Read aloud and copied, it is one line: "Daily review · Sat, Jan 2, 2027". */
  /* A sheet opens at its title. Safari scrolls to whatever holds the focus a moment after a sheet is up, and
     preventScroll doesn't stop it: with the focus on a Done button at its end, a guide longer than the screen opened
     halfway down, its title out of sight. So the button (sel) gets the focus only in a sheet that fits the screen; in a
     longer one the title does, and the next Tab goes to the first control */
  const openAt = (d, sel = '[data-gx]') => {
    d.showModal(); const b = d.querySelector(sel), h = d.querySelector('h1,h2,h3');
    if (b && d.scrollHeight <= d.clientHeight + 1) b.focus({ preventScroll: true });
    else if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }) }
    d.scrollTop = 0;
  };
  const rvDay = d => /^\d{4}-\d\d-\d\d$/.test(d) ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : String(d ?? '');
  const rvTitle = (name, day, more = '') => `${esc(name)}${sr(' · ')}<span class="ui-rvd">${esc(rvDay(day))}${more}</span>`;
  // UI.dots(html): "a · b · c" as a summary line (UI.segs), so it wraps between its parts and no line starts or ends with a
  // dot; text without one goes through UI.nobr
  const dots = h => { const p = String(h).split(' · '); return p.length > 1 ? segs(p.map(nobr)) : nobr(h) };
  const tlRows = items => items.filter(x => x && isFinite(x.at)).sort((a, b) => a.at - b.at)
    .map(x => `<li${x.tone ? ` class="ui-${esc(x.tone)}"` : ''}><time>${TFMT.format(x.at)}</time><i aria-hidden="true"></i><span>${dots((x.tag ? `<b>${esc(x.tag)}</b> ` : '') + esc(x.text))}</span></li>`).join('');
  function hero({ key = 'hero', title, sub, big, rings = [], stats = [], action, log = [] } = {}) {
    const ring = r => {
      const v = num(r.value), m = num(r.max), f = r.done ? 1 : v != null && m > 0 ? Math.max(0, Math.min(1, v / m)) : 0, done = r.done ?? (v != null && m > 0 && v >= m);
      const said = r.display ?? (v != null && m != null ? `${v} of ${m}` : 'no data');
      return `<li class="ui-ring${done ? ' ui-done' : ''}" data-ring="${esc(key + ':' + r.key)}" data-done="${done ? 1 : 0}" data-label="${esc(r.label)}">
        <svg viewBox="0 0 44 44" aria-hidden="true"><circle class="ui-rt" cx="22" cy="22" r="18"/><circle class="ui-rf" cx="22" cy="22" r="18" pathLength="100" stroke-dasharray="0 100" data-to="${(f * 100).toFixed(1)}"/>${done ? '<path class="ui-ck" d="M15.5 22.5l4.5 4.5 8.5-9"/>' : ''}</svg>
        <span class="ui-ring-l" aria-hidden="true">${esc(r.label)}</span><b aria-hidden="true">${esc(r.display ?? (v != null ? v : '—'))}</b>${sr(`${r.label}: ${said}${done ? ', done' : ''}`)}</li>`;
    };
    return `<section class="ui-hero" aria-label="${esc(title)}">
      <div class="ui-hero-top"><div><h2>${esc(title)}</h2>${sub ? `<p class="ui-sub">${esc(sub)}</p>` : ''}</div>
        ${big ? `<p class="ui-hero-big"><b data-count="${esc(key)}:big"${big.tone === 'pos' || big.tone === 'neg' ? ` class="ui-${big.tone}"` : ''}>${esc(big.value)}</b>${big.label ? `<span>${esc(big.label)}</span>` : ''}</p>` : ''}</div>
      ${rings.length ? `<ul class="ui-rings">${rings.map(ring).join('')}</ul>` : ''}
      ${stats.length ? `<div class="ui-stats-c"><div class="ui-stats">${stats.map(st => { const tag = st.attrs ? 'button' : 'div';
        return `<${tag} class="ui-stat${st.on ? ' ui-on' : ''}"${st.attrs ? ` type="button" ${attr(st.attrs)}${st.on != null ? ` aria-pressed="${!!st.on}"` : ''}` : ''}><span class="ui-stat-l">${esc(st.label)}</span><b${st.tone === 'pos' || st.tone === 'neg' ? ` class="ui-${st.tone}"` : ''}>${esc(st.value)}</b>${st.sub ? `<small>${dots(esc(st.sub))}</small>` : ''}</${tag}>` }).join('')}</div></div>` : ''}
      ${action ? `<div class="ui-actions">${button({ variant: 'primary', ...action })}</div>` : ''}
      ${(() => {
        // today's entries, in a side panel on wide screens (header + count, or a placeholder until there are some)
        const n = log.filter(x => x && isFinite(x.at)).length, rows = tlRows(log), when = esc(String(title).toLowerCase()), hid = 'ui-hl-' + String(key).replace(/[^\w-]/g, '_');   // from the key, not a running count: the same data gives the same HTML, so UI.paint can tell nothing changed
        return `<div class="ui-hero-side${n ? '' : ' ui-empty'}"><div class="ui-hero-side-h"><span id="${hid}">Logged ${when}</span>${n ? `<span>${n} ${n === 1 ? 'entry' : 'entries'}</span>` : ''}</div>
          ${n > HL_MAX ? `<button type="button" class="ui-hl-b" data-ui-hl="${esc(key)}" aria-controls="${hid}l" aria-expanded="${HL.has(key)}">${hlWords(n - HL_KEEP, HL.has(key))}</button>` : ''}
          ${n ? `<ol id="${hid}l" class="ui-tl ui-hero-log${n > HL_MAX && !HL.has(key) ? ' ui-folded' : ''}" aria-labelledby="${hid}">${rows}</ol>` : `<p class="ui-hero-none">Nothing logged yet ${when}. It shows up here as you go.</p>`}</div>`;
      })()}</section>`;
  }
  // a long day (JOURNAL's sixty trades) is folded to its last entries, so the card stays a card and the page under it is
  // within reach; a tap shows them all, and it stays that way for that card until the app is opened again
  const HL = new Set(), HL_MAX = 12, HL_KEEP = 8;
  const hlWords = (n, on) => on ? `Show the last ${HL_KEEP} only` : `Show ${n} earlier`;
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-ui-hl]'); if (!b) return;
    const k = b.dataset.uiHl, on = !HL.has(k), ol = document.getElementById(b.getAttribute('aria-controls')); on ? HL.add(k) : HL.delete(k);
    b.setAttribute('aria-expanded', on); b.textContent = hlWords((ol?.children.length || 0) - HL_KEEP, on); ol?.classList.toggle('ui-folded', !on);
  });

  /* ---------- timeline: what happened today, in order ----------
     { title='Today so far', items: [{ at (ms), tag?, text, tone?: 'pos'|'neg' }], empty, color? }            */
  const TFMT = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
  function timeline({ title = 'Today so far', items = [], empty = 'Nothing logged yet today.' } = {}) {
    const L = items.filter(x => x && isFinite(x.at)), id = uid('tl');
    return `<section class="ui-tl-wrap" aria-labelledby="${id}"><div class="ui-card-head"><h2 id="${id}" class="ui-tl-h">${esc(title)}</h2>${status({ text: L.length ? `${L.length} ${L.length === 1 ? 'entry' : 'entries'}` : '—' })}</div>
      ${L.length ? `<ol class="ui-tl">${tlRows(L)}</ol>` : `<p class="ui-sub">${esc(empty)}</p>`}</section>`;
  }

  /* ---------- animate: motion after a render ----------
     UI.animate(root, { onDone(labels) }) — call after each render. Rings fill from where they were last time (from 0
     the first time), [data-count] numbers count up from their last value, and rings that turned done since the last
     render pop and are passed to onDone (not on the first render). Nothing moves under Reduce Motion.          */
  const MEM = { ring: new Map(), count: new Map(), done: new Map(), tl: new Set(), tlInit: false, chart: new Map() };
  function countUp(node, from, to) {
    const re = /[-−]?\d[\d,]*(\.\d+)?/, num = x => +x[0].replace(/,/g, '').replace('−', '-'), m = to.match(re); if (!m) return;
    const end = num(m), fm = from && from.match(re), start = fm ? num(fm) : 0, dp = m[1] ? m[1].length - 1 : 0;
    if (start === end) return;
    const fmt = v => { const s = Math.abs(v).toFixed(dp), [i, f] = s.split('.'); return (v < 0 ? '−' : '') + (m[0].includes(',') ? Number(i).toLocaleString('en-US') : i) + (f ? '.' + f : '') };
    const t0 = performance.now(), D = 650;
    // the number gets its own layer while it counts (ui.css .ui-counting), so each frame repaints the number, not the page
    node.classList.add('ui-counting');
    const step = now => { const k = Math.min(1, Math.max(0, (now - t0) / D)), e = 1 - Math.pow(1 - k, 3); node.textContent = to.replace(re, fmt(start + (end - start) * e)); if (k < 1 && node.isConnected) requestAnimationFrame(step); else { node.textContent = to; node.classList.remove('ui-counting') } };
    requestAnimationFrame(step);
  }
  /* charts stretch their viewBox to fit the card (preserveAspectRatio="none"), so a corner radius in chart units came
     out squashed or lost: each bar's rx / ry are set for the size the chart is drawn at, so its corners are round,
     up to 5 px (half the bar's width at most). Again when the window's width changes. (ARCHITECTURE.md 2ff) */
  function roundBars(c) {
    const vb = c.viewBox && c.viewBox.baseVal, bars = c.querySelectorAll('rect:not(.hit):not([fill=none])'); if (!vb || !vb.width || !bars.length) return;
    const r = c.getBoundingClientRect(); if (!r.width || !r.height) return;
    const sx = r.width / vb.width, sy = r.height / vb.height;
    bars.forEach(b => {
      const w = b.width.baseVal.value * sx, h = b.height.baseVal.value * sy, R = Math.max(0, Math.min(5, w / 2, h / 2));
      const rx = (R / sx).toFixed(2), ry = (R / sy).toFixed(2);
      b.setAttribute('rx', rx); b.setAttribute('ry', ry); b.style.rx = rx + 'px'; b.style.ry = ry + 'px';
    });
  }
  let roundT = 0, roundW = innerWidth;
  addEventListener('resize', () => { if (innerWidth === roundW) return; roundW = innerWidth; clearTimeout(roundT); roundT = setTimeout(() => document.querySelectorAll('svg.chart').forEach(roundBars), 150) });
  // the fills under line charts fade to nothing, strongest at the line: one set of gradients for the page, coloured
  // from the palette (ui.css), which the apps' area shapes use (.cg / .cr / .ca .ar)
  function gradients() {
    if (document.getElementById('ui-grads') || !document.body) return;
    const g = (id, cls, flip) => `<linearGradient id="${id}" x1="0" y1="${flip ? 1 : 0}" x2="0" y2="${flip ? 0 : 1}"><stop offset="0" class="${cls}"/><stop offset="1" class="${cls} ui-g0"/></linearGradient>`;
    document.body.insertAdjacentHTML('beforeend', `<svg id="ui-grads" class="ui-grads" width="0" height="0" aria-hidden="true" focusable="false"><defs>${g('ui-g-ok', 'ui-gs-ok')}${g('ui-g-bad', 'ui-gs-bad', 1)}${g('ui-g-acc', 'ui-gs-acc')}</defs></svg>`);
  }
  function animate(root = document, { onDone } = {}) {
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, fresh = [];
    gradients();
    root.querySelectorAll('[data-ring]').forEach(li => {
      const k = li.dataset.ring, rf = li.querySelector('.ui-rf'), to = rf.dataset.to, from = MEM.ring.get(k), wasDone = MEM.done.get(k), done = li.dataset.done === '1';
      MEM.ring.set(k, to); MEM.done.set(k, done);
      if (calm) { rf.setAttribute('stroke-dasharray', `${to} 100`); return }
      rf.setAttribute('stroke-dasharray', `${from ?? 0} 100`);
      requestAnimationFrame(() => requestAnimationFrame(() => rf.setAttribute('stroke-dasharray', `${to} 100`)));
      if (done && wasDone === false) { li.classList.add('ui-pop'); fresh.push(li.dataset.label); haptic('success') }
    });
    // timeline entries that weren't there last render slide in with a glow (never on the first render)
    root.querySelectorAll('.ui-tl li, .tl li').forEach(li => {
      const k = li.textContent; if (MEM.tlInit && !MEM.tl.has(k) && !calm) li.classList.add('ui-new'); MEM.tl.add(k);
    }); MEM.tlInit = true;
    // charts draw themselves in when they first appear or their data changes: lines trace, bars grow, areas fade.
    // While it draws, the chart is its own layer (ui.css svg.ui-draw), so each frame repaints the chart, not the page;
    // the class comes off once the last bar has grown. Shapes you can't see (the apps' transparent tap areas) don't fade
    // Reads first, then writes: reading a style or a size right after a change forces the browser to recompute the page,
    // and doing that per chart and per shape cost 100-240 ms (CPU 4x slower) of every app's first draw.
    const draw = [], vh = innerHeight, seen = el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < vh };
    const chart = (c, k, show) => {
      roundBars(c);
      const h = c.innerHTML, sig = h.length + ':' + h.slice(0, 160);
      if (MEM.chart.get(k) === sig) return; MEM.chart.set(k, sig); if (calm || !show) return;
      const lines = [...c.querySelectorAll('polyline, path')].filter(l => l.tagName.toLowerCase() === 'polyline' || l.getAttribute('fill') === 'none');
      // the apps' transparent tap areas (.hit) have nothing to fade; checked by class, since reading each shape's
      // computed fill cost up to 120 ms on charts with hundreds of them
      const shapes = [...c.querySelectorAll('polygon, path')].filter(l => !lines.includes(l) && !l.classList.contains('hit') && !/^(none|transparent)$/.test(l.getAttribute('fill') || ''));
      draw.push({ c, lines, shapes, bars: c.querySelectorAll('rect') });
    };
    const st = PAINT.get(root);
    // a page drawn by UI.paint: only the cards it has just replaced can have changed, and only the ones on screen draw
    // in. A chart drawing in is repainted every frame, and most of a page's charts are below the screen
    if (st) st.slots.forEach((s, i) => {
      const f = s.fresh; if (!f) return; s.fresh = 0;
      const cs = chartsIn(s.el); if (!cs.length) return;
      const show = f === 1 || (f === 2 && seen(s.el));
      cs.forEach((c, j) => chart(c, chartKey(root, i, j), show));
    });
    else root.querySelectorAll('svg.chart').forEach((c, i) => chart(c, (root.id || 'r') + i, true));
    const again = draw.filter(d => d.c.classList.contains('ui-draw'));
    again.forEach(d => d.c.classList.remove('ui-draw')); if (again.length) void root.offsetWidth;   // restart a chart already drawing in
    draw.forEach(({ c, lines, shapes, bars }) => {
      lines.forEach(l => l.classList.add('ui-trace')); shapes.forEach(l => l.classList.add('ui-fadein'));
      bars.forEach((r, j) => { r.classList.add('ui-grow'); r.style.animationDelay = Math.min(j * 18, 400) + 'ms' });
      c.classList.add('ui-draw'); clearTimeout(c.__drawn); c.__drawn = setTimeout(() => c.classList.remove('ui-draw'), 1500);
    });
    // a number counts up only where you can see it
    root.querySelectorAll('[data-count]').forEach(n => { const k = n.dataset.count, now = n.textContent, was = MEM.count.get(k); MEM.count.set(k, now); if (!calm && was !== now && seen(n)) countUp(n, was ?? null, now) });
    if (fresh.length && onDone) onDone(fresh);
    return fresh;
  }

  /* ---------- paint: redraw a page without redoing what didn't change ----------
     UI.paint(root, html) leaves root as root.innerHTML = html would, but does less to get there. An app draws its whole
     page from its data on every tap; most of that page is off screen, and much of it comes out the same.
     - A card whose HTML is what it was last time is left alone.
     - A card that changed and is on screen, or within half a screen below it, is replaced at once.
     - A card that changed farther away is replaced between the next frames, nearest first, so the tap is answered as
       soon as what you're looking at is ready. Scrolling towards one replaces it at once, and one above the screen
       that comes out a different height doesn't move what you're looking at.
     A card is a child of root, or a child of one of root's rows (section, .g, .grid). When the rows themselves differ
     from last time, or something else has changed root's children, the whole page is replaced, as innerHTML would.
     { now: true } replaces everything that changed at once: for a small area, or one with rings (UI.animate fills
     them and reports the ones that turned done). UI.paint.flush() finishes what is pending; so do printing and Tab.
     UI.animate(root), called afterwards as before, moves only what was just replaced on screen.               */
  const PAINT = new WeakMap(), LATER = new Set();   // root → its cards; the roots with cards still to replace
  /* UI.held(draw, key): a form's Save saves, closes its dialog and draws the page, all in one run of code. Closing a
     modal dialog makes the browser restyle every element of the page (it is no longer inert), and the draw works out
     and lays out what changed, so the form stood still until both were done: about 0.3 s with the CPU 4x slower. Called
     first thing in an app's render(), this tells it whether a dialog has just closed in this run of code; if one has,
     the draw is kept (the latest one for its key) and made right after the next frame, the same call with the same
     result. That frame comes first and shows the form leaving, its exit copy sliding away on a layer of its own while
     the page is drawn under it. Not while the page is hidden (no frames come then), and never later than 1 s.
     UI.paint.flush() makes a kept draw at once. (ARCHITECTURE.md 2b)                                              */
  let closing = false, heldT = 0;
  const HELD = new Map();
  function runHeld() { clearTimeout(heldT); heldT = 0; if (!HELD.size) return; const h = [...HELD.values()]; HELD.clear(); h.forEach(f => f()) }
  function held(draw, key = draw) {
    // drawn now: a draw still waiting for the same key is older than this one, so it is dropped (made after this, it
    // would put the page back as it was a moment ago)
    if (!closing || document.hidden || typeof draw !== 'function') { HELD.delete(key); return false }
    HELD.delete(key); HELD.set(key, draw);
    if (!heldT) { heldT = setTimeout(runHeld, 1000); requestAnimationFrame(() => setTimeout(runHeld, 0)) }
    return true;
  }
  const ROW = 'section,.g,.grid';
  const looseText = n => { for (const k of n.childNodes) if (k.nodeType === 3 && k.data.trim()) return true; return false };
  function cardsOf(parent) {
    if (looseText(parent)) return null;
    const list = [], shape = [];
    for (const n of parent.children) {
      if (n.matches(ROW) && n.childElementCount && !looseText(n)) { shape.push(n.cloneNode(false).outerHTML + n.childElementCount); list.push(...n.children) }
      else { shape.push('1'); list.push(n) }
    }
    return { list, shape: shape.join('|') };
  }
  const chartsIn = el => el.matches('svg.chart') ? [el] : el.querySelectorAll('svg.chart');
  const chartKey = (root, i, j) => (root.id || 'r') + '/' + i + '/' + j;
  function paint(root, html, { now = false } = {}) {
    let st = PAINT.get(root);
    const sound = !!st && st.n === root.childElementCount && st.slots.every(s => root.contains(s.el));
    if (sound && st.html === html) return;
    const t = document.createElement('template'); t.innerHTML = html;
    const nu = cardsOf(t.content);
    if (!sound || !nu || nu.shape !== st.shape || nu.list.length !== st.slots.length) {
      lgKeep(root, root, () => root.replaceChildren(t.content)); LATER.delete(root);
      if (nu) PAINT.set(root, { html, shape: nu.shape, n: root.childElementCount, slots: nu.list.map(el => ({ el, src: el.outerHTML, next: null, fresh: 2 })) });
      else PAINT.delete(root);
      return;
    }
    // not drawn at all (the tab is in the background, or the app's frame inside TODAY is hidden): nothing to be quick
    // for and no frames to wait between, so everything is replaced now and nothing moves
    const hid = document.hidden || !root.getClientRects().length, vh = innerHeight, M = vh / 2, todo = [];
    // reads first (where each changed card is), then the writes
    nu.list.forEach((el, i) => {
      const s = st.slots[i], src = el.outerHTML;
      if (src === s.src) { s.next = null; return }
      todo.push([s, el, src, hid || now ? null : s.el.getBoundingClientRect()]);
    });
    for (const [s, el, src, r] of todo) {
      if (!r) put(s, el, src, hid ? 3 : 2);
      // on screen, or within half a screen below it. A card wholly above the screen waits like the far ones: it can't
      // be seen, and put in later it is put in with the page held still (putLater)
      else if (r.bottom > 0 && r.top < vh + M && (r.width || r.height)) put(s, el, src, r.top < vh ? 1 : 3);
      else s.next = { el, src };
    }
    st.html = html;
    if (st.slots.some(s => s.next)) { LATER.add(root); paintSoon() }
  }
  // fresh: 1 = replaced on screen (UI.animate draws its charts in), 2 = replaced, whether on screen not yet known
  // (UI.animate looks), 3 = replaced off screen (nothing moves), 0 = seen to
  function put(s, el, src, fresh) { lgKeep(s.el, el, () => s.el.replaceWith(el)); s.el = el; s.src = src; s.next = null; s.fresh = fresh }
  // the log's filter chips scroll sideways on a phone: drawn again (a filter was picked), they stay where you had them,
  // the one you tapped still in front of you
  const LGR = 'table.ui-lg>thead>tr', LGX = new WeakMap();
  addEventListener('scroll', e => { if (e.target.matches?.(LGR)) LGX.set(e.target, e.target.scrollLeft) }, { capture: true, passive: true });
  function lgKeep(from, to, draw) {
    const was = from.querySelector(LGR), x = was && LGX.get(was); draw();
    const row = x && to.querySelector(LGR); if (row) { row.scrollLeft = x; LGX.set(row, x) }
  }
  // a card replaced later, off screen: it is simply there. What UI.animate remembers is brought up to date, so the
  // next change to it animates from here
  function putLater(root, st, s, r) {
    const { el, src } = s.next, i = st.slots.indexOf(s);
    // above the screen: if it comes out a different height, everything you're looking at would move with it. Chrome
    // holds the page still by itself (scroll anchoring, applied as soon as the layout is read); Safari doesn't
    const above = r && r.bottom <= 0 && (r.width || r.height) && scrollY > 0, h0 = above ? root.getBoundingClientRect().bottom : 0;
    put(s, el, src, 0);
    if (above) { const d = root.getBoundingClientRect().bottom - h0; if (Math.abs(d) >= .5) scrollBy({ top: d, behavior: 'instant' }) }
    chartsIn(el).forEach((c, j) => { const h = c.innerHTML; MEM.chart.set(chartKey(root, i, j), h.length + ':' + h.slice(0, 160)) });
    el.querySelectorAll('[data-count]').forEach(n => MEM.count.set(n.dataset.count, n.textContent));
    el.querySelectorAll('[data-ring]').forEach(li => { const rf = li.querySelector('.ui-rf'); if (!rf) return; rf.setAttribute('stroke-dasharray', `${rf.dataset.to} 100`); MEM.ring.set(li.dataset.ring, rf.dataset.to); MEM.done.set(li.dataset.ring, li.dataset.done === '1') });
  }
  // the cards still to replace, nearest to the screen first. all: every one of them; near: only those within half a
  // screen (you are scrolling towards them); otherwise about one large card's worth, then the next frame gets its turn
  function paintMore(mode) {
    const vh = innerHeight, M = vh / 2;
    for (const root of [...LATER]) {
      const st = PAINT.get(root), pend = st && root.isConnected ? st.slots.filter(s => s.next) : [];
      if (!pend.length) { LATER.delete(root); continue }
      const at = pend.map(s => { const r = s.el.getBoundingClientRect(); return { s, r, d: r.bottom < 0 ? -r.bottom : Math.max(0, r.top - vh) } }).sort((a, b) => a.d - b.d);
      let n = 0;
      for (const { s, r, d } of at) {
        if (mode === 'near' && d > M) break;
        n += s.next.src.length; putLater(root, st, s, r);
        if (!mode && n > 9000) break;
      }
      if (!st.slots.some(s => s.next)) LATER.delete(root); else if (!mode) break;
    }
    if (LATER.size) paintSoon();
  }
  let paintT = 0;
  // after the next frame has been drawn: a task queued from inside the frame runs once that frame is on screen
  const paintSoon = () => { if (!paintT) paintT = requestAnimationFrame(() => setTimeout(() => { paintT = 0; paintMore() }, 0)) };
  paint.flush = () => { runHeld(); if (LATER.size) paintMore('all') };
  addEventListener('scroll', () => { if (LATER.size) paintMore('near') }, { capture: true, passive: true });
  addEventListener('beforeprint', paint.flush);
  document.addEventListener('keydown', e => { if (e.key === 'Tab') paint.flush() }, true);

  /* ---------- fluid: installed once when ui.js loads, for every page that uses it ----------
     - Dialogs and the apps' .modal boxes animate out when they close instead of vanishing. The real element closes
       at once (so app code that reopens or checks .open keeps working) and a short-lived copy plays the exit.
     - Swipe down on a dialog to dismiss it, like an iOS sheet: only when it is scrolled to the top, never for session
       sheets (.ss: a live session), never once you've typed in it, and never if the app cancels it ('cancel' event).
     All of it is skipped under Reduce Motion.                                                                      */
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  // what the exit copy takes from the element: its background and how far it was scrolled. A dialog's is read while
  // it is still open (close() below), where its style and layout are already worked out: read after close(), it made
  // the browser restyle the whole page then and there (no longer inert), on top of the restyle the next frame does
  const lookOf = el => ({ bg: getComputedStyle(el).backgroundColor, top: el.scrollTop });
  function ghost(el, rect, { sheet, dy = 0, cls = '', look } = {}) {
    if (calm() || !rect.width || !rect.height) return;
    const g = el.cloneNode(true), lk = look || lookOf(el);
    g.querySelectorAll('[id]').forEach(x => x.removeAttribute('id')); g.removeAttribute('id');
    g.setAttribute('aria-hidden', 'true'); g.inert = true;
    if (g.tagName === 'DIALOG') g.setAttribute('open', '');
    Object.assign(g.style, { position: 'fixed', inset: 'auto', left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px', margin: '0', maxHeight: 'none', maxWidth: 'none', zIndex: 2147483646, pointerEvents: 'none', background: lk.bg, overflow: 'hidden', transform: `translateY(${dy}px)`, animation: 'none' });
    g.classList.add('ui-ghost', sheet ? 'ui-ghost-sheet' : 'ui-ghost-box'); if (cls) g.classList.add(cls);
    const bd = document.createElement('div'); bd.className = 'ui-ghost-bd'; bd.setAttribute('aria-hidden', 'true');
    // scrolled as the element was: set in the next frame's own layout pass (setting it here would lay the page out now)
    document.body.append(bd, g); if (lk.top) requestAnimationFrame(() => { g.scrollTop = lk.top });
    setTimeout(() => { g.remove(); bd.remove() }, 320);
  }
  function installFluid() {
    if (window.__uiFluid || typeof HTMLDialogElement === 'undefined') return; window.__uiFluid = true;
    const close = HTMLDialogElement.prototype.close;
    HTMLDialogElement.prototype.close = function (v) {
      if (this.open) {
        const r = this.getBoundingClientRect(), look = calm() ? null : lookOf(this), dy = this.__dy || 0; this.__dy = 0; this.style.transform = '';
        close.call(this, v); ghost(this, r, { sheet: this.classList.contains('ss'), dy, look });
        // a draw in the rest of this run of code waits for the next frame (UI.held)
        closing = true; queueMicrotask(() => { closing = false });
      }
      else close.call(this, v);
    };
    // the apps' .modal overlays (NUTRITION, LEARN) close by gaining .hidden. The exit copy needs the box's last
    // on-screen rect, and by the time the class changes it is display:none, so the rect is kept while it is open:
    // measured on open, then again only when the box resizes, the overlay scrolls or the window resizes. No polling.
    const RO = typeof ResizeObserver === 'function' ? new ResizeObserver(es => es.forEach(e => keep(e.target.parentElement))) : null;
    const keep = m => {
      const b = m && m.__box;
      if (!b || m.classList.contains('hidden')) return;
      const r = b.getBoundingClientRect(); if (r.width) { m.__rect = r; m.__sheet = b.classList.contains('ss') }
    };
    const watch = m => {
      const b = m.querySelector(':scope > .box'); if (b === m.__box) return;
      if (m.__box) RO?.unobserve(m.__box); m.__box = b; if (b) RO?.observe(b);
    };
    document.querySelectorAll('.modal').forEach(m => {
      watch(m); keep(m);
      m.addEventListener('scroll', () => keep(m), { passive: true });
      // the entrance animation moves the box without resizing it: measure again once it has landed
      m.addEventListener('animationend', () => keep(m)); m.addEventListener('transitionend', () => keep(m));
      new MutationObserver(ms => {
        for (const r of ms) {
          if (r.type === 'childList') { watch(m); continue }
          const was = /\bhidden\b/.test(r.oldValue || ''), now = m.classList.contains('hidden');
          if (!was && now && m.__box && m.__rect) { ghost(m.__box, m.__rect, { sheet: m.__sheet, cls: m.__sheet ? 'ss' : '', dy: m.__dy || 0 }); m.__rect = null; m.__dy = 0 }
          else if (was && !now) { m.__dirty = false; requestAnimationFrame(() => keep(m)) }
        }
      }).observe(m, { attributes: true, attributeFilter: ['class'], attributeOldValue: true, childList: true });
    });
    addEventListener('resize', () => document.querySelectorAll('.modal:not(.hidden)').forEach(keep), { passive: true });
    // swipe down to dismiss: every <dialog>, and the .modal > .box sheets NUTRITION and LEARN draw (those close through
    // the Escape key both apps already handle), the session sheets (.ss) too. A swipe does what Escape does: a session
    // that's running (or waiting to be saved) refuses it, so its sheet springs back and says why. In a form with
    // something typed, a swipe asks before throwing it away (a session sheet's fields are its sets, saved as you go)
    let drag = null;
    document.addEventListener('input', e => { const d = e.target.closest && e.target.closest('dialog,.modal'); if (d) d.__dirty = true }, true);
    document.addEventListener('touchstart', e => {
      const t = e.target.closest ? e.target : null; if (!t || e.touches.length > 1) return;
      const dlg = t.closest('dialog[open]'), box = dlg ? null : t.closest('.modal:not(.hidden)>.box'), d = dlg || box;
      if (!d || d.scrollTop > 0) return;
      if (t.closest('input,textarea,select,[contenteditable],.tw,pre')) return;
      const dirty = !d.classList.contains('ss') && !!(box ? box.parentElement.__dirty : d.__dirty);
      drag = { d, box, dirty, y0: e.touches[0].clientY, t0: Date.now(), dy: 0 };
    }, { passive: true });
    document.addEventListener('touchmove', e => {
      if (!drag) return; const dy = e.touches[0].clientY - drag.y0;
      if (dy < 0 || drag.d.scrollTop > 0) { drag.d.style.transform = ''; return }
      drag.dy = dy; drag.d.style.transition = 'none'; drag.d.style.transform = `translateY(${dy * .85}px)`;
      const past = dy > 140; if (past !== !!drag.past) { drag.past = past; haptic('select') }
    }, { passive: true });
    const back = d => { d.style.transition = 'transform .25s cubic-bezier(.2,.8,.2,1)'; d.style.transform = ''; setTimeout(() => { d.style.transition = '' }, 260) };
    // close as Escape would; false when the app keeps it open
    const dismiss = (d, box, dy) => {
      if (box) {
        const m = box.parentElement; m.__dy = dy;
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));   // from the sheet: apps read e.target
        if (m.classList.contains('hidden')) { box.style.transition = ''; box.style.transform = ''; return true }
        m.__dy = 0; return false;
      }
      d.__dy = dy;
      // refused: it stays open, unless the app closed it itself (a running session goes down to the bar, UI.runBar)
      if (!d.dispatchEvent(new Event('cancel', { cancelable: true }))) { if (d.open) { d.__dy = 0; return false } return true }
      d.close(); return true;
    };
    document.addEventListener('touchend', () => {
      if (!drag) return; const { d, box, dy, t0, dirty } = drag; drag = null;
      const fast = dy > 60 && dy / (Date.now() - t0) > .6;
      if (!(dy > 140 || fast)) return back(d);
      if (dirty) {
        back(d);
        confirmSheet({ title: 'Discard your changes?', body: "What you typed here hasn't been saved.", ok: 'Discard', cancel: 'Keep editing', danger: true })
          .then(yes => { if (yes && !dismiss(d, box, 0)) toast('Finish or discard this first') });
        return;
      }
      if (dismiss(d, box, dy * .85)) return;
      back(d); toast('Finish or discard this first');
    });
    // a fresh open starts clean
    const show = HTMLDialogElement.prototype.showModal;
    // and at its top: a <dialog> keeps the scroll its last sheet was left at, so the next one opened with its title cut off
    HTMLDialogElement.prototype.showModal = function () { this.__dirty = false; this.style.transform = ''; const r = show.call(this); this.scrollTop = 0; return r };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installFluid); else installFluid();
  /* ---------- a focus ring is for the keyboard ----------
     A sheet gives its first button the focus, and the browser rings it as if a key had put it there when nothing was
     clicked in this page yet: what TODAY opens with a tap in an app, or a workout open again after a reload, had a ring
     on a button nobody chose (on a touch screen, where a tap doesn't move the focus, any sheet can). The button lets go
     of the focus then; the next Tab still starts from it. Once a key has been used, here or in TODAY, rings stay. */
  let keyed = false, touched = false, doAt = -1e9;
  const keys = () => { try { return keyed || (parent !== window && !!parent.UI?.keys?.()) } catch (e) { return keyed } };
  addEventListener('keydown', () => { keyed = true }, true);
  addEventListener('pointerdown', e => { keyed = false; touched = e.pointerType === 'touch' }, true);
  addEventListener('message', e => { if (e.origin === location.origin && e.data && e.data.isx === 'do') doAt = performance.now() });
  document.addEventListener('focusin', e => {
    const a = e.target;
    if (keys() || !a.matches || !a.matches('button,a[href],[role=button],[role=radio]') || !a.matches(':focus-visible')) return;
    if (touched || performance.now() - doAt < 1500 || a.closest('dialog[open],[aria-modal=true]')) a.blur();
  });
  // no half-built first frame: the page stays hidden (ui.css) until it has parsed and the app's own script, which runs
  // before DOMContentLoaded, has drawn it. Otherwise a slow load paints the header and an empty page, then everything
  // jumps when the content lands (in NUTRITION that moved the whole page)
  // With db.js the app's script can start a moment after parsing (it waits for the database): show the page once it has
  const ready = () => (window.ISXDB?.started || Promise.resolve()).then(() => document.documentElement.classList.add('ui-ready'));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();

  /* ---------- keepFocus: re-render without losing the keyboard user's place ----------
     UI.keepFocus(render) — apps re-render with innerHTML after a change, which drops focus to <body>. This puts it
     back on the same control (same group name and value, the same stepper part, or the same id).            */
  function keepFocus(render) {
    const a = document.activeElement, g = a && a.closest && a.closest('[data-name]');
    const key = a && a !== document.body ? { id: a.id, n: g && g.dataset.name, v: a.dataset && a.dataset.value, d: a.dataset && a.dataset.d, out: a.tagName === 'OUTPUT' } : null;
    render();
    if (!key) return;
    let t = key.id ? document.getElementById(key.id) : null;
    if (!t && key.n) {
      const g2 = [...document.querySelectorAll('[data-name]')].find(x => x.dataset.name === key.n);
      if (g2) t = key.out ? g2.querySelector('output') : key.d ? g2.querySelector(`[data-d="${key.d}"]`) : [...g2.children].find(x => x.dataset.value === key.v);
    }
    if (t && t.isConnected) t.focus({ preventScroll: true });
  }

  /* ---------- column filters: sort and filter a log's columns, like a spreadsheet ----------
     const F = UI.filter('log', cols, onChange)   cols[i] describes the table's i-th column: { label, get: row => value,
       type?: 'text' | 'num' | 'time' }, or null when it can't be filtered. get returns plain text or a number.
     rows = F.apply(rows)   filters and sorts. Call it before paging; unsorted rows keep the order they came in.
     (A number column can name its unit, unit: 'min', for its Min / Max boxes.)
     F.th(i)                the i-th header's contents: a button that opens that column's menu.
     F.clear()              a "Clear filters" button while any filter or sort is on, else ''.
     onChange() runs after every change: re-render, back on the first page. Filters last while the page is open.  */
  const FILT = new Map();
  let lfPop = null, lfAt = null;
  const lfKey = v => v == null || v === '' ? '' : String(v);
  const lfOn = (f, i) => { const b = f.by[i]; return !!b && (b.hide ? b.hide.size > 0 : b.min != null || b.max != null) };
  function lfRun(f, rows, skip) {
    let out = rows.filter(r => f.cols.every((c, i) => {
      const b = f.by[i]; if (!c || !b || i === skip) return true;
      const v = c.get(r);
      if (b.hide) return !b.hide.has(lfKey(v));
      return (b.min == null || (v != null && v >= b.min)) && (b.max == null || (v != null && v <= b.max));
    }));
    const s = f.s, c = s && f.cols[s.i];
    if (c) {
      const txt = (c.type || 'text') === 'text';
      out = out.map((r, k) => [c.get(r), k, r]).sort((a, b) => {
        if (a[0] == null || a[0] === '') return b[0] == null || b[0] === '' ? a[1] - b[1] : 1;   // empty cells last
        if (b[0] == null || b[0] === '') return -1;
        return (txt ? String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true }) : a[0] - b[0]) * s.dir || a[1] - b[1];
      }).map(x => x[2]);
    }
    return out;
  }
  function filter(key, cols, onChange) {
    const f = FILT.get(key) || { s: null, by: {}, all: [] };
    Object.assign(f, { key, cols, onChange }); FILT.set(key, f);
    if (lfPop && lfAt && lfAt.key === key) requestAnimationFrame(lfPlace);
    return {
      apply(rows) { f.all = rows; return lfRun(f, rows) },
      th(i) {
        const c = cols[i], s = f.s && f.s.i === i ? f.s.dir : 0, on = lfOn(f, i);
        const state = [on && 'filtered', s && (s > 0 ? 'sorted ascending' : 'sorted descending')].filter(Boolean).join(', ');
        return `<button type="button" class="ui-lf${on || s ? ' ui-on' : ''}" data-lf="${esc(key)}" data-i="${i}" aria-haspopup="dialog" aria-expanded="${!!lfAt && lfAt.key === key && lfAt.i === i}" aria-label="${esc(c.label)}: sort and filter${state ? ' (' + state + ')' : ''}">${esc(c.label)}<i aria-hidden="true">${s ? (s > 0 ? '▲' : '▼') : on ? '◆' : '▾'}</i></button>`;
      },
      clear() { return f.s || cols.some((c, i) => c && lfOn(f, i)) ? `<button type="button" class="ui-lf-clear" data-lf-clear="${esc(key)}">Clear filters</button>` : '' },
      // the rows as a timeline: a header for each day, a page at a time (below)
      list(rows, o) { return lfList(f, rows, o, this.clear()) },
    };
  }

  /* ---------- a log as a timeline: a header for each day, a page at a time ----------
     const L = F.list(rows, { at, row, day, cols, page, per, prev, next })   rows as F.apply gave them. The newest come
     first, under a header for each day with that day's totals, 20 to a page ("Page 2 of 33", an arrow either side).
       at(r)       the row's time (ms)
       on(r)       optional: the day it belongs to ('YYYY-MM-DD') when that isn't the time's own date (JOURNAL's trading day)
       row(r, d)   the row's <tr>; d is true under a day header, so the row can give its time alone (UI.tm: "2:45 PM")
       day(rs)     the totals on the right of a day's header (HTML), from all of that day's rows in this view: a day
                   that runs over two pages has its header, with the whole day's totals, on both
       cols        the table's column count         page, per   the page to show (from 0), and the rows on a page (20)
       prev, next  the attributes the two arrows carry, for the app's own click handler (data-a="pp", data-a="pn")
     L.page  the page shown, kept within the pages there are (a filter that leaves fewer rows lands on its last
             page): the app keeps it as its page.          L.pages  how many pages there are
     L.body  the <tbody>s: one a day, headed "Today", "Yesterday", "Mon, Dec 14" (with the year once it's
             another one and ten months back). Sorted by any column but time, the log has no days: one <tbody>, each row with its full date.
             '' when there are no rows.
     L.foot  the pager (only when there is more than one page; at either end its arrow that way is off), how many
             rows the view holds, and Clear filters while a filter or sort is on.
     UI.segs(parts) is the summary line phones show under a row (.lp): its parts (HTML; empty ones dropped) joined by
     " · ", wrapping only between parts, so "48 g fat" or "mood 5.5 → 7" never breaks in two. Where it wraps, the dot
     between the two goes: each part carries its dot in front, and the one that starts a line is clipped (ui.css).  */
  const tmF = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }), tm = ms => tmF.format(ms);
  const dayOf = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() };
  // the year only where a day could be taken for another year's: in January every header of the last weeks said
  // ", 2026", and the day's totals ran out of the card
  function dayName(ms) {
    const back = Math.round((dayOf(Date.now()) - ms) / 864e5), d = new Date(ms), plain = d.getFullYear() === new Date().getFullYear() || (back > 0 && back < 300);
    return back === 0 ? 'Today' : back === 1 ? 'Yesterday' : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: plain ? undefined : 'numeric' });
  }
  function lfList(f, rows, o, clear) {
    const c = f.s && f.cols[f.s.i], days = !c || c.type === 'time', n = rows.length, per = o.per || 20;
    // unsorted, a log runs newest first by the time it shows (one it can't read last), so each day's rows sit together
    if (!f.s) rows = rows.map((r, i) => { const t = o.at(r); return [isFinite(t) ? t : -Infinity, i, r] }).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(x => x[2]);
    const pages = Math.max(1, Math.ceil(n / per)), page = Math.min(Math.max(Math.floor(o.page) || 0, 0), pages - 1);
    const top = rows.slice(page * per, (page + 1) * per), k = top.length;
    let body = '';
    if (!days) body = k ? `<tbody>${top.map(r => o.row(r, false)).join('')}</tbody>` : '';
    else {
      // a row whose time can't be read goes under "No date" (and each pass takes at least one row, so it always ends)
      const DAY = new Map(), own = r => { const k = String(o.on(r)); let t = DAY.get(k); if (t === undefined) { const [y, m, d] = k.split('-').map(Number); DAY.set(k, t = new Date(y, m - 1, d).getTime()) } return t };
      const dk = r => { const d = o.on ? own(r) : dayOf(o.at(r)); return isFinite(d) ? d : null }, all = new Map();
      for (const r of rows) { const d = dk(r); let a = all.get(d); if (!a) all.set(d, a = []); a.push(r) }
      for (let i = 0; i < k;) {
        const d = dk(top[i]), part = [];
        do part.push(o.row(top[i++], true)); while (i < k && dk(top[i]) === d);
        body += `<tbody><tr class="ui-dh"><th colspan="${o.cols}" scope="rowgroup"><div class="ui-dh-in"><span>${d == null ? 'No date' : esc(dayName(d))}</span>${o.day ? `<span class="ui-dh-t">${o.day(all.get(d))}</span>` : ''}</div></th></tr>${part.join('')}</tbody>`;
      }
    }
    const pager = pages < 2 ? '<div></div>' : `<div><button type="button" ${o.prev || ''} aria-label="Previous page"${page ? '' : ' disabled'}>&lt;</button> <span>Page <b>${page + 1}</b> of ${pages}</span> <button type="button" ${o.next || ''} aria-label="Next page"${page < pages - 1 ? '' : ' disabled'}>&gt;</button></div>`;
    return { page, pages, body, foot: `<div class="calf ui-pg">${pager}<span class="dim">${n.toLocaleString('en-US')} record${n === 1 ? '' : 's'}${clear}</span></div>` };
  }
  const segs = parts => { const p = parts.filter(x => x || x === 0); return p.length ? `<span class="ui-segs">${p.map((x, i) => `<span class="ui-part"><i>${i ? ' · ' : ''}</i>${x}</span>`).join('')}</span>` : '' };
  // a page arrow redraws the log's card, and the arrow goes with it: focus stays on the same arrow (on the other one
  // when this one is now off, at the first or last page) instead of dropping to the top of the page
  const pgOf = t => { const w = t && t.closest('.tw'), x = w && w.nextElementSibling; return x && x.matches('.ui-pg') ? x : w && w.parentElement.querySelector('.ui-pg') };
  document.addEventListener('click', e => {
    const b = e.target.closest?.('.ui-pg button[aria-label$=" page"]'), t = b && b.closest('.ui-pg').previousElementSibling?.querySelector('table.ui-lg');   // the arrows (not Clear filters)
    const i = t ? [...document.querySelectorAll('table.ui-lg')].indexOf(t) : -1; if (i < 0) return;
    const lab = b.getAttribute('aria-label');
    requestAnimationFrame(() => {
      const a = document.activeElement; if (a && a !== document.body && !a.closest('.ui-pg')) return;   // (an app that puts focus back on the button it redrew, puts it on the new arrow)
      const pg = pgOf(document.querySelectorAll('table.ui-lg')[i]), w = pg && [...pg.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === lab);
      const to = w && !w.disabled ? w : pg && pg.querySelector('button[aria-label$=" page"]:not(:disabled)');
      if (to && to !== a) to.focus({ preventScroll: true });
    });
  }, true);
  function lfClose(focus) {
    if (!lfPop) return; const at = lfAt; lfPop.remove(); lfPop = lfAt = null;
    const b = at && document.querySelector(`.ui-lf[data-lf="${CSS.escape(at.key)}"][data-i="${at.i}"]`);
    if (b) { b.setAttribute('aria-expanded', 'false'); if (focus) b.focus() }
  }
  function lfPlace() {
    if (!lfPop) return;
    const b = document.querySelector(`.ui-lf[data-lf="${CSS.escape(lfAt.key)}"][data-i="${lfAt.i}"]`); if (!b) return lfClose();
    b.setAttribute('aria-expanded', 'true');
    const r = b.getBoundingClientRect(), w = lfPop.offsetWidth, h = lfPop.offsetHeight, W = innerWidth, H = innerHeight;
    lfPop.style.left = Math.max(8, Math.min(r.left, W - w - 8)) + 'px';
    lfPop.style.top = (r.bottom + 4 + h > H - 8 && r.top - 4 - h > 8 ? r.top - 4 - h : Math.min(r.bottom + 4, Math.max(8, H - h - 8))) + 'px';
  }
  function lfChanged(f) { f.onChange && f.onChange(); lfSync(f) }
  // refresh the open menu's checkboxes after a change, keeping focus and the search text
  function lfSync(f) {
    if (!lfPop) return;
    const b = f.by[lfAt.i], boxes = [...lfPop.querySelectorAll('[data-v]')];
    boxes.forEach(x => x.checked = !(b && b.hide && b.hide.has(x.dataset.v)));
    const all = lfPop.querySelector('[data-all]'), vis = boxes.filter(x => !x.closest('label').hidden);
    if (all) { all.checked = vis.every(x => x.checked); all.indeterminate = !all.checked && vis.some(x => x.checked) }
    lfPop.querySelectorAll('[data-s]').forEach(x => x.setAttribute('aria-pressed', !!(f.s && f.s.i === lfAt.i && f.s.dir === +x.dataset.s)));
  }
  function lfOpen(btn) {
    const key = btn.dataset.lf, i = +btn.dataset.i, f = FILT.get(key), c = f && f.cols[i]; if (!c) return;
    const same = lfAt && lfAt.key === key && lfAt.i === i; lfClose(); if (same) return;
    const type = c.type || 'text', b = f.by[i] || {};
    const S = { text: ['A → Z', 'Z → A'], num: ['Low → high', 'High → low'], time: ['Oldest first', 'Newest first'] }[type];
    let body = '';
    if (type === 'text') {
      const n = new Map(); lfRun(f, f.all, i).forEach(r => { const k = lfKey(c.get(r)); n.set(k, (n.get(k) || 0) + 1) });
      f.all.forEach(r => { const k = lfKey(c.get(r)); if (!n.has(k)) n.set(k, 0) });
      const vals = [...n.keys()].sort((a, b) => a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, undefined, { numeric: true }));
      body = (vals.length > 8 ? `<input class="ui-lf-q" type="search" placeholder="Search" aria-label="Search values">` : '') +
        `<label class="ui-lf-v ui-lf-allv"><input type="checkbox" data-all> Select all</label><div class="ui-lf-vals">` +
        vals.map(v => `<label class="ui-lf-v"><input type="checkbox" data-v="${esc(v)}"> <span>${v === '' ? '<em>(Empty)</em>' : esc(v)}</span><small>${n.get(v)}</small></label>`).join('') + '</div>';
    } else if (type === 'num') {
      // amounts below 0 in it: the keyboard of numbers and signs, since the decimal pad has no minus
      const kb = f.all.some(r => +c.get(r) < 0) ? '' : ' inputmode="decimal"';
      body = `<div class="ui-lf-rng"><label>Min${c.unit ? ` (${esc(c.unit)})` : ''}<input type="number"${kb} step="any" data-r="min" value="${b.min ?? ''}"></label><label>Max${c.unit ? ` (${esc(c.unit)})` : ''}<input type="number"${kb} step="any" data-r="max" value="${b.max ?? ''}"></label></div>`;
    }
    lfPop = document.createElement('div'); lfPop.className = 'ui-lf-pop'; lfPop.setAttribute('role', 'dialog'); lfPop.setAttribute('aria-label', `${c.label}: sort and filter`);
    lfPop.innerHTML = `<div class="ui-lf-s">${S.map((t, k) => `<button type="button" data-s="${k ? -1 : 1}">${t}</button>`).join('')}</div>${body}
      <div class="ui-lf-ft"><button type="button" data-x="clear">Clear</button><button type="button" data-x="done">Done</button></div>`;
    lfAt = { key, i }; document.body.appendChild(lfPop); lfSync(f); lfPlace();
    (lfPop.querySelector('.ui-lf-q') || lfPop.querySelector('[data-s]')).focus();
    let t;
    lfPop.addEventListener('click', e => {
      const x = e.target.closest('button'); if (!x) return;
      if (x.dataset.s) { const d = +x.dataset.s; f.s = f.s && f.s.i === i && f.s.dir === d ? null : { i, dir: d }; lfChanged(f) }
      else if (x.dataset.x === 'clear') { delete f.by[i]; if (f.s && f.s.i === i) f.s = null; lfPop.querySelectorAll('[data-r]').forEach(r => r.value = ''); lfChanged(f) }
      else if (x.dataset.x === 'done') lfClose(true);
    });
    lfPop.addEventListener('change', e => {
      const x = e.target;
      if (x.matches('[data-v],[data-all]')) {
        const hide = (f.by[i] && f.by[i].hide) || new Set(), boxes = x.dataset.all != null ? [...lfPop.querySelectorAll('[data-v]')].filter(v => !v.closest('label').hidden) : [x];
        boxes.forEach(v => { x.checked ? hide.delete(v.dataset.v) : hide.add(v.dataset.v) });
        f.by[i] = { hide }; lfChanged(f);
      }
    });
    lfPop.addEventListener('input', e => {
      const x = e.target;
      if (x.matches('.ui-lf-q')) { const q = x.value.trim().toLowerCase(); lfPop.querySelectorAll('.ui-lf-vals .ui-lf-v').forEach(l => l.hidden = !!q && !l.textContent.toLowerCase().includes(q)); lfSync(f) }
      if (x.matches('[data-r]')) {
        clearTimeout(t); t = setTimeout(() => {
          const g = k => { const v = lfPop && lfPop.querySelector(`[data-r=${k}]`).value; return v === '' || v == null || !isFinite(+v) ? null : +v };
          f.by[i] = { min: g('min'), max: g('max') }; lfChanged(f);
        }, 250);
      }
    });
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('.ui-lf'); if (b) return lfOpen(b);
    const c = e.target.closest('[data-lf-clear]');
    if (c) { const f = FILT.get(c.dataset.lfClear); if (f) { f.by = {}; f.s = null; lfClose(); f.onChange && f.onChange() } return }
    if (lfPop && !lfPop.contains(e.target)) lfClose();
  });
  document.addEventListener('keydown', e => { if (lfPop && e.key === 'Escape') { e.stopPropagation(); lfClose(true) } }, true);
  addEventListener('resize', () => lfPlace());
  addEventListener('scroll', () => lfPlace(), true);

  // first paint: cards rise into place once (ui.css, html.g-boot); later redraws don't replay it
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) { document.documentElement.classList.add('g-boot'); setTimeout(() => document.documentElement.classList.remove('g-boot'), 1400) }

  // header ··· menu: buttons marked data-more move into a glass menu so the bar fits on a phone.
  // Apps that redraw their buttons get the menu rebuilt, and their own click handlers still see the moved buttons.
  function moreMenu(acts) {
    const items = acts.querySelectorAll(':scope>[data-more]'); if (!items.length) return;
    let wrap = acts.querySelector(':scope>.ui-more');
    if (!wrap) {
      wrap = document.createElement('div'); wrap.className = 'ui-more';
      wrap.innerHTML = '<button type="button" class="ui-more-btn" aria-haspopup="menu" aria-expanded="false" aria-label="More"><span class="ui-more-h"></span><span class="ui-more-v"></span></button><div class="ui-more-pop" role="menu" hidden></div>';
    }
    // the ··· button wears the same classes as the app's own plain buttons
    const ref = acts.querySelector(':scope>button:not(.pri):not(.go):not([data-more])');
    if (ref) wrap.firstChild.className = 'ui-more-btn ' + [...ref.classList].join(' ');
    const pop = wrap.lastChild; items.forEach(b => { b.setAttribute('role', 'menuitem'); pop.append(b) });
    // phones keep only the main button in the bar (ui.css), so the menu starts with copies of the everyday ones
    pop.querySelectorAll('.ui-more-m,.ui-more-sep').forEach(e => e.remove());
    const daily = [...acts.querySelectorAll(':scope>button:not(.pri):not(.go)')];
    if (daily.length) pop.prepend(...daily.map(b => {
      const m = document.createElement('button'); m.type = 'button'; m.className = 'ui-more-m'; m.setAttribute('role', 'menuitem');
      m.textContent = b.textContent; m.onclick = () => b.click(); return m;
    }), Object.assign(document.createElement('hr'), { className: 'ui-more-sep' }));
    acts.append(wrap);
  }
  // the header shows only the ISIONXXX mark (ui.css): the h1 still reads "ISIONXXX JOURNAL" to a screen reader (the
  // mark's label, then the app's name, hidden from sight), and the tab bar says which app this is. The mark links to
  // the personal homepage, which sits beside the apps the way GitHub Pages serves them (/ISIONXXX/personal/). Inside the
  // TODAY shell the whole window goes there, not the app's frame.
  const brandInit = () => document.querySelectorAll('header.top:not(.th) .brand').forEach(h => {
    const t = h.firstChild;
    if (t?.nodeType === 3 && /^\s*ISIONXXX\s/.test(t.textContent)) {
      const s = document.createElement('span'); s.className = 'ui-brand-pre';
      const m = document.createElement('span'); m.className = 'ui-brand-mark'; m.setAttribute('role', 'img'); m.setAttribute('aria-label', 'ISIONXXX');
      s.append(m); h.insertBefore(s, t); t.textContent = t.textContent.replace(/^\s*ISIONXXX\s+/, '');
      const n = document.createElement('span'); n.className = 'ui-sr'; h.insertBefore(n, t); n.append(t);
    }
    if (h.querySelector('.ui-brand-a')) return;
    const a = document.createElement('a'); a.className = 'ui-brand-a'; a.href = '../ISIONXXX/personal/'; a.target = '_top';
    a.title = 'ISIONXXX homepage'; a.append(...h.childNodes); h.append(a);
  });
  const shown = pop => [...pop.querySelectorAll('button')].filter(b => b.offsetParent);
  const moreSet = (btn, on, focus) => {
    btn.setAttribute('aria-expanded', on); btn.nextSibling.hidden = !on;
    if (on && focus) shown(btn.nextSibling)[0]?.focus();
  };
  const moreOpen = () => document.querySelector('.ui-more-btn[aria-expanded=true]');
  document.addEventListener('click', e => {
    const btn = e.target.closest('.ui-more-btn'), open = moreOpen();
    // a picked item hands focus back to ···: a dialog it opens returns focus there on close, not to the hidden item
    if (open && open !== btn) { moreSet(open, false); if (open.parentNode.contains(e.target)) open.focus() }
    if (btn) moreSet(btn, btn.getAttribute('aria-expanded') !== 'true', e.detail === 0);
  });
  document.addEventListener('keydown', e => {
    const open = moreOpen(); if (!open) return;
    if (e.key === 'Escape') { moreSet(open, false); open.focus(); return }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const its = shown(open.nextSibling), i = its.indexOf(document.activeElement);
    its[(i + (e.key === 'ArrowDown' ? 1 : its.length - 1)) % its.length]?.focus(); e.preventDefault();
  });
  // phones: the page softens and fades as it slides under the floating header (.ui-edge in ui.css), as in iOS 26's own apps
  const edgeInit = () => { if (document.querySelector('header.top:not(.th)') && !document.querySelector('.ui-edge')) { const e = document.createElement('div'); e.className = 'ui-edge'; e.setAttribute('aria-hidden', 'true'); document.body.prepend(e) } };
  const moreInit = () => edgeInit() || brandInit() || document.querySelectorAll('header.top .acts').forEach(a => { moreMenu(a); new MutationObserver(() => moreMenu(a)).observe(a, { childList: true }) });
  document.readyState === 'loading' ? addEventListener('DOMContentLoaded', moreInit) : moreInit();

  // on desktop, dropdowns open as a glass list like the ··· menu instead of the browser's own; phones and tablets keep
  // their native picker. The select stays the real control: picking sets its value and fires input + change, so every
  // app's handlers work unchanged. data-native opts out.
  let selPop = null, selFor = null, selTop = 0;
  const selDesk = matchMedia('(hover: hover) and (pointer: fine)');
  const selOk = s => selDesk.matches && s && s.tagName === 'SELECT' && !s.multiple && !(s.size > 1) && !s.disabled && !('native' in s.dataset);
  const selClose = (refocus) => {
    if (!selPop) return; const s = selFor;
    try { selPop.hidePopover?.() } catch (e) {} selPop.remove(); selPop = selFor = null;
    if (refocus && s) s.focus({ preventScroll: true });
  };
  const selPick = (s, i) => {
    if (s.selectedIndex !== i) { s.selectedIndex = i; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })) }
    selClose(true);
  };
  function selOpen(s) {
    selClose(); selFor = s;
    const pop = selPop = document.createElement('div'); pop.className = 'ui-sel-pop'; pop.setAttribute('role', 'listbox');
    if (s.getAttribute('aria-label')) pop.setAttribute('aria-label', s.getAttribute('aria-label'));
    [...s.children].forEach(n => {
      const add = (o, nested) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'ui-sel-opt' + (nested ? ' ui-sel-in' : '');
        b.setAttribute('role', 'option'); b.setAttribute('aria-selected', o.selected); b.textContent = o.textContent; b.disabled = o.disabled;
        b.onclick = () => selPick(s, o.index); pop.append(b);
      };
      if (n.tagName === 'OPTGROUP') { const h = document.createElement('div'); h.className = 'ui-sel-grp'; h.textContent = n.label; pop.append(h); [...n.children].forEach(o => add(o, true)) }
      else if (n.tagName === 'OPTION' && !n.hidden) add(n);
    });
    if ('popover' in HTMLElement.prototype) pop.popover = 'manual';   // top layer, so it also opens above dialogs
    // inside an open dialog the list must live in the dialog: everything outside a modal dialog is inert
    (s.closest('dialog[open]') || document.body).append(pop); try { pop.showPopover?.() } catch (e) {}
    const r = s.getBoundingClientRect(), vh = innerHeight, gap = 6; selTop = r.top;
    pop.style.minWidth = r.width + 'px';
    const below = vh - r.bottom - gap - 8, above = r.top - gap - 8, up = below < 220 && above > below;
    pop.style.maxHeight = Math.max(120, Math.min(360, up ? above : below)) + 'px';
    const w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
    pop.style.top = (up ? r.top - gap - h : r.bottom + gap) + 'px';
    const cur = pop.querySelector('[aria-selected=true]') || pop.querySelector('.ui-sel-opt:not(:disabled)');
    cur?.scrollIntoView({ block: 'nearest' }); cur?.focus({ preventScroll: true });
  }
  const selTap = e => {
    const s = e.target.closest?.('select'); if (!selOk(s)) return;
    if (e.button !== 0) return;
    e.preventDefault(); s.focus({ preventScroll: true });
    selFor === s ? selClose(true) : selOpen(s);
  };
  document.addEventListener('mousedown', selTap, true);
  document.addEventListener('mousedown', e => { if (selPop && !selPop.contains(e.target) && e.target !== selFor) selClose() }, true);
  document.addEventListener('keydown', e => {
    const s = e.target;
    if (!selPop) { if (selOk(s) && (e.key === 'Enter' || e.key === ' ' || e.key === 'F4' || (e.altKey && e.key === 'ArrowDown'))) { e.preventDefault(); selOpen(s) } return }
    if (!selPop.contains(document.activeElement)) return;
    const its = [...selPop.querySelectorAll('.ui-sel-opt:not(:disabled)')], i = its.indexOf(document.activeElement);
    const go = j => { e.preventDefault(); its[Math.max(0, Math.min(its.length - 1, j))]?.focus() };
    if (e.key === 'ArrowDown') go(i + 1); else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0); else if (e.key === 'End') go(its.length - 1);
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); selClose(true) }
    else if (e.key === 'Tab') selClose(true);
    else if (e.key.length === 1 && /\S/.test(e.key)) {   // type a letter to jump to the next option starting with it
      const k = e.key.toLowerCase(), n = its.length, j = [...Array(n)].map((_, d) => (i + 1 + d) % n).find(x => its[x].textContent.trim().toLowerCase().startsWith(k));
      if (j != null) go(j);
    }
  }, true);
  addEventListener('resize', () => selClose());
  // closed when its control moves away from it. A scroll from just before it opened is still reported after, and isn't one
  addEventListener('scroll', e => { if (selPop && !selPop.contains(e.target) && Math.abs(selFor.getBoundingClientRect().top - selTop) > 2) selClose() }, true);

  // no page zoom: the apps stay fixed like a native app. iOS ignores user-scalable=no, so pinches are stopped here too
  ['gesturestart', 'gesturechange'].forEach(t => document.addEventListener(t, e => e.preventDefault(), { passive: false }));
  document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault() }, { passive: false });

  /* ---------- a chart read with a finger (ARCHITECTURE.md 2hh) ----------
     Each column of a chart carries a <title> ("Dec 9, 2026: +$1,173.00 — click to show this day"): a mouse shows it on
     hover, a phone never did. On a touch screen a sideways slide across a chart, or a press held still on it, reads the
     column under the finger: its title, without the click hint, in the card's own headline (what it is over what it
     says: "Dec 9, 2026" over "+$1,173.00"; 2ii, below) or else a glass pill above the chart, that column's bar lit and
     the others dimmed, a hairline down the column
     and a dot where it crosses each line, and a tick for each new column. Lifting the finger puts it away, and the tap
     the slide would end in is dropped, so reading never filters the page. A quick tap still does what it did (the
     app's own click: show that day). The page still scrolls up and down from a chart (touch-action: pan-y) until the
     chart is being read; then it holds still. A radar reads the label nearest the finger. A mouse keeps the titles.
       UI.readout(title) → [what, says]: the title without its hint, split at its first ": " or " · " */
  const RD_HINT = /\s+[—–]\s+(click|tap)\b.*$/i, RD_HOLD = 350, RD_SLOP = 8;
  function readout(t) {
    t = String(t || '').replace(RD_HINT, '').trim();
    const i = [t.indexOf(': '), t.indexOf(' · ')].filter(j => j > 0).sort((a, b) => a - b)[0];
    return i == null ? ['', t] : [t.slice(0, i).trim(), t.slice(i + (t[i] === ':' ? 2 : 3)).trim()];
  }
  let rd = null, rdEat = null, rdPop = null;
  /* The card's own headline takes the reading (2ii), as a stock or health app's header does: its big number (the
     last .big before the chart) says the value, and the line above it (its label, or the card's title) what the
     column is. The value is the reading's first " · " part; the others go on the label line ("Jun 18 – Jun 23 · on
     target" over "avg 2,443 kcal"). Neither box changes size, so nothing on the page moves under the finger: the
     text may run on to the right, into free space (up to whatever stands to its right, or the edge of the box it
     sits in); a value longer than that gets smaller (to 13 px), and what still doesn't fit ends in "…". A value with
     a sign takes its colour (+ green, − red), any other the plain text colour. Lifting the finger puts back what
     they said. A card without them, or with them off the screen, shows the pill instead. */
  function rdRoom(e, card, svg) {
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e), edge = x => { const b = x.getBoundingClientRect(), q = getComputedStyle(x); return b.right - parseFloat(q.paddingRight) - parseFloat(q.borderRightWidth) };
    let R = edge(card);
    // the box it sits in, and the ones around it: a box that clips, or one as wide as its own container makes it (not one
    // that hugs what it holds: an item in a flex row, a float, a table, an inline block; the free space beside those is room)
    const hugs = (a, q) => {
      if (q.float !== 'none' || /absolute|fixed/.test(q.position) || !/^(block|flow-root|flex|grid|list-item)$/.test(q.display)) return true;
      const pq = getComputedStyle(a.parentElement), self = (v, d) => /normal|stretch/.test(v === 'auto' ? d : v);
      if (/flex/.test(pq.display)) return /row/.test(pq.flexDirection) || !self(q.alignSelf, pq.alignItems);
      if (/grid/.test(pq.display)) return !self(q.justifySelf, pq.justifyItems);
      return false;
    };
    for (let a = e.parentElement; a && a !== card; a = a.parentElement) {
      const q = getComputedStyle(a);
      if (q.overflowX !== 'visible') R = Math.min(R, a.getBoundingClientRect().right);
      else if (!hugs(a, q)) R = Math.min(R, edge(a));
    }
    // whatever stands to its right, on its line
    for (const x of card.querySelectorAll('*')) {
      if (x === e || x.contains(e) || e.contains(x) || svg.contains(x)) continue;
      const b = x.getBoundingClientRect();
      if (b.width && b.height && b.left >= r.right - 1 && b.top < r.bottom && b.bottom > r.top) R = Math.min(R, b.left - 12);
    }
    return R - r.left - parseFloat(cs.paddingLeft) - parseFloat(cs.borderLeftWidth);
  }
  function rdHead(svg) {
    const c = svg.closest('.card,.ui-card'), big = c && [...c.querySelectorAll('.big')].filter(e => e.compareDocumentPosition(svg) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1), lab = big && big.previousElementSibling;
    if (!lab || !lab.matches('.k,.lbl,.h,h2,h3,h4') || big.closest('[data-count]') || big.querySelector('svg,canvas,img,button,input')) return null;
    const hd = document.querySelector('header.top'), top = hd ? hd.getBoundingClientRect().bottom : 0, on = e => { const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= top && r.bottom <= innerHeight };
    if (!on(lab) || !on(big)) return null;
    // each keeps the size it has: what it said, its style, its font size, and the room its text may take
    // (its size as laid out, not as drawn: a card may be scaled while it rises into place; in whole 64ths of a pixel,
    // what a browser lays out in: it reports four decimals, and set back from those the card under it moved by one)
    const px = v => Math.round(parseFloat(v) * 64) / 64 + 'px', keep = e => {
      const cs = getComputedStyle(e), x = { e, html: e.innerHTML, style: e.getAttribute('style'), cls: e.getAttribute('class'), fs: parseFloat(cs.fontSize) || 16, room: rdRoom(e, c, svg) };
      Object.assign(e.style, { width: px(cs.width), height: px(cs.height) });
      return x;
    };
    const h = { lab: keep(lab), big: keep(big) }, bs = getComputedStyle(big), n = v => parseFloat(bs[v]) || 0;
    // the value in the middle of its line, whatever size it's drawn at
    big.style.lineHeight = n('height') - (bs.boxSizing === 'border-box' ? n('paddingTop') + n('paddingBottom') + n('borderTopWidth') + n('borderBottomWidth') : 0) + 'px';
    lab.classList.add('ui-rd-lab'); big.classList.add('ui-rd-big');
    return h;
  }
  // a text in a kept box: its own size, smaller down to min if it would run past its room, then cut with "…"
  function rdFit(x, text, min) {
    const e = x.e, r = document.createRange(), w = () => (r.selectNodeContents(e), r.getBoundingClientRect().width);
    e.textContent = text; e.style.fontSize = x.fs + 'px';
    let need = w(); if (need <= x.room) return;
    if (min < x.fs) { e.style.fontSize = Math.max(min, Math.floor(x.fs * x.room / need * 2) / 2) + 'px'; if ((need = w()) <= x.room) return }
    let lo = 0, hi = text.length;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; e.textContent = text.slice(0, m).trimEnd() + '…'; if (w() <= x.room) lo = m; else hi = m - 1 }
    e.textContent = text.slice(0, lo).trimEnd() + '…';
  }
  function rdHeadSet(h, k, v) {
    const p = v.split(' · '), val = p[0], what = [k, ...p.slice(1)].filter(Boolean).join(' · '), b = h.big.e;
    if (what) rdFit(h.lab, what, h.lab.fs); else { h.lab.e.innerHTML = h.lab.html; h.lab.e.style.fontSize = '' }
    rdFit(h.big, val, 13);
    b.classList.toggle('ui-rd-up', /(^|[\s(])\+[$€£]?\d/.test(val)); b.classList.toggle('ui-rd-dn', /(^|[\s(])[-−][$€£]?\d/.test(val));
  }
  function rdHeadEnd(h) {
    // what they said, and their style and class attributes as they were (one that wasn't there is set, then taken off:
    // Chromium keeps an empty style="" when only taken off after the reading wrote to it)
    const put = (e, a, v) => { e.setAttribute(a, v ?? ''); if (v == null) e.removeAttribute(a) };
    [h.lab, h.big].forEach(x => { x.e.innerHTML = x.html; put(x.e, 'style', x.style); put(x.e, 'class', x.cls) });
  }
  // the columns: whatever in the chart carries a title of its own (the apps' path.hit, a radar's labels)
  const rdCols = svg => [...svg.querySelectorAll('title')].map(t => t.parentElement).filter(e => e !== svg && e.closest('svg') === svg);
  function rdStart(s) {
    if (!s.svg.isConnected) return rdEnd();
    s.cols = rdCols(s.svg); if (!s.cols.length) return rdEnd();
    s.box = s.svg.getBoundingClientRect(); s.boxes = s.cols.map(c => c.getBoundingClientRect());
    // a chart's columns run its full height and are picked by x alone; a radar's labels by how near they are
    s.byX = s.boxes.filter(b => b.height > s.box.height * .8).length > s.cols.length / 2;
    s.on = true; s.i = -1; s.dots = []; s.svg.classList.add('ui-rd');
    s.hd = rdHead(s.svg);
    if (!rdPop) { rdPop = document.createElement('div'); rdPop.className = 'ui-rd-pop'; rdPop.setAttribute('aria-hidden', 'true'); rdPop.innerHTML = '<span class="ui-rd-k"></span><b class="ui-rd-v"></b>' }
    if (!rdPop.isConnected) document.body.append(rdPop);
    rdMove(s);
    if (!s.hd) rdPop.classList.add('ui-rd-show');
  }
  function rdPick(s) {
    let best = 0, bd = Infinity;
    s.boxes.forEach((b, i) => {
      const cx = (b.left + b.right) / 2, d = s.byX ? (s.x >= b.left && s.x < b.right ? -1 : Math.abs(s.x - cx)) : Math.hypot(s.x - cx, s.y - (b.top + b.bottom) / 2);
      if (d < bd) { bd = d; best = i }
    });
    return best;
  }
  function rdClear(s) {
    s.svg.querySelectorAll('.ui-rd-on,.ui-rd-bar').forEach(e => { e.classList.remove('ui-rd-on', 'ui-rd-bar'); if (!e.classList.length) e.removeAttribute('class') });
    s.svg.querySelectorAll('.ui-rd-x').forEach(e => e.remove()); (s.dots || []).forEach(d => d.remove()); s.dots = [];
  }
  function rdMove(s) {
    if (!s.svg.isConnected) return rdEnd();
    const i = rdPick(s); if (i === s.i) return;
    s.i = i; const c = s.cols[i], [k, v] = readout(c.querySelector(':scope>title').textContent);
    rdClear(s); c.classList.add('ui-rd-on');
    // the column's bar (or a stack's bars): those whose middle stands in the column (an app may draw each bar just before
    // its column, or all its bars first, or a label in between; a row of a sideways chart the same way). Not a band
    // wider than the column, a target's or the chart's own.
    const cb = c.getBBox();
    (s.bars = s.bars || [...s.svg.querySelectorAll('rect:not(.hit)')].map(r => [r, r.getBBox()])).forEach(([r, q]) => {
      const x = q.x + q.width / 2, y = q.y + q.height / 2;
      if (x >= cb.x - .5 && x <= cb.x + cb.width + .5 && y >= cb.y - .5 && y <= cb.y + cb.height + .5 && q.width <= cb.width * 1.5) r.classList.add('ui-rd-bar');
    });
    // a line chart: a hairline down the column, and a dot where it crosses each line (a line has a point per column)
    const L = s.byX ? [...s.svg.querySelectorAll('polyline')].filter(p => p.points.numberOfItems === s.cols.length) : [], m = L.length && s.svg.getScreenCTM();
    if (m) {
      const bb = c.getBBox(), x = (bb.x + bb.width / 2).toFixed(1), vb = s.svg.viewBox.baseVal;
      s.svg.insertAdjacentHTML('beforeend', `<line class="ui-rd-x" x1="${x}" x2="${x}" y1="${vb ? vb.y : 0}" y2="${vb ? vb.y + vb.height : bb.height}" vector-effect="non-scaling-stroke"/>`);
      L.forEach(p => {
        const q = p.points.getItem(i), pt = new DOMPoint(q.x, q.y).matrixTransform(m), d = document.createElement('i');
        d.className = 'ui-rd-dot'; d.setAttribute('aria-hidden', 'true'); d.style.left = pt.x + 'px'; d.style.top = pt.y + 'px';
        const st = getComputedStyle(p).stroke; if (st && st !== 'none') d.style.background = st;
        document.body.append(d); s.dots.push(d);
      });
    }
    haptic('select');
    if (s.hd) return rdHeadSet(s.hd, k, v);
    rdPop.querySelector('.ui-rd-k').textContent = k; rdPop.querySelector('.ui-rd-v').textContent = v; rdPop.classList.toggle('ui-rd-1', !k);
    // above the chart, centred on the column and kept on screen; below it when the header would cover it
    const b = s.boxes[i], w = rdPop.offsetWidth, h = rdPop.offsetHeight, hd = document.querySelector('header.top'), top = hd ? hd.getBoundingClientRect().bottom + 6 : 8;
    rdPop.style.left = Math.round(Math.min(Math.max(8, (b.left + b.right) / 2 - w / 2), innerWidth - w - 8)) + 'px';
    rdPop.style.top = Math.round(s.box.top - h - 10 >= top ? s.box.top - h - 10 : s.box.bottom + 10) + 'px';
  }
  function rdEnd(eat) {
    const s = rd; rd = null; if (!s) return; clearTimeout(s.tm); if (!s.on) return;
    rdClear(s); s.svg.classList.remove('ui-rd'); if (rdPop) rdPop.classList.remove('ui-rd-show');
    if (s.hd) rdHeadEnd(s.hd);
    if (eat) rdEat = Date.now();
  }
  document.addEventListener('pointerdown', e => {
    if (rd) rdEnd();
    rdEat = swEat = null;   // a new touch: only the tap that ends a slide or a swipe is dropped, never the next one
    if (e.pointerType === 'mouse' || !e.isPrimary) return;
    const svg = e.target.closest?.('svg.chart,svg.radar'); if (!svg || !svg.querySelector('title')) return;
    const s = rd = { svg, id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, on: false };
    s.tm = setTimeout(() => { if (rd === s && !s.on) rdStart(s) }, RD_HOLD);   // held still: read where it is
  }, true);
  document.addEventListener('pointermove', e => {
    const s = rd; if (!s || e.pointerId !== s.id) return;
    s.x = e.clientX; s.y = e.clientY;
    if (s.on) return rdMove(s);
    const dx = Math.abs(s.x - s.x0), dy = Math.abs(s.y - s.y0);
    if (dx > RD_SLOP && dx > dy) rdStart(s); else if (dy > RD_SLOP) rdEnd();   // up or down: the page scrolls
  }, true);
  document.addEventListener('pointerup', e => { if (rd && e.pointerId === rd.id) rdEnd(true) }, true);
  document.addEventListener('pointercancel', e => { if (rd && e.pointerId === rd.id) rdEnd() }, true);
  document.addEventListener('touchmove', e => { if ((rd && rd.on || sw && sw.on || lg && lg.on || cmPress && cmPress.held) && e.cancelable) e.preventDefault() }, { passive: false });
  document.addEventListener('contextmenu', e => { if (rd || sw && sw.on || lg && lg.on || cmPress) e.preventDefault() }, true);
  // the tap a slide or a swipe ends in (if the browser makes one) is dropped: it read or turned the page, not chose.
  // Only that one: a click on a chart (a calendar) with no touch since, within half a second. Any chart or calendar:
  // the app may have drawn it again in between, and the browser's click lands on the new one
  const eats = (t, e, sel) => t && Date.now() - t < 500 && e.target.closest?.(sel);
  addEventListener('click', e => {
    const act = e.target.closest?.('.ui-lg-act');   // an open log row's Delete or Log again (below): it runs, and opens nothing
    if (act) { e.preventDefault(); e.stopImmediatePropagation(); if (lgOpen && lgOpen.act === act) lgGo(lgOpen); else if (lgOpen && lgOpen.lead === act) lgAgain(lgOpen); return }
    if (eats(rdEat, e, 'svg.chart,svg.radar')) rdEat = null; else if (eats(swEat, e, '.cal')) swEat = null; else if (eats(lgEat, e, 'table.ui-lg') && !e.target.closest('.ui-lgdel,.ui-lgagain')) lgEat = null;   // (the row's own buttons, run by the swipe itself, aren't dropped)
    else if (cmEat && Date.now() - cmEat < 400 && !cmRun && !e.target.closest?.('.ui-cm-pop')) cmEat = 0;   // a row's menu: the lift that opened it, or the touch that closed it
    else return;
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);

  /* ---------- a month calendar follows a sideways swipe (ARCHITECTURE.md 2hh) ----------
     A calendar (.cal) changed month only with the arrows in its bar. A sideways swipe on it does too: the month
     follows the finger and, past a quarter of its width or on a flick, goes (a swipe to the left is the next month,
     which slides in from the right), or springs back if not. The swipe presses the bar's own arrow ("Next month"), so
     the app changes month as it always did; when that arrow is off, the month only gives a little. A tap on a day
     still opens it, and the page still scrolls up and down from a calendar (touch-action: pan-y). */
  let sw = null, swEat = null;
  const swCard = cal => cal.closest('.card,.ui-card,section') || cal.parentElement;
  const swBtn = (cal, next) => { const c = swCard(cal); return c && c.querySelector(`button[aria-label="${next ? 'Next' : 'Previous'} month"]`) };
  // while a month moves, its card clips it (.ui-cal-sw), so it slides under the card's edge, not across the screen
  const swClip = (cal, ms) => { const c = swCard(cal); if (!c) return; clearTimeout(c.uiSwT); c.classList.add('ui-cal-sw'); if (ms) c.uiSwT = setTimeout(() => c.classList.remove('ui-cal-sw'), ms) };
  function swBack(cal) {
    if (!cal.style.transform) return swClip(cal, 1);
    cal.style.transition = 'transform .3s var(--ui-ease,ease-out),opacity .3s var(--ui-ease,ease-out)'; cal.style.transform = cal.style.opacity = '';
    setTimeout(() => { cal.style.transition = '' }, 320); swClip(cal, 320);
  }
  document.addEventListener('pointerdown', e => {
    if (sw) { swBack(sw.cal); sw = null }
    if (e.pointerType === 'mouse' || !e.isPrimary) return;
    const cal = e.target.closest?.('.cal'); if (!cal || !swBtn(cal, 1) && !swBtn(cal, 0)) return;
    sw = { cal, id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, v: 0, lx: e.clientX, lt: e.timeStamp, on: false };
  }, true);
  document.addEventListener('pointermove', e => {
    const s = sw; if (!s || e.pointerId !== s.id) return;
    const dx = e.clientX - s.x0, dy = e.clientY - s.y0;
    if (!s.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { sw = null; return }   // up or down: the page scrolls
      if (Math.abs(dx) <= 10 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      s.on = true; s.cal.style.transition = 'none'; swClip(s.cal);
    }
    const b = swBtn(s.cal, dx < 0);
    s.dx = b && !b.disabled ? dx : dx / 3;
    if (e.timeStamp > s.lt) { s.v = (e.clientX - s.lx) / (e.timeStamp - s.lt); s.lx = e.clientX; s.lt = e.timeStamp }
    s.cal.style.transform = `translateX(${s.dx.toFixed(1)}px)`;
    s.cal.style.opacity = String(1 - Math.min(.45, Math.abs(s.dx) / (s.cal.offsetWidth * 1.5)));
  }, true);
  function swEnd(e, up) {
    const s = sw; if (!s || e.pointerId !== s.id) return; sw = null; if (!s.on) return;
    const next = s.dx < 0, b = swBtn(s.cal, next), w = s.cal.offsetWidth || 1;
    const go = up && b && !b.disabled && (Math.abs(s.dx) > w / 4 || Math.abs(s.dx) > 30 && Math.abs(s.v) > .45 && (s.v < 0) === next);
    if (!go) { swEat = Date.now(); return swBack(s.cal) }
    const i = [...document.querySelectorAll('.cal')].indexOf(s.cal);
    s.cal.style.transition = s.cal.style.transform = s.cal.style.opacity = '';
    b.click(); haptic('select'); swEat = Date.now();   // after the arrow's own click, which is never dropped
    // the new month comes in from the side the finger came from (the app drew it again, or this one changed)
    const n = document.querySelectorAll('.cal')[i] || s.cal;
    if (!n.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) return swClip(n, 1);
    n.classList.remove('ui-cal-l', 'ui-cal-r'); void n.offsetWidth; n.classList.add(next ? 'ui-cal-r' : 'ui-cal-l'); swClip(n, 400);
    setTimeout(() => n.classList.remove('ui-cal-l', 'ui-cal-r'), 400);
  }
  document.addEventListener('pointerup', e => swEnd(e, true), true);
  document.addEventListener('pointercancel', e => swEnd(e, false), true);

  /* ---------- a log row swiped to delete (ARCHITECTURE.md 2ii) ----------
     On a phone, a log row (table.ui-lg: a two-line row there) that the app lets you delete carries that delete in a
     hidden button of its own (.ui-lgdel, data-a="del" or data-act="del": what its editor's Delete runs). A swipe to the
     left slides the row aside over a red Delete. Let go past half of Delete's width and the row stays open, Delete there
     to tap; past half the row's width it goes at once (a tick says when it would). Either way the row slides out, then
     the app's own delete runs: it saves, draws the log again and offers Undo, as from the editor. A tap on the open row,
     a scroll, or a touch anywhere else closes it (a tap on another row only closes it); the tap a swipe ends in is
     dropped, so a swipe never opens the row, and a tap still does. The page still scrolls up and down from a row
     (touch-action: pan-y). Screens over 1000 px wide, where the log is a table, and a mouse keep the editor's
     Delete only; so do rows another app owns (they have no .ui-lgdel).
     A row the app can log again (2jj: a hidden .ui-lgagain, data-a="again": a new entry for now, filled in from this
     one, in the app's own form) swipes to the right as well, over "Log again" on its left, in the app's colour: let go
     past half of it and the row stays open, it there to tap; past half the row it runs at once. Either way the row
     slides back and the form opens, to change and save (or cancel: a swipe never adds an entry by itself). */
  const LG_W = 88, LG_PHONE = matchMedia('(max-width: 1000px)'), LG_EASE = 'cubic-bezier(.2,.8,.2,1)';
  let lg = null, lgOpen = null, lgEat = null;
  // an attribute put back as it was (set, then taken off when it wasn't there: Chromium keeps an empty style="" if not)
  const lgPut = (e, a, v) => { e.setAttribute(a, v ?? ''); if (v == null) e.removeAttribute(a) };
  const lgSvg = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const LG_DEL = lgSvg('M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3'), LG_AGAIN = lgSvg('M4 12a8 8 0 1 0 2.6-5.9L4 8.5M4 3.5v5h5');
  const lgCell = (tr, cls, ico, label) => { const td = document.createElement('td'); td.className = cls; td.setAttribute('aria-hidden', 'true'); td.innerHTML = `<span>${ico}<b>${label}</b></span>`; tr.append(td); return td };
  // ready a row to slide: what it can do behind it (Delete on the right, Log again on the left: each a cell of its own,
  // out of the row's flow), the row clipping what slides off
  function lgPrep(tr) {
    const cells = [...tr.cells];
    const act = tr.querySelector('.ui-lgdel') ? lgCell(tr, 'ui-lg-act', LG_DEL, 'Delete') : null;
    const lead = tr.querySelector('.ui-lgagain') ? lgCell(tr, 'ui-lg-act ui-lg-lead', LG_AGAIN, 'Log again') : null;
    tr.classList.add('ui-lg-sw');
    const w = tr.offsetWidth;
    return { tr, act, lead, cells, st: cells.map(td => td.getAttribute('style')), w, full: Math.max(LG_W * 1.6, w * .55), x: 0, go: false, drag: false, tm: 0 };
  }
  // the row at x (< 0 to the left, over Delete; > 0 to the right, over Log again): its cells slid that far, the action
  // as wide as the room they leave; ms, how long it takes to get there
  function lgSet(o, x, ms = 0) {
    if (ms && matchMedia('(prefers-reduced-motion: reduce)').matches) ms = 0;
    o.x = x; const tr = ms ? `transform ${ms}ms ${LG_EASE}` : 'none';
    o.cells.forEach(td => { td.style.transition = tr; td.style.transform = x ? `translateX(${x.toFixed(1)}px)` : '' });
    for (const [a, wd] of [[o.act, -x], [o.lead, x]]) if (a) { a.style.transition = ms ? `width ${ms}ms ${LG_EASE}` : 'none'; a.style.width = Math.max(0, wd).toFixed(1) + 'px' }
    const gd = -x > o.full, ga = x > o.full;
    o.act?.classList.toggle('ui-lg-go', gd); o.lead?.classList.toggle('ui-lg-go', ga);
    if (gd || ga) { if (!o.go && o.drag) haptic('select'); o.go = true } else { if (o.go && o.drag) haptic('select'); o.go = false }
  }
  function lgDone(o) {
    clearTimeout(o.tm); if (lgOpen === o) lgOpen = null;
    o.act?.remove(); o.lead?.remove(); o.tr.classList.remove('ui-lg-sw'); o.cells.forEach((td, i) => lgPut(td, 'style', o.st[i]));
  }
  function lgClose(o) {
    if (lgOpen === o) lgOpen = null; clearTimeout(o.tm);
    if (!o.tr.isConnected) return lgDone(o);
    lgSet(o, 0, 260); o.tm = setTimeout(() => lgDone(o), 280);
  }
  // delete: the row slides out, then the app's own delete runs (it draws the log again, and offers Undo)
  function lgGo(o) {
    if (lgOpen === o) lgOpen = null; clearTimeout(o.tm);
    haptic('tap'); lgSet(o, -o.w - 12, 220);
    o.tm = setTimeout(() => { const d = o.tr.isConnected && o.tr.querySelector('.ui-lgdel'); if (d) d.click(); lgDone(o) }, 220);
  }
  // log again: the row slides back, then the app's own "Log again" runs (its form opens, filled in from this entry)
  function lgAgain(o) {
    if (lgOpen === o) lgOpen = null; clearTimeout(o.tm);
    haptic('tap'); lgSet(o, 0, 220);
    o.tm = setTimeout(() => { const a = o.tr.isConnected && o.tr.querySelector('.ui-lgagain'); lgDone(o); if (a) a.click() }, 220);
  }
  document.addEventListener('pointerdown', e => {
    const t = e.target, open = lgOpen; lg = null; lgEat = null;
    if (open && (open.act?.contains(t) || open.lead?.contains(t))) return;   // the action itself: its click runs it
    // a touch elsewhere closes the open row; one on another row only closes it (its tap is dropped)
    if (open && !open.tr.contains(t)) { lgClose(open); if (t.closest?.('table.ui-lg')) lgEat = Date.now() }
    if (e.pointerType === 'mouse' || !e.isPrimary || !LG_PHONE.matches) return;
    const tr = t.closest?.('table.ui-lg>tbody>tr'); if (!tr || !tr.querySelector('.ui-lgdel,.ui-lgagain') || t.closest('input,select,textarea,[contenteditable]')) return;
    // a table scrolled sideways: its own. The rows are 10 px wider than their box on each side (ui.css), so more to scroll
    // to isn't enough: the box has to be one that scrolls
    const box = tr.closest('.tw') || tr.closest('table').parentElement; if (box.scrollWidth > box.clientWidth + 1 && getComputedStyle(box).overflowX !== 'visible') return;
    lg = { tr, o: open && open.tr === tr ? open : null, id: e.pointerId, x0: e.clientX, y0: e.clientY, base: 0, on: false, v: 0, lx: e.clientX, lt: e.timeStamp };
  }, true);
  document.addEventListener('pointermove', e => {
    const s = lg; if (!s || e.pointerId !== s.id) return;
    const dx = e.clientX - s.x0, dy = e.clientY - s.y0;
    if (!s.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { lg = null; return }   // up or down: the page scrolls (and closes an open row)
      if (Math.abs(dx) <= 10 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      if (!s.o && !s.tr.querySelector(dx > 0 ? '.ui-lgagain' : '.ui-lgdel')) { lg = null; return }   // nothing on that side
      s.o = s.o || lgPrep(s.tr); s.on = s.o.drag = true; s.base = s.o.x; clearTimeout(s.o.tm); if (lgOpen === s.o) lgOpen = null;
    }
    if (e.timeStamp > s.lt) { s.v = (e.clientX - s.lx) / (e.timeStamp - s.lt); s.lx = e.clientX; s.lt = e.timeStamp }
    lgSet(s.o, Math.max(s.o.act ? -s.o.w : 0, Math.min(s.o.lead ? s.o.w : 0, s.base + dx)));
  }, true);
  function lgEnd(e, up) {
    const s = lg; if (!s || e.pointerId !== s.id) return; lg = null;
    if (!s.on) { if (s.o) { lgClose(s.o); lgEat = Date.now() } return }   // a tap on the open row closes it, and doesn't open it
    const o = s.o, d = o.x < 0 ? -1 : 1, x = Math.abs(o.x), v = s.v * d; o.drag = false; lgEat = Date.now();
    if (!up) return lgClose(o);
    if (x > o.full) return d < 0 ? lgGo(o) : lgAgain(o);
    // open: past half of the action, or a flick its way; a flick back closes it
    if (v < -.3 || x < LG_W / 2 && !(v > .3 && x > 24)) return lgClose(o);
    lgSet(o, d * LG_W, 240); lgOpen = o;
  }
  document.addEventListener('pointerup', e => lgEnd(e, true), true);
  document.addEventListener('pointercancel', e => lgEnd(e, false), true);
  addEventListener('scroll', () => { if (lgOpen && !(lg && lg.on)) lgClose(lgOpen) }, { capture: true, passive: true });

  /* ---------- a log row's menu (ARCHITECTURE.md 2jj) ----------
     Hold a finger still on a log row, right-click it, or press the menu key (or Shift+F10) on it, and a small menu opens
     by it: Edit, Log again, Delete, the row's own (its .ui-open, .ui-lgagain and .ui-lgdel, each only if it has one),
     so a phone needn't open an entry to act on it and a mouse needn't swipe. Only a row the app can delete or log again
     has one (another app's rows, and LEARN's, don't). A finger held for CM_HOLD opens it below the row (above, if
     there's no room), the row lit and shrunk a touch while held; still down, the finger can slide to an item and lift
     there to pick it, or lift anywhere and tap one. A click there runs the row's own button, as the swipe does; a touch
     elsewhere, a scroll that moves the row, or Escape closes it, and the touch that opened or closed it is no tap. The page holds still while
     a held finger is down, and the browser's own menu, and its text callout, keep away from these rows on a touch
     screen; with a mouse, selected text in a row still gets the browser's menu, to copy it. */
  const CM_HOLD = 450, CM_EDIT = lgSvg('M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3zM13.5 6.5l3 3');
  const CM_ITEMS = [['.ui-open', 'Edit', CM_EDIT], ['.ui-lgagain', 'Log again', LG_AGAIN], ['.ui-lgdel', 'Delete', LG_DEL]];
  let cm = null, cmPress = null, cmEat = 0, cmRun = false, cmKey = 0;
  const cmRow = t => { const tr = t?.closest?.('table.ui-lg>tbody>tr'); return tr && tr.querySelector('.ui-lgdel,.ui-lgagain') ? tr : null };
  function cmClose(refocus) {
    const c = cm; if (!c) return; cm = null;
    try { c.pop.hidePopover?.() } catch (e) {} c.pop.remove(); c.tr.classList.remove('ui-cm-row');
    if (refocus && c.back?.isConnected) c.back.focus({ preventScroll: true });
  }
  // at: where it came from (how: touch | mouse | key) and, for a finger or a mouse, the point
  function cmOpen(tr, at) {
    cmClose(); if (lgOpen) lgClose(lgOpen);
    const pop = document.createElement('div'); pop.className = 'ui-cm-pop'; pop.setAttribute('role', 'menu'); pop.setAttribute('aria-label', 'Entry');
    for (const [sel, label, ico] of CM_ITEMS) {
      if (!tr.querySelector(sel)) continue;
      if (sel === '.ui-lgdel' && pop.childElementCount) { const hr = document.createElement('div'); hr.className = 'ui-cm-sep'; hr.setAttribute('role', 'separator'); pop.append(hr) }
      const b = document.createElement('button'); b.type = 'button'; b.className = 'ui-cm-it' + (sel === '.ui-lgdel' ? ' ui-cm-del' : '');
      b.setAttribute('role', 'menuitem'); b.innerHTML = `<span>${label}</span>${ico}`; b.onclick = () => cmPick(sel); pop.append(b);
    }
    if ('popover' in HTMLElement.prototype) pop.popover = 'manual';   // top layer: above the header, the tab bar, a dialog
    (tr.closest('dialog[open]') || document.body).append(pop); try { pop.showPopover?.() } catch (e) {}
    const g = 8, vw = innerWidth, vh = innerHeight, w = pop.offsetWidth, h = pop.offsetHeight, r = tr.getBoundingClientRect();
    let x, y, ox = 0, oy = 0;
    if (at.how === 'mouse') {   // at the pointer, as a computer's menus open (flipped at an edge)
      x = at.x + w > vw - g ? at.x - w : at.x; y = at.y + h > vh - g ? at.y - h : at.y; ox = x < at.x ? w : 0; oy = y < at.y ? h : 0;
    } else {   // by the row, never under the finger: below it, or above, or over its foot
      y = r.bottom + g + h <= vh - g ? r.bottom + g : r.top - g - h >= g ? r.top - g - h : vh - g - h; oy = y < r.top ? h : 0;
      x = at.how === 'touch' ? at.x - w / 2 : r.left + 12;
    }
    x = Math.max(g, Math.min(x, vw - w - g)); y = Math.max(g, Math.min(y, vh - h - g));
    if (at.how !== 'mouse') ox = Math.max(0, Math.min(w, (at.how === 'touch' ? at.x : r.left + 12) - x));
    Object.assign(pop.style, { left: x + 'px', top: y + 'px', transformOrigin: `${ox.toFixed(0)}px ${oy.toFixed(0)}px` });
    tr.classList.add('ui-cm-row'); if (at.how === 'touch') haptic('tap');
    cm = { pop, tr, top: r.top, back: document.activeElement };
    // focus: on the menu for a finger or a mouse (no item lit before it's chosen; the arrows start from there), on
    // its first item for the key
    pop.tabIndex = -1; (at.how === 'key' ? pop.querySelector('[role=menuitem]') : pop)?.focus({ preventScroll: true });
  }
  // run the row's own button (found again if the log was drawn again meanwhile)
  function cmPick(sel) {
    const c = cm; if (!c) return; cmClose();
    let b = c.tr.querySelector(sel);
    if (b && !c.tr.isConnected) { const k = b.dataset.v ?? b.dataset.id; b = [...document.querySelectorAll('table.ui-lg ' + sel)].find(x => (x.dataset.v ?? x.dataset.id) === k) }
    if (!b) return;
    cmRun = true; try { b.click() } finally { cmRun = false }
  }
  const cmStop = s => { clearTimeout(s.tm); clearTimeout(s.t2); s.tr.classList.remove('ui-cm-hold'); if (cmPress === s) cmPress = null };
  // (all on window: the press goes before the row swipe's own, which closes an open row first; and the lift is seen even
  // when something stops it on its way into the page, as a test runner's check of what its tap hit does, or the press
  // would run on and open the menu with no finger down)
  addEventListener('pointerdown', e => {
    const t = e.target;
    if (cm && !cm.pop.contains(t)) { cmClose(); if (e.button === 0) cmEat = Date.now(); return }   // a touch elsewhere only closes it
    if (cmPress) cmStop(cmPress);
    if (cm || e.pointerType === 'mouse' || !e.isPrimary || lgOpen) return;   // (a touch while a row is open only closes that)
    const tr = cmRow(t); if (!tr || t.closest('input,select,textarea,[contenteditable],a[href]')) return;
    const s = cmPress = { tr, id: e.pointerId, x: e.clientX, y: e.clientY, held: false, hot: null };
    s.tm = setTimeout(() => tr.classList.add('ui-cm-hold'), 150);   // (not at once: most touches are taps or scrolls)
    s.t2 = setTimeout(() => { lg = null; tr.classList.remove('ui-cm-hold'); s.held = true; cmOpen(tr, { how: 'touch', x: s.x, y: s.y }) }, CM_HOLD);
  }, true);
  addEventListener('pointermove', e => {
    const s = cmPress; if (!s || e.pointerId !== s.id) return;
    if (!s.held) { if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8) cmStop(s); return }   // a swipe or a scroll, not a hold
    const it = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.ui-cm-pop [role=menuitem]') || null;
    if (it !== s.hot) { s.hot?.classList.remove('ui-cm-hot'); it?.classList.add('ui-cm-hot'); s.hot = it; if (it) haptic('select') }
  }, true);
  const cmUp = (e, up) => {
    const s = cmPress; if (!s || e.pointerId !== s.id) return;
    cmStop(s); if (!s.held) return;
    cmEat = Date.now();   // the lift isn't a tap on the row
    const it = s.hot; it?.classList.remove('ui-cm-hot'); if (up && it && cm?.pop.contains(it)) it.click();
  };
  addEventListener('pointerup', e => cmUp(e, true), true);
  addEventListener('pointercancel', e => cmUp(e, false), true);
  document.addEventListener('contextmenu', e => {
    if (cmPress) return;   // a held finger: its menu is the hold's
    const tr = cmRow(e.target); if (!tr || e.target.closest('input,select,textarea,[contenteditable],a[href]')) return;
    const sel = getSelection(); if (sel && !sel.isCollapsed && tr.contains(sel.anchorNode)) return;   // text to copy: the browser's own menu
    e.preventDefault(); if (Date.now() - cmKey < 600) return;   // (the menu key's: already open)
    cmOpen(tr, { how: 'mouse', x: e.clientX, y: e.clientY });
  });
  document.addEventListener('keydown', e => {
    if (cm) {
      if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); return cmClose(true) }
      const its = [...cm.pop.querySelectorAll('[role=menuitem]')], i = its.indexOf(document.activeElement);
      const go = j => { e.preventDefault(); its[(j + its.length) % its.length]?.focus() };
      if (e.key === 'ArrowDown') go(i + 1); else if (e.key === 'ArrowUp') go(i < 0 ? -1 : i - 1);
      else if (e.key === 'Home') go(0); else if (e.key === 'End') go(-1);
      return;
    }
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
    const tr = cmRow(document.activeElement); if (!tr) return;
    e.preventDefault(); cmKey = Date.now(); cmOpen(tr, { how: 'key' });
  }, true);
  // a scroll that moves the row closes it; not one that doesn't (the browser holding the page still while a card above
  // is drawn, its scroll anchoring)
  addEventListener('scroll', () => { if (cm && !(cmPress && cmPress.held) && Math.abs(cm.tr.getBoundingClientRect().top - cm.top) > 2) cmClose() }, { capture: true, passive: true });
  addEventListener('resize', () => cmClose());

  /* ---------- numbers typed on a phone (ARCHITECTURE.md 2jj) ----------
     Every number field opens a phone's number pad: inputmode="numeric" on a whole-number field (type=number: the
     pad, digits only; no field here goes below 0, and the pad has no minus), inputmode="decimal" on the rest. A
     decimal field is a text field, not type=number, because its pad types the phone's own decimal mark, a comma in
     much of the world, and a number field can't take a comma: it reads "7,5" as nothing, or as 75 (MEDITATE's minutes
     and TRAINING's load already were text fields for this). Here a comma typed in one becomes a point as it's typed, so
     the app reads "7.5"; a price with thousands, "21,450.25", drops its commas instead (it was refused, and "21,450"
     was saved as 21.45: data-big says a field holds amounts that large). One with a min, a max or a step (every field that was type=number) is checked as a number
     field would be (a number, in range, on its step), the message showing on Save the browser's own way. A field with
     none of them keeps its own reading (MEDITATE's minutes also take 12:30). */
  const DEC = 'input[inputmode=decimal]:not([type=number])';
  function decCheck(el) {
    if (!['min', 'max', 'step'].some(a => el.hasAttribute(a))) return;
    const s = el.value.trim(), lo = parseFloat(el.getAttribute('min')), hi = parseFloat(el.getAttribute('max')), st = parseFloat(el.getAttribute('step'));
    let m = '';
    if (s) {
      const v = /^-?(\d+\.?\d*|\.\d+)$/.test(s) ? +s : NaN, k = isFinite(st) && st > 0 ? (v - (isFinite(lo) ? lo : 0)) / st : 0;
      if (isNaN(v)) m = 'Enter a number, like 1.5';
      else if (v < lo || v > hi) m = isFinite(lo) && isFinite(hi) ? `Enter a number from ${lo} to ${hi}` : v < lo ? `Enter ${lo} or more` : `Enter ${hi} or less`;
      else if (Math.abs(k - Math.round(k)) > 1e-7) { const b = isFinite(lo) ? lo : 0, f = n => +(b + n * st).toFixed(6); m = `Enter a number in steps of ${st}, like ${f(Math.floor(k))} or ${f(Math.ceil(k))}` }
    }
    el.setCustomValidity(m);
  }
  // what was typed or pasted, as a number is written. __cm: the point in this field was typed as a comma
  function decRead(el, v) {
    if (!v) el.__cm = false;
    // pasted with its thousands: "21,450.25", and "21,450" where amounts are that large
    if (/^\s*-?\$?\d{1,3}(,\d{3})+\.\d*\s*$/.test(v) || el.dataset.big != null && /^\s*-?\$?\d{1,3}(,\d{3})+\s*$/.test(v)) { el.__cm = false; return v.replace(/[,$\s]/g, '') }
    // typed key by key, the first comma has become a point by now ("21.450"): it was for thousands when a point follows
    // the three digits, or where amounts are that large
    const m = el.__cm && /^(-?\d{1,3})\.(\d{3})([.,]\d*)?$/.exec(v);
    if (m && (m[3] || el.dataset.big != null)) { el.__cm = false; return m[1] + m[2] + (m[3] || '').replace(',', '.') }
    if (v.includes(',')) { el.__cm = true; return v.replace(/,/g, '.') }
    return v;
  }
  document.addEventListener('input', e => {
    const el = e.target; if (!el.matches?.(DEC)) return;
    const was = el.value, to = decRead(el, was);
    if (to !== was) { const a = Math.max(0, el.selectionStart - (was.length - to.length)); el.value = to; try { el.setSelectionRange(a, a) } catch (x) {} }
    decCheck(el);
  }, true);   // before the app's own listeners: they read the point
  // checked again before a form is sent (the app may have filled a field in itself) and as one is left
  document.addEventListener('click', e => { const f = e.target.closest?.('button:not([type=button]):not([type=reset]),input[type=submit]')?.form; if (f) f.querySelectorAll(DEC).forEach(decCheck) }, true);
  document.addEventListener('focusout', e => { if (e.target.matches?.(DEC)) decCheck(e.target) }, true);

  /* ---------- plans: what each app would start next, for TODAY's plan card ----------
     An app registers a builder once its data is loaded: UI.planner(app, srcKeys, build). build() returns the rows to
     show, [{title, sub, act, h0, h1}]: act is the app action that starts it (the same names TODAY's {isx:'do'} uses),
     h0/h1 an optional local-hour window for plans that change with the time of day. The result is saved as
     isx.plan.<app> (never synced) with a signature of the data it came from and the day, so TODAY can see a plan is
     out of date (UI.planOf(app).fresh) and ask the app to rebuild it with postMessage {isx:'replan'}. Apps call
     UI.replan() after they save; it rebuilds once the current task is done. */
  const planDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
  const planSig = src => src.map(k => { try { return (localStorage.getItem(k) || '').length } catch (e) { return 0 } }).join(':') + '|' + planDay();
  let planReg = null, planT = 0;
  function planNow() {
    clearTimeout(planT); planT = 0; if (!planReg) return;
    const { app, src, build } = planReg;
    try { const items = (build() || []).filter(Boolean); localStorage.setItem('isx.plan.' + app, JSON.stringify({ v: 1, app, sig: planSig(src), src, at: Date.now(), items })) }
    catch (e) { console.warn('UI.planner(' + app + ')', e) }
  }
  const replan = () => { if (planReg && !planT) planT = setTimeout(planNow, 0) };
  function planner(app, src, build) { planReg = { app, src, build }; planNow() }
  function planOf(app) {
    try { const p = JSON.parse(localStorage.getItem('isx.plan.' + app)); return p && p.v === 1 ? Object.assign(p, { fresh: p.sig === planSig(p.src || []) }) : null } catch (e) { return null }
  }
  addEventListener('message', e => { if (e.origin === location.origin && e.data && e.data.isx === 'replan') planNow() });

  /* UI.planArt(svg) — a plan row's picture (ARCHITECTURE.md, 2h), on TODAY's plan and in Up next: the app's SVG, kept to plain shapes in the plan-art classes before it goes
     in the page. Only these elements and attributes pass, classes must be pa-*, and anything with a link or a script is
     dropped; a picture that doesn't parse shows nothing. Kept per picture, so a redraw gives the same HTML (UI.paint). */
  const ART_EL=new Set(['svg','g','polygon','path','circle','rect','line']),ART_AT=new Set(['viewBox','x','y','width','height','points','d','cx','cy','r','rx','x1','x2','y1','y2','fill','opacity','stroke-width','stroke-dasharray','stroke-dashoffset']),ARTS=new Map();
  function planArt(src){
    if(typeof src!=='string'||src.length>40000)return '';if(ARTS.has(src))return ARTS.get(src);let out='';
    try{const r=new DOMParser().parseFromString(src,'image/svg+xml').documentElement;
      const clean=e=>{const t=e.localName;if(!ART_EL.has(t))return '';
        const at=[...e.attributes].map(a=>{const n=a.localName,v=a.value;
          if(n==='class'){const c=v.split(/\s+/).filter(x=>/^pa-[a-z]{1,2}$/.test(x));return c.length?`class="${c.join(' ')}"`:''}
          if(!ART_AT.has(n)||!/^[\w\s.,#%()-]*$/.test(v)||/url|script/i.test(v)||n==='fill'&&v!=='none')return '';return `${n}="${v}"`}).filter(Boolean).join(' ');
        return `<${t}${at?' '+at:''}>${[...e.children].map(clean).join('')}</${t}>`};
      if(r.localName==='svg'&&!r.getElementsByTagName('parsererror').length){out=clean(r);if(!/<(polygon|path|circle|rect|line)/.test(out))out=''}}catch(e){out=''}
    ARTS.set(src,out);return out;

  }

  /* ---------- up next: the session Start would begin, under Today in every app ----------
     UI.upNext({app, extra}) → the card's HTML. Every app puts it right after its Today hero, so it sits in the same
     place in all six (ARCHITECTURE.md, 2n). It's the row TODAY's plan shows for the app, built fresh from the app's
     UI.planner builder (registered before the app's first paint): the plan's picture (UI.planArt),
     title and detail, and a button that sends the plan's act the way TODAY does ({isx:'do'}), so it starts exactly
     what TODAY's row would. A row can carry here: {act, btn}, what its button does inside the app instead, where TODAY's
     act only leads to it (REWIRE's "plan" opens the danger-hour row; in the app the button logs the swap), or act ''
     for no button at all (the swap once it's done: the habits under it carry their own). A session
     under way shows Return; one done today says so, with no button. extra is the app's own HTML under the row
     (NUTRITION's Why this?, REWIRE's habits); id, the card's id (TODAY's act can point at it). Nothing planned → ''. */
  const nxRow = (items, h) => { const win = x => typeof x.h0 === 'number' && typeof x.h1 === 'number', inW = x => x.h0 <= x.h1 ? h >= x.h0 && h < x.h1 : h >= x.h0 || h < x.h1;
    return items.find(x => x && win(x) && inW(x)) || items.find(x => x && !win(x)) };
  function upNext({ app, extra = '', id = '' } = {}) {
    // the builder's rows: every app registers it before its first paint. The saved plan stands in only while it is
    // today's and of the data there is: yesterday's once stayed on the page all morning, "✓ Done today", with no Start
    let items = null;
    if (planReg && (!app || planReg.app === app)) try { items = (planReg.build() || []).filter(Boolean) } catch (e) { items = null }
    if (!items && app) { const p = planOf(app); items = p && p.fresh && Array.isArray(p.items) ? p.items : null }
    const x = items && nxRow(items, new Date().getHours()); extra = nobr(extra);
    const at = id ? ` id="${esc(id)}"` : '';
    // a labelled region, so a screen reader can jump to it like the hero (one per page, so a fixed id)
    const head = tag => `<div class="ui-nx-h"><p class="ui-nx-t" id="ui-nx-t">Up next</p>${tag}</div>`;
    if (!x || !x.title) return extra ? `<section class="card ui-nx"${at} aria-labelledby="ui-nx-t">${head('')}${extra}</section>` : '';
    const run = x.run && typeof x.run === 'object' ? x.run : null, done = !run && !!x.done, here = !run && x.here && typeof x.here === 'object' ? x.here : {};
    // TODAY's own words get a +, as on TODAY (Log it → + Log it); here's are the app's, used as they are
    // here.act '' says the row has nothing to do in the app (REWIRE's danger-hour swap once it's done): no button
    const ok = b => typeof b === 'string' && /^[\w ,.'·+▶-]{1,18}$/.test(b), a = 'act' in here ? here.act : x.act;
    // a row that's done today has nothing left to start: it says so, without a button
    const label = run ? 'Return' : ok(here.btn) ? here.btn : ok(x.btn) ? '+ ' + x.btn : '▶ Start', act = !done && typeof a === 'string' && /^\w+$/.test(a) ? a : '';
    const svg = planArt(x.art), pic = svg ? `<span class="ui-nx-art" aria-hidden="true">${svg}</span>` : '';
    const tag = run ? `<span class="ui-nx-s ui-nx-run">● ${run.paused ? 'Paused' : 'Running'}</span>` : done ? '<span class="ui-nx-s ui-nx-ok">✓ Done today</span>' : '';
    return `<section class="card ui-nx${done ? ' ui-nx-done' : ''}"${at} aria-labelledby="ui-nx-t">${head(tag)}
      <div class="ui-nx-r">${pic}<div class="ui-nx-x"><b>${dots(esc(x.title))}</b>${x.sub ? `<span>${dots(esc(x.sub))}</span>` : ''}</div>${act
        ? button({ label, variant: run ? 'primary' : 'secondary', attrs: { 'data-ui-nx': act, 'aria-label': `${label.replace(/^\W+/, '')}: ${x.title}` } }) : ''}</div>${extra}</section>`;
  }
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-ui-nx]'); if (b) window.postMessage({ isx: 'do', act: b.dataset.uiNx }, location.origin) });
  addEventListener('isx-sync', replan);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) replan() });

  // the installed app's launch screen. Without one, iOS opens a home-screen web app on a white screen, a flash in dark
  // mode. iOS takes the launch image when the page is added to the home screen from Safari, and keeps it; it only uses
  // an image of the screen's exact size. So it is drawn here, on the phone, at that size, in the page's own background:
  // the launch screen is the app's first frame (the page fades in over it), and plain, as Apple's guidelines ask. It is
  // light or dark as the phone was when the app was added: iOS doesn't switch it later.
  let launchT = 0, launchN = 0;
  function launchImage() {
    // Safari on an iPhone or iPad only: not the installed app, a frame inside TODAY, or a Mac
    if (navigator.standalone !== false || window.top !== window || !(navigator.maxTouchPoints > 0)) return;
    const n = ++launchN, seen = c => c && c !== 'transparent' && !/^rgba\(.*,\s*0\)$|\/\s*0\)$/.test(c);
    const bg = [document.body, document.documentElement].map(e => e && getComputedStyle(e).backgroundColor).find(seen);
    const cv = document.createElement('canvas'), cx = cv.getContext('2d'), r = devicePixelRatio || 1;
    if (!bg || !cx || !cv.toBlob) return;
    const w = Math.min(screen.width, screen.height), h = Math.max(screen.width, screen.height);
    const draw = (o, x, y) => new Promise(done => {
      cv.width = Math.round(x * r); cv.height = Math.round(y * r);
      cx.fillStyle = bg; cx.fillRect(0, 0, cv.width, cv.height);
      cv.toBlob(b => { if (!b) return done(null); const f = new FileReader(); f.onload = () => done([o, f.result]); f.onerror = () => done(null); f.readAsDataURL(b) }, 'image/png');
    });
    draw('portrait', w, h).then(p => draw('landscape', h, w).then(l => {
      cv.width = cv.height = 0;
      if (!p || !l || n !== launchN) return;  // a newer one (the phone switched light/dark meanwhile) replaces this
      document.querySelectorAll('link[data-ui-launch]').forEach(x => x.remove());
      for (const [o, src] of [p, l]) {
        const x = document.createElement('link');
        x.rel = 'apple-touch-startup-image'; x.media = `screen and (orientation: ${o})`; x.href = src; x.dataset.uiLaunch = '';
        document.head.append(x);
      }
    }));
  }
  // after the page has settled, and again if the phone switches between light and dark before the app is added
  const launchSoon = ms => { clearTimeout(launchT); launchT = setTimeout(launchImage, ms) };
  document.readyState === 'complete' ? launchSoon(800) : addEventListener('load', () => launchSoon(800));
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => launchSoon(100));

  /* ---------- check-ins: TODAY's morning check-ins and night check-outs (isx.checkin.v1) ----------
     The one reader for them, in TODAY and every app. Each record is rebuilt from the fields it can have, each of its own
     type, so what was stored (a restored backup, a hand-edited file, an old version) is never put into a page as it is:
     a day is a real date (YYYY-MM-DD), numbers are finite and in range (sleep 0-24 h, ratings whole 1-5, weight under
     1500, times in ms), the unit is lb or kg, and bed and wake are kept only as a pair, bed first, at most 16 h apart.
     A check-in without its hours (or times to work them out from), or a check-out without its time, is left out; a day
     stored twice keeps the one saved last. Reading never writes: nothing is deleted because it didn't read.
     UI.checkins() reads the store; UI.checkins(obj) cleans any { log, outs } (a backup), in the same way. */
  const CHECKINS = 'isx.checkin.v1';
  const ciIsDay = v => {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const [y, m, d] = v.split('-').map(Number), t = new Date(y, m - 1, d);
    return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d;
  };
  // a number, or a number written as text ("7.5"), within lo..hi; anything else is null
  const ciNum = (v, lo, hi) => {
    if (typeof v === 'string' && v.trim() !== '') v = Number(v);
    return typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null;
  };
  const ciRate = v => { v = ciNum(v, 1, 5); return v != null && Number.isInteger(v) ? v : null };
  const CI_MS = 8.64e15;   // the largest time a Date can hold
  function checkinRow(e) {
    if (!e || typeof e !== 'object' || !ciIsDay(e.day)) return null;
    const r = { id: 'ci-' + e.day, day: e.day, at: ciNum(e.at, 0, CI_MS) ?? 0, sleep: ciNum(e.sleep, 0, 24), q: ciRate(e.q), energy: ciRate(e.energy),
      w: ciNum(e.w, 0.1, 1499.9), u: e.u === 'kg' || e.u === 'lb' ? e.u : null };
    const bed = ciNum(e.bed, 1, CI_MS), wake = ciNum(e.wake, 1, CI_MS);
    if (bed != null && wake != null && wake > bed && wake - bed <= 16 * 36e5) {
      r.bed = bed; r.wake = wake;
      if (r.sleep == null) r.sleep = Math.round((wake - bed) / 36e5 * 10) / 10;
    }
    return r.sleep == null ? null : r;
  }
  function checkoutRow(o) {
    if (!o || typeof o !== 'object' || !ciIsDay(o.night)) return null;
    const at = ciNum(o.at, 1, CI_MS);
    return at == null ? null : { id: 'co-' + o.night, night: o.night, at, day: ciRate(o.day) };
  }
  function checkins(raw) {
    let s = raw;
    if (raw === undefined) { try { s = JSON.parse(localStorage.getItem(CHECKINS)) } catch (e) { s = null } }
    const clean = (list, row, key, newer) => {
      const by = new Map();
      for (const x of Array.isArray(list) ? list : []) {
        const r = row(x); if (!r) continue;
        const had = by.get(r[key]); if (!had || newer(r, had)) by.set(r[key], r);
      }
      return [...by.values()].sort((a, b) => a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);
    };
    return {
      log: clean(s?.log, checkinRow, 'day', (a, b) => a.at > b.at),
      outs: clean(s?.outs, checkoutRow, 'night', (a, b) => a.at > b.at)
    };
  }

  /* ---------- the futures market's days ----------
     UI.market('YYYY-MM-DD') says whether US futures trade that day: { shut, short, early, name }. shut: Saturday, Sunday
     and the three holidays they stay closed (New Year's Day, Good Friday, Christmas; one that falls on a Sunday is kept on
     Monday, a Saturday Christmas on Friday). short: a holiday they trade half a day on (MLK, Presidents, Memorial,
     Juneteenth, Independence, Labor, Thanksgiving). early: a trading day of its own beside a holiday that ends early too
     (the day after Thanksgiving, Christmas Eve, July 3). name: the day's. One rule for JOURNAL, TODAY and the samples
     (ARCHITECTURE.md 2pp). */
  function market(day) {
    const [y, m, dd] = String(day).split('-').map(Number), d = new Date(y, m - 1, dd), w = d.getDay(), is = (mo, x) => m === mo && dd === x;
    const nth = (mo, wd, n) => 1 + (wd - new Date(y, mo - 1, 1).getDay() + 7) % 7 + 7 * (n - 1);
    // the weekday a fixed date is kept on: Friday for a Saturday, Monday for a Sunday
    const kept = (mo, x) => { const k = new Date(y, mo - 1, x), v = k.getDay(); k.setDate(x + (v === 6 ? -1 : v === 0 ? 1 : 0)); return is(k.getMonth() + 1, k.getDate()) };
    // Easter (the anonymous Gregorian algorithm); Good Friday is two days before
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
    const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7, q = Math.floor((a + 11 * h + 22 * l) / 451);
    const gf = new Date(y, Math.floor((h + l - 7 * q + 114) / 31) - 1, (h + l - 7 * q + 114) % 31 - 1), mem = new Date(y, 5, 0); mem.setDate(mem.getDate() - (mem.getDay() + 6) % 7);
    const closed = is(1, 1) || is(1, 2) && w === 1 ? "New Year's Day" : is(gf.getMonth() + 1, gf.getDate()) ? 'Good Friday' : kept(12, 25) ? 'Christmas' : '';
    const half = closed ? '' : is(1, nth(1, 1, 3)) ? 'Martin Luther King Jr. Day' : is(2, nth(2, 1, 3)) ? "Presidents' Day" : is(5, mem.getDate()) ? 'Memorial Day' : kept(6, 19) ? 'Juneteenth'
      : kept(7, 4) ? 'Independence Day' : is(9, nth(9, 1, 1)) ? 'Labor Day' : is(11, nth(11, 4, 4)) ? 'Thanksgiving' : '';
    const eve = closed || half || w === 0 || w === 6 ? '' : is(11, nth(11, 4, 4) + 1) ? 'Day after Thanksgiving' : is(12, 24) ? 'Christmas Eve' : is(7, 3) ? 'July 3' : '';
    return { shut: w === 0 || w === 6 || !!closed, short: !!half, early: !!eve, name: closed || half || eve };
  }

  /* ---------- the sample, taken out again ----------
     Every app can load a year of sample data, and TODAY loads it in all of them. Once the apps are in real use it has to
     go without taking the entries made since with it (ARCHITECTURE.md 2oo). A sample marks its records: their ids start
     'smp'. One loaded before they did (until January 2027) is known by how it was made: an id starts with the moment it
     was made, and a sample's hundreds of records about a whole year are made within milliseconds, in the sample's own
     shape. Nothing logged by hand looks like that, and an import of a year from elsewhere doesn't have the shape
     (JOURNAL's flat $2.50 a side, whole minutes, several sets to a row).
     Two old samples, one loaded on each device before they synced, are one and a bit: sync makes one record of each pair
     that is the same, so of the second only what the first didn't have is left: a few dozen, or a single one. Those are
     known by the moment too: TODAY loads every app at once, so another app has a batch made within the same minute. That
     is asked because an import also makes many records in a moment, and nobody imports into two apps in the same minute.
       UI.sampleIn(app, rows?, at?) → { ids, n, own, has(id) }: the sample's records among an app's (read from what it
         saved when rows isn't given), how many, how many are the owner's, and whether an id is the sample's
       UI.sampleAt() → [[app, moment]]: when samples were loaded, for sampleIn's at. TODAY asks once, before the apps
         start taking theirs out, and sends it along
       UI.sampled({ app, what: [one, many], also?, take, close }): an app's part (also: what goes with the records, in
         words). take() removes the sample's records and what it
         changed around them, and returns the function that puts them back. TODAY's {isx:'unsample'} runs it and gets
         {isx:'unsampled', n}; {isx:'resample'} undoes it (TODAY's Undo)
       UI.sampleRow(): a row for the app's Settings, while there is a sample in it: Remove… asks, then offers Undo */
  const jget = k => { try { return JSON.parse(localStorage.getItem(k)) } catch (e) { return null } };
  const minute = ms => ms % 6e4 === 0, SMP_OLD = Date.UTC(2027, 0, 15);
  // each app's records, when each one was, how much of a batch has the shape of a sample's (0 to 1), and whether one made
  // at t has a sample's time w: on a whole minute (JOURNAL's have seconds; LEARN's last one ends 5 minutes before t)
  const share = f => B => B.filter(f).length / B.length;
  // TRAINING's sample: a day's exercises follow each other at set gaps (9 minutes, 2 after a stretch, 5 after cardio)
  const paced = B => { const L = [...B].sort((a, b) => a.at - b.at); let n = 0, k = 0;
    L.forEach((e, i) => { const q = L[i - 1]; if (q && e.at - q.at < 3 * 36e5) { n++; if (e.at - q.at === (q.type === 'S' ? 2 : q.type === 'C' ? q.mins + 5 : 9) * 6e4) k++ } }); return n ? k / n : 0 };
  const FOOD = new Set(["Greek yogurt", "Apple", "Almonds (1 oz)", "Banana", "Cottage cheese (1 cup)", "Dark chocolate (1 oz)", "Peanut butter toast", "Orange", "Peach", "Watermelon (2 cups)", "Pear", "Protein shake",
    "Burrito bowl (restaurant)", "Sushi (12 pieces)", "Burger and fries", "Pizza (3 slices)", "Chicken shawarma plate", "Pad thai", "Steak dinner", "Hotel breakfast", "Fish tacos", "Poke bowl", "Seafood pasta",
    "Thanksgiving dinner", "Christmas dinner", "New Year's Eve party food", "Pumpkin pie (slice)"]);
  const SMP = {
    journal: [() => jget('isx.journal.v1')?.trades, t => t.close, share(t => t.comm === t.fee && t.fee === 2.5 * t.qty), () => true],
    mind: [() => jget('isx.mind.v1')?.log, e => e.at, share(e => minute(e.at) && e.pre != null)],
    training: [() => jget('isx.training.v1')?.log, e => e.at, paced],
    nutrition: [() => jget('nj.meals.v1'), m => Date.parse(m.time), share(m => minute(Date.parse(m.time)) && (m.kind === 'bowl' ? m.servings === 1 && !m.note : FOOD.has(m.name)))],
    learn: [() => [jget('xl.sessions.v1'), jget('xl.events.v1')].flatMap(a => Array.isArray(a) ? a : []), x => Date.parse(x.time), () => 1, (t, w) => minute(w) || (t - w) % 6e4 < 1000],
    rewire: [() => jget('isx.rewire.v1')?.log, e => e.at, share(e => minute(e.at))]
  };
  const made = id => /^[0-9a-z]{9,}$/.test(id) ? parseInt(id.slice(0, 8), 36) : 0, recs = R => (Array.isArray(R) ? R : []).filter(r => r && typeof r.id === 'string');
  // an app's records in an old sample's shape, made within a second of each other: a year of them (a sample), or fewer,
  // from different times and none of them just now (what's left of a second one, if `at` says so)
  function bursts(app, L) {
    const [, when, like, fits = (t, w) => minute(w)] = SMP[app], out = [], old = L.map(r => [/^smp/.test(r.id) ? 0 : made(r.id), r]).filter(([t]) => t > 1.6e12 && t < SMP_OLD).sort((a, b) => a[0] - b[0]);
    for (let i = 0, j; i < old.length; i = j) {
      for (j = i + 1; j < old.length && old[j][0] - old[j - 1][0] < 1000;) j++;
      const from = old[i][0], B = old.slice(i, j).map(([, r]) => r), W = B.map(when).filter(Number.isFinite), lo = W.reduce((a, w) => Math.min(a, w), Infinity), hi = W.reduce((a, w) => Math.max(a, w), 0);
      const year = B.length >= 100 && hi - lo >= 300 * 864e5;
      if ((year || (B.length > 1 ? hi - lo : from - hi) >= 3e5 && W.filter(w => fits(from, w)).length >= .8 * B.length) && like(B) >= .8) out.push({ B, year, from, to: old[j - 1][0] });
    }
    return out;
  }
  const sampleAt = (but = '') => Object.keys(SMP).filter(a => a !== but).flatMap(a => bursts(a, recs(SMP[a][0]())).filter(b => b.B.length > 1).map(b => [a, b.from]));
  let smp = null, smpBack = null, smpAt = null;
  function sampleIn(app, rows, at = smpAt) {
    const L = recs(rows || SMP[app][0]()), ids = new Set(L.filter(r => /^smp/.test(r.id)).map(r => r.id)), spans = [];
    bursts(app, L).forEach(b => {
      if (!b.year && !(at ||= sampleAt(app)).some(([a, t]) => a !== app && Math.abs(t - b.from) < (b.B.length > 1 ? 6e4 : 2e4))) return;
      b.B.forEach(r => ids.add(r.id)); spans.push([b.from - 1000, b.to]);
    });
    // an id that isn't a record's own (a habit the sample made): marked, or made in the same moment
    const has = id => ids.has(id) || /^smp/.test(id) || spans.some(([a, b]) => made(String(id)) >= a && made(String(id)) <= b);
    return { ids, n: ids.size, own: L.length - ids.size, has };
  }
  const count = (n, [one, many]) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
  function sampled(o) { smp = o }
  const unsample = () => { const n = smp ? sampleIn(smp.app).n : 0; if (n) smpBack = smp.take(); return n };   // asked again (TODAY does until it hears back), the way back stays
  function sampleRow(more = '') {
    const x = smp && sampleIn(smp.app);
    return x?.n ? `<div><span><b>Sample data</b><small>${count(x.n, smp.what)} from the sample${x.own ? `; the ${x.own === 1 ? 'one' : x.own.toLocaleString('en-US')} you added stay${x.own === 1 ? 's' : ''}` : ''}.</small></span><span class="ui-set-btns">${more}<button type="button" class="btn" data-ui-unsample>Remove…</button></span></div>` : '';
  }
  addEventListener('message', e => {
    if (e.origin !== location.origin || !smp) return;
    if (e.data?.isx === 'unsample') { smpAt = Array.isArray(e.data.at) ? e.data.at : null; const n = unsample(); smpAt = null; e.source?.postMessage({ isx: 'unsampled', n }, location.origin) }
    else if (e.data?.isx === 'resample') { const back = smpBack; smpBack = null; back?.() }
  });
  document.addEventListener('click', e => {
    if (!smp || !e.target.closest?.('[data-ui-unsample]')) return;
    const x = sampleIn(smp.app), on = window.ISXSync?.state === 'ok';
    confirmSheet({ title: 'Remove the sample data?', body: `${count(x.n, smp.what)} from the sample ${x.n === 1 ? 'is' : 'are'} deleted${smp.also ? ', with ' + smp.also : ''}${on ? ', on your other devices too' : ''}. ${x.own ? `The ${count(x.own, smp.what)} you added ${x.own === 1 ? 'stays' : 'stay'}.` : "You haven't added anything of your own yet, so the app starts empty."}`, ok: 'Remove', danger: true })
      .then(ok => { if (!ok) return; smp.close?.(); unsample(); const back = smpBack; smpBack = null; if (back) undo('Sample data removed', back, { ms: 12000 }) });
  });

  /* ---------- appearance: Auto (the device's), Light or Dark ----------
     One choice for TODAY and every app on this device: they share an origin, so one localStorage key (isx.theme:
     'auto', 'light' or 'dark'; Auto is saved too, not removed, because db.js holds a removed key back from the other
     pages for a second). It puts data-theme on <html>, which ui.css reads; each page's head does the
     same before the first paint, so a page never flashes the device's appearance first. A change in one app (in
     TODAY's frames too) reaches the others through the storage event. The browser's bar colour (theme-color) follows.
     UI.appearance() is the row for a Settings sheet (.ui-set): it works on its own, with no UI.mount. */
  const THEME = 'isx.theme', THEMES = [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']];
  const themeGet = () => { try { const t = localStorage.getItem(THEME); return t === 'light' || t === 'dark' ? t : 'auto' } catch (e) { return 'auto' } };
  function themeApply(t = themeGet()) {
    const r = document.documentElement;
    if (t === 'auto') delete r.dataset.theme; else r.dataset.theme = t;
    document.querySelectorAll('meta[name=theme-color]').forEach(m => {
      if (m.dataset.uiMedia == null) m.dataset.uiMedia = m.getAttribute('media') || '';
      const own = m.dataset.uiMedia; if (!own) return;
      m.setAttribute('media', t === 'auto' ? own : own.includes(t) ? 'all' : 'not all');
    });
    document.querySelectorAll('[data-ui-theme]').forEach(b => { const on = b.dataset.uiTheme === t; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1 });
  }
  function theme(v) {
    if (v === undefined) return themeGet();
    if (v !== 'light' && v !== 'dark') v = 'auto';
    try { localStorage.setItem(THEME, v) } catch (e) { }
    themeApply(v); launchSoon(100);
    return v;
  }
  const appearance = () => {
    const t = themeGet();
    return `<div class="ui-theme"><span><b>Appearance</b><small>Auto follows the device. For TODAY and every app.</small></span><div class="ui-seg" role="radiogroup" aria-label="Appearance">${
      THEMES.map(([v, l]) => `<button type="button" role="radio" data-ui-theme="${v}" aria-checked="${v === t}" tabindex="${v === t ? 0 : -1}">${l}</button>`).join('')}</div></div>`;
  };
  themeApply();
  addEventListener('storage', e => { if (e.key === THEME || e.key === null) { themeApply(); launchSoon(100) } });
  document.addEventListener('click', e => { const b = e.target.closest?.('[data-ui-theme]'); if (b) theme(b.dataset.uiTheme) }, true);
  document.addEventListener('keydown', e => {
    const b = e.target.closest?.('[data-ui-theme]'), d = b && { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: -9, End: 9 }[e.key];
    if (!d) return;
    e.preventDefault();
    const all = [...b.parentElement.querySelectorAll('[data-ui-theme]')], i = Math.max(0, Math.min(all.length - 1, d === 9 ? 9 : d === -9 ? 0 : (all.indexOf(b) + d + all.length) % all.length));
    theme(all[i].dataset.uiTheme); all[i].focus();
  }, true);

  /* ---------- the session bar: a running session, put away ----------
     UI.runBar({label, text, open}) shows a bar at the bottom: a pulsing dot, the label (the session), text() (its clock,
     read every second) and an arrow up. A tap brings the session back: the bar goes and open() runs. UI.runBar(null)
     takes it away. One at a time. Apps show it when a swipe down (or Escape) on a running session's sheet puts it away
     (ARCHITECTURE.md, 2j); the session keeps running underneath. */
  let runEl = null, runT = 0;
  function runBar(o) {
    clearInterval(runT); runT = 0;
    if (!o) { if (runEl) { runEl.remove(); runEl = null; document.documentElement.classList.remove('ui-has-run') } return }
    if (!runEl) {
      runEl = document.createElement('button'); runEl.type = 'button'; runEl.className = 'ui-run';
      runEl.innerHTML = '<i aria-hidden="true"></i><b></b><span></span><em aria-hidden="true"></em>';
      document.body.appendChild(runEl); document.documentElement.classList.add('ui-has-run');
    }
    const b = runEl.querySelector('b'), t = runEl.querySelector('span');
    const paint = () => { let x = ''; try { x = String(o.text?.() ?? '') } catch (e) { } b.textContent = o.label || ''; t.textContent = x; runEl.setAttribute('aria-label', `${o.label}${x ? ', ' + x : ''}: back to the session`) };
    paint(); runT = setInterval(paint, 1000);
    runEl.onclick = () => { const f = o.open; runBar(null); try { f && f() } catch (e) { console.warn('UI.runBar', e) } };
  }

  /* ---------- 3D moments: Three.js, loaded only when one is on screen ----------
     UI.gl(canvas, setup, {ratio, fps}) gives a promise of a scene handle, or of null when there's no WebGL (an old phone,
     the release check's browser), the app has no three.module.min.js beside ui.js, or anything fails: the caller keeps
     its 2D version then, so a moment is always an extra (ARCHITECTURE.md, 2m). Three.js (r160, MIT) is imported from the
     folder ui.js came from, once per page, the first time a moment needs it; the app's service worker keeps it offline.
     setup(s) builds the scene with s.THREE into s.scene, sets s.camera and, as it needs:
       s.running() → keep drawing?   s.update(dt, t)   s.resize(w, h)   s.theme() (colours: s.rgb('--accent') → [r, g, b])
     One loop draws every handle, only while its canvas is on screen and the page is visible, and no faster than fps when
     that's given (ratio caps the pixel ratio: something soft can draw at half resolution). s.still is true under Reduce
     Motion: the moment draws a still frame and moves only when the person asks for it. s.draw() draws once, s.kick()
     wakes the loop after running() changes, s.dispose() frees the GPU (call it when the canvas leaves the page). */
  const glFrom = (document.currentScript && document.currentScript.src) || location.href;
  let glOK = null, glLib = null, glRaf = 0, glPrev = 0;
  const glAll = new Set();
  function glSupported() {
    if (glOK == null) try { const c = document.createElement('canvas'), x = c.getContext('webgl2') || c.getContext('webgl'); glOK = !!x; x?.getExtension('WEBGL_lose_context')?.loseContext() } catch (e) { glOK = false }
    return glOK;
  }
  // a palette token as sRGB numbers 0–1, the way the shaders take colours (ui.css writes them as #rrggbb or rgb())
  function glRgb(name, el = document.documentElement) {
    const v = getComputedStyle(el).getPropertyValue(name).trim();
    let m = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (m) { const h = m[1].length === 3 ? [...m[1]].map(c => c + c).join('') : m[1], n = parseInt(h, 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255] }
    m = v.match(/rgba?\(([^)]*)\)/i);
    if (m) { const p = m[1].split(/[\s,/]+/).map(parseFloat); return [p[0] / 255, p[1] / 255, p[2] / 255].map(x => x || 0) }
    return [0, 0, 0];
  }
  function glFrame(now) {
    glRaf = 0; const dt = Math.min(.05, (now - glPrev) / 1000 || .016); glPrev = now; let more = false;
    for (const s of glAll) {
      if (!s.on || document.hidden) continue;
      let go = false; try { go = s.running() } catch (e) { }
      if (!go) continue;
      more = true;
      if (s.fps && now - s.last < 1000 / s.fps - 3) continue;
      const step = s.fps ? Math.min(.1, (now - (s.last || now)) / 1000) : dt; s.last = now;
      try { s.update(step, now / 1000); s.draw() } catch (e) { console.warn('UI.gl', e); s.dispose() }
    }
    if (more) glRaf = requestAnimationFrame(glFrame);
  }
  const glKick = () => { if (!glRaf && glAll.size) { glPrev = performance.now(); glRaf = requestAnimationFrame(glFrame) } };
  const glTheme = () => glAll.forEach(s => { try { s.theme(); s.draw() } catch (e) { } });
  document.addEventListener('visibilitychange', glKick);
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', glTheme);
  new MutationObserver(glTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  function gl(canvas, setup, { ratio = 2, fps = 0 } = {}) {
    if (!canvas || typeof setup !== 'function' || !glSupported()) return Promise.resolve(null);
    glLib ??= import(new URL('three.module.min.js', glFrom).href);
    return glLib.then(THREE => {
      if (!canvas.isConnected) return null;
      let r; try { r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' }) } catch (e) { return null }
      r.setPixelRatio(Math.min(window.devicePixelRatio || 1, ratio)); r.setClearColor(0, 0);
      const s = { THREE, r, canvas, scene: new THREE.Scene(), camera: null, still: matchMedia('(prefers-reduced-motion: reduce)').matches, fps, last: 0, on: false,
        running: () => false, update() { }, resize() { }, theme() { }, rgb: n => glRgb(n, canvas), kick: glKick };
      s.draw = () => { if (s.camera) r.render(s.scene, s.camera) };
      const ro = new ResizeObserver(() => { const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return; r.setSize(w, h, false); try { s.resize(w, h); s.draw() } catch (e) { } });
      const io = new IntersectionObserver(e => { s.on = e[e.length - 1].isIntersecting; glKick() });
      s.dispose = () => { if (!glAll.delete(s)) return; ro.disconnect(); io.disconnect(); try { r.dispose(); r.forceContextLoss() } catch (e) { } };
      glAll.add(s);
      try { setup(s); s.theme() } catch (e) { console.warn('UI.gl', e); s.dispose(); return null }
      ro.observe(canvas); io.observe(canvas);
      return s;
    }).catch(() => { glLib = null; return null });
  }
  gl.ok = glSupported; gl.rgb = glRgb;
  const glMix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), glDark = s => { const b = s.rgb('--background'); return b[0] + b[1] + b[2] < 1.5 };
  const glCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* UI.orb(bub, {active}) — the breathing orb: a .bub breathing bubble (its .ball and .cue) gets a soft, lit sphere in
     the bubble's place, pale in light and deep in dark so the cue on it reads. Returns at once: h.level(scale, warm)
     each frame with the bubble's scale (.45 empty – 1 full) and, for a rest, how warm it is (1 just after the effort,
     cooling to 0); h.drop() when the view goes. active() says when it moves (a session under way, not paused). Under
     Reduce Motion the surface holds still and only the breath moves it, like the bubble. Without WebGL h does nothing
     and the bubble stays. MIND's sessions, TRAINING's rests and holds. */
  const ORBV = `uniform float uT; uniform float uAmp; varying vec3 vN; varying vec3 vV; varying float vZ;
vec3 m289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;} vec4 m289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 prm(vec4 x){return m289(((x*34.0)+1.0)*x);} vec4 tis(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float sn(vec3 v){ const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx); vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g;
  vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy); vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy; i=m289(i);
  vec4 p=prm(prm(prm(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  vec3 ns=0.142857142857*D.wyz-D.xzx; vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 a_=floor(j*ns.z); vec4 b_=floor(j-7.0*a_);
  vec4 x=a_*ns.x+ns.yyyy; vec4 y=b_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y); vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 nm=tis(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3))); p0*=nm.x; p1*=nm.y; p2*=nm.z; p3*=nm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3))); }
void main(){ vec3 p=position; float n=sn(p*.8+vec3(0.0,uT*.16,uT*.1)); float n2=sn(p*1.8-vec3(uT*.2));
  p+=normal*uAmp*(n*.92+n2*.08); vZ=n; vec4 mv=modelViewMatrix*vec4(p,1.0);
  vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }`;
  const ORBF = `uniform vec3 uA; uniform vec3 uB; uniform vec3 uRim; uniform vec3 uWA; uniform vec3 uWB; uniform float uW; varying vec3 vN; varying vec3 vV; varying float vZ;
void main(){ vec3 n=normalize(vN); float fr=pow(1.0-max(dot(n,normalize(vV)),0.0),2.2); float k=clamp(.5+.45*n.y+.35*vZ,0.0,1.0);
  vec3 c=mix(mix(uA,uB,k),mix(uWA,uWB,k),uW); c+=.08*max(dot(n,normalize(vec3(-.4,.7,.6))),0.0);
  gl_FragColor=vec4(mix(c,uRim,fr*.7),1.0); }`;
  const GLOWV = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }';
  const GLOWF = 'uniform vec3 uC; uniform float uK; varying vec2 vUv; void main(){ float r=length(vUv-.5)*2.0; gl_FragColor=vec4(uC,pow(max(1.0-r,0.0),2.2)*uK); }';
  function orb(bub, { active = () => true } = {}) {
    const h = { level() { }, drop() { } };
    if (!bub || !glSupported()) return h;
    bub.querySelectorAll('canvas.ui-orb').forEach(c => c.remove());
    const c = document.createElement('canvas'); c.className = 'ui-orb'; c.setAttribute('aria-hidden', 'true'); bub.insertBefore(c, bub.querySelector('.cue'));
    let s = null, dead = false, lv = .45, wm = 0;
    h.level = (v, w = 0) => { lv = v; wm = w; s?.kick() };
    h.drop = () => { dead = true; s?.dispose(); c.remove(); bub.classList.remove('ui-gl') };
    gl(c, s => {
      const T = s.THREE; let tm = 0;
      s.camera = new T.PerspectiveCamera(30, 1, .1, 20); s.camera.position.z = 4.15;
      const V3 = () => ({ value: new T.Vector3() }), u = { uT: { value: 0 }, uAmp: { value: .016 }, uA: V3(), uB: V3(), uRim: V3(), uWA: V3(), uWB: V3(), uW: { value: 0 } }, g = { uC: V3(), uK: { value: .2 } };
      const ball = new T.Mesh(new T.SphereGeometry(1, 96, 96), new T.ShaderMaterial({ uniforms: u, vertexShader: ORBV, fragmentShader: ORBF }));
      const glow = new T.Mesh(new T.PlaneGeometry(2.7, 2.7), new T.ShaderMaterial({ uniforms: g, transparent: true, depthWrite: false, vertexShader: GLOWV, fragmentShader: GLOWF }));
      glow.position.z = -1.5; s.scene.add(glow, ball);
      s.theme = () => { const bg = s.rgb('--background'), dk = glDark(s), acc = s.rgb('--accent'), inf = s.rgb('--info'), wn = s.rgb('--warning');
        u.uA.value.fromArray(glMix(acc, bg, dk ? .62 : .8)); u.uB.value.fromArray(glMix(inf, bg, dk ? .7 : .55)); u.uRim.value.fromArray(glMix(acc, bg, dk ? .15 : .35));
        u.uWA.value.fromArray(glMix(wn, bg, dk ? .62 : .8)); u.uWB.value.fromArray(glMix(wn, bg, dk ? .72 : .6));
        g.uC.value.fromArray(glMix(inf, bg, dk ? .4 : .2)); glow.material.blending = dk ? T.AdditiveBlending : T.NormalBlending; glow.material.needsUpdate = true };
      s.running = () => { try { return !!active() } catch (e) { return false } };
      s.update = dt => { if (!s.still) tm += dt; u.uT.value = tm; u.uW.value = wm; ball.scale.setScalar(lv); glow.scale.setScalar(.6 + lv * .5); g.uK.value = .16 + .3 * Math.max(0, (lv - .45) / .55) };
    }).then(x => { if (!x) return c.remove(); if (dead || !c.isConnected) { x.dispose(); return c.remove() } s = x; bub.classList.add('ui-gl'); s.update(0); s.draw(); s.kick() });
    return h;
  }

  /* UI.bloom(from) — light rises from what was just achieved, drifts up and fades in about two seconds: from each element
     in from (TODAY's rings), from across one element (a card, a button), or from the Today card when from is empty.
     Over a sheet when one is open (a sheet is above the page). Never under Reduce Motion or without WebGL: the moment
     keeps its toast, words and ticks there. TODAY when the last ring closes; in the apps, a real step done: an urge
     beaten, a workout saved, a lesson complete, the day's food on target, the pre-market checklist ready, a session saved. */
  function bloom(from) {
    if (glCalm() || !glSupported() || document.hidden) return;
    const els = (from == null ? [document.querySelector('.ui-hero')] : [].concat(from)).filter(e => e && e.getBoundingClientRect);
    const on = r => r.width && r.bottom > 0 && r.top < innerHeight;
    let rs = els.map(e => e.getBoundingClientRect()).filter(on);
    if (rs.length === 1 && rs[0].width > 120) { const r = rs[0], y = r.top + Math.min(r.height, 140) / 2; rs = [.1, .3, .5, .7, .9].map(f => ({ left: r.left + r.width * f - 12, top: y - 12, width: 24, height: 24 })) }
    if (!rs.length) rs = [.25, .5, .75].map(f => ({ left: innerWidth * f - 12, top: innerHeight * .35, width: 24, height: 24 }));
    const host = document.querySelector('dialog[open]:not(.ui-ghost)') || [...document.querySelectorAll('.modal:not(.hidden),.po:not(.hidden)')].pop() || document.body;
    const c = document.createElement('canvas'); c.className = 'ui-bloom'; c.setAttribute('aria-hidden', 'true'); host.append(c);
    let h = null; const end = () => { h?.dispose(); h = null; c.remove() }; setTimeout(end, 6000);
    const o = c.getBoundingClientRect();   // a sheet that's moving or transformed holds the canvas: count from where it really is
    gl(c, s => {
      const T = s.THREE, N = 300, m = new T.Matrix4(), q = new T.Quaternion(), v = new T.Vector3(), k = new T.Vector3(), col = new T.Color(), zero = new T.Matrix4().makeScale(0, 0, 0);
      const dots = new T.InstancedMesh(new T.SphereGeometry(1, 12, 8), new T.MeshBasicMaterial({ transparent: true }), N);
      dots.instanceMatrix.setUsage(T.DynamicDrawUsage); dots.frustumCulled = false; s.scene.add(dots);
      s.camera = new T.OrthographicCamera(0, 1, 0, -1, -10, 10);
      s.resize = (w, hh) => { s.camera.right = w; s.camera.bottom = -hh; s.camera.updateProjectionMatrix() };
      const cols = ['--success', '--accent', '--info', '--success', '--accent-text'].map(n => s.rgb(n)), P = [];
      for (let i = 0; i < N; i++) { const r = rs[i % rs.length], a = Math.random() * Math.PI * 2, sp = 70 + Math.random() * 320, rad = Math.min(r.width, 44) * .4;
        P.push({ x: r.left - o.left + r.width / 2 + Math.cos(a) * rad, y: r.top - o.top + r.height / 2 + Math.sin(a) * rad, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120, age: 0, life: 1.1 + Math.random() * 1.3, z: 1.6 + Math.random() * 3.4 });
        dots.setMatrixAt(i, zero); dots.setColorAt(i, col.setRGB(...cols[i % cols.length], T.SRGBColorSpace)) }
      s.theme = () => { dots.material.blending = glDark(s) ? T.AdditiveBlending : T.NormalBlending; dots.material.needsUpdate = true };
      let alive = true; s.running = () => alive;
      s.update = dt => { let any = false; const d = Math.exp(-2.4 * dt);
        P.forEach((p, i) => { p.age += dt; const f = p.age / p.life;
          if (f >= 1) return dots.setMatrixAt(i, zero);
          any = true; p.vx *= d; p.vy = p.vy * d - 70 * dt; p.x += p.vx * dt; p.y += p.vy * dt; const z = p.z * Math.pow(1 - f, 1.4) * Math.min(1, f / .08);
          dots.setMatrixAt(i, m.compose(v.set(p.x, -p.y, 0), q, k.set(z, z, z))) });
        dots.instanceMatrix.needsUpdate = true; if (!any) { alive = false; setTimeout(end, 0) } };
    }).then(s => { if (!s || !c.isConnected) { s?.dispose(); return c.remove() } h = s; s.kick() });
  }

  /* ---------- weekly review: one week of an app, read as a sheet (ARCHITECTURE.md 2p) ----------
     UI.weekReview({weeks, ws, build, onDay, first}) opens it, the same in every app (JOURNAL's has its own, in the same
     order). weeks: the days ('YYYY-MM-DD') that have anything; ws: the Monday of the week to open (else this week's, or
     the last); first: the day I started, when that isn't the first day with anything (REWIRE: the habit's start).
     build(ws) gives { week, context: html, days: [{k, n, v, bar, cls}], good, look: [html], more: [[heading, html]],
     questions: [text] }: the week in a sentence or two, against recent weeks, a row a day (what happened, the day's
     number, a bar 0–1, pos or neg), what went well, what to look at, the app's own patterns and questions for next
     week. < > between weeks, Copy, Done. A day row calls onDay(k) when given (the app shows that day). */
  const wrDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const wrAdd = (k, n) => { const d = new Date(k + 'T12:00:00'); d.setDate(d.getDate() + n); return wrDay(d) };
  const wrMon = k => { const d = new Date(k + 'T12:00:00'); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return wrDay(d) };
  let wrDlg = null, wrCfg = null;
  function wrText() {
    const d = wrDlg; if (!d) return '';
    return [d.querySelector('.ui-wr-t').textContent, ...[...d.querySelectorAll('.ui-wr-s')].map(x => [x.querySelector('h4').textContent.toUpperCase(),
      ...[...x.querySelectorAll(':scope>p,:scope>ul>li,:scope>ol>li,.ui-wr-d')].map(e => (e.matches('li') ? '- ' : '') + e.textContent.replace(/\s+/g, ' ').trim())].join('\n'))].join('\n\n');
  }
  function wrDraw(ws) {
    const { weeks, build, onDay } = wrCfg, i = weeks.indexOf(ws), R = build(ws) || {}, today = wrDay(new Date());
    const a = new Date(ws + 'T12:00:00'), b = new Date(wrAdd(ws, 6) + 'T12:00:00'), md = x => x.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const lab = `${md(a)} – ${a.getMonth() === b.getMonth() ? b.getDate() : md(b)}, ${b.getFullYear()}`;
    const sec = (h, body) => body ? `<section class="ui-wr-s"><h4>${esc(h)}</h4>${nobr(body)}</section>` : '';
    const list = (a, tag = 'ul') => a && a.length ? `<${tag}>${a.map(x => `<li>${x}</li>`).join('')}</${tag}>` : '';
    const days = (R.days || []).filter(x => x.k <= today && x.k >= wrCfg.first).map(x => {
      const dn = new Date(x.k + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }), bar = Math.max(0, Math.min(1, +x.bar || 0));
      const inner = `<span class="ui-wr-dn">${dn}</span><span class="ui-wr-dt">${x.n ? segs(String(x.n).split(' · ')) : '<em>Nothing logged</em>'}</span><span class="ui-wr-db">${bar ? `<i class="${esc(x.cls || '')}" style="width:${(bar * 100).toFixed(1)}%"></i>` : ''}</span><b class="${esc(x.cls || '')}">${x.v || ''}</b>`;
      return onDay ? `<button type="button" class="ui-wr-d" data-wr-day="${esc(x.k)}" aria-label="${esc(dn)}: ${esc(String(x.n || 'nothing logged').replace(/<[^>]+>/g, ''))}${x.v ? ', ' + esc(String(x.v).replace(/<[^>]+>/g, '')) : ''}. Show this day">${inner}</button>` : `<div class="ui-wr-d">${inner}</div>`;
    }).join('');
    wrDlg.innerHTML = `<div class="ui-wr-h rvh"><h3 class="ui-wr-t" id="ui-wr-t" tabindex="-1">${rvTitle('Weekly review', lab)}</h3>
      <button type="button" class="ui-btn ui-secondary" data-wr-go="${weeks[i - 1] || ''}" ${i > 0 ? '' : 'disabled'} aria-label="Previous week"><span>‹</span></button><button type="button" class="ui-btn ui-secondary" data-wr-go="${weeks[i + 1] || ''}" ${i < weeks.length - 1 ? '' : 'disabled'} aria-label="Next week"><span>›</span></button></div>
      <div class="ui-wr-b">${sec('The week', R.week ? `<p>${R.week}</p>` : '<p>Nothing logged this week.</p>')}${sec('In context', R.context ? `<p>${R.context}</p>` : '')}
      ${sec('Day by day', days ? `<div class="ui-wr-dl">${days}</div>${onDay ? '<p class="ui-wr-hint">Tap a day to see it in the app.</p>' : ''}` : '')}
      ${sec('What went well', list(R.good))}${sec('What to look at', list(R.look))}${(R.more || []).map(([h, b]) => sec(h, b)).join('')}${sec('Questions to answer', list(R.questions, 'ol'))}</div>
      <div class="ui-wr-a"><button type="button" class="ui-btn ui-secondary" data-wr="copy"><span>Copy</span></button><button type="button" class="ui-btn ui-primary" data-wr="done"><span>Done</span></button></div>`;
    wrDlg.scrollTop = 0; wrDlg.dataset.ws = ws;
  }
  function weekReview({ weeks = [], ws, build, onDay, onDone, first } = {}) {
    const D = weeks.filter(w => /^\d{4}-\d\d-\d\d$/.test(w)).sort();
    weeks = [...new Set(D.map(wrMon))].sort();
    if (!weeks.length || typeof build !== 'function') { toast('Nothing to review yet'); return }
    const cur = wrMon(wrDay(new Date()));
    ws = weeks.includes(ws) ? ws : weeks.includes(cur) ? cur : weeks.filter(w => w <= cur).at(-1) || weeks.at(-1);
    wrCfg = { weeks, build, onDay, onDone, first: first || D[0] };   // the days before it aren't "Nothing logged"
    if (!wrDlg) {
      wrDlg = document.createElement('dialog'); wrDlg.className = 'ui-wr'; wrDlg.setAttribute('aria-labelledby', 'ui-wr-t');
      wrDlg.addEventListener('click', e => {
        const g = e.target.closest('[data-wr-go]');
        if (g && g.dataset.wrGo) {   // the same arrow keeps the focus through the redraw (the title, when that way has no more)
          const lab = g.getAttribute('aria-label'); wrDraw(g.dataset.wrGo);
          const b = [...wrDlg.querySelectorAll('[data-wr-go]')].find(x => x.getAttribute('aria-label') === lab);
          (b && !b.disabled ? b : wrDlg.querySelector('.ui-wr-t')).focus({ preventScroll: true }); return;
        }
        const a = e.target.closest('[data-wr]');
        if (a && a.dataset.wr === 'done') { const w = wrDlg.dataset.ws; wrDlg.close(); try { wrCfg.onDone?.(w) } catch (x) { } return }
        if (a && a.dataset.wr === 'copy') { const t = wrText(); (navigator.clipboard?.writeText(t) || Promise.reject()).then(() => toast('Review copied'), () => toast('Copy failed: select the text instead')); return }
        const d = e.target.closest('[data-wr-day]'); if (d) { wrDlg.close(); try { wrCfg.onDay?.(d.dataset.wrDay) } catch (x) { } return }
        if (e.target === wrDlg) { const r = wrDlg.getBoundingClientRect(); if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) wrDlg.close() }
      });
      document.body.appendChild(wrDlg);
    }
    wrDraw(ws); if (!wrDlg.open) wrDlg.showModal();
    // the title takes the focus, not Done at the far end: Safari scrolls to whatever holds the focus a moment after the
    // sheet is up, whatever preventScroll says, and the review opened with its title and arrows out of sight
    wrDlg.querySelector('.ui-wr-t').focus({ preventScroll: true });
  }
  weekReview.mon = wrMon; weekReview.add = wrAdd; weekReview.day = wrDay;
  // how much of a week there is to judge. left(ws): its days still to come, 0 once it's Sunday; a week that isn't over is
  // told as it stands, not as short of a goal. counted(ws, first): its days so far, from the day the app was first used
  // (the first weekend's review listed Monday to Thursday, before there was anything to miss). missed(ws, first, has):
  // those of them before today with nothing in them: today isn't missed until it's over
  weekReview.left = ws => { const t = wrDay(new Date()); let n = 0; for (let i = 0; i < 7; i++) if (wrAdd(ws, i) > t) n++; return n };
  weekReview.counted = (ws, first) => [0, 1, 2, 3, 4, 5, 6].map(i => wrAdd(ws, i)).filter(k => k <= wrDay(new Date()) && (!first || k >= first));
  weekReview.missed = (ws, first, has) => weekReview.counted(ws, first).filter(k => k < wrDay(new Date()) && !has(k));
  // what there is to compare a week with. prior(ws, first): up to 8 weeks before it, an empty one included (two weeks off
  // were left out of "over my last 8 weeks"). The week I started in isn't one when I started after its Monday: three days
  // counted as a week made every week after it read as more than usual, for two months. usual(pw): enough of them to say
  // "my usual week" (from one, the week before was "usual"). begun(ws, first, pw): what to say with none, or nothing in them
  weekReview.prior = (ws, first) => { const o = []; for (let w = wrAdd(ws, -7); first && w >= first && o.length < 8; w = wrAdd(w, -7)) o.unshift(w); return o };
  weekReview.usual = pw => pw.length >= 3;
  weekReview.begun = (ws, first, pw = []) => {
    const n = weekReview.left(ws), t = wrDay(new Date());
    if (pw.length) return `Nothing logged ${pw.length > 1 ? `in the ${pw.length} weeks before` : 'the week before'}.`;
    if (first > ws) return `My first week: I started ${first === t ? 'today' : 'on ' + weekReview.t.wd(first)}.`;
    return `My first ${first < ws ? 'full ' : ''}week, ${n ? `with ${weekReview.t.pl(n, 'day')} left` : 'so there\'s nothing to compare it with yet'}.`;
  };
  // the words every review uses, so the seven read alike: "3 sessions", "1,240", "2h 5m", an average, "Tuesday",
  // "Monday, Tuesday and Friday", "+0.8"
  const wrN = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
  weekReview.t = {
    pl: (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`, n0: v => wrN.format(Math.round(v || 0)),
    hm: m => { m = Math.round(m || 0); return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m} min` },
    avg: a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null,
    wd: k => new Date(k + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' }),
    and: a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1),
    sg: (v, d = 1) => { const a = Math.abs(v).toFixed(d); return (+a === 0 ? '' : v < 0 ? '−' : '+') + a }
  };

  /* ---------- updates: a new version takes over on the first reopen ----------
     Each app's service worker installs a new version as soon as the browser sees it and takes over the open page
     (skipWaiting, clients.claim), but the page keeps running the version it loaded, so an update used to take two
     launches. When the new version takes over (controllerchange), the page reloads into it if nothing would be lost:
     no sheet open, no field in use, no session on the bar, here or in a frame inside it (TODAY's apps), and within 30 s
     of the page being shown, so it never reloads under you mid-task. Otherwise a pill offers it ("Updated · tap to
     reload"), and the next time the app comes back it reloads by itself if it can. Coming back to the app (iOS keeps it
     in memory, so that is often what reopening it is) checks for a new version, at most once a minute. A page that had
     no service worker yet (the first visit) doesn't reload when one takes it over. */
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller;
    let shown = Date.now(), pend = false, checked = Date.now(), pill = null;
    const busyIn = doc => { try {
      const a = doc.activeElement;
      return !!(doc.querySelector('dialog[open],.modal:not(.hidden),.po:not(.hidden),.ui-run') || a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !a.readOnly && a.type !== 'button' || a?.isContentEditable)
        || [...doc.querySelectorAll('iframe')].some(f => { try { return f.contentDocument && busyIn(f.contentDocument) } catch (e) { return false } });
    } catch (e) { return true } };
    const offer = () => {
      if (pill || document.hidden) return;
      pill = document.createElement('button'); pill.type = 'button'; pill.className = 'ui-upd'; pill.textContent = 'Updated · tap to reload';
      pill.onclick = () => location.reload(); document.body.appendChild(pill);
    };
    const settle = () => { if (!pend || document.hidden) return; if (Date.now() - shown < 30000 && !busyIn(document)) location.reload(); else offer() };
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) { pend = true; settle() } });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      shown = Date.now();
      if (pend) return settle();
      if (Date.now() - checked > 60000) { checked = Date.now(); navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => { }) }
    });
  }

  /* ---------- UI.apart(A, B, z): whether two lists of numbers differ by more than chance ----------
     Any two halves of anything differ by something. 1 when A's average is higher than B's by more than z standard errors
     (what chance makes of that many numbers that vary that much), -1 when it's that much lower, 0 when they can't be told
     apart. z: 1 for the first of a list against the second, 2 for the worst of several, 2.5 where many pairs are looked at.
     TODAY's insights, JOURNAL's weak spots and quick re-entries, and every "best" and "strongest" (UI.lead) go by it. */
  function apart(A, B, z = 1) {
    if (A.length < 2 || B.length < 2) return 0;
    const avg = a => a.reduce((x, y) => x + y, 0) / a.length, all = A.concat(B), k = avg(all), d = avg(A) - avg(B);
    const se = Math.sqrt(all.reduce((x, y) => x + (y - k) ** 2, 0) / (all.length - 1) * (1 / A.length + 1 / B.length));
    return Math.abs(d) > z * se ? Math.sign(d) : 0;
  }

  /* ---------- UI.lead(list, value, count, min, each): which one may be called the best ----------
     The entry that leads a list (a breath type, a time of day, a part of the body), or null while nothing can be said:
     two of them need min entries behind them (3), the leader has to be ahead at the decimal that's shown, so a tie
     names nobody, and by more than chance (each(x) → the numbers behind it, for UI.apart), and nothing listed next to it
     may read higher from fewer entries, unless it's rare (under a tenth of the leader's). In the first weeks one session
     made a time of day "the best", and a card that said the urges were strongest in the legs listed the arms above them.
     value(x) → the number, or null; count(x) → what's behind it. */
  function lead(list, value, count, min = 3, each) {
    const r = x => Math.round(value(x) * 10), A = (list || []).filter(x => value(x) != null && count(x) > 0);
    const [a, b] = A.filter(x => count(x) >= min).sort((x, y) => value(y) - value(x));
    return b !== undefined && r(a) > r(b) && (!each || apart(each(a), each(b)) > 0) && !A.some(x => count(x) < min && value(x) > value(a) && count(x) * 10 >= count(a)) ? a : null;
  }

  /* ---------- UI.gauge(segs, label, o): the ring on the apps' stat cards ----------
     The segments run in order round the ring: [share 0–1, colour, filter, tooltip]. The colour is one of g r a b n v
     (accent, error, warning, info, secondary, success) or a class of the app's own (MIND's sg, sd, sr…). A segment
     with a filter ('key:value') is a button (o.attr, default data-a, set to 'xf') and dims while another value is
     picked (o.off(filter)). o.cap is a word or two under the number saying what the ring measures (this week, week
     goal, of target): a card's big number and its ring often count different things. A segment of 0 draws nothing: with round ends it was a dot at 12 o'clock that read as a
     value (Wins, Resist rate, Clean streak with nothing logged). o.tip is the whole ring's tooltip. Six apps each had
     their own copy of this (four alike, two drifted); this is the one now. */
  const GARC = 'M60 10a50 50 0 1 1 0 100a50 50 0 1 1 0-100', GCOL = { g: 'var(--accent)', r: 'var(--error)', a: 'var(--warning)', b: 'var(--info)', n: 'var(--secondary)', v: 'var(--success)' };
  function gauge(segs, label, o = {}) {
    let off = 0;
    const arcs = (Array.isArray(segs) ? segs : []).map(sg => {
      if (!sg) return '';
      const [v0, c, f, t] = sg, v = Math.min(+v0 || 0, 1 - off);
      if (!(v > 0)) return '';
      const col = GCOL[c], cls = [col ? '' : c, f ? 'pick' + (o.off && o.off(f) ? ' off' : '') : ''].filter(Boolean).join(' ');
      const a = `<path${cls ? ` class="${esc(cls)}"` : ''} d="${GARC}"${col ? ` style="stroke:${col}"` : ''} pathLength="100" stroke-dasharray="${(v * 100).toFixed(2)} 100" stroke-dashoffset="${(-off * 100).toFixed(2)}"${f ? ` ${o.attr || 'data-a'}="xf" data-v="${esc(f)}"` : ''}>${t ? `<title>${esc(t)}</title>` : ''}</path>`;
      off += v; return a;
    }).join('');
    return `<svg class="gauge" viewBox="0 0 120 120">${o.tip ? `<title>${esc(o.tip)}</title>` : ''}<path class="s0" d="${GARC}" style="stroke:var(--track)"/>${arcs}<text x="60" y="${o.cap ? 63 : 68}" text-anchor="middle"${String(label).length > 6 ? ' class="sm"' : ''}>${label}</text>${o.cap ? `<text class="gc" x="60" y="84" text-anchor="middle">${esc(o.cap)}</text>` : ''}</svg>`;
  }

  /* the header's primary button and the hero's often do the same thing (MIND's ▶ Start and ▶ Start session, REWIRE's
     Urge): two filled buttons for one action on the first screen. While the hero's is on screen the header's steps
     aside (html.ui-hero-cta, ui.css); scrolled past it, the header's is back. Only when both carry the same action
     (NUTRITION's header cooks, its hero logs a food: both stay), or a button near the top says it's the header's twin
     (data-twin="cook": NUTRITION's Up next Cook, for the bowl it suggests). Every redraw re-checks which button to watch. */
  (function heroCta() {
    if (!('IntersectionObserver' in window) || !('MutationObserver' in window)) return;
    const root = document.documentElement, key = b => b ? (b.dataset.a || b.dataset.act || '') : '';
    let seen = null, io = null, raf = 0;
    const check = () => {
      raf = 0;
      const h = document.querySelector('.ui-hero .ui-actions .ui-primary'), top = document.querySelector('header.top .acts > :is(.pri,.go)');
      const k = key(top), twin = k && document.querySelector(`#top [data-twin="${CSS.escape(k)}"]`);
      const pair = top && k ? (h && key(h) === k ? h : twin) : null;
      if (pair === seen) return;
      seen = pair; if (io) io.disconnect(); io = null; root.classList.remove('ui-hero-cta');
      if (!pair) return;
      io = new IntersectionObserver(([e]) => root.classList.toggle('ui-hero-cta', e.isIntersecting));
      io.observe(pair);
    };
    new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(check); }).observe(root, { childList: true, subtree: true });
  })();

  /* UI.firstRun(on): an app with nothing in it yet. Its filters (.bar) step aside (html.ui-first, ui.css) and the app
     draws only its welcome card and what helps to start: an empty app was 5 to 7 screens of 0, 0% and "—", with the
     filters above the one card that says what to do. */
  function firstRun(on) { document.documentElement.classList.toggle('ui-first', !!on); }

  window.UI = { haptic, apart, firstRun, gauge, planner, replan, planOf, planSig, hero, filter, segs, dots, nobr, rvTitle, openAt, tm, timeline, animate, paint, held, keepFocus, esc, status, meter, week, button, card, segmented, rating, choiceList, stepper, emptyState, skeleton, toast, confirm: confirmSheet, ask, undo, mount, runBar, theme, appearance, checkins, gl, orb, bloom, upNext, planArt, weekReview, lead, readout, market, sampleIn, sampleAt, sampled, sampleRow, keys, version: '1.22.0' };
})();
