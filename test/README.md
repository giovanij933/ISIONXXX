# Release check

Automated checks for the seven ISIONXXX apps. They run on every pull request in each app's repo
(`.github/workflows/release-check.yml`) and fail the PR on any **high**-severity issue.

## What it checks

For each app, in Chromium at 390 px and 1440 px (and on an iPhone-sized screen in WebKit, below):

1. **Empty device, then sample data.** No page errors, no failed requests, no horizontal overflow, no near-empty
   page, and an axe accessibility pass.
2. **PWA files.** The manifest, its icons, the apple-touch-icon and every file in `sw.js`'s precache list exist.
3. **Offline.** The service worker installs, and the app starts again with no network. The test server drops every
   connection for this step, because the browser's offline switch doesn't block a service worker's own requests.
4. **Corrupted data.** Each saved `localStorage` key is set to broken JSON (`{"broken`) and then to a wrong-typed
   value (`42`). The app must still start.
5. **Touch targets** (390 px, as a touch screen). No labelled control is under 30 px, counting the room around it
   that answers a finger too. `ui.css`'s touch rules aim for 44 px, Apple's guideline.
6. **Opening doesn't jump** (390 px, sample data, CPU 4x slower). Nothing may move after the first frame: a layout
   shift over 0.05 is reported (medium). `ui.css` keeps each page hidden until its app has drawn itself.
7. **A tap doesn't redo the whole page** (390 px, sample data). Drawing the page again with nothing changed must
   keep every card's element (`UI.paint` leaves alone what didn't change; a running id or a time in the HTML would
   make every card look changed). And the page's background must not be sized to the whole document, or a card
   changing height makes the browser draw every pixel again. Counted in cards and pictures, not milliseconds.
8. **Mouse moves stay cheap** (1440 px). Moving the mouse must not restyle the whole page every frame. A value
   that every element inherits from the root does that: the background glow's `--gx`/`--gy` once did, and so did a
   `::selection` rule that also matched `<html>`. The check counts the elements restyled, not milliseconds, so it
   gives the same answer on any machine.
9. **Sheets open where, and as big as, they should** (390 px and 1440 px, sample data). On each page: Settings (from
   its ···), the confirm its red button asks (answered Cancel), the sheet the Week button opens, and the page's long
   sheets: TODAY's insight and Sleep, JOURNAL's trade form, MIND's session, TRAINING's workout, NUTRITION's cook-along,
   LEARN's Rosetta, REWIRE's Habits and urge session. Each is in the middle of the window at 1440 px and rises from the
   bottom at 390 px (a session fills the screen), nothing in it reaches past its edges or scrolls sideways, and at 1440 px
   none is a column under 600 px wide and more than 1.5 screens long, and none as narrow as a confirm (440 px or less)
   scrolls. A red button that doesn't ask first fails too.
   What it has caught: TODAY's Settings scrolled sideways; NUTRITION's and LEARN's confirm and weekly review opened in the
   top-left corner of a wide screen; TODAY's insight sheet was 400 px wide and three screens long on a computer;
   JOURNAL's Closed field and LEARN's Rosetta code ran past their sheets' edges; NUTRITION's cook-along left a gap at the
   top of a phone.

Each app's files are also read, without a browser:
- **Appearance (Settings: Auto, Light, Dark).** Each page's head sets it before the first paint, each app's Settings
  offers it (`UI.appearance()`), and the two copies of the dark colours in `ui.css` (a dark device, and Dark picked
  in Settings) stay identical. `ui.test.html` checks the choice, the row, its keys and the browser's bar colour.
- **No forced capitals.** No page or shared stylesheet sets `text-transform: uppercase` (medium). See ARCHITECTURE.md, 2l.
- **No tag in a script for the preload scanner to fetch.** An inline script that writes an `img` (or `source`, `video`,
  `link`…) with a `${…}` address in it plainly fails (high): now and then, as the page arrives, Chromium's preload
  scanner reads the middle of a long script as HTML and fetches the placeholder as written. JOURNAL's pictures did, one
  open in twenty: a 404 that failed TODAY's run now and then. Written `\x3cimg`, it is the same to JavaScript and no tag
  to the scanner.
