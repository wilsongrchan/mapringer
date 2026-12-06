/**
 * Exploring, for My World and the trophies: which "countries & regions" a ring
 * touches, and the land area all your rings have covered between them.
 *
 * Read from the regions grids (scripts/build_regions.py): cell value =
 * region | land << 9, where region is a 1-based position in regions.json and
 * land counts the 1′ cells there with their centre on land (0–1 on the 1′
 * grid, 0–25 on the 5′ grid).
 *
 * Small rings (under COARSE_FROM_KM) are read on the 1′ grid, big ones on the
 * 5′ grid. The explored area is merged, so overlapping rings count once: a 5′
 * cell is either covered whole (by a big ring) or by some of its 25 1′ cells
 * (small rings), kept as a bitmask. Pure functions; explore-data.ts loads.
 */
import { EARTH_RADIUS_KM, KM_PER_DEG, type Block, type LngLat } from "./geo";
import REGIONS from "./regions.json";

export interface Region {
  id: string;
  en: string;
  zh: string;
  flag: string;
  island: boolean;
}
export const REGION_LIST = REGIONS as Region[];
/** A region by its grid value (1-based). */
export const regionOf = (v: number): Region | undefined => REGION_LIST[v - 1];

/** The 5′ grid every footprint is keyed on. */
export const COARSE_W = 4320;
export const COARSE_H = 2160;
const COARSE_RES = 5 / 60;

/** What one ring covers. */
export interface Footprint {
  /** Regions its land touches (grid values, 1-based, sorted). */
  regions: number[];
  /** Small rings: 1′ land cells, as 5′ cell index → 25-bit mask (bit = row % 5 * 5 + col % 5). */
  fine?: Map<number, number>;
  /** Big rings: 5′ cells with land, as [index, land count] pairs. */
  coarse?: [number, number][];
}

const toRad = (d: number) => (d * Math.PI) / 180;

/** Cells of a block whose centre lies within the circle (great-circle distance): (row, logical col, value). */
function eachCellInCircle(block: Block, center: LngLat, radiusKm: number, fn: (row: number, col: number, v: number) => void) {
  const { grid } = block;
  const p1 = toRad(center.lat);
  const cos1 = Math.cos(p1);
  // the centre's longitude, on the copy nearest the block (blocks are continuous across the antimeridian)
  const blockMidLng = grid.originLng + (block.col0 + block.cols / 2) * grid.res;
  let lng = center.lng;
  while (lng - blockMidLng > 180) lng -= 360;
  while (lng - blockMidLng < -180) lng += 360;
  const h = Math.sin(radiusKm / EARTH_RADIUS_KM / 2) ** 2; // haversine of the radius
  for (let r = 0; r < block.rows; r++) {
    const row = block.row0 + r;
    const p2 = toRad(grid.originLat - (row + 0.5) * grid.res);
    const dLat = Math.sin((p2 - p1) / 2) ** 2;
    if (dLat > h) continue;
    const k = cos1 * Math.cos(p2);
    for (let c = 0; c < block.cols; c++) {
      const v = block.values[r * block.cols + c];
      if (!v) continue;
      const col = block.col0 + c;
      const dLng = toRad(grid.originLng + (col + 0.5) * grid.res - lng);
      if (dLat + k * Math.sin(dLng / 2) ** 2 <= h) fn(row, col, v);
    }
  }
}

const wrap = (col: number, width: number) => ((col % width) + width) % width;

/** The footprint of a small ring, from a block of the 1′ grid. */
export function fineFootprint(block: Block, center: LngLat, radiusKm: number): Footprint {
  const regions = new Set<number>();
  const fine = new Map<number, number>();
  const width = Math.round(360 / block.grid.res);
  eachCellInCircle(block, center, radiusKm, (row, col, v) => {
    const region = v & 511;
    if (region) regions.add(region);
    if (v >> 9) {
      const cw = wrap(col, width);
      const parent = Math.floor(row / 5) * COARSE_W + Math.floor(cw / 5);
      fine.set(parent, (fine.get(parent) ?? 0) | (1 << ((row % 5) * 5 + (cw % 5))));
    }
  });
  return { regions: [...regions].sort((a, b) => a - b), fine };
}

/** The footprint of a big ring, from a block of the 5′ grid. */
export function coarseFootprint(block: Block, center: LngLat, radiusKm: number): Footprint {
  const regions = new Set<number>();
  const coarse: [number, number][] = [];
  eachCellInCircle(block, center, radiusKm, (row, col, v) => {
    const region = v & 511;
    if (region) regions.add(region);
    const land = v >> 9;
    if (land) coarse.push([row * COARSE_W + wrap(col, COARSE_W), land]);
  });
  return { regions: [...regions].sort((a, b) => a - b), coarse };
}

/** km² of one 1′ cell in a 5′ row. */
const ONE_MINUTE_KM = KM_PER_DEG / 60;
const cellKm2 = (coarseRow: number) => ONE_MINUTE_KM * ONE_MINUTE_KM * Math.cos(toRad(90 - (coarseRow + 0.5) * COARSE_RES));

function popcount(n: number): number {
  n = n - ((n >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** The merged land area of many rings, added one at a time (so you can read it after each). */
export class Explored {
  private whole = new Map<number, number>(); // 5′ cell → its land count, covered whole by a big ring
  private parts = new Map<number, number>(); // 5′ cell → 1′ land cells covered by small rings
  km2 = 0;

  add(fp: Footprint): number {
    const before = this.km2;
    for (const [idx, land] of fp.coarse ?? []) {
      if (this.whole.has(idx)) continue;
      const a = cellKm2(Math.floor(idx / COARSE_W));
      this.km2 += land * a - popcount(this.parts.get(idx) ?? 0) * a;
      this.whole.set(idx, land);
      this.parts.delete(idx);
    }
    for (const [idx, mask] of fp.fine ?? []) {
      if (this.whole.has(idx)) continue;
      const had = this.parts.get(idx) ?? 0;
      const added = mask & ~had;
      if (!added) continue;
      this.km2 += popcount(added) * cellKm2(Math.floor(idx / COARSE_W));
      this.parts.set(idx, had | added);
    }
    return this.km2 - before;
  }
}

// ---- saving small rings' footprints (reading the 1′ grid again for every ring would be slow) ----
export function encodeFootprint(fp: Footprint): string {
  const f = [...(fp.fine ?? [])].map(([i, m]) => `${i.toString(36)}.${m.toString(36)}`).join(",");
  return `${fp.regions.map((r) => r.toString(36)).join(",")}|${f}`;
}
export function decodeFootprint(s: string): Footprint | null {
  const [r, f] = s.split("|");
  if (f === undefined) return null;
  const regions = r ? r.split(",").map((x) => parseInt(x, 36)) : [];
  const fine = new Map<number, number>();
  if (f)
    for (const pair of f.split(",")) {
      const [i, m] = pair.split(".");
      fine.set(parseInt(i, 36), parseInt(m, 36));
    }
  return { regions, fine };
}
