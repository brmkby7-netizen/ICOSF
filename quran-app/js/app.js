import * as api from './api.js';
import * as store from './storage.js';
import { Player } from './player.js';
import { renderMarker } from './marker.js';
import * as revision from './revision.js';
import * as recite from './recite/client.js';
import { ReciteSession } from './recite/session.js';
import { ayahRef } from './recite/engine.js';
import * as context from './context.js';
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
let lastHighlighted = null;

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

const PAGES = new Set(['', 'surahs', 'surah', 'read', 'test', 'mark', 'revise', 'today', 'review', 'progress', 'settings']);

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
  nav.closeSheets();
  unwatchStart();
  if (!player.session) hideBar();
  const [page, arg, arg2] = location.hash.replace(/^#\/?/, '').split('/');
  if (!PAGES.has(page)) { location.replace('#/'); return; }   // an unknown address: Today
  if (page === 'today') { location.replace(`#/revise${arg ? `/${arg}` : ''}`); return; }   // the old address of Revise
  for (const a of document.querySelectorAll('[data-nav]')) {
    const on = a.dataset.nav === nav.activeTab();
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  updateDueBadge();
  try {
    if (page === 'settings') settingsView();
    else if (page === 'surahs') await browseView();
    else if (page === 'test') await testView(Number(arg), arg2);
    else if (page === 'read') await readerView(arg);
    else if (page === 'revise') {
      // #/revise/start (the Revise card's play button): straight into today's revision
      if (arg === 'start' && startTodayReview()) { nav.replaceTop('#/review'); await reviewView(); } else await todayView();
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
// Pick up where you left off (a row of session cards you can swipe through) and this week (streak and
// daily goal). The ways to study are the tabs.

const hijriDate = (d) => {
  try { return new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', month: 'long', year: 'numeric' }).format(d); } catch { return ''; }
};

// A progress ring (the daily goal, and around the play button of a session card)
const ring = (f, size = 30, width = 4, track = 'var(--fill-2)', color = 'var(--accent)') => {
  const r = (size - width - 1) / 2, c = 2 * Math.PI * r, p = Math.max(0, Math.min(1, f));
  return `<svg class="ring" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${track}" stroke-width="${width}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round"
      stroke-dasharray="${(c * p).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
  </svg>`;
};

const pagesLabel = (x) => (x === 0.5 ? '½ page' : `${x} ${x === 1 ? 'page' : 'pages'}`);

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
  const goal = settings.dailyPages || 1;
  const passed = pages.passedToday();
  const st = activity.streak();
  const week = activity.week();
  const memorized = store.totalMemorized();
  const pagesPassed = new Set(Object.keys(store.getPagesPassed()).map((k) => k.split(':')[1])).size;
  const next = lastCh ? pages.nextToLearn(last.surah, store.getMemorizedSet(last.surah), lastCh.verses_count) : null;
  const readPage = store.getLastRead() || (last ? pages.pageOf(last.surah, last.from) : 1) || 1;
  const readParts = pages.partsOnPage(readPage);

  // ---- session cards
  const cards = [];
  if (lastCh) {
    const memHere = store.countMemorized(last.surah);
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
    const m = store.countMemorized(n);
    cards.push(sessionCard({
      kind: 'recent', eyebrow: 'Recent', title: c.name_simple, arabic: c.name_arabic, sub: `${c.verses_count} ayat · ${c.translated_name.name}`,
      meta: m ? `${m} of ${c.verses_count} memorized` : 'Not started', href: `#/surah/${n}`, play: `#/surah/${n}/play`,
      playLabel: `Play ${c.name_simple}`, progress: m / c.verses_count,
    }));
  }

  const s = lastCh ? last.surah : 1;

  const done = fmtPages(passed) || '0';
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
          <a class="goal" href="${next ? `#/surah/${s}/p${next.page}` : '#/surahs'}" aria-label="Daily goal: ${done} of ${pagesLabel(goal)}${next ? `, next page ${next.page}` : ''}">
            ${ring(passed / goal, 44, 5)}
            <span class="goal-text"><strong>${done}/${goal === 0.5 ? '½' : goal}</strong><span class="muted">${goal === 1 || goal === 0.5 ? 'page' : 'pages'}</span></span>
          </a>
        </div>
        <ol class="week" aria-label="The last seven days">
          ${week.map((d) => `<li class="${d.active ? 'on' : ''}${d.isToday ? ' today' : ''}" title="${esc(d.name)}${d.active ? ': practised' : ''}"><i></i><span>${esc(d.letter)}</span></li>`).join('')}
        </ol>
      </section>

      <a class="progress-line" href="#/progress">
        <span><strong>${memorized}</strong> ayat memorized · <strong>${pagesPassed}</strong> of 604 pages passed</span>
        <span class="progress-more">Progress ${icons.chevron}</span>
      </a>
      </div>
    </div>`;

  // Play buttons start audio after the next page loads: unlock it within this tap
  view.querySelector('.home').addEventListener('click', (e) => {
    if (e.target.closest('[data-unlock]')) player.unlock();
    const b = e.target.closest('[data-browse]');
    if (b) saveSettings({ browseMode: b.dataset.browse });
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

// Ayat as one running text, each with its end marker; `ids` gives each ayah id="aN" (one surah only)
const mushafAyat = (surah, verses, { ids = false, memorized = null } = {}) => verses.map((v) => `<span class="pv-ayah${memorized?.has(v.n) ? ' memorized' : ''}" data-s="${surah}" data-n="${v.n}"${ids ? ` id="a${v.n}"` : ''}>${v.html}<span class="ayah-end"> ${arNum(v.n)}</span></span>`).join(' ');

async function pageParts(page) {
  return Promise.all(pages.partsOnPage(page).map(async (p) => ({ ...p, verses: (await api.getVerses(p.surah)).slice(p.from - 1, p.to) })));
}

// The surah page's Page layout: this surah's ayat, page by page
function surahPagesHtml(num, verses, memorized) {
  const list = pages.pagesOf(num);
  if (!list.length) return `<section class="pv-block"><p class="ar mushaf-text" lang="ar" dir="rtl">${mushafAyat(num, verses, { ids: true, memorized })}</p></section>`;
  return list.map((pg) => `
    <section class="pv-block" data-page="${pg.page}" aria-label="Page ${pg.page}">
      <header class="pv-head"><span>Page ${pg.page}</span><span>Juz ${juzOfPage(pg.page)}</span></header>
      <p class="ar mushaf-text" lang="ar" dir="rtl">${mushafAyat(num, verses.slice(pg.from - 1, pg.to), { ids: true, memorized })}</p>
    </section>`).join('');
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
        <a class="link reader-where" id="rd-where" href="#/surahs" data-browse="page"></a>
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
    if (my !== token || !$('#spread')) return;
    $('#spread').classList.toggle('two', pair.length > 1);
    $('#spread').innerHTML = data.map(({ p, parts }) => `
      <article class="mushaf-page" aria-label="Page ${p}">
        <header class="mp-head"><span class="ar" lang="ar">${esc(parts.map((x) => chapters[x.surah - 1].name_arabic).join(' · '))}</span><span class="mp-juz">Juz ${juzOfPage(p)}</span></header>
        <div class="mp-body">${parts.map((x) => `${x.from === 1 ? surahBanner(x.surah) : ''}<p class="ar mushaf-text" lang="ar" dir="rtl">${mushafAyat(x.surah, x.verses)}</p>`).join('')}</div>
        <footer class="mp-foot">${arNum(p)}</footer>
      </article>`).join('');
    const parts = data.flatMap((d) => d.parts);
    const names = [...new Set(parts.map((x) => surahName(x.surah)))];
    const title = names.join(' · ');
    $('#rd-title').textContent = title;
    $('#rd-sub').textContent = `${pair.length > 1 ? `Pages ${pair[0]}–${pair[1]}` : `Page ${pair[0]}`} · Juz ${juzOfPage(pair[0])}`;
    $('#rd-where').textContent = pair.length > 1 ? `${pair[0]}–${pair[1]} of 604` : `${pair[0]} of 604`;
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
  $('#rd-where').addEventListener('click', () => saveSettings({ browseMode: 'page' }));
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
  if (mode === 'surah') {
    box.innerHTML = `
      <div class="search"><input type="search" id="q" placeholder="Name, number or Arabic" aria-label="Search surahs" autocomplete="off"></div>
      <ol class="list surah-list" id="list">${chapters.map(surahRow).join('')}</ol>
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
      for (const [sn, [f, t]] of parts) for (const a of store.getMemorizedSet(sn)) if (a >= f && a <= t) m++;
      return `<li><a class="surah-row" href="#/surah/${s0}/a${a0}">
        <span class="num">${j.juz}</span>
        <span class="names"><strong>Juz ${j.juz}</strong><span class="muted small">${esc(surahName(s0))} ${a0} – ${esc(surahName(s1))} ${a1}</span>${m ? progressBar(pct(m, j.count)) : ''}</span>
      </a></li>`;
    }).join('')}</ol>`;
  } else {
    const last = store.getLast();
    const lastCh = last && chapters[last.surah - 1];
    const suggest = lastCh ? (pages.nextToLearn(last.surah, store.getMemorizedSet(last.surah), lastCh.verses_count)?.page || pages.pageOf(last.surah, last.from) || 1) : 1;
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

function surahRow(c) {
  const done = store.countMemorized(c.id);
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

// ---------- surah ----------

async function surahView(n, at) {
  if (!(n >= 1 && n <= 114)) { location.replace('#/surahs'); return; }
  view.innerHTML = loading();
  await ensureChapters();
  const chapter = chapters[n - 1];
  const [verses] = await Promise.all([api.getVerses(n), api.getReciters(), pages.load().catch(() => {})]);
  if (!settings.reciter || api.reciter(settings.reciter).id !== settings.reciter) saveSettings({ reciter: 'abkar' });
  if (player.session && player.session.meta.surah !== n) player.stop();
  current = { num: n, chapter, verses, timings: null, audioUrl: null, initial: null };
  const ma = /^a(\d+)(?:-(\d+))?$/.exec(at || ''), mp = /^p(\d+)$/.exec(at || '');
  if (ma) { const a = Math.min(Number(ma[1]), verses.length); current.initial = { from: a, to: Math.min(ma[2] ? Math.max(a, Number(ma[2])) : a + 4, verses.length) }; }
  if (mp) { const part = pages.partOf(n, Number(mp[1])); if (part) current.initial = { from: part.from, to: part.to }; }
  current.autoplay = at === 'play';
  current.scrollToCtx = at === 'ctx';
  store.addRecent(n);
  renderSurah();
  const offTime = player.onTime(highlight);
  cleanup = () => { offTime(); lastHighlighted = null; };
}

function selectOptions(max, selected) {
  let out = '';
  for (let i = 1; i <= max; i++) out += `<option value="${i}" ${i === selected ? 'selected' : ''}>${i}</option>`;
  return out;
}

function renderSurah() {
  const { num, chapter, verses } = current;
  ctxKey = '';
  movedTo = 0;
  const mem = store.getMemorizedSet(num);
  const plan = current.initial || store.getPlan(num);
  const from = plan ? plan.from : 1;
  const to = plan ? plan.to : Math.min(verses.length, 5);

  view.innerHTML = `
    <a href="#/surahs" class="back">${icons.back}<span>Memorize</span></a>
    <div class="surah-split">
    <div class="surah-side">
    <header class="surah-head">
      <p class="ar surah-title-ar" lang="ar" dir="rtl">${esc(chapter.name_arabic)}</p>
      <h1>${esc(chapter.name_simple)}</h1>
      <p class="muted">${chapter.id} · ${esc(chapter.translated_name.name)} · ${chapter.verses_count} ayat · ${chapter.revelation_place === 'makkah' ? 'Makki' : 'Madani'}</p>
    </header>

    <section class="practice" aria-label="Practice">
      <h2 class="list-header">Practice</h2>
      <div class="list">
        <button type="button" class="row chev" id="reciter-btn" aria-haspopup="dialog">
          <span class="row-label">Reciter</span>
          <span class="row-value reciter-value" id="reciter-name">${esc(api.reciterLabel(api.reciter(settings.reciter)))}</span>
        </button>
        <div class="fav-chips" id="fav-chips" role="group" aria-label="Favorite reciters" hidden></div>
      </div>
      <div id="audio-status"></div>
      <div id="practice-controls" hidden>
        <div class="list" id="today-page-box" hidden>
          <button type="button" class="row chev" id="today-page">
            <span class="row-label">Today’s page</span>
            <span class="row-value" id="today-page-value"></span>
          </button>
        </div>
        <p class="list-footer" id="today-page-note"></p>
        <div class="seg-control" id="range-mode" role="radiogroup" aria-label="Choose the range by" hidden>
          <button type="button" role="radio" data-mode="ayat" aria-checked="true">By ayah</button>
          <button type="button" role="radio" data-mode="pages" aria-checked="false">By page</button>
        </div>
        <div class="list range-list">
          <label class="row ayah-row"><span class="row-label">From ayah</span><select id="from" class="row-select" data-v="${from}"></select></label>
          <label class="row ayah-row"><span class="row-label">To ayah</span><select id="to" class="row-select" data-v="${to}"></select></label>
          <label class="row page-row" hidden><span class="row-label">From page</span><select id="from-page" class="row-select" aria-label="From page"></select></label>
          <label class="row page-row" hidden><span class="row-label">To page</span><select id="to-page" class="row-select" aria-label="To page"></select></label>
        </div>
        <section class="page-track" id="page-track" aria-label="Pages"></section>
        <section class="ctx" id="ctx" aria-label="Understand before you memorize"></section>
        <div class="list rep-list">
          <button type="button" class="row disclose" id="rep-toggle" aria-expanded="false" aria-controls="repeats link gap">
            <span class="row-label">Repetition</span>
            <span class="row-value" id="rep-summary"></span>
          </button>
          <label class="row rep-row" hidden><span class="row-label">Each ayah</span>
            <select id="repeats" class="row-select">${countOptions(settings.repeats)}</select>
          </label>
          <label class="row rep-row" hidden><span class="row-label">Link together</span>
            <select id="link" class="row-select">${countOptions(settings.linkRepeats)}</select>
          </label>
          <label class="row rep-row" hidden><span class="row-label">Pause to recite</span>
            <select id="gap" class="row-select">${[0, 1, 2, 3, 5, 8].map((v) => `<option value="${v}" ${v === settings.gap ? 'selected' : ''}>${v ? `${v} s` : 'None'}</option>`).join('')}</select>
          </label>
        </div>
        <p class="list-footer plan" id="plan"></p>
        <div class="session-choice">
          <button class="btn primary wide" id="start" type="button">${icons.play}<span id="start-label">Start</span></button>
        </div>
        <div class="session-choice" id="move-on-box" hidden>
          <div class="move-row">
            <button class="btn move-on" id="move-on" type="button"><span class="mv-title">${icons.next}Move on</span><span class="mv-sub" id="move-on-label"></span></button>
            <button class="btn move-on" id="next-page" type="button" hidden><span class="mv-title">${icons.next}Next page</span><span class="mv-sub" id="next-page-label"></span></button>
          </div>
          <p class="list-footer plan" id="move-on-plan"></p>
          <p class="list-footer move-on-meaning" id="move-on-meaning"></p>
        </div>
        <p class="list-footer plan" id="end-note" hidden></p>
      </div>
      <div class="session-choice">
        <button class="btn wide" id="test-me" type="button">${icons.mic}<span>Test yourself</span></button>
        <p class="list-footer">Recite the range from memory; the app listens and reveals each word you get right.</p>
      </div>
    </section>

    </div>
    <div class="surah-main">
    <div class="text-head">
      <h2 class="list-header">Text</h2>
      <div class="seg-control layout-mode" role="radiogroup" aria-label="Text layout">
        <button type="button" role="radio" data-layout="ayah" aria-checked="${settings.layout !== 'page'}">Ayah by ayah</button>
        <button type="button" role="radio" data-layout="page" aria-checked="${settings.layout === 'page'}">Page</button>
      </div>
    </div>
    <div class="mem-bar">
      <span id="mem-count"></span>
      <span class="mem-actions">
        <button class="link" id="hide-text" type="button" aria-pressed="false">Hide text</button>
        <button class="link" id="mark-all" type="button">Mark all memorized</button>
        <button class="link" id="clear-all" type="button">Clear</button>
      </span>
    </div>

    ${chapter.bismillah_pre ? '<p class="ar basmala" lang="ar" dir="rtl">بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ</p>' : ''}

    ${tajweedLegend()}

    <div class="ayat${settings.showTranslation ? '' : ' no-tr'}${settings.tajweed ? '' : ' no-tajweed'}${settings.layout === 'page' ? ' layout-page' : ''}" id="ayat">
      ${ayatHtml(num, verses, mem)}
    </div>
    </div>
    </div>`;

  updateMemCount();
  watchStart($('#start'));

  $('#reciter-btn').addEventListener('click', () => openReciterPicker(changeReciter));
  $('#fav-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-reciter]');
    if (chip) changeReciter(chip.dataset.reciter);
  });
  renderFavChips();

  for (const id of ['from', 'to', 'repeats', 'link', 'gap']) $(`#${id}`).addEventListener('change', updatePlan);
  $('#from-page').addEventListener('change', (e) => pickPages('from', Number(e.target.value)));
  $('#to-page').addEventListener('change', (e) => pickPages('to', Number(e.target.value)));
  $('#today-page').addEventListener('click', () => {
    const part = todayPart();
    if (!part) return;
    setRange(part.from, part.to);
  });
  $('#page-track').addEventListener('click', (e) => {
    const b = e.target.closest('[data-test-range]');
    if (b) location.hash = `#/test/${current.num}/${b.dataset.testRange}`;
  });
  $('#next-page').addEventListener('click', moveOnPage);
  $('#range-mode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b || b.dataset.mode === settings.rangeMode) return;
    saveSettings({ rangeMode: b.dataset.mode });
    applyRangeMode();
  });
  $('#rep-toggle').addEventListener('click', () => {
    const open = $('#rep-toggle').getAttribute('aria-expanded') !== 'true';
    $('#rep-toggle').setAttribute('aria-expanded', String(open));
    for (const row of document.querySelectorAll('.rep-row')) row.hidden = !open;
  });
  $('#ctx').addEventListener('click', onContextClick);
  $('#start').addEventListener('click', startRange);
  $('#move-on').addEventListener('click', moveOn);
  $('#test-me').addEventListener('click', () => {
    if ($('#from').options.length) rememberRange(readRange());
    location.hash = `#/test/${current.num}`;
  });

  view.querySelector('.layout-mode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-layout]');
    if (!b || b.dataset.layout === settings.layout) return;
    saveSettings({ layout: b.dataset.layout });
    for (const x of view.querySelectorAll('.layout-mode [data-layout]')) x.setAttribute('aria-checked', String(x === b));
    const box = $('#ayat');
    box.classList.toggle('layout-page', settings.layout === 'page');
    box.innerHTML = ayatHtml(num, verses, store.getMemorizedSet(num));
    lastHighlighted = null;
    markFixedAyat();
  });

  $('#ayat').addEventListener('click', (e) => {
    // Page layout: tap an ayah to hear it (or, with the text hidden, to check it)
    const pv = e.target.closest('.pv-ayah');
    if (pv) {
      if ($('#ayat').classList.contains('test-mode')) pv.classList.toggle('revealed');
      else playOne(Number(pv.dataset.n));
      return;
    }
    const art = e.target.closest('.ayah');
    if (!art) return;
    const n = Number(art.dataset.n);
    if (e.target.closest('.mem')) toggleMemorized(n, art);
    else if (e.target.closest('.play-one')) playOne(n);
    else if (e.target.closest('.fix-one')) openTimingFix(n);
    else if (e.target.closest('.ayah-text') && $('#ayat').classList.contains('test-mode')) {
      e.target.closest('.ayah-text').classList.toggle('revealed');
    }
  });

  $('#hide-text').addEventListener('click', (e) => {
    const on = $('#ayat').classList.toggle('test-mode');
    e.target.setAttribute('aria-pressed', String(on));
    e.target.textContent = on ? 'Show text' : 'Hide text';
    for (const el of document.querySelectorAll('.ayah-text.revealed, .pv-ayah.revealed')) el.classList.remove('revealed');
    if (on) toast('Recite from memory. Tap an ayah to check it.');
  });

  $('#mark-all').addEventListener('click', () => {
    const all = verses.map((v) => v.n);
    store.setMemorized(num, new Set(all));
    const added = revision.addKnown(num, all, { spread: true });
    refreshMemorized();
    updateDueBadge();
    toast(`${chapter.name_simple} marked as memorized${added ? ' and added to Revise' : ''}. Masha’Allah!`);
  });
  $('#clear-all').addEventListener('click', () => {
    if (!store.countMemorized(num)) return;
    if (!confirm(`Clear memorized marks for ${chapter.name_simple}? These ayat will also leave Revise.`)) return;
    revision.remove(num, [...store.getMemorizedSet(num)]);
    store.setMemorized(num, new Set());
    updateDueBadge();
    refreshMemorized();
  });

  loadAudioState();
}

