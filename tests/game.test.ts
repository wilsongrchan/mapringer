import { existsSync } from "node:fs";
import { fromFile, type GeoTIFFImage } from "geotiff";
import { beforeAll, describe, expect, it } from "vitest";
import { circleWindows, haversineKm, sumCircle, type GridInfo, type LngLat } from "../src/geo";
import { accuracy, dayRings, gradeRing, levelOf, niceRound, puzzleNumber, ringFor, score, shareText, STAGES, type Stage } from "../src/puzzle";

describe("geometry", () => {
  it("haversine matches a known distance (London → Paris ≈ 344 km)", () => {
    expect(haversineKm({ lat: 51.5074, lng: -0.1278 }, { lat: 48.8566, lng: 2.3522 })).toBeCloseTo(343.5, 0);
  });

  it("sums a uniform grid to roughly density × πr²", () => {
    const res = 1 / 120;
    const grid: GridInfo = { originLng: -1, originLat: 1, res, width: 240, height: 240 };
    const center = { lat: 0, lng: 0 };
    const [seg] = circleWindows(grid, center, 20);
    const values = new Float32Array(seg.window.cols * seg.window.rows).fill(1);
    const cellArea = (res * 111.195) ** 2; // at the equator
    const expected = (Math.PI * 20 ** 2) / cellArea;
    expect(sumCircle(grid, center, 20, seg, values) / expected).toBeCloseTo(1, 2);
  });

  it("splits a ring that crosses the antimeridian into two windows", () => {
    const grid: GridInfo = { originLng: -180, originLat: 90, res: 1 / 120, width: 43200, height: 21600 };
    const segs = circleWindows(grid, { lat: -17, lng: 179.95 }, 20);
    expect(segs).toHaveLength(2);
    expect(segs[1].window.col0).toBe(0);
  });
});

describe("people counts", async () => {
  const { formatPeople } = await import("../src/numbers");
  it("uses 萬 and 億 in Chinese", () => {
    expect(formatPeople(4_000, "zh")).toBe("4,000");
    expect(formatPeople(9_999, "zh")).toBe("9,999");
    expect(formatPeople(10_000, "zh")).toBe("1萬");
    expect(formatPeople(65_000, "zh")).toBe("6萬5000");
    expect(formatPeople(51_000, "zh")).toBe("5萬1000");
    expect(formatPeople(17_000_000, "zh")).toBe("1700萬");
    expect(formatPeople(6_235_539, "zh")).toBe("623萬5539");
    expect(formatPeople(1_300_000_000, "zh")).toBe("13億");
    expect(formatPeople(938_000_000, "zh")).toBe("9億3800萬");
    expect(formatPeople(100_000_001, "zh")).toBe("1億零1");
    expect(formatPeople(60_050, "zh")).toBe("6萬零50");
    expect(formatPeople(105_000_000, "zh")).toBe("1億零500萬");
    expect(formatPeople(1_000_500_000, "zh")).toBe("10億零50萬");
  });
  it("uses commas in English", () => {
    expect(formatPeople(17_000_000, "en")).toBe("17,000,000");
  });
});

describe("sea names (where the place lookup finds nothing)", async () => {
  const { seaName } = await import("../src/seas");
  it("names seas and straits, smallest first", () => {
    expect(seaName({ lat: 50.2, lng: -1 }, "zh")).toBe("英吉利海峽");
    expect(seaName({ lat: 12, lng: 114 }, "zh")).toBe("南中國海");
    expect(seaName({ lat: 9, lng: 102 }, "en")).toBe("Gulf of Thailand");
    expect(seaName({ lat: 15, lng: 88 }, "zh")).toBe("孟加拉灣");
    expect(seaName({ lat: 58, lng: 179 }, "en")).toBe("Bering Sea"); // across the 180° line
  });
  it("falls back to the ocean", () => {
    expect(seaName({ lat: -20, lng: -140 }, "zh")).toBe("南太平洋");
    expect(seaName({ lat: 30, lng: -160 }, "zh")).toBe("北太平洋");
    expect(seaName({ lat: -20, lng: 75 }, "zh")).toBe("印度洋");
    expect(seaName({ lat: 35, lng: -40 }, "zh")).toBe("北大西洋");
    expect(seaName({ lat: -30, lng: -20 }, "zh")).toBe("南大西洋");
    expect(seaName({ lat: 80, lng: 0 }, "en")).toBe("Arctic Ocean");
  });
});

