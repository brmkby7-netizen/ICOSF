# Hifz: Quran memorization

A small installable web app (PWA) for memorizing the Quran ayah by ayah. You can use it on your phone or computer, and it needs no account. Progress is stored only on the device.

## Features

- **Today** (the first tab): pick up where you left off and see your week.
  - **Session cards** you swipe through (with page dots): *Memorize* (your range, its page, when you last practised; the round play button opens it and starts playing), *Revise* (ayat due; play goes straight into the review), *Continue reading* (the page you were on), and recent surahs. A ring around each play button shows progress. On a first visit: Al-Fatihah to start.
  - **This week**: your streak with the last seven days, and the daily page goal as a ring; a line with ayat memorized and pages passed leads to Progress. The date is shown in both the Gregorian and Hijri calendars. Settings opens from the ⚙ in the top right.
- **Two ways to read**:
  - On the surah page, the text can be **Ayah by ayah** (a card per ayah with translation, play, timing and ✓) or **Page** (running text like the Mushaf, page by page, with page and juz; tap an ayah to hear it, memorized ayat have green markers, Hide text works too).
  - **Read** (the third tab): the Mushaf page by page across the whole Quran, with surah banners and the basmala, the surah and juz at the top of each page, and the page number below. Turn pages with the buttons, the arrow keys or a swipe (towards the right for the next page, as in a mushaf); text size A−/A+. "Memorize …" opens exactly the ayat on the page. The reader remembers your page, and turning pages doesn't add steps to Back.
- **Landscape and wide screens**: the reader shows two facing pages like an open mushaf (the odd page on the right); the surah page puts practice in a column beside the text; Today shows two session cards at a time; on landscape phones the tab bar is compact (icon beside the label) and nothing sits under the notch.
- **Memorize** (the second tab): find a surah by **surah** (search by name, number or Arabic), by **juz** (opens at the juz's first ayah), or **go to a page** of the 604-page Mushaf (shows what's on it; opens with that page as the range).
- **Navigation**: four tabs, one per way of studying: **Today**, **Memorize** (surahs, juz, pages and the surah pages), **Read** (the Mushaf, at your last page) and **Revise** (with **Progress** in its top bar). Settings opens from Today's top bar. Each tab keeps its place, so switching away and back returns you where you were; Back goes back (to where you came from, named after it) and the list is where you left it; tapping the tab you're on returns to its first page, then to the top; the phone's Back gesture closes an open sheet first; every page has its own title; an unknown address goes to Today. Pages can be linked directly (e.g. `#/surah/78/p583`, `#/surah/2/a142`, `#/read/582`).
- **Range practice**: choose a range (say ayat 1–5), how many times each ayah repeats, and how many times to read the linked ayat together. With each ayah ×3 and linking ×2:
  1. Ayah 1 ×3
  2. Ayah 2 ×3, then 1–2 together ×2
  3. Ayah 3 ×3, then 1–3 together ×2
  4. …and so on, up to 1–5 together ×2
  5. Then 1–5 keeps repeating together (with your pause between repeats) until you tap **Move on** or Stop. The player shows "on repeat" and how many times it has gone round.