const TAJWEED_KEY = [
  ['madd-6', 'Necessary madd · 6'],
  ['madd-4', 'Obligatory madd · 4–5'],
  ['madd-246', 'Permissible madd · 2, 4, 6'],
  ['madd-2', 'Normal madd · 2'],
  ['ghunnah', 'Ghunnah · ikhfa · iqlab · idgham with ghunnah'],
  ['qalqalah', 'Qalqalah'],
  ['silent', 'Not pronounced · idgham without ghunnah'],
];

function tajweedLegend() {
  return `<details class="tajweed-key"${settings.tajweed ? '' : ' hidden'}>
    <summary>Tajweed colors</summary>
    <ul>${TAJWEED_KEY.map(([k, label]) => `<li><span class="swatch sw-${k}"></span>${label}</li>`).join('')}</ul>
  </details>`;
}

// The surah's text in the chosen layout: one card per ayah, or running text page by page
const ayatHtml = (num, verses, mem) => (settings.layout === 'page' ? surahPagesHtml(num, verses, mem) : verses.map((v) => ayahHtml(v, mem.has(v.n))).join(''));

const ayahHtml = (v, memorized) => `
  <article class="ayah${memorized ? ' memorized' : ''}" data-n="${v.n}" id="a${v.n}">
    <div class="ayah-tools">
      <span class="ayah-num">${v.n}</span>
      <button class="icon-btn play-one" type="button" aria-label="Play ayah ${v.n}" title="Play this ayah">${icons.play}</button>
      <button class="icon-btn fix-one" type="button" aria-label="Adjust timing of ayah ${v.n}" title="Adjust timing" hidden>${icons.clock}</button>
      <button class="icon-btn mem" type="button" aria-pressed="${memorized}" aria-label="Memorized ayah ${v.n}" title="Mark as memorized">${icons.check}</button>
    </div>
    <p class="ar ayah-text" lang="ar" dir="rtl">${v.html} <span class="ayah-end">${arNum(v.n)}</span></p>
    <p class="tr">${esc(v.translation)}</p>
  </article>`;