describe("puzzles", () => {
  it("numbers days from launch", () => {
    expect(puzzleNumber(new Date(2026, 10, 9, 8))).toBe(1);
    expect(puzzleNumber(new Date(2026, 10, 10, 23, 59))).toBe(2);
  });

  it("gives each day three deterministic rings, gently harder", () => {
    expect(dayRings(5)).toEqual(dayRings(5));
    for (let n = 1; n < 400; n++) {
      const [a, b, c] = dayRings(n);
      expect([a.stage, b.stage, c.stage]).toEqual([0, 1, 2]);
      expect(a.radiusKm).toBeGreaterThanOrEqual(10); // ring 1: city-scale, no twists or big rings
      expect(a.radiusKm).toBeLessThanOrEqual(30);
      expect(a.twist).toBeUndefined();
      expect(b.radiusKm).toBeLessThanOrEqual(50); // ring 2: no big rings either
      expect(b.twist).toBeUndefined();
      expect(c.radiusKm).toBeGreaterThanOrEqual(3);
      for (const p of [a, b, c]) expect(p.target).toBeGreaterThan(0);
    }
  });

  it("only ring 3 has twists, now and then, and they stay reachable", () => {
    const hard = Array.from({ length: 2000 }, (_, i) => ringFor(i + 1, 2));
    const twists = hard.filter((p) => p.twist);
    expect(twists.length / 2000).toBeGreaterThan(0.15);
    expect(twists.length / 2000).toBeLessThan(0.25);
    const big = hard.filter((p) => !p.twist && p.radiusKm >= 100);
    expect(big.length / 2000).toBeGreaterThan(0.1);
    expect(big.length / 2000).toBeLessThan(0.2);
    // all four twists turn up
    expect(new Set(twists.map((p) => p.twist)).size).toBe(4);
    for (const p of twists) {
      if (p.twist === "empty-giant") {
        expect(p.radiusKm).toBeGreaterThanOrEqual(500);
        expect(p.target).toBeLessThanOrEqual(20_000);
      } else if (p.twist === "void") {
        expect(p.radiusKm).toBeGreaterThanOrEqual(2000);
        expect(p.target).toBeGreaterThanOrEqual(300);
        expect(p.target).toBeLessThanOrEqual(20_000);
      } else if (p.twist === "mega-crowd") {
        expect(p.radiusKm).toBeGreaterThanOrEqual(750);
        expect(p.target).toBeGreaterThanOrEqual(300_000_000);
        expect(p.target / (Math.PI * p.radiusKm ** 2)).toBeLessThan(500); // under the measured best
      } else {
        expect(p.radiusKm).toBeLessThanOrEqual(5);
        expect(p.target).toBeLessThan(p.radiusKm === 3 ? 3_980_000 : 6_930_000);
      }
    }
  });

  it("labels rings with four levels, points scale smoothly, pass / fail without the quest", () => {
    expect(STAGES.map((s) => s.max)).toEqual([80, 100, 150]);
    expect([99, 75, 50, 10].map((sc) => levelOf(sc).emoji)).toEqual(["🎯", "🟠", "🟡", "⚪"]);
    // the cut-offs in "times off": 🎯 within 15%, 🟠 up to 2×
    expect(levelOf(score(114, 100)).emoji).toBe("🎯");
    expect(levelOf(score(100, 115)).emoji).toBe("🎯");
    expect(levelOf(score(117, 100)).emoji).toBe("🟠");
    expect(levelOf(score(199, 100)).emoji).toBe("🟠");
    expect(levelOf(score(50, 101)).emoji).toBe("🟡");
    // ring 1 (no quest): points = max × score, the emoji is a cut-off label
    expect(gradeRing(0, 100, false, false)).toMatchObject({ grade: "bullseye", points: 80 });
    expect(gradeRing(0, 99, false, false)).toMatchObject({ grade: "bullseye", points: 79 });
    expect(gradeRing(0, 80, false, false)).toMatchObject({ grade: "good", points: 64 });
    expect(gradeRing(0, 50, false, false)).toMatchObject({ grade: "meh", points: 40 });
    expect(gradeRing(0, 20, false, false)).toMatchObject({ grade: "bad", points: 16 });
    // quest done: the same, at the ring's own max
    expect(gradeRing(2, 98, true, true)).toMatchObject({ grade: "bullseye", emoji: "🎯", points: 147 });
    expect(gradeRing(1, 75, true, true)).toMatchObject({ grade: "good", points: 75 });
    // quest not done: pass (60+) for half, else fail
    expect(gradeRing(1, 99, true, false)).toMatchObject({ grade: "pass", emoji: "🌙", points: 50 });
    expect(gradeRing(2, 60, true, false)).toMatchObject({ grade: "pass", points: 75 });
    expect(gradeRing(2, 59, true, false)).toMatchObject({ grade: "fail", emoji: "⚪", points: 0 });
  });

  it("rounds and scores", () => {
    expect(niceRound(48_213)).toBe(48_000);
    expect(accuracy(100, 100)).toBe(100);
    expect(accuracy(200, 100)).toBe(50);
    expect(accuracy(50, 100)).toBe(50);
    expect(accuracy(0, 100)).toBe(0);
  });

  it("scores on a symmetric log curve that plateaus", () => {
    expect(score(100, 100)).toBe(100);
    expect(score(200, 100)).toBeCloseTo(score(50, 100), 6); // 2x over = 2x under
    expect(score(200, 100)).toBeGreaterThan(65); // 2x off ≈ 70
    expect(score(50_000, 51_000)).toBe(100); // within 5% is perfect
    expect(score(105, 100)).toBe(100);
    expect(score(110, 100)).toBeGreaterThan(97); // flat near the target
    expect(score(1000, 100)).toBeGreaterThan(20); // 10x off still scores (≈ 27)
    expect(score(1e6, 100)).toBeGreaterThan(3);
    expect(score(0, 100)).toBe(0);
  });
});

const DATA = "public/data/population.tif";
const COARSE = "public/data/population_10x.tif";

