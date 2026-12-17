import * as api from './api.js';
import * as store from './storage.js';
import { Player } from './player.js';
import { renderMarker } from './marker.js';
import * as revision from './revision.js';
import { searchReciters } from './search.js';
import * as pages from './pages.js';
import * as nav from './nav.js';
import * as activity from './activity.js';
import { $, esc, arNum, fmtDuration, maxContiguous, toast, icons } from './ui.js';

const TOTAL_AYAT = 6236;
const view = $('#view');
const bar = $('#player');
const player = new Player();

let settings = store.getSettings();
let chapters = [];
let current = null; // { num, chapter, verses, timings, audioUrl }
let cleanup = null;

player.setRate(settings.speed);
applyTheme();

// ---------- helpers ----------

function saveSettings(patch) {
  settings = { ...settings, ...patch };
  store.saveSettings(settings);
}

function applyTheme() {
  document.documentElement.dataset.theme = settings.theme;
}

async function ensureChapters() {
  if (!chapters.length) chapters = await api.getChapters();
}

const loading = (label = 'Loading…') => `<div class="loading" aria-busy="true"><span class="spinner"></span>${esc(label)}</div>`;

const notice = (text, actions = '') =>
  `<div class="notice"><p>${text}</p>${actions ? `<div class="btn-row">${actions}</div>` : ''}</div>`;

function errorView(err) {
  const offline = !navigator.onLine;
  return `<div class="empty">
    <h2>${offline ? 'You’re offline' : 'Something went wrong'}</h2>
    <p class="muted">${offline
      ? 'This page hasn’t been saved for offline use yet. Connect to the internet and try again.'
      : esc(err?.message || 'Please try again.')}</p>
    <button class="btn" onclick="location.reload()">Try again</button>
  </div>`;
}

const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
// Precise percentage for headline numbers, so a few ayat don't read as 0%.
const pctLabel = (a, b) => {
  const p = b ? (a / b) * 100 : 0;
  if (p === 0 || p >= 10) return `${Math.round(p)}%`;
  return `${p < 0.1 ? '<0.1' : p.toFixed(1)}%`;
};
const progressBar = (p) => `<span class="bar" role="progressbar" aria-valuenow="${p}" aria-valuemin="0" aria-valuemax="100"><i style="width:${p}%"></i></span>`;

// ---------- router ----------

const PAGES = new Set(['', 'surahs', 'surah', 'session', 'read', 'mark', 'revise', 'today', 'review', 'progress', 'settings']);   // session, today: old addresses

// One page at a time: if the address changes while a page is still loading, the newer address is shown
// once it finishes (otherwise a slow page could finish last and cover the one you asked for).
let routing = null;
let routeAgain = false;
async function route() {
  if (routing) { routeAgain = true; return routing; }
  routing = (async () => {
    do { routeAgain = false; await routeOnce(); } while (routeAgain);
  })();
  try { await routing; } finally { routing = null; }
}

async function routeOnce() {
  if (cleanup) { cleanup(); cleanup = null; }
  setupBefore = null;   // leaving the page: closing the Practice sheet doesn't restart anything
  nav.closeSheets();
  if (!player.session) hideBar();
  const [page, arg, arg2] = location.hash.replace(/^#\/?/, '').split('/');
  if (!PAGES.has(page)) { location.replace('#/'); return; }   // an unknown address: Today
  if (page === 'today') { location.replace(`#/revise${arg ? `/${arg}` : ''}`); return; }   // the old address of Revise
  if (page === 'session') { location.replace(`#/surah/${arg}`); return; }   // the old address of a playing surah
  for (const a of document.querySelectorAll('[data-nav]')) {
    const on = a.dataset.nav === nav.activeTab();
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  updateDueBadge();
  try {
    if (page === 'settings') settingsView();
    else if (page === 'surahs') await browseView();
    else if (page === 'read') await readerView(arg);
    else if (page === 'revise') {
      // #/revise/start (the Revise card's play button): straight into today's revision
      if (arg === 'start' && startRevising()) { nav.replaceTop('#/review'); await reviewView(); }
      else { if (arg) nav.replaceTop('#/revise'); await todayView(); }
    }
    else if (page === 'review') await reviewView();
    else if (page === 'surah') await surahView(Number(arg), arg2);
    else if (page === 'mark') await markView(Number(arg));
    else if (page === 'progress') await progressView();
    else await homeView();
  } catch (err) {
    console.error(err);
    view.innerHTML = errorView(err);
  }
  setupNav();
  renderBar();
  // the bar stays open on the surah that's playing; anywhere else it tucks a moment after playback
  if (player.session && !player.paused) {
    if (onPlayingSurah()) { clearTimeout(tuckTimer); tuckTimer = 0; setTucked(false); }
    else if (!tuckTimer && !bar.classList.contains('tucked')) scheduleTuck();
  }
}

// Every change of address: work out the tab and stack, show the page, put it where it was left
async function navigate() {
  const { y } = nav.onChange(location.hash);
  await route();
  requestAnimationFrame(() => scrollTo(0, y));
  view.focus({ preventScroll: true });   // screen readers start reading the new page
}
window.addEventListener('hashchange', navigate);

// Tab bar: each tab returns to where you were in it; tapping the tab you're on goes back to its first
// page, or to the top when you're already there
document.querySelector('.tabbar').addEventListener('click', (e) => {
  const a = e.target.closest('a[data-nav]');
  if (!a) return;
  e.preventDefault();
  nav.settled().then(() => {
    const target = nav.tabTap(a.dataset.nav);
    if (target == null) return;
    if (target === (location.hash || '#/')) navigate();
    else location.hash = target;
  });
});

// ---------- home ----------
// Pick up where you left off (a row of session cards you can swipe through) and this week (the streak).
// The ways to study are the tabs.

const hijriDate = (d) => {
  try { return new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', month: 'long', year: 'numeric' }).format(d); } catch { return ''; }
};

// A progress ring, around the play button of a session card
const ring = (f, size = 30, width = 4, track = 'var(--fill-2)', color = 'var(--accent)') => {
  const r = (size - width - 1) / 2, c = 2 * Math.PI * r, p = Math.max(0, Math.min(1, f));
  return `<svg class="ring" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${track}" stroke-width="${width}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round"
      stroke-dasharray="${(c * p).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
  </svg>`;
};

const ago = (t) => {
  if (!t) return '';
  const s = (Date.now() - t) / 1000;
  const fmt = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (s < 60) return 'just now';
  if (s < 3600) return fmt.format(-Math.round(s / 60), 'minute');
  if (s < 86400) return fmt.format(-Math.round(s / 3600), 'hour');
  return fmt.format(-Math.round(s / 86400), 'day');
};

// A session card: a tinted card you tap to open, with a round play button (a ring shows progress)
const sessionCard = ({ kind, eyebrow, title, sub, meta = '', href, play, playLabel, progress = 0, icon = icons.play, arabic = '' }) => `
  <article class="session session-${kind}">
    <a class="session-open" href="${href}" aria-label="${esc(`${eyebrow}: ${title}`)}"></a>
    <p class="session-eyebrow">${esc(eyebrow)}</p>
    <h2 class="session-title">${esc(title)}</h2>
    <p class="session-sub">${esc(sub)}</p>
    ${meta ? `<p class="session-meta">${esc(meta)}</p>` : ''}
    ${arabic ? `<span class="ar session-ar" lang="ar" dir="rtl" aria-hidden="true">${esc(arabic)}</span>` : ''}
    <a class="session-play" href="${play}" aria-label="${esc(playLabel)}" data-unlock>
      ${ring(progress, 64, 3, 'rgba(255,255,255,0.28)', '#fff')}
      <span class="session-play-icon">${icon}</span>
    </a>
  </article>`;

async function homeView() {
  view.innerHTML = loading();
  await ensureChapters();
  await pages.load().catch(() => {});
  const now = new Date();
  const hijri = hijriDate(now);
  const last = store.getLast();
  const lastCh = last && chapters[last.surah - 1];
  const plan = revision.todayPlan({ cap: settings.reviewCap });
  const due = revision.dueCount();
  const st = activity.streak();
  const week = activity.week();
  const known = memorizedMap();
  const memorized = countAll(known);
  const readPage = store.getLastRead() || (last ? pages.pageOf(last.surah, last.from) : 1) || 1;
  const readParts = pages.partsOnPage(readPage);

  // ---- session cards
  const cards = [];
  if (lastCh) {
    const memHere = known.get(last.surah)?.size || 0;
    const page = pages.pageOf(last.surah, last.from);
    cards.push(sessionCard({
      kind: 'memorize', eyebrow: 'Memorize', title: lastCh.name_simple, arabic: lastCh.name_arabic,
      sub: `${last.from === last.to ? `Ayah ${last.from}` : `Ayat ${last.from}–${last.to}`}${page ? ` · page ${page}` : ''}`,
      meta: last.at ? ago(last.at) : `${memHere} of ${lastCh.verses_count} memorized`,
      href: `#/surah/${last.surah}`, play: `#/surah/${last.surah}/play`, playLabel: `Play ayat ${span(last.from, last.to)} of ${lastCh.name_simple}`,
      progress: memHere / lastCh.verses_count,
    }));
  } else {
    cards.push(sessionCard({
      kind: 'memorize', eyebrow: 'Start here', title: 'Al-Fatihah', arabic: 'الفاتحة', sub: '7 ayat · the opening of the Quran',
      meta: 'A good first surah to memorize', href: '#/surah/1', play: '#/surah/1/play', playLabel: 'Start memorizing Al-Fatihah',
    }));
  }
  if (due) {
    const first = plan.today[0];
    const more = plan.today.length - 1;
    cards.push(sessionCard({
      kind: 'revise', eyebrow: 'Revise', title: `${due} ${due === 1 ? 'ayah' : 'ayat'} due`,
      sub: first ? `${surahName(first.surah)} ${span(first.from, first.to)}${more > 0 ? ` and ${more} more` : ''}` : 'Due today',
      meta: plan.doneToday ? `${plan.doneToday} done today` : 'Spaced repetition',
      href: '#/revise', play: '#/revise/start', playLabel: 'Start revising', icon: icons.calendar,
      progress: plan.doneToday / Math.max(1, plan.doneToday + due),
    }));
  }
  cards.push(sessionCard({
    kind: 'read', eyebrow: store.getLastRead() ? 'Continue reading' : 'Read', title: `Page ${readPage}`,
    sub: readParts.length ? readParts.map((p) => surahName(p.surah)).join(' · ') : 'The Madinah Mushaf',
    meta: `Juz ${juzOfPage(readPage)} · page by page`, href: `#/read/${readPage}`, play: `#/read/${readPage}`,
    playLabel: `Read page ${readPage}`, icon: icons.bookOpen, progress: readPage / 604,
  }));
  for (const n of store.getRecent().filter((x) => x !== last?.surah).slice(0, 2)) {
    const c = chapters[n - 1];
    if (!c) continue;
    const m = known.get(n)?.size || 0;
    cards.push(sessionCard({
      kind: 'recent', eyebrow: 'Recent', title: c.name_simple, arabic: c.name_arabic, sub: `${c.verses_count} ayat · ${c.translated_name.name}`,
      meta: m ? `${m} of ${c.verses_count} memorized` : 'Not started', href: `#/surah/${n}`, play: `#/surah/${n}/play`,
      playLabel: `Play ${c.name_simple}`, progress: m / c.verses_count,
    }));
  }

  const streakTitle = st.days ? `${st.days}-day streak` : 'No streak yet';
  const streakHint = st.days ? (st.doneToday ? 'Done for today' : 'Practise today to keep it going') : 'Practise today to start one';

  view.innerHTML = `
    <div class="home">
      <header class="home-head">
        <p class="home-date">${esc(now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }))}${hijri ? ` · ${esc(hijri)}` : ''}</p>
        <h1 class="large-title" data-title="Today">Assalamu alaikum</h1>
      </header>

      <section class="rail-wrap" aria-label="Pick up where you left off" aria-roledescription="carousel">
        <div class="rail" id="rail">${cards.join('')}</div>
        ${cards.length > 1 ? `<div class="rail-dots" id="rail-dots">${cards.map((_, i) => `<button type="button" aria-label="Card ${i + 1} of ${cards.length}" aria-current="${i === 0}"></button>`).join('')}</div>` : ''}
      </section>

      <div class="home-bottom">
      <section class="card week-card" aria-label="This week">
        <div class="week-top">
          <span class="week-icon" aria-hidden="true">${icons.flame}</span>
          <span class="week-text"><strong>${streakTitle}</strong><span class="muted">${esc(streakHint)}</span></span>
        </div>
        <ol class="week" aria-label="The last seven days">
          ${week.map((d) => `<li class="${d.active ? 'on' : ''}${d.isToday ? ' today' : ''}" title="${esc(d.name)}${d.active ? ': practised' : ''}"><i></i><span>${esc(d.letter)}</span></li>`).join('')}
        </ol>
      </section>

      <a class="progress-line" href="#/progress">
        <span><strong>${memorized}</strong> ayat memorized</span>
        <span class="progress-more">Progress ${icons.chevron}</span>
      </a>
      </div>
    </div>`;

  // Play buttons start audio after the next page loads: unlock it within this tap
  view.querySelector('.home').addEventListener('click', (e) => {
    if (e.target.closest('[data-unlock]')) player.unlock();
  });

  // The dots follow the card in view; tapping a dot brings its card into view
  const rail = $('#rail'), dots = $('#rail-dots');
  if (dots) {
    const items = [...rail.children];
    // the first card that's mostly in view (with two or three cards in view, the leftmost)
    const shown = new Set();
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        const i = items.indexOf(en.target);
        if (en.intersectionRatio >= 0.6) shown.add(i); else shown.delete(i);
      }
      const first = shown.size ? Math.min(...shown) : 0;
      dots.querySelectorAll('button').forEach((d, k) => d.setAttribute('aria-current', String(k === first)));
    }, { root: rail, threshold: [0, 0.6, 1] });
    items.forEach((c) => io.observe(c));
    dots.addEventListener('click', (e) => {
      const i = [...dots.children].indexOf(e.target.closest('button'));
      if (i >= 0) items[i].scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest', inline: 'start' });
    });
    cleanup = () => io.disconnect();
  }
}

