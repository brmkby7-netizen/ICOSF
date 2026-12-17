// Navigation, iOS style: each tab keeps its own stack of pages, so switching tabs and coming back
// returns you to where you were. Back really goes back (and the page is where you left it), tapping the
// tab you're on returns to its first page (or scrolls to the top), and Back closes an open sheet first.

// Four tabs, one per way of studying. Settings and Progress open from Today.
export const ROOT = { today: '#/', memorize: '#/surahs', read: '#/read', revise: '#/revise' };
export const LABEL = { today: 'Today', memorize: 'Memorize', read: 'Read', revise: 'Revise' };

const norm = (h) => (h && h !== '#' && h !== '#/' ? h : '#/');
const rootTab = (hash) => Object.keys(ROOT).find((t) => ROOT[t] === norm(hash)) || null;

// The tab a page belongs to when it's opened directly (a reload or a shared link)
export function tabOf(hash) {
  const page = norm(hash).replace(/^#\/?/, '').split('/')[0];
  if (!page || page === 'settings' || page === 'progress') return 'today';
  if (page === 'revise' || page === 'today' || page === 'review') return 'revise';
  if (page === 'read') return 'read';
  return 'memorize';
}
// The reader is a tab of its own, a single page that turns: opening it from anywhere goes to that tab
const isReader = (hash) => /^#\/read(\/|$)/.test(norm(hash));

let tab = null;
const stacks = {};          // tab → [{ hash, y, title, pushed }]
let lastY = 0;              // scroll position of the page on screen (read before a new page renders)
let pendingTab = null;      // set when a tab button started the navigation

export const activeTab = () => tab;
const stack = () => stacks[tab];
const top = () => stack()[stack().length - 1];

export function init(hash) {
  hash = norm(hash);
  tab = tabOf(hash);
  for (const t of Object.keys(ROOT)) stacks[t] = [{ hash: ROOT[t], y: 0, title: LABEL[t] }];
  // opened straight on an inner page: Back leads to the tab's first page
  if (isReader(hash)) stacks.read = [{ hash, y: 0, title: LABEL.read }];
  else if (!rootTab(hash)) stacks[tab].push({ hash, y: 0, title: '', pushed: false });
  history.scrollRestoration = 'manual';
  addEventListener('scroll', () => { lastY = scrollY; }, { passive: true });
}

// A new address is on screen. Works out which tab and stack it belongs to, and returns the scroll
// position to restore (0 for a page that's new).
export function onChange(hash) {
  hash = norm(hash);
  const leaving = top();
  if (leaving) leaving.y = lastY;
  if (pendingTab) {
    tab = pendingTab;
    pendingTab = null;
    if (norm(top().hash) !== hash) stack().push({ hash, y: 0, title: '', pushed: true });
    top().pushed = false;             // the browser entry before it is another tab's page
    return { tab, y: top().y || 0 };
  }
  const s = stack();
  // Back to the page below in this tab
  if (s.length > 1 && norm(s[s.length - 2].hash) === hash) {
    s.pop();
    return { tab, y: top().y || 0 };
  }
  // Back across a tab switch: the page on top of another tab
  const other = Object.keys(stacks).find((t) => t !== tab && norm(stacks[t][stacks[t].length - 1].hash) === hash);
  if (other) {
    tab = other;
    return { tab, y: top().y || 0 };
  }
  // The reader, from a link (Continue reading on Today): the Read tab, at that page
  if (isReader(hash)) {
    tab = 'read';
    stacks.read = [{ hash, y: 0, title: LABEL.read }];
    return { tab, y: 0 };
  }
  // A tab's first page, from a link: that tab, from its start
  const r = rootTab(hash);
  if (r) {
    tab = r;
    stacks[r] = [{ hash: ROOT[r], y: 0, title: LABEL[r] }];
    return { tab, y: 0 };
  }
  // A new page inside this tab
  s.push({ hash, y: 0, title: '', pushed: true });
  return { tab, y: 0 };
}

export function setTitle(title) { if (top()) top().title = title; }
// The page on screen changed its address without a new history entry (turning pages in the reader)
export function replaceTop(hash) {
  if (top()) top().hash = norm(hash);
  history.replaceState(history.state, '', hash);
}

// The Back button: label and what it does
export function backInfo() {
  const s = stack();
  if (!s || s.length < 2) return null;
  const prev = s[s.length - 2];
  return { label: prev.title || LABEL[tab], hash: prev.hash };
}
export function back() {
  const s = stack();
  if (s.length < 2) return;
  // the entry before this one in the browser is the page below: really go back (no extra history)
  if (top().pushed) history.back();
  else location.replace(s[s.length - 2].hash);
}

// A tab button. Returns the address to open, or null when it only scrolls to the top.
export function tabTap(t) {
  if (t !== tab) {
    pendingTab = t;
    return stacks[t][stacks[t].length - 1].hash;
  }
  if (stack().length > 1) {        // tapping the tab you're on: back to its first page
    stacks[t] = [stacks[t][0]];
    stacks[t][0].y = 0;
    pendingTab = t;
    return ROOT[t];
  }
  scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  return null;
}

// Sheets: Back (the browser button or a swipe) closes an open sheet instead of leaving the page.
// A sheet can open over another (the reciter list over the Practice sheet); each has its own history
// entry, numbered by how deep it is, and Back closes the top one.
// Closing a sheet removes its history entry with history.back(), which happens a moment later; a link
// followed in that moment would be undone by it, so navigation waits until it's done.
let closing = null;
const sheets = [];   // open sheets, the top one last
export const settled = () => closing || Promise.resolve();
const depth = () => (history.state && history.state.sheet) || 0;
export function openSheet(dlg) {
  if (dlg.open) return;
  dlg.showModal();
  sheets.push(dlg);
  history.pushState({ sheet: sheets.length }, '');
  dlg.addEventListener('close', () => {
    const i = sheets.indexOf(dlg);
    if (i < 0) return;               // closed by Back: its entry is already gone
    sheets.splice(i, 1);
    if (depth() !== i + 1) return;
    closing = new Promise((resolve) => addEventListener('popstate', () => { closing = null; resolve(); }, { once: true }));
    history.back();
  }, { once: true });
}
document.addEventListener('click', (e) => {
  if (!closing || e.defaultPrevented) return;
  const a = e.target.closest('a[href^="#"]');
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute('href');
  closing.then(() => { location.hash = href; });
});
addEventListener('popstate', () => {
  while (sheets.length > depth()) sheets.pop().close();
});
export function closeSheets() {
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
}
