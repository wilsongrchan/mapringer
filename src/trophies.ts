/**
 * Ring trophies: every trophy defined in one place (TRACKS, ONE_OFFS), and the
 * pure function that works out what you've earned, and when, from your rings.
 *
 * Tune a threshold or add a trophy by editing this file. Names live in
 * i18n.ts (trophy.<id>, trophyHow.<id>). The art is rendered from Blender
 * (art/trophies): public/trophies/<coin>-<tier>.webp, one coin design per
 * achievement, struck in each tier's metal.
 *
 * What counts: locked-in daily rings only (practice and the tutorial are never
 * saved). Trophies are kept once earned, so a streak that breaks later keeps
 * its rings. They never touch scores.
 */
import type { Grade } from "./puzzle";
import { regionOf } from "./explore";

export const TIERS = ["bronze", "silver", "gold", "diamond"] as const;
export type Tier = (typeof TIERS)[number];
/** A ring's metal: a track's tier, or "special" (the one-off rings, rose gold). */
export type RingMetal = Tier | "special";

/** What's known about one saved ring once its footprint has been read. */
export interface RingFacts {
  day: number;
  stage: number;
  lat: number;
  lng: number;
  grade: Grade;
  target: number;
  radiusKm: number;
  /** Regions its land touches (regions.json, 1-based). */
  regions: number[];
  /** Merged land area explored once this ring was added (km²). */
  areaAfter: number;
}

/** Running totals while replaying rings in order (what the tests below read). */
interface Tally {
  /** Daily rings locked in, all told (days needn't be in a row). */
  rings: number;
  regions: Set<number>;
  islands: Set<number>;
  area: number;
  bullseyes: number;
  streak: number;
  bestStreak: number;
  perfectDays: number;
  /** Days with rings both north and south of the equator. */
  bothSidesDays: number;
}

export interface TrackDef {
  id: "rings" | "passport" | "explorer" | "bullseye" | "streak" | "perfect";
  /** The coin's icon (art/trophies/icons.svg). */
  icon: string;
  /** Bronze, silver, gold, diamond. */
  thresholds: [number, number, number, number];
  value: (t: Tally) => number;
}

export interface OneOffDef {
  id: "border" | "island" | "hemis" | "ghost" | "edge";
  icon: string;
  /** Not shown until earned. */
  hidden?: boolean;
  /** Earned by this ring (the day's other rings and the tally so far given too). */
  test: (ring: RingFacts, dayRings: RingFacts[], t: Tally) => boolean;
}

export const GHOST_TOWN_MAX = 20_000;
// The special rings (owner, 2026-12-06: the first rules were too easy; re-checked for everyone):
/** Border jumper: one ring this small (or smaller) touching BORDER_REGIONS countries & regions (a tri-border hunt; a giant ring 3 got it for free). */
export const BORDER_MAX_KM = 50;
export const BORDER_REGIONS = 3;
/** Island hopper: island countries & regions touched, all told. */
export const ISLANDS = 15;
/** Both sides: days with rings north and south of the equator. */
export const BOTH_SIDES_DAYS = 10;

export const TRACKS: TrackDef[] = [
  { id: "rings", icon: "rings", thresholds: [1, 30, 120, 360], value: (t) => t.rings },
  { id: "passport", icon: "passport", thresholds: [10, 25, 50, 100], value: (t) => t.regions.size },
  { id: "explorer", icon: "explorer", thresholds: [250_000, 2_000_000, 10_000_000, 30_000_000], value: (t) => t.area },
  { id: "bullseye", icon: "bullseye", thresholds: [5, 25, 100, 250], value: (t) => t.bullseyes },
  { id: "streak", icon: "streak", thresholds: [7, 30, 100, 365], value: (t) => t.bestStreak },
  { id: "perfect", icon: "perfect", thresholds: [1, 3, 10, 25], value: (t) => t.perfectDays },
];