// ---------- Mushaf pages as continuous text (the Page layout and the reader) ----------

// The page each juz starts on (Madinah Mushaf), from Quran.com's juz and page data
const JUZ_START = [1, 22, 42, 62, 82, 102, 121, 142, 162, 182, 201, 222, 242, 262, 282, 302, 322, 342, 362, 382, 402, 422, 442, 462, 482, 502, 522, 542, 562, 582];
function juzOfPage(p) {
  let j = 1;
  for (let k = 0; k < JUZ_START.length; k++) if (p >= JUZ_START[k]) j = k + 1;
  return j;
}

const BASMALA = 'بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ';

function surahBanner(n) {
  const c = chapters[n - 1];
  return `<div class="surah-banner"><span class="ar" lang="ar" dir="rtl">سُورَةُ ${esc(c.name_arabic)}</span><span class="banner-en">${esc(c.name_simple)}</span></div>
    ${c.bismillah_pre ? `<p class="ar mushaf-basmala" lang="ar" dir="rtl">${BASMALA}</p>` : ''}`;
}

// Ayat as one running text, each with its end marker
const mushafAyat = (verses) => verses.map((v) => `${v.html}<span class="ayah-end"> ${arNum(v.n)}</span>`).join(' ');

async function pageParts(page) {
  return Promise.all(pages.partsOnPage(page).map(async (p) => ({ ...p, verses: (await api.getVerses(p.surah)).slice(p.from - 1, p.to) })));
}

// ---------- read: the Mushaf page by page ----------

// Two facing pages when there's room (an open mushaf: the odd page on the right)
const spreadMQ = matchMedia('(orientation: landscape) and (min-width: 760px), (min-width: 1100px)');

async function readerView(arg) {
  view.innerHTML = loading();
  await ensureChapters();
  await pages.load();
  const clamp = (p) => Math.min(604, Math.max(1, Math.round(p) || 1));
  let page = clamp(Number(arg) || store.getLastRead() || 1);
  view.innerHTML = `
    <div class="reader" style="--reader-scale:${settings.readerScale || 1}">
      <header class="reader-head">
        <div class="reader-titles">
          <h1 class="page-title reader-title" id="rd-title"></h1>
          <p class="muted reader-sub" id="rd-sub"></p>
        </div>
        <div class="reader-tools" role="group" aria-label="Text size">
          <button class="btn small-btn" id="rd-smaller" type="button" aria-label="Smaller text">A<sup>−</sup></button>
          <button class="btn small-btn" id="rd-bigger" type="button" aria-label="Larger text">A<sup>+</sup></button>
        </div>
      </header>
      <div class="spread${settings.tajweed ? '' : ' no-tajweed'}" id="spread" dir="rtl"></div>
      <nav class="reader-nav" aria-label="Turn the page">
        <button class="btn" id="rd-next" type="button"><span class="flip">${icons.chevron}</span><span>Next</span></button>
        <label class="reader-where"><input type="number" id="rd-page" class="page-input" inputmode="numeric" min="1" max="604" aria-label="Page number: type a page from 1 to 604 to go there"><span id="rd-of"></span></label>
        <button class="btn" id="rd-prev" type="button"><span>Previous</span>${icons.chevron}</button>
      </nav>
      <div class="reader-actions" id="rd-actions"></div>
    </div>`;

  const pairOf = (p) => (spreadMQ.matches ? (p % 2 ? [p, p + 1] : [p - 1, p]).filter((x) => x >= 1 && x <= 604) : [p]);
  let token = 0;
  const render = async () => {
    const my = ++token;
    const pair = pairOf(page);
    const data = await Promise.all(pair.map(async (p) => ({ p, parts: await pageParts(p) })));
    // still on the reader? (leaving it while a page loads mustn't bring you back to it)
    if (my !== token || !$('#spread') || !/^#\/read(\/|$)/.test(location.hash)) return;
    $('#spread').classList.toggle('two', pair.length > 1);
    $('#spread').innerHTML = data.map(({ p, parts }) => `
      <article class="mushaf-page" aria-label="Page ${p}">
        <header class="mp-head"><span class="ar" lang="ar">${esc(parts.map((x) => chapters[x.surah - 1].name_arabic).join(' · '))}</span><span class="mp-juz">Juz ${juzOfPage(p)}</span></header>
        <div class="mp-body">${parts.map((x) => `${x.from === 1 ? surahBanner(x.surah) : ''}<p class="ar mushaf-text" lang="ar" dir="rtl">${mushafAyat(x.verses)}</p>`).join('')}</div>
        <footer class="mp-foot">${arNum(p)}</footer>
      </article>`).join('');
    const parts = data.flatMap((d) => d.parts);
    const names = [...new Set(parts.map((x) => surahName(x.surah)))];
    const title = names.join(' · ');
    $('#rd-title').textContent = title;
    $('#rd-sub').textContent = `${pair.length > 1 ? `Pages ${pair[0]}–${pair[1]}` : `Page ${pair[0]}`} · Juz ${juzOfPage(pair[0])}`;
    if (document.activeElement !== $('#rd-page')) $('#rd-page').value = String(pair[0]);
    $('#rd-of').textContent = pair.length > 1 ? `–${pair[1]} of 604` : ' of 604';
    $('#rd-next').disabled = pair[pair.length - 1] >= 604;
    $('#rd-prev').disabled = pair[0] <= 1;
    // memorize what's on these pages
    $('#rd-actions').innerHTML = parts.map((x) => `<a class="btn small-btn" href="#/surah/${x.surah}/a${x.from}-${x.to}">${icons.repeat}<span>Memorize ${esc(surahName(x.surah))} ${span(x.from, x.to)}</span></a>`).join('');
    // the address follows the page (no new history entry per page), and the title too
    store.setLastRead(page);
    nav.replaceTop(`#/read/${page}`);
    nav.setTitle(title);
    $('#nav-title').textContent = title;
    document.title = `${title} · Hifz`;
  };
  const turn = (d) => {
    const pair = pairOf(page);
    const target = clamp(d > 0 ? pair[pair.length - 1] + 1 : pair[0] - 1);
    if (target === page && pair.includes(target)) return;
    page = target;
    render();
    scrollTo({ top: 0 });
  };
  $('#rd-next').addEventListener('click', () => turn(1));
  $('#rd-prev').addEventListener('click', () => turn(-1));
  const scale = (d) => {
    const v = Math.min(1.6, Math.max(0.8, Math.round(((settings.readerScale || 1) + d) * 10) / 10));
    saveSettings({ readerScale: v });
    view.querySelector('.reader').style.setProperty('--reader-scale', v);
  };
  $('#rd-smaller').addEventListener('click', () => scale(-0.1));
  $('#rd-bigger').addEventListener('click', () => scale(0.1));
  $('#rd-page').addEventListener('change', (e) => {
    const p = clamp(Number(e.target.value));
    e.target.value = String(p);
    if (pairOf(page).includes(p) && pairOf(p).includes(page)) return;
    page = p;
    render();
    scrollTo({ top: 0 });
  });
  // swipe like a mushaf: towards the right for the next page (the edge is left for the system's Back)
  let sx = 0, sy = 0, st = 0;
  const spread = $('#spread');
  spread.addEventListener('touchstart', (e) => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now(); }, { passive: true });
  spread.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    if (sx < 24 || Date.now() - st > 800 || Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
    turn(dx > 0 ? 1 : -1);
  }, { passive: true });
  const onKey = (e) => {
    if (e.target.closest('input, select, textarea')) return;
    if (e.key === 'ArrowLeft') turn(1);
    else if (e.key === 'ArrowRight') turn(-1);
  };
  document.addEventListener('keydown', onKey);
  const onSpread = () => render();
  spreadMQ.addEventListener('change', onSpread);
  cleanup = () => { document.removeEventListener('keydown', onKey); spreadMQ.removeEventListener('change', onSpread); };
  await render();
}

// ---------- browse: surahs, juz, pages ----------

async function browseView() {
  view.innerHTML = loading();
  await ensureChapters();
  await pages.load().catch(() => {});
  const mode = ['surah', 'juz', 'page'].includes(settings.browseMode) ? settings.browseMode : 'surah';
  view.innerHTML = `
    <h1 class="large-title">Memorize</h1>
    <div class="seg-control browse-mode" role="radiogroup" aria-label="Browse by">
      ${[['surah', 'Surah'], ['juz', 'Juz'], ['page', 'Page']].map(([m, l]) => `<button type="button" role="radio" data-mode="${m}" aria-checked="${m === mode}">${l}</button>`).join('')}
    </div>
    <div id="browse"></div>`;
  view.querySelector('.browse-mode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b || b.dataset.mode === settings.browseMode) return;
    saveSettings({ browseMode: b.dataset.mode });
    for (const x of view.querySelectorAll('.browse-mode [data-mode]')) x.setAttribute('aria-checked', String(x === b));
    renderBrowse(b.dataset.mode);
  });
  await renderBrowse(mode);
}