- **Colours come from the palette.** A page, `sync.js` or the personal site must not hold a colour of its own
  (a hex or `rgb()` value): every colour is a token from the top of `ui.css`, which is what gives it a dark form
  and keeps the seven apps the same. White and black are allowed (medium). See ARCHITECTURE.md, decision 2c.

Three checks run once per run:
- **Shared files.** `ui.js`, `ui.css`, `sync.js` and `db.js` must be byte-identical in all seven apps. On `main` a
  shared change lands as seven merges a minute or so apart, so an early merge's run finds the others still on the old
  copy. There the run begins with `node ship.js --shared`, which fetches the other apps' `main` again every 2 minutes, up
  to 3 times (`DRIFT_WAIT`, `DRIFT_TRIES`), before any suite reads their files. A copy that still differs after that is a
  real miss.
- **ui.js unit tests.** The shell's run executes `test/ui.test.html`.
- **Page width.** At 1440 px every page's header has the same left and right edges, so switching pages from the
  bar at the bottom never moves the page. TODAY's column once stopped at 1120 px while the apps went to 1408 px.

## The iPhone lane

`webkit.test.js` opens each app and TODAY in WebKit, the engine inside Safari, on an iPhone 15's screen with a year
of sample data, in light and dark. Two bugs only ever showed on iPhones (TODAY's cards not drawn under the 3D
backdrop, and a seam under the status bar), and the Chromium checks above couldn't see them. It fails the run on:

- **a script error;**
- **a page wider than the screen;**
- **a card laid out but not drawn.** Each card is photographed as it is, then again with the card hidden. If the
  two pictures match, the card was never on screen;
- **a card covered by something else** at its middle;
- **JOURNAL's account menu out of its place** on the Today card (ARCHITECTURE.md 2nn). The sample's year is in one
  account, which has no menu, so the lane adds a trade in a second.

Reduce Motion is on, so the backdrop is a still frame and two shots of the same thing match. WebKit on Linux is not
iOS Safari, so a pass makes an iPhone-only bug less likely, not impossible. An app's run checks that app and TODAY;
the shell's run checks all seven. `BROWSER=chromium CHROME=<path> node webkit.test.js` runs the same checks in
Chromium, for working on the file where WebKit isn't installed.

## How it reads

`look.test.js` fills every app with a year of sample data, then reads each page at 360, 402, 744, 1024 and 1280 px and
each of its sheets at the first and the last width, 104 in all, against the rules in ARCHITECTURE.md 2zz. It fails on:
- **a number cut** from its minus, its fraction or its unit at a line's end; a dot left at a line's start or end; a hyphen
  for a minus; a count over 999 without its comma; a length of time written another way;
- **a gap** between two cards that isn't 14 px, **a card's title** in another size, **text** under 8.5 px;
- **a page or a log that scrolls sideways**, text less than 10 px from its card's edge or over other text, a name cut
  short in a phone's log, one figure left alone on a line under the others, a day that isn't right under its bar;
- **a sheet that doesn't open at its top**, or doesn't open;
- **a button a finger can miss**: under 44 px with the room around it that counts as the button;
- **words in the gray of placeholders** (`--text-muted`, 2c), which is too pale to read.

A page or a sheet is read once it has come to rest, however long that takes on a busy machine. Each line says the app,
the width, the card or sheet and the words. `node look.test.js JOURNAL` reads one app, `WIDTHS=390,1366` other
screens, `AT=2027-01-04T09:45:00` another moment. A new sheet goes in its `SHEETS` table.

