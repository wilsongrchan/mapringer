/**
 * The day's new trophies come up by themselves once a day, a moment after the finished day's card: their
 * page, waiting on the ring you had with light leaking out of it, Later or Reveal (world-view.ts
 * celebrateTrophy's `wait`, trophy-3d.ts teaseUntil). This remembers the day they last came up, and the
 * last day whose new trophies were watched (then the day's card no longer offers them).
 */
const SHOWN_KEY = "mapringer:trophy-popup"; // the last day they came up
const WATCHED_KEY = "mapringer:trophies-watched"; // the last day whose new trophies' reveal was watched

export function trophiesWatched(day: number): boolean {
  try {
    return Number(localStorage.getItem(WATCHED_KEY) ?? 0) >= day;
  } catch {
    return false;
  }
}

export function markTrophiesWatched(day: number): void {
  try {
    localStorage.setItem(WATCHED_KEY, String(day));
  } catch {
    /* (no storage) */
  }
}

export function trophyPopupShown(day: number): boolean {
  try {
    return Number(localStorage.getItem(SHOWN_KEY) ?? 0) >= day;
  } catch {
    return false;
  }
}

export function markTrophyPopupShown(day: number): void {
  try {
    localStorage.setItem(SHOWN_KEY, String(day));
  } catch {
    /* (no storage: they may come up again next time) */
  }
}