async function renderBrowse(mode) {
  const box = $('#browse');
  const known = memorizedMap();
  if (mode === 'surah') {
    box.innerHTML = `
      <div class="search"><input type="search" id="q" placeholder="Name, number or Arabic" aria-label="Search surahs" autocomplete="off"></div>
      <ol class="list surah-list" id="list">${chapters.map((c) => surahRow(c, known)).join('')}</ol>
      <p class="empty-search muted" id="no-results" hidden>No surah matches that search.</p>`;
    const norm = (t) => t.toLowerCase().replace(/[ً-ْٰـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/[^a-z0-9 ء-ي]/g, '');
    $('#q').addEventListener('input', (e) => {
      const q = norm(e.target.value.trim());
      let shown = 0;
      for (const li of $('#list').children) {
        li.hidden = !!q && !norm(li.dataset.search).includes(q);
        if (!li.hidden) shown++;
      }
      $('#no-results').hidden = shown > 0;
    });
  } else if (mode === 'juz') {
    box.innerHTML = loading('Loading the juz…');
    let juzs;
    try { juzs = await api.getJuzs(); } catch { juzs = null; }
    if (!$('#browse')) return;
    if (!juzs) { box.innerHTML = notice('The juz list needs an internet connection the first time.'); return; }
    box.innerHTML = `<ol class="list surah-list juz-list">${juzs.map((j) => {
      const parts = Object.entries(j.ranges).map(([sn, r]) => [Number(sn), r]).sort((a, b) => a[0] - b[0]);
      const [s0, [a0]] = parts[0];
      const [s1, [, a1]] = parts[parts.length - 1];
      let m = 0;
      for (const [sn, [f, t]] of parts) for (const a of known.get(sn) || []) if (a >= f && a <= t) m++;
      return `<li><a class="surah-row" href="#/surah/${s0}/a${a0}">
        <span class="num">${j.juz}</span>
        <span class="names"><strong>Juz ${j.juz}</strong><span class="muted small">${esc(surahName(s0))} ${a0} – ${esc(surahName(s1))} ${a1}</span>${m ? progressBar(pct(m, j.count)) : ''}</span>
      </a></li>`;
    }).join('')}</ol>`;
  } else {
    const last = store.getLast();
    const lastCh = last && chapters[last.surah - 1];
    const suggest = lastCh ? (pages.nextToLearn(last.surah, known.get(last.surah) || new Set(), lastCh.verses_count)?.page || pages.pageOf(last.surah, last.from) || 1) : 1;
    box.innerHTML = `
      <div class="list">
        <label class="row page-go"><span class="row-label">Page</span>
          <input type="number" id="page-n" class="page-input" inputmode="numeric" min="1" max="604" value="${suggest}" aria-label="Page number, 1 to 604">
        </label>
      </div>
      <p class="list-footer">Madinah Mushaf, 604 pages.</p>
      <div id="page-parts"></div>`;
    const show = () => {
      const n = Math.round(Number($('#page-n').value));
      const out = $('#page-parts');
      if (!(n >= 1 && n <= 604)) { out.innerHTML = '<p class="empty-search muted">Choose a page from 1 to 604.</p>'; return; }
      const parts = pages.partsOnPage(n);
      out.innerHTML = parts.length ? `<h2 class="list-header">On page ${n}</h2><ol class="list surah-list">${parts.map((p) => `
        <li><a class="surah-row" href="#/surah/${p.surah}/p${n}">
          <span class="num">${p.surah}</span>
          <span class="names"><strong>${esc(surahName(p.surah))}</strong><span class="muted small">${p.from === p.to ? `Ayah ${p.from}` : `Ayat ${p.from}–${p.to}`}</span></span>
          <span class="ar surah-ar" lang="ar" dir="rtl">${esc(chapters[p.surah - 1].name_arabic)}</span>
        </a></li>`).join('')}</ol>` : '<p class="empty-search muted">The page list isn’t available offline yet.</p>';
    };
    $('#page-n').addEventListener('input', show);
    show();
  }
}

function surahRow(c, known) {
  const done = known.get(c.id)?.size || 0;
  const search = `${c.id} ${c.name_simple} ${c.translated_name.name} ${c.name_arabic}`;
  return `<li data-search="${esc(search)}">
    <a href="#/surah/${c.id}" class="surah-row">
      <span class="num">${c.id}</span>
      <span class="names">
        <strong>${esc(c.name_simple)}</strong>
        <span class="muted small">${esc(c.translated_name.name)} · ${c.verses_count} ayat</span>
        ${done ? progressBar(pct(done, c.verses_count)) : ''}
      </span>
      <span class="ar surah-ar" lang="ar" dir="rtl">${esc(c.name_arabic)}</span>
    </a>
  </li>`;
}

// ---------- surah: one screen per surah ----------
// What you're practising (a row that opens the Practice sheet), Start, and the ayat with their
// translation. While the range plays, the ayah being recited is highlighted and kept in view, and the
// player bar below holds every control: Pause, Stop, Move on, Next page.

async function surahView(n, at) {
  if (!(n >= 1 && n <= 114)) { location.replace('#/surahs'); return; }
  view.innerHTML = loading();
  await ensureChapters();
  const chapter = chapters[n - 1];
  const [verses, translation] = await Promise.all([api.getVerses(n), api.getTranslation(n).catch(() => null), api.getReciters(), pages.load().catch(() => {})]);
  if (!settings.reciter || api.reciter(settings.reciter).id !== settings.reciter) saveSettings({ reciter: 'abkar' });
  current = { num: n, chapter, verses, translation, timings: null, audioUrl: null, audio: 'loading' };
  // A link to a range (a34-41 from the reader or a juz, p50 from a page) sets this surah's range. The
  // address then becomes the surah's own, so coming back here shows the range as it is now.
  const ma = /^a(\d+)(?:-(\d+))?$/.exec(at || ''), mp = /^p(\d+)$/.exec(at || '');
  let set = null;
  if (ma) { const a = Math.min(Number(ma[1]), verses.length); set = { from: a, to: Math.min(ma[2] ? Math.max(a, Number(ma[2])) : a + 4, verses.length) }; }
  if (mp) { const part = pages.partOf(n, Number(mp[1])); if (part) set = { from: part.from, to: part.to }; }
  if (set) store.setPlan(n, set);
  current.autoplay = at === 'play';   // the play button of a card on Today
  if (at && location.hash.startsWith(`#/surah/${n}/`)) nav.replaceTop(`#/surah/${n}`);
  store.addRecent(n);
  renderSurah();
}

// The last ayah that can play with the chosen reciter (a reciter you mark yourself may stop earlier)
const lastPlayable = () => (current.timings ? Math.min(maxContiguous(current.timings), current.verses.length) : current.verses.length);

// The range to practise in the open surah: the one saved for it (ayat 1–5 at first)
function currentPlan() {
  const max = lastPlayable();
  const p = store.getPlan(current.num);
  const from = Math.max(1, Math.min(p ? p.from : 1, max));
  return { from, to: Math.max(from, Math.min(p ? p.to : from + 4, max)) };
}

const repetition = () => ({ repeats: settings.repeats, link: settings.linkRepeats, gap: settings.gap });
const repetitionLabel = (r = repetition()) => `each ayah ${r.repeats}×, then together ${r.link}×${r.gap ? ` · ${r.gap} s to recite` : ''}`;

// The range of surah n that's playing, if any
function playingLoop(n) {
  const s = player.session;
  return s && s.meta.surah === n && s.meta.loop ? s.meta.loop : null;
}

const surahAyah = (v, tr) => `
  <article class="ayah" id="s${v.n}" data-n="${v.n}">
    <span class="ayah-num">${v.n}</span>
    <p class="ar ayah-text" lang="ar" dir="rtl">${v.html} <span class="ayah-end">${arNum(v.n)}</span></p>
    ${tr ? `<p class="tr">${esc(tr)}</p>` : ''}
  </article>`;

function renderSurah() {
  const { num, chapter } = current;
  view.innerHTML = `
    <div class="surah-page" data-n="${num}">
      <header class="surah-head">
        <p class="ar surah-title-ar" lang="ar" dir="rtl">${esc(chapter.name_arabic)}</p>
        <h1>${esc(chapter.name_simple)}</h1>
        <p class="muted">${chapter.id} · ${esc(chapter.translated_name.name)} · ${chapter.verses_count} ayat · ${chapter.revelation_place === 'makkah' ? 'Makki' : 'Madani'}</p>
      </header>
      <div class="list practice-row">
        <button type="button" class="row chev" id="change" aria-haspopup="dialog">
          <span class="row-label practice-what"><strong id="what-range"></strong><span id="what-detail"></span></span>
          <span class="row-value">Change</span>
        </button>
      </div>
      <div id="audio-status"></div>
      <div class="surah-start" id="start-box">
        <button class="btn primary wide" id="start" type="button" disabled>${icons.play}<span id="start-label">Start</span></button>
      </div>
      <p class="list-footer end-note" id="end-note" hidden></p>
      <div id="surah-text"></div>
      ${current.translation ? '' : '<p class="list-footer">The translation couldn’t be loaded. Check your connection and open this surah again.</p>'}
    </div>`;
  $('#change').addEventListener('click', openSetup);
  $('#start').addEventListener('click', () => { player.unlock(); startPlan(); });
  followPlayback();
  refreshSurah();
  loadAudioState();
}

// Brings the surah screen up to date: the range and how it repeats, Start, and the ayat shown
let shownRange = '';
function refreshSurah() {
  if (!current || !$('.surah-page')) return;
  const p = currentPlan();
  const loop = playingLoop(current.num);
  const range = loop || p;
  const label = range.from === range.to ? `Ayah ${range.from}` : `Ayat ${range.from}–${range.to}`;
  $('#what-range').textContent = label;
  $('#what-detail').textContent = `${api.reciterLabel(api.reciter(settings.reciter))} · ${repetitionLabel()}`;
  $('#start-label').textContent = `Start ${label.toLowerCase()}`;
  $('#start').disabled = current.audio !== 'ready';
  $('#start-box').hidden = current.audio === 'none' || !!loop;
  // the end of what can play: the end of the surah, or of the timings you've marked
  const max = lastPlayable();
  const end = $('#end-note');
  end.hidden = !(current.audio === 'ready' && range.to >= max && max < current.verses.length);
  if (!end.hidden) end.innerHTML = `To go past ayah ${max}, <a href="#/mark/${current.num}">mark the timings</a> for the rest of the surah.`;
  if (setupDlg.open) renderSetup();
  // the ayat of the range, with their translation
  const key = `${current.num}:${range.from}-${range.to}`;
  if (key === shownRange && $('#surah-text .ayah')) return;
  const moved = !!shownRange && !!loop;
  shownRange = key;
  const { chapter, verses, translation } = current;
  const basmala = range.from === 1 && chapter.bismillah_pre ? `<p class="ar basmala" lang="ar" dir="rtl">${BASMALA}</p>` : '';
  $('#surah-text').innerHTML = `${basmala}<div class="ayat${settings.tajweed ? '' : ' no-tajweed'}">${verses.slice(range.from - 1, range.to).map((v) => surahAyah(v, translation?.[v.n - 1])).join('')}</div>`;
  follower?.reset(moved);
}

// ---------- following the recitation on the surah screen ----------

const FOLLOW_PAUSE = 4000;   // after you scroll, the screen leaves the scrolling to you for this long
let follower = null;

function followPlayback() {
  const n = current.num;
  let lit = null;
  let followAfter = 0;   // until then the screen leaves the scrolling to you
  let behind = false;    // the highlighted ayah may be out of view: bring it in once you stop scrolling

  // keep the highlighted ayah between the nav bar and the player
  const follow = () => {
    const el = lit == null ? null : document.getElementById(`s${lit}`);
    behind = false;
    if (!el) return;
    if (document.hidden || Date.now() < followAfter) { behind = true; return; }
    const top = navbar.getBoundingClientRect().bottom + 8;
    const bottom = (bar.hidden ? document.querySelector('.tabbar').getBoundingClientRect().top : bar.firstElementChild?.getBoundingClientRect().top ?? innerHeight) - 8;
    const r = el.getBoundingClientRect();
    if (r.top >= top && r.bottom <= bottom) return;
    const by = r.height > bottom - top ? r.top - top : r.top - top - (bottom - top - r.height) / 2;
    scrollBy({ top: by, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  const light = (a) => {
    if (a === lit) { if (behind) follow(); return; }
    $('#surah-text .ayah.playing')?.classList.remove('playing');
    lit = a;
    if (a != null) document.getElementById(`s${a}`)?.classList.add('playing');
    follow();
  };
  follower = {
    // new ayat on screen; after Move on, go straight to the new ayah even just after a scroll
    reset(moved) { lit = null; if (moved) followAfter = 0; },
  };

  // the ayah being recited (not during a gap: the position then isn't an ayah being recited)
  const offTime = player.onTime((t, session) => {
    const step = session.steps[session.i];
    if (session.meta.surah !== n || !session.meta.loop || !step || step.kind === 'full') return;
    let at = null;
    for (let k = step.from; k <= step.to; k++) {
      const seg = session.timings?.[k];
      if (seg && t >= seg.start - 50 && t < seg.end) { at = k; break; }
    }
    if (at != null) light(at);
  });
  const offState = player.onState(() => {
    refreshSurah();
    if (!playingLoop(n)) light(null);
  });
  const userScrolled = () => { followAfter = Date.now() + FOLLOW_PAUSE; behind = true; };
  const onKey = (e) => { if (/^(PageUp|PageDown|ArrowUp|ArrowDown|Home|End| )$/.test(e.key)) userScrolled(); };
  // a finger counts as scrolling once it has moved a little: a tap (on Move on, say) often moves a pixel or two
  let touchY = null;
  const onTouchStart = (e) => { touchY = e.touches[0]?.clientY ?? null; };
  const onTouchMove = (e) => {
    const y = e.touches[0]?.clientY;
    if (touchY != null && y != null && Math.abs(y - touchY) > 10) userScrolled();
  };
  addEventListener('wheel', userScrolled, { passive: true });
  addEventListener('touchstart', onTouchStart, { passive: true });
  addEventListener('touchmove', onTouchMove, { passive: true });
  addEventListener('keydown', onKey);
  cleanup = () => {
    offTime();
    offState();
    removeEventListener('wheel', userScrolled);
    removeEventListener('touchstart', onTouchStart);
    removeEventListener('touchmove', onTouchMove);
    removeEventListener('keydown', onKey);
    follower = null;
    shownRange = '';
  };
}

// ---------- the recitation for the open surah ----------

// Loads the chosen reciter's audio and timings for the open surah. Returns true when Start can play.
async function loadAudioState() {
  const r = api.reciter(settings.reciter);
  const { num, verses } = current;
  const box = $('#audio-status');
  current.timings = null;
  current.audioUrl = api.audioUrl(r, num);
  current.audio = 'loading';
  box.innerHTML = loading('Loading recitation…');
  refreshSurah();
  const stillHere = () => current?.num === num && settings.reciter === r.id && $('#audio-status');
  const none = (text) => {
    current.audio = 'none';
    box.innerHTML = notice(text, `<button class="btn" type="button" id="pick-reciter">Choose another reciter</button>`);
    $('#pick-reciter').addEventListener('click', () => openReciterPicker(changeReciter));
    refreshSurah();
    return false;
  };

  const available = await api.isAvailable(r, num);
  if (!stillHere()) return false;
  if (!available) return none(`${esc(r.name)}’s recording of this surah isn’t available.`);

  let timings, source;
  try {
    ({ timings, source } = await rawTimings(r, num));
  } catch {
    if (!stillHere()) return false;
    current.audio = 'none';
    box.innerHTML = notice('Couldn’t load the ayah timings. Check your connection, then try again.', '<button class="btn" type="button" id="retry-audio">Try again</button>');
    $('#retry-audio').addEventListener('click', loadAudioState);
    refreshSurah();
    return false;
  }
  if (!stillHere()) return false;
  if (r.timingRead && !Object.keys(timings || {}).length) return none(`${esc(api.reciterLabel(r))}’s recording of this surah isn’t available.`);

  current.timings = store.withFixes(r.id, num, timings);
  const marked = Math.min(maxContiguous(timings), verses.length);
  const saved = await api.isSavedOffline(current.audioUrl);
  if (!stillHere()) return false;
  const offlineBtn = `<button class="link" id="offline" type="button">${saved ? 'Saved offline · Remove' : 'Save audio for offline'}</button>`;

  if (!r.timingRead && marked === 0) {
    current.audio = 'none';
    box.innerHTML = notice(
      `To repeat ayat with ${esc(r.name)}, mark where each ayah ends. You only do this once per surah: tap along while it plays.`,
      `<a class="btn primary" href="#/mark/${num}">Mark ayah timings</a>
       <button class="btn ghost" id="play-full" type="button">${icons.play}<span>Play whole surah</span></button>`,
    );
    $('#play-full').addEventListener('click', () => { player.unlock(); playFull(); });
    refreshSurah();
    return false;
  }

  const label = source === 'official' ? 'Ayah timings by mp3quran.net'
    : source === 'auto' ? `Ayah timings detected automatically · <a href="#/mark/${num}">Mark them yourself</a>`
      : `Timings marked by you · <a href="#/mark/${num}">Re-mark</a> · <button class="link" id="clear-timings" type="button">${r.bundled ? 'Use automatic timings' : 'Delete'}</button>`;
  box.innerHTML = `<p class="small muted status-line">${label} · ${offlineBtn}</p>`;
  $('#clear-timings')?.addEventListener('click', () => {
    if (!confirm('Delete your ayah timings for this surah?')) return;
    if (playingLoop(num)) player.stop();
    store.clearTimings(r.id, num);
    loadAudioState();
  });
  $('#offline').addEventListener('click', () => toggleOffline(saved));

  current.audio = 'ready';
  refreshSurah();
  // the play button of a card on Today: start as soon as it can play (that tap unlocked the audio)
  if (current.autoplay) {
    current.autoplay = false;
    startPlan();
  }
  return true;
}

// Switch reciter. If this surah's range is playing, it carries on with the new reciter from the start
// of the current step; if the new reciter can't play it, it stops and says why.
async function changeReciter(id) {
  if (id === settings.reciter) return;
  saveSettings({ reciter: id });
  const r = api.reciter(id);
  renderFavChips();
  const s = player.session;
  const carryOn = s && current && s.meta.surah === current.num && !s.meta.review;
  const ready = await loadAudioState();
  if (settings.reciter !== id || !current) return;   // another reciter was picked meanwhile
  if (!carryOn || player.session !== s) return;
  const covered = ready && s.steps.every((st) => st.kind === 'full' || (current.timings[st.from] && current.timings[st.to]));
  if (!covered) {
    player.stop();
    toast(ready
      ? `${api.reciterLabel(r)} has timings for ayat 1–${maxContiguous(current.timings)} only, so playback stopped.`
      : `Playback stopped: ${api.reciterLabel(r)} can’t play this surah yet.`, 5000);
    return;
  }
  const src = await api.resolveAudio(current.audioUrl);
  if (player.session !== s || settings.reciter !== id) return;
  player.switchSource({ key: current.audioUrl, src, timings: current.timings, meta: { reciter: api.reciterLabel(r) } });
  toast(`Now playing ${api.reciterLabel(r)}`);
}

// ---------- the Practice sheet: reciter, which ayat, how they repeat ----------
// Opened by the Change row. Every change is saved straight away. If this surah's range is playing,
// closing the sheet starts it again with the changes.

const setupDlg = $('#setup-sheet');
let setupBefore = null;

function openSetup() {
  if (!current) return;
  setupBefore = JSON.stringify({ ...currentPlan(), ...repetition() });
  renderSetup();
  nav.openSheet(setupDlg);
  setupDlg.scrollTop = 0;
}

setupDlg.addEventListener('close', () => {
  const before = setupBefore;
  setupBefore = null;
  if (before == null || !current || !playingLoop(current.num) || current.audio !== 'ready') return;
  if (JSON.stringify({ ...currentPlan(), ...repetition() }) !== before) startPlan();
});

function selectOptions(max, selected) {
  let out = '';
  for (let i = 1; i <= max; i++) out += `<option value="${i}" ${i === selected ? 'selected' : ''}>${i}</option>`;
  return out;
}

function countOptions(selected) {
  return [1, 2, 3, 4, 5, 6, 7, 8, 10, 15, 20]
    .map((v) => `<option value="${v}" ${v === selected ? 'selected' : ''}>${v}×</option>`).join('');
}

// Full pattern for a range, e.g. 1–3 with each ayah ×3 and linking ×2:
//   1 ×3 · 2 ×3 · 1–2 ×2 · 3 ×3 · 1–3 ×2
function rangeSteps({ from, to, repeats, link }) {
  const steps = [];
  for (let k = from; k <= to; k++) {
    steps.push({ kind: 'ayah', from: k, to: k, repeats });
    if (k > from) steps.push({ kind: 'link', from, to: k, repeats: link });
  }
  return steps;
}

// Moving on from from–to: the new ayah on its own, then the whole new range linked.
//   2–6: 6 ×3 · 2–6 ×2
function moveOnSteps({ from, to, repeats, link }) {
  return [
    { kind: 'ayah', from: to + 1, to: to + 1, repeats },
    { kind: 'link', from: from + 1, to: to + 1, repeats: link },
  ];
}

function stepsDuration(steps, gap, timings) {
  let ms = 0, plays = 0;
  for (const st of steps) {
    ms += (timings[st.to].end - timings[st.from].start) * st.repeats;
    plays += st.repeats;
  }
  return ms / settings.speed + Math.max(plays - 1, 0) * gap * 1000;
}

const span = (a, b) => (a === b ? `${a}` : `${a}–${b}`);

function describeSteps(steps) {
  const parts = steps.map((st) => `${span(st.from, st.to)} ×${st.repeats}`);
  return parts.length > 5 ? `${parts.slice(0, 3).join(' · ')} · … · ${parts.at(-1)}` : parts.join(' · ');
}

// Today's page: the first page of this surah with an ayah you haven't memorized yet
const todayPart = () => pages.nextToLearn(current.num, memorizedSet(current.num), lastPlayable());

function renderSetup() {
  const box = $('#setup-body');
  const focusId = setupDlg.contains(document.activeElement) ? document.activeElement.id : '';
  const scroll = setupDlg.scrollTop;
  const max = lastPlayable();
  const p = currentPlan();
  const rep = repetition();
  const pageList = pages.pagesOf(current.num);
  const byPage = pageList.length > 0 && settings.rangeMode === 'pages';
  const today = current.audio === 'ready' ? todayPart() : null;
  const todayOn = today && today.from === p.from && today.to === p.to;
  const pageOpts = (sel) => pageList.map((pg) => `<option value="${pg.page}" ${pg.from > max ? 'disabled' : ''} ${pg.page === sel ? 'selected' : ''}>Page ${pg.page}</option>`).join('');
  const steps = rangeSteps({ ...p, ...rep });
  const howLong = current.audio === 'ready' ? ` (${fmtDuration(stepsDuration(steps, rep.gap, current.timings))})` : '';

  box.innerHTML = `
    <h3 class="list-header">Reciter</h3>
    <div class="list">
      <button type="button" class="row chev" id="reciter-btn" aria-haspopup="dialog">
        <span class="row-label">Reciter</span>
        <span class="row-value reciter-value">${esc(api.reciterLabel(api.reciter(settings.reciter)))}</span>
      </button>
      <div class="fav-chips" id="fav-chips" role="group" aria-label="Favorite reciters" hidden></div>
    </div>

    <h3 class="list-header">Ayat</h3>
    ${today ? `<div class="list">
      <button type="button" class="row chev${todayOn ? ' selected' : ''}" id="today-page">
        <span class="row-label">Today’s page</span>
        <span class="row-value">${todayOn ? `Page ${today.page} · selected` : `Page ${today.page} · ayat ${span(today.from, today.to)}`}</span>
      </button>
    </div>` : ''}
    ${pageList.length ? `<div class="seg-control" id="range-mode" role="radiogroup" aria-label="Choose the ayat by">
      <button type="button" role="radio" data-mode="ayat" aria-checked="${!byPage}">By ayah</button>
      <button type="button" role="radio" data-mode="pages" aria-checked="${byPage}">By page</button>
    </div>` : ''}
    <div class="list">
      ${byPage ? `
        <label class="row"><span class="row-label">From page</span><select id="from-page" class="row-select">${pageOpts(pages.pageOf(current.num, p.from))}</select></label>
        <label class="row"><span class="row-label">To page</span><select id="to-page" class="row-select">${pageOpts(pages.pageOf(current.num, p.to))}</select></label>` : `
        <label class="row"><span class="row-label">From ayah</span><select id="from" class="row-select">${selectOptions(max, p.from)}</select></label>
        <label class="row"><span class="row-label">To ayah</span><select id="to" class="row-select">${selectOptions(max, p.to)}</select></label>`}
    </div>

    <h3 class="list-header">Repetition</h3>
    <div class="list">
      <label class="row"><span class="row-label">Each ayah</span><select id="repeats" class="row-select">${countOptions(rep.repeats)}</select></label>
      <label class="row"><span class="row-label">Then together</span><select id="link" class="row-select">${countOptions(rep.link)}</select></label>
      <label class="row"><span class="row-label">Pause to recite</span>
        <select id="gap" class="row-select">${[0, 1, 2, 3, 5, 8].map((v) => `<option value="${v}" ${v === rep.gap ? 'selected' : ''}>${v ? `${v} s` : 'None'}</option>`).join('')}</select>
      </label>
    </div>
    <p class="list-footer">How it plays: ${esc(describeSteps(steps))}${howLong}, then ${span(p.from, p.to)} on repeat until you press Move on.</p>`;

  renderFavChips();
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  setupDlg.scrollTop = scroll;
}

function setPlanRange(from, to) {
  if (from > to) [from, to] = [to, from];
  store.setPlan(current.num, { from, to });
  refreshSurah();
}

// From page: the range starts at the top of that page; To page: it ends at the bottom of that page
function pickPages(which, page) {
  const part = pages.partOf(current.num, page);
  if (!part) return;
  const max = lastPlayable();
  let { from, to } = currentPlan();
  if (which === 'from') { from = part.from; if (to < from) to = Math.min(part.to, max); }
  else { to = Math.min(part.to, max); if (from > to) from = part.from; }
  setPlanRange(from, to);
}

$('#setup-body').addEventListener('change', (e) => {
  const id = e.target.id;
  const v = Number(e.target.value);
  if (id === 'from' || id === 'to') setPlanRange(Number($('#from').value), Number($('#to').value));
  else if (id === 'from-page') pickPages('from', v);
  else if (id === 'to-page') pickPages('to', v);
  else if (id === 'repeats' || id === 'link' || id === 'gap') {
    saveSettings({ [id === 'link' ? 'linkRepeats' : id]: v });
    refreshSurah();
  }
});

$('#setup-body').addEventListener('click', (e) => {
  if (e.target.closest('#reciter-btn')) { openReciterPicker(changeReciter); return; }
  const chip = e.target.closest('[data-reciter]');
  if (chip) { changeReciter(chip.dataset.reciter); return; }
  if (e.target.closest('#today-page')) {
    const part = todayPart();
    if (part) setPlanRange(part.from, part.to);
    return;
  }
  const mode = e.target.closest('[data-mode]')?.dataset.mode;
  if (mode && mode !== settings.rangeMode) {
    saveSettings({ rangeMode: mode });
    renderSetup();
  }
});

// ---------- reciter picker (searchable) ----------

const reciterDlg = $('#reciter-sheet');
let onReciterPick = null;

function openReciterPicker(onPick) {
  onReciterPick = onPick;
  $('#reciter-q').value = '';
  renderReciters('');
  nav.openSheet(reciterDlg);
  $('#reciter-results').scrollTop = 0;
  reciterDlg.querySelector('.pick-row[aria-selected="true"]')?.scrollIntoView({ block: 'center' });
}

const favorites = () => new Set(settings.favoriteReciters || []);
const favoriteList = () => (settings.favoriteReciters || []).map((id) => api.reciterList().find((r) => r.id === id)).filter(Boolean);

function reciterRow(r, favs) {
  const on = r.id === settings.reciter;
  const fav = favs.has(r.id);
  const name = api.reciterLabel(r);
  return `<div class="row pick-row" role="option" aria-selected="${on}">
    <button type="button" class="pick-main" data-id="${esc(r.id)}">
      <span class="row-label">
        <span class="pick-name">${esc(name)}</span>
        ${r.nameAr ? `<span class="pick-ar" lang="ar">${esc(r.nameAr)}</span>` : ''}
      </span>
      ${on ? `<span class="pick-check" aria-hidden="true">${icons.check}</span>` : ''}
    </button>
    <button type="button" class="fav-btn${fav ? ' on' : ''}" data-fav="${esc(r.id)}" aria-pressed="${fav}" aria-label="${fav ? `Remove ${esc(name)} from favorites` : `Add ${esc(name)} to favorites`}">${fav ? icons.starFill : icons.star}</button>
  </div>`;
}

function renderReciters(query) {
  const list = api.reciterList();
  const favs = favorites();
  const box = $('#reciter-results');
  const q = query.trim();
  const group = (label, items, note = '') => `
    <h3 class="list-header">${label}</h3>
    <div class="list" role="listbox" aria-label="${label}">${items.map((r) => reciterRow(r, favs)).join('')}</div>
    ${note ? `<p class="list-footer">${note}</p>` : ''}`;
  if (!q) {
    const favList = favoriteList();
    box.innerHTML = (favList.length ? group('Favorites', favList) : '<p class="list-footer fav-hint">Tap the star next to a reciter to add them to your favorites.</p>') + [
      ['Popular', list.filter((r) => r.popular && r.timingRead), ''],
      ['All reciters (A–Z)', list.filter((r) => !r.popular && r.timingRead), ''],
      ['Mark ayah timings yourself', list.filter((r) => !r.timingRead), 'No published ayah timings: you tap along once per surah.'],
    ].filter(([, g]) => g.length).map(([label, g, note]) => group(label, g, note)).join('');
    return;
  }
  const found = searchReciters(list, q, { favorites: favs });
  box.innerHTML = found.length
    ? group(found.length === 1 ? '1 reciter' : `${found.length} reciters`, found)
    : `<p class="empty-search muted">No reciter matches “${esc(q)}”. Try part of the name, or type it in Arabic.</p>`;
}

function toggleFavorite(id) {
  const list = settings.favoriteReciters || [];
  const on = list.includes(id);
  saveSettings({ favoriteReciters: on ? list.filter((x) => x !== id) : [...list, id] });
  const box = $('#reciter-results');
  const top = box.scrollTop;
  renderReciters($('#reciter-q').value);
  box.scrollTop = top;
  renderFavChips();
  const r = api.reciter(id);
  toast(on ? `${api.reciterLabel(r)} removed from favorites` : `${api.reciterLabel(r)} added to favorites`);
}

// One-tap switching between favorite reciters, under the Reciter row of the Practice sheet
function renderFavChips() {
  const box = $('#fav-chips');
  if (!box) return;
  const favList = favoriteList();
  box.hidden = !favList.length;
  box.innerHTML = favList.map((r) => {
    const on = r.id === settings.reciter;
    return `<button type="button" class="chip${on ? ' on' : ''}" data-reciter="${esc(r.id)}" aria-pressed="${on}">${esc(api.reciterLabel(r))}</button>`;
  }).join('');
  box.querySelector('.chip.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function pickReciter(id) {
  const fn = onReciterPick;
  onReciterPick = null;
  reciterDlg.close();
  fn?.(id);
}

$('#reciter-q').addEventListener('input', (e) => renderReciters(e.target.value));
$('#reciter-q').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();   // Enter picks the best match instead of closing the sheet
  const first = $('#reciter-results .pick-main');
  if (first) pickReciter(first.dataset.id);
});
$('#reciter-results').addEventListener('click', (e) => {
  const fav = e.target.closest('[data-fav]');
  if (fav) { toggleFavorite(fav.dataset.fav); return; }
  const row = e.target.closest('.pick-main');
  if (row) pickReciter(row.dataset.id);
});

// On a computer, clicking anywhere on a row with a dropdown opens it (a phone already does this
// when the row is tapped). Otherwise only the small value at the right edge opens the list.
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
document.addEventListener('click', (e) => {
  if (!finePointer.matches) return;
  const row = e.target.closest('label.row');
  if (!row || e.target.closest('select, input, button, a')) return;
  const sel = row.querySelector('select');
  if (!sel || sel.disabled || typeof sel.showPicker !== 'function') return;
  e.preventDefault();
  try { sel.showPicker(); } catch { sel.focus(); }
});

// ---------- the practice buttons: one of each, the same everywhere ----------
// Start is on the surah screen (and the play button of its card on Today). Move on, Next page and
// Finish are in the player bar, so they work from any tab, on whatever range is playing.

// Start: the range saved for the open surah, with your repetition, from its first ayah
async function startPlan() {
  if (!current || current.audio !== 'ready') return;
  const p = currentPlan();
  const rep = repetition();
  store.setPlan(current.num, p);
  store.setLast({ surah: current.num, from: p.from, to: p.to });
  await startSession({ steps: rangeSteps({ ...p, ...rep }), gap: rep.gap, repeats: rep.repeats, link: rep.link, title: `ayat ${span(p.from, p.to)}`, range: true, loop: p });
}

// What the playing range can do next: move on one ayah, go to the next page, or finish the surah
function nextMoves() {
  const s = player.session;
  const m = s?.meta;
  if (!m?.loop || m.review) return null;
  const { from, to } = m.loop;
  const timings = s.timings;
  const canMove = !!timings?.[to + 1];
  let page = null;
  if (canMove) {
    const part = pages.partOf(m.surah, pages.pageOf(m.surah, to + 1));
    if (part) page = { page: part.page, from: to + 1, to: Math.min(part.to, maxContiguous(timings)), rest: to + 1 > part.from };
  }
  const last = chapters[m.surah - 1]?.verses_count;
  return { from, to, canMove, page, finish: !canMove && to >= last };
}

// Plays the next range of the surah that's playing, with the same reciter and repetition
function playNext(next, steps, title) {
  const s = player.session;
  const m = s.meta;
  store.setPlan(m.surah, next);
  store.setLast({ surah: m.surah, from: next.from, to: next.to, at: Date.now() });
  activity.mark('practice');
  player.start({
    key: player.key,
    src: player.audio.src,
    timings: s.timings,
    steps,
    gap: m.gap ?? settings.gap,
    loop: next,
    meta: { ...m, title: `${m.surahName} ${title}`, loop: next },
  });
}

const repOf = (m) => ({ repeats: m.repeats || settings.repeats, link: m.link || settings.linkRepeats });

// Move on: the range slides forward one ayah. The ayah that leaves it goes to Revise; the new ayah
// plays on its own, then the whole new range together, on repeat.
function moveOn() {
  const mv = nextMoves();
  if (!mv?.canMove) return;
  const m = player.session.meta;
  if (revision.addNew(m.surah, [mv.from])) {
    updateDueBadge();
    toast(`Ayah ${mv.from} moved to Revise. It comes back later today.`);
  }
  const next = { from: mv.from + 1, to: mv.to + 1 };
  playNext(next, moveOnSteps({ ...mv, ...repOf(m) }), `ayat ${span(next.from, next.to)}`);
}

// Next page: the whole range goes to Revise and the next page starts (or the rest of this one)
function nextPage() {
  const mv = nextMoves();
  if (!mv?.page) return;
  const m = player.session.meta;
  const np = mv.page;
  if (revision.addNew(m.surah, ayatOf(mv.from, mv.to))) {
    updateDueBadge();
    toast(`Ayat ${span(mv.from, mv.to)} moved to Revise. On to page ${np.page}.`);
  }
  const next = { from: np.from, to: np.to };
  playNext(next, rangeSteps({ ...next, ...repOf(m) }), `page ${np.page}`);
}

// Finish: the last range of the surah goes to Revise and playback stops
function finishSurah() {
  const mv = nextMoves();
  if (!mv?.finish) return;
  const m = player.session.meta;
  const added = revision.addNew(m.surah, ayatOf(mv.from, mv.to));
  player.stop();
  updateDueBadge();
  toast(`${m.surahName} finished, masha’Allah.${added ? ` Ayat ${span(mv.from, mv.to)} moved to Revise.` : ''}`, 4500);
}

const ayatOf = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

async function playFull() {
  await startSession({ steps: [{ kind: 'full', from: 1, to: 1, repeats: 1 }], gap: 0, title: '' });
}

async function startSession(opts) {
  if (opts.range) {
    activity.mark('practice');
    const l = store.getLast();
    if (l && l.surah === current.num) store.setLast({ ...l, at: Date.now() });
  }
  const r = api.reciter(settings.reciter);
  const src = await api.resolveAudio(current.audioUrl);
  player.start({
    ...opts,
    key: current.audioUrl,
    src,
    timings: current.timings,
    meta: {
      surah: current.num,
      surahName: current.chapter.name_simple,
      reciter: api.reciterLabel(r),
      title: `${current.chapter.name_simple} ${opts.title}`.trim(),
      range: !!opts.range,
      loop: opts.loop || null,
      gap: opts.gap,
      repeats: opts.repeats,
      link: opts.link,
    },
  });
}

async function toggleOffline(saved) {
  const btn = $('#offline');
  if (saved) {
    await api.removeOffline(current.audioUrl);
    toast('Offline audio removed.');
    loadAudioState();
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Downloading…';
  try {
    await api.saveOffline(current.audioUrl);
    toast('Audio saved. This surah now plays offline.');
  } catch {
    toast('Couldn’t save this audio for offline use.');
  }
  loadAudioState();
}

// Where a reciter's timings come from: mp3quran's published timings, the user's own marks,
// or timings detected automatically and shipped with the app.
async function rawTimings(r, surah) {
  if (r.timingRead) return { timings: await api.getTimings(r, surah), source: 'official' };
  const mine = store.getTimings(r.id, surah);
  if (mine) return { timings: mine, source: 'mine' };
  const auto = await api.getBundledTimings(r, surah);
  return { timings: auto, source: auto ? 'auto' : null };
}

// ---------- marking ----------

async function markView(n) {
  if (!(n >= 1 && n <= 114)) { location.replace('#/surahs'); return; }
  view.innerHTML = loading();
  await ensureChapters();
  const chapter = chapters[n - 1];
  const verses = await api.getVerses(n);
  if (player.session) player.stop();
  await api.getReciters();
  const chosen = api.reciter(settings.reciter);
  const r = chosen.timingRead ? api.SOBHI_RECITER : chosen;
  const src = await api.resolveAudio(api.audioUrl(r, n));
  cleanup = renderMarker(view, {
    chapter,
    verses,
    reciter: r,
    src,
    existing: store.getTimings(r.id, n),
    onSave(list) {
      if (!store.setTimings(r.id, n, list)) { toast('Couldn’t save: this device’s storage is full.'); return; }
      saveSettings({ reciter: r.id });
      toast(`Saved timings for ${list.length} ayat.`);
      if (nav.backInfo()?.hash === `#/surah/${n}`) nav.back();
      else { nav.replaceTop(`#/surah/${n}`); route(); }
    },
  });
}

// ---------- revision ----------

// Memorized: every ayah in Revise (it joins when you move past it with Move on, Next page or Finish),
// and ayat ticked as memorized in earlier versions of the app. Returns surah → Set of ayat.
function memorizedMap() {
  const out = new Map();
  const add = (n, a) => { if (!out.has(n)) out.set(n, new Set()); out.get(n).add(a); };
  for (const e of revision.entries()) add(e.surah, e.ayah);
  for (let n = 1; n <= 114; n++) for (const a of store.getMemorizedSet(n)) add(n, a);
  return out;
}
const memorizedSet = (n) => memorizedMap().get(n) || new Set();
const countAll = (known) => [...known.values()].reduce((t, set) => t + set.size, 0);

function updateDueBadge() {
  const badge = $('#due-badge');
  if (!badge) return;
  const n = revision.dueCount();
  badge.textContent = n > 99 ? '99+' : String(n);
  badge.hidden = n === 0;
}

const surahName = (n) => chapters[n - 1]?.name_simple || `Surah ${n}`;

function fmtWhen(t) {
  const d = new Date(t);
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `today at ${time}`;
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  if (d.toDateString() === tomorrow.toDateString()) return 'tomorrow morning';
  return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
}

function passageLabel(p) {
  if (p.stale && p.items.some((x) => x.r)) return `Not revised for ${p.staleDays} days`;
  if (p.weak) return 'Weak spot';
  return p.old ? 'Long-term' : 'Recent';
}

async function todayView() {
  view.innerHTML = loading();
  await ensureChapters();
  const plan = revision.todayPlan({ cap: settings.reviewCap });

  if (!plan.total) {
    view.innerHTML = `
      <h1 class="page-title">Revise</h1>
      <div class="card explain">
        <p><strong>Nothing to revise yet.</strong></p>
        <p class="muted">While you memorize, each ayah you move past (with Move on or Next page) joins Revise. It comes back later today, tomorrow morning, then after 2, 3 and 7 days, then less and less often.</p>
        <a class="btn wide" href="#/surahs">Choose a surah</a>
      </div>`;
    return;
  }

  const old = plan.today.filter((p) => p.old);
  const recent = plan.today.filter((p) => !p.old);
  const row = (p, i) => `
    <li class="passage">
      <div>
        <strong>${esc(surahName(p.surah))} ${span(p.from, p.to)}</strong>
        <span class="muted small">${p.items.length} ${p.items.length === 1 ? 'ayah' : 'ayat'} · ${passageLabel(p)}</span>
      </div>
      <button class="btn small-btn" data-start="${i}">Revise</button>
    </li>`;
  const section = (title, list, offset) => list.length
    ? `<h2 class="list-header">${title}</h2><ol class="list passages">${list.map((p, i) => row(p, i + offset)).join('')}</ol>` : '';

  view.innerHTML = `
    <h1 class="page-title">Revise</h1>
    ${plan.today.length ? `
      <p class="muted subtitle">${plan.shownAyat} ayat in ${plan.today.length} ${plan.today.length === 1 ? 'passage' : 'passages'}${plan.doneToday ? ` · ${plan.doneToday} done today` : ''}</p>
      <button class="btn primary wide" id="start-review" type="button">${icons.play}<span>Start revising</span></button>
      ${plan.behind ? `<div class="notice small"><p>You’re behind on revising (${plan.dueAyat} ayat due, daily limit ${settings.reviewCap}). The rest will wait for the next days. Consider revising before learning new ayat until you catch up.</p></div>` : ''}
      ${section('Long-term', old, 0)}
      ${section('Recent', recent, old.length)}` : `
      <div class="card explain">
        <p><strong>${plan.doneToday ? `Done for today. ${plan.doneToday} ayat revised. Masha’Allah!` : 'All caught up.'}</strong></p>
        ${plan.waiting ? `<p class="muted">You’ve reached today’s limit of ${settings.reviewCap} ayat. ${plan.waiting} more will come tomorrow. You can raise the limit in Settings.</p>` : ''}
        ${plan.nextDue ? `<p class="muted">Next due: ${fmtWhen(plan.nextDue)}.</p>` : ''}
      </div>`}
    ${plan.laterToday && plan.today.length ? `<p class="muted small">${plan.laterToday} more ${plan.laterToday === 1 ? 'ayah comes' : 'ayat come'} back later today.</p>` : ''}`;

  $('#start-review')?.addEventListener('click', () => openReview(0));
  for (const list of view.querySelectorAll('.passages')) {
    list.addEventListener('click', (e) => {
      const i = e.target.closest('[data-start]')?.dataset.start;
      if (i != null) openReview(Number(i));
    });
  }
}

let reviewQueue = null; // { passages, index, revised }

// Start revising: today's passages, long-term first (the order the Revise tab lists them), from passage i.
// The Start revising button, each passage's Revise button and the Revise card on Today all use this.
function startRevising(i = 0) {
  const plan = revision.todayPlan({ cap: settings.reviewCap });
  const list = [...plan.today.filter((p) => p.old), ...plan.today.filter((p) => !p.old)].slice(i);
  if (!list.length) return false;
  reviewQueue = { passages: list, index: 0, revised: 0, again: 0 };
  return true;
}

function openReview(i = 0) {
  if (!startRevising(i)) { route(); return; }
  if (location.hash === '#/review') route();
  else location.hash = '#/review';
}

async function audioFor(surah) {
  // Prefer the chosen reciter; fall back to Idris Abkar when there are no timings.
  for (const id of [settings.reciter, 'abkar']) {
    await api.getReciters();
    const r = api.reciter(id);
    if (!(await api.isAvailable(r, surah))) continue;
    try {
      const { timings: raw } = await rawTimings(r, surah);
      const timings = store.withFixes(r.id, surah, raw);
      if (timings && Object.keys(timings).length) return { reciter: r, timings, url: api.audioUrl(r, surah) };
    } catch { /* try next */ }
  }
  return null;
}

async function reviewView() {
  if (!reviewQueue || reviewQueue.index >= reviewQueue.passages.length) {
    if (!reviewQueue) { location.replace('#/revise'); return; }
    return reviewSummary();
  }
  view.innerHTML = loading();
  await ensureChapters();
  const q = reviewQueue;
  const p = q.passages[q.index];
  const verses = (await api.getVerses(p.surah)).filter((v) => v.n >= p.from && v.n <= p.to);
  const maxGap = settings.maxGap;
  const preview = (g) => revision.fmtGap(revision.previewInterval(p.items, g, maxGap));
  const firstWord = verses[0]?.text.split(' ')[0] || '';

  view.innerHTML = `
    <a href="#/revise" class="back">${icons.back}<span>Revise</span></a>
    <p class="muted small review-count">Passage ${q.index + 1} of ${q.passages.length} · ${passageLabel(p)}</p>
    <h1 class="page-title">${esc(surahName(p.surah))} · ${p.from === p.to ? `ayah ${p.from}` : `ayat ${p.from}–${p.to}`}</h1>
    <p class="muted" id="review-help">Recite from memory, then reveal to check yourself.</p>

    <div class="review-tools">
      <button class="btn ghost small-btn" id="hint" type="button">First word</button>
      <button class="btn ghost small-btn" id="listen" type="button" disabled>${icons.play}<span>Listen</span></button>
      <button class="btn primary small-btn" id="reveal" type="button">Reveal</button>
    </div>
    <p class="hint ar" lang="ar" dir="rtl" id="hint-text" hidden>${esc(firstWord)} …</p>

    <div class="review-ayat hidden-text" id="review-ayat">
      ${verses.map((v) => `
        <button class="review-ayah" type="button" data-n="${v.n}" aria-pressed="false" disabled>
          <span class="ayah-num">${v.n}</span>
          <span class="ar" lang="ar" dir="rtl">${v.html} <span class="ayah-end">${arNum(v.n)}</span></span>
        </button>`).join('')}
    </div>

    <div class="grade" id="grade" hidden>
      <p class="muted small">Tap any ayah you slipped on, then rate how it went:</p>
      <div class="grade-row">
        <button class="grade-btn again" data-g="again" type="button"><strong>Forgot</strong><span>${preview('again')}</span></button>
        <button class="grade-btn hard" data-g="hard" type="button"><strong>Hard</strong><span>${preview('hard')}</span></button>
        <button class="grade-btn good" data-g="good" type="button"><strong>Good</strong><span>${preview('good')}</span></button>
        <button class="grade-btn easy" data-g="easy" type="button"><strong>Easy</strong><span>${preview('easy')}</span></button>
      </div>
    </div>
    <p class="small"><button class="link muted" id="stop-revising" type="button">Stop revising these ayat</button></p>`;

  const box = $('#review-ayat');
  $('#hint').addEventListener('click', () => { $('#hint-text').hidden = false; });
  $('#reveal').addEventListener('click', () => {
    box.classList.remove('hidden-text');
    for (const b of box.querySelectorAll('.review-ayah')) b.disabled = false;
    $('#reveal').hidden = true;
    $('#hint').hidden = true;
    $('#hint-text').hidden = true;
    $('#review-help').textContent = 'Check what you recited.';
    $('#grade').hidden = false;
  });
  box.addEventListener('click', (e) => {
    const b = e.target.closest('.review-ayah');
    if (!b || b.disabled) return;
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
  });
  $('#grade').addEventListener('click', (e) => {
    const g = e.target.closest('[data-g]')?.dataset.g;
    if (!g) return;
    const slipped = new Set([...box.querySelectorAll('.review-ayah[aria-pressed="true"]')].map((b) => Number(b.dataset.n)));
    const grades = {};
    for (let a = p.from; a <= p.to; a++) grades[a] = slipped.has(a) ? 'again' : g;
    revision.grade(p.surah, grades, { maxGap });
    activity.mark('revise');
    if (player.session?.meta?.review) player.stop();
    q.revised += p.to - p.from + 1;
    q.again += Object.values(grades).filter((x) => x === 'again').length;
    q.index++;
    updateDueBadge();
    route();
    window.scrollTo(0, 0);
  });
  $('#stop-revising').addEventListener('click', () => {
    if (!confirm(`Stop revising ${surahName(p.surah)} ${span(p.from, p.to)}? They leave Revise and stop counting as memorized. Memorizing them again with Move on brings them back.`)) return;
    revision.remove(p.surah, Array.from({ length: p.to - p.from + 1 }, (_, i) => p.from + i));
    q.index++;
    updateDueBadge();
    route();
  });

  const audio = await audioFor(p.surah);
  const listen = $('#listen');
  if (!audio || !audio.timings[p.from] || !audio.timings[p.to] || !listen) return;
  listen.disabled = false;
  listen.addEventListener('click', async () => {
    const src = await api.resolveAudio(audio.url);
    player.start({
      key: audio.url,
      src,
      timings: audio.timings,
      steps: [{ kind: p.from === p.to ? 'ayah' : 'link', from: p.from, to: p.to, repeats: 1 }],
      gap: 0,
      meta: { surah: p.surah, surahName: surahName(p.surah), reciter: audio.reciter.name, title: `${surahName(p.surah)} ${span(p.from, p.to)}`, review: true },
    });
  });
}

function reviewSummary() {
  const q = reviewQueue;
  reviewQueue = null;
  const plan = revision.todayPlan({ cap: settings.reviewCap });
  view.innerHTML = `
    <div class="empty">
      <h1 class="page-title">All revised. Masha’Allah!</h1>
      <p class="muted">${q.revised} ${q.revised === 1 ? 'ayah' : 'ayat'} revised${q.again ? `, ${q.again} to look at again tomorrow` : ''}.</p>
      ${plan.today.length ? `<p class="muted">${plan.shownAyat} more ayat are due today.</p><button class="btn primary" id="keep-revising" type="button">Keep revising</button>` : `
        ${plan.nextDue ? `<p class="muted">Next due: ${fmtWhen(plan.nextDue)}.</p>` : ''}
        <a class="btn" href="#/">Back to Today</a>`}
    </div>`;
  $('#keep-revising')?.addEventListener('click', () => openReview(0));
}

function revisionStats() {
  const st = revision.stats();
  if (!st.total) return '';
  const weak = revision.toPassages(st.weak).slice(0, 8);
  return `
    <h2 class="list-header">Revise</h2>
    <section class="stats">
      <div class="stat"><span class="stat-n">${st.total}</span><span class="muted small">ayat in Revise</span></div>
      <div class="stat"><span class="stat-n">${st.due}</span><span class="muted small">due now</span></div>
      <div class="stat"><span class="stat-n">${st.weak.length}</span><span class="muted small">weak ayat</span></div>
    </section>
    ${weak.length ? `<p class="muted small">Weak spots (forgotten twice or more): ${weak.map((p) => `<a href="#/surah/${p.surah}">${esc(surahName(p.surah))} ${span(p.from, p.to)}</a>`).join(' · ')}</p>` : ''}`;
}

// ---------- progress ----------

async function progressView() {
  view.innerHTML = loading();
  await ensureChapters();
  let juzs = null;
  try { juzs = await api.getJuzs(); } catch { /* shown as unavailable */ }

  const known = memorizedMap();
  const done = countAll(known);
  const complete = chapters.filter((c) => (known.get(c.id)?.size || 0) >= c.verses_count).length;
  const inProgress = chapters.filter((c) => known.get(c.id)?.size);

  const juzHtml = juzs ? juzs.map((j) => {
    let m = 0;
    for (const [s, [from, to]] of Object.entries(j.ranges)) {
      for (const a of known.get(Number(s)) || []) if (a >= from && a <= to) m++;
    }
    const p = pct(m, j.count);
    return `<div class="juz${p === 100 ? ' full' : ''}" title="${m} of ${j.count} ayat">
      <span class="juz-n">Juz ${j.juz}</span>
      <span class="juz-p">${pctLabel(m, j.count)}</span>
      ${progressBar(p)}
    </div>`;
  }).join('') : '<p class="muted">Juz overview needs an internet connection the first time.</p>';

  view.innerHTML = `
    <h1 class="page-title">Progress</h1>
    <section class="stats">
      <div class="stat"><span class="stat-n">${done}</span><span class="muted small">of ${TOTAL_AYAT} ayat</span></div>
      <div class="stat"><span class="stat-n">${pctLabel(done, TOTAL_AYAT)}</span><span class="muted small">of the Quran</span></div>
      <div class="stat"><span class="stat-n">${complete}</span><span class="muted small">surahs complete</span></div>
    </section>

    ${revisionStats()}

    <h2 class="list-header">By juz</h2>
    <div class="juz-grid">${juzHtml}</div>

    <h2 class="list-header">By surah</h2>
    ${inProgress.length
      ? `<ol class="list surah-list">${inProgress.map((c) => surahRow(c, known)).join('')}</ol>`
      : `<div class="empty"><p class="muted">Nothing memorized yet. An ayah counts once you move past it with Move on or Next page.</p><a class="btn" href="#/surahs">Choose a surah</a></div>`}`;
}

// ---------- keep the screen on while practising ----------

let wakeLock = null;
let wakeBusy = false;
const wantAwake = () => settings.keepAwake && document.visibilityState === 'visible' && !!player.session && !player.paused;

async function updateWakeLock() {
  if (!('wakeLock' in navigator) || wakeBusy) return;
  wakeBusy = true;
  let failed = false;
  try {
    if (wantAwake() && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!wantAwake() && wakeLock) {
      const w = wakeLock;
      wakeLock = null;
      await w.release();
    }
  } catch {
    wakeLock = null; // not allowed right now (low power mode, page hidden): the phone sleeps as usual
    failed = true;
  } finally {
    wakeBusy = false;
  }
  // the state may have changed while the request was pending
  if (!failed && !!wakeLock !== !!wantAwake()) setTimeout(updateWakeLock, 0);
}
player.onState(updateWakeLock);
// the system drops the lock when the app is hidden; take it again on return
document.addEventListener('visibilitychange', updateWakeLock);

// ---------- player bar ----------
// One bar at the bottom, on every tab, while something plays. It holds every control: Pause, Stop and,
// for a range you're memorizing, Move on and Next page (or Finish at the end of the surah). Its title
// opens the surah. A moment after playback starts it tucks into a small pill, so the page has the
// room; scrolling, tapping the pill or pausing brings it back. On the surah that's playing it stays open.

const TUCK_AFTER = 2500;
let barHtml = '';
let tuckTimer = 0;
let wasActive = false;
let wasPaused = false;

player.onState((s) => {
  if (s.error) toast(s.error, 5000);
  if (!s.active || s.paused) { clearTimeout(tuckTimer); tuckTimer = 0; setTucked(false); }
  else if (!wasActive || wasPaused) { setTucked(false); scheduleTuck(); }   // just started or resumed
  wasActive = s.active;
  wasPaused = !!s.paused;
  renderBar(s);
});

function renderBar(s = player.snapshot()) {
  if (s.active) showBar(playerHtml(s));
  else hideBar();
}

// The surah screen of the surah that's playing is open
const onPlayingSurah = () => !!player.session && !!$(`.surah-page[data-n="${player.session.meta.surah}"]`);

function showBar(html) {
  if (html !== barHtml) {
    // the bar is redrawn as playback moves on: keep keyboard focus on the same control
    const key = bar.contains(document.activeElement) ? barControlKey(document.activeElement) : null;
    bar.innerHTML = html;
    barHtml = html;
    if (key) bar.querySelector(key)?.focus({ preventScroll: true });
  }
  bar.hidden = false;
  document.body.classList.add('has-player');
}

// A selector that finds the same control in the redrawn bar
function barControlKey(el) {
  for (const a of ['data-act', 'data-do']) if (el.hasAttribute(a)) return `[${a}="${el.getAttribute(a)}"]`;
  if (el.hasAttribute('data-untuck')) return '[data-untuck]';
  return el.matches('.player-title') ? '.player-title' : null;
}

function hideBar() {
  bar.hidden = true;
  bar.innerHTML = '';
  barHtml = '';
  bar.classList.remove('tucked');
  barHovered = false;
  document.body.classList.remove('has-player');
}

// Move on, Next page or Finish, for the range that's playing
function moveButtons() {
  const mv = nextMoves();
  if (!mv) return '';
  const m = player.session.meta;
  if (mv.canMove) {
    const what = `Move on: ayat ${span(mv.from + 1, mv.to + 1)}. Ayah ${mv.from} goes to Revise.`;
    const pg = mv.page;
    const pageWhat = pg && `${pg.rest ? `Rest of page ${pg.page}` : `Next page: page ${pg.page}`}, ayat ${span(pg.from, pg.to)}. Ayat ${span(mv.from, mv.to)} go to Revise.`;
    return `<div class="player-actions">
      <button class="player-move" data-do="move" type="button" aria-label="${esc(what)}" title="${esc(what)}">${icons.next}<span>Move on: <span class="wide-only">ayat </span>${span(mv.from + 1, mv.to + 1)}</span></button>
      ${pg ? `<button class="player-move" data-do="page" type="button" aria-label="${esc(pageWhat)}" title="${esc(pageWhat)}"><span>${pg.rest ? `Rest of page ${pg.page}` : `Next page: ${pg.page}`}</span></button>` : ''}
    </div>`;
  }
  if (mv.finish) {
    const what = `Finish ${m.surahName}: ayat ${span(mv.from, mv.to)} go to Revise.`;
    return `<div class="player-actions"><button class="player-move" data-do="finish" type="button" aria-label="${esc(what)}" title="${esc(what)}">${icons.check}<span>Finish ${esc(m.surahName)}</span></button></div>`;
  }
  return '';
}

function playerHtml(s) {
  let label;
  if (s.kind === 'full') label = 'Whole surah';
  else if (s.kind === 'ayah') label = `Ayah ${s.from}`;
  else label = `Ayat ${s.from}–${s.to} together`;
  if (s.looping) label += ` · on repeat (${s.r})`;   // keeps going until Move on or Stop
  else {
    if (s.repeats > 1) label += ` · ${s.r} of ${s.repeats}`;
    if (s.count > 1) label = `${s.index + 1}/${s.count} · ${label}`;
  }
  // the pill's short form: what's playing and how far round
  let short = s.kind === 'full' ? 'Whole surah' : s.kind === 'ayah' ? `Ayah ${s.from}` : `Ayat ${s.from}–${s.to}`;
  if (s.looping) short += ' · on repeat';
  else if (s.repeats > 1) short += ` · ${s.r} of ${s.repeats}`;

  const multi = s.count > 1;
  const moves = moveButtons();
  const title = `${esc(s.meta.surahName)}<span class="wide-only"> · ${esc(s.meta.reciter)}</span>`;
  return `
    <div class="player-full">
      <div class="player-inner">
        <div class="player-info">
          ${s.meta.review ? `<span class="player-title">${title}</span>` : `<a href="#/surah/${s.meta.surah}" class="player-title">${title}</a>`}
          <span class="player-label">${s.gapping ? '<em>Your turn, recite…</em> · ' : ''}${label}</span>
        </div>
        <div class="player-ctrls">
          ${multi ? `<button class="icon-btn" data-act="prev" aria-label="Previous step" ${s.index === 0 ? 'disabled' : ''}>${icons.prev}</button>` : ''}
          <button class="icon-btn pp" data-act="toggle" aria-label="${s.paused ? 'Resume' : 'Pause'}">${s.paused ? icons.play : icons.pause}</button>
          ${multi ? `<button class="icon-btn" data-act="next" aria-label="Next step" ${s.index >= s.count - 1 ? 'disabled' : ''}>${icons.next}</button>` : ''}
          <button class="icon-btn" data-act="stop" aria-label="Stop">${icons.stop}</button>
        </div>
      </div>
      ${moves}
      ${multi && !s.looping && !moves ? `<div class="player-progress"><i style="width:${Math.round(s.progress * 100)}%"></i></div>` : ''}
    </div>
    <div class="player-pill">
      <button class="pill-pp" type="button" data-act="toggle" aria-label="${s.paused ? 'Resume' : 'Pause'}">${s.paused ? icons.play : icons.pause}</button>
      <button class="pill-open" type="button" data-untuck aria-label="${esc(`${s.meta.surahName}, ${short}. Show the player`)}"><span>${s.gapping ? '<em>Your turn</em>' : esc(short)}</span>${icons.chevron}</button>
    </div>`;
}

function setTucked(on) {
  bar.classList.toggle('tucked', on);
}

// A mouse over the bar keeps it open. Tracked with pointer events: the browser's :hover can stay on
// the bar after it hides under the pointer (Stop on the surah screen).
let barHovered = false;
bar.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') barHovered = true; });
bar.addEventListener('pointerleave', () => { barHovered = false; });
// tuck unless the bar is in use: paused, hovered with a mouse, or holding keyboard focus
function scheduleTuck(ms = TUCK_AFTER) {
  clearTimeout(tuckTimer);
  tuckTimer = setTimeout(() => {
    tuckTimer = 0;
    if (!player.session || player.paused || onPlayingSurah()) return;
    if (barHovered || bar.querySelector(':focus-visible')) { scheduleTuck(ms); return; }
    setTucked(true);
  }, ms);
}

// The reader scrolling (not "follow the recitation" scrolling for them) brings the whole bar back
function wakeBar() {
  if (!player.session || player.paused) return;
  setTucked(false);
  scheduleTuck();
}
addEventListener('wheel', wakeBar, { passive: true });
addEventListener('touchmove', wakeBar, { passive: true });
addEventListener('keydown', (e) => {
  if (/^(PageUp|PageDown|ArrowUp|ArrowDown|Home|End| )$/.test(e.key) && !e.target.closest?.('input, select, textarea, [contenteditable]')) wakeBar();
});
bar.addEventListener('focusin', () => { if (bar.classList.contains('tucked') && bar.querySelector('.player-full :focus-visible')) wakeBar(); });

bar.addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act) { player[act](); if (act !== 'stop') scheduleTuck(); return; }
  const what = e.target.closest('[data-do]')?.dataset.do;
  if (what === 'move') moveOn();
  else if (what === 'page') nextPage();
  else if (what === 'finish') finishSurah();
  if (what) { scheduleTuck(); return; }
  if (e.target.closest('[data-untuck]')) { setTucked(false); scheduleTuck(5000); }
});

// ---------- settings ----------

const APP_VERSION = '2026.12.17-5';

const selectRow = (name, label, options, value) => `
  <label class="row">
    <span class="row-label">${label}</span>
    <select name="${name}" class="row-select">${options.map(([v, t]) => `<option value="${v}" ${String(v) === String(value) ? 'selected' : ''}>${t}</option>`).join('')}</select>
  </label>`;

const switchRow = (name, label, on) => `
  <label class="row switch-row">
    <span class="row-label">${label}</span>
    <input type="checkbox" class="switch" name="${name}" ${on ? 'checked' : ''}>
  </label>`;

function settingsView() {
  view.innerHTML = `
    <h1 class="large-title">Settings</h1>
    <form id="settings-form" class="settings" onsubmit="return false">
      <h2 class="list-header">Reading</h2>
      <div class="list">
        ${selectRow('theme', 'Appearance', [['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']], settings.theme)}
        ${switchRow('tajweed', 'Tajweed colors', settings.tajweed)}
      </div>

      <h2 class="list-header">Playback</h2>
      <div class="list">
        ${selectRow('speed', 'Speed', [['0.75', '0.75×'], ['0.9', '0.9×'], ['1', 'Normal'], ['1.15', '1.15×'], ['1.25', '1.25×']], settings.speed)}
        ${switchRow('keepAwake', 'Keep screen on', settings.keepAwake)}
      </div>
      <p class="list-footer">“Keep screen on” stops the phone from going to sleep while a session is playing. If you lock the phone, the recitation keeps playing.</p>

      <h2 class="list-header">Revise</h2>
      <div class="list">
        ${selectRow('reviewCap', 'Daily limit', [20, 30, 50, 80, 120, 200].map((v) => [v, `${v} ayat`]), settings.reviewCap)}
        ${selectRow('maxGap', 'Longest gap', [7, 14, 21, 30, 45].map((v) => [v, `${v} days`]), settings.maxGap)}
      </div>
      <p class="list-footer">Every ayah in Revise comes back at least once within the longest gap.</p>

      <h2 class="list-header">Your data</h2>
      <div class="list">
        <button type="button" class="row row-action" id="export">Export backup</button>
        <label class="row row-action">Import backup<input type="file" id="import" accept="application/json" hidden></label>
      </div>
      <p class="list-footer">Your progress, what’s due in Revise, and your timings are saved only on this device. Export a backup to keep them safe or move them to another device.</p>

      <h2 class="list-header">About</h2>
      <div class="list">
        <div class="row"><span class="row-label">Version</span><span class="row-value" id="app-version">${APP_VERSION}</span></div>
      </div>
      <p class="list-footer">Text, tajweed and translation (Saheeh International): Quran.com. Quran font: KFGQPC Uthmanic Script Hafs, © King Fahd Glorious Quran Printing Complex. Recitations and ayah timings: mp3quran.net.</p>
    </form>`;

  const form = $('#settings-form');
  form.addEventListener('change', (e) => {
    if (e.target.id === 'import') return;
    saveSettings({
      theme: form.theme.value,
      tajweed: form.tajweed.checked,
      keepAwake: form.keepAwake.checked,
      speed: Number(form.speed.value),
      reviewCap: Number(form.reviewCap.value),
      maxGap: Number(form.maxGap.value),
    });
    applyTheme();
    player.setRate(settings.speed);
  });

  $('#export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(store.exportAll(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `hifz-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  $('#import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      store.importAll(JSON.parse(await file.text()));
      settings = store.getSettings();
      applyTheme();
      player.setRate(settings.speed);
      toast('Backup restored.');
      route();
    } catch (err) {
      toast(err.message || 'Couldn’t read that file.');
    }
    e.target.value = '';
  });
}