function updateMemCount() {
  const n = store.countMemorized(current.num);
  const total = current.verses.length;
  $('#mem-count').innerHTML = `<strong>${n}</strong> of ${total} memorized ${progressBar(pct(n, total))}`;
}

function toggleMemorized(n, art) {
  const set = store.getMemorizedSet(current.num);
  set.has(n) ? set.delete(n) : set.add(n);
  store.setMemorized(current.num, set);
  const on = set.has(n);
  if (on) revision.addKnown(current.num, [n]);
  else revision.remove(current.num, [n]);
  updateDueBadge();
  art.classList.toggle('memorized', on);
  art.querySelector('.mem').setAttribute('aria-pressed', String(on));
  updateMemCount();
  if (on && set.size === current.verses.length) toast(`You’ve memorized all of ${current.chapter.name_simple}. Masha’Allah!`);
}

function refreshMemorized() {
  const set = store.getMemorizedSet(current.num);
  for (const art of document.querySelectorAll('.ayah, .pv-ayah')) {
    const on = set.has(Number(art.dataset.n));
    art.classList.toggle('memorized', on);
    art.querySelector('.mem')?.setAttribute('aria-pressed', String(on));
  }
  updateMemCount();
}

// Loads the chosen reciter's audio and timings for the open surah. Returns true when practice can start.
async function loadAudioState() {
  const r = api.reciter(settings.reciter);
  const { num, verses } = current;
  const box = $('#audio-status');
  const controls = $('#practice-controls');
  current.timings = null;
  markFixedAyat();
  current.audioUrl = api.audioUrl(r, num);
  controls.hidden = true;
  box.innerHTML = loading('Loading recitation…');

  const available = await api.isAvailable(r, num);
  if (current?.num !== num || settings.reciter !== r.id) return false;
  if (!available) {
    box.innerHTML = notice(`${esc(r.name)}’s recording of this surah isn’t available. Choose another reciter.`);
    return false;
  }

  let timings, source;
  try {
    ({ timings, source } = await rawTimings(r, num));
  } catch {
    box.innerHTML = notice('Couldn’t load the ayah timings. Check your connection and open this surah again.');
    return false;
  }
  if (current?.num !== num || settings.reciter !== r.id) return false;
  if (r.timingRead && !Object.keys(timings || {}).length) {
    box.innerHTML = notice(`${esc(api.reciterLabel(r))}’s recording of this surah isn’t available. Choose another reciter.`);
    return false;
  }

  current.timings = store.withFixes(r.id, num, timings);
  markFixedAyat();
  const marked = Math.min(maxContiguous(timings), verses.length);
  const saved = await api.isSavedOffline(current.audioUrl);
  const offlineBtn = `<button class="link" id="offline" type="button">${saved ? 'Saved offline ✓ · Remove' : 'Save audio for offline'}</button>`;

  if (!r.timingRead && marked === 0) {
    box.innerHTML = notice(
      `To loop ayat with ${esc(r.name)}, mark where each ayah ends. You only do this once per surah: tap along while it plays.`,
      `<a class="btn primary" href="#/mark/${num}">Mark ayah timings</a>
       <button class="btn ghost" id="play-full" type="button">${icons.play}<span>Play whole surah</span></button>`,
    );
    $('#play-full').addEventListener('click', playFull);
    return false;
  }

  if (!r.timingRead && marked < verses.length) {
    box.innerHTML = notice(
      `You’ve marked ayat 1–${marked} of ${verses.length}. You can practise those now.`,
      `<a class="btn" href="#/mark/${num}">Continue marking</a>`,
    ) + `<p class="small muted status-line">${offlineBtn}</p>`;
  } else {
    const label = source === 'official' ? 'Ayah timings by mp3quran.net'
      : source === 'auto' ? `Ayah timings detected automatically. If an ayah starts or stops in the wrong place, tap its ${icons.clock} to fix it · <a href="#/mark/${num}">Mark all yourself</a>`
        : `Timings marked by you · <a href="#/mark/${num}">Re-mark</a> · <button class="link" id="clear-timings" type="button">${api.reciter(settings.reciter).bundled ? 'Use automatic timings' : 'Delete'}</button>`;
    box.innerHTML = `<p class="small muted status-line">${label} · ${offlineBtn}</p>`;
  }

  $('#clear-timings')?.addEventListener('click', () => {
    if (!confirm('Delete your ayah timings for this surah?')) return;
    if (player.session) player.stop();
    store.clearTimings(r.id, num);
    loadAudioState();
  });
  $('#offline').addEventListener('click', () => toggleOffline(saved));

  fillRangeSelects(marked);
  controls.hidden = false;
  fillPageSelects(marked);
  updatePlan();
  // the Today card's play button: start the range as soon as it can play (audio was unlocked by that tap)
  if (current.autoplay) { current.autoplay = false; startRange(); }
  return true;
}