describe.skipIf(!existsSync(DATA))("real GHSL data", () => {
  let image: GeoTIFFImage;
  let grid: GridInfo;

  beforeAll(async () => {
    image = await (await fromFile(DATA)).getImage();
    const [originLng, originLat] = image.getOrigin();
    grid = { originLng, originLat, res: image.getResolution()[0], width: image.getWidth(), height: image.getHeight() };
  });

  async function pop(center: LngLat, r: number) {
    let total = 0;
    for (const seg of circleWindows(grid, center, r)) {
      const { col0, row0, cols, rows } = seg.window;
      const data = await image.readRasters({ window: [col0, row0, col0 + cols, row0 + rows], samples: [0], interleave: true });
      total += sumCircle(grid, center, r, seg, data as unknown as ArrayLike<number>);
    }
    return total;
  }

  it("coarse grid agrees with the fine grid on a 100 km ring", async () => {
    const fine = await pop({ lat: 51.5, lng: -0.12 }, 100);
    const img = await (await fromFile(COARSE)).getImage();
    const [oL, oT] = img.getOrigin();
    const g = { originLng: oL, originLat: oT, res: img.getResolution()[0], width: img.getWidth(), height: img.getHeight() };
    let c = 0;
    for (const seg of circleWindows(g, { lat: 51.5, lng: -0.12 }, 100)) {
      const w = seg.window;
      const d = await img.readRasters({ window: [w.col0, w.row0, w.col0 + w.cols, w.row0 + w.rows], samples: [0], interleave: true });
      c += sumCircle(g, { lat: 51.5, lng: -0.12 }, 100, seg, d as unknown as ArrayLike<number>);
    }
    console.log("London 100km fine:", Math.round(fine), "coarse:", Math.round(c));
    expect(Math.abs(c - fine) / fine).toBeLessThan(0.01);
  });

  it("open ocean is empty", async () => {
    expect(await pop({ lat: 0, lng: -140 }, 50)).toBe(0);
  });

  it("central London (10 km) holds millions", async () => {
    const p = await pop({ lat: 51.5074, lng: -0.1278 }, 10);
    console.log("London 10km:", Math.round(p));
    expect(p).toBeGreaterThan(2_500_000);
    expect(p).toBeLessThan(5_000_000);
  });

  it("Tom Forth's example (Tuscany, 5 km) is plausible", async () => {
    const p = await pop({ lat: 43.7465, lng: 10.82611 }, 5);
    console.log("Tuscany 5km:", Math.round(p));
    expect(p).toBeGreaterThan(5_000);
    expect(p).toBeLessThan(200_000);
  });

  it("is continuous across the antimeridian (Fiji)", async () => {
    const a = await pop({ lat: -16.75, lng: 179.99 }, 30);
    const b = await pop({ lat: -16.75, lng: -180.01 }, 30);
    console.log("Fiji 30km:", Math.round(a));
    expect(a).toBeGreaterThan(1_000);
    expect(Math.abs(a - b) / a).toBeLessThan(0.001);
  });
});

describe.skipIf(!existsSync(DATA))("closest answer search", async () => {
  const { findClosestAnswer } = await import("../src/answer");
  const { circleWindows: cw } = await import("../src/geo");
  const tiff = existsSync(DATA) ? await fromFile(DATA) : null;
  const coarse = existsSync(COARSE) ? await fromFile(COARSE) : null;

  async function readBlock(center: LngLat, r: number, ringKm: number) {
    const image = await (ringKm >= 100 ? coarse! : tiff!).getImage();
    const [originLng, originLat] = image.getOrigin();
    const grid = { originLng, originLat, res: image.getResolution()[0], width: image.getWidth(), height: image.getHeight() };
    const segs = cw(grid, center, r);
    const { row0, rows } = segs[0].window;
    const cols = segs.reduce((n, s) => n + s.window.cols, 0);
    const values = new Float32Array(rows * cols);
    let off = 0;
    for (const s of segs) {
      const w = s.window;
      const d = (await image.readRasters({ window: [w.col0, w.row0, w.col0 + w.cols, w.row0 + w.rows], samples: [0], interleave: true })) as unknown as ArrayLike<number>;
      for (let rr = 0; rr < rows; rr++) for (let c = 0; c < w.cols; c++) values[rr * cols + off + c] = d[rr * w.cols + c];
      off += w.cols;
    }
    return { grid, row0, col0: segs[0].logicalCol0, rows, cols, values };
  }

  const cases: [string, LngLat, number, number][] = [
    ["Oxford, 15 km, 33k", { lat: 51.752, lng: -1.2577 }, 15, 33_000],
    ["Hong Kong, 15 km, 33k", { lat: 22.32, lng: 114.17 }, 15, 33_000],
    ["Sahara, 15 km, 33k", { lat: 25, lng: 5 }, 15, 33_000],
    ["London, 30 km, 14M", { lat: 51.5, lng: -0.12 }, 30, 14_000_000],
    ["Fiji, 20 km, 50k", { lat: -16.75, lng: 179.99 }, 20, 50_000],
    ["Paris, 300 km, 20M", { lat: 48.85, lng: 2.35 }, 300, 20_000_000],
    ["Sahara, 1000 km, 100M", { lat: 23, lng: 10 }, 1000, 100_000_000],
    ["N. India, 1000 km, 600M", { lat: 26, lng: 83 }, 1000, 600_000_000],
    ["Pacific, 1000 km, 3k (twist)", { lat: -20, lng: -140 }, 1000, 3_000],
    ["Mumbai, 3 km, 1.5M (twist)", { lat: 19.07, lng: 72.88 }, 3, 1_500_000],
  ];
  for (const [name, player, r, target] of cases) {
    it(name, async () => {
      const t0 = performance.now();
      const { answer, best, searchedKm } = await findClosestAnswer(player, r, target, readBlock);
      const ms = Math.round(performance.now() - t0);
      console.log(name, "→", answer ? `${Math.round(answer.population)} (${answer.accuracy.toFixed(1)}%) ${answer.distanceKm.toFixed(0)} km away at ${answer.center.lat.toFixed(3)},${answer.center.lng.toFixed(3)}` : `none within ${searchedKm} km; best ${Math.round(best?.population ?? 0)} (${best?.accuracy.toFixed(1)}%)`, `${ms} ms`);
      if (answer) {
        expect(answer.accuracy).toBeGreaterThanOrEqual(100 / 1.05);
        // re-check independently with the tile-based counter
        let exact = 0;
        const image = await (r >= 100 ? coarse! : tiff!).getImage();
        const [oL, oT] = image.getOrigin();
        const grid = { originLng: oL, originLat: oT, res: image.getResolution()[0], width: image.getWidth(), height: image.getHeight() };
        for (const seg of cw(grid, answer.center, r)) {
          const w = seg.window;
          const d = await image.readRasters({ window: [w.col0, w.row0, w.col0 + w.cols, w.row0 + w.rows], samples: [0], interleave: true });
          exact += sumCircle(grid, answer.center, r, seg, d as unknown as ArrayLike<number>);
        }
        expect(Math.abs(exact - answer.population) / exact).toBeLessThan(0.001);
      }
    }, 60_000);
  }
});

const LAND = "public/data/land.tif";