Every run also runs `db.test.js`, the tests for `db.js`, the layer that keeps every app's data in IndexedDB.
They cover:
- existing data moving into the database;
- saves landing in both the database and the localStorage copy;
- writes by an app that hasn't updated being taken in;
- a key outgrowing localStorage and living in the database alone, read back on open and by the other apps;
- other tabs hearing about changes, including a key moving mid-read;
- a browser without IndexedDB;
- what an app saves reaching the database whatever the browser does (ARCHITECTURE.md 2kk): a save made after it closed
  the connection (iOS does, in an app left in the background), a save made as the page goes away, and a database that
  answers after the app started without it (its empty copy never saved over the data; the page starts again with it);
- TODAY's Settings › Sample data on a phone-sized TODAY with localStorage nearly full (ARCHITECTURE.md 2kk): after
  every page's database connection was dropped (iOS does), the year of sleep, written last and kept in the database
  alone, and every app's year are there when TODAY opens again (before, the sleep and REWIRE's were gone); loaded,
  removed and loaded again, nothing is left in between, then there is one year in every app, the same to the record
  (before, a second year was added, MIND's sample was another one each time, and the list of keys kept in the database
  lost some, which the next page deleted: MIND's and TRAINING's); and a save the page reloads straight after (sync does
  after a merge) is kept on a slow device, where each write takes 400 ms to land;