// Switch reciter. If a session of this surah is playing, it carries on with the new reciter from the
// start of the current step; if the new reciter can't play it, it stops and says why.
async function changeReciter(id) {
  if (id === settings.reciter) return;
  saveSettings({ reciter: id });
  const r = api.reciter(id);
  $('#reciter-name').textContent = api.reciterLabel(r);
  renderFavChips();
  const s = player.session;
  const carryOn = s && current && s.meta.surah === current.num;
  if (s && !carryOn) player.stop();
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

function fillRangeSelects(max) {
  const from = $('#from'), to = $('#to');
  const f = Math.min(Number(from.value || from.dataset.v) || 1, max);
  const t = Math.min(Number(to.value || to.dataset.v) || max, max);
  from.innerHTML = selectOptions(max, f);
  to.innerHTML = selectOptions(max, Math.max(t, f));
}

function countOptions(selected) {
  return [1, 2, 3, 4, 5, 6, 7, 8, 10, 15, 20]
    .map((v) => `<option value="${v}" ${v === selected ? 'selected' : ''}>${v}×</option>`).join('');
}

function readRange() {
  let from = Number($('#from').value);
  let to = Number($('#to').value);
  if (from > to) [from, to] = [to, from];
  return {
    from,
    to,
    repeats: Number($('#repeats').value),
    link: Number($('#link').value),
    gap: Number($('#gap').value),
  };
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

function stepsDuration(steps, gap) {
  let ms = 0, plays = 0;
  for (const st of steps) {
    ms += (current.timings[st.to].end - current.timings[st.from].start) * st.repeats;
    plays += st.repeats;
  }
  return ms / settings.speed + Math.max(plays - 1, 0) * gap * 1000;
}

const span = (a, b) => (a === b ? `${a}` : `${a}–${b}`);

function describeSteps(steps) {
  const parts = steps.map((st) => `${span(st.from, st.to)} ×${st.repeats}`);
  return parts.length > 5 ? `${parts.slice(0, 3).join(' · ')} · … · ${parts.at(-1)}` : parts.join(' · ');
}

function updatePlan() {
  if (!current?.timings) return;
  const r = readRange();
  const max = Number($('#to').options.length);
  const steps = rangeSteps(r);
  $('#start-label').textContent = `Start ayat ${span(r.from, r.to)}`;
  $('#plan').textContent = `${describeSteps(steps)} · ${fmtDuration(stepsDuration(steps, r.gap))}, then ${span(r.from, r.to)} on repeat until you move on`;

  // "Move on" is always available until the end of the surah (or of the marked timings).
  const plan = store.getPlan(current.num);
  const started = plan && plan.from === r.from && plan.to === r.to;
  const canMove = r.to < max;
  $('#move-on-box').hidden = !canMove;
  if (canMove) {
    const next = moveOnSteps(r);
    $('#move-on-label').textContent = `ayat ${span(r.from + 1, r.to + 1)}`;
    $('#move-on').setAttribute('aria-label', `Move on: ayat ${span(r.from + 1, r.to + 1)}`);
    $('#move-on-plan').textContent = `New ayah ${r.to + 1} ×${r.repeats}, then ${span(r.from + 1, r.to + 1)} together, on repeat until you move on again`;
    showMeaningOf(r.to + 1, $('#move-on-meaning'));
  }
  if (movedTo && movedTo !== r.to) movedTo = 0;
  const np = canMove ? nextPageOf(r) : null;
  $('#next-page').hidden = !np;
  if (np) {
    $('#next-page-label').textContent = np.rest ? `rest of page ${np.page}` : `page ${np.page}`;
    const what = `${np.rest ? `Rest of page ${np.page}` : `Next page: page ${np.page}`}, ayat ${span(np.from, np.to)}. Ayat ${span(r.from, r.to)} go to Revise.`;
    $('#next-page').setAttribute('aria-label', what);
    $('#next-page').title = what;
  }
  $('#rep-summary').textContent = `${r.repeats}× each · linked ${r.link}×${r.gap ? ` · ${r.gap} s pause` : ''}`;
  syncPages(r);
  renderPageTrack(r);
  updateTodayPage(r);
  updateContext(r);
  const atEnd = started && r.to >= current.verses.length;
  const end = $('#end-note');
  end.hidden = !(started && r.to >= max);
  const pending = [];
  for (let a = r.from; a <= r.to; a++) if (!revision.has(current.num, a)) pending.push(a);
  end.innerHTML = atEnd
    ? `You’ve reached the end of the surah.${pending.length ? ` <button class="link" id="finish-surah" type="button">Add ayat ${span(pending[0], pending.at(-1))} to Revise</button>` : ''}`
    : esc(`Mark the timings for ayah ${max + 1} onwards to move on further.`);
  $('#finish-surah')?.addEventListener('click', () => {
    revision.addNew(current.num, pending);
    updateDueBadge();
    toast(`Ayat ${span(pending[0], pending.at(-1))} added to Revise.`);
    updatePlan();
  });
  renderBar();   // the docked bar shows this range
}

function rememberRange(r) {
  saveSettings({ repeats: r.repeats, linkRepeats: r.link, gap: r.gap });
  store.setPlan(current.num, { from: r.from, to: r.to });
  store.setLast({ surah: current.num, from: r.from, to: r.to });
}

async function startRange() {
  const r = readRange();
  rememberRange(r);
  updatePlan();
  await startSession({ steps: rangeSteps(r), gap: r.gap, repeats: r.repeats, link: r.link, title: `ayat ${span(r.from, r.to)}`, range: true, loop: { from: r.from, to: r.to } });
}

async function moveOn() {
  const r = readRange();
  const next = { ...r, from: r.from + 1, to: r.to + 1 };
  if (!current.timings[next.to]) return;
  $('#from').value = String(next.from);
  $('#to').value = String(next.to);
  if (revision.addNew(current.num, [r.from])) {
    updateDueBadge();
    toast(`Ayah ${r.from} moved to Revise. It comes back later today.`);
  }
  rememberRange(next);
  movedTo = next.to;
  updatePlan();
  await startSession({ steps: moveOnSteps(r), gap: r.gap, repeats: r.repeats, link: r.link, title: `ayat ${span(next.from, next.to)}`, range: true, loop: { from: next.from, to: next.to } });
}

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
    box.innerHTML = (favList.length ? group('Favorites', favList) : '<p class="list-footer fav-hint">Tap ☆ next to a reciter to add them to your favorites.</p>') + [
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

// One-tap switching between favorite reciters, under the Reciter row on the surah page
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

// ---------- understand before you memorize (classical tafsir) ----------

let ctxKey = '';     // surah:from-to shown in the context card
let ctxReq = 0;
let movedTo = 0;     // the ayah just added by Move on (shown first in the card)
let ctxData = null;  // { range, data } behind the card, for the tafsir sheet

const ctxHead = (r) => `<h2 class="list-header">Before you memorize · ${r.from === r.to ? `ayah ${r.from}` : `ayat ${span(r.from, r.to)}`}</h2>`;
const ctxSource = '<p class="list-footer">Classical tafsir: Ibn Kathir (Abridged) and Tazkirul Quran by Maulana Wahiduddin Khan, via Quran.com.</p>';

async function updateContext(r) {
  const box = $('#ctx');
  if (!box || !current) return;
  const key = `${current.num}:${r.from}-${r.to}:${movedTo}`;
  if (key === ctxKey) return;
  ctxKey = key;
  const req = ++ctxReq;
  const num = current.num;
  if (!box.firstChild) box.innerHTML = `${ctxHead(r)}<div class="list"><div class="ctx-block">${loading('Loading the tafsir…')}</div></div>`;
  let data;
  try {
    data = await context.forRange(num, current.verses, r.from, r.to);
  } catch {
    data = null;
  }
  if (req !== ctxReq || current?.num !== num || !$('#ctx')) return;
  if (!data || !data.available) {
    box.innerHTML = `${ctxHead(r)}<div class="list"><div class="ctx-block muted">The tafsir couldn’t be loaded. Check your connection; once it has loaded it stays available offline.</div></div>`;
    return;
  }
  ctxData = { range: { from: r.from, to: r.to }, data };
  box.innerHTML = ctxHead(r) + `<div class="list">${contextRows(r, data)}</div>` + ctxSource;
  if (current.scrollToCtx) { current.scrollToCtx = false; box.scrollIntoView({ block: 'start' }); scrollBy(0, -60); }
  requestAnimationFrame(() => {
    for (const more of box.querySelectorAll('[data-more]')) {
      const el = more.previousElementSibling;
      more.hidden = !el || el.scrollHeight <= el.clientHeight + 2;
    }
  });
}

// Sections that cover the same ayat are shown as one step of the flow
function flowSteps(sections) {
  const steps = [];
  sections.forEach((s, i) => {
    if (!s.title) return;
    const last = steps[steps.length - 1];
    if (last && last.from === s.from && last.to === s.to) last.titles.push(s.title);
    else steps.push({ from: s.from, to: s.to, titles: [s.title], index: i });
  });
  return steps;
}

const clampText = (text, cls = '') => `<p class="ctx-text clamp ${cls}">${esc(text)}</p><button class="link ctx-more" type="button" data-more>More</button>`;

function contextRows(r, data) {
  const rows = [];
  if (movedTo && movedTo === r.to) {
    const v = current.verses[movedTo - 1];
    const sec = data.sections.find((s) => s.from === movedTo && s.title);
    rows.push(`<div class="ctx-block ctx-new">
      <p class="ctx-label">New ayah ${movedTo}</p>
      ${sec ? `<p class="ctx-section">Starts a new section: ${esc(sec.title)}</p>` : ''}
      <p class="ctx-text">${esc(v?.translation || '')}</p>
    </div>`);
  }
  const steps = flowSteps(data.sections);
  if (steps.length) {
    rows.push(`<div class="ctx-block">
      <p class="ctx-label">Flow of the passage</p>
      <ol class="ctx-flow">${steps.map((st) => `
        <li><button type="button" class="ctx-step" data-sec="${st.index}">
          <span class="ctx-range">${span(Math.max(st.from, 1), st.to)}</span>
          <span class="ctx-step-title">${st.titles.map(esc).join('<span class="sep"> · </span>')}</span>
        </button></li>`).join('')}
      </ol>
    </div>`);
  }
  if (data.stories.length) {
    const st = data.stories[0];
    rows.push(`<div class="ctx-block">
      <p class="ctx-label">Story and reason for revelation</p>
      ${st.title ? `<p class="ctx-section">${esc(st.title)} <span class="muted">· ${st.from === st.to ? `ayah ${st.from}` : `ayat ${span(st.from, st.to)}`}</span></p>` : ''}
      ${clampText(st.text)}
    </div>`);
  }
  if (data.brief.length) {
    rows.push(`<div class="ctx-block">
      <p class="ctx-label">In brief <span class="muted">· Tazkirul Quran</span></p>
      <div class="clamp-box">${data.brief.map((g) => `<p class="ctx-text"><span class="ctx-range">${span(g.from, g.to)}</span> ${esc(g.text)}</p>`).join('')}</div>
      <button class="link ctx-more" type="button" data-more>More</button>
    </div>`);
  }
  if (data.intro.length) rows.push(`<button class="row chev" type="button" data-read="intro"><span class="row-label">About this surah</span><span class="row-value">Ibn Kathir</span></button>`);
  if (data.sections.length) rows.push(`<button class="row chev" type="button" data-read="tafsir"><span class="row-label row-action">Read the tafsir</span><span class="row-value">Ibn Kathir</span></button>`);
  return rows.join('');
}

function onContextClick(e) {
  const more = e.target.closest('[data-more]');
  if (more) {
    const block = more.closest('.ctx-block');
    const open = block.classList.toggle('open');
    more.textContent = open ? 'Less' : 'More';
    return;
  }
  const step = e.target.closest('[data-sec]');
  if (step) { openTafsir('tafsir', Number(step.dataset.sec)); return; }
  const read = e.target.closest('[data-read]');
  if (read) openTafsir(read.dataset.read);
}

const tafsirDlg = $('#tafsir');

function blocksHtml(blocks) {
  return blocks.map((b) => (b.type === 'h'
    ? `<h4>${esc(b.text)}</h4>`
    : b.arabic ? `<p class="ar tf-ar" lang="ar" dir="rtl">${esc(b.text)}</p>` : `<p>${esc(b.text)}</p>`)).join('');
}

function openTafsir(which, sectionIndex = -1) {
  if (!ctxData) return;
  const { range, data } = ctxData;
  const name = current.chapter.name_simple;
  if (which === 'intro') {
    $('#tafsir-title').textContent = `About ${name}`;
    $('#tafsir-body').innerHTML = `<p class="muted small">Ibn Kathir (Abridged), via Quran.com</p>${blocksHtml(data.intro)}`;
  } else {
    $('#tafsir-title').textContent = `${name} ${span(range.from, range.to)}`;
    $('#tafsir-body').innerHTML = `<p class="muted small">Ibn Kathir (Abridged), via Quran.com</p>` + data.sections.map((s, i) => `
      <section class="tf-sec" id="tf-${i}">
        <h3><span class="ctx-range">${span(s.from, s.to)}</span> ${esc(s.title || (s.from === s.to ? `Ayah ${s.from}` : `Ayat ${span(s.from, s.to)}`))}</h3>
        ${blocksHtml(s.blocks)}
      </section>`).join('');
  }
  nav.openSheet(tafsirDlg);
  const target = sectionIndex >= 0 && $(`#tf-${sectionIndex}`);
  if (target) target.scrollIntoView({ block: 'start' });
  else tafsirDlg.scrollTop = 0;
}

// The meaning of one ayah (Saheeh International), with the Ibn Kathir section it opens, if any
function showMeaningOf(n, el, surah = current?.num, verses = current?.verses) {
  const v = verses?.[n - 1];
  if (!el || !v) return;
  el.dataset.n = String(n);
  el.innerHTML = `<strong>Ayah ${n}:</strong> ${esc(v.translation)}`;
  context.sectionOf(surah, verses, n).then((s) => {
    if (!s || s.from !== n || !s.title || el.dataset.n !== String(n) || !el.isConnected) return;
    el.insertAdjacentHTML('afterbegin', `<span class="meaning-section">New section: ${esc(s.title)}</span>`);
  });
}

// ---------- Mushaf pages: pick by page, today's page, page tracker ----------

const maxAyah = () => $('#to').options.length;

function setRange(from, to) {
  $('#from').value = String(from);
  $('#to').value = String(to);
  movedTo = 0;
  updatePlan();
}

// "By ayah" shows From/To ayah, "By page" shows From/To page (both always describe the same range)
function applyRangeMode() {
  const hasPages = pages.pagesOf(current.num).length > 0;
  const byPage = hasPages && settings.rangeMode === 'pages';
  $('#range-mode').hidden = !hasPages;
  for (const b of document.querySelectorAll('#range-mode [data-mode]')) b.setAttribute('aria-checked', String((b.dataset.mode === 'pages') === byPage));
  for (const row of document.querySelectorAll('.ayah-row')) row.hidden = byPage;
  for (const row of document.querySelectorAll('.page-row')) row.hidden = !byPage;
}

function fillPageSelects(max) {
  const list = pages.pagesOf(current.num);
  applyRangeMode();
  if (!list.length) return;
  const opts = list.map((pg) => `<option value="${pg.page}" ${pg.from > max ? 'disabled' : ''}>Page ${pg.page}</option>`).join('');
  $('#from-page').innerHTML = opts;
  $('#to-page').innerHTML = opts;
}

// From page: the range starts at the top of that page; To page: it ends at the bottom of that page
function pickPages(which, page) {
  const part = pages.partOf(current.num, page);
  if (!part) return;
  const max = maxAyah();
  let { from, to } = readRange();
  if (which === 'from') { from = part.from; if (to < from) to = Math.min(part.to, max); }
  else { to = Math.min(part.to, max); if (from > to) from = part.from; }
  setRange(from, to);
}

function syncPages(r) {
  if (!$('#from-page')?.options.length) return;
  $('#from-page').value = String(pages.pageOf(current.num, r.from));
  $('#to-page').value = String(pages.pageOf(current.num, r.to));
}

const todayPart = () => pages.nextToLearn(current.num, store.getMemorizedSet(current.num), maxAyah());

function fmtPages(x) {
  const whole = Math.floor(x + 0.001), rest = x - whole;
  const frac = rest < 0.15 ? '' : rest < 0.4 ? '¼' : rest < 0.6 ? '½' : rest < 0.85 ? '¾' : '';
  const n = rest >= 0.85 ? whole + 1 : whole;
  return `${n || !frac ? n : ''}${frac}`;
}

function updateTodayPage(r) {
  const box = $('#today-page-box');
  if (!box) return;
  const part = todayPart();
  const done = pages.passedToday();
  box.hidden = !part;
  if (part) {
    const on = part.from === r.from && part.to === r.to;
    $('#today-page-value').textContent = on ? `Page ${part.page} · selected` : `Page ${part.page} · ayat ${span(part.from, part.to)}`;
    $('#today-page').classList.toggle('selected', on);
  }
  $('#today-page-note').textContent = done >= 0.15
    ? `You passed ${fmtPages(done)} ${done > 1.1 ? 'pages' : 'page'} today. Masha’Allah!`
    : part ? 'The next page you haven’t passed. A page counts when you recite all of it in Test yourself with no mistakes.' : '';
}

const fmtDay = (d) => (d === pages.today() ? 'today' : new Date(`${d}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }));

// Each page the range touches: its ayat as a bar (green = recited in a test with no mistakes), and whether it counts yet
function renderPageTrack(r) {
  const box = $('#page-track');
  if (!box || !current) return;
  const list = pages.partsIn(current.num, r.from, r.to);
  if (!list.length) { box.innerHTML = ''; return; }
  const num = current.num;
  const rows = list.slice(0, 4).map((part) => {
    const st = pages.status(num, part);
    const segs = [];
    for (let a = part.from; a <= part.to; a++) {
      const len = Math.max(8, current.verses[a - 1]?.text.length || 30);
      const cls = `${pages.isClean(num, a) ? ' clean' : ''}${a >= r.from && a <= r.to ? ' in' : ''}`;
      segs.push(`<i class="seg${cls}" style="flex-grow:${len}" title="Ayah ${a}"></i>`);
    }
    const state = st.passed
      ? `<span class="pt-state done">${icons.check}Passed ${fmtDay(st.passed)}</span>`
      : `<span class="pt-state">${st.clean} of ${st.total} recited without mistakes</span>`;
    return `<div class="pt-page">
      <div class="pt-head"><span class="pt-title">Page ${part.page}</span><span class="pt-sub">${part.from === part.to ? `ayah ${part.from}` : `ayat ${span(part.from, part.to)}`}</span>${state}</div>
      <div class="pt-bar" aria-hidden="true">${segs.join('')}</div>
      ${!st.passed ? `<button type="button" class="link pt-test" data-test-range="${part.from}-${part.to}">${icons.mic}Test page ${part.page}</button>` : ''}
    </div>`;
  });
  box.innerHTML = `<h2 class="list-header">Page progress</h2>
    <div class="list">${rows.join('')}</div>
    ${list.length > 4 ? `<p class="list-footer">…and ${list.length - 4} more pages.</p>` : ''}`;
}

// "Next page": the page after the range (or the rest of the page the range ends in)
function nextPageOf(r) {
  const max = maxAyah();
  const a = r.to + 1;
  if (a > max) return null;
  const part = pages.partOf(current.num, pages.pageOf(current.num, a));
  if (!part) return null;
  return { page: part.page, from: a, to: Math.min(part.to, max), rest: a > part.from };
}

async function moveOnPage() {
  const r = readRange();
  const np = nextPageOf(r);
  if (!np) return;
  const left = [];
  for (let a = r.from; a <= r.to; a++) left.push(a);
  if (revision.addNew(current.num, left)) {
    updateDueBadge();
    toast(`Ayat ${span(r.from, r.to)} moved to Revise. On to page ${np.page}.`);
  }
  const next = { ...r, from: np.from, to: np.to };
  $('#from').value = String(next.from);
  $('#to').value = String(next.to);
  rememberRange(next);
  movedTo = 0;
  updatePlan();
  await startSession({ steps: rangeSteps(next), gap: r.gap, repeats: r.repeats, link: r.link, title: `page ${np.page}`, range: true, loop: { from: next.from, to: next.to } });
}

async function playOne(n) {
  if (!current.timings?.[n]) {
    toast(settings.reciter === 'sobhi' ? 'Mark the ayah timings for this surah first.' : 'Timings for this ayah aren’t available yet.');
    return;
  }
  await startSession({ steps: [{ kind: 'ayah', from: n, to: n, repeats: 1 }], gap: 0, title: `ayah ${n}` });
}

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

function highlight(t, session) {
  const step = session.steps[session.i];
  const timings = session.timings || current?.timings;
  if (!current || session.meta.surah !== current.num || step.kind === 'full' || !timings) return;
  let playing = null;
  for (let k = step.from; k <= step.to; k++) {
    const seg = timings[k];
    if (seg && t >= seg.start - 50 && t < seg.end) { playing = k; break; }
  }
  if (playing === lastHighlighted) return;
  document.querySelector('.ayah.playing')?.classList.remove('playing');
  lastHighlighted = playing;
  if (playing == null) return;
  const el = document.getElementById(`a${playing}`);
  if (!el) return;
  el.classList.add('playing');
  if (settings.autoscroll && !document.hidden) {
    const r = el.getBoundingClientRect();
    if (r.top < 80 || r.bottom > innerHeight - 140) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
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

// ---------- test yourself (recitation check) ----------

const displayWords = (v) => v.text.split(/\s+/).filter((t) => t && !/^[۞۩]+$/.test(t));

let testSession = null;

// #/test/N tests the practice range; #/test/N/10-17 tests ayat 10–17 (e.g. "Test page 23")
async function testView(n, rangeArg) {
  if (!(n >= 1 && n <= 114)) { location.replace('#/surahs'); return; }
  view.innerHTML = loading();
  await ensureChapters();
  if (player.session) player.stop();
  const chapter = chapters[n - 1];
  const m = /^(\d+)-(\d+)$/.exec(rangeArg || '');
  const plan = m ? { from: Math.max(1, +m[1]), to: Math.min(chapter.verses_count, +m[2]) } : store.getPlan(n) || { from: 1, to: Math.min(5, chapter.verses_count) };
  const [verses, phon] = await Promise.all([api.getVerses(n), api.getPhonetic(n), pages.load().catch(() => {})]);
  const range = verses.filter((v) => v.n >= plan.from && v.n <= plan.to);
  const onPages = pages.partsIn(n, plan.from, plan.to).map((p) => p.page);
  const pagesLabel = onPages.length > 1 ? ` · pages ${onPages[0]}–${onPages.at(-1)}` : onPages.length ? ` · page ${onPages[0]}` : '';

  const header = `
    <a href="#/surah/${n}" class="back">${icons.back}<span>${esc(chapter.name_simple)}</span></a>
    <h1 class="large-title">Test yourself</h1>
    <p class="muted subtitle">${esc(chapter.name_simple)} · ${plan.from === plan.to ? `ayah ${plan.from}` : `ayat ${plan.from}–${plan.to}`}${pagesLabel}</p>`;

  if (!(await recite.isDownloaded())) {
    view.innerHTML = `${header}
      <div class="card explain">
        <p><strong>Check your recitation on this device</strong></p>
        <p class="muted">Recite from memory and Hifz listens: each word you get right is revealed, missed or wrong words turn red, and tajweed points are underlined in orange.</p>
        <p class="muted">This needs a one-time download of ${recite.TOTAL_MB} MB. After that it works offline, and your voice never leaves your phone.</p>
        <button class="btn primary wide" id="get-model" type="button">Download (${recite.TOTAL_MB} MB)</button>
        <div class="download-bar" id="dl" hidden><i></i></div>
      </div>`;
    $('#get-model').addEventListener('click', async (e) => {
      e.target.disabled = true;
      e.target.textContent = 'Downloading…';
      $('#dl').hidden = false;
      try {
        await recite.download((f) => { $('#dl i').style.width = `${Math.round(f * 100)}%`; });
        route();
      } catch {
        toast('The download didn’t finish. Check your connection and try again.');
        e.target.disabled = false;
        e.target.textContent = `Download (${recite.TOTAL_MB} MB)`;
      }
    });
    return;
  }

  view.innerHTML = `${header}
    <div id="test-summary"></div>
    <div class="test-legend">
      <span><i class="dot ok"></i>Correct</span><span><i class="dot taj"></i>Tajweed or pronunciation point</span><span><i class="dot bad"></i>Missed or wrong</span>
    </div>
    <div class="t-list" id="t-list">
      ${range.map((v, i) => `
        <article class="t-ayah${i === 0 ? ' current' : ''}" data-i="${i}">
          <p class="ar t-words" lang="ar" dir="rtl">${displayWords(v).map((w, k) => `<span class="w w-pending" data-k="${k}">${esc(w)}</span>`).join(' ')} <span class="ayah-end">${arNum(v.n)}</span></p>
          <p class="t-meaning" hidden></p>
          <p class="t-note" hidden></p>
        </article>`).join('')}
    </div>
    <div class="mic-dock">
      <button class="mic-btn" id="mic" type="button" aria-label="Start reciting">${icons.mic}</button>
      <div class="mic-row">
        <span class="mic-status" id="mic-status">Preparing…</span>
        <button class="hint-chip" id="t-hint" type="button">Meaning</button>
      </div>
    </div>`;
  document.body.classList.add('has-mic');

  const ayat = range.map((v) => ({ ref: ayahRef(phon.ayat[v.n - 1], phon.kinds, phon.rules), verse: v }));
  const status = (t) => { const el = $('#mic-status'); if (el) el.textContent = t; };
  const lastNotes = new Map(); // "i:k" → notes, for tap-to-explain
  let lastResults = null;       // the finished test, so a false alarm can be cleared

  // a hint while reciting: the meaning of the ayah you're on
  $('#t-hint').addEventListener('click', () => {
    const art = view.querySelector('.t-ayah.current') || view.querySelector('.t-ayah');
    if (!art) return;
    const el = art.querySelector('.t-meaning');
    showMeaningOf(range[Number(art.dataset.i)].n, el, n, verses);
    el.hidden = false;
  });

  try {
    await recite.initModel();
    status('Tap the microphone and recite from memory');
  } catch {
    status('The speech model couldn’t start on this device.');
    $('#mic').disabled = true;
  }

  const paint = (i, words) => {
    const art = view.querySelector(`.t-ayah[data-i="${i}"]`);
    if (!art) return;
    art.querySelectorAll('.w').forEach((el) => {
      const k = Number(el.dataset.k);
      const w = words[k];
      if (!w) return;
      el.className = `w w-${w.verdict}`;
      if (w.notes?.length) lastNotes.set(`${i}:${k}`, w.notes); else lastNotes.delete(`${i}:${k}`);
    });
  };
  const setCurrent = (i) => view.querySelectorAll('.t-ayah').forEach((el) => el.classList.toggle('current', Number(el.dataset.i) === i));


  $('#t-list').addEventListener('click', (e) => {
    // "I said this correctly": the speech model can be wrong; you decide, and the result is checked again
    const accept = e.target.closest('[data-accept]');
    if (accept && lastResults && !testSession) {
      const [i, k] = accept.dataset.accept.split(':').map(Number);
      lastResults[i][k] = { verdict: 'ok', notes: [], accepted: true };
      lastNotes.delete(`${i}:${k}`);
      paint(i, lastResults[i]);
      accept.closest('.t-note').hidden = true;
      finish(lastResults);
      return;
    }
    const el = e.target.closest('.w');
    if (!el) return;
    const art = el.closest('.t-ayah');
    const key = `${art.dataset.i}:${el.dataset.k}`;
    const notes = lastNotes.get(key);
    const note = art.querySelector('.t-note');
    if (!notes) { note.hidden = true; return; }
    const w = lastResults?.[Number(art.dataset.i)]?.[Number(el.dataset.k)];
    const red = !testSession && w && (w.verdict === 'wrong' || w.verdict === 'missed');
    note.hidden = false;
    note.innerHTML = `<span class="ar">${esc(el.textContent)}</span> ${notes.map((x) => esc(x.msg)).join(' · ')}`
      + (red ? ` <button type="button" class="link accept" data-accept="${key}">I said this correctly</button>` : '');
  });

  const finish = (results) => {
    lastResults = results;
    document.body.classList.remove('listening');
    $('#mic').innerHTML = icons.mic;
    $('#mic').setAttribute('aria-label', 'Start again');
    const all = results.flat().filter((w) => w.verdict !== 'pending');
    const ok = all.filter((w) => w.verdict === 'ok' || w.verdict === 'tajweed').length;
    const bad = all.filter((w) => w.verdict === 'missed' || w.verdict === 'wrong').length;
    const taj = all.filter((w) => w.verdict === 'tajweed').length;
    const weak = results.map((ws, i) => (ws.some((w) => w.verdict === 'missed' || w.verdict === 'wrong') ? range[i].n : null)).filter(Boolean);
    status('Tap the microphone to try again');
    // Mushaf pages: a page counts when all of it was recited here with no missed or wrong words
    let pageNotes = '';
    if (all.length) activity.mark('test');
    if (all.length) {
      const reached = results.map((ws, i) => ({ n: range[i].n, ws })).filter((x) => x.ws.some((w) => w.verdict !== 'pending'));
      const pg = pages.recordTest(n, reached.map((x) => ({ n: x.n, clean: x.ws.every((w) => w.verdict === 'ok' || w.verdict === 'tajweed') })));
      const notes = [];
      if (pg.counted.length) notes.push(`<p class="page-pass">${icons.check}${pg.counted.length > 1 ? `Pages ${pg.counted.map((p) => p.page).join(' and ')} passed` : `Page ${pg.counted[0].page} passed`}. ${pg.counted.length > 1 ? 'They count' : 'It counts'} as memorized.</p>`);
      for (const p of pg.notYet) {
        if (pages.status(n, p).passed) continue;
        if (p.whole) notes.push(`<p class="muted">Page ${p.page}: ${p.slips.length === 1 ? `ayah ${p.slips[0]} had` : `ayat ${p.slips.join(', ')} had`} missed or wrong words. Recite the page again without mistakes to count it. (If a red word was right, tap it and choose “I said this correctly”.)</p>`);
        else notes.push(`<p class="muted">Page ${p.page} is ayat ${span(p.from, p.to)}; this test covered part of it. <a href="#/test/${n}/${p.from}-${p.to}">Test page ${p.page}</a> to count it.</p>`);
      }
      pageNotes = notes.join('');
    }
    $('#test-summary').innerHTML = all.length ? `
      <div class="card summary">
        <p class="summary-big">${ok} of ${all.length} words</p>
        <p class="muted">${bad ? `${bad} missed or wrong` : 'No missed words. Masha’Allah!'}${taj ? ` · ${taj} tajweed ${taj === 1 ? 'point' : 'points'}` : ''}</p>
        ${pageNotes ? `<div class="page-notes">${pageNotes}</div>` : ''}
        ${weak.length ? `<button class="btn small-btn" id="weak-rev" type="button">Revise ayat ${weak.join(', ')} tomorrow</button>` : ''}
      </div>` : '';
    $('#weak-rev')?.addEventListener('click', (e) => {
      revision.addNew(n, weak);
      revision.grade(n, Object.fromEntries(weak.map((a) => [a, 'again'])), { maxGap: settings.maxGap });
      updateDueBadge();
      e.target.disabled = true;
      e.target.textContent = 'Added to Revise';
    });
    testSession = null;
    updateWakeLock();
  };

  $('#mic').addEventListener('click', async () => {
    if (testSession) { status('Checking…'); finish(await testSession.stop()); return; }
    // fresh start
    view.querySelectorAll('.w').forEach((el) => { el.className = 'w w-pending'; });
    view.querySelectorAll('.t-note, .t-meaning').forEach((el) => { el.hidden = true; });
    lastNotes.clear();
    lastResults = null;
    $('#test-summary').innerHTML = '';
    setCurrent(0);
    testSession = new ReciteSession(ayat, {
      onUpdate: paint,
      onAyah: (i) => { setCurrent(i + 1); status(i + 1 < ayat.length ? `Listening… ayah ${range[i + 1].n}` : 'Checking…'); },
      onLevel: (lvl) => { $('#mic')?.style.setProperty('--lvl', lvl.toFixed(2)); },
      onError: (e) => { console.error('recite error', e && e.stack || e); status('Something went wrong while listening.'); },
      onDone: finish,
    });
    try {
      await testSession.start();
      updateWakeLock();
      document.body.classList.add('listening');
      $('#mic').innerHTML = icons.stop;
      $('#mic').setAttribute('aria-label', 'Stop');
      status(`Listening… ayah ${range[0].n}`);
    } catch {
      testSession = null;
      status('Microphone access is needed. Allow it in your browser settings.');
    }
  });

  cleanup = () => {
    document.body.classList.remove('has-mic', 'listening');
    if (testSession) { testSession.stop(); testSession = null; }
    updateWakeLock();
  };
}

// ---------- per-ayah timing fixes ----------

function markFixedAyat() {
  for (const art of document.querySelectorAll('.ayah')) {
    const t = current?.timings?.[art.dataset.n];
    art.classList.toggle('timing-fixed', !!t?.fixed);
    art.querySelector('.fix-one')?.toggleAttribute('hidden', !t);
  }
}

const fixDlg = $('#fix-timing');
const fixAudio = new Audio();
fixAudio.preload = 'auto';
let fix = null; // { n, start, end, original, prevEnd, nextStart }
let fixTimer = null;

const fmtClock = (ms) => {
  const s = Math.max(0, ms) / 1000;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
};

function stopClip() {
  clearInterval(fixTimer);
  fixTimer = null;
  fixAudio.pause();
  $('#fix-mark').hidden = true;
}

async function playClip(fromMs, toMs, { marking = false } = {}) {
  stopClip();
  if (player.session) player.pause();
  fixAudio.currentTime = Math.max(0, fromMs) / 1000;
  try { await fixAudio.play(); } catch { toast('Couldn’t play the audio. Check your connection.'); return; }
  $('#fix-mark').hidden = !marking;
  fixTimer = setInterval(() => {
    const t = fixAudio.currentTime * 1000;
    $('#fix-clock').textContent = fmtClock(t);
    if (t >= toMs || fixAudio.ended) stopClip();
  }, 50);
}

function renderFix() {
  $('#fix-start').textContent = fmtClock(fix.start);
  $('#fix-end').textContent = fmtClock(fix.end);
  $('#fix-reset').disabled = !fix.wasFixed && fix.start === fix.original.start && fix.end === fix.original.end;
}

async function openTimingFix(n) {
  const r = api.reciter(settings.reciter);
  const t = current.timings?.[n];
  if (!t) return;
  // The original (unfixed) timing, for "Reset".
  const { timings: raw } = await rawTimings(r, current.num);
  const original = raw?.[n] ? { start: raw[n].start, end: raw[n].end } : { start: t.start, end: t.end };
  fix = { n, start: t.start, end: t.end, original, wasFixed: !!t.fixed, reciter: r };
  $('#fix-title').textContent = `Adjust timing · ayah ${n}`;
  $('#fix-clock').textContent = '';
  const src = await api.resolveAudio(current.audioUrl);
  if (fixAudio.dataset.key !== current.audioUrl) { fixAudio.src = src; fixAudio.dataset.key = current.audioUrl; }
  renderFix();
  nav.openSheet(fixDlg);
}

fixDlg.addEventListener('close', stopClip);
fixDlg.addEventListener('click', (e) => {
  if (e.target === fixDlg) { fixDlg.close(); return; }
  const nudge = e.target.closest('[data-nudge]')?.dataset.nudge;
  if (nudge) {
    const [edge, delta] = nudge.split(':');
    fix[edge] = Math.max(0, fix[edge] + Number(delta));
    if (fix.end <= fix.start + 300) {
      if (edge === 'start') fix.start = fix.end - 300; else fix.end = fix.start + 300;
    }
    renderFix();
    if (edge === 'start') playClip(fix.start, fix.start + 2500);
    else playClip(fix.end - 2500, fix.end);
    return;
  }
  const hear = e.target.closest('[data-hear]')?.dataset.hear;
  if (hear === 'start') playClip(fix.start, fix.start + 3000);
  else if (hear === 'end') playClip(fix.end - 3000, fix.end);
  else if (hear === 'ayah') playClip(fix.start, fix.end);
  else if (hear === 'around') playClip(fix.start - 3000, fix.end + 3000, { marking: true });
  const mark = e.target.closest('[data-mark]')?.dataset.mark;
  if (mark) {
    const t = Math.round(fixAudio.currentTime * 1000);
    if (mark === 'start' && t < fix.end - 300) fix.start = t;
    else if (mark === 'end' && t > fix.start + 300) fix.end = t;
    else { toast(mark === 'start' ? 'The start must be before the end.' : 'The end must be after the start.'); return; }
    renderFix();
  }
});

$('#fix-reset').addEventListener('click', () => {
  fix.start = fix.original.start;
  fix.end = fix.original.end;
  const fixes = store.getTimingFixes(fix.reciter.id, current.num);
  delete fixes[fix.n];
  if ($('#fix-neighbours').checked) { delete fixes[fix.n - 1]; delete fixes[fix.n + 1]; }
  store.setTimingFixes(fix.reciter.id, current.num, fixes);
  fix.wasFixed = false;
  applyFixes();
  renderFix();
  toast(`Ayah ${fix.n} is back to its original timing.`);
});

$('#fix-save').addEventListener('click', () => {
  const { n, reciter: r } = fix;
  const fixes = store.getTimingFixes(r.id, current.num);
  fixes[n] = [Math.round(fix.start), Math.round(fix.end)];
  if ($('#fix-neighbours').checked) {
    const prev = current.timings[n - 1];
    const next = current.timings[n + 1];
    // Only when the edge stays inside the neighbour, so it is never squeezed to nothing.
    if (prev && fix.start > prev.start + 500) fixes[n - 1] = [prev.start, Math.round(fix.start)];
    if (next && fix.end < next.end - 500) fixes[n + 1] = [Math.round(fix.end), next.end];
  }
  store.setTimingFixes(r.id, current.num, fixes);
  applyFixes();
  fixDlg.close();
  toast(`Saved the timing for ayah ${n}.`);
});

async function applyFixes() {
  const r = api.reciter(settings.reciter);
  const { timings: raw } = await rawTimings(r, current.num);
  current.timings = store.withFixes(r.id, current.num, raw);
  markFixedAyat();
  updatePlan();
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
      location.hash = `#/surah/${n}`;
    },
  });
}

// ---------- revision ----------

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
        <p class="muted">Ayat join Revise automatically:</p>
        <ul class="muted">
          <li>when you press <strong>Move on</strong>, the ayah that leaves the range comes back later today, tomorrow morning, then after 2, 3 and 7 days, then less and less often;</li>
          <li>when you tick ✓ an ayah you already know, it joins your regular rotation.</li>
        </ul>
        <a class="btn" href="#/surahs">Choose a surah</a>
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

  const ordered = [...old, ...recent];
  $('#start-review')?.addEventListener('click', () => startReview(ordered));
  for (const list of view.querySelectorAll('.passages')) {
    list.addEventListener('click', (e) => {
      const i = e.target.closest('[data-start]')?.dataset.start;
      if (i != null) startReview(ordered.slice(Number(i)));
    });
  }
}