describe.skipIf(!existsSync(LAND))("side quests on the real land mask", async () => {
  const { questFor, surveyRing, questDone } = await import("../src/quests");
  const landTiff = existsSync(LAND) ? await fromFile(LAND) : null;

  async function readLand(center: LngLat, r: number) {
    const image = await landTiff!.getImage();
    const [originLng, originLat] = image.getOrigin();
    const grid = { originLng, originLat, res: image.getResolution()[0], width: image.getWidth(), height: image.getHeight() };
    const segs = circleWindows(grid, center, r);
    const { row0, rows } = segs[0].window;
    const cols = segs.reduce((n, s) => n + s.window.cols, 0);
    const values = new Float32Array(rows * cols);
    let off = 0;
    for (const s of segs) {
      const w = s.window;
      const d = (await image.readRasters({ window: [w.col0, w.row0, w.col0 + w.cols, w.row0 + w.rows], samples: [0], interleave: true })) as unknown as ArrayLike<number>;
      for (let rr = 0; rr < rows; rr++) for (let c = 0; c < w.cols; c++) values[rr * cols + off + c] = d[rr * w.cols + c];
      off += w.cols;
    }
    return { grid, row0, col0: segs[0].logicalCol0, rows, cols, values };
  }

  const check = async (center: LngLat, r: number) => {
    const s = surveyRing(await readLand(center, r), center, r);
    return (q: Parameters<typeof questDone>[0]) => questDone(q, s, center, r);
  };

  it("Paris: in Europe, landlocked, not islands", async () => {
    const done = await check({ lat: 48.85, lng: 2.35 }, 10);
    expect(done({ kind: "continent", continent: "europe" })).toBe(true);
    expect(done({ kind: "continent", continent: "asia" })).toBe(false);
    expect(done({ kind: "landlocked" })).toBe(true);
    expect(done({ kind: "islandsOnly" })).toBe(false);
  });

  it("London: only islands (Great Britain), no sea within 10 km", async () => {
    const done = await check({ lat: 51.5, lng: -0.12 }, 10);
    expect(done({ kind: "islandsOnly" })).toBe(true);
    expect(done({ kind: "landlocked" })).toBe(true);
  });

  it("Hong Kong: island and mainland, touches the sea", async () => {
    const done = await check({ lat: 22.3, lng: 114.17 }, 15);
    expect(done({ kind: "islandsOnly" })).toBe(false);
    expect(done({ kind: "landlocked" })).toBe(false);
  });

  it("Istanbul: two continents in a 5 km ring", async () => {
    const done = await check({ lat: 41.03, lng: 29.01 }, 5);
    expect(done({ kind: "twoContinents" })).toBe(true);
  });

  it("Quito: crosses the equator with a 30 km ring", async () => {
    const done = await check({ lat: -0.18, lng: -78.47 }, 30);
    expect(done({ kind: "equator" })).toBe(true);
    expect(done({ kind: "continent", continent: "southAmerica" })).toBe(true);
  });

  it("line quests: hemispheres and tropics, judged on the whole ring", async () => {
    const at = (lat: number, lng: number, r: number) => (kind: "west" | "east" | "northOfCancer" | "southOfCapricorn" | "tropics") =>
      questDone({ kind }, { center: 0, touchesSea: false, touchesMainland: false, touchesIsland: false, seaShare: 0, continents: new Set(), seas: new Set() }, { lat, lng }, r);
    // London straddles the prime meridian with a big ring, but not a tiny one west of it
    expect(at(51.5, -0.13, 50)("west")).toBe(false);
    expect(at(51.5, -0.5, 10)("west")).toBe(true);
    expect(at(51.5, -0.5, 10)("east")).toBe(false);
    // across the 180° meridian (Fiji) is in neither hemisphere
    expect(at(-17, 179.9, 50)("east")).toBe(false);
    expect(at(-17, 178, 50)("east")).toBe(true);
    // tropics
    expect(at(30, 0, 50)("northOfCancer")).toBe(true);
    expect(at(23.6, 0, 50)("northOfCancer")).toBe(false); // ring dips south of 23.44°N
    expect(at(-34, 151, 20)("southOfCapricorn")).toBe(true);
    expect(at(0, 30, 100)("tropics")).toBe(true);
    expect(at(23, 30, 100)("tropics")).toBe(false);
  });

  it("measures how much of the ring is sea (for the verdict)", async () => {
    const share = async (center: LngLat, r: number) => surveyRing(await readLand(center, r), center, r).seaShare;
    expect(await share({ lat: -20, lng: -140 }, 50)).toBe(1); // mid-Pacific
    expect(await share({ lat: 48.85, lng: 2.35 }, 10)).toBe(0); // Paris
    const hk = await share({ lat: 22.25, lng: 114.15 }, 20); // Hong Kong: islands and harbour
    expect(hk).toBeGreaterThan(0.2);
    expect(hk).toBeLessThan(0.8);
  });

  it("open ocean centre counts as no continent", async () => {
    const done = await check({ lat: -20, lng: -140 }, 50);
    expect(done({ kind: "continent", continent: "oceania" })).toBe(false);
  });

  it("no quest on ring 1, easy quests on ring 2, hard ones on ring 3", () => {
    const kinds = (st: Stage) => new Set(Array.from({ length: 400 }, (_, i) => questFor(ringFor(i + 1, st))?.kind ?? "none"));
    expect([...kinds(0)]).toEqual(["none"]);
    // plenty of variety on rings 2 and 3
    expect(kinds(1).size).toBeGreaterThanOrEqual(12);
    expect(kinds(2).size).toBeGreaterThanOrEqual(12);
    for (const k of ["touchSea", "northOf", "country", "centreAtSea", "primeMeridian", "high"]) expect(kinds(1).has(k as never) || kinds(2).has(k as never), k).toBe(true);
  });

  it("ring 3 quests suit the ring (tiny packed rings near megacities, no city quests for giant empty ones)", async () => {
    const { CITIES } = await import("../src/cities");
    for (let n = 1; n < 3000; n++) {
      const p = ringFor(n, 2);
      const q = questFor(p)!;
      if (p.twist === "packed-tiny") {
        expect(q.kind).toBe("nearCity");
        expect(CITIES.find((c) => c.id === (q as { city: string }).city)?.dense).toBe(true);
      }
      if (p.twist === "empty-giant") expect(["islandsOnly", "southOfCapricorn", "equator", "high"]).toContain(q.kind);
      if (p.twist === "void") expect(q.kind).toBe("islandsOnly");
      if (p.twist === "mega-crowd") expect(["country", "east"]).toContain(q.kind);
    }
  });

  it("height quests: 1,000 m on ring 2, 2,000 m on ring 3, judged on the ring's highest ground", () => {
    const qs = (st: Stage) => Array.from({ length: 400 }, (_, i) => questFor(ringFor(i + 1, st))).filter((q) => q?.kind === "high");
    expect(new Set(qs(1).map((q) => (q as { m: number }).m))).toEqual(new Set([1000]));
    expect(new Set(qs(2).map((q) => (q as { m: number }).m))).toEqual(new Set([2000]));
    const none = { center: 0, touchesSea: false, touchesMainland: false, touchesIsland: false, seaShare: 0, continents: new Set<never>(), seas: new Set<number>() };
    const q = { kind: "high", m: 2000 } as const;
    expect(questDone(q, none, { lat: 4.7, lng: -74.1 }, 10, null, 2640)).toBe(true);
    expect(questDone(q, none, { lat: 4.7, lng: -74.1 }, 10, null, 1990)).toBe(false);
    expect(questDone(q, none, { lat: 4.7, lng: -74.1 }, 10, null, null)).toBe(false); // no data: not done
  });

  it("quests are only offered when the ring's target can be reached while doing them", async () => {
    const { feasible } = await import("../src/quests");
    for (let n = 1; n < 2000; n++)
      for (const st of [1, 2] as Stage[]) {
        const p = ringFor(n, st);
        const q = questFor(p)!;
        if (!p.twist) expect(feasible(q, p), `${n}/${st} ${JSON.stringify(q)} r=${p.radiusKm} t=${p.target}`).toBe(true);
      }
  });

  it("latitude quests point the right way (south ones are negative) and have their caps", async () => {
    const { feasible } = await import("../src/quests");
    const seen = new Map<string, number>();
    for (let n = 1; n < 3000; n++)
      for (const st of [1, 2] as Stage[]) {
        const q = questFor(ringFor(n, st))!;
        if (q.kind === "northOf" || q.kind === "southOf") seen.set(q.kind, q.lat);
        if (q.kind === "southOf") expect(q.lat).toBeLessThan(0);
        if (q.kind === "northOf") expect(q.lat).toBeGreaterThan(0);
      }
    expect([...seen.keys()].sort()).toEqual(["northOf", "southOf"]);
    // a huge crowd south of 35°S can't happen: the cap must rule it out
    expect(feasible({ kind: "southOf", lat: -35 }, { number: 1, stage: 2, radiusKm: 50, target: 20_000_000 })).toBe(false);
  });

  it("new quests: latitudes, the prime meridian, centre at sea, touching a sea", () => {
    const none = { center: 0, touchesSea: false, touchesMainland: false, touchesIsland: false, seaShare: 0, continents: new Set<never>(), seas: new Set<number>() };
    expect(questDone({ kind: "northOf", lat: 45 }, none, { lat: 48.86, lng: 2.35 }, 30)).toBe(true); // Paris
    expect(questDone({ kind: "northOf", lat: 45 }, none, { lat: 45.2, lng: 9 }, 30)).toBe(false); // reaches south of 45°N
    expect(questDone({ kind: "southOf", lat: -30 }, none, { lat: -33.87, lng: 151.21 }, 30)).toBe(true); // Sydney
    expect(questDone({ kind: "primeMeridian" }, none, { lat: 51.5, lng: -0.13 }, 10)).toBe(true); // London
    expect(questDone({ kind: "primeMeridian" }, none, { lat: 48.86, lng: 2.35 }, 10)).toBe(false); // Paris
    expect(questDone({ kind: "centreAtSea" }, { ...none, center: 0 }, { lat: 0, lng: 0 }, 10)).toBe(true);
    expect(questDone({ kind: "centreAtSea" }, { ...none, center: 18 }, { lat: 0, lng: 0 }, 10)).toBe(false);
  });

  it("near-city quests measure from the ring's centre", () => {
    const none = { center: 0, touchesSea: false, touchesMainland: false, touchesIsland: false, seaShare: 0, continents: new Set<never>(), seas: new Set<number>() };
    const q = { kind: "nearCity" as const, city: "paris", km: 200 };
    expect(questDone(q, none, { lat: 49.4, lng: 2.8 }, 10)).toBe(true); // ~70 km away
    expect(questDone(q, none, { lat: 51.5, lng: -0.12 }, 10)).toBe(false); // London, ~340 km
  });
});