const ANTARCTICA = "ATA";
export const ONE_OFFS: OneOffDef[] = [
  { id: "border", icon: "border", test: (r) => r.radiusKm <= BORDER_MAX_KM && r.regions.length >= BORDER_REGIONS },
  { id: "island", icon: "island", test: (_r, _d, t) => t.islands.size >= ISLANDS },
  { id: "hemis", icon: "hemis", test: (_r, _d, t) => t.bothSidesDays >= BOTH_SIDES_DAYS },
];
/**
 * Shelved for now (owner, 2026-12-05): not in the game, and their coins aren't drawn yet. To bring one
 * back, move it into ONE_OFFS (its names are still in i18n.ts, its coin's frame in build.py).
 */
export const SHELVED_ONE_OFFS: OneOffDef[] = [
  { id: "ghost", icon: "ghost", test: (r) => r.grade === "bullseye" && r.target <= GHOST_TOWN_MAX },
  { id: "edge", icon: "edge", hidden: true, test: (r) => r.regions.some((v) => regionOf(v)?.id === ANTARCTICA) },
];

export interface TrackState {
  def: TrackDef;
  value: number;
  /** Highest tier earned (-1 = none yet). */
  tier: number;
  /** The day each tier was earned (null = not yet). */
  earned: (number | null)[];
}
export interface OneOffState {
  def: OneOffDef;
  earned: number | null;
}
export interface Trophies {
  tracks: TrackState[];
  oneOffs: OneOffState[];
  regions: number[];
  /** The day each region was first touched (by region value). */
  regionFirst: Map<number, number>;
  areaKm2: number;
}

/**
 * Replay rings in order (by day, then ring) and note the day each tier and
 * one-off was first reached. `rings` may come in any order.
 */
export function computeTrophies(rings: RingFacts[]): Trophies {
  const sorted = [...rings].sort((a, b) => a.day - b.day || a.stage - b.stage);
  const t: Tally = { rings: 0, regions: new Set(), islands: new Set(), area: 0, bullseyes: 0, streak: 0, bestStreak: 0, perfectDays: 0, bothSidesDays: 0 };
  const tracks: TrackState[] = TRACKS.map((def) => ({ def, value: 0, tier: -1, earned: [null, null, null, null] }));
  const oneOffs: OneOffState[] = ONE_OFFS.map((def) => ({ def, earned: null }));
  const check = (day: number) => {
    for (const s of tracks) {
      s.value = s.def.value(t);
      s.def.thresholds.forEach((need, i) => {
        if (s.earned[i] === null && s.value >= need) s.earned[i] = day;
      });
      s.tier = s.earned.reduce<number>((top, d, i) => (d !== null ? i : top), -1);
    }
  };
  let lastFullDay = -Infinity;
  const regionFirst = new Map<number, number>();
  for (let i = 0; i < sorted.length; ) {
    const day = sorted[i].day;
    const today: RingFacts[] = [];
    while (i < sorted.length && sorted[i].day === day) today.push(sorted[i++]);
    if (today.some((x) => x.lat > 0) && today.some((x) => x.lat < 0)) t.bothSidesDays++;
    for (const r of today) {
      t.rings++;
      for (const v of r.regions) {
        if (!t.regions.has(v)) regionFirst.set(v, day);
        t.regions.add(v);
        if (regionOf(v)?.island) t.islands.add(v);
      }
      t.area = Math.max(t.area, r.areaAfter);
      if (r.grade === "bullseye") t.bullseyes++;
      for (const o of oneOffs) if (o.earned === null && o.def.test(r, today, t)) o.earned = day;
    }
    // a streak is finished days in a row (all three rings played)
    if (new Set(today.map((r) => r.stage)).size === 3) {
      t.streak = day === lastFullDay + 1 ? t.streak + 1 : 1;
      lastFullDay = day;
      t.bestStreak = Math.max(t.bestStreak, t.streak);
      if (today.every((r) => r.grade === "bullseye")) t.perfectDays++;
    }
    check(day);
  }
  return { tracks, oneOffs, regions: [...t.regions].sort((a, b) => a - b), regionFirst, areaKm2: t.area };
}

/** The next tier to aim for: its index and threshold, or null at diamond. */
export function nextTier(s: TrackState): { tier: number; need: number } | null {
  const i = s.tier + 1;
  return i < TIERS.length ? { tier: i, need: s.def.thresholds[i] } : null;
}