let reviewQueue = null; // { passages, index, revised }

function startTodayReview() {
  const plan = revision.todayPlan({ cap: settings.reviewCap });
  if (!plan.today.length) return false;
  reviewQueue = { passages: [...plan.today.filter((p) => p.old), ...plan.today.filter((p) => !p.old)], index: 0, revised: 0, again: 0 };
  return true;
}

function startReview(passages) {
  reviewQueue = { passages, index: 0, revised: 0, again: 0 };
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
      <button class="btn ghost small-btn" id="hint-meaning" type="button">Meaning</button>
      <button class="btn ghost small-btn" id="listen" type="button" disabled>${icons.play}<span>Listen</span></button>
      <button class="btn primary small-btn" id="reveal" type="button">Reveal</button>
    </div>
    <p class="hint ar" lang="ar" dir="rtl" id="hint-text" hidden>${esc(firstWord)} …</p>
    <div class="card meaning-hint" id="meaning-text" hidden></div>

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
  $('#hint-meaning').addEventListener('click', async () => {
    const box = $('#meaning-text');
    box.hidden = false;
    const v = verses[0];
    box.innerHTML = `<p><strong>${p.from === p.to ? `Ayah ${v.n}` : `Starts with ayah ${v.n}`}:</strong> ${esc(v.translation)}</p>`;
    // the flow of the passage (Ibn Kathir's headings), when the tafsir is at hand
    try {
      const all = await api.getVerses(p.surah);
      const data = await context.forRange(p.surah, all, p.from, p.to);
      const steps = flowSteps(data.sections);
      if (steps.length && box.isConnected) box.insertAdjacentHTML('beforeend', `<p class="ctx-label">Flow</p><ol class="ctx-flow plain">${steps.map((st) => `<li><span class="ctx-range">${span(st.from, st.to)}</span> <span>${st.titles.map(esc).join(' · ')}</span></li>`).join('')}</ol>`);
    } catch { /* offline: the translation is enough */ }
  });
  $('#reveal').addEventListener('click', () => {
    box.classList.remove('hidden-text');
    for (const b of box.querySelectorAll('.review-ayah')) b.disabled = false;
    $('#reveal').hidden = true;
    $('#hint').hidden = true;
    $('#hint-text').hidden = true;
    $('#hint-meaning').hidden = true;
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
    if (!confirm(`Stop revising ${surahName(p.surah)} ${span(p.from, p.to)}? You can add them back by ticking ✓ on the surah page.`)) return;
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
      ${plan.today.length ? `<p class="muted">${plan.shownAyat} more ayat are due today.</p><a class="btn primary" href="#/revise">Continue</a>` : `
        ${plan.nextDue ? `<p class="muted">Next due: ${fmtWhen(plan.nextDue)}.</p>` : ''}
        <a class="btn" href="#/">Back to Today</a>`}
    </div>`;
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

  const done = store.totalMemorized();
  const complete = chapters.filter((c) => store.countMemorized(c.id) === c.verses_count).length;
  const inProgress = chapters.filter((c) => store.countMemorized(c.id) > 0);

  const juzHtml = juzs ? juzs.map((j) => {
    let m = 0;
    for (const [s, [from, to]] of Object.entries(j.ranges)) {
      for (const a of store.getMemorizedSet(Number(s))) if (a >= from && a <= to) m++;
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
      ? `<ol class="list surah-list">${inProgress.map(surahRow).join('')}</ol>`
      : `<div class="empty"><p class="muted">Nothing marked yet. Open a surah and tap ✓ next to each ayah you’ve memorized.</p><a class="btn" href="#/surahs">Start memorizing</a></div>`}`;
}

// ---------- keep the screen on while practising ----------

let wakeLock = null;
let wakeBusy = false;
const wantAwake = () => settings.keepAwake && document.visibilityState === 'visible' && ((player.session && !player.paused) || !!testSession);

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
// One bar at the bottom, on every tab:
// - Before anything plays, on a surah page: a docked bar that starts the range. It steps away while
//   the page's own Start button is in view, so there's never two of them.
// - While a session plays, it tucks into a small pill a moment after playback starts, so the text
//   has the room. Scrolling, tapping the pill or pausing brings the whole bar back, with Move on
//   whenever the range can still move forward (from any tab).

const TUCK_AFTER = 2500;
let barHtml = '';
let tuckTimer = 0;
let startObs = null;
let startVisible = true;
let wasActive = false;
let wasPaused = false;

player.onState((s) => {
  if (s.error) toast(s.error, 5000);
  if (s.done && current && s.meta?.surah === current.num && $('#plan')) updatePlan();
  if (!s.active) {
    document.querySelector('.ayah.playing')?.classList.remove('playing');
    lastHighlighted = null;
  }
  if (!s.active || s.paused) { clearTimeout(tuckTimer); tuckTimer = 0; setTucked(false); }
  else if (!wasActive || wasPaused) { setTucked(false); scheduleTuck(); }   // just started or resumed
  wasActive = s.active;
  wasPaused = !!s.paused;
  renderBar(s);
});

function renderBar(s = player.snapshot()) {
  if (s.active) {
    bar.classList.remove('away');
    showBar(playerHtml(s));
    return;
  }
  const r = dockRange();
  if (!r) { hideBar(); return; }
  bar.classList.toggle('away', startVisible);
  showBar(dockHtml(r));
}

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
  const cls = el.classList[0] ? `.${el.classList[0]}` : '';
  for (const a of ['data-act', 'data-dock']) if (el.hasAttribute(a)) return `${cls}[${a}="${el.getAttribute(a)}"]`;
  for (const a of ['data-move', 'data-untuck']) if (el.hasAttribute(a)) return `[${a}]`;
  return el.matches('.player-title') ? '.player-title' : null;
}

function hideBar() {
  bar.hidden = true;
  bar.innerHTML = '';
  barHtml = '';
  bar.classList.remove('away', 'tucked');
  document.body.classList.remove('has-player');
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
  const move = moveOnLabel(s);
  return `
    <div class="player-full">
      <div class="player-inner">
        <div class="player-info">
          <a href="#/surah/${s.meta.surah}" class="player-title">${esc(s.meta.surahName)}<span class="wide-only"> · ${esc(s.meta.reciter)}</span></a>
          <span class="player-label">${s.gapping ? '<em>Your turn, recite…</em> · ' : ''}${label}</span>
        </div>
        <div class="player-ctrls">
          ${multi ? `<button class="icon-btn" data-act="prev" aria-label="Previous step" ${s.index === 0 ? 'disabled' : ''}>${icons.prev}</button>` : ''}
          <button class="icon-btn pp" data-act="toggle" aria-label="${s.paused ? 'Resume' : 'Pause'}">${s.paused ? icons.play : icons.pause}</button>
          ${multi ? `<button class="icon-btn" data-act="next" aria-label="Next step" ${s.index >= s.count - 1 ? 'disabled' : ''}>${icons.next}</button>` : ''}
          <button class="icon-btn" data-act="stop" aria-label="Stop">${icons.stop}</button>
        </div>
      </div>
      ${move ? `<button class="player-move" data-move type="button"><span>${move}</span>${icons.next}</button>` : ''}
      ${multi && !s.looping ? `<div class="player-progress"><i style="width:${Math.round(s.progress * 100)}%"></i></div>` : ''}
    </div>
    <div class="player-pill">
      <button class="pill-pp" type="button" data-act="toggle" aria-label="${s.paused ? 'Resume' : 'Pause'}">${s.paused ? icons.play : icons.pause}</button>
      <button class="pill-open" type="button" data-untuck aria-label="${esc(`${s.meta.surahName}, ${short}. Show the player`)}"><span>${s.gapping ? '<em>Your turn</em>' : esc(short)}</span>${icons.chevron}</button>
    </div>`;
}

// The surah page's range, for the docked bar (null when there's nothing to start)
function dockRange() {
  if (!current || !$('#start') || $('#practice-controls')?.hidden || !$('#from')?.options.length) return null;
  return readRange();
}

const dockHtml = (r) => `
  <div class="player-full">
    <div class="player-inner dock">
      <button class="dock-info" type="button" data-dock="range">
        <span class="player-title">Ayat ${span(r.from, r.to)}</span>
        <span class="player-label">${esc($('#rep-summary')?.textContent || '')} · <span class="dock-change">Change</span></span>
      </button>
      <button class="dock-play" type="button" data-dock="play" aria-label="Start ayat ${span(r.from, r.to)}">${icons.play}</button>
    </div>
  </div>`;

// The docked bar steps away while the page's Start button is in view (above the bar, below the nav bar)
function watchStart(el) {
  unwatchStart();
  if (!el || !('IntersectionObserver' in window)) return;
  startObs = new IntersectionObserver(([e]) => {
    if (e.target !== $('#start')) return;
    startVisible = e.isIntersecting;
    if (!player.session) renderBar();
  }, { rootMargin: '-60px 0px -140px 0px', threshold: 1 });
  startObs.observe(el);
}

function unwatchStart() {
  startObs?.disconnect();
  startObs = null;
  startVisible = true;
}

function setTucked(on) {
  bar.classList.toggle('tucked', on);
}

const hoverPointer = matchMedia('(hover: hover)');
// tuck unless the bar is in use: paused, hovered with a mouse, or holding keyboard focus
function scheduleTuck(ms = TUCK_AFTER) {
  clearTimeout(tuckTimer);
  tuckTimer = setTimeout(() => {
    tuckTimer = 0;
    if (!player.session || player.paused) return;
    if ((hoverPointer.matches && bar.matches(':hover')) || bar.querySelector(':focus-visible')) { scheduleTuck(ms); return; }
    setTucked(true);
  }, ms);
}

// The reader scrolling (not "Follow the recitation" scrolling for them) brings the whole bar back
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

// "Move on: ayat 2–6" while a range plays and can still move forward
function moveOnLabel(s) {
  const loop = s.meta?.loop;
  if (!loop || !player.session?.timings?.[loop.to + 1]) return '';
  return esc(`Move on: ayat ${span(loop.from + 1, loop.to + 1)}`);
}

// Move on from the player bar, on any tab: the range that's playing slides forward by one ayah
async function moveOnPlaying() {
  const s = player.snapshot();
  const m = s.meta;
  const timings = player.session?.timings;
  if (!s.active || !m?.loop || !timings?.[m.loop.to + 1]) return;
  const onPage = current?.num === m.surah && $('#from') && !$('#practice-controls').hidden;
  if (onPage) {
    const shown = readRange();
    if (shown.from === m.loop.from && shown.to === m.loop.to) { await moveOn(); return; }   // the page's own Move on
  }
  const r = { from: m.loop.from, to: m.loop.to, repeats: m.repeats || settings.repeats, link: m.link || settings.linkRepeats, gap: m.gap ?? settings.gap };
  const next = { from: r.from + 1, to: r.to + 1 };
  if (revision.addNew(m.surah, [r.from])) {
    updateDueBadge();
    toast(`Ayah ${r.from} moved to Revise. It comes back later today.`);
  }
  store.setPlan(m.surah, next);
  store.setLast({ surah: m.surah, from: next.from, to: next.to, at: Date.now() });
  activity.mark('practice');
  player.start({
    key: player.key,
    src: player.audio.src,
    timings,
    steps: moveOnSteps(r),
    gap: r.gap,
    loop: next,
    meta: { ...m, title: `${m.surahName} ayat ${span(next.from, next.to)}`, loop: next },
  });
  if (onPage) {   // the page showed another range: it now shows the one playing
    $('#from').value = String(next.from);
    $('#to').value = String(next.to);
    movedTo = next.to;
    updatePlan();
  }
}

bar.addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act) { player[act](); if (act !== 'stop') scheduleTuck(); return; }
  if (e.target.closest('[data-move]')) { moveOnPlaying(); scheduleTuck(); return; }
  if (e.target.closest('[data-untuck]')) { setTucked(false); scheduleTuck(5000); return; }
  const dock = e.target.closest('[data-dock]')?.dataset.dock;
  if (dock === 'play') { player.unlock(); startRange(); }
  else if (dock === 'range') {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('.range-list')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  }
});

