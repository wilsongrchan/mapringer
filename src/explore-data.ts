/**
 * Loads what explore.ts works on: each saved ring's footprint on the regions
 * grids (public/hints/regions*.tif), replayed in order into the merged
 * explored area, as RingFacts for the trophies (trophies.ts).
 *
 * Small rings' footprints are saved in localStorage (reading the 1′ grid for
 * every ring each time would be slow); big rings are read from the small 5′
 * grid each time (its tiles stay cached).
 */
import { coarseFootprint, decodeFootprint, encodeFootprint, Explored, fineFootprint, type Footprint } from "./explore";
import { COARSE_FROM_KM, readUrlBlock } from "./population";
import { ringFor, type Stage } from "./puzzle";
import type { Result } from "./storage";
import type { RingFacts } from "./trophies";

const BASE = `${import.meta.env.BASE_URL}hints/`;
const FINE_URL = `${BASE}regions.tif`;
const COARSE_URL = `${BASE}regions_5x.tif`;
// (bump the version when the footprint maths changes, so old saved ones are read again)
const fpKey = (day: number, stage: Stage) => `mapringer:fp1:${day}:${stage}`;
const memo = new Map<string, Footprint>();

export async function footprintOf(r: Result): Promise<Footprint> {
  const key = fpKey(r.puzzle, r.stage);
  const hit = memo.get(key);
  if (hit) return hit;
  const { radiusKm } = ringFor(r.puzzle, r.stage);
  const center = { lng: r.lng, lat: r.lat };
  let fp: Footprint | null = null;
  if (radiusKm < COARSE_FROM_KM) {
    try {
      const saved = localStorage.getItem(key);
      fp = saved ? decodeFootprint(saved) : null;
    } catch {
      /* storage unavailable */
    }
    if (!fp) {
      fp = fineFootprint(await readUrlBlock(FINE_URL, center, radiusKm), center, radiusKm);
      try {
        localStorage.setItem(key, encodeFootprint(fp));
      } catch {
        /* full or unavailable: read it again next time */
      }
    }
  } else {
    fp = coarseFootprint(await readUrlBlock(COARSE_URL, center, radiusKm), center, radiusKm);
  }
  memo.set(key, fp);
  return fp;
}

/** Every saved ring, in order, with what it explored. */
export async function loadRingFacts(rings: Result[]): Promise<{ facts: RingFacts[]; footprints: Footprint[] }> {
  const sorted = [...rings].sort((a, b) => a.puzzle - b.puzzle || a.stage - b.stage);
  const fps = await Promise.all(sorted.map(footprintOf));
  const explored = new Explored();
  const facts = sorted.map((r, i) => {
    explored.add(fps[i]);
    return {
      day: r.puzzle,
      stage: r.stage,
      lat: r.lat,
      lng: r.lng,
      grade: r.grade,
      target: ringFor(r.puzzle, r.stage).target,
      radiusKm: ringFor(r.puzzle, r.stage).radiusKm,
      regions: fps[i].regions,
      areaAfter: explored.km2,
    };
  });
  return { facts, footprints: fps };
}