- **Understand before you memorize**: under the range you pick, the surah page shows what those ayat are about, from classical tafsir only (nothing AI-written):
  - **Flow of the passage**: Ibn Kathir's section headings with the ayat each one covers (for example 78:1–5 "Refutation against the Idolators' Denial of the Occurrence of the Day of Judgement", then 6–16 "Mentioning Allah's Power…"). Tap one to read that part of the tafsir.
  - **Story and reason for revelation**, where Ibn Kathir tells one (for example why Surat Ad-Duha was revealed).
  - **In brief**: the short explanations from Tazkirul Quran (Maulana Wahiduddin Khan).
  - **Read the tafsir**: the full Ibn Kathir (Abridged) text for the range, in a sheet, with the Arabic it quotes. **About this surah** shows Ibn Kathir's introduction when the range starts at ayah 1.
  - **Move on** shows the meaning of the next ayah before you add it, and says when it starts a new section. After moving on, the card leads with the new ayah.
  - **Meaning hints**: in Test yourself ("Meaning" shows the current ayah's translation) and in Revise ("Meaning", next to "First word": the first ayah's translation and the passage's flow).
  - The texts are loaded from Quran.com when needed (they aren't bundled), and stay available offline once loaded. Ibn Kathir's sections are matched to ayat by the Arabic they quote: 99.9% of ayat fall in a section (surah 105 has no Ibn Kathir text on Quran.com, so only Tazkirul Quran is shown there).
- **Pages (Madinah Mushaf, 604 pages)**, for a goal like one page a day:
  - **Today's page**: one tap sets the range to the next page of the surah you haven't passed yet (pages whose ayat you ticked ✓ are skipped). Below it: how much you passed today.
  - **From page / To page**, next to From ayah / To ayah: pick whole pages and the ayat follow.
  - **Page progress** under the range: each page the range touches, as a bar of its ayat (green = recited in Test yourself with no mistakes), "Passed" once it counts, and **Test page N** to test exactly that page.
  - **A page counts** when you recite all of it (the part in the open surah) in Test yourself with no missed or wrong words; tajweed notes don't stop a pass. The test summary says which pages passed, which had slips, and which were only partly covered. The speech model sometimes marks a correct word red: tap it and choose **I said this correctly**, and the result is checked again.
  - **Next page**, next to Move on: on to the following page (or the rest of the page the range ends in), built up ayah by ayah, then on repeat; the ayat you leave go to Revise.
  - Pages that hold the end of one surah and the start of the next are handled one surah at a time.
- **Move on**: when you're ready, the range slides forward by one ayah without starting over. You read the new ayah (6) ×3, then the new range (2–6) together, on repeat until you move on again. Move on is always on the player bar while a range plays, on every tab, so you can read the Mushaf or check Today and still move on. The range is saved per surah, so you can pick up another day. There's an optional pause after each repeat so you can recite.
- **Revise** (spaced repetition): when Move on drops an ayah from the range, it joins Revise automatically. It comes back later that day, the next morning, then after 2, 3 and 7 days, then roughly doubling, but never longer than a maximum gap (30 days by default). Ayat you tick ✓ as already memorized join the long-term rotation; ticking a whole surah spreads it over two weeks. The Revise tab lists due passages, long-term ones first, up to a daily limit, and says when you're behind. Each review: recite from memory (with an optional first-word hint or Listen), reveal, tap any ayah you slipped on (it comes back tomorrow), then grade Forgot / Hard / Good / Easy. Progress shows ayat in Revise and weak spots.
- **Fix an ayah's timing** (any reciter): tap the clock icon next to an ayah to nudge its start or end, listen to check, or play around the ayah and tap "Start is here" / "End is here". Neighbouring edges can move with it; fixes are saved per reciter and can be reset.
- **Test yourself (recitation check)**: recite a range from memory and the app listens on the device. Each word you get right is revealed; missed or wrong words turn red; tajweed and single-sound points get a soft orange underline you can tap for the explanation (for example "necessary madd too short: 3 counts instead of 6"). It follows you from ayah to ayah, notices a skipped word or ayah, handles stops and restarts, and offers to send ayat with mistakes to Revise. Uses the open HisnLabs tajweed-v2 speech model (Apache-2.0) with ONNX Runtime Web; a one-time 37 MB download, then it works offline and your voice never leaves the phone. Tested on professional recordings: about 97% of skipped words caught, about 2% of correct words falsely flagged red.
- **Hide text** on the surah page: blur the Arabic and tap an ayah to check yourself.
- **Reciters**: every mp3quran.net Hafs recording with published ayah timings (about 100, including Alafasy, Al-Sudais, Al-Shuraim, Al-Husary, Al-Minshawi, Abdul Basit, Al-Ghamdi, Al-Ajmi, Al-Dosari, Maher Al-Muaiqly) loops ayat straight away. The list is loaded live, with well-known reciters grouped first. Tap **Reciter** to open the list and search by name in English or Arabic. The search forgives the different ways names are spelled ("Sudais" finds Alsudaes, "Alafasy" finds Alafasi, "Muaiqly" finds Al Meaqli, "السديس" or "عبد الباسط" work too); press Enter to pick the top match. Tap the ☆ next to a reciter to make them a favorite: favorites are listed first in the sheet, come first among equal search matches, and appear as chips under the Reciter row so you can switch with one tap. You can change reciter while a session is playing: it carries on from the start of the current step with the new reciter's audio and timings (and stays paused if it was paused). If the new reciter can't play that range, playback stops and the app says why. Details for the original two:
  - **Idris Abkar**: all 114 surahs. Ayah timings come from mp3quran.net, so looping works straight away.
  - **Islam Sobhi**: 109 surahs. mp3quran.net doesn't publish ayah timings for this recording, so you mark them once per surah: tap along while the surah plays, once when ayah 1 begins and once at the end of each ayah. The timings are saved on the device. You can save part-way and continue later, or re-mark at any time.
- **Ayah-by-ayah reading view** in Uthmani script using the KFGQPC Uthmanic Script Hafs font (the Madinah Mushaf font), with tajweed colors and a color key. Tajweed colors and the English translation (Saheeh International) can each be turned off (Saheeh International). The ayah being recited is highlighted, and the page can scroll to follow it.
- **Progress**: mark single ayat or whole surahs as memorized, and see your totals by surah and by juz.
- **Offline**: the app itself, plus any Quran text and timings you've already opened, are cached for offline use. You can also save a surah's audio for offline playback.
- **The player follows you**: on a surah page, before anything plays, a bar at the bottom shows your range with a play button (tap the range to change it); it steps aside while the page's own Start button is in view. While you listen, it tucks into a small pill after a moment so the text has the room. Scrolling, tapping the pill or pausing brings the whole bar back (with Move on), and it tucks again when you stop scrolling. With a mouse, it stays open while the pointer is over it; with the keyboard, while it has focus.
- **Apple-style interface**: the system font, large titles that collapse into a translucent top bar, a bottom tab bar (Today, Memorize, Read, Revise), grouped inset lists, iOS switches, a floating mini player and bottom sheets.
  - **Accessible**: all text meets WCAG AA contrast (4.5:1) in light and dark mode (secondary text, the green tint and red text are a step deeper than iOS's defaults for that reason); every control has a tap area of at least 44×44 points; visible focus rings; reduced motion respected.
  - **One clear path on the surah page**: choose what (Today's page, or the range *By ayah* / *By page*), understand it (tafsir), how (Repetition, folded into one summary row), then go: one primary button (Start), Move on and Next page side by side, Test yourself below.
- **Keeps going when the phone sleeps**: within a session the audio never stops between repeats. It jumps silently from ayah to ayah and plays muted through the "pause to recite" gaps, because a phone suspends a page whose audio has stopped. If something else interrupts it (a call, another app), it shows as paused and Play (in the app or on the lock screen) carries on from the same place. **Keep screen on** (Settings, on by default) stops the phone from sleeping while a session plays or Test yourself is listening.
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
| Surah list, KFGQPC-encoded text (`qpc_hafs`), tajweed markup, translation, juz boundaries | `api.quran.com/api/v4` |
| Recitation audio (whole-surah MP3s) | `cdn.mp3quran.net` |
| Reciter surah lists, Idris Abkar ayah timings | `mp3quran.net/api/v3` |
| Tafsir: Ibn Kathir (Abridged, id 169), Tazkirul Quran (id 817) | `api.quran.com/api/v4/tafsirs/{id}/by_chapter/{surah}` (loaded at runtime) |
| Madinah Mushaf page of every ayah | `data/pages.json` (from Quran.com's page numbers) |

The audio is one MP3 per surah. Ayah segments are played by seeking to each ayah's start time and stopping at its end time.

## Code layout

```
index.html            app shell and settings dialog
css/styles.css        design tokens (light/dark) and layout
js/app.js             router and views: surah list, surah/practice, marking, progress
js/player.js          segment player and practice sessions (cumulative / single ayah / whole surah)
js/marker.js          tap-to-mark ayah timings
js/revision.js        revision scheduler (spaced repetition) and today's plan
js/context.js         classical tafsir for a range: flow, story, brief, full text; Mushaf pages
js/search.js          reciter search (English and Arabic, spelling-tolerant)
js/pages.js           Mushaf pages: ayat per page, pages passed in tests, today's page
js/nav.js             navigation: a stack per tab, Back, scroll positions, sheets that close on Back
js/activity.js        days practised (streak, last seven days)
js/recite/            recitation check: engine (rules), mel (spectrogram), worker (model), mic, session, client
models/tajweed-v2/    speech model (Apache-2.0, see NOTICE.md)
vendor/onnxruntime-web/  ONNX Runtime Web 1.30 (MIT)
data/phonetic/        expected pronunciation of every ayah (generated)
js/api.js             Quran.com and mp3quran.net clients, offline audio
js/storage.js         localStorage: settings, memorized ayat, timings, backup
js/ui.js              helpers and icons
sw.js                 service worker (offline cache)
fonts/                KFGQPC Uthmanic Script Hafs (unmodified; free to use and
                      redistribute under the King Fahd Complex licence in the font)
```

## Adding a reciter

Add an entry to `RECITERS` in `js/api.js` with the reciter's mp3quran reciter id, moshaf id and server URL. If mp3quran publishes timings for that recording (see `https://mp3quran.net/api/v3/ayat_timing/reads`), set `timingRead` to its read id. Otherwise leave it `null`, and users will mark the timings themselves.
