# Hifz: Quran memorization

A small installable web app (PWA) for memorizing the Quran ayah by ayah. You can use it on your phone or computer, and it needs no account. Progress is stored only on the device.

## How the app fits together

Four tabs at the bottom. Everything else opens from one of them, and Back always returns to where you came from.

```
Today
├── Memorize card ── the surah screen (its play button: the surah screen, playing)
├── Revise card ──── Revise (its play button: straight into revising)
├── Continue reading card ── Read, at your page
├── This week, and "N ayat memorized" ── Progress
└── Settings (top right)

Memorize
└── choose a surah (by surah, juz or page) ── the surah screen

Read
└── the Mushaf page by page ── "Memorize …" ── the surah screen, with that page's ayat

Revise
└── Start revising (or Revise on one passage) ── recite, reveal, grade
```

**The surah screen** is one page per surah. From top to bottom: the surah's name; one row with what you're practising ("Ayat 34–41 · Idris Abkar · each ayah 3×, then together 2× · Change"); **Start**; and the ayat with their translation. **Change** opens the Practice sheet: reciter, which ayat (Today's page, by ayah or by page) and how they repeat. Changes are saved straight away; if the range is playing, Done starts it again with them.

**The player bar** appears at the bottom once something plays and holds every control, on every tab: Pause, Stop, and for a range you're memorizing **Move on**, **Next page**, or **Finish** at the end of the surah. Each button exists once and does the same thing wherever you are. Tapping the bar's title opens the surah screen.

**What counts as memorized**: an ayah joins Revise when you move past it (Move on, Next page or Finish), and from then on it counts as memorized on Today and in Progress.

## Features

- **Today** (the first tab): pick up where you left off and see your week.
  - **Session cards** you swipe through (with page dots): *Memorize* (your range, its page, when you last practised; the round play button opens the surah screen and starts it, exactly like Start), *Revise* (ayat due; play goes straight into revising), *Continue reading* (the page you were on), and recent surahs. A ring around each play button shows progress. On a first visit: Al-Fatihah to start.
  - **This week**: your streak with the last seven days; a line with the number of ayat memorized leads to Progress. The date is shown in both the Gregorian and Hijri calendars. Settings opens from the gear in the top right.
- **Read** (the third tab): the Mushaf page by page across the whole Quran, with surah banners and the basmala, the surah and juz at the top of each page, and the page number below. Turn pages with the buttons, the arrow keys or a swipe (towards the right for the next page, as in a mushaf), or type a page number between the buttons; text size A−/A+. "Memorize …" opens the surah screen with exactly the ayat on the page. The reader remembers your page, and turning pages doesn't add steps to Back.
- **Landscape and wide screens**: the reader shows two facing pages like an open mushaf (the odd page on the right); Today shows two session cards at a time; on landscape phones the tab bar is compact (icon beside the label) and nothing sits under the notch.
- **Memorize** (the second tab): find a surah by **surah** (search by name, number or Arabic), by **juz** (opens at the juz's first ayah), or **go to a page** of the 604-page Mushaf (shows what's on it; opens with that page as the range).
- **Navigation**: four tabs, one per way of studying: **Today**, **Memorize**, **Read** and **Revise**. Settings and Progress open from Today. Each tab keeps its place, so switching away and back returns you where you were; Back goes back (to where you came from, named after it) and the list is where you left it; tapping the tab you're on returns to its first page, then to the top; the phone's Back gesture closes an open sheet first (the top one, when the reciter list is open over the Practice sheet); every page has its own title; an unknown address goes to Today. Pages can be linked directly (e.g. `#/surah/78/p583`, `#/surah/2/a142`, `#/read/582`).
- **Range practice**: choose a range (say ayat 1–5), how many times each ayah repeats, and how many times to read the ayat together. With each ayah ×3 and together ×2:
  1. Ayah 1 ×3
  2. Ayah 2 ×3, then 1–2 together ×2
  3. Ayah 3 ×3, then 1–3 together ×2
  4. …and so on, up to 1–5 together ×2
  5. Then 1–5 keeps repeating together (with your pause between repeats) until you tap **Move on** or Stop. The player shows "on repeat" and how many times it has gone round.
- **While it plays**: the surah screen shows the ayat of the range, each with the English translation (Saheeh International) under the Arabic. The ayah being recited is highlighted and kept in view; if you scroll, it leaves the scrolling to you for a few seconds, and Move on goes straight to the first ayah of the new range.
- **Move on** (player bar): when you're ready, the range slides forward by one ayah without starting over: 1–5 becomes 2–6, which plays together from its first ayah (2), on repeat until you move on again. The ayah that leaves the range (1) goes to Revise. The range is saved per surah, so Start picks up there another day. There's an optional pause after each repeat so you can recite.
- **Pages (Madinah Mushaf, 604 pages)**:
  - **Today's page** (Practice sheet): one tap sets the range to the next page of the surah with ayat not yet memorized.
  - **From page / To page** (Practice sheet, *By page*): pick whole pages and the ayat follow.
  - **Next page** (player bar, next to Move on): on to the following page (or the rest of the page the range ends in), built up ayah by ayah, then on repeat; the ayat you leave go to Revise.
  - Pages that hold the end of one surah and the start of the next are handled one surah at a time.
- **Finish** (player bar, at the last ayah of a surah): the last range goes to Revise and playback stops.
- **Revise** (spaced repetition): ayat you move past join Revise automatically. Each comes back later that day, the next morning, then after 2, 3 and 7 days, then roughly doubling, but never longer than a maximum gap (30 days by default). The Revise tab lists due passages, long-term ones first, up to a daily limit, and says when you're behind. **Start revising**, a passage's **Revise** button and the Revise card on Today all start the same review (from that passage on). Each review: recite from memory (with an optional first-word hint or Listen), reveal, tap any ayah you slipped on (it comes back tomorrow), then grade Forgot / Hard / Good / Easy.
- **Reciters**: every mp3quran.net Hafs recording with published ayah timings (about 100, including Alafasy, Al-Sudais, Al-Shuraim, Al-Husary, Al-Minshawi, Abdul Basit, Al-Ghamdi, Al-Ajmi, Al-Dosari, Maher Al-Muaiqly) loops ayat straight away. The list is loaded live, with well-known reciters grouped first. Tap **Reciter** in the Practice sheet to open the list and search by name in English or Arabic. The search forgives the different ways names are spelled ("Sudais" finds Alsudaes, "Alafasy" finds Alafasi, "Muaiqly" finds Al Meaqli, "السديس" or "عبد الباسط" work too); press Enter to pick the top match. Tap the star next to a reciter to make them a favorite: favorites are listed first in the list, come first among equal search matches, and appear as chips under the Reciter row so you can switch with one tap. You can change reciter while a range is playing: it carries on from the start of the current step with the new reciter's audio and timings (and stays paused if it was paused). If the new reciter can't play that range, playback stops and the app says why. Details for the original two:
  - **Idris Abkar**: all 114 surahs. Ayah timings come from mp3quran.net, so looping works straight away.
  - **Islam Sobhi**: 109 surahs. mp3quran.net doesn't publish ayah timings for this recording, so you mark them once per surah: tap along while the surah plays, once when ayah 1 begins and once at the end of each ayah. The timings are saved on the device. You can save part-way and continue later, or re-mark at any time.
- **Uthmani script** in the KFGQPC Uthmanic Script Hafs font (the Madinah Mushaf font), with tajweed colors (they can be turned off in Settings).
- **Progress** (from Today): ayat memorized (in Revise, plus any ticked in an earlier version of the app), by surah and by juz, and Revise's weak spots.
- **Offline**: the app itself, plus any Quran text and timings you've already opened, are cached for offline use. You can also save a surah's audio for offline playback.
- **The player follows you**: while you listen, the bar tucks into a small pill after a moment so the page has the room (on the surah that's playing it stays open). Scrolling, tapping the pill or pausing brings the whole bar back (with Move on), and it tucks again when you stop scrolling. With a mouse, it stays open while the pointer is over it; with the keyboard, while it has focus.
- **Apple-style interface**: the system font, large titles that collapse into a translucent top bar, a bottom tab bar (Today, Memorize, Read, Revise), grouped inset lists, iOS switches, a floating mini player and bottom sheets.
  - **Accessible**: all text meets WCAG AA contrast (4.5:1) in light and dark mode (secondary text, the green tint and red text are a step deeper than iOS's defaults for that reason); every control has a tap area of at least 44×44 points; visible focus rings; reduced motion respected.
  - **One clear path on the surah screen**: one row says what you're practising (Change opens the Practice sheet), one primary button starts it, and every control while it plays is in the player bar.
- **Keeps going when the phone sleeps**: within a session the audio never stops between repeats. It jumps silently from ayah to ayah and plays muted through the "pause to recite" gaps, because a phone suspends a page whose audio has stopped. If something else interrupts it (a call, another app), it shows as paused and Play (in the app or on the lock screen) carries on from the same place. **Keep screen on** (Settings, on by default) stops the phone from sleeping while a session plays.
- Light and dark mode, playback speed, lock-screen media controls, and backup export/import (Settings).

## Running it

It's a static site with no build step. Serve the `quran-app/` folder over HTTP:

```sh
cd quran-app
python3 -m http.server 8000
# open http://localhost:8000
```

Opening `index.html` directly from disk won't work, because ES modules and the service worker both need HTTP. To publish it, host the folder on any static host (GitHub Pages, Netlify, Cloudflare Pages). Installing it as an app requires HTTPS.

## Data sources

| What | Source |
| --- | --- |
| Surah list, KFGQPC-encoded text (`qpc_hafs`), tajweed markup, translation (Saheeh International, loaded on the surah screen), juz boundaries | `api.quran.com/api/v4` |
| Recitation audio (whole-surah MP3s) | `cdn.mp3quran.net` |
| Reciter surah lists, Idris Abkar ayah timings | `mp3quran.net/api/v3` |
| Madinah Mushaf page of every ayah | `data/pages.json` (from Quran.com's page numbers) |

The audio is one MP3 per surah. Ayah segments are played by seeking to each ayah's start time and stopping at its end time.

## Code layout

```
index.html            app shell and settings dialog
css/styles.css        design tokens (light/dark) and layout
js/app.js             router and views: Today, surah list, the surah screen and Practice sheet, player bar, Read, Revise, marking, progress
js/player.js          segment player and practice sessions (cumulative / single ayah / whole surah)
js/marker.js          tap-to-mark ayah timings
js/revision.js        revision scheduler (spaced repetition) and today's plan
js/search.js          reciter search (English and Arabic, spelling-tolerant)
js/pages.js           Mushaf pages: ayat per page, what's on a page, today's page
js/nav.js             navigation: a stack per tab, Back, scroll positions, sheets that close on Back
js/activity.js        days practised (streak, last seven days)
js/api.js             Quran.com and mp3quran.net clients, offline audio
js/storage.js         localStorage: settings, ranges, Revise schedule, timings, backup
js/ui.js              helpers and icons
sw.js                 service worker (offline cache)
fonts/                KFGQPC Uthmanic Script Hafs (unmodified; free to use and
                      redistribute under the King Fahd Complex licence in the font)
```

## Adding a reciter

Add an entry to `RECITERS` in `js/api.js` with the reciter's mp3quran reciter id, moshaf id and server URL. If mp3quran publishes timings for that recording (see `https://mp3quran.net/api/v3/ayat_timing/reads`), set `timingRead` to its read id. Otherwise leave it `null`, and users will mark the timings themselves.