// ---------- settings ----------

const APP_VERSION = '2026.12.12-1';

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
        ${switchRow('showTranslation', 'English translation', settings.showTranslation)}
        ${switchRow('autoscroll', 'Follow the recitation', settings.autoscroll)}
      </div>
      <p class="list-footer">The translation is Saheeh International. “Follow the recitation” scrolls to the ayah being recited.</p>

      <h2 class="list-header">Playback</h2>
      <div class="list">
        ${selectRow('speed', 'Speed', [['0.75', '0.75×'], ['0.9', '0.9×'], ['1', 'Normal'], ['1.15', '1.15×'], ['1.25', '1.25×']], settings.speed)}
        ${switchRow('keepAwake', 'Keep screen on', settings.keepAwake)}
      </div>
      <p class="list-footer">“Keep screen on” stops the phone from going to sleep while a session is playing or Test yourself is listening. If you lock the phone, the recitation keeps playing, but Test yourself can’t listen with the screen off.</p>

      <h2 class="list-header">Goal</h2>
      <div class="list">
        ${selectRow('dailyPages', 'Daily goal', [[0.5, '½ page'], [1, '1 page'], [2, '2 pages'], [3, '3 pages']], settings.dailyPages)}
      </div>
      <p class="list-footer">Shown on Today. A page counts when you recite all of it in Test yourself with no mistakes.</p>

      <h2 class="list-header">Revise</h2>
      <div class="list">
        ${selectRow('reviewCap', 'Daily limit', [20, 30, 50, 80, 120, 200].map((v) => [v, `${v} ayat`]), settings.reviewCap)}
        ${selectRow('maxGap', 'Longest gap', [7, 14, 21, 30, 45].map((v) => [v, `${v} days`]), settings.maxGap)}
      </div>
      <p class="list-footer">Every ayah in Revise comes back at least once within the longest gap.</p>

      <h2 class="list-header">Recitation check</h2>
      <div class="list">
        <div class="row"><span class="row-label">Speech model</span><span class="row-value" id="model-state">Checking…</span></div>
        <button type="button" class="row row-action" id="model-remove" hidden>Remove download</button>
      </div>
      <p class="list-footer">Used by “Test yourself”. Runs on this device; your voice is never uploaded.</p>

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
      <p class="list-footer">Text, tajweed and translation: Quran.com. Quran font: KFGQPC Uthmanic Script Hafs, © King Fahd Glorious Quran Printing Complex. Recitations and ayah timings: mp3quran.net.</p>
    </form>`;

  const form = $('#settings-form');
  recite.isDownloaded().then((ok) => {
    const st = $('#model-state');
    if (!st) return;
    st.textContent = ok ? `Downloaded (${recite.TOTAL_MB} MB)` : 'Not downloaded';
    $('#model-remove').hidden = !ok;
  });
  $('#model-remove').addEventListener('click', async () => {
    await recite.remove();
    $('#model-state').textContent = 'Not downloaded';
    $('#model-remove').hidden = true;
    toast('Speech model removed.');
  });
  form.addEventListener('change', (e) => {
    if (e.target.id === 'import') return;
    saveSettings({
      theme: form.theme.value,
      showTranslation: form.showTranslation.checked,
      tajweed: form.tajweed.checked,
      autoscroll: form.autoscroll.checked,
      keepAwake: form.keepAwake.checked,
      dailyPages: Number(form.dailyPages.value),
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
  right.innerHTML = here === '#/' ? `<a class="nav-icon" href="#/settings" aria-label="Settings" title="Settings">${icons.gear}</a>`
    : here === '#/revise' ? '<a class="nav-text" href="#/progress">Progress</a>' : '';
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