- each app registering the worker that makes it open offline, with a database that answers after the page has loaded;
- TODAY's storage card measuring the real limit: no card for a year of data in every app with localStorage 84% full
  (the database holds what doesn't fit), a card when the room the browser gives the site runs low, and, without a
  database, a card naming whatever fills localStorage, data that is none of the apps' included.

Every run also runs `checkin.test.js`, the tests for TODAY's sleep (ARCHITECTURE.md 2q), on a clock the test sets:
Check out saving the bedtime in one tap and opening the night screen (the day's rating, Still up, Not yet with Undo);
the wake screen opening by itself the morning after, counting the sleep from the bedtime (a changed wake time too; a
bedtime after waking refused); the usual bedtime as a guess without a check-out; Clear and Undo; a check-out after
midnight belonging to the night before; and TODAY's Settings: Sample data asking once, then every app loading its year
(LEARN, holding progress, without asking again; an app still on its previous version reloading once; one that never
answers named; TODAY's own year of check-ins and check-outs in place of the ones there), Clear all asking first (Cancel keeps everything) and
Undo bringing every check-in and check-out back, and Back up JSON then Restore giving the same check-ins back (a file
without any is refused). It also covers the hero at the weekend (ARCHITECTURE.md 2x): JOURNAL's ring as the week's
review (Next up opening it, the review closing the ring, a weekday keeping the day's notes), Next up doing what the
app's plan row does (REWIRE's Pick a swap, not Urge), and Your week's best day (5 of 5 before 4 of 4); and REWIRE's danger hour through the day (ARCHITECTURE.md 2y):
Ready, Now, then how it went (through it, an urge beaten, the swap, a slip) and TODAY's "habits left".
And TODAY's header (2ff): ⋮ and the sync cloud side by side, both 44 px circles on a phone, whether TODAY opens first,
after another tab or with a database slow to open, and a tap on ⋮ opening Settings (after another tab the cloud lay on
top of it, and Sync opened instead).
And the sleep history (2z): Today, Week, Month and Year from the Sleep card, each range's bars, rows and figures.
And a check-out, or Sample data's year of sleep, that can't be saved saying why (2kk): "Not saved: …" and "…but not
your sleep: …", where Check out did nothing and Sample data said everything had loaded.
And five ways the sleep screens failed (2q, *Later*): their dark sky lost to the sheets' glass (white on white in the
light appearance), and the ratings and a weight typed readable on it once it is back; Good night left open overnight giving way to the check-in in the
morning (and not at 3 AM); a late check-in (2:30 PM after a check-out; 4 PM, or Add at 9 PM, without one) starting from
your usual wake time, marked as a guess, never "Invalid Date", and a picked time counting; after midnight the card still
on the day (this morning's check-in shown and edited; Add saving the day that is ending, so the coming morning still
asks); and the wake screen fitting a phone in Safari (390 × 664) and an iPhone SE whole, with Start my day on screen
on a shorter one.
And REWIRE's Training session "+ Done" (2aa; saved as "Workout" before, it takes the new name with its history): TRAINING's workout like last time, logged once, counted in REWIRE and TODAY.
And REWIRE's log: values under their headings on a wide screen, the swap and the note in a phone's summary line.
And NUTRITION's ring closing on protein, not the first meal; and the lifting insight weighing each exercise against
its usual (a leg day against an arm day says nothing; the same squat heavier does) (2bb).
And JOURNAL's New trade on a phone: the cursor in Entry, Save on the screen, the costs on one line that opens when $
per point is unknown; and an empty app showing only its welcome card (2cc).
And JOURNAL's pictures (2dd): the sample's last ten trading days with a chart each, the log's thumbnail and the
picture sheet, one added from a file (kept as a JPEG) and one removed (gone from the device), Back up JSON then Clear
all then Restore bringing them back, and a backup's SVG or non-picture refused.
And JOURNAL's mistakes (2ee): the sample's, the Mistakes card with each row's net, count and win rate equal to what
its trades add up to, each row a filter, mistakes saved from the form (and taken off again) and counted in the log,
Export CSV writing them and Import reading them, and a restored file's tags kept as text, 40 characters and eight
mistakes at most. No setup is asked for or shown; one saved before stays with its trade through an edit, and goes out
in the CSV.
And JOURNAL's sample year (2ll): $125,000.00 net, 63.0% won and a 1.90 profit factor on 31 dates over a year, every
trade closed and the daily stop its note sets kept; the ring's net, the tiles and the calendar's amounts whole and in
their places at 1440, 402, 375, 360 and 320 px.
And Sample data running to today (2mm): from TODAY's Settings on December 29, every app's Today and Week has a figure
(JOURNAL, TRAINING and LEARN had none); on 14 other dates and hours (Christmas week, the August week off, holidays,
weekends, just after midnight, late at night) each app's sample has something today and this week and nothing later
than now, JOURNAL's today empty only when its market is shut; and loaded again days later, none of the first one's
notes stay.
And JOURNAL's account (2nn): no menu with trades in one; with two, the Today card's tiles and list say what the account
picked adds up to, worked out from the saved trades, and the page below agrees to the cent, also after a reload; the
menu on the title's row at 402, 360 and 320 px with a long name; a new trade starting in the account, and one saved or
imported under another taking the card there; TODAY's day and week shown for all accounts when the one picked didn't
trade then; on a computer, the focus staying on the menu, a day of 60 trades leaving the tiles and the button under
the title, and its list folded to the last 8 until all are asked for.
And one filled button on each app's first screen, empty and with a year of sample data, REWIRE's habit rows with an Urge of
their own only with two habits to break, a plain one that opens the form on its habit (2cc). The same check scrolls each
app past its main button and back: the page must not move by a pixel (2uu).
And the row of buttons that ends every sheet (2uu): for each app's form, Settings, daily and weekly review, and for TODAY's
Settings, sleep history and the days behind a pattern, at 402 and 1440 px, it must be on screen without scrolling; the
title off the sheet's edge and its date on one line; TODAY's buttons in its own font; a rating's 5 inside its track.
And a focus ring only for the keyboard (2vv): none on JOURNAL's notes opened from TODAY with a tap or on a workout open
again after a reload, and one on the notes' first button when Enter opened them.
And the premium pass (2ff): every log row with one chevron and no Edit or X, a tap on a row opening its entry (in
JOURNAL, MIND, TRAINING, REWIRE, NUTRITION and LEARN), Delete in the entry and Undo bringing it back; haptics on
Android (vibrate) and on an iPhone (the switch control's tick) for a main button and a choice but not an everyday
button, two for a delete, none before the page is touched; a row's "i" saying its title in a toast without toggling
its row; and on a 360 px phone the month bar on one line in September, and LIVE-6513891 whole in its field.

And ready for every day: Settings › Remove takes the sample out of every app and leaves an entry of mine in four of
them, and Undo puts it all back; the same with two old samples merged by sync, where an import and a repeated workout
of mine stay (2oo); New Year's Day closed by name, Sunday 6 PM as Monday's session, a Monday's notes under their own
name once the evening has a trade (2pp); a note typed while a rest, a meditation or an urge runs out on the bar is
kept, and what comes next waits for it (2rr); a week begun on a Friday without missed Mondays, a day at 2 PM saying
what's left of it (2ss), with its date once and no "0 of 1 day on target" before the next morning (2vv); and files as
Tradovate, NinjaTrader and TopstepX export them, each trade's side, size, prices, fees and time compared (2tt).
And an import that asks once for what its file leaves out (2xx): the account and each market's fees, filled in the next
time and not asked again, the trades' net worked out with them, trades imported without them getting them from the same
file with nothing in twice, and Undo taking the whole import out. And JOURNAL working each of 2,400 trades out once
(2ww), however many filters, months and sheets are opened, and again after an edit, a deletion, a new trade or another
rollover, with the page the same as one opened fresh.

And the logs as a timeline (2gg), in all six apps on a 360 px phone: every day starts with its header ("Today",
"Yesterday", "Mon, Dec 7"), 20 rows a page, each under a day giving its time alone, "Page 1 of N" for N twenties with
Previous off, no part of a summary line broken in two; a keyboard press on Next shows page 2 (the next 20 rows, a day
that runs over from page 1 heading it with the same totals) with focus still on Next, and Previous back to page 1
puts focus on Next, Previous being off there. In JOURNAL the first day's total is all of that day's trades in the
view, and sorted by P&L the days go and each row gives its full date. `ui.test.html` checks `F.list` and `UI.segs` on
their own: the days in order from rows out of order, totals over rows on other pages, a day over two pages heading
both, the arrows off at either end, a page past the end showing the last one, no pager when one page holds all, the
year on a day from last year, no days when sorted by value, none at all for no rows, rows whose time can't be read
last under "No date", and empty parts dropped.

And touch (2hh), in all six apps on a phone, with Chrome's own touch input (so `touch-action` and the tap a browser
makes from a touch both count): every column of every chart says what it is and a value, a stretch of days too; a
finger slid across a chart reads the column under it (in the pill, or the card's headline: 2ii), as its title says, and follows it to the right;
lifting puts it away and filters nothing, and a quick tap on a column still filters. A month calendar swiped to the
left shows the next month, a short drag springs back and leaves it where it was, and a swipe to the right goes back.
The edge under the phone header blurs (10 px or more) over at least 70 px. `ui.test.html` checks `UI.readout`'s
splits, a slide on a made-up chart (the pill, the bars lit, one guide line and one dot, the click after it dropped, a
quick tap kept, an up-and-down move not read) and a made-up calendar (a swipe presses its arrow and the new month
slides in, a short one springs back, a day still clicks, an arrow that is off only lets it move a third as far; the
click a swipe ends in dropped even on the month the app drew again, and an arrow inside the calendar still pressed).

And touch (2ii), the same way: in all six apps a chart's reading goes to its card's headline, not the pill, nothing in
the card moves while it reads, and lifting puts the card back as it was (the 2hh check reads whichever of the two
shows). In JOURNAL, MEDITATE, TRAINING, NUTRITION and REWIRE a log row swiped part way stays open over an 88 px
Delete and opens no entry; a tap on it closes it and opens nothing; Delete deletes the row and offers Undo, and Undo
brings it back; past half the row Delete says it will delete, and letting go deletes it at once, with Undo; a tap on
a row still opens its entry; and on an upright tablet, whose log is in the same rows, a row swipes too. LEARN's lessons have no delete and don't swipe. `ui.test.html` checks a made-up chart
card whose bars come before its columns: the label and number say each column (the sign's colour, the column's own
bar lit), a value too long shrinks to 13 px and ends in "…" inside the card, nothing moves, and lifting puts the
card's markup back exactly; and that the swipe's hidden delete (`.ui-lgdel`) never shows, even under an app's button
styles, while the editor's Delete (`.ui-del`) does.

And touch (2jj): in JOURNAL, MEDITATE, TRAINING, NUTRITION and REWIRE a log row swiped part way to the right stays open
over an 88 px Log again and opens nothing; a tap on it opens the app's form on a new entry like that row (a field
carried over, checked per app: JOURNAL's market, MEDITATE's minutes, TRAINING's exercise, NUTRITION's servings or food
name, REWIRE's event or amount), and closing it adds nothing; past half the row it says so and opens at once. A row
held still opens its menu (Edit, Log again, Delete) by it and not under the finger, the row lit, and it stays open on
the lift; its Log again opens a new entry like the row; the finger slid onto Edit and lifted there opens the entry;
a tap beside the menu closes it and opens nothing; its Delete deletes, with Undo. A right-click opens it at the
pointer and Escape closes it; the menu key on a row's chevron puts focus on Edit, the arrows and End move it, and
Escape goes back to the chevron; a tap on a row still opens it. LEARN's lessons neither swipe right nor have a menu.
Numbers (2jj): in every app's page source each number field opens a pad (`type=number` with `inputmode="numeric"`
and a whole step; any other a text field with `inputmode="decimal"`); in MEDITATE a comma typed in a rating becomes a
point, 7.3 (off its 0.5 step, the message naming 7 and 7.5), 11 and "abc" are caught and stop Save, and "7,5" saves as
7.5; in NUTRITION a comma in a food's kcal becomes a point and a macro that isn't a number stops the save, focused.
`ui.test.html` checks the menu on a made-up log (a right-click opens what the row has, lit, at the pointer, the menu
focused; an item runs the row's own button; another app's row keeps the browser's menu; Escape closes it), a decimal
field's comma and checks (and a field with no limits left alone), that `.ui-lgagain`, like `.ui-lgdel`, never
shows, and that a touch press ends at its lift even when something at the window stops the lift going on into the
page. Playwright does that when a tap hits something other than it aimed at, then taps again: in CI's headless shell
the first tap's press ran on, its menu opened with no finger down, and the second tap only closed it, so the 2ff check
timed out on about one run in four.

And what the apps say (2zz), which `look.test.js` can't judge: JOURNAL's log has a trade's note as the word note, on a
phone and on a computer, its hours say AM and PM once each, and its plan has a picture beside the day's notes and the
week's review; REWIRE names a busiest hour only when one hour has more urges than any other, and more than one; MIND
counts its goal weeks from the first session, once they're over; LEARN's bar stays at the top as a lesson scrolls, and its step buttons show
once, along the bottom of a phone and in the bar on a computer.

And what the apps say with few entries, and to someone with no pattern (2aaa). Traders who flip a coin 60 times a day,
made up from a fixed seed, get a pre-market plan that names nothing on a third of mornings or more, and seldom hear of a
high given back; TODAY finds next to nothing in 60 days that have no pattern. A real weak hour, a real give-back and
losers held longer than winners are named. A first week says when it began and lists no day before that, NUTRITION's
review keeps a running day out of its averages, one urge or one session makes no habit, a slip leaves REWIRE's ring open
on TODAY, and all six calendars mark today. `UI.apart`, `UI.lead` and the weeks a review compares with have their own
unit tests (`ui.test.html`).

Every run also runs `sync.test.js`: REWIRE synced between devices through a gist the test answers for GitHub. Sample
data from TODAY replaces your own habit and note on every device; a device joining keeps the gist's good habits (its
empty start used to wipe them everywhere) and keeps what it logged before joining.
And LEARN's progress kept through what a phone does to sync (ARCHITECTURE.md 2kk): an upload that fails, then one that
works (the lesson done and the goal changed in between stay, there and on a device joining); a database connection the
browser closed; a merge the device can't save (not uploaded, and no reload loop: it was 77 opens in 12 s); and a
database that never answers (the cloud says so).
And six ways an entry could be lost, or the cloud be red for nothing (2qq): two devices uploading in the same second;
JOURNAL open twice, each page taking on what the other saved; four fills alike to the second; localStorage emptied by
the phone, where the next sync deleted every record on every device; the same records in another order, never uploaded
again; and a dropped signal (tried again, no red) against a token that ran out (red, and replaced in the sheet). And a
year of trades still going up on a signal that takes longer than a minute for it.
And a year of 60-trade days kept quick and small (2ww): from February 2027 what goes up is packed, then only what
changed, and every form is read; trades typed one by one each go up under 1 KB, and a device joining has them all; with
nothing changed a sync reads nothing again; four uploads in a row that each met another device's still end with
everything on both; an entry listed twice is one entry, kept; and on 12,000 made-up pairs of edits the merge loses
nothing recorded, brings nothing deleted back and leaves both devices the same.
And what a weak signal does (2qq): an upload that got there and was never answered, the app closed after it or not,
undoes no correction and brings back no deleted entry; an entry goes up as you leave the app. `exchange.js` takes this
further: two or three made-up devices, run on `sync.js`'s own code with a made-up GitHub, make, edit and delete entries
at random and sync at the same moment, while requests and answers get lost, pages close half way and a device's
database fails for a while. In the end every entry and edit has to be on every device, every deleted one gone, and
nothing left to send. It says what happened to the first entry that isn't. `exchange(source, { rounds, devices, lost,
seed })` runs more rounds, or others.
And the sample taken out on one device (2oo): after a round of syncs both hold one session and one trade, the ones
added on each, and nothing of the sample comes back.
Then TODAY on a second device, which takes what sync brings without reloading: Undo on a check-out sync brought, the
same night checked out again, and Delete check-ins all work, there and on the other device (before, none did); a
device that lost an app's data gets it back and its next entry deletes nothing (before, every record went, on every
device); and two entries the same in all but id, logged in the same minute, are both kept.

Every run also runs `learn.test.js`: LEARN's Tableau lessons quote figures from "the apps' samples", the other apps'
sample years as LEARN's tables show them. On a clock the test sets it loads every sample, works each figure out again
from LEARN's own tables (the trades, the joins, the contracts' ratios, the green and red days, the snacks…) and checks
it against the number the lesson's answer gives, within the lesson's rounding ("about"). A sample that changes, or a
figure edited without working it out, fails here. The samples run a year back from the day, so a figure that names a
contract or a third place is said as a pattern instead; `DATES=2026-12-28T18:00:00,2027-03-15T18:00:00` tries other days.
Then what LEARN keeps of what you do: inside TODAY, an open lesson's minutes reach TODAY when you go to another tab
(it got no visibilitychange there) and the time in another app isn't counted; a done lesson's quiz is recorded; and a
key that can't be saved doesn't stop the others (the lesson just done stays your last one).

Every page carries a Content Security Policy (ARCHITECTURE.md 2v) naming each of its inline scripts by SHA-256.
After editing a page's own script, bring the fingerprints up to date with `node csp.js --fix <the app's checkout>`
(`node csp.js <checkout>` only checks). `ship.js` fails on a stale, missing or loosened policy and on any script the
policy refuses during its runs; the iPhone lane also checks that an injected handler, link and script are refused in
WebKit.