const COUNTRY_TIF = "public/data/countries.tif";

describe.skipIf(!existsSync(COUNTRY_TIF))("country quests on the real country mask", async () => {
  const { countryAt, questDone, questFor, COUNTRIES } = await import("../src/quests");
  const tiff = existsSync(COUNTRY_TIF) ? await fromFile(COUNTRY_TIF) : null;

  async function countryOf(center: LngLat) {
    const image = await tiff!.getImage();
    const [originLng, originLat] = image.getOrigin();
    const grid = { originLng, originLat, res: image.getResolution()[0], width: image.getWidth(), height: image.getHeight() };
    const [seg] = circleWindows(grid, center, 3);
    const w = seg.window;
    const values = Float32Array.from((await image.readRasters({ window: [w.col0, w.row0, w.col0 + w.cols, w.row0 + w.rows], samples: [0], interleave: true })) as unknown as ArrayLike<number>);
    return countryAt({ grid, row0: w.row0, col0: seg.logicalCol0, rows: w.rows, cols: w.cols, values }, center);
  }

  it("finds the country under the ring's centre", async () => {
    expect(await countryOf({ lat: 48.85, lng: 2.35 })).toBe("FRA"); // Paris
    expect(await countryOf({ lat: 50.85, lng: 4.35 })).toBe(null); // Brussels: Belgium isn't on the list
    expect(await countryOf({ lat: 38.71, lng: -9.14 })).toBe(null); // Lisbon: Portugal isn't either
    expect(await countryOf({ lat: 35.68, lng: 139.77 })).toBe("JPN"); // Tokyo, on the coast
    expect(await countryOf({ lat: 0, lng: -30 })).toBe(null); // mid-Atlantic
    // the quest is "Mainland China": Hong Kong and Macau don't count
    expect(await countryOf({ lat: 22.32, lng: 114.17 })).toBe(null);
    expect(await countryOf({ lat: 22.19, lng: 113.54 })).toBe(null);
    expect(await countryOf({ lat: 25.03, lng: 121.56 })).toBe(null); // Taipei: Taiwan isn't on the list
    expect(await countryOf({ lat: 23.13, lng: 113.26 })).toBe("CHN"); // Guangzhou
  });

  it("country quests appear on ring 3, and judge the centre's country", () => {
    const picks = Array.from({ length: 400 }, (_, i) => questFor(ringFor(i + 1, 2))).filter((q) => q?.kind === "country");
    expect(picks.length).toBeGreaterThan(10);
    for (const q of picks) expect(COUNTRIES.some((c) => c.id === (q as { country: string }).country)).toBe(true);
    const none = { center: 0, touchesSea: false, touchesMainland: false, touchesIsland: false, seaShare: 0, continents: new Set<never>(), seas: new Set<number>() };
    const q = { kind: "country" as const, country: "FRA" };
    expect(questDone(q, none, { lat: 48.85, lng: 2.35 }, 10, "FRA")).toBe(true);
    expect(questDone(q, none, { lat: 48.85, lng: 2.35 }, 10, "DEU")).toBe(false);
    expect(questDone(q, none, { lat: 48.85, lng: 2.35 }, 10, null)).toBe(false);
  });
});

