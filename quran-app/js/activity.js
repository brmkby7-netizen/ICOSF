// Days you practised: { "YYYY-MM-DD": { practice, revise, test } }, for the streak and the week on Home.
import * as store from './storage.js';
import { today } from './pages.js';

const DAY = 86400000;

export function mark(kind) {
  const log = store.getActivity();
  const d = today();
  log[d] = log[d] || {};
  log[d][kind] = (log[d][kind] || 0) + 1;
  // keep a little over a year
  const keys = Object.keys(log).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - 400))) delete log[k];
  store.saveActivity(log);
}

const dayOf = (offset) => today(new Date(Date.now() - offset * DAY));
export const activeOn = (d) => !!store.getActivity()[d];

// Days in a row with practice, revision or a test. Today not done yet doesn't break it.
export function streak() {
  const log = store.getActivity();
  const doneToday = !!log[dayOf(0)];
  let n = 0;
  for (let i = doneToday ? 0 : 1; log[dayOf(i)]; i++) n++;
  return { days: n, doneToday };
}

// The last seven days, oldest first
export function week() {
  const log = store.getActivity();
  return Array.from({ length: 7 }, (_, k) => {
    const offset = 6 - k;
    const date = new Date(Date.now() - offset * DAY);
    const d = today(date);
    return { day: d, active: !!log[d], isToday: offset === 0, letter: date.toLocaleDateString(undefined, { weekday: 'narrow' }), name: date.toLocaleDateString(undefined, { weekday: 'long' }) };
  });
}