Every run also runs `stored.test.js`: saved data is never markup (ARCHITECTURE.md 2u). It loads every app's sample
year (plus what the samples don't have: JOURNAL's daily plans, LEARN's pinned videos and drafts, a REWIRE tick from
another app, a week of check-ins), plants a marker in every saved text, then in every saved number, the way a restored
backup or a synced copy could hold anything there, and opens each app, its header's sheets, the views that once let one
in and TODAY with every app's frame. A marker that becomes an attribute or an element in a page, or runs, fails the run
with where it was saved and what showed it.

Every run also runs `personal.test.js`, the tests for the personal homepage (`personal/`). It links into every
app, so a change in any repo can break it. It also checks the launch image `ui.js` offers in Safari on a phone, on
the homepage, TODAY and every app (ARCHITECTURE.md 2e), and that TODAY's plan shows each app's picture and lets
only plain shapes into the page (2h), that an update takes over on the first reopen (2i) and that a running workout
goes down to the bar and back (2j). Any failure there fails the run. See `personal/README.md`.

The CDN, fonts and video hosts are blocked in every run, so results don't depend on the network. The apps must
start without them anyway.

| Severity | Meaning | Fails the run |
|---|---|---|
| high | A crash, a missing file, offline start-up broken, shared files drifted, layout overflow, whole-page restyles on mouse moves | yes |
| medium | Serious accessibility issues, manifest gaps, small touch targets | no, shown as warnings |
| low | Minor accessibility issues, polish | no, listed in the log |