describe("elevation tiles", async () => {
  const { terrariumHeight, tilesFor, zoomFor } = await import("../src/elevation");
  it("decodes Terrarium pixels", () => {
    expect(terrariumHeight(128, 0, 0)).toBe(0);
    expect(terrariumHeight(135, 208, 0)).toBe(2000);
    expect(terrariumHeight(127, 0, 0)).toBe(-256);
  });
  it("reads only a few tiles for any ring", () => {
    for (const r of [3, 10, 25, 50, 100, 200, 300])
      for (const lat of [0, 45, 70]) {
        const n = tilesFor({ lat, lng: 179.9 }, r, zoomFor(r, lat)).length;
        expect(n).toBeGreaterThan(0);
        expect(n).toBeLessThanOrEqual(12);
      }
  });
});

describe("sample rings for quests", async () => {
  const { questAnchors, questFor } = await import("../src/quests");
  it("every quest the game can pick has places to search from", () => {
    for (let n = 1; n < 1500; n++)
      for (const st of [1, 2] as Stage[]) {
        const q = questFor(ringFor(n, st))!;
        expect(questAnchors(q, { lat: 51.5, lng: -0.1 }).length, JSON.stringify(q)).toBeGreaterThan(0);
      }
  });
});

describe("share text", () => {
  it("keeps the link mid-message (a trailing link becomes a big preview card in chat apps)", () => {
    const text = shareText(10, [{ emoji: "🎯", points: 80 }, { emoji: "🟠", points: 60 }, { emoji: "🌙", points: 75 }], "https://www.gamerabbit.io/mapringer/", (n) => `MapRinger #${n} · Hard map`, "pts");
    expect(text).toBe("MapRinger #10 · Hard map\nhttps://www.gamerabbit.io/mapringer/\n🎯🟠🌙 215/330 pts");
    expect(text.endsWith("/")).toBe(false);
  });
});

describe("stats", async () => {
  const { computeStats, daysFromRings } = await import("../src/stats");
  type R = import("../src/storage").Result;
  const ring = (day: number, stage: Stage, points: number, grade: R["grade"] = "good", map: R["map"] = "hard"): R =>
    ({ puzzle: day, stage, lng: 0, lat: 0, population: 1, accuracy: 1, score: 1, grade, emoji: "", points, map }) as R;
  const full = (day: number, pts = [50, 60, 70], map: R["map"] = "hard") => ({
    day,
    map: map ?? null,
    rings: pts.map((p, i) => ring(day, i as Stage, p, "good", map)),
  });

  it("counts finished days, streaks and averages", () => {
    const days = [full(1), full(2), full(3, [80, 100, 150]), full(5), full(6), { day: 7, map: "hard" as const, rings: [ring(7, 0, 10), null, null] }];
    const s = computeStats(days, 7);
    expect(s.played).toBe(5);
    expect(s.bestStreak).toBe(3); // days 1–3
    expect(s.currentStreak).toBe(2); // today (7) isn't finished yet, so 5–6 still count
    expect(s.best).toEqual({ day: 3, total: 330 });
    expect(s.average).toBeCloseTo((180 * 4 + 330) / 5);
    expect(s.byMap.hard.played).toBe(5);
    expect(s.grades.good).toBe(16);
  });

  it("a missed day breaks the streak", () => {
    expect(computeStats([full(1), full(2)], 4).currentStreak).toBe(0);
    expect(computeStats([full(3), full(4)], 4).currentStreak).toBe(2);
  });

  it("the last 30 days start at day 1 and show unfinished days as gaps", () => {
    const s = computeStats([full(2), { day: 3, map: null, rings: [ring(3, 0, 10), null, null] }], 3);
    expect(s.recent.map((d) => d.total)).toEqual([null, 180, null]);
  });

  it("days from before the map pick (mixed maps) count, but not by map", () => {
    // (older results have no map: each ring was on its own fixed map)
    const old = (r: R) => ({ ...r, map: undefined });
    const mixed = { day: 1, map: null, rings: [old(ring(1, 0, 50, "good")), old(ring(1, 1, 50, "pass")), old(ring(1, 2, 0, "fail"))] };
    const s = computeStats([mixed], 1);
    expect(s.played).toBe(1);
    expect(s.byMap.easy.played + s.byMap.standard.played + s.byMap.hard.played).toBe(0);
    expect(s.grades).toMatchObject({ good: 1, pass: 1, miss: 1 });
  });

  it("a friend's rings (any order, a day half played) group into days for their stats", () => {
    const rings = [ring(4, 2, 70), ring(2, 0, 50), ring(4, 0, 50), ring(2, 1, 60), ring(4, 1, 60), ring(2, 2, 70), ring(5, 0, 30)];
    const days = daysFromRings(rings);
    expect(days.map((d) => d.day)).toEqual([2, 4, 5]);
    expect(days[1].rings.map((r) => r?.points)).toEqual([50, 60, 70]);
    expect(days[2].rings.map((r) => r?.points ?? null)).toEqual([30, null, null]);
    const s = computeStats(days, 5);
    expect(s.played).toBe(2); // (day 5 isn't finished)
    expect(s.average).toBe(180);
  });
});

