# ISIONXXX architecture

Seven static, single-file PWAs on one origin (`giovanij933.github.io`). No server, no build step:
each repo is served as-is by GitHub Pages.

```
giovanij933.github.io
├── /ISIONXXX/        shell: tab bar + TODAY, hosts the apps in iframes
├── /MEDITATE/        MIND        ─┐
├── /TRAINING/        TRAINING     │  each one also works on its own
├── /nutrition/       NUTRITION    │  (installable, offline)
├── /data-analytics/  LEARN        │
├── /JOURNAL/         JOURNAL      │
└── /rewire/          REWIRE      ─┘

         ┌──────── one origin = one IndexedDB database + one localStorage ──────────┐
 shell   │ TODAY reads every app's keys (read-only, memoized by raw string)         │
 iframes │ each app reads/writes only its own keys; 'storage' events keep frames    │
         │ in step; db.js keeps every key in IndexedDB (localStorage holds a copy   │
         │ while it fits); sync.js mirrors each app's keys to one encrypted gist    │
         └─────────────────────────────────────────────────────────────────────────┘
```

## Layers

| Layer | File | Owns |
|---|---|---|
| App | `index.html` (one per repo) | its data model, `render()`, its own dialogs |
| UI kit | `ui.js` + `ui.css` | stateless components, `UI.paint`, `UI.animate`, dialog motion, swipe to dismiss |
| Database | `db.js` | where data lives: IndexedDB, with a localStorage copy while it fits; routes `localStorage.getItem/setItem/removeItem`; starts the app's script once its data can be read |
| Data | `sync.js` | the `localStorage` write path (`Storage.prototype.setItem`), the storage budget, gist sync |
| Offline | `sw.js` | precache + revalidate, one cache name per app (`isx-<app>-vN`) |
| 3D | `three.module.min.js` (each app's own copy) | Three.js r160 (MIT), as published; loaded by `UI.gl` only when a moment is on screen |

`ui.js`, `ui.css`, `sync.js` and `db.js` are **shared files**: byte-identical in all seven repos and copied there on every
change. A copy that drifts is a bug.

## Contracts

**Storage keys.** An app writes only its own keys, which it lists in `<script src="sync.js" data-keys="…">`.

| App | Keys |
|---|---|
| MIND | `isx.mind.v1` |
| TRAINING | `isx.training.v1` |
| NUTRITION | `nj.meals.v1` `nj.settings.v1` (`nj.daily.v1` and `nj.mealnut.v1` local only) |
| LEARN | `xl.progress.v1` `xl.events.v1` `xl.sessions.v1` `xl.drafts.v1` `xl.settings.v1` `xl.videos.v1` |
| JOURNAL | `isx.journal.v1` (local only: a trade's pictures, in their own IndexedDB database `isx.journal.pics`, 2dd; `isx.journal.acct`, the account picked, 2nn) |
| REWIRE | `isx.rewire.v1` |
| Shell | `isx.checkin.v1` (also read by the apps: `log`, the check-ins; `outs`, the check-outs, is TODAY's own; read only through `UI.checkins()`, 2q) |

Every app also writes `isx.plan.<app>` (local only, never synced) through `UI.planner` in ui.js: the session its START
would begin next, with a signature of the keys it was built from and the day, for TODAY's plan card.

Two readers look across apps, read-only:
- the shell's TODAY reads every app's keys and plan records;
- LEARN turns every app's log into the tables its lessons run on (trades, workouts, mind, meals, habits, checkins,
  study). NUTRITION writes `nj.mealnut.v1` (each meal with its nutrients worked out) for LEARN, because bowl
  nutrition can't be worked out outside NUTRITION.

Records with a string `id` merge one by one during sync; deletes travel as tombstones (`isx.sync.del.<key>`). Any
other value merges three ways against the last synced copy (who changed it wins; both did: this device). With no last
synced copy (a device joining, or a key it never synced) the gist's value wins: an app writes its empty state before
its first sync, and that state used to beat the gist, so a device joining wiped REWIRE's good habits (and any
setting it held a default for) on every device, which left habits naming swaps that no longer existed ("Pick a
swap"). Records made on a device before it joined still merge in. `sync.test.js` syncs devices through a gist faked
in the test: Sample data replacing your own habit everywhere, a device joining keeping the gist's good habits, and a
device joining keeping what it logged before.

Each key is two files in the gist: `<key>.enc`, its whole value and its tombstones, and, from February 2027,
`<key>.since`, what has changed since that one was written (2ww). Each is `{v, n, iv, ct}`, encrypted (AES-GCM). `v`
is how it was written: 1 plain, 2 packed with gzip first, 3 packed and in two files. A page that meets a higher one
says another device has a newer version. `n` says whose uploads are in it: each device's random name and the time of
its last one. A `.since` also names the whole copy it belongs to (`of`, that one's `iv`).

**Messages.** These are same-origin `postMessage` messages; anything else is ignored.
- shell → app: `{isx:'do', act}`. `act` is one of the app's quick actions (`go`, `add`, `quick`, …).
- shell → app: `{isx:'replan'}`. Rebuild the app's plan record now (ui.js handles it). TODAY sends it once per
  out-of-date signature to an app that's loaded; one that isn't is loaded in the background and rebuilds as it starts.
- app → shell: `{isx:'open', app, act}`. Opens another app's tab, optionally running an action.

**Events.**
- `isx-sync`: sent on window when a sync changed data, for pages with `data-noreload`.
- `isx-storage`: sent on window when a write did not fit, or when storage passes the warning level. `detail`:
  `{used, budget, ratio, failed, key}`.
- `ui-change`: sent by `UI.mount` controls.

## Decisions

**1. The storage budget is a shared, system-level resource.**
All seven apps share one origin's `localStorage`, which is about 5 M characters on Safari and Chrome. The sample
data alone uses about 2.6 M. A write that does not fit throws `QuotaExceededError`. Before this change, MIND,
TRAINING, JOURNAL and REWIRE showed a toast, and NUTRITION and LEARN threw from the middle of a click handler, so
the click seemed to do nothing and the change was lost.

The fix is to handle it at the one write path every app already goes through. `sync.js` wraps
`Storage.prototype.setItem`, so that wrapper now:
- measures usage;
- on a failed write, sends `isx-storage` and shows one clear, shared warning naming the biggest app. It still
  rethrows, so an app's own `catch` keeps working;
- sends a warning at 80% of the budget, which the shell's TODAY turns into a notice with the per-app breakdown.

The device limit is learned. A failed write stores the size that failed, capped at the 5 M default, so one huge
import can't push the warnings past the real limit. A later write that fits beyond the learned value proves it
wrong, and it is dropped; a device that really has less room learns it again on its next failed write. The banner
only speaks for the app's own data keys; a background cache that fails raises the event without a banner.

Apps also wrap their own `save()`, so a full disk never aborts a click handler half way.

*Later:* app data moved to IndexedDB (decision 1b), so the warning above now only appears on a browser without one.

*Later still:* TODAY's 80% notice went on measuring localStorage, which by then only held copies. On a phone it said
"Storage 84% full: when it fills up, new entries can't be saved" and named NUTRITION, TRAINING and JOURNAL. A year of
data in every app is about 1 M characters (0.95 M, measured with every app's sample), and those three were 0.6 M of
the 4.2 M there: the rest was data the notice left out (it skipped Sync and anything that isn't an app's). Nothing
was at risk: past the copy, a key lives in the database alone and saves as before. So the notice now measures what
can fill up. With the database, that is the room the browser gives the site (`navigator.storage.estimate()`, about
1 GB in Chrome, where a year of data in every app is about 2 MB). Without one, it is localStorage, as before, and the
notice names the biggest groups whatever they are: an app, Sync's own records, or "other data on this site".
`db.test.js` checks all three cases.

**1b. Every app's data lives in IndexedDB; localStorage keeps a copy while it fits.**
IndexedDB is the browser's database for a site, with room for hundreds of MB. But every app reads its state
synchronously at start-up, and IndexedDB only answers asynchronously. `db.js` (shared, loaded first) bridges the two
without touching the apps' storage code:
- It routes `localStorage.getItem/setItem/removeItem`. Every write goes to the localStorage copy at once and to the
  database a moment later. Reads come from the copy, which is instant. The copy also protects a change made just
  before the page closes, and keeps an app that hasn't updated yet working on the same data.
- On open it compares the two. A copy that differs from the database was written by such an app, or after a database
  write was cut short, so it is taken in. A key missing from the copy was deleted that way.
- A key that doesn't fit in localStorage any more lives in the database alone. It is listed in `isx.db.only`, kept in
  both stores so a lost list can't make it look deleted. Its copy is removed, and the save succeeds instead of
  failing. On the next open the app's script, marked `<script type="isx/app">`, waits the few ms it takes to read it
  back. `ui.js` keeps the page hidden until it has run. Other tabs hear about such keys over a `BroadcastChannel`.
  A tab that sees the copy vanish keeps reading the old value until the new one arrives, so data never reads as empty.
- Without IndexedDB everything stays in localStorage, as before. `sync.js` waits for the database before its first sync.
- `test/db.test.js` covers the migration, write-through, older apps, the overflow, other tabs and the fallback.

**2. No polling in the shared UI kit.**
`ui.js` remembered the position of open `.modal` boxes with a 250 ms `setInterval`, so their exit animation could
start from where they were. That interval ran forever in all seven documents, about 28 wakeups a second with the
shell open, mostly in hidden frames.

It is replaced by a `ResizeObserver` and a `MutationObserver`:
- A `ResizeObserver` watches only the boxes that are open.
- The `MutationObserver` watches only the `.modal` elements themselves, not every class change in the document.

The same work now happens only when something actually opens, resizes or closes.

The rect is measured at open, when the entrance animation ends (a transform doesn't trigger `ResizeObserver`), on
resize and on scroll.

Measured with the shell open, all 6 apps loaded and 10 s of idle time:

| | Before | After |
|---|---|---|
| Timer wakeups | 354 | 74 |
| CPU | 41 ms | 8–11 ms |

The 74 that remain are three cheap polls:
- the shell checks every 300 ms whether the visible app has a dialog open, to hide the tab bar;
- NUTRITION's cooking timers and LEARN's study clock each check a few times a second whether one is running.

Together they cost about 1 ms of CPU a second, and browsers throttle them in the background. Making them
event-driven would need a new frame → shell message covering every kind of dialog. They are left as they are on
purpose.

**2b. A tap redoes only what changed, and only what you can see.**
Each app draws its whole page from its data on every tap (one function, one HTML string). With a year of data that
page is 1,100–1,750 elements and 6,000–7,000 px tall, and a tap took 190–390 ms to show on a phone-sized screen with
the CPU 4x slower. Three things cost that time, and none of them was the app's idea of what to draw:

- **The page background.** The glow behind the cards was a gradient sized to the whole document, so it was a
  different picture whenever the page changed length. A card that changed height made the browser draw every pixel
  of the page again: 150–380 ms, even with no CPU throttling. The page is now one flat colour (2c), and the release
  check fails a background picture sized to the document, so the cost can't come back with a new one.
- **Replacing everything.** `root.innerHTML = html` rebuilt, restyled and laid out every card, most of them off
  screen and many of them unchanged. The apps now call `UI.paint(root, html)`, which leaves the same result but
  keeps a card whose HTML is what it was, replaces a changed card at once if it is on screen or within half a screen,
  and replaces the rest between the next frames, nearest first. Scrolling towards one replaces it at once. A card
  above the screen that comes out a different height doesn't move the page (Chrome holds it by itself; for Safari
  `ui.js` corrects the scroll position). Only charts replaced on screen draw in, and numbers count up only on screen.
- **Slow sums.** Date formatters built on every call (LEARN's year chart asked for ~350 a redraw), dates read twice
  per comparison while sorting a year of meals, and "is this entry in this week" worked out from scratch for every
  entry on every pass. Each is now done once.

`UI.paint` needs the same data to give the same HTML: `UI.hero` took a running number for an id, which made the
Today card look changed on every draw. It now takes it from the hero's key.

Measured at 390 px with a year of sample data and the CPU 4x slower, from the finger lifting to the next frame,
over the taps that redraw the page (range tiles, cross-filters, calendar, paging):

| | Average before | Average after | Slowest before | Slowest after |
|---|---|---|---|---|
| JOURNAL | 192 ms | 119 ms | 328 ms | 152 ms |
| MIND | 274 ms | 108 ms | 416 ms | 168 ms |
| TRAINING | 228 ms | 121 ms | 336 ms | 152 ms |
| NUTRITION | 202 ms | 94 ms | 344 ms | 112 ms |
| REWIRE | 390 ms | 146 ms | 544 ms | 216 ms |
| LEARN | 265 ms | 94 ms | 376 ms | 112 ms |

Opening a dialog is unchanged (80–160 ms): `showModal()` makes the browser restyle every element of the page to
mark it inert, which the apps can't avoid without giving up real dialogs.

**Saving a form.** A Save saves, closes its dialog and draws the page in one run of code. Closing a modal dialog makes
the browser restyle every element of the page again (it stops being inert), so the form stood still until that and the
draw were both done. The apps' `render()` now asks `UI.held` first: in the run of code that closed a dialog, the draw is
kept and made right after the next frame, the one that shows the form leaving (its exit copy slides away on a layer of
its own). The latest draw is the one made, a draw made normally drops one still waiting, and none waits more than a
second, or at all while the page is hidden. The exit copy also reads the form's background and scroll before it
closes: read after, they made the browser restyle the page there and then.

It is a trade, not a saving: the form answers sooner and the new entry lands later, while the form is still sliding
away (two frames do the work one did). Medians of 5 runs, as above, from the tap on Save:

| | Form leaves, before | after | Entry at the top, before | after |
|---|---|---|---|---|
| JOURNAL | 328 ms | 224 ms | 333 ms | 372 ms |
| MIND | 272 ms | 184 ms | 309 ms | 341 ms |
| TRAINING | 312 ms | 184 ms | 318 ms | 415 ms |
| REWIRE | 256 ms | 184 ms | 253 ms | 336 ms |

The first column is the tap's delay to the next frame, Chrome's measure of responsiveness (INP: 200 ms or less is
good). NUTRITION's and LEARN's forms are `.modal` boxes, not dialogs, so `UI.held` doesn't see them close and their Save
is as it was (NUTRITION 288 ms, 280 after).

JOURNAL's log drew the whole page again about 0.3 s after it opened, once the thumbnails it had asked for were loaded,
replacing a row under a finger included. The thumbnails now go into their rows as they load.

The pages themselves are the same: for 42–50 states of each app, at 390 and 1440 px, the HTML left by the old and
the new code is identical. The release check guards both halves (README, check 7).


**2c. One palette, in one place.**
Every colour in the seven apps, TODAY and the personal site comes from the tokens at the top of `ui.css`. No page
holds a colour of its own, so the palette changes in one file and every app follows.

- **The palette** is thirteen named colours: `--background`, `--surface`, `--border`, `--primary`, `--secondary`,
  `--text-primary`, `--text-secondary`, `--text-muted`, `--accent`, `--success`, `--error`, `--warning`, `--info`.
  Light is the palette as given. Dark is its counterpart and follows the device (`prefers-color-scheme`), because
  Apple's guidance is that every colour has a light and a dark form. With "Increase contrast" on
  (`prefers-contrast: more`), borders and secondary text get stronger.
- **Appearance: Auto, Light or Dark.** Every app's Settings has the row (`UI.appearance()`); Auto follows the device.
  It is one choice for TODAY, the six apps and the personal homepage on this device: they share an origin, so it is
  one localStorage key, `isx.theme` (`auto`, `light` or `dark`; per device, not synced). Light or Dark puts
  `data-theme` on `<html>`, and `ui.css` gives the dark colours to a dark device unless it says `light`, and to
  `data-theme="dark"` whatever the device: the same block twice, which the release check keeps identical. Each
  page's head sets `data-theme` in one line before the first paint, so a page set to Light or Dark never shows the
  device's appearance first; `ui.js` keeps it in step, moves the browser's bar colour (`theme-color`) with it, and
  hears a change made in another app, or in a frame inside TODAY, through the `storage` event. Auto is saved as
  `auto` rather than removed, because `db.js` holds a removed key back from the other pages for a second. The launch
  image (2e) is drawn in the page's own background, so it follows the choice too.
- **Made from it**, in the same block: the `-text` form of each colour (below), `--text-on-fill` and
  `--accent-on-soft` (the secondary gray and the accent's text a step stronger, for a gray fill and an accent tint),
  `-soft` tints and `-line` edges, `--raised` (a field or a cell inside a card), and the layers that float (`--float`,
  `--glass`, `--scrim`, shadows).
- **How they are used** follows Apple's Human Interface Guidelines on colour:
  - *One meaning each.* `--accent` is what you can tap and what is selected: never plain text, never a heading.
    `--success`, `--error`, `--warning` and `--info` are status only. Headings and figures are text colours. A
    chart's main series is the accent; a second series is `--info`; kinds that are neither good nor bad (macros,
    tracks, proteins) take the accent, `--info`, `--secondary` and `--primary`, never green or red.
  - *Never colour alone.* A gain or a loss carries its sign, a status its word or shape, today's date an underline.
  - *Readable.* Small coloured text uses the `-text` form: the palette's colour, darkened in light mode until it
    reaches 4.5:1 on a card. On a card the pure green is 2.0:1, the orange 1.9:1 and the light blue 1.7:1, so
    they are for fills, dots, bars and chart lines. `--text-muted` (3.3:1) is for placeholders, disabled text and
    marks (▾ ›) only; anything that must be read is `--text-secondary`, and on a gray fill (a sheet, the Today card's
    tiles, a status chip) that is a step darker: `ui.css` says so once, for all of them. `look.test.js` fails words in
    the muted gray, because three design rounds had brought them back (2aaa).
  - *Backgrounds stack*: `--background` is the page, `--surface` a card, `--raised` what sits inside a card.
- **In a chart drawn from script**, a colour reaches the SVG as a style (`style="fill:var(--accent)"`): an
  attribute (`fill="…"`) can't hold a token.
- **Glass** is for what floats over the page: the app header, TODAY's tab bar, menus, sheets and dialogs, toasts.
  On a phone (640 pt and narrower) the header has no bar: like iOS 26's own apps, its pieces float as separate glass
  pills (the app's name, the main button, ⋮, the sync dot; TODAY's name, date and sync dot). They, and TODAY's tab
  bar, are clear glass (`--glass-clear`: a 24% light or 30% dark tint over a 10 px blur), so what scrolls beneath shows
  through, as iOS 26's floating controls do; Increase Contrast makes them nearly opaque, Reduce Transparency solid. The
  page fades only a little as it slides under them (`.ui-edge`, which `ui.js` adds to every app and TODAY draws with its
  page): enough to settle the pills, not so much that they sit on a solid band. Wider screens keep the one rounded bar.
  All of it is clear glass: `--glass-clear` for the pills, the tab bar, menus, dropdowns, toasts and the session bar;
  `--glass-sheet` (80% light, 82% dark, a 24 px blur at lower saturation) for sheets, dialogs and popovers full of small
  text, so the page behind is a faint wash, not coloured smudges under the text. It was 40% and 45%: JOURNAL's daily
  review, a page of reading, showed the calendar's green and red through it as blots.
  It is modelled on the menus iOS draws itself: the page shows through, blurred (`--glass-filter`, 26 px) with its
  colours kept, under a light or dark tint (`--glass`; `--float` is the heavier tint for a sheet full of text), with
  a light across it (`--glass-sheen`) and a bright rim (`--glass-rim`, carried by the shadows). Cards (TODAY's and
  each app's Today card too) and the filters are the pills' glass: the same tint, sheen, rim and edge (`--g-card`,
  `--g-hi`), the filters capsules like the pills, over the plain page. That is the personal homepage's look, and every
  app matches it: on black, a dark card with a light across it and a bright edge; on the light page, a pale one.
  Nothing moves behind a card, so it has no blur of its own (`--g-blur: none`; a blurred layer per card would show
  nothing and cost a frame on a long page). The Today card's tiles and its day's list are the same glass inside it
  (`--g-in`); other things inside a card (cells, rows, fields) keep their own solid colour. Text on the glass is the
  palette's own (it was a step lighter while the backdrop showed through, and the pale green it gave money didn't
  match the rings' green). Reduce Transparency keeps them flat. (For a while the page had a living backdrop behind the cards, a colour wash and then a toroidal field: it was
  taken out, and the plain page is the look.)
  Reduce Transparency makes the glass solid; Increase Contrast makes it more opaque with a stronger edge. Text on
  glass is not checked by the release check's contrast audit (what is behind it moves); the stronger text tokens above
  were measured against screenshots instead. Headless Chromium's default renderer draws a large blur wrongly near an
  element's edges (text there stays sharp and only dims): screenshots of the glass are taken with
  `--use-angle=swiftshader --enable-unsafe-swiftshader`, which renders it as a phone does.
- **The mark** in every header is the icon's monogram drawn in `--primary` through its own shape (a CSS mask), so
  it is black on a light page and white on a dark one.
- **Guarded.** The release check fails a page, `sync.js` or the personal site if it holds a colour outside the
  palette (white and black excepted: the browser's own chrome, a candle's core, the stage behind a video).
- **The app icons** are the accent: a blue tile (`#2E90FF` to `#005FC8`, the accent at the middle) with the tab bar's
  glyph in white, and TODAY's with the monogram. Each glyph sits inside the middle 68% of the tile, so the 512 px icon
  also serves as Android's "maskable" icon, which is cropped to a circle of 80%. iOS takes `apple-touch-icon.png`
  (180 px, opaque) and has no dark form for a web app's icon.

**2d. The device's own font.**
Every app, TODAY and the personal site use the system font (`--ui-f` in `ui.css`): SF Pro on an iPhone or a Mac,
Segoe UI on Windows, Roboto on Android. Nothing is downloaded, so the first paint never waits for a font and the
apps need no font files offline. Code (LEARN's editor and code samples, any `code` or `pre`) uses the system
monospace (`--ui-mono`). The terminal details that suited the old monospace (the `>` before headings, the blinking
cursor after the app's name, `//` as a separator) are gone: a heading is just its words, and a separator is ` · `.
Nothing is set in capitals (2l), and text has no added tracking.

**2e. The launch screen is the app's first frame.**
An iPhone opens a home-screen web app on a launch image, and without one it shows a white screen: a flash in dark
mode. iOS uses an image only if it is the screen's exact size, takes it when the app is added to the home screen, and
keeps it. So `ui.js` draws it on the phone itself: in Safari on an iPhone or iPad (`navigator.standalone` false, a
touch screen, not inside TODAY's frames), a moment after the page loads, it fills a canvas the size of the screen in
the page's own background and adds it as `apple-touch-startup-image`, portrait and landscape. That covers every
iPhone and iPad, the ones still to come too, with no image files and no list of devices to keep up. It is plain, as
Apple's guidelines ask: the page then fades in over the same colour. Every page also says
`<meta name="color-scheme" content="light dark">`, so the browser knows the page is dark before `ui.css` arrives.
- **Light or dark is fixed when the app is added.** iOS keeps the launch image it took then (WebKit bug 259328): add
  the apps with the phone in the appearance it is usually in. Changing the image means removing the app from the
  home screen and adding it again. The installed app draws nothing.
- **Not testable here.** No headless browser shows a launch screen; the test checks the images each page offers (their
  size, colour and orientations, light and dark) and that the installed app, a frame and a Mac offer none.

**2f. The installed app is as tall as the page iOS gives it.**
TODAY is one full-screen box: the tab bar and every app's frame hang from its bottom. Installed on an iPhone, iOS 26
gets one of two heights wrong, depending on the status bar style. With the solid bar (this app's, `default`), the page
starts below the bar but `100vh` and `100lvh` are the whole screen (WebKit 316008): sized to them, the tab bar and the
bottom of every app sat 62 pt off the screen. With a see-through bar, the page is a bar short (WebKit 301108), a strip
under the tab bar. `min(100lvh, 100% + env(safe-area-inset-top))` is right in both, because the solid bar's safe-area
top is 0. Don't size to `screen.height` or branch on the safe-area top: both were tried, and both failed on the phone.
Headless Chromium can't reproduce these iOS heights: they were found with a size readout on TODAY (screen, page,
`vh`/`lvh`/`dvh`/`svh`, safe areas, the tab bar) shown on a real iPhone, removed once the fix held.

**2g. Every sheet swipes down.**
`ui.js` lets a swipe down from a sheet's top close it, as on iOS: every `<dialog>`, NUTRITION's and LEARN's `.modal > .box`
sheets, and the session sheets (`.ss`: MIND's, TRAINING's and REWIRE's, NUTRITION's cook mode) too. A swipe does
what Escape does, so an app's own rule decides: a running session goes down to the bar (2j), and one waiting to be
saved refuses the `cancel`: the sheet springs back with "Finish or discard this first". A form with something typed asks "Discard
your changes?" before it closes (a session sheet's fields are its sets, saved as they're logged, so it doesn't ask).
The toast is a popover, so it shows above an open sheet (a `<dialog>` sits above any z-index). `personal.test.js`
swipes TRAINING's plan, a running workout and NUTRITION's food form.

**2h. TODAY's plan shows each app's picture.**
Each app draws a picture beside its items (TRAINING's muscles, MIND's breath or attention, NUTRITION's macro ring,
LEARN's before → after table, JOURNAL's focus rule, or the day's or week's P&L beside a review that's due, REWIRE's
urge map), styled by its own CSS. TODAY has none of that CSS, so a plan row (`UI.planner`, saved as `isx.plan.<app>`)
can carry `art`: a small SVG in the plan-art classes, which TODAY colours from the palette (light and dark follow the
page). Fills: `pa-p` accent, `pa-s` light accent, `pa-n` track, `pa-c` cell grey, `pa-x` faded, `pa-a` accent tint,
`pa-i` info, `pa-g` secondary, `pa-e` error, `pa-w` success; an unclassed polygon is the body's grey. Strokes (with
`fill="none"` and their own widths): `pa-sp` accent, `pa-si`, `pa-sg`, `pa-st` track, `pa-se`, `pa-sw`, `pa-sk` text,
`pa-sm` secondary text, `pa-sb` border. Each app's map file converts its own picture with `toArt` (its class →
plan-art class). TODAY keeps only plain shapes (svg, g, polygon, path, circle, rect, line, with geometry attributes
and pa-* classes) before the picture goes in the page, so a plan can't put anything else there. `personal.test.js`
checks both.

**2i. An update takes over on the first reopen.**
Each service worker installs a new version as soon as the browser sees it, and takes over the open page (`skipWaiting`,
`clients.claim`), but the page keeps running the version it loaded, so an update used to need two launches. `ui.js`
reloads the page when the new version takes over (`controllerchange`), if nothing would be lost: no sheet open, no
field in use, no session on the bar (in the page or a frame inside it: TODAY's apps), and within 30 s of the page being
shown, so it never reloads mid-task. Otherwise a pill offers it ("Updated · tap to reload"), and the next return to the
app reloads by itself if it can. iOS keeps an installed app in memory, so reopening it is often a return, not a
launch: a return checks for a new version (`registration.update()`, at most once a minute). The first visit, which had
no service worker, doesn't reload when one takes over. `personal.test.js` serves TODAY a new version and checks both.

**2j. A running session goes down to a bar.**
A swipe down (or Escape) on a running session's sheet (MIND's session, TRAINING's workout, REWIRE's surf) puts it away
instead of refusing: the sheet closes and `UI.runBar` shows a bar at the bottom with the session and its clock, above
TODAY's tab bar inside the shell. A tap brings the session back where it was. The session runs on underneath (the
timers, the bells): MIND's bell at the end and the end of REWIRE's surf bring the sheet back to save it; TRAINING's rest
and hold timers chime but leave it on the bar, which says where the workout is. START (or the app's own button) also
brings it back. A session waiting to be saved still refuses (2g). The bar is centred with auto margins, not a
transform, because a pressed button's `:active` scale would replace the transform and move the bar from under the
finger. `personal.test.js` puts a workout on the bar and back; MIND and REWIRE are checked by hand.

**2k. TODAY shows what's under way, and can log in one tap.**
A plan row (2h) can also carry `run`: a session under way in the app (MIND's session, TRAINING's workout, REWIRE's surf),
with its start (`t0`), a set length to count down (`mins`) and `paused`, or `saved: false` once it's over and waiting to
be saved. TODAY shows it first, "Running", with its clock (filled in every second, not in the HTML, so a redraw with
nothing changed stays the same) and RETURN, which goes back into it, on the bar (2j) or not. Each app puts its run
key (`isx.<app>.run`) among the plan's sources and replans as the run is saved, so the row follows. A row can also name
its button (`btn`, a few plain words): NUTRITION's "Log it" logs the suggested meal in one tap (`eatnext`), with Undo
there. `personal.test.js` checks a session's row.

**2l. Liquid Glass: Apple's iOS 26 conventions, where the web can follow them.**
Apple's guidance (developer.apple.com, "Adopting Liquid Glass" and the HIG's Materials) asks for glass only on the
layer that floats over the content, flat content, and controls shaped like the hardware. The apps already had the first
two (2c's glass on the header pills, tab bar, menus, sheets, toasts, cards and filters). This adds the rest:
- **No capitals.** Headers are title-style and buttons and labels sentence case ("Save check-in", "Today's plan", the
  tab bar's "Mind"): Apple's section headers "no longer render entirely in capital letters". No rule sets
  `text-transform: uppercase` (the release check fails one), and no label is typed in capitals. What stays in capitals
  is what is written that way: acronyms (JSON, CSV, SQL, RPE, NSDR), contract codes (NQZ6), SQL and SAS keywords in
  LEARN's lessons, and an account name the person typed. The headers show only the ISIONXXX mark, as a round pill on
  phones; the app's name is still in the h1 for screen readers ("ISIONXXX MIND"), and the tab bar names the app. The
  homepage and the affirmation page show the mark alone too. The mark is the same 22 × 21 px in every header on a phone,
  centred in its pill, and the pills beside it (⋮ and the appearance switch) are 44 px circles in one line with it. Internal keys stay as they are and are shown in words: TRAINING's days (PUSH → "Push day"), the breath cues
  (INHALE → "Inhale"), REWIRE's app names (MIND → "Mind"). Card headers are 15 px semibold, a sheet's title 17 px.
- **Capsules.** A button that is a line of text, every `.ui-btn` and every main button (`.pri`, `.go`) is a capsule.
  The main action keeps the accent fill; the others take a soft grey fill (`--fill`, `--fill-2` on hover) with the
  text colour instead of an outline, so colour stays for what matters (Apple: "be judicious with your use of color in
  controls"). Buttons holding more than text (stat tiles, rings, calendar days, list rows) keep their own shapes.
- **Segmented pickers** (`UI.segmented`, the 1–5 ratings, Appearance) are a grey track with a raised thumb
  (`--thumb`), not an accent fill.
- **Sheets stay edge to edge** on a phone, rounded at the top only. iOS 26 insets its half sheets from the screen's
  edges with rounder corners; that was tried here and the flush sheet was preferred, so it stays. Desktop dialogs are
  28 px. Settings rows sit on the sheet itself, divided by lines: an inset group (iOS's own Settings) was tried, and
  its second grey on the sheet's own read as two shades.
- **On a wide screen a sheet opens in the middle**, 560 px wide (a confirm 400 px, the weekly review 680 px). NUTRITION's
  and LEARN's CSS starts with a reset that zeroes every margin (`*{margin:0}`), which also took `margin:auto` from
  `<dialog>`, the browser's own centring: their confirm, weekly review and `#gd` sheets opened in the top-left corner.
  Both put `dialog{margin:auto}` back right under the reset. TODAY's Settings is a confirm-type sheet (`.ui-cf`) made
  560 px, as the apps' Settings: at 400 px its rows scrolled sideways. The release check opens Settings, its red
  button's confirm and the Week sheet on every page, at 390 and 1440 px.
- **Each sheet is as big as what's in it.** A phone (640 px and under) has every sheet rise from the bottom, full width
  and at most the window less 24 px; a session fills the screen. On a tablet or a computer a sheet sits in the middle
  at its content's width: a confirm 400 px, Sync 460, a form, Settings, notes or a guide 560, JOURNAL's trade form 680
  (its two times, to the second, need about 290 px each: side by side at 680, one a line on a phone), a review 680
  (prose: a longer line reads worse, so a long review scrolls rather than widens), TODAY's insight 720 with its two
  sides next to each other (it was a 400 px confirm-type sheet, three screens long on a computer), Sleep 560, REWIRE's
  Habits 1040 from 1024 px wide with what you break beside what you build (two screens down at 560), LEARN's lessons
  and Rosetta 900, JOURNAL's picture 1080. A session is a 620 × 900 card where the window is 700 px wide and 600 px
  tall, else the whole screen: a phone on its side (390 px tall) had it in a 342 px card. NUTRITION's cook-along
  (`.box.ss`) asked for the whole phone screen, but ui.css's phone sheet (`html body .modal>.box`, more specific)
  capped it 24 px short; it says `max-height:none` at that weight now. A grid column of `1fr` doesn't shrink below its
  content: JOURNAL's Closed field and LEARN's Rosetta code ran past their sheets' edges, cut off. Their columns are
  `minmax(0,1fr)` and the code scrolls inside its own block. Measured by opening every sheet on all seven pages (70)
  at ten sizes, from a 360 × 740 phone to a 1920 × 1000 desktop, phones and iPads both ways up; the release check keeps
  the rules on each page's Settings, confirm, Week sheet and long sheets at 390 and 1440 px.
- **A session isn't a sheet.** MIND's, TRAINING's and REWIRE's sessions (`dialog.ss`) fill the screen on the page's own
  colour, not glass: through glass the page behind showed as a grey haze, and the pinned Pause and Finish sat on a band
  of the page colour above it. Content, not a layer over it, so flat (Apple's own rule).
- **Rounder corners, concentric:** a card 22 px, what sits in it 14, fields 12.
- **What the web can't do:** the lensing that bends light at the glass's edge needs a filter Safari doesn't run on
  `backdrop-filter`, so the glass stays blur, sheen and rim (2c). The tab bar hides on scroll rather than shrinking to
  the current tab (iOS 26's behaviour), by choice.

**2m. 3D moments: in every app, each an extra over the 2D page.**
Three.js gives the apps moments of motion with a meaning. Shared, in ui.js (there is no backdrop behind the page any
more: the page is plain, 2c):
- **`UI.orb`, the breathing orb**: a breathing bubble as a soft, lit sphere, breathing with the same pacer. MIND's
  sessions, and TRAINING's rests (warm just after the set, cooling to calm as the rest runs out) and stretch holds.
- **`UI.bloom`, light rising** from what was just done, for about two seconds, at a real step and never at a result:
  TODAY's last ring closing, an urge beaten (REWIRE), a workout saved (TRAINING), a lesson complete (LEARN), the day's
  food on target (NUTRITION), the pre-market checklist ready (JOURNAL; the process, never a trade's outcome), a
  session saved (MIND). Over a sheet when one is open.
- And one of its own: REWIRE's **urge wave**, the surf's circle as a small sea whose waves rise to a peak a third of
  the way in and ease off, with you riding the swell and the water lifting with each breath.

The rules:
- **Always an extra.** `UI.gl(canvas, setup)` gives a scene or `null`: no WebGL, no Three.js beside the app, or any
  failure, and the page simply stays as it was (the 2D bubble, the toast and the words). A moment is drawn
  on top of what's already there and never replaces it in the markup, so nothing depends on it.
- **Never a layer below the content inside a box that scrolls.** Safari on iPhone then drew only what overlapped the
  canvas and left the rest of TODAY's page empty under its first card (it happened to the old backdrop). TODAY's cards
  finish their fade on a timer alone, so they show even when a page isn't painting frames yet.
- **Cost.** Three.js is 671 KB (167 KB compressed), more than the four shared files together. Every app now carries
  `three.module.min.js` (an app's own copy, like the shared files, so each one still works alone) and precaches it;
  `UI.gl` imports it from beside ui.js the first time a moment needs it.
- **Battery.** One loop draws every moment, only while its canvas is on screen and the page visible. The orb and the
  wave draw only during a session (not while paused) and the bloom for about two seconds, so a page left open to read
  costs nothing. A moment's GPU context is freed when it leaves.
- **Reduce Motion.** The bloom doesn't play. The orb and the wave keep doing their job
  (they are the breath pacer, like the bubble) with their surfaces held still.
- **Colours** come from the palette at run time (`s.rgb('--accent')`), so they follow Appearance and dark mode, and
  the release check's no-colour-of-its-own rule (2a) holds. The orb is pale in light and deep in dark so the cue on it
  reads; the wave's far water fades out into the sheet behind it.

**2n. One layout in every app.** Each app's page runs in the same order, so a card is where you expect it whichever app
you open:

1. **Today**, the shared hero: four numbers (today, week, month, year), the one big button and today's entries.
2. **Up next** (`UI.upNext`): the session the app's Start would begin. It's the row TODAY's plan shows for that app,
   built from the same `UI.planner` builder, so the two always agree, and its button sends the same act TODAY does.
   A row can carry `here: {act, btn}` for what the button does inside the app where TODAY's act only leads to the
   row (REWIRE's danger-hour plan logs the swap). An app adds its own lines under the row: NUTRITION's Cook and Why
   this?, REWIRE's habits.
3. The filters.
4. Four numbers with gauges.
5. The calendar, and beside it what explains it (JOURNAL's Evaluation, MIND's Insights, TRAINING's split, NUTRITION's
   coverage, REWIRE's triggers, LEARN's skill report).
6. The main trend and a second chart.
7. Three breakdowns.
8. More, only where an app has it: JOURNAL's time and instrument cards, MIND's practice table, NUTRITION's week planner
   and body weight, LEARN's tracks.
9. The log. Up to 1000 px wide (a phone, a tablet held upright) each row is two lines (`table.ui-lg` in ui.css): what
   it was and its key figure (P&L, mood shift, change vs last time, kcal, what happened, result) with the row's
   buttons, then when and a short summary of the other columns. The table's header becomes a row of its columns' sort
   and filter buttons. Wider screens keep the full table.

The cards in each slot are the app's own: a trading calendar and a meal calendar can't be one card. What's shared is
the order, and Up next, which is one component.

**2o. Your week, at the weekend.** On Saturday and Sunday TODAY adds a card under today's plan: a row per app with a dot
for each day since Monday, its week's number and the change on the same days of last week, how many rings closed and
the best day. A dot is decided by the same function as that day's ring (`tMind(t)` and the rest, run for each day), so
the card and the rings can't disagree; a light dot is a TRAINING rest day or a REWIRE day without a slip but with good
habits left (its ring needs them all). JOURNAL's dots are its green and red trading days, and its row opens JOURNAL's
weekly review. A week is compared over the days it has so far, so a Saturday isn't held against last week's seven.

**2p. A weekly review in every app.** `UI.weekReview` is one sheet, in the order JOURNAL's weekly review set: the week,
in context (against up to 8 weeks before it, 2aaa), day by day (a row a day with its bar; a tap shows that day in the app), what went
well, what to look at, the app's own patterns, and questions for next week, with ‹ › between weeks, Copy and Done.
Each app gives it only its numbers: MIND minutes against the weekly goal, mood shift, practices and time of day;
TRAINING workouts against the goal, volume, new bests (an estimated 1RM above the best before the week) and the
split; NUTRITION calories and protein against the targets, days on target, fish meals and what was eaten most; REWIRE
clean days, slips, urges beaten, triggers and the busiest hour; LEARN study against the daily goal, lessons, first-try
accuracy and tracks. JOURNAL keeps its own, richer one (rules, max loss, morning and afternoon), and its Done marks the
week reviewed for its weekend plan. Every app opens its review from a Week button under its calendar and from act
`week`, which is what each row of TODAY's Your week sends.

**2q. Sleep: check out at night, check in on waking.** TODAY has one Sleep card, under the hero, that follows the
day. In the morning it asks how you slept (Check in); once you have, it shows last night: a ring against 8 h, bed to
wake, sleep quality and energy, and the last 7 nights as bars (7 h or more in colour) with the average and, after
three check-outs, the usual bedtime and how far it wanders. From 7 PM it adds Check out; checked out, it says since
when, with Still up (bedtime moves to now) and Undo.
The check-out and the check-in are full screens, dark whatever the appearance (a sheet on phones, so they swipe away):
- night: one tap on Check out saves the bedtime and opens it: the time, Good night, how the day went (Rough to Great,
  optional), Sleep well, and Not yet to take the check-out back;
- wake: a ring with the hours, the bedtime and wake time it comes from (tap either to change it), sleep quality, energy
  and weight from your last answers, and Start my day. After a check-out it opens by itself the first time TODAY
  shows that morning; without one, bedtime is your usual one, marked as a guess. A bedtime after the wake time isn't
  saved. Opened from a saved check-in it has Clear (with Undo).
A night is named by its evening (before 4 AM it is still last night), so a check-out at 12:40 AM counts for the night it
ends. The day's rating feeds TODAY's insights (how you rate days after 7+ h of sleep against shorter nights).
TODAY's own data is the check-ins, so TODAY has the apps' Settings sheet too, behind a ··· in its header (it opens the
sheet straight away: it is the only item): Appearance, Sync, the check-ins' Back up JSON and Restore (a restored
check-in replaces the same day's only if it was saved later, a check-out only fills a night that has none, so a restore
never loses anything newer here; it says so when nothing in the file is new), and Delete check-ins, which asks first ("Delete all
check-ins?", with how many) and then offers Undo. With sync on, the deletion reaches the other devices like any
deleted record, and an Undo brings them back there too. `checkin.test.js` covers both.
Everything that reads check-ins goes through `UI.checkins()` (ui.js): TODAY, Restore, and every app. It rebuilds each
record from the fields it can have, each of its own type (a real date; finite numbers in range; ratings whole 1-5; the
unit lb or kg; bed and wake only as a pair, at most 16 h apart), leaves out a check-in without its hours or a check-out
without its time, and keeps the later of a day stored twice. A backup is a file from anywhere: before this, Restore
stored its fields as they were and five apps wrote `sleep` into their HTML as it was, so a file could run script in
them. Reading never writes (a record that doesn't read is skipped, not deleted, so a mistake here can't delete data
and sync the deletion); `ship.js` flags any page that reads `isx.checkin.v1` itself.
`isx.checkin.v1` keeps its `log` of check-ins, now with `bed` and `wake` (`sleep` stays hours, to a tenth, for every app
that reads it), and adds `outs`: one record a night, `co-<night>`.
*Later:* five ways the sleep screens let you down, found by walking real nights on a set clock. (1) Good night left up
when the phone was put down was still there in the morning, over the check-in, until Sleep well was tapped: a sleep
screen from an earlier night or day now closes when TODAY shows again, and the morning's check-in opens as usual.
(2) A check-in more than 16 h after bedtime had no times at all ("Invalid Date" on both, "Check the times" on the
ring): Check in after about 3 PM without a check-out, Add in the evening, or 2:30 PM after a 10:30 PM check-out. The
wake time was always now; more than 12 h after bedtime it is your usual wake time that day (from your last 14
check-ins; 7 AM before there are any), marked as a guess like the bedtime, and failing that your last answers' hours
from bedtime. (3) At midnight the card moved to the new date: it said "No check-in this morning", and Add saved a
half-hour night for the coming morning, which then stood in for the real one. The card, its buttons, the night
screen's "done today" and the history now go by the night's day, like a check-out: until 4 AM it is still the evening.
(4) The wake screen is about 770 px tall, so on a phone in Safari (about 660 px with its bars) or an iPhone SE, Start
my day was below the fold. Under 800 px the ring is smaller and there is less air (it fits 390 × 664 whole), and the
button stays on screen on anything shorter. And (5) the screens had lost their night sky: the glass every sheet wears
(ui.css) carries an id through `:is(#isx-sd)`, which outranked `dialog.slp`, so in the light appearance they were white
glass under white text, hard to read (grey in the dark). Their background now carries `:not(#isx-sd)` too, and inside
them the dark appearance's colours are set whatever the page's (the ratings' numbers not picked were dark on the dark
track, and a weight typed was white on a white field). The full ring's glow sits on the ring's `<svg>`, not its circle,
where SVG's filter region cut it off in a square. `checkin.test.js` checks all five.

**2r. Premium: big confident figures, full rings, more air, fewer grey lines.** The sleep screens' look, in every
app and TODAY. Most of it is the last block of `ui.css`, so the seven stay identical:
- cards: 20 px inside, 26 px corners (`--g-r`), 14 px apart; a card's title 17 px semibold; its main figure 28 px bold
  and tight (24 px beside a ring on a phone of 360 px or less, so LEARN's "Practitioner" fits);
- the dials are full rings with round ends, 120 px, the figure 22 px bold in the middle (16 px when it is longer than
  6 characters, "1240 XP"). Each app's `gauge()` draws it from 12 o'clock, clockwise, with the same segments, picks
  and tooltips as the half-circle it replaces; on a phone the ring sits beside the figure, 104 px;
- the Today card: a 28 px title; the four tiles filled, without outlines, their figures sized to the tile once four
  sit in a row (a container query, so "122h 10m" is never cut off);
- legend markers and every `.dot` in a card are round; status chips are filled capsules (green, red or grey);
- TODAY: a 30 px greeting and a 40 px count, larger rings and labels, Next up a filled capsule, the plan's rows
  without lines between them and its buttons filled capsules, card titles 20 px.
The cost is length: a page is about 10-15% taller, so there is a little more to scroll.

**2s. Premium session sheets.** MIND's session, TRAINING's workout, REWIRE's surf (`dialog.ss`) and NUTRITION's cook
mode (`.box.ss`) take the same look, from one block at the end of `ui.css`; each app keeps its own layout:
- a 17 px semibold title, 15 px section heads, the live clock 64 px and thin;
- every list of choices is one rounded group with thin lines between rows (iOS Settings style), the picked row tinted,
  with a filled radio (a rounded box where you can pick several). Separate tiles with gaps were tried first: they pushed
  TRAINING's Log set under the bottom buttons, so the live workout is now as tall as before (Log set ends within 4 px
  of where it did);
- scales (1-10), chips and segmented bars are filled, without outlines; callouts ("Suggested", "Pre-filled") a tinted
  card;
- the bottom buttons are 54 px capsules at 17 px, 16 px with three, 14 px with four, where the main one takes its own
  full-width row; on one line while they fit (they may wrap on a 320 px phone). The footer's fade is short, and taller
  only when it shows a hint, so the hint never sits over the list;
- labels in sentence case: TRAINING's "Next ›" and "‹ Back", REWIRE's "Inhale" / "Exhale" (they were capitals).

**2t. Premium everyday sheets.** Every sheet that isn't a session takes the same language, from one more block at the
end of `ui.css`: the apps' forms, notes, Settings and reviews (`#dlg`; NUTRITION's and LEARN's `#mbox`) and TODAY's own
(`.ui-cf`). A 22 px bold title (19 px beside a review's arrows, 20 px on a prompt); 13 px captions over filled fields
48 px tall with no outline until focused (LEARN's code editor, `.ed`, keeps its own); Settings (`.ui-set`, everywhere) as
one rounded group with thin lines between rows and 15 px row titles; reviews led by 15 px section heads instead of rules
between them; and large buttons sharing the width along the bottom (a ghost such as Cancel keeps its own width, a status
line sits above them). Fields in a sheet can't be wider than it (REWIRE's habit rows ran 9 px off a 320 px phone).

**2u. Saved data is never markup.** All seven apps share one site, so a script that gets into any page can read every
app's data on the device, the sync passphrase and the GitHub token among it. Saved data reaches the pages from a
restored backup file, a sync pairing code someone hands you and the apps' own saves, and the pages build HTML from it.
So each app's loader makes every value what the app itself writes before anything is drawn (JOURNAL's `state`,
MIND's `norm`, TRAINING's `fix`, NUTRITION's `loadAll`, REWIRE's `clean`, LEARN's `tidy`, TODAY's `UI.checkins`): a
choice is one of its options (a trade's side Long or Short, NUTRITION's milk), an id keeps letters, digits, - and _, a
number is a number (or the default), a pinned video an 11-character YouTube id and a start in seconds; free text is
escaped where it's drawn (and 2v's policy refuses a script that gets in anyway). A restore runs the same loader as a start-up, and a synced copy reloads the page, so no
path skips it. `stored.test.js` plants a marker in every saved value and fails if one gets into a page. Found by it
and fixed: JOURNAL's side and ids (the weekly review ran a backup's script), NUTRITION's milk and fish target,
REWIRE's ids, goal, cost, target, urge level, amount and "via" app, LEARN's lesson counts and a pinned video's start
(it ran a handler on opening the lesson), and TRAINING's ids.

**2v. A Content Security Policy in every page.** 2u keeps saved data from becoming markup; this is the second lock, for
the day a check is missed. Every page (the six apps, TODAY, the personal homepage, the affirmation page, `ui.html`)
starts with a `<meta http-equiv="Content-Security-Policy">` before its first script: `script-src 'self'` plus the
SHA-256 of each inline script, `object-src 'none'` and `base-uri 'self'`. The browser then runs only the site's own
files and those exact inline scripts: an `onerror=` or a `<script>` that gets into a page, or a `javascript:` link, is
refused, so it can't read the sync passphrase or the token. An app's own code is an inline `type="isx/app"` script that
`db.js` re-inserts once the data is ready; the same text, so the same fingerprint, lets it run. LEARN adds its two
runtimes' CDN folders (sql.js 1.8.0, Pyodide 0.26.4) and `'wasm-unsafe-eval'` for their WebAssembly, and nothing
wider: not `'unsafe-inline'`, `'unsafe-eval'` or a whole host. Nothing else is restricted (styles, images, frames,
fetches), so the policy can only stop a script.
- **Editing an inline script changes its fingerprint**, and the page won't start until the policy has the new one:
  run `node test/csp.js --fix <the app's checkout>` after any edit to a page's own script (an app's code is one).
  `ship.js` fails on a stale, missing or loosened policy, and on any script the policy refuses during its runs; on
  main it waits for the other apps' merges first, as for drift. The iPhone lane checks the same in WebKit and that an
  injected handler, link and script are refused there.
- **Tests put axe in with `page.evaluate`**, not `addScriptTag`: an added inline script is refused like any other.

**2w. Sample data for every app, from TODAY.** TODAY's Settings has Sample data: one ask (it names the six apps, says
it replaces what's there, on your other devices too when sync is on, TODAY's sleep included), then each app loads
its own year of sample in its frame. The contract: TODAY sends `{isx:'sample'}` to each app's frame (opening it
quietly if it isn't yet, and again every 6 s until the app answers, since an app's code can start a moment after its
frame loads); the app loads its sample without asking again (TODAY has asked) and answers `{isx:'sampled'}`; TODAY
redraws once all six have, or after 40 s naming the ones that didn't ("reopen the app and try again"). An app that
hasn't answered 6 s after the first ask is most likely a frame still running the version from before an update (a
frame keeps the code it loaded, and the service worker serves the cached page first while it fetches the new one), so
its frame reloads once, which brings the new version in, and is asked again. Every app answers within about 1.5 s
here, so a working app is never reloaded. Once the apps have answered, TODAY makes its own (`ciSample`): a year of
check-ins and check-outs in place of the ones there, from a fixed seed (the same every time, only the dates move):
bed about 10:50 PM on a work night and near midnight at the weekend, up about 6:35 on a weekday and later at the
weekend; quality follows the hours, energy follows both and that day's trading in JOURNAL's sample (so the insights
and LEARN's dual-axis lesson see green days on high-energy mornings); how a day went follows the night before it; the
scale skipped some mornings, the weight drifting down in TRAINING's unit; most nights checked out, most of those
rated. Today's check-in is there from 5 AM on (2mm). LEARN's lessons quote figures for "the apps' data" that now
include these check-ins (rounded: the samples run a year back from today, so they move a little from one day to the
next). `checkin.test.js` loads all six from an empty phone, with LEARN already holding
progress (whose own button asks first); with JOURNAL's frame first on a version that doesn't answer (it reloads once
and loads); and with JOURNAL never answering (named in the toast after its one reload). With all six, TODAY's
year of sleep replaces the check-ins it had, every record reads back whole, and the Sleep card and insights use it.

**2x. The weekend's ring, Next up and the best day.** JOURNAL's ring on TODAY is the day's journal on a trading day
(the notes written; half way once trades are logged) and, at the weekend, the week's review: JOURNAL keeps a review by
its week's Monday (`reviews[ws]`), Saturday and Sunday share it, and it is the same thing JOURNAL's weekend plan row
asks for, so the ring and the row agree. The weekend now has six rings, not five. Next up does what that app's plan
row does whenever the row is the one to do (`planNx`, kept by `planHTML`, which now runs before the hero): its action
and its words, so the hero never offers Urge beside a row that says Pick a swap, or Today's notes on a Saturday whose
job is the weekly review. With no such row (the plan updating, or not in yet) it keeps the app's usual first action
(`QA`). Your week's best day is the highest share of rings closed, then the most closed (Monday's 5 of 5 beats
Friday's 4 of 4 with a rest day), then the later day. `checkin.test.js` covers all three.

**2y. REWIRE's danger hour says how it went.** REWIRE's plan (its Up next card and TODAY's row) is the danger hour and
the swap to have ready. Its rows are windows of the day: before the hour "Ready: Mind session instead of PMO", from
the hour before to its end "Now: …" (Start opens the swap), and from the hour after it to midnight how it went. A
row never says Ready or Now once the hour is handled: the swap done in it is "Beaten: Mind session instead of PMO";
once the hour is over, an urge beaten in it is "Beaten: urge surfed, no PMO" and no slip at all is "Got through it:
no PMO" (both done, as REWIRE's clean streak counts time without a logged slip); a slip in it is "Slipped at
10:20 PM · next time: Mind session", never done. Before, the done row kept "Ready: …", and an hour that went by with
nothing logged said "Ready: …" until midnight. On TODAY, a plan row that's done while REWIRE's ring isn't (good
habits left) says how many are left ("2 habits left") instead of "Not yet" beside "Done: Danger hour 10 PM".
REWIRE's sample breaks PMO, with a Mind session, a Study session and a Training session as its swaps: the good habits linked to
MIND, LEARN and TRAINING, so their samples tick them off. Its urges peak late at night (the danger hour, 10 PM,
mostly "Late night", whose usual swap is the Mind session). `checkin.test.js` walks the day: Ready, Now, through it, slipped, an urge beaten, the swap.

**2z. Sleep history.** The Sleep card's week strip (and its "History ›") opens one sheet with a Today / Week / Month /
Year switch (`slpHist`, `shBody`). Today is last night, or the last check-in, against your 30-night average, with how
the day before went from its check-out. Week and Month are the last 7 and 30 nights: a bar each on a 10 h scale (7 h
or more in the accent, a dashed line at 7 h, an empty slot for a night without a check-in) and a row each, newest
first (the first 7 shown, the rest under "All N nights"). Year is the last 12 months: a bar for each month's average
night and a row each. Every range shows the average night and the nights logged, the nights at 7 h or more with the
shortest and longest, the usual bedtime and wake time and how far they wander, sleep quality and energy (word and
average) and, with weights, the latest and the change over the range. The switch is a radio group (arrow keys move
it) and keeps its range while TODAY is open; Done gives focus back to the strip. Durations never break inside ("9 h
36 m" stays on one line). `checkin.test.js` checks each range's bars, rows and figures, the keys and the focus.

**2aa. REWIRE's Training session logs in TRAINING.** A good habit linked to MIND or LEARN is logged from REWIRE straight into
that app ("+ Done": minutes, mood). TRAINING's entries are exercises, so REWIRE's Training session "+ Done" opens TRAINING on
today's workout like last time (act `asplanned`): today's day of the cycle (`nextDay`, the one Start would begin) as you
did it on the last day that placed in it (`placeOf`), each exercise with its numbers. Log it saves those entries now,
the way a finished session does, so TRAINING, REWIRE's Training session (it reads TRAINING's log) and TODAY's Train ring all
count it; Start instead begins the full session. Start's own plan rotates to the exercises done least recently, often
new ones with no numbers yet, which is why the sheet repeats the last day of the kind. Trained today already, it says
so and logs nothing; that day never done, it offers Start only. `checkin.test.js` taps it from REWIRE through to TODAY. It was called "Workout" until it took the name of the
other two; a habit saved as "Workout" and linked to TRAINING's workouts is renamed once on load (`renameAll`, `lv` 3)
with its history: its ticks, the swaps logged with urges, the habits it replaces. The test seeds the old name.
REWIRE's log: its rows carry a name cell for the phone's first line (`.lm.lh`); wider screens hide it, or every value
sat one column right of its heading. On a phone the summary line also says the swap done with a beaten urge ("swap:
Study session") and the note, on its own line. A linked row (a session from MIND, LEARN or TRAINING) has an Open
button, and a day-level link (a workout) names the day's exercises. `checkin.test.js` checks both layouts.

**2bb. Rings, insights and lessons that say what's true.** NUTRITION's ring on TODAY closes on protein, within 5 g
of the target, the way NUTRITION's own Next meal says "protein done ✓"; until then it fills with the day's protein.
It used to close on the first meal, so "Done" sat next to "Closes the 12 g protein gap". The lifting insights (the
day after you hit protein, after 7+ h of sleep) weigh each exercise against its own usual volume (`liftRel`): raw
volume mostly says which workout it was, a leg day several times an arm day's, so they compared the plan's rotation
("56% lower the day after you hit protein"). LEARN's plan row gives the whole lesson title (it was cut at 28
characters, mid-phrase for 70 of the 96), and anything over 60 is cut at a word. LEARN's Tableau lessons quote
figures from the apps' data; `learn.test.js` loads every sample and works each one out again from LEARN's tables. The
samples run a year back from the day, so a figure that depends on the day (a contract's name, a third place) is said
as a pattern that holds on any day, and the rest are rounded.

**2cc. The UI audit's fixes.** A review of all seven apps on a phone (screenshots with sample data and empty, forms,
contrast, load times) found these, fixed at the source:
- *Save in reach.* On a phone the button row at the end of a form (`.fa2`, NUTRITION's and LEARN's `.mact`) is pinned to
  the sheet's bottom (`ui.css`): a trade's Save sat 1,160 px down an 874 px screen.
- *The tab bar reads.* It's on the sheets' denser glass with 10 px labels; over a scrolling page the clear glass left
  them at 2.3:1 (4.4:1 now, light), and a blue button behind showed through like a selection.
- *One ring.* `UI.gauge` replaces the six apps' copies of the stat cards' ring. A segment of 0 draws nothing (with round
  ends it was a dot that read as a value), and every ring says what it measures under its number (`o.cap`: this week,
  week goal, of target…), since a card's big number and its ring often count different things. TRAINING's Volume ring
  is this week as a share of last week's, with the change as text; LEARN's Accuracy and JOURNAL's Profit factor no
  longer repeat the big number in the ring.
- *One Start.* While the hero's primary button is on screen, the header's twin (the same action) steps aside
  (`html.ui-hero-cta`, set from `ui.js`).
- *Empty apps.* An app with nothing in it yet draws its welcome card and what helps to start, with the filters aside
  (`UI.firstRun`): it was 5 to 7 screens of zeros.
- *JOURNAL's New trade* opens with the cursor in Entry, in pairs that share a row, the carried-over costs folded into
  one line ("$20.00 a point · $5.00 fees") that opens when it needs something; the form fits a phone's screen.
- *Words and colours.* The line under the filters gives the dates (it repeated the filters); LEARN's study sessions
  "opened" lessons (the tile counts "done"); first-try accuracy is green when high, plain otherwise; REWIRE's month and
  year with a slip are plain, not red (97% of a year's urges beaten read red).
- *Type.* Text sits on whole-pixel steps, nothing under 10 px; chart labels land at 10 px or more on a phone. TODAY's
  column stops at 1,120 px on a wide screen.
`checkin.test.js` checks the trade form and an empty app; `ui.test.html` checks `UI.gauge` and `UI.firstRun`.
Seen on the phone after: the weekly review (`dialog.ui-wr`) sets its own side padding, since NUTRITION resets every
element's (it ran edge to edge, kcal and Done cut off); NUTRITION's review puts protein under what went well only when
the target was met on most logged days; its Up next with the targets met says so once, without a Why this? with
nothing to explain. NUTRITION's Today card's button is ▶ Cook, the header's main one, so the header's steps aside
while it's on screen and the first screen has one Cook (it was the header's ▶ Cook and the card's + Food, two filled
buttons; + Food is an everyday button now, in the ··· menu on a phone). It cooks the bowl Up next suggests, else the
day's plan bowl, so Up next has no Cook of its own. `ui.js` can still pair the header's button with one that names
itself its twin (`data-twin`), which nothing uses now. REWIRE's had the same two: the card's Urge and one in the row of
each habit to break under Up next, which with one habit started the same surf. The card's Urge asks which habit when
there are several, so a row has an Urge of its own only with two or more, a plain button that opens the form on its
habit. `checkin.test.js` loads every app's year of sample and finds one filled button on each first screen (TODAY's
is Check in until you have, then none: its Next up tile does the job).

**2dd. JOURNAL's trades can have pictures.** A trade can carry up to six pictures, a chart screenshot most often: from
the trade form's "+ Add picture" (a phone offers its photos and camera), a pasted screenshot or a dropped file. Each
is kept at most 1920 px on its longer side as a JPEG, with a 240 px thumbnail. They aren't kept with the trades, which
localStorage, sync and TODAY read whole (a picture is 100-400 KB, a year of trades a few hundred): they're in their
own IndexedDB database on the device (`isx.journal.pics`, store `p`, `{id, at, full, thumb}` as Blobs), and a trade
lists its pictures' ids (`t.pics`). The log's row shows the first one's thumbnail (with how many, if more); it opens
the picture sheet (`dialog.pvd`): the trade above the picture, ‹ › and ← → through several, a tap to see it at twice
the width, and Edit trade. Where the side's word wouldn't fit beside a picture (a phone under 390 px) it's the arrow
alone, rather than cut to "Lo…". Sync carries the trades, not the pictures, so on another device the sheet says the
picture is on the device it was added on. Back up JSON carries them (`pics`: id → `{full, thumb}` as data: URLs) and
Restore puts them back; Restore takes only JPEG, PNG or WebP data: URLs under 8 MB for a picture a restored trade
lists (an SVG can carry a script, 2u). Clear all deletes them; a picture no trade lists any more is deleted on the
next open, once it's a day old (a deleted trade's, after its Undo). The sample's last ten trading days have a chart of
each trade (one-minute bars, a 20-bar EMA, the entry and exit tagged, in the palette's colours for the appearance in
use, 2c), drawn on seeds of their own after the trades, so the trades and LEARN's figures from them don't move. They
come a moment after the trades: from TODAY, JOURNAL answers as soon as the trades are in, so a slow phone never looks
like an app that didn't answer (2w).

**2ee. JOURNAL's trades can be tagged with their mistakes.** A note says what happened, but notes can't be added up.
So a trade can carry up to eight mistakes (`t.mistakes`, e.g. Chased the entry, Moved the stop). The form offers the
ones I've made, most used first, then seven usual ones; a new one is typed, and Enter adds it as a ticked chip. The
**Mistakes** card adds the mistakes up from the trades in view: the net of the trades each one is on, the costliest
first, then the trades with no mistake against those with one. A mistake's figure is the net of its trades, not what
it cost against a better trade: Took profit early shows the winners it cut short as a gain. Each row is a cross-filter
like By instrument's (`mis:`). On a wide screen the card has a row to itself, its own rows in two columns on the
halves of the cards above. In the log a trade says how many it has, beside the word note on a wide screen and at the
end of its second line on a phone; its picture sheet names them. Trades had a setup too (`t.setup`, e.g. Opening range
breakout): a field in the form, a column in the log and a card, **By setup**. All three are gone. I trade one setup,
so the card's one row repeated the totals, and the log said the same on every trade (on a phone, that put most of them
on a third line). A setup already saved stays with its trade: editing the trade doesn't drop it, and Export CSV has a
`setup` column when a trade in it has one. Export CSV writes `mistakes` (joined with "; ") and Import reads them
(split on ; or |), and a `setup`, `strategy` or `playbook` column. Like every field, both are made what the app writes
when read (2u): text, spaces run together, 40 characters at most, a mistake once; anything else is dropped, and a
mistake is always shown as text. The sample's trades get their mistakes after they're made, on a seed of their own, so
the trades and LEARN's figures don't move: what the year's shape says, the spring's rule breaks and trades past the
third of the day, and profits taken early from fear.

**2ff. A premium pass over the whole suite.** A second review of every app on a phone, for what keeps it from feeling
finished. The fixes are mostly in the shared files (ui.css, ui.js, sync.js), so every app gets them:
- **Sync** (sync.js) is a sheet in the suite's language: a title and a status line with the cloud, filled fields, a
  segmented choice between "First device" and "I have a sync code", capsule buttons, sentence case. On a phone it is a
  bottom sheet. The header's mark is a cloud that says the state: a tick when synced, a pulse while syncing, a slash
  offline, an exclamation mark on an error, plain when sync is off.
  TODAY draws its header itself, so when it opens after another tab (from the homepage into JOURNAL, say), or waits for
  a slow database, sync.js finds no header as the page loads and leaves the cloud in the window's corner. TODAY's first
  draw takes it off the page there, and sync.js puts it in the header. Until then it stayed in the corner, on top of ⋮,
  and took its taps: Sync opened instead of Settings.
- **Haptics** (`UI.haptic(kind)`): a tick when a choice changes (segments, chips, tabs, switches, pressed filter rows)
  and on a main button; two for a delete (with Undo) and for a ring that closes; none on everyday buttons, so a tick
  means something. Android uses `navigator.vibrate`. An iPhone's Safari has no vibration API, but iOS 18 ticks when a
  switch control (`<input type=checkbox switch>`) flips, so a hidden one is flipped in the tap's own handler. A page no
  one has touched yet doesn't vibrate (Chrome refuses it), and at most one tick every 60 ms counts.
- **Sheets** rise from the screen's bottom edge as on iOS, and leave the same way when swiped down. The scrim fades in.
- **Logs:** a row opens its entry on a tap. Each row ends in one chevron (`.ui-open`, carrying the app's own action),
  and a tap anywhere else on the row is forwarded to it (ui.js). Edit and X are gone from the rows. Delete is a red row
  at the end of the entry's sheet (`.ui-del`, the app's `fdel`), still at once and with Undo. NUTRITION keeps its ⓘ,
  LEARN's Open became the chevron, and REWIRE's rows from other apps open that app.
- **Charts:** bars have round corners at the size they are drawn (the charts stretch their viewBox, so ui.js sets
  each bar's rx and ry for the drawn size), and the fill under a line fades to nothing below it (gradients drawn once
  per page, coloured from the palette).
- **The month bar and the pager:** the arrows are bare chevrons in the accent, the month a title, Today and Week text
  buttons, so the bar fits one line on a 360 px phone (the arrows keep a 44 px tap area). The pagers' arrows gained the
  names a screen reader reads.
- **A row's "i"** is round, and a tap on it shows its title in a toast (a phone never shows a title) instead of
  acting on the row it sits in.
- **Figures** use tabular digits, so columns line up and a changing number doesn't shift.
- And: JOURNAL's Mistakes rows are two lines (the name over its trade count, the net over its win rate), so nothing
  wraps on a phone; a long NUTRITION name ends in "…" beside its ring; a suggestion field gives Chrome's hidden
  arrow no room of its own, so "LIVE-6513891" fits half a phone's width; and TRAINING's Base, REWIRE's Save & open and
  LEARN's Start session lost their capitals (2l).

**2gg. A log reads as a timeline.** Every app's log is a page of 20 rows at a time ("Page 1 of 33", an arrow either
side), and each page reads like a feed (`F.list`, on the object `UI.filter` returns):
- **Days.** The newest rows come first, under a header for each day: "Today", "Yesterday", then "Mon, Dec 14" (with
  the year when it isn't this one). Beside it are the day's totals, from the app: JOURNAL's net P&L and trades,
  MEDITATE's minutes and sessions, TRAINING's exercises, volume and distance, NUTRITION's kcal and protein, REWIRE's
  good habits, urges beaten and slips, LEARN's share correct (none for a single attempt, whose row says it). A total
  counts all of that day's rows in the view, those on other pages too. Each day is its own `<tbody>`, headed by a
  `<th scope=rowgroup>` across the table, so a screen reader hears which day a row belongs to.
- **Rows under a day give their time alone** (`UI.tm`: "2:45 PM"), which makes the phone's summary line shorter.
  Sorted by any column but time, there are no days: one body, each row with its full date. Unsorted, the rows go by
  the time they show, newest first, so a day's rows always sit together (a time that can't be read goes last, under
  "No date").
- **Pages.** The pager at the end ("Page 2 of 33", the app's `pp` and `pn`) goes 20 rows at a time; Previous is off
  on the first page and Next on the last, and with one page there is no pager, only how many rows the view holds
  (with Clear filters while a filter or sort is on). A day that runs over two pages heads both, with its whole
  day's totals. Anything that changes the view goes back to page 1, and a page past the end (rows deleted, a filter)
  shows the last one. An arrow keeps the keyboard's place: focus stays on it, or moves to the other one when it is
  now off. This round first had "Show 20 more" adding rows below instead; pages came back because a page is easier
  to find your place in ("page 3") and to go back and forth on.
- **A summary line wraps only between its parts** (`UI.segs`: the parts as inline blocks joined by " · "), so "48 g
  fat", "mood 5.5 → 7" or "6684.75 → 6691.25" never break in two; a part longer than the line still wraps, its next
  line under its first. The dot before a part that starts a line isn't shown.

**2hh. Touch: a chart read with a finger, a month swiped, a cleaner edge under the header.** Every chart column
carried its date and value in a `<title>`, which a mouse shows on hover and a phone never does. Now (ui.js, on any
`svg.chart` or `svg.radar` with titles, no app code):
- **A chart read with a finger.** A press held still (350 ms) or a finger moved sideways (8 px) starts a reading: a
  glass pill above the chart says what the column is and its value ("May 20, 2026" / "Equity +$14,127.50",
  `UI.readout` splitting the title at its first ": " or " · " and dropping "— click to …"), the column lights up and
  the other bars dim, and a line chart gets a dashed guide at that column with a dot on each line in the line's
  colour. Sliding moves it column by column, with a tick (`haptic('select')`). Lifting the finger puts it away, and
  the tap the browser makes from it is dropped, so reading never filters; a quick tap still filters as before. A
  finger that moves up or down first scrolls the page (`touch-action: pan-y`). The pill sits under the chart's top
  edge when the header would cover it. Mouse and pen keep the hover titles.
- **Columns that stand for several days** (a long range drawn as one bar per 4 days) now say what the bar draws
  (the average its caption names) instead of only the dates: JOURNAL "avg +$241.67" and "avg 3 trades", MEDITATE
  "avg before 5.2 → after 5.7", TRAINING "avg 7,883 lb", REWIRE "avg 1.8 beaten, 0 slips" or "avg 3.2 over 5 urges".
  NUTRITION and LEARN already did.
- **A month calendar follows a sideways swipe**: it moves with the finger, inside its card, and past a quarter of
  its width (or on a quick flick) it presses that side's month arrow (`aria-label` "Next month" or "Previous
  month", so it works in every app), and the new month slides in from that side. A short drag springs back; an arrow
  that is off (no month that way) lets it move only a third as far. Taps on days work as before, and the swipe's own
  tap is dropped. Reduced motion skips the slide.
- **The edge under the phone header is stronger** (`.ui-edge`: 12 px blur, not 4, over 76 px, with more of the
  page's colour): a card title sliding under the logo and the buttons goes soft instead of staying half-readable
  beside them ("ily minutes" next to MEDITATE's mark).

**2ii. A reading in the card's own headline; a log row swiped to delete.** Two touches iPhone apps have taught
(ui.js and ui.css, and one hidden button in each app's log row):
- **The headline takes the reading.** While a finger reads a chart (2hh), the card's own big number says the
  column's value and the line above it (its label, or the card's title) what the column is, as Stocks and Health
  do; lifting the finger puts back what they said, exactly (text, style and class). The number is the last `.big`
  before the chart and the line its previous sibling (`.k`, `.lbl`, `.h` or a heading). The value is the reading's
  first " · " part and the rest goes on the line above ("Jun 18 – Jun 23 · on target" over "avg 2,443 kcal"), so
  apps put the amount first: JOURNAL's equity and drawdown points ("Sep 3, 2026: +$31,480.00 · Long MES +$120.00",
  the card's title already says which line), LEARN's accuracy ("48% so far" before the lesson, whose name can hold
  a colon), NUTRITION's omega-3 weeks ("6.8 g · EPA + DHA, 194% of 3.5 g") and REWIRE's wins ("656 wins so far ·
  2 beaten, 1 good"; a day's "2 beaten, 0 slips" is one value, joined by a comma). A value with a sign takes its
  colour (+ green, − red), any other the plain text colour; the line above is in the accent colour while it reads.
  Nothing on the page moves: both boxes keep their laid-out size (not their drawn size: a card may be scaled while
  it rises into place) and the text may run on into free space to its right, up to whatever stands there (the
  stats beside JOURNAL's equity on a tablet) or the edge of the box it sits in (a box that hugs its text, like a flex
  row's item, doesn't count; a stretched column item does). A value longer than that gets smaller, to 13 px, and
  then ends in "…", as a long line above does. The pill is left to cards without such a headline, or with it off
  the screen. Also: the bar(s) lit while reading are now those whose middle stands in the column, not those drawn
  just before it, so charts that draw all their bars first (NUTRITION's protein and fiber, LEARN's weekly XP, with
  a label in between) light the bar being read instead of dimming it with the rest.
- **A log row swiped to delete.** On a phone or an upright tablet (≤ 1000 px, where a log row is a two-line grid; a
  wider screen's log is a table, and a mouse never swipes), a row the app lets you delete carries that delete in a
  hidden button (`.ui-lgdel`, `data-a="del"` or `data-act="del"`: the action its editor's Delete runs, `.ui-del` being
  that editor button). A swipe to the left slides the row's cells aside, clipped by the row, over a red Delete that
  widens on its right. Let go past half of Delete's 88 px and the row stays open, Delete there to tap; past half the
  row's width it goes at once, and a tick and Delete's label moving to its leading edge say so first. Either way the
  row slides out and ui.js clicks the hidden button: the app saves, draws the log again and offers Undo, as from the
  editor (so a sync sees the same delete). A tap on the open row, a scroll, or a touch anywhere else closes it (a tap
  on another row only closes it); the tap a swipe ends in is dropped, so a swipe never opens a row and a tap still
  does; up or down from a row still scrolls (`touch-action: pan-y` on phones). JOURNAL, MEDITATE, TRAINING, NUTRITION
  and REWIRE (its own entries; rows another app owns have no delete) have it; LEARN's lessons can't be deleted, so
  they don't swipe.

**2jj. Faster logging on a phone: the number pad, Log again, a row's menu.** Three ways a phone logs with fewer taps
(ui.js and ui.css, one more hidden button in each app's log row, and each app's number fields and forms):
- **The number pad on every number field.** A whole number's field stays `type=number` and says
  `inputmode="numeric"` (the pad, digits only: no field here goes below 0, and the pad has no minus); one that takes a
  fraction (a step of `any` or under 1, or a fractional min) becomes a text field with `inputmode="decimal"
  autocomplete="off"`, keeping its min, max and step. Not a number field, because a phone's decimal pad types its own
  decimal mark, a comma in much of the world, and a number field can't take one: it reads "7,5" as nothing, or as 75
  (MEDITATE's minutes and TRAINING's load and distance already were such text fields, for that reason). ui.js turns a
  comma typed in one (`input[inputmode=decimal]:not([type=number])`) into a point as it's typed, before the app's own
  listeners read it, so the app gets "7.5" (and "1,200" is 1.2, as MEDITATE's minutes always read it). One with a
  min, a max or a step is checked as a number field would be, by `setCustomValidity`: a number ("Enter a number, like
  1.5"), in range ("Enter a number from 1 to 10", "Enter 0 or more"), on its step ("…in steps of 0.5, like 7 or 7.5";
  `any` has none), again as it's left and as its form is sent, so the browser's own message stops Save. A field with
  none of them keeps its own reading (MEDITATE's minutes take 12:30 too). NUTRITION, which has no forms (so no
  browser check), also stops a save on a decimal field that isn't a number, with its own toast, and keeps its own
  limits otherwise. The fields: JOURNAL's prices, $ per point, fees, commission and max loss; MEDITATE's three 1–10
  ratings; TRAINING's RPE (also when a workout ends); NUTRITION's servings, a food's macros and the portion size;
  REWIRE's amount, distance and cost. Numeric: TRAINING's sets and reps, NUTRITION's servings of a food, grocery days,
  bowls a day, calories, protein and fish target, LEARN's daily goal and focus chime, REWIRE's sets, amounts, goals and
  urge.
- **Log again: a row swiped right.** A row the app can log again carries that in a hidden button too (`.ui-lgagain`,
  `data-a="again"`; NUTRITION's `data-act="dup"`, its `again` being the quick form's chips, which log a recent food
  at once). On a phone a swipe to the right slides the row over "Log again", in the app's colour on its left, with
  2ii's rules mirrored: let go past half of its 88 px and the row stays open, it there to tap; past half the row it
  runs at once. Either way the row slides back and the app's own form opens on a new entry like that one, for now,
  to change and save, or close: a swipe never adds an entry by itself. Like it: JOURNAL's market, side, size,
  account and costs (prices and times new; $ per point from the market, as for any new trade); MEDITATE's
  practice, technique and minutes; TRAINING's exercise and what was done (sets, reps, load, distance, time); a
  NUTRITION bowl's servings, protein, milk, carb, veg and what was left out, or a food's name and macros; REWIRE's
  event, habit and trigger, or a ticked-off habit's amount and what it stood in for. How it felt (a rating, an
  urge, an RPE) and the note are the new entry's own. JOURNAL, MEDITATE, TRAINING, NUTRITION and REWIRE (its own
  entries) have it; LEARN's lessons, which an app logs as they're done, don't.
- **A row's menu.** A finger held still on a row with either button (450 ms; moving 8 px first makes it a swipe or
  a scroll), a right-click on one, or the menu key (or Shift+F10) on its chevron opens a small menu by it: Edit, Log
  again, Delete (what the row has; Delete in red, after a line), in the top layer, so above the header, the tab bar
  or a dialog. A finger's opens below the row, or above it if there's no room, never under the finger; the row
  shrinks a touch while held and stays lit while its menu is open. Still down, the finger can slide onto an item
  (lit, with a tick) and lift there to pick it; lifted anywhere else, the menu stays, to tap. A mouse's opens at the
  pointer, as a computer's menus do; the key's under the row, on Edit, with the arrow keys, Home and End to move,
  and Escape or Tab to close back to the chevron (a finger's or a mouse's takes focus itself, so no item is lit
  before one is chosen; the arrows start from there). An item runs the row's own button, as the swipes do (the app saves
  and offers Undo as from its editor). A touch elsewhere (dropped, even on another row), a scroll that moves the
  row (not the browser holding the page still while a card above is drawn), Escape or a resize closes it; the lift
  that opened it is no tap. The press, its moves and its lift are all read on the window, ahead of the page: a lift
  stopped on its way in (as Playwright does when its tap hits something other than it aimed at, before tapping again)
  still ends the press, where the menu would otherwise open with no finger down and the next tap only close it.
  While a held finger is down the page holds still, the browser's own menu keeps away, and on a touch screen these
  rows give the browser no text to select or callout to show; with a mouse, text selected in a row still gets the
  browser's menu, to copy it. Rows another app owns, and LEARN's, have no menu.

**2kk. What you record is kept.** "Nothing records in LEARN and Sleep", and then "sleep history does not load with
the samples", were several faults, each found by reproducing what a phone does to a web app: the browser closes an
app's database connections when it has been in the background (iOS does), suspends it mid-upload, or opens its
database late or not at all; and a phone's localStorage is nearly full with a year in every app.
- *The year of sleep from Sample data.* TODAY writes it last, once the six apps have theirs, so on a nearly full phone
  it is the write that doesn't fit and lives in the database alone (`db.js`, 4.). With the connections iOS had dropped,
  the database refused it and `db.js` forgot it: the history showed until TODAY was opened again, and then there was
  none (REWIRE's year went the same way). The database part below is the fix; a check-in or a sample that still can't
  be saved now says why ("Not saved: …", "…but not your sleep: …") where Check out did nothing and Sample data said all
  had loaded.
- *Sync undid what was recorded.* `sync.js` kept the last synced copy before the upload, so an upload that failed (the
  app suspended mid-way, GitHub saying no) left a copy that already held the new values, and the next sync read them as
  unchanged here and took the gist's older ones: a lesson done, a goal changed, a check-in's rating, gone everywhere. The
  copy is now kept only once the upload has worked. And a connection the browser had closed made the copy unreadable,
  which sync took for "never synced", where the gist wins: the same loss with "Synced just now" on the cloud. A closed
  connection is now opened again; a copy that still can't be read stops the sync with an error (for a key this device
  has synced before) instead of merging without it. New records were never lost this way (they merge by id); changes
  to anything else were.
- *A merge that couldn't be saved* (no room, no database) was still counted as a change, so the page reloaded to show
  it, synced again on opening, and so on: 77 opens in 12 s, each a request to GitHub. It is skipped instead: not saved,
  not uploaded, and the "storage is full" note says why.
- *The database.* `db.js` sent its writes in a transaction a moment later and forgot them whatever happened, so with
  a closed connection a key that lives in the database alone (4. in its file) lost every save until the next open. A
  write the database refuses now goes back in the queue and the database is opened again (three times, then the page
  says it stopped answering). What an app saves as the page goes away (LEARN keeps its study session then) is sent at
  once and committed, where a timer set then never fired. A database that answers after the app started without it (8 s)
  used to let the app's empty copy be saved over it; those keys stay unwritable and the page starts again, once, with
  them. And a database that never answers is said on the cloud, where sync waited without a word. WebKit can leave the
  first open unanswered or fail it: a second is sent after 3 s, a failed first open is tried again, and a connection the
  browser closes under the page is let go at once, so the next write opens a new one. A page that reloads itself (sync
  after a merge, `db.js` after a late start) waits for what it queued to land: on a slow device the reload used to cut
  the write short.
- *The list of keys in the database alone* was saved by each page from its own copy, so pages moving keys there at the
  same moment (every app at once, with Sample data) each dropped the others': the next page to open took a key missing
  from the list and from localStorage for deleted, and deleted a year of MIND and of TRAINING. A page now adds to the
  list as saved, and takes off only the keys it removed.
- *Sync and a missing key.* A device whose copy of a key was gone (any of the above) counted every record of its last
  synced copy as deleted: the sync on opening brought the gist's back, but uploaded all of them as deleted with it,
  and the next merge on every device applied that. Nothing here now deletes nothing. And TODAY, which takes what sync
  brings without reloading, kept the copy from before that sync for good: every later save was merged against it, so
  Undo and Delete check-ins did nothing for what sync had brought, and a day or night deleted once could never be
  recorded again (its id stayed among the deleted). A page that doesn't reload keeps no such copy (it reads the store
  on every save).
- *Sample data replaces what's there*, as TODAY says: the apps added a second year to the first, which doubled each
  app (and its room in localStorage) on every load. And two entries the same in all but id, logged in the same minute
  (a lift or an urge logged twice), were taken by sync for one entry made on two devices, and one was deleted
  everywhere; MIND, TRAINING and REWIRE now move the later one on a millisecond, as NUTRITION did.
  Loaded twice, a sample is the same year to the record. MIND's wasn't: it skipped a draw for each day the first load
  had left a note on, and every day after that came out different (a few percent more or fewer sessions). It draws
  either way now, and a note already there stays.
- *LEARN inside TODAY* got no visibilitychange when another tab hid its pane (`visibility: hidden` hides the frame, not
  the page), so an open lesson's minutes reached TODAY only when it was closed, and the time spent in another app was
  counted as study. The lesson now pauses and is kept while its pane is hidden. A done lesson's quiz answered outside a
  review was not recorded at all (after Sample data, 81 of the 96 lessons are done); it is logged as study now, like a
  code check on a done lesson, with no XP or attempt. And one key that couldn't be saved stopped `save()` from writing
  the rest (the lesson just done, the plan).
`sync.test.js`, `db.test.js`, `checkin.test.js` and `learn.test.js` check each one, and fail on the code before.
None of it was seen on an iPhone: the iOS behaviour is reproduced in Chromium (a closed connection, an open that
answers late or never, a full localStorage), so a pass makes these losses unlikely there, not impossible.

**2ll. JOURNAL's sample year nets $125,000.** I wanted the sample to net $125,000 (it made $65,292.50). Its win rate
(63.0%) and profit factor (1.90) stay, so the trading isn't better, it's bigger: one contract for the first weeks,
then two, and three on some trades in the last months. `sample()` draws the trades as before. It then gives each one a
contract more from the day that brings the year's losses nearest to what $125,000 takes at 1.90, and moves winners a
tick at a time until the net is there to the cent, so it's $125,000.00 on whatever day it's loaded. The contracts,
times, entries, notes and tags don't move. A day's P&L about doubles, and so does the rule the turnaround day's note
sets: two losses or $1,400 down, which the trades after it keep to.
Bigger figures didn't all fit where they go:
- *The ring's net* is a size smaller from six figures (+$125,000 touched its ring).
- *A phone's calendar* says four figures and up in thousands ($1.3k, -$12k), in eight equal columns: -$1,295 was cut
  at both ends and the Week column ran into its border. A tap on the day, or the week's review, has the cents.
- *Under 360 px* the weekly review's rows drop their bar, and at 320 px (an iPhone in Display Zoom) the tiles are a
  size smaller, so a day of four figures and a year of six are whole.
LEARN's four lessons that quote the trades' money (Relationships vs joins, Aggregate vs row-level calcs, Dual-axis
charts, FIXED LODs) say the new figures, worked out on 36 dates over a year. Where one moves with the date the lesson
gives what holds on all of them: the busiest contract's profit factor is between about 1 and 2, a low-energy day
usually loses a few hundred.
`checkin.test.js` checks the headline on 31 dates, the daily stop, and each figure inside its place at 1440, 402, 375,
360 and 320 px.

**2mm. Sample data runs to today.** I loaded Sample data on December 29 and some apps showed nothing: JOURNAL, TRAINING
and LEARN had no today and no week. Their samples took Christmas week off, as they do the first full week of August,
and TRAINING missed a session now and then, today's too. The time off stays in the story, but never in the last two
weeks, and today is always there:
- *JOURNAL* runs to the trading day under way (from 6 PM on, tomorrow's) and trades it on every weekday but the three
  when futures are shut: New Year's Day, Good Friday and Christmas. Its trades slide back to have closed by now; in the
  first minutes after 6 PM there are none yet. At the weekend Today stays empty and says the market is closed: a trade
  on a Saturday would be wrong. Its year is always 240 trading days, so the trades are the same whatever the date, and
  the headline (2ll) holds to the cent; before, the days off changed how many there were, and the draws after them.
- *TRAINING* never misses today's session; in the first hour or so of the day it's the stretches alone. *LEARN*'s
  session today is as long as the day allows. *MIND* and *NUTRITION* had today already, and take no time off in the
  same two weeks, so the apps still tell one story. In the first 20 minutes after midnight there's no room for any.
- *Sleep*'s check-in for today is there from 5 AM on (before its usual wake time, the night ended a few minutes ago).
  Until then it's still night, and the morning asks.
Loading it again on a later day replaces the first one whole. MIND, TRAINING and REWIRE used to keep the notes, so each
load left the last one's on days that weren't theirs any more; now their notes go with the rest, as JOURNAL's did and
as the ask says, on your other devices too.
LEARN's figures that join JOURNAL's days to the check-ins stay where they were over a year of dates; two sentences
changed (15 to 17 contracts, usually one to four of them below 1).
`checkin.test.js` loads it from TODAY's Settings on that December 29 (every app's Today and Week has a figure), makes
each app's sample on 14 dates and hours (Christmas week, the August week, holidays, weekends, just after midnight,
late at night) and loads it twice, days apart. `sync.test.js` checks that a note of yours it replaces stays gone.

**2nn. JOURNAL's account is picked on the Today card.** The page followed the account picked in the filters, but the
Today card always added up every account, and the filters sat under its list of the day's trades: 2,700 px down on a day
with 65. Now the card is that account's too: the four tiles, the day's list and the line under the title. The menu
moved from the filters to the card's title row, because it says what the whole page is about, not only what's under the
filters; the line under them names the account. With trades in one account there's no menu.
- *It's remembered* on this device (`isx.journal.acct`, not synced). iOS closes the app in the background and a sync
  reloads the page, and each time every account was back.
- *What I've just added is never hidden.* A new trade starts in the account picked, with its usual market, size and
  fees; a file without an account column is offered it. A trade saved or imported under another account takes the card
  there, or to all accounts when an import has several. An account whose last trade is deleted gives way to all of them.
- *TODAY follows it too:* Your week's Journal row and JOURNAL's row in today's plan are the picked account's, while it
  has trades.
- *Still every account:* the pre-market plan's max loss (a stop for the whole day), TODAY's Journal ring, and LEARN's
  tables. So when TODAY opens JOURNAL on the day or on the week's review and the account picked didn't trade then, all
  accounts are shown until the page next opens: the review of an older week would have opened, and left the ring open.
- *On a computer* 65 trades made the card 2,200 px tall, and the tiles and the button were spread down it, 700 px
  apart. They stay under the title.
The menu is one `<select>` for as long as the page is open, put back whenever the title's row is drawn anew, so a
keyboard keeps its place on it. `checkin.test.js` adds each account up from the saved trades and compares every tile,
then the page below it; the iPhone lane draws the menu in WebKit.

**2oo. The sample goes again, and only the sample.** I looked around the apps with a year of sample data, and then
started using them for real: my first entries sat on top of thousands of made-up ones, and the only way out was Clear
all, app by app, which takes mine too. TODAY's Settings › Sample data now has Remove… while there is a sample
anywhere: one ask, which counts what goes and names what stays ("Journal 3, Sleep 2"), then every app takes out its
own and TODAY its check-ins, with Undo for 15 s. Each app's Settings has the same row for itself.
- *How a sample's record is known:* its id starts with `smp`. One loaded before ids did is known by how it was made:
  hundreds of records spread over a year, all made within milliseconds and in the sample's own shape (`UI.sampleIn`).
  An import of a real year is made as fast, but doesn't have the shape. TODAY's check-ins are the sample's when they
  were saved a whole number of minutes after waking: mine are saved when I tap, to the millisecond.
- *Two samples*, one loaded on each device while the cloud was red, become one and a bit when they sync: what is the
  same merges, and of the second a few dozen records are left, too few to know by their number. They go too, when another
  app has some made in the same minute, as a load from TODAY does; an import of mine doesn't. The habit both samples
  brought is one again.
- *What goes with it:* the day notes that still read exactly as the sample wrote them, LEARN's lessons that only the
  sample finished, REWIRE's clean-since date when it was the sample's. Notes, plans, reviews and habits of mine stay.
- *Each app says how:* `UI.sampled({app, what, take, close})`. `take()` removes and returns the way back.
`checkin.test.js` loads the sample, adds an entry of its own to every app, removes the sample from TODAY, and compares
what's left with what it added.

**2pp. The market's days, and which day "today" is.** I started on a January 1: a Friday the futures market is shut.
JOURNAL asked for a pre-market plan, and TODAY counted a missed ring.
- *`UI.market(day)`* says whether US futures trade: shut on Saturday, Sunday, New Year's Day, Good Friday and
  Christmas (one on a Sunday is kept on Monday, a Saturday Christmas on Friday), a short session on the seven other
  holidays. It is worked out, not a list that runs out. JOURNAL's plan, tiles and reviews, TODAY's ring and the
  samples all ask it. On a shut day the plan is the next session's when there's one left in the week, else the week's
  review.
- *The evening belongs to the day that just closed.* A trading day starts at 6 PM the evening before, so at 6 PM
  TODAY's Journal ring opened again and the Today card went blank, just as I sat down to write the day's notes. Now
  that day stays today's until midnight, or until the evening session has a trade (`cur()`); from then on its notes go
  by its name ("Monday's notes") in Up next and in TODAY's plan. At the weekend the session is Monday's from Sunday
  6 PM, as before.
- *Up next is today's.* An app opened cold in the morning showed the plan it had saved yesterday, "✓ Done today", with
  no Start, for as long as it stayed open. It builds today's before it draws; the saved one only stands in while it's
  fresh.
- *At midnight* REWIRE, left open, draws the new day like the other apps.

**2qq. Nothing recorded can be lost to sync or storage.** Before relying on this every day I had every way to lose an
entry tried against a stand-in for GitHub, with two devices, two tabs and TODAY's seven pages at once. What was found:
- *Lost localStorage read as deletions.* iOS can drop localStorage and keep the database. Every record then looked
  deleted here, and sync deleted it everywhere. An emptied localStorage is filled again from the database first
  (`db.js`), and a missing copy means "nothing known yet", never "deleted"; Clear all leaves an empty copy, not none.
- *Two pages of one app.* JOURNAL in TODAY and JOURNAL in its own tab each saved their own list over the other's. A
  page takes on what another one saved (`storage`), and one page syncs at a time (`navigator.locks`).
- *Two devices at the same second.* GitHub keeps the later of two uploads made together. The answer to an upload says
  which version it replaced; when that isn't the one read, the missed version is read, joined and uploaded again.
- *Identical fills.* Four fills of the same second, price and size are four trades, but looked like one repeated.
  JOURNAL numbers them (`fill`), on import and for those already stored.
- *An upload that never ends.* The same records in another order counted as a change, so two devices sent their own
  order back and forth for ever. Order no longer counts.
- *The red cloud.* A dropped signal, GitHub busy, or a sign-in page on a hotel's Wi-Fi turned it red for five minutes.
  Those are tried again after 2, 8 and 20 seconds, then every minute, and it turns green by itself. Red now means it
  needs me, and the sheet says what for: a token that ran out (GitHub's run 30 days unless told otherwise) is replaced
  in the sheet, where before I had to stop syncing and set everything up again.
- *An answer that never came.* An upload can reach GitHub and its answer get lost on a weak signal. The next sync then
  compared with the copy from before that upload, so a correction made in between could be undone and an entry deleted
  in between come back. Now each file says whose uploads are in it (`n`), a device keeps the last six copies it sent
  or read (in the browser's database), and a merge starts from the newest one that holds nothing the other side lacks.
  `test/exchange.js` is how it was found and is held: made-up devices that lose requests and answers, close in the
  middle and can't always save, thousands of rounds of them, each checked for an entry lost, undone or come back.
- *An entry goes up as I leave.* A save waits 2.5 seconds for another one before it syncs. A phone put away inside
  them kept that entry to itself until the app was opened again; now leaving the app sends it.
- *A request nobody answers* is given up after a minute (sync waited for it for good), but an upload gets more for its
  size: a year of trades is about 4 MB, and on a weak signal it would have started over for ever.
- *No offline copy on a new device.* Five pages registered their service worker on the page's `load` event, but an app's
  script starts once the database has been read. With a year in it that is often after `load`, so the worker was never
  registered and the app didn't open without a signal. It's registered at once when the page has already loaded.
`sync.test.js` and `db.test.js` hold each of these.

**2rr. A session on the bar leaves the other sheets alone.** Every sheet in an app is the same `<dialog>`, and a
session's clock wrote into it. So with a workout down on the bar, a rest that ended while I was typing a note drew the
workout over the note, and the note was gone; MIND's bell and REWIRE's surf did the same, and MIND's clock stopped
with an error.
- While a session is on the bar only its time goes on: the bar's clock comes from the session, not from the sheet.
  When it runs out the bell rings, the bar says so, and its form comes once the other sheet closes.
- Escape or a swipe closes the sheet that's open. It used to send the session to the bar again and leave the note.
- What's filled in after a session (mood, note, strength) is kept with it, so the app closing before Save loses
  nothing.
- A surf that ran out while the phone was locked ends when it ran out, not when I unlock it.
- *TRAINING's workout* puts the exercise in hand first and the day's list under it: from the second set on, Log set
  sat under the bottom bar, where a tap hit Next. A run's clock stops when I go on to something else, and its time can
  be typed (2730 is 27:30). A weight changed from lb to kg and back is the weight it was.
- Every sheet opens at its top: the shared `<dialog>` kept the last one's scroll.

**2ss. Fair to a first week, and to a week that isn't over.** The reviews and counts were written with a year of data
in mind. On my first weekend they would have scolded me for Monday to Thursday, before I had started.
- `UI.weekReview` has `left(ws)` (days still to come), `counted(ws, first)` and `missed(ws, first, has)`: a day counts
  from the first one the app was used, and today isn't missed until it's over. While the week runs a goal is "20 min
  to go, with 3 days left", and nothing is "less than usual"; JOURNAL holds a running week against its usual day, not
  its total.
- *A day that isn't over isn't judged either.* At 2 PM NUTRITION's review said I was 1,300 kcal under and LEARN's that
  I was 20 minutes short. Until 8 PM they say what's left ("20 minutes to go to my 30-minute goal"), and MIND doesn't
  call the day shorter than usual. A figure from an earlier week says "the week before", never "last week", because the
  review can be of any week.
- *Your week* on TODAY starts each app's dots on its first day.
- *A perfect day* needs three apps in use, or all of them. One meditation on an otherwise empty phone made it
  "Everything done today. Perfect day. 1/1", over five rows that said "Not set up yet".
- *Calendars open on this month.* They opened on the last entry's, so on the 1st they showed December.
- *One of something:* a chart with one day says so instead of "Not enough data"; "most of my urges come at 10 PM"
  needs five urges; a clean day with nothing logged is a clean day on REWIRE's calendar, from the date it's clean
  since.
- *The empty page* has one main button, in the header. Two or three said Start, or Cook. REWIRE's is on its card: an
  Urge needs a habit first.

**2tt. JOURNAL reads what a platform exports.** Tradovate's position history, NinjaTrader's grid (MAR27 and 03-27
names) and TopstepX's trades import with the right side, times, size, dollars per point and fees.
- Every fee column is added up; NinjaTrader has one each for the broker, the exchange and the NFA, and only the first
  was read.
- A contract's month and year are read in each platform's way and kept as MNQH7, whatever the file calls it.
- A file of orders or fills, which has no closed trades in it, says which columns are missing instead of guessing.
- The import says how many came in, how many were here already and how many rows couldn't be read. The same file twice
  adds nothing.
- Prices can be typed with a comma (21,450.25), and a new trade starts in the current front-month contract.

**2uu. Small things I'd have met every day.**
- *The page jumped* 16 to 18 px in the six apps on a phone each time I scrolled past the Today card. Its main button
  hands over to the header's there, and while that one grew in, the header broke onto a second line. It stays on one.
- *A long day's list folds.* 65 trades made the Today card 2,700 px of rows. Over 12 it shows the last 8 and "Show 57
  earlier".
- *Undo stays reachable.* Another toast drawn over it hid the button; it now sits above.
- *A minus where one is needed.* A phone's number pad has none, so a log couldn't be filtered to trades under -$200.
  A Min or Max on amounts below 0 gets the keyboard that has it.
- *JOURNAL's Avg win/loss* gives the ratio, "Win ÷ loss 1.20". It gave the average win less the average loss, "Average
  -$127.50", which reads like what a trade loses on average, and isn't.
- *Every sheet ends in reach.* On a phone a form's buttons were already pinned to the bottom; on a computer a long
  review's Done was a scroll away, and the weekly review and TODAY's own sheets never had them pinned. One rule
  (`--sh-b` and `.ui-pin`, `ui.css`) now pins the last row of every sheet, on every screen.
- *TODAY's Settings and check-in, up close.* Its Settings buttons were in the browser's font, and Clear all on its grey.
  On a computer a check-in's 5 stuck out of its track.

**2vv. What a first morning showed.** The whole first day done by taps, from removing the sample to the check-out.
Nothing was lost or miscounted, and these looked wrong:
- *A focus ring is for the keyboard.* A sheet gives its first button the focus, and the browser rings it when nothing
  was clicked in that page yet. So what TODAY opened with a tap, or a workout back after a reload, had a blue ring on a
  button nobody chose. `ui.js` lets go of that focus unless a key was the last thing used, in the app or in TODAY.
- *A running day isn't a missed one.* At breakfast NUTRITION's Week, Month and Year each said "0 of 1 day on target".
  Today counts once it's on target or over it, and until another day is logged they say "today so far".
- *One day has one date.* "Jan 1, 2027 → Jan 1, 2027" stood under NUTRITION's and LEARN's title.
- *Two cards don't touch.* On an empty MIND and TRAINING, Up next and "Nothing logged" were one block.
- *A message that something is under way goes when it's done.* "Removing the sample data…" stayed up beside "Sample data
  removed".
- *An amount stays whole.* "max −$500" in a plan broke after its minus.

**2ww. Quick with 60 trades a day.** I measured a year of my own pace, 15,000 trades, on a slow phone. Nothing was
wrong, but it dragged, and it would have crept up month by month:

| A year of 60-trade days, slow phone | Before | After |
|---|---|---|
| The page held by sync after one saved trade | 1.6 to 1.9 s | not at all |
| That sync, start to end | 3.2 to 3.5 s | 1.0 s |
| Sent and read for that trade, until February | 4.2 and 8.4 MB | the same |
| Sent and read for that trade, from February | | under 1 KB and 1.2 MB |
| JOURNAL drawn after a tap | 704 ms | 283 ms |

- *A file the gist still holds as this page last saw it* isn't decrypted and merged again (`SEEN` in `sync.js`), and
  what a merge does compare it walks instead of turning a year into text four times. The merge gives the same answer:
  160,000 made-up pairs of edits came out alike, old and new. One thing it does better: a record listed twice under
  one id was deleted on every device; now it's listed once.
- *From February 1, 2027 what goes up is packed* (gzip, then encrypted), and it is what changed (below). Every device
  reads that from the version of January 2 on, and a month gives each of them time to open it once. One that hasn't by
  then syncs nothing until it updates itself, which it does as it opens; nothing is lost. With January 1's version it
  says that another device has a newer one, with an older one "Wrong passphrase".
- *JOURNAL works each trade out once* (`book()`): its P&L, trading day, weekday, hour. Every card, filter and the
  calendar read that list, which is made again only when a trade, an account or the rollover changes.
- *Only what changed goes up,* from the same day on. Each upload stays in the gist's history, whole: 60 trades a day
  typed one by one, each synced by itself, would have made that 1 GB by June and 4.2 GB in a year. Now a key has a
  second, small file with what changed since its whole copy was written (`.since`): for each part of the data (the
  trades, the notes) where its text starts to differ and what stands there instead, under 1 KB for a trade. Once those
  would add up to as much as the whole copy, it is written anew. A year of such days comes to about 60 MB.

**2xx. An import asks for what its file leaves out.** Tradovate's performance file has no fees and no account. It was
read as $0 and "DEFAULT", so every day looked better than it was (60 trades of one contract at $1.24 are $75), and the
day's loss limit came late.
- JOURNAL asks once: which account, and what a contract costs to trade, round trip, in each market in the file. Both
  are filled in from the last trades that had them, and blank when there are none. It only asks for what's missing.
- When it knows both it asks nothing and says "$1.24 fees a contract as last time".
- A file whose fee columns are all $0 (NinjaTrader without a commission template) is asked about too.
- *Nothing comes in twice.* A trade filed under DEFAULT came from a file without accounts. When its file is imported
  again with one, it's the same trade: it gets the account, and the fees it lacked ("63 already here, now with their
  account and fees"). So what was imported at $0 is put right by importing the same file again. The same fills under two
  named accounts stay two trades.
- Every import can be undone whole for ten seconds.
- `UI.ask` takes several labelled fields for it.

**2yy. The days that trip an app up, and the last small things.** I ran all seven on both clock changes, every month's
end, the 2027 market holidays and New York time, and a first Monday of 60 trades. What was wrong:
- *Sunday evening's page on Monday.* JOURNAL left open overnight still said "Monday's session, since 6:00 PM".
- *Short sessions have names.* The Friday after Thanksgiving, Christmas Eve and July 3 close early, and the Today card
  said nothing. Now: "Christmas Eve · short session".
- *The log's filter chips* on a phone jumped back to the first one each time a value was ticked, away from their list.
- *A filter menu on a computer* closed by itself when the page was still coming to rest from a scroll.
- *The filters are capsules*, as 2c meant them to be. An older rule for every control won. The glow on a row just saved
  is rounded too; it was a square box.
- *The light when something is done* (2m) was cut off after half a second of its two and a half when the sheet it was
  saved in had just closed: it rose inside that sheet.
- *Numbers.* A minus is a real one everywhere (−$400, not -$400), and a time has no empty end (3h, not 3h 0m).
- *LEARN's Tableau answers* gave "the apps' data" figures that are the samples'. They say so now, and that my own logs
  give other ones.

**2zz. Every page and sheet reads right, at every width.** I had each one looked at with a year of data in it, on a
small phone, an iPhone, tablets both ways up and a computer, for what a careful eye trips on. `look.test.js` holds all
of this now, so a later change can't bring it back:
- *A number stays whole.* It never leaves its minus, its fraction or its unit at the end of a line. In JOURNAL's
  calendar a day down $100 to $999 had its minus on a line of its own on a phone under 400 px wide, one down $1,000 or
  more on an iPad on its side. And no line starts or ends with the dot between two parts. `UI.nobr` keeps the numbers
  of a text whole, `UI.segs` takes parts, `UI.dots` a text that has its dots in it already.
- *A length of time reads one way:* "45 min" under an hour, "1h 31m" from there on, in every app. Sleep ("7 h 10 m")
  and a trade's or a workout's clock keep their own.
- *One size for one thing.* A card's title is 17 px (TODAY's 20 px bold), cards stand 14 px apart, a count has its
  comma and no text is under 9 px. The labels under NUTRITION's and LEARN's bars were part of the drawing and shrank
  with it, to 5 px on an iPad and 6.5 on a computer; they are text now, each right under its bar (`.ui-xl`).
- *Tablets and small windows.* Up to 1000 px a log is in two-line rows, which swipe too; it was a table scrolled
  sideways there. From 1001 to 1279 px a pair of cards is two halves: the second one took a quarter and left a hole
  beside it. A calendar's narrow days there have each fact on a line of its own (`.cx`), and JOURNAL's amounts go
  short (−$1.3k).
- *Names are there in full* in a phone's log, on a second line if they need one, and a trade's note is said as the
  word note, not as a star.
- *A sheet opens at its top,* its title in sight and without a box around it (`UI.openAt`). One that put the cursor in
  a field further down opened scrolled to it, and NUTRITION's and LEARN's kept the last sheet's scroll.
- *A finger has 44 px for every button,* also where it looks thinner: the room above and below it counts as the
  button.
- *LEARN's lessons are a page over the app.* The bar at its top (the lesson, the clock, Close) stays; it let go after
  one screen. In a session the buttons that move you on are there once, in that bar on a computer and along the bottom
  on a phone.
- *It says only what it knows.* One urge doesn't make a busiest hour (REWIRE), and the weekly goal counts the weeks
  that are over since the first session, not eight from the start (MIND).

**2aaa. With few entries, and against chance.** Nearly every check so far ran on a year of data, and my apps had two
days in them. I had every card, sheet and review read with a handful of entries (my first Saturday, the Monday morning
after it, an empty device). I also had it measured what the apps would say to someone whose trades and days have no
pattern at all, 60 coin flips a day: JOURNAL's plan named about four weak spots every morning, its review asked on two
evenings in three why I had given back a good part of the high, and TODAY's Insights always had three or four lines. A
warning that comes every day says nothing on the day it's true. Now:
- *More than chance, or not at all.* `UI.apart(A, B, z)` says whether two lists of numbers differ by more than z
  standard errors. JOURNAL's weak spots, give-backs, quick re-entries and holding times, TODAY's insights and every
  "best", "strongest" and "hardest" (`UI.lead`: three entries each, and ahead by more than that) go by it. On the same
  coin flips the plan names nothing on about half the mornings after 5 days and on three in four after 60 (it was
  never nothing), a good high given back comes up about one evening in eight, and an insight one day in seven. What's
  real still shows: an hour that loses two trades in three is in the plan on 71% of mornings after 5 days and on all
  of them after 20.
- *"Usual" needs three.* One week before is "the week before", two are an average; from three weeks (or days) on there
  is a usual one to be above or below. They are the calendar's weeks, an empty one too, without the one I started in
  when I started after its Monday: three days counted as a week made every week after it "more than usual", for two
  months.
- *The first week says so* ("My first week: I started on Friday."), and its list of days starts where I did.
- *What isn't over is told as it stands.* NUTRITION's week leaves today out of its averages until 8 PM and says it
  does; before that, one breakfast made every running week short of protein.
- *Nothing to compare* reads "—", "Base" or "No pattern yet", never 0.0, and one of something is told as one: "Its
  strength was 5.0/10 against my usual 8.0", not "Urges were weaker than usual".
- *After a slip* REWIRE's ring on TODAY has nothing left to close, so it is never full, doesn't count as to go and
  isn't offered as what's next.
- *A plan row's words fit* a small phone: its title up to 28 characters, the line under it up to 64.
- *Words in the gray of placeholders* had come back: 346 kinds of text in light mode were under 4.5:1. They follow 2c
  again.
- *Every calendar marks today,* LEARN's and NUTRITION's too: its number in the accent, underlined once the day has a
  colour of its own.
- *A phone on its side* (844 × 390) fits every form, with Save in reach; the sleep ring's time touched its ring. One
  thing is left as it is: an iPhone's keyboard covers a sheet's buttons until it is put away with ✓, as in any web
  app. Lifting them above it needs a real iPhone to try it on.

**3. Shared files stay copied, not linked.**
Apps could load `/ISIONXXX/ui.js` directly. But each app's service worker precaches its own files, so a shared URL
would tie every app's offline start-up and update timing to the shell's deploy. That would also break the
standalone installs. Copies, plus a drift check in the test suite, are cheaper than that coupling.

## Testing

Every pull request in every repo runs the **release check** (`test/`, described in `test/README.md`, run by
`.github/workflows/release-check.yml`). Playwright drives Chromium through the app and the TODAY shell, served side
by side from one local origin the way GitHub Pages serves them:
- on an empty device and with sample data, at 390 px and 1440 px, with an axe pass;
- offline, after the service worker installs;
- with each saved key corrupted.

The other suites (the database, sync, TODAY's sleep, LEARN's figures, saved data as text, how each page and sheet
reads, the iPhone lane) run beside it, four at a time (`test/all.sh`).

The run fails on any high-severity issue, including drift between the copies of the shared files, or TODAY and the
apps not lining up at 1440 px (switching pages from the bar at the bottom must not move the page). `ui.js`'s unit
tests (`test/ui.test.html`) run as part of the shell's check. Feature work is also checked with one-off behaviour
and A/B performance scripts. Those aren't kept.