Zoom is turned off on purpose, so axe's `meta-viewport` rule is ignored (`ACCEPTED` in `ship.js`).

## What runs where

- **An app's PR** checks that app plus the TODAY shell, because the shell reads every app's data.
- **A PR in this repo** checks all seven apps, because the harness and the shared files live here.

Each run serves the apps side by side from one local origin, the way GitHub Pages does:
- The repo under test is used as checked out.
- Every other app comes from `main`. If that repo has a branch with the same name as the PR's branch, that branch
  is merged in first. A change made across repos on one branch (a shared-file update, say) is then tested together.

The workflows run in Playwright's own container image (`mcr.microsoft.com/playwright`), the same version as the
`playwright` pinned in `package.json`: Chromium, WebKit and their system packages are already in it, so a run installs
nothing from Ubuntu's package servers. Bump the image tag in all seven workflows together with that pin.

`all.sh` runs every suite, four at a time, the longest first (`checkin.test.js` in four parts, `PART=1/4` to `4/4`,
`sync.test.js` in two), and prints each one's log in one piece. One after another they took 24 minutes, close enough to
an app's 25-minute limit that four runs on `main` which had first waited for the other apps' merges were cut off a
minute before their end. A check still waiting after four minutes fails, so one that hangs is named.

`ci.sh` runs them on New York time, where the apps are used (`TZ`): on the runners' own clock, UTC, a day worked out in
the wrong time zone still comes out right. Run locally they take this computer's. What a run downloads from GitHub is
tried four times.