describe("leaderboard ranking", async () => {
  const { rankBoard } = await import("../src/board");
  const e = (name: string, points: number, finished: number, me = false) => ({ name, points, finished, me, emojis: "", map: null });
  it("ranks by points, shares ranks on ties, earlier finisher first", () => {
    const v = rankBoard([e("a", 100, 3), e("b", 200, 5), e("c", 100, 1)]);
    expect(v.status === "ok" && v.rows.map((r) => `${r.rank}${r.name}`)).toEqual(["1b", "2c", "2a"]);
  });
  it("keeps the top rows plus your own", () => {
    const v = rankBoard([e("a", 3, 0), e("b", 2, 0), e("me", 1, 0, true)], 1);
    expect(v.status === "ok" && [v.total, v.rows.map((r) => r.name)]).toEqual([3, ["a", "me"]]);
  });
});

describe("exploring and ring trophies", async () => {
  const { Explored, COARSE_W, encodeFootprint, decodeFootprint, REGION_LIST } = await import("../src/explore");
  const { computeTrophies, nextTier, SHELVED_ONE_OFFS } = await import("../src/trophies");
  const idx = (id: string) => REGION_LIST.findIndex((r) => r.id === id) + 1;
  type G = import("../src/puzzle").Grade;
  const fact = (day: number, stage: number, o: Partial<{ grade: G; regions: number[]; areaAfter: number; lat: number; target: number; radiusKm: number }> = {}) => ({
    day, stage, lat: o.lat ?? 10, lng: 0, grade: o.grade ?? ("good" as G), target: o.target ?? 1e6, radiusKm: o.radiusKm ?? 20, regions: o.regions ?? [], areaAfter: o.areaAfter ?? 0,
  });
  const fullDay = (day: number, grade: G = "good") => [0, 1, 2].map((s) => fact(day, s, { grade }));

  it("merges overlapping rings: a 1′ cell or a whole 5′ cell counts once", () => {
    const e = new Explored();
    const row = 1080; // at the equator
    const a = e.add({ regions: [], fine: new Map([[row * COARSE_W + 10, 0b111]]) });
    expect(e.add({ regions: [], fine: new Map([[row * COARSE_W + 10, 0b110]]) })).toBe(0); // the same cells again
    expect(e.add({ regions: [], fine: new Map([[row * COARSE_W + 10, 0b1000]]) })).toBeCloseTo(a / 3, 6); // one new cell
    // a big ring covering the whole 5′ cell: only its other land cells add
    const before = e.km2;
    e.add({ regions: [], coarse: [[row * COARSE_W + 10, 25]] });
    expect(e.km2 - before).toBeCloseTo((a / 3) * 21, 6);
    expect(e.add({ regions: [], fine: new Map([[row * COARSE_W + 10, 1 << 20]]) })).toBe(0); // inside a whole cell
    expect(a / 3).toBeCloseTo(3.43, 1); // a 1′ cell at the equator is about 3.4 km²
  });

  it("saves a small ring's footprint and reads it back", () => {
    const fp = { regions: [3, 45], fine: new Map([[123456, 0x1ffffff], [7, 1]]) };
    expect(decodeFootprint(encodeFootprint(fp))).toEqual(fp);
  });

  it("earns tiers in order and remembers the day each was reached", () => {
    const rings = [];
    for (let d = 1; d <= 8; d++) rings.push(...fullDay(d));
    const t = computeTrophies(rings);
    const streak = t.tracks.find((s) => s.def.id === "streak")!;
    expect(streak.tier).toBe(0); // 8 days in a row: bronze (7)
    expect(streak.earned).toEqual([7, null, null, null]);
    expect(nextTier(streak)).toEqual({ tier: 1, need: 30 });
  });

  it("keeps a streak trophy after the streak breaks", () => {
    const rings = [];
    for (let d = 1; d <= 7; d++) rings.push(...fullDay(d));
    rings.push(...fullDay(20), fact(21, 0)); // a gap, then a half-played day
    const streak = computeTrophies(rings).tracks.find((s) => s.def.id === "streak")!;
    expect(streak.tier).toBe(0);
  });

  it("counts bullseyes, perfect days and countries & regions", () => {
    const t = computeTrophies([
      ...fullDay(1, "bullseye"),
      fact(2, 0, { grade: "bullseye", regions: [idx("FRA"), idx("DEU")] }),
      fact(2, 1, { regions: [idx("FRA")] }),
    ]);
    const get = (id: string) => t.tracks.find((s) => s.def.id === id)!;
    expect(get("bullseye").value).toBe(4);
    expect(get("perfect").value).toBe(1);
    expect(get("perfect").earned[0]).toBe(1);
    expect(get("passport").value).toBe(2);
    expect(t.regions).toHaveLength(2);
  });

  it("explorer uses the merged area", () => {
    const t = computeTrophies([fact(1, 0, { areaAfter: 200_000 }), fact(2, 0, { areaAfter: 260_000 })]);
    const ex = t.tracks.find((s) => s.def.id === "explorer")!;
    expect(ex.earned[0]).toBe(2);
  });

  it("ring collector counts every daily ring, days in a row or not", () => {
    const rings = [fact(1, 0), fact(1, 1), fact(5, 0), fact(9, 2)];
    const rc = computeTrophies(rings).tracks.find((s) => s.def.id === "rings")!;
    expect(rc.value).toBe(4);
    expect(rc.earned[0]).toBe(1); // bronze: the first ring
    expect(rc.earned[1]).toBeNull(); // silver needs 30
  });

  it("one-off rings", () => {
    const islands = REGION_LIST.map((r, i) => (r.island ? i + 1 : 0)).filter(Boolean);
    expect(islands.length).toBeGreaterThanOrEqual(15);
    const tri = [idx("FRA"), idx("DEU"), idx("CHE")];
    const rings = [
      fact(1, 2, { regions: tri, radiusKm: 750 }), // a giant ring over three countries: not a border jump
      fact(1, 0, { regions: tri, radiusKm: 50 }), // a small one: border jumper
      fact(2, 0, { regions: islands.slice(0, 14) }), // 14 islands: not yet
      fact(3, 0, { regions: islands.slice(14, 15) }), // the 15th: island hopper
    ];
    // both sides of the equator on one day, ten days over (days 11-20; day 21 has the north only)
    for (let d = 11; d <= 20; d++) rings.push(fact(d, 0, { lat: 20 }), fact(d, 1, { lat: -5 }));
    rings.push(fact(21, 0, { lat: 20 }));
    const t = computeTrophies(rings);
    const when = (id: string) => t.oneOffs.find((o) => o.def.id === id)!.earned;
    expect([when("border"), when("island"), when("hemis")]).toEqual([1, 3, 20]);
    // nine days isn't enough
    expect(computeTrophies(rings.filter((r) => r.day !== 20)).oneOffs.find((o) => o.def.id === "hemis")!.earned).toBeNull();
    // a big ring alone doesn't count
    expect(computeTrophies([fact(1, 2, { regions: tri, radiusKm: 750 })]).oneOffs.find((o) => o.def.id === "border")!.earned).toBeNull();
  });

  it("shelved one-offs aren't awarded, but their rules still work", () => {
    const t = computeTrophies([fact(3, 0, { grade: "bullseye", target: 15_000, regions: [idx("ATA")] })]);
    expect(t.oneOffs.map((o) => o.def.id)).toEqual(["border", "island", "hemis"]);
    const shelf = (id: string) => SHELVED_ONE_OFFS.find((o) => o.id === id)!;
    const r = fact(3, 0, { grade: "bullseye", target: 15_000, regions: [idx("ATA")] });
    expect(shelf("ghost").test(r, [r], {} as never)).toBe(true);
    expect(shelf("edge").test(r, [r], {} as never)).toBe(true);
  });
});

