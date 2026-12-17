// Madinah Mushaf pages (604): which ayat of a surah are on each page, and what's on each page.

let data = null;        // { surah: [page of ayah 1, page of ayah 2, …] }
let loading = null;
const parts = new Map(); // surah → [{ page, from, to }]

export function load() {
  if (data) return Promise.resolve();
  if (!loading) {
    loading = fetch(new URL('../data/pages.json', import.meta.url).href)
      .then((r) => { if (!r.ok) throw new Error('pages'); return r.json(); })
      .then((d) => { data = d; })
      .catch((e) => { loading = null; throw e; });
  }
  return loading;
}

// The pages a surah spans, with the ayat of this surah on each: [{ page, from, to }]
export function pagesOf(surah) {
  if (!data) return [];
  if (!parts.has(surah)) {
    const out = [];
    (data[surah] || []).forEach((pg, i) => {
      const last = out[out.length - 1];
      if (last && last.page === pg) last.to = i + 1;
      else out.push({ page: pg, from: i + 1, to: i + 1 });
    });
    parts.set(surah, out);
  }
  return parts.get(surah);
}

export const pageOf = (surah, ayah) => (data?.[surah] || [])[ayah - 1] || null;
export const partOf = (surah, page) => pagesOf(surah).find((p) => p.page === page) || null;

// Local calendar day, "YYYY-MM-DD"
export function today(t = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
}

// The page to learn next in this surah: the first with an ayah not yet memorized (✓ or moved on).
// `max`: the last ayah with timings, so the page can be practised.
export function nextToLearn(surah, memorized, max) {
  for (const part of pagesOf(surah)) {
    if (part.from > max) return null;
    let known = true;
    for (let a = part.from; a <= part.to; a++) if (!memorized.has(a)) { known = false; break; }
    if (!known) return { ...part, to: Math.min(part.to, max) };
  }
  return null;
}

// What's on a Mushaf page: [{ surah, from, to }] (a page can hold the end of one surah and the start of the next)
export function partsOnPage(page) {
  if (!data) return [];
  const out = [];
  for (const [surah, list] of Object.entries(data)) {
    const i = list.indexOf(page);
    if (i < 0) continue;
    const j = list.lastIndexOf(page);
    out.push({ surah: Number(surah), from: i + 1, to: j + 1 });
  }
  return out.sort((a, b) => a.surah - b.surah);
}