## Run it locally

```sh
cd test && npm ci
BRANCH=main bash site.sh nutrition ../../nutrition   # site/ with every app; nutrition from your checkout
SITE=$PWD/site bash all.sh nutrition                 # every suite: nutrition and TODAY (ISIONXXX: all seven)
SITE=$PWD/site node ship.js nutrition ISIONXXX       # one suite; no app names for all seven
SITE=$PWD/site node personal.test.js                 # the personal homepage
SITE=$PWD/site node checkin.test.js                  # TODAY's sleep (check-out and check-in)
SITE=$PWD/site node learn.test.js                    # LEARN's figures from the apps' samples
SITE=$PWD/site node stored.test.js                   # saved data stays text in every app and TODAY
SITE=$PWD/site node look.test.js                     # how every page and sheet reads, at five widths
node csp.js --fix ../../MEDITATE                     # after editing an app's own script: its policy's fingerprints
```

- `site.sh` clones the other apps from GitHub.
- To test local checkouts of every app, point `SITE` at a folder with one folder per app instead: `ISIONXXX`,
  `JOURNAL`, `MEDITATE`, `TRAINING`, `nutrition`, `data-analytics`, `rewire`. Symlinks are fine.
- The results are also written to `test/out/<APP>.json`.

## Adding to it

- A new app needs:
  - an entry in `APPS` in `ship.js`, with the expression that loads its sample data;
  - a line in `site.sh`;
  - the workflow file in its repo.
- A check that only matters for one app belongs in that app's section of `ship.js`, keyed on `app`.