const REGIONS_TIF = "public/hints/regions.tif";
describe.skipIf(!existsSync(REGIONS_TIF))("footprints on the real regions grid", async () => {
  const { fineFootprint, coarseFootprint, regionOf, Explored } = await import("../src/explore");
  async function block(file: string, center: LngLat, radiusKm: number) {
    const image = await (await fromFile(file)).getImage();
    const [originLng, originLat] = image.getOrigin();
    const grid = { originLng, originLat, res: image.getResolution()[0], width: image.getWidth(), height: image.getHeight() };
    const segs = circleWindows(grid, center, radiusKm);
    const { row0, rows } = segs[0].window;
    const cols = segs.reduce((n, s) => n + s.window.cols, 0);
    const values = new Float32Array(rows * cols);
    let off = 0;
    for (const s of segs) {
      const w = s.window;
      const data = (await image.readRasters({ window: [w.col0, w.row0, w.col0 + w.cols, w.row0 + w.rows], samples: [0], interleave: true })) as unknown as ArrayLike<number>;
      for (let r = 0; r < rows; r++) for (let c = 0; c < w.cols; c++) values[r * cols + off + c] = data[r * w.cols + c];
      off += w.cols;
    }
    return { grid, row0, col0: segs[0].logicalCol0, rows, cols, values };
  }
  const ids = (fp: { regions: number[] }) => fp.regions.map((v) => regionOf(v)!.id).sort();

  it("a ring in Hong Kong touches Hong Kong (and Shenzhen's China), not Macao across the sea", async () => {
    const c = { lat: 22.3, lng: 114.17 };
    expect(ids(fineFootprint(await block(REGIONS_TIF, c, 30), c, 30))).toEqual(["CHN", "HKG"]);
  });

  it("a small ring on Vatican City finds it", async () => {
    const c = { lat: 41.903, lng: 12.453 };
    expect(ids(fineFootprint(await block(REGIONS_TIF, c, 3), c, 3))).toEqual(["ITA", "VAT"]);
  });

  it("a ring's land area is about its land share of πr²", async () => {
    const c = { lat: 47, lng: 2.5 }; // inland France
    const fp = fineFootprint(await block(REGIONS_TIF, c, 50), c, 50);
    const e = new Explored();
    e.add(fp);
    expect(e.km2 / (Math.PI * 50 * 50)).toBeCloseTo(1, 1);
  });

  it("a big ring crossing the antimeridian reads both sides (5′ grid)", async () => {
    const c = { lat: -17, lng: 179.5 }; // Fiji
    const fp = coarseFootprint(await block("public/hints/regions_5x.tif", c, 500), c, 500);
    expect(ids(fp)).toContain("FJI");
    expect(fp.coarse!.length).toBeGreaterThan(0);
  });
});