// ---------- navigation bar ----------
// iOS-style: a large title in the page; once it scrolls under the bar, a small title appears
// in the bar. A page's ".back" link moves into the bar's left side.

const navbar = $('#navbar');
const titleObserver = new IntersectionObserver(([entry]) => {
  navbar.classList.toggle('collapsed', !entry.isIntersecting);
}, { rootMargin: '-52px 0px 0px 0px' });

function setupNav() {
  const left = $('#nav-left');
  left.innerHTML = '';
  view.querySelector('a.back')?.remove();
  // Back: to the page below in this tab, labelled with its title
  const info = nav.backInfo();
  if (info) {
    const a = document.createElement('a');
    a.className = 'back';
    a.href = info.hash;
    a.innerHTML = `${icons.back}<span>${esc(info.label)}</span>`;
    a.addEventListener('click', (e) => { e.preventDefault(); nav.back(); });
    left.append(a);
  }
  const right = $('#navbar .nav-right');
  const here = location.hash || '#/';
  right.innerHTML = here === '#/' ? `<a class="nav-icon" href="#/settings" aria-label="Settings" title="Settings">${icons.gear}</a>` : '';
  const title = view.querySelector('.large-title, .page-title, .surah-head h1');
  const text = title ? (title.dataset.title || title.textContent.trim()) : '';
  $('#nav-title').textContent = text;
  nav.setTitle(text);
  document.title = text ? `${text} · Hifz` : 'Hifz · Quran Memorization';
  titleObserver.disconnect();
  navbar.classList.remove('collapsed');
  if (title) titleObserver.observe(title);
  onScroll();
}

function onScroll() {
  navbar.classList.toggle('scrolled', window.scrollY > 2);
}
window.addEventListener('scroll', onScroll, { passive: true });

// ---------- boot ----------

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => { /* offline support unavailable */ });
  // When a new version takes over, reload once so the page runs the new code.
  let reloaded = false;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    location.reload();
  });
}

nav.init(location.hash);
route();
