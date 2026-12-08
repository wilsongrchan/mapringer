import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre 6 renders tiles in a separate module worker; let Vite bundle it and
// hand MapLibre the URL, otherwise dep pre-bundling breaks the worker path.
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "./style.css";
import { applyStaticText, LANG, people, switchLanguage, t } from "./i18n";
import { findClosestAnswer, MATCH_ACCURACY, type AnswerResult } from "./answer";
import { applyMapStyle, applyRevealStyle, DIFFICULTIES, GLOBE, prefetchStyles, satelliteFirstStyle, type Difficulty, type GameLayers } from "./difficulty";
import { circleRing, haversineKm, type LngLat } from "./geo";
import { coords, placeName } from "./places";
import { CITIES } from "./cities";
import { loadSeaLookup } from "./seagrid";
import { highestInRing, TILE_URL as ELEVATION_TILES } from "./elevation";
import { CONTINENT_VIEW, COUNTRIES, countryAt, GEOMETRY_ONLY, questAnchors, SEAS, questDone, questFor, surveyRing, TROPIC_LAT, type Continent, type Quest } from "./quests";
import { populationInRing, preloadPopulation, readBlock, readCountryBlock, readLandBlock } from "./population";
import {
  accuracy,
  dayRings,
  DAY_MAX,
  fmt,
  fmtPoints,
  gradeRing,
  msUntilNextPuzzle,
  PASS_SCORE,
  PASS_SHARE,
  ratioForScore,
  SCORE_BANDS,
  score,
  shareText,
  STAGES,
  todaysNumber,
  type Puzzle,
  type Stage,
} from "./puzzle";
import { computeStats } from "./stats";
import { renderStats } from "./stats-view";
import { cloudEnabled, currentAccount, googleEnabled, maybeSignedIn, onAccount, pushDayMap, pushResult, sendCode, signInWithGoogle, signOut, startCloud, verifyCode } from "./cloud";
import { cleanCode, friendsApi, friendsPossible } from "./friends";
import { renderFriends, type FriendsCtx } from "./friends-view";
import { renderBoard, type BoardCtx } from "./board-view";
import { celebrateTrophy, hasUnseenTrophies, newTrophyLine, renderWorld, trophiesNewOn, unseenTrophyCount, type NewTrophy } from "./world-view";
import { markTrophiesWatched, markTrophyPopupShown, trophiesWatched, trophyPopupShown } from "./trophy-popup";
import { globeRadiusPx, runLanding, placeArt } from "./landing-screen";
import { closeFogMap } from "./fog-map";
import { startGlass } from "./glass";
import { loadAllDayMaps, loadAllDays, loadDayMap, loadResult, saveDayMap, saveResult, type Result } from "./storage";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/**
 * Units (Settings): only how distances are written. The rings themselves are
 * the same for everyone (so scores compare). The default is miles for US
 * English, kilometres for everyone else.
 */
const UNITS_KEY = "mapringer:units";
const IMPERIAL = (() => {
  try {
    const v = localStorage.getItem(UNITS_KEY);
    if (v === "metric" || v === "imperial") return v === "imperial";
  } catch {
    /* storage unavailable */
  }
  return /^en-US$/i.test(navigator.language);
})();
const KM_PER_MI = 1.609344;
/** A distance's number as shown: whole km or whole miles (never 0 for a distance that isn't). */
function distNum(km: number): number {
  const n = Math.round(IMPERIAL ? km / KM_PER_MI : km);
  return n === 0 && km > 0 ? 1 : n;
}
/** A distance as shown: "20 km", "12 mi", "2 mi" (or 公里 / 英里). */
function dist(km: number): string {
  const n = distNum(km);
  return `${fmt(n)} ${t(IMPERIAL ? "unitMi" : "unitKm")}`;
}

maplibregl.setWorkerUrl(maplibreWorkerUrl);
applyStaticText();
startGlass();

// Test options: ?day=N plays puzzle #N; ?unlimited (on by default in dev,
// ?unlimited=0 to turn off) allows unlimited attempts, endless random
// puzzles, and saves nothing.
const params = new URLSearchParams(location.search);
const dayParam = Number(params.get("day"));
// ?practice (the "Practice" button): random days on any map, retries, nothing saved
const PRACTICE = params.has("practice");
/**
 * The tutorial ring: a first visit (nothing played, How to play never seen),
 * "Replay tutorial" (?tutorial), or on the dev server ?firstvisit. One fixed,
 * easy ring on the satellite map with step-by-step tips; nothing is saved.
 */
const SEEN_KEY = "mapringer:seen-help";
const firstVisit = (() => {
  if (import.meta.env.DEV && params.has("firstvisit")) return true;
  try {
    return !localStorage.getItem(SEEN_KEY) && !loadAllDays().length;
  } catch {
    return false;
  }
})();
// (not from a friend's invite link or a link to a given day: those go straight in)
const TUTORIAL = params.has("tutorial") || (firstVisit && !PRACTICE && !(Number(params.get("day")) > 0) && !params.has("friend"));
/** The intro (the challenge's size, then its target), then a hand on the globe for each gesture. */
type CoachStep = "km" | "pop" | "quest" | "drag" | "zoom" | "place";
let coachStep: CoachStep | null = null; // (up here: the ring's first redraw already asks about it)
/**
 * The tutorial's two rings: a plain one, then one with a quest (an easy one
 * from California: San Diego or Vancouver, say). Both fixed, so every first
 * visit is the same.
 */
const TUTORIAL_RINGS: Puzzle[] = [
  { number: 0, stage: 0, radiusKm: 20, target: 3_000_000 },
  { number: 0, stage: 1, radiusKm: 30, target: 2_000_000 },
];
const TUTORIAL_QUEST: Quest = { kind: "touchSea", sea: "pacific" };
/** The quest for a ring: the day's, or in the tutorial the fixed one (ring 2 only). */
const questOf = (p: Puzzle): Quest | null => (TUTORIAL ? (p.stage === 1 ? TUTORIAL_QUEST : null) : questFor(p));
const UNLIMITED = PRACTICE || TUTORIAL || (params.has("unlimited") ? params.get("unlimited") !== "0" : import.meta.env.DEV);
// Each day is three rings, easy to hard, played one after another.
/**
 * Switching language reloads the page. Just before, the game stashes where you
 * are (for this tab only) and picks it back up here: the map view always, and
 * in test mode, where nothing else is saved, the day, ring and results too.
 */
interface CarryOver {
  camera: { center: [number, number]; zoom: number };
  test?: { day: number; practice: boolean; stage: Stage; results: (Result | null)[]; map: Difficulty | null };
}
const CARRY_KEY = "mapringer:carry-over";
const carried: CarryOver | null = (() => {
  try {
    const raw = sessionStorage.getItem(CARRY_KEY);
    sessionStorage.removeItem(CARRY_KEY);
    return raw ? (JSON.parse(raw) as CarryOver) : null;
  } catch {
    return null;
  }
})();
const carriedTest = UNLIMITED ? carried?.test : undefined;
/**
 * The landing screen (landing-screen.ts) before the game: every time the page
 * opens (owner, 2026-11-29: it's the game's branding), a finished day too. Never
 * on a language switch's reload, a move within the game (goWithin), practice, or
 * a friend's invite link; ?nolanding skips it (the dev preview's other views,
 * scripts/record_demo.mjs).
 */
const LANDING = document.body.classList.contains("landing"); // (index.html decides, before the first paint)
/** A move to another page of the game (out of the tutorial or practice): no landing screen on the way. */
const goWithin = (url: URL) => {
  try {
    sessionStorage.setItem("mapringer:skip-landing", "1");
  } catch {}
  location.href = url.toString();
};

// the test site starts on a random day each visit (?day=N picks one, e.g. today's)
const randomDay = () => 1000 + Math.floor(Math.random() * 1e9);
const startRandom = UNLIMITED && !(dayParam > 0);
let day = carriedTest?.day ?? (dayParam > 0 ? dayParam : startRandom ? randomDay() : todaysNumber());
let rings = dayRings(day);
if (TUTORIAL) [rings[0], rings[1]] = TUTORIAL_RINGS;
let results: (Result | null)[] = carriedTest?.results ?? ([0, 1, 2] as Stage[]).map((st) => (UNLIMITED ? null : loadResult(day, st)));
/** The first ring not played yet (or the last ring once the day is done). */
function nextStage(): Stage {
  const i = results.findIndex((r) => !r);
  return (i < 0 ? 2 : i) as Stage;
}
// dev only (the preview's views, dev/preview-views.js): ?stage=0|1|2 opens that ring
// of the day, showing its saved result if it has one, instead of the first unplayed ring
const devStage = import.meta.env.DEV && ["0", "1", "2"].includes(params.get("stage") ?? "") ? (Number(params.get("stage")) as Stage) : null;
let stage: Stage = carriedTest?.stage ?? devStage ?? nextStage();
let puzzle: Puzzle = rings[stage];
let practice = carriedTest?.practice ?? startRandom; // true once we've moved on to random days
const dayDone = () => results.every(Boolean);

/** One bright gold for everything quest-related: hint lines, borders, the quest's sample ring. */
const QUEST_GOLD = "#f5b700";
const COLOR = { ring: "#e4572e", good: "#2a9d8f", quest: QUEST_GOLD, friend: "#7b4fd6" };

preloadPopulation();

let locked: Result | null = results[stage];
let attempt = 0; // bumps on every reset so stale async work is ignored
/** Comparing today's rings with a friend's on the map (Friends › a friend › Show on map); see enterCompare. */
let comparing: {
  name: string;
  mine: (Result | null)[];
  theirs: (Result | null)[];
  puzzles: Puzzle[];
  active: Stage;
  /** what the game was showing, put back on the way out */
  saved: { stage: Stage; puzzle: Puzzle; quest: Quest | null; locked: Result | null; resultLayout: boolean };
} | null = null;
// The player picks one map for the day (asked when the day starts) and plays
// all three rings on it. Days played before there was a pick keep each ring's
// old fixed map (ring 1 Easy, ring 2 Standard, ring 3 Hard).
let dayMap: Difficulty | null = TUTORIAL ? "easy" : UNLIMITED ? (carriedTest?.map ?? null) : loadDayMap(day);
// After the landing screen, a returning player who picked today's map but hasn't played a ring
// yet gets the picker again (owner, 2026-11-29), today's pick pre-selected (markLastMap). Once a
// ring's played, the day stays on its map.
const todaysEarlierPick = LANDING && !TUTORIAL && !PRACTICE && !UNLIMITED && dayMap && results.every((r) => !r) ? dayMap : null;
if (todaysEarlierPick) dayMap = null;
const ringMap = (st: Stage): Difficulty => dayMap ?? results[st]?.map ?? (dayDone() ? STAGES[st].map : "standard");
let difficulty: Difficulty = ringMap(stage);

/**
 * Start zoomed out far enough to see the whole globe between the panels. On a
 * globe, zoom z draws Earth about 512·2^z/π px across.
 */
function wholeGlobeZoom(): number {
  // (never below 160 px: on very short screens, e.g. a phone in landscape, the
  // panels would otherwise leave no room at all and the zoom would be invalid)
  const room = Math.max(160, Math.min(innerWidth, innerHeight - 260)) * 0.92;
  return Math.max(0.6, Math.min(2.2, Math.log2((room * Math.PI) / 512)));
}

/** How big the ring's radius is drawn when a ring starts (main.ts zoomToRing): a ring, not a dot. */
const START_RING_PX = 28;

const map = new maplibregl.Map({
  container: "map",
  // (the landing: the satellite imagery from the first moment, so its globe's there at once)
  style: LANDING ? satelliteFirstStyle() : { version: 8, sources: {}, layers: [], projection: GLOBE },
  // (the South China Sea, just south of Hong Kong: zoomed in, there's a big city right there)
  center: carried?.camera.center ?? [114.3, 21.2],
  zoom: carried?.camera.zoom ?? wholeGlobeZoom(),
  // never smaller than the whole globe filling the screen (see the resize below)
  minZoom: wholeGlobeZoom(),
  attributionControl: false, // added bottom-left below, clear of the lock-in button
  dragRotate: false,
  pitchWithRotate: false,
  // play map motion (the globe's spin glide, short camera moves) even with
  // Reduce Motion on: it's how the game is played, and iPhones often have it on
  reduceMotion: false,
});
/** Settles once the landing screen has zoomed into the game (at once without one): the game's start waits for it. */
const landingDone: Promise<void> = LANDING
  ? runLanding(map, !firstVisit, () => {
      // where the game starts, in one move from the landing: the globe spins to Hong Kong (where
      // the game's globe starts, and the tutorial's ring is) while zooming in, all the way down to
      // the ring if there's one to play (the tutorial's, or a day whose map is picked)
      // (a returning player: the globe just keeps turning as it comes in, and rests wherever it gets
      // to; only the tutorial needs Hong Kong, its ring's there)
      const home: [number, number] = [114.3, 21.2];
      const ring = !locked && dayMap ? ringZoom() : null;
      return { center: TUTORIAL ? home : undefined, zoom: ring ?? wholeGlobeZoom() };
    }).then(() => {
      map.setMinZoom(wholeGlobeZoom()); // (the landing let it go below, for its small globe)
    })
  : Promise.resolve();
// (after the landing, the camera flies to the ring instead of jumping there)
let smoothFit = LANDING;

// a longer, softer glide after a flick, so spinning the globe feels smooth
map.dragPan.enable({ linearity: 0.22, deceleration: 1300, maxSpeed: 2400, easing: (t) => 1 - (1 - t) ** 3 });
map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-left");
// MapLibre opens the compact credits the first time any appear; start them
// collapsed to the ⓘ button instead (a tap still opens them)
{
  const collapseCredits = () => {
    const attrib = map.getContainer().querySelector(".maplibregl-ctrl-attrib.maplibregl-compact");
    if (!attrib) return;
    attrib.classList.remove("maplibregl-compact-show");
    map.off("styledata", collapseCredits);
    map.off("sourcedata", collapseCredits);
  };
  map.on("styledata", collapseCredits);
  map.on("sourcedata", collapseCredits);
}
map.touchZoomRotate.disableRotation();
map.keyboard.disableRotation();
addEventListener("resize", () => map.setMinZoom(wholeGlobeZoom()));

/**
 * A ring starting: ease in from the globe until the ring is clearly a ring
 * (START_RING_PX across its radius) in the middle, not a dot. Big rings are
 * already that big on the globe, so they barely move.
 */
function zoomToRing(duration = 1400) {
  if (locked) return;
  const zoom = ringZoom();
  if (zoom !== null) map.easeTo({ zoom, duration, essential: true });
}

/** The zoom that draws the ring START_RING_PX across where the map is now, or null if it's already that big. */
function ringZoom(): number | null {
  const c = map.getCenter();
  const a = map.project(c);
  const b = map.project([c.lng, Math.min(89, c.lat + puzzle.radiusKm / 111.32)]);
  const px = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(px > 0) || px >= START_RING_PX) return null;
  return Math.min(map.getMaxZoom(), map.getZoom() + Math.log2(START_RING_PX / px));
}

// Zooming out past the whole globe: the globe (and the ring on it) squeezes a
// little smaller, harder the further you push, then springs back with a small
// overshoot when you let go. Wheel / trackpad pinch and two-finger pinch.
{
  // (the glow in the space around the globe squeezes and springs back with it)
  const stretched = () => [map.getCanvas(), $("ring-overlay"), $("space-squeeze")];
  const MAX_SQUEEZE = 0.14; // at most 14% smaller
  const SPRING = "transform 560ms cubic-bezier(0.34, 1.56, 0.64, 1)"; // (overshoots, then settles)
  let squeeze = 0; // 0 … 1 (asymptotic)
  let letGo = 0;
  const atMin = () => map.getZoom() <= map.getMinZoom() + 0.02;
  const paint = (spring: boolean) => {
    for (const el of stretched()) {
      el.style.transformOrigin = "50% 50%";
      el.style.transition = spring ? SPRING : "none";
      el.style.transform = squeeze ? `scale(${1 - MAX_SQUEEZE * squeeze})` : "";
    }
  };
  const springBack = () => {
    if (!squeeze) return;
    squeeze = 0;
    paint(true);
  };
  /** Push further by `x` (≥ 0): each push gives less, like a rubber band. */
  const push = (x: number) => {
    squeeze += (1 - squeeze) * Math.min(1, x);
    paint(false);
  };

  const box = map.getCanvasContainer();
  box.addEventListener(
    "wheel",
    (e) => {
      if (e.deltaY <= 0 || !atMin()) return;
      push((e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) / (e.ctrlKey ? 120 : 700)); // (ctrl: a trackpad pinch, smaller deltas)
      clearTimeout(letGo);
      letGo = window.setTimeout(springBack, 160); // the wheel has no "let go": a pause is one
    },
    { passive: true },
  );

  // two fingers: from where the pinch hit the limit, how much closer they've come
  let pinchAtMin: number | null = null;
  const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  box.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches.length !== 2) return;
      const d = spread(e.touches);
      if (!atMin()) {
        pinchAtMin = null;
        return;
      }
      if (pinchAtMin === null || d > pinchAtMin) pinchAtMin = d;
      const x = 1 - d / pinchAtMin; // 0 … 1, how far past the limit
      squeeze = x / (x + 0.35); // (resists more the further you go)
      paint(false);
    },
    { passive: true },
  );
  const fingersUp = (e: TouchEvent) => {
    if (e.touches.length < 2) {
      pinchAtMin = null;
      springBack();
    }
  };
  box.addEventListener("touchend", fingersUp);
  box.addEventListener("touchcancel", fingersUp);
}
if (import.meta.env.DEV) (window as unknown as { __map: maplibregl.Map }).__map = map; // for debugging
prefetchStyles();
// (the first style is a full load; gameLayers is defined below)
// (the landing screen's globe is the satellite map: the day's own map follows once it's in, landingIn)
queueMicrotask(() => applyMapStyle(map, LANDING ? "easy" : difficulty, LANG, gameLayers, false));

/** "an 8 km ring", "an 80 km ring", "an 11 km ring", otherwise "a …". */
const article = (n: number) => (String(n).startsWith("8") || n === 11 || n === 18 ? "an" : "a");

/** Shrink an element's font until its text fits on one line (down to `minPx`). */
/** The player's text size (Settings): 1 is the default. */
function textScale(): number {
  return Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ts")) || 1;
}

function fitOneLine(el: HTMLElement, maxPx: number, minPx = 11) {
  el.style.fontSize = `${maxPx}px`;
  for (let px = maxPx; px > minPx && el.scrollWidth > el.clientWidth; px -= 0.5) el.style.fontSize = `${px - 0.5}px`;
}

// the question line: 17px on wide screens (two lines of 20px in the results column), 15px on phones (shrinks further to fit)
const fitChallenge = () =>
  fitOneLine(
    $("challenge-line"),
    (matchMedia("(min-width: 800px)").matches ? (document.body.classList.contains("showing-result") ? 20 : 17) : 15) * textScale(),
  );

let quest: Quest | null = questOf(puzzle);
/** The rings' centre dots on the map (see setCenters): mine, the answer, the quest's gold ring. */
let centerPoints: { kind: CenterKind; at: LngLat }[] = [];

const QUEST_TEXT = {
  equator: "questEquator",
  landlocked: "questLandlocked",
  islandsOnly: "questIslands",
  twoContinents: "questTwoContinents",
  west: "questWest",
  east: "questEast",
  northOfCancer: "questNorthOfCancer",
  southOfCapricorn: "questSouthOfCapricorn",
  tropics: "questTropics",
  centreAtSea: "questCentreAtSea",
  primeMeridian: "questPrimeMeridian",
} as const;

const countryName = (id: string) => {
  const c = COUNTRIES.find((c) => c.id === id);
  return c ? c[LANG] : id;
};

const cityOf = (id: string) => CITIES.find((c) => c.id === id);

/** A height in the player's units: "2,000 m", or "6,562 ft" with imperial units (labels only, like dist). */
const heights = (m: number) => ({ h: IMPERIAL ? `${fmt(Math.round(m * 3.28084))}\u00a0${t("unitFt")}` : `${fmt(m)}\u00a0${t("unitM")}` });

function questText(q: Quest): string {
  if (q.kind === "continent") return t("questContinent", { continent: t(q.continent) });
  if (q.kind === "country") return t("questCountry", { country: countryName(q.country) });
  if (q.kind === "nearCity") return t("questNearCity", { city: cityOf(q.city)?.[LANG] ?? q.city, km: dist(q.km) });
  if (q.kind === "high") return t("questHigh", heights(q.m));
  if (q.kind === "touchSea") return t("questTouchSea", { sea: SEAS.find((x) => x.id === q.sea)?.[LANG] ?? q.sea });
  if (q.kind === "northOf") return t("questNorthOf", { lat: q.lat });
  if (q.kind === "southOf") return t("questSouthOf", { lat: -q.lat });
  return t(QUEST_TEXT[q.kind]);
}

/**
 * Quest hints on the map, on every ring's map (quests count, so they're
 * shown): the equator / tropics / meridians, and continent or country
 * borders as outlines. No shading of where the continents or islands are.
 */
const showHints = () => true;

/** Quests about a line of latitude or longitude: their lines show on every map. */
const LINE_QUESTS = new Set<Quest["kind"]>(["equator", "northOfCancer", "southOfCapricorn", "tropics", "west", "east", "primeMeridian", "northOf", "southOf"]);

/**
 * Hints about *places* (continent borders, country outlines, the circle round
 * a city, flying to a sea): not on the Hard map until the ring is locked in.
 * Finding the place is part of Hard. Latitude / longitude lines always show.
 */
const showPlaceHints = () => difficulty !== "hard" || !!locked || !!comparing;

/** A labelled line all the way round the globe: a parallel (lat) or a meridian (lng). */
function parallel(lat: number, name: string) {
  return { type: "Feature" as const, properties: { name }, geometry: { type: "LineString" as const, coordinates: [[-180, lat], [0, lat], [180, lat]] } };
}
function meridian(lng: number, name: string) {
  const coordinates: number[][] = [];
  for (let lat = -85; lat <= 85; lat += 5) coordinates.push([lng, lat]);
  return { type: "Feature" as const, properties: { name }, geometry: { type: "LineString" as const, coordinates } };
}

/** Where two continents meet on land (scripts/build_continent_borders.py), for continent quests. */
type BorderFC = {
  type: "FeatureCollection";
  features: { type: "Feature"; properties: { a?: string; b?: string; name?: string; first?: string; second?: string; orient?: string }; geometry: { type: string; coordinates: number[] | number[][] } }[];
};

/**
 * Labels beside the quest's lines saying which side is which: "← Western
 * Hemisphere | Eastern Hemisphere →" beside the meridians, and the continent
 * on each side of a continent border.
 */
type SideFC = { type: "FeatureCollection"; features: { type: "Feature"; properties: { text: string; anchor: string; offset: [number, number] }; geometry: { type: "Point"; coordinates: [number, number] } }[] };
let sidesData: SideFC = { type: "FeatureCollection", features: [] };
function sidePair(at: [number, number], first: string, second: string, orient: "ns" | "ew"): SideFC["features"] {
  const pt = (text: string, anchor: string, offset: [number, number]) => ({ type: "Feature" as const, properties: { text, anchor, offset }, geometry: { type: "Point" as const, coordinates: at } });
  return orient === "ns"
    ? [pt(`← ${first}`, "right", [-0.6, 0]), pt(`${second} →`, "left", [0.6, 0])]
    : [pt(`↑ ${first}`, "bottom", [0, -0.5]), pt(`↓ ${second}`, "top", [0, 0.5])];
}
/**
 * The hemisphere labels: at most one pair per meridian (0° and 180°), at the
 * point on the line nearest the lower middle of the screen, and only where that
 * point is on the near side of the globe and on screen. The pair goes on
 * whichever sides east and west really are on screen (the globe can be seen
 * tilted or from over a pole), and the arrows point that way.
 */
function hemisphereSides(): SideFC["features"] {
  const out: SideFC["features"] = [];
  const c = map.getCenter();
  const { clientWidth: w, clientHeight: h } = map.getContainer();
  const top = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--challenge-bottom")) || 120;
  // aim below the middle, so the labels don't sit on the ring or its centre dot
  const mid = { x: w / 2, y: top + (h - top) * 0.7 };
  const rad = Math.PI / 180;
  const angle = (lng: number, lat: number) =>
    Math.acos(Math.min(1, Math.sin(lat * rad) * Math.sin(c.lat * rad) + Math.cos(lat * rad) * Math.cos(c.lat * rad) * Math.cos((lng - c.lng) * rad))) / rad;
  // 8 arrows, by the screen direction they point (0 = right, then clockwise as y grows down)
  const ARROWS = ["→", "↘", "↓", "↙", "←", "↖", "↑", "↗"];
  for (const m of [0, 180]) {
    let best: { lat: number; d: number; x: number; y: number } | null = null;
    for (let lat = -80; lat <= 80; lat += 1) {
      if (angle(m, lat) > 65) continue; // round the back of the globe, or close to its rim
      const p = map.project([m, lat]);
      // (room for a label on either side, and clear of the challenge card and the bottom buttons)
      if (p.x < 90 || p.x > w - 90 || p.y < top + 30 || p.y > h - 60) continue;
      const d = Math.hypot(p.x - mid.x, p.y - mid.y);
      if (!best || d < best.d) best = { lat, d, x: p.x, y: p.y };
    }
    if (!best) continue;
    // which way is east, on screen, at that point
    const e = map.project([m + 0.5, best.lat]);
    const len = Math.hypot(e.x - best.x, e.y - best.y) || 1;
    const dx = (e.x - best.x) / len;
    const dy = (e.y - best.y) / len;
    const side = (sx: number, sy: number, name: string) => {
      const arrow = ARROWS[(Math.round(Math.atan2(sy, sx) / (Math.PI / 4)) + 8) % 8];
      const horizontal = Math.abs(sx) >= Math.abs(sy);
      const anchor = horizontal ? (sx > 0 ? "left" : "right") : sy > 0 ? "top" : "bottom";
      // the arrow on the outside: "← West", "East →", "↑ North-ish" above, below with the arrow after
      const text = horizontal ? (sx > 0 ? `${name} ${arrow}` : `${arrow} ${name}`) : sy > 0 ? `${name} ${arrow}` : `${arrow} ${name}`;
      out.push({
        type: "Feature",
        properties: { text, anchor, offset: [sx * 0.7, sy * 0.7] },
        geometry: { type: "Point", coordinates: [m, best!.lat] },
      });
    };
    // east of 0° is the Eastern Hemisphere; east of 180° is the Western one
    side(dx, dy, t(m === 0 ? "hemiEast" : "hemiWest"));
    side(-dx, -dy, t(m === 0 ? "hemiWest" : "hemiEast"));
  }
  return out;
}
/** Hemisphere quests: the labels follow the camera (one redraw per frame at most). */
let hemiSidesOn = false;
let hemiFrame = 0;
map.on("move", () => {
  if (!hemiSidesOn || hemiFrame) return;
  hemiFrame = requestAnimationFrame(() => {
    hemiFrame = 0;
    if (hemiSidesOn) setSides(hemisphereSides());
  });
});
function setSides(features: SideFC["features"]) {
  sidesData = { type: "FeatureCollection", features };
  (map.getSource("quest-sides") as maplibregl.GeoJSONSource | undefined)?.setData(sidesData);
}
let bordersGeo: Promise<BorderFC> | null = null;
let borderLines: BorderFC["features"] = [];

/** Map lines that go with the day's quest (equator, tropics, meridians, continent borders). */
function questLines() {
  return { type: "FeatureCollection" as const, features: [...parallelLines().features, ...borderLines] };
}

function parallelLines() {
  const lines = !showHints() || !quest
    ? []
    : quest.kind === "equator"
      ? [parallel(0, t("equator"))]
      : quest.kind === "northOfCancer"
        ? [parallel(TROPIC_LAT, t("tropicCancer"))]
        : quest.kind === "southOfCapricorn"
          ? [parallel(-TROPIC_LAT, t("tropicCapricorn"))]
          : quest.kind === "tropics"
            ? [parallel(TROPIC_LAT, t("tropicCancer")), parallel(-TROPIC_LAT, t("tropicCapricorn"))]
            : quest.kind === "west" || quest.kind === "east"
              ? [meridian(0, t("primeMeridian")), meridian(180, t("antimeridian"))]
              : quest.kind === "primeMeridian"
                ? [meridian(0, t("primeMeridian"))]
                : quest.kind === "northOf"
                  ? [parallel(quest.lat, t("latN", { lat: quest.lat }))]
                  : quest.kind === "southOf"
                    ? [parallel(quest.lat, t("latS", { lat: -quest.lat }))]
                    : [];
  return { type: "FeatureCollection" as const, features: lines };
}

type AreaFC = { type: "FeatureCollection"; features: { type: "Feature"; properties: { continent: string; island: boolean }; geometry: object }[] };
const NO_AREAS: AreaFC = { type: "FeatureCollection", features: [] };
let areasData: AreaFC = NO_AREAS;

/** Whether the current quest's hint draws an outlined area (a country, or the circle round a city). */
function questAreaFilter(): ((f: AreaFC["features"][number]) => boolean) | null {
  if (!showHints() || !showPlaceHints() || !quest) return null;
  if (quest.kind === "nearCity") return () => true;
  if (quest.kind === "country") return () => true;
  // continent quests: just the lines where continents meet (see refreshHints)
  // islands-only: no shading of where the big continents are
  return null;
}

/** Shaded relief: always on the Standard and Hard maps; on the satellite map only for height quests. */
const showRelief = () => difficulty !== "easy" || (showHints() && quest?.kind === "high");

/** Redraw the quest hints for the current quest, difficulty and lock state. */
function refreshHints() {
  if (map.getLayer("quest-hillshade")) map.setLayoutProperty("quest-hillshade", "visibility", showRelief() ? "visible" : "none");
  syncQuestGo();
  const myQuest = quest;
  borderLines = [];
  hemiSidesOn = !!(showHints() && quest && (quest.kind === "west" || quest.kind === "east"));
  setSides(hemiSidesOn ? hemisphereSides() : []);
  if (showHints() && showPlaceHints() && quest && (quest.kind === "continent" || quest.kind === "twoContinents")) {
    const only = quest.kind === "continent" ? quest.continent : null;
    bordersGeo ??= fetch(`${import.meta.env.BASE_URL}hints/continent-borders.geojson`).then((r) => r.json() as Promise<BorderFC>);
    bordersGeo
      .then((fc) => {
        if (quest !== myQuest) return;
        const touches = (a?: string, b?: string) => !only || a === only || b === only;
        // the lines (unlabelled: the names go on each side of them instead)
        borderLines = fc.features.filter((f) => f.geometry.type === "LineString" && touches(f.properties.a, f.properties.b));
        (map.getSource("quest-lines") as maplibregl.GeoJSONSource | undefined)?.setData(questLines());
        setSides(
          fc.features
            .filter((f) => f.geometry.type === "Point" && touches(f.properties.first, f.properties.second))
            .flatMap((f) => sidePair(f.geometry.coordinates as [number, number], t(f.properties.first as Continent), t(f.properties.second as Continent), f.properties.orient as "ns" | "ew")),
        );
      })
      .catch(() => {
        bordersGeo = null; // a hint is optional; try again next time
      });
  }
  (map.getSource("quest-lines") as maplibregl.GeoJSONSource | undefined)?.setData(questLines());
  const keep = questAreaFilter();
  const apply = (fc: AreaFC) => {
    areasData = fc;
    (map.getSource("quest-areas") as maplibregl.GeoJSONSource | undefined)?.setData(fc);
  };
  if (!keep || !quest) return apply(NO_AREAS);
  if (quest.kind === "nearCity") {
    // the area the ring's centre must stay in: a circle around the city
    const c = cityOf(quest.city);
    if (!c) return apply(NO_AREAS);
    return apply({
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: { continent: "country", island: false }, geometry: { type: "Polygon", coordinates: [circleRing(c, quest.km)] } }],
    });
  }
  if (quest.kind === "country") {
    fetch(`${import.meta.env.BASE_URL}hints/countries/${quest.country}.geojson`)
      .then((r) => r.json() as Promise<AreaFC>)
      .then((fc) => {
        if (quest === myQuest && questAreaFilter()) apply(fc);
      })
      .catch(() => {}); // a hint is optional
    return;
  }
  apply(NO_AREAS);
}

/**
 * Tap the quest: while placing, fly to what it's about (the country,
 * continent, city circle, line or meridian, the nearest continent border, or
 * the nearest place that suits it); after lock-in, to the gold ring that does
 * it, if there is one.
 */
function questFocus(): maplibregl.LngLatBounds | null {
  if (!quest) return null;
  const here = map.getCenter().wrap();
  const around = (lng: number, lat: number, km: number) => boundsOf([{ center: { lng, lat }, radiusKm: km }]);
  const gold = locked && !comparing ? centerPoints.find((p) => p.kind === "quest") : undefined;
  if (gold) return boundsOf([{ center: gold.at, radiusKm: puzzle.radiusKm * 1.6 }]);
  if (!showPlaceHints() && !LINE_QUESTS.has(quest.kind)) return null; // Hard: no flying to the place
  switch (quest.kind) {
    case "continent": {
      const [w, s, e, n] = CONTINENT_VIEW[quest.continent];
      return new maplibregl.LngLatBounds([w, s], [e, n]);
    }
    case "country": {
      // the country's biggest piece (so islands far away don't zoom the map right out)
      const polys = areasData.features.flatMap((f) => {
        const g = f.geometry as { type: string; coordinates: number[][][] | number[][][][] };
        return g.type === "Polygon" ? [g.coordinates as number[][][]] : (g.coordinates as number[][][][]);
      });
      const biggest = polys.sort((a, b) => b[0].length - a[0].length)[0];
      if (biggest) {
        const b = new maplibregl.LngLatBounds();
        for (const [lng, lat] of biggest[0]) b.extend([lng, lat]);
        return b;
      }
      break;
    }
    case "nearCity": {
      const c = cityOf(quest.city);
      if (c) return boundsOf([{ center: c, radiusKm: quest.km * 1.15 }]);
      break;
    }
    case "touchSea": {
      const id = quest.sea;
      const sea = SEAS.find((x) => x.id === id);
      if (sea) return new maplibregl.LngLatBounds([sea.view[0], sea.view[1]], [sea.view[2], sea.view[3]]);
      break;
    }
    case "northOf":
    case "southOf":
      return around(here.lng, quest.lat, 1800);
    case "primeMeridian":
      return around(0, Math.max(-50, Math.min(55, here.lat)), 1500);
    case "equator":
      return around(here.lng, 0, 2200);
    case "northOfCancer":
      return around(here.lng, TROPIC_LAT, 2200);
    case "southOfCapricorn":
      return around(here.lng, -TROPIC_LAT, 2200);
    case "tropics":
      return around(here.lng, 0, 3000);
    case "west":
    case "east": {
      // the nearer of the two meridians that split the hemispheres
      const m = Math.abs(here.lng) < 90 ? 0 : here.lng > 0 ? 180 : -180;
      return around(m, Math.max(-50, Math.min(50, here.lat)), 2200);
    }
    case "landlocked":
    case "islandsOnly":
    case "high":
    case "centreAtSea":
      // no zooming help for these: finding the place is the quest
      return null;
    case "twoContinents": {
      // the continent border nearest the map's centre
      let best: { b: maplibregl.LngLatBounds; d: number } | null = null;
      for (const f of borderLines) {
        const coords = (f.geometry as unknown as { coordinates: [number, number][] }).coordinates;
        const d = Math.min(...coords.map(([lng, lat]) => haversineKm(here, { lng, lat })));
        if (!best || d < best.d) {
          const b = new maplibregl.LngLatBounds();
          for (const p of coords) b.extend(p);
          best = { b, d };
        }
      }
      if (best) {
        const c = best.b.getCenter();
        return around(c.lng, c.lat, 600);
      }
      break;
    }
  }
  return null;
}

/** Quests where finding the place is the point: no "Show on map" while placing. */
const NO_ZOOM = new Set<Quest["kind"]>(["landlocked", "islandsOnly", "high", "centreAtSea"]);

/** Only quests that have somewhere to show look tappable ("Show on map ›"). */
function syncQuestGo() {
  const can =
    !!quest && ((!comparing && centerPoints.some((p) => p.kind === "quest")) || (!NO_ZOOM.has(quest.kind) && (showPlaceHints() || LINE_QUESTS.has(quest.kind))));
  $("quest").classList.toggle("can-go", can);
  if (can) $("quest").setAttribute("role", "button");
  else $("quest").removeAttribute("role");
  $("quest").tabIndex = can ? 0 : -1;
}

function goToQuest() {
  const b = questFocus();
  if (!b) return;
  const pad = locked ? padding() : { top: $("challenge").getBoundingClientRect().bottom + 20, bottom: 130, left: 30, right: 30 };
  map.fitBounds(b, { padding: pad, duration: 1400, maxZoom: locked ? 13 : 8 });
}
$("quest").addEventListener("click", goToQuest);

// while placing: back out to most of the globe (a little closer than the
// whole thing, so the edges just run off the screen); the ring stays put
$("globe-btn").addEventListener("click", () =>
  map.easeTo({ zoom: Math.min(map.getZoom(), wholeGlobeZoom() + 0.45), duration: 900 }),
);

// ---- the challenge card collapses to its one line (a big ring can sit under it) ----
function setChallengeCollapsed(collapsed: boolean) {
  const card = $("challenge");
  if (card.classList.contains("collapsed") === collapsed) return;
  card.classList.toggle("collapsed", collapsed);
  const btn = $("challenge-toggle");
  btn.setAttribute("aria-expanded", String(!collapsed));
  btn.setAttribute("aria-label", t(collapsed ? "showChallenge" : "hideChallenge"));
  fitChallenge();
}
$("challenge-toggle").addEventListener("click", (e) => {
  e.stopPropagation();
  setChallengeCollapsed(!$("challenge").classList.contains("collapsed"));
});
// collapsed, the whole card is the way back
$("challenge").addEventListener("click", () => {
  if ($("challenge").classList.contains("collapsed")) setChallengeCollapsed(false);
});
// the "★ Closest that does the quest" line in the results goes there too
$("quest-answer").addEventListener("click", () => {
  if (centerPoints.some((p) => p.kind === "quest")) goToQuest();
});
$("quest").addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    goToQuest();
  }
});

/** The quest box shows its rule until the player has played this many quest rings (two days' rings 2 and 3). */
const QUEST_RULE_UNTIL = 4;
const questRingsPlayed = () => loadAllDays().reduce((n, d) => n + d.rings.filter((r, i) => i > 0 && r).length, 0);

function renderQuest() {
  refreshHints();
  syncQuestGo();
  $("quest").hidden = !quest; // ring 1 has no quest
  $("challenge").classList.toggle("has-quest", !!quest);
  if (!quest) setChallengeCollapsed(false); // (nothing to hide: no toggle)
  if (quest)
    $("quest-text").replaceChildren(
      Object.assign(document.createElement("span"), { className: "quest-do", textContent: questText(quest) }),
      // what a missed quest scores: only while the player's new (How to play keeps it)
      ...(questRingsPlayed() < QUEST_RULE_UNTIL
        ? [
            Object.assign(document.createElement("span"), {
              className: "quest-rule",
              textContent: t("questRule", { pass: PASS_SCORE, half: fmtPoints(STAGES[stage].max * PASS_SHARE) }),
            }),
          ]
        : []),
    );
}

function renderPuzzle() {
  $("puzzle-num").textContent = TUTORIAL ? t("tutorialTag") : practice ? t("practiceTag") : `#${day}${UNLIMITED ? t("testTag") : ""}`;
  // the ring number badge: "2/3", read out as "Ring 2 of 3"
  $("ring-no-n").textContent = String(stage + 1);
  $("ring-no").setAttribute("aria-label", t("ringLabel", { n: stage + 1 }));
  $("challenge-line").innerHTML = t("challengeLine", {
    target: people(puzzle.target),
    radius: dist(puzzle.radiusKm),
    article: article(distNum(puzzle.radiusKm)),
  });
  fitChallenge();
  renderQuest();
}
renderPuzzle();
addEventListener("resize", fitChallenge);
document.fonts?.ready.then(fitChallenge);

if (UNLIMITED && !TUTORIAL) {
  $("again-btn").hidden = false;
  $("new-btn").hidden = false;
  $("next-info").hidden = true;
}
if (PRACTICE) {
  // the "Practice ✕" pill says it's practice (and leaves it), so no "· practice" tag
  $("today-btn").hidden = false;
  $("puzzle-num").hidden = true;
  $("stats-practice").hidden = true;
  // (?practice&day=<today>: today's rings again, from "Other maps" on the results)
  const replay = dayParam === todaysNumber();
  $("pick-title").textContent = t(replay ? "pickMapReplay" : "pickMapPractice");
  $("pick-sub").textContent = t(replay ? "pickMapReplaySub" : "pickMapPracticeSub");
}

// ---- map layers ----
type Feature = { type: "Feature"; properties: object; geometry: { type: "Polygon"; coordinates: [number, number][][] } };
const EMPTY = { type: "FeatureCollection" as const, features: [] };

function circleFeature(center: LngLat, radiusKm: number): Feature {
  return {
    type: "Feature",
    properties: {},
    geometry: { type: "Polygon", coordinates: [circleRing(center, Math.max(radiusKm, 0.001))] },
  };
}

function setData(source: string, data: Feature | typeof EMPTY) {
  if (source === "answer") answerData = data;
  if (source === "quest-answer") questAnswerData = data;
  if (source === "ring") ringData = data;
  (map.getSource(source) as maplibregl.GeoJSONSource | undefined)?.setData(data);
}

/**
 * While placing, the ring is an SVG overlay redrawn synchronously on every
 * camera move (a GeoJSON layer updates a frame or two late, so it visibly
 * trails the centre dot when panning on a phone). Once locked in, the ring
 * becomes a normal map layer.
 */
const overlay = document.getElementById("ring-overlay") as unknown as SVGSVGElement;
const overlayPath = document.getElementById("ring-overlay-path") as unknown as SVGPathElement;

const overlayExtras = [$("ring-trace"), $("ring-spin")];
/** While locking in, the ring stays where it was locked (the map glides to frame it). */
let lockingAt: LngLat | null = null;

/**
 * Whether the globe hides this point (it's round the back). The overlay is
 * flat on top of the map, so without this a locked ring would show through
 * the planet while you spin it. Public API only: the point's pixel, read back,
 * is the near side of the globe there; if that's somewhere else, the point is
 * behind it.
 */
function hiddenOnGlobe(lng: number, lat: number, at: { x: number; y: number }, toleranceKm: number) {
  const front = map.unproject([at.x, at.y]);
  return haversineKm({ lng: front.lng, lat: front.lat }, { lng, lat }) > toleranceKm;
}

function drawOverlay() {
  const c = lockingAt ?? (locked ? { lng: locked.lng, lat: locked.lat } : map.getCenter());
  // start the path at the top of the ring, so the trace and the glow go round from twelve o'clock
  const ring = circleRing({ lng: c.lng, lat: c.lat }, puzzle.radiusKm, 96);
  const tolerance = 1 + puzzle.radiusKm * 0.02;
  const pts = ring.map(([lng, lat]) => {
    const at = map.project([lng, lat]);
    return { x: at.x, y: at.y, hidden: hiddenOnGlobe(lng, lat, at, tolerance) };
  });
  const xy = (p: { x: number; y: number }) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  let d: string;
  if (!pts.some((p) => p.hidden)) d = `M${pts.map(xy).join("L")}Z`;
  else {
    // only the stretches on the near side of the globe; they end at the horizon
    const start = pts.findIndex((p, i) => p.hidden && !pts[(i + 1) % pts.length].hidden); // (start just after a hidden run)
    d = "";
    let pen = false;
    for (let k = 1; k <= pts.length; k++) {
      const p = pts[(start + k) % pts.length];
      if (p.hidden) pen = false;
      else {
        d += `${pen ? "L" : "M"}${xy(p)}`;
        pen = true;
      }
    }
  }
  overlayPath.setAttribute("d", d);
  for (const el of overlayExtras) el.setAttribute("d", d);
  syncZoomHint();
}

/**
 * Zoomed out, the ring is a few pixels across (just the centre dot): say
 * "Zoom in to see your 20 km ring", and Lock in waits until it's visible, so
 * nobody spends their one try on a ring they never saw.
 */
const MIN_RING_PX = 14; // the ring's radius on screen
let ringTooSmall = false;
function syncZoomHint() {
  const placing = !locked && !lockingAt;
  let small = false;
  if (placing) {
    const c = map.getCenter();
    const a = map.project(c);
    const b = map.project([c.lng, Math.min(89, c.lat + puzzle.radiusKm / 111.32)]);
    small = Math.hypot(b.x - a.x, b.y - a.y) < MIN_RING_PX;
  }
  if (small === ringTooSmall && $("zoom-hint").hidden === !small) return;
  ringTooSmall = small;
  $("zoom-hint").hidden = !small;
  if (small) $("zoom-hint").textContent = t("zoomHint", { r: dist(puzzle.radiusKm) });
  if (TUTORIAL) tutorialRingSize(small);
  const btn = $("lock-btn"); // (drawOverlay can run before lockBtn below is set)
  btn.classList.toggle("need-zoom", small);
  if (small) btn.setAttribute("aria-disabled", "true");
  else btn.removeAttribute("aria-disabled");
}

/** Map gestures on / off (off while the lock-in animation plays). */
function setInteractive(on: boolean) {
  for (const h of [map.dragPan, map.scrollZoom, map.boxZoom, map.doubleClickZoom, map.keyboard, map.touchZoomRotate]) {
    if (on) h.enable();
    else h.disable();
  }
  if (on) map.touchZoomRotate.disableRotation();
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * The lock-in moment: glide to frame the ring, trace a bright line round it,
 * keep a glow circling while the count (or the quest check) is still loading,
 * then "ding" (a pulse, a soft chime, a buzz) before the answer is revealed.
 */
async function lockAnimation(center: LngLat, ready: Promise<unknown>) {
  const ov = overlay as unknown as HTMLElement;
  lockingAt = center;
  setInteractive(false);
  ov.classList.remove("tracing", "waiting", "ding");
  // only the centre shows at first: the ring is drawn by the trace
  ov.classList.add("locking");
  let isReady = false;
  ready.then(
    () => (isReady = true),
    () => (isReady = true),
  );

  // 1. centre the ring and frame it
  const pad = { top: $("challenge").getBoundingClientRect().bottom + 24, bottom: 140, left: 32, right: 32 };
  const cam = map.cameraForBounds(boundsOf([{ center, radiusKm: puzzle.radiusKm * 1.15 }]), { padding: pad });
  const zoom = cam?.zoom ?? map.getZoom();
  map.easeTo({ center: [center.lng, center.lat], zoom, duration: 850, easing: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2) });
  await sleep(850);
  drawOverlay();

  // 2. a line traces round the ring
  void ov.getBoundingClientRect(); // restart the CSS animations
  ov.classList.add("tracing");
  await sleep(1000);

  // 3. still counting? a glow keeps going round until it's ready
  if (!isReady) {
    ov.classList.add("waiting");
    await ready.catch(() => {});
    ov.classList.remove("waiting");
  }

  // 4. the ring closes: ding, and it fills in
  ov.classList.add("ding");
  chime();
  buzz(35);
  await sleep(420);
}

/** Forget any lock-in animation (a new ring, or a retry). */
function clearLockAnimation() {
  lockingAt = null;
  (overlay as unknown as HTMLElement).classList.remove("locking", "tracing", "waiting", "ding", "settled");
  setInteractive(true);
}

/** A soft two-note chime (Web Audio; made on the lock-in tap so phones allow it). */
let audio: AudioContext | null = null;
function primeAudio() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
  } catch {
    audio = null; // no sound, no problem
  }
}
function chime() {
  if (!audio) return;
  const now = audio.currentTime;
  for (const [freq, delay, level] of [
    [1318.5, 0, 0.09], // E6
    [1975.5, 0.09, 0.06], // B6
  ] as const) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, now + delay);
    gain.gain.linearRampToValueAtTime(level, now + delay + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.9);
    osc.connect(gain).connect(audio.destination);
    osc.start(now + delay);
    osc.stop(now + delay + 1);
  }
}

/**
 * The player's ring is always the screen overlay (redrawn on every camera
 * move): while placing it's the plain ring; once locked it keeps the glowing
 * traced line and fill from the lock-in animation (.settled), so nothing
 * swaps or flashes when the answer appears.
 */
function updateRing() {
  overlay.style.display = "";
  (overlay as unknown as HTMLElement).classList.toggle("settled", !!locked);
  setData("ring", EMPTY);
  drawOverlay();
}

let answerData: Feature | typeof EMPTY = EMPTY;
let questAnswerData: Feature | typeof EMPTY = EMPTY; // a sample ring that does the quest
let ringData: Feature | typeof EMPTY = EMPTY;
/**
 * Comparing today's rings with a friend's (Friends › a friend › Show on map):
 * every ring both of you placed today, yours orange and theirs purple, each
 * with a named centre. The ring you're looking at is drawn full strength.
 */
type CompareRing = { who: "me" | "friend"; name: string; stage: Stage; at: LngLat; radiusKm: number };
let friendData: { type: "FeatureCollection"; features: object[] } = EMPTY;
function setCompareRings(list: CompareRing[], active: Stage) {
  friendData = {
    type: "FeatureCollection",
    features: list.flatMap((r) => {
      // (the ring you're on says whose it is; the others just their number, so the globe isn't crowded)
      const on = r.stage === active;
      const props = { who: r.who, active: on, label: on ? t("compareMapLabel", { name: r.name, n: r.stage + 1 }) : String(r.stage + 1) };
      return [
        { ...circleFeature(r.at, r.radiusKm), properties: props },
        { type: "Feature", properties: props, geometry: { type: "Point", coordinates: [r.at.lng, r.at.lat] } },
      ];
    }),
  };
  (map.getSource("friend") as maplibregl.GeoJSONSource | undefined)?.setData(friendData as Parameters<maplibregl.GeoJSONSource["setData"]>[0]);
}
type PointFC = { type: "FeatureCollection"; features: { type: "Feature"; properties: { kind: string }; geometry: { type: "Point"; coordinates: [number, number] } }[] };
let centerData: PointFC = { type: "FeatureCollection", features: [] };

/** Centre dots for the locked-in ring, the answer ring and the quest's sample ring. */
type CenterKind = "mine" | "answer" | "quest";
function setCenters(points: { kind: CenterKind; at: LngLat }[]) {
  centerPoints = points;
  syncQuestGo();
  centerData = {
    type: "FeatureCollection",
    features: points.map((p) => ({
      type: "Feature",
      properties: { kind: p.kind },
      geometry: { type: "Point", coordinates: [p.at.lng, p.at.lat] },
    })),
  };
  (map.getSource("centers") as maplibregl.GeoJSONSource | undefined)?.setData(centerData);
}

// Our ring layers live on top of whichever base style is active. Every style
// switch carries them across (see swapStyle in difficulty.ts) with their
// current data; style.load adds them if a full reload dropped them.
const gameLayers: GameLayers = () => ({
  sources: {
    ring: { type: "geojson", data: ringData },
    answer: { type: "geojson", data: answerData },
    "quest-answer": { type: "geojson", data: questAnswerData },
    "quest-lines": { type: "geojson", data: questLines() },
    "quest-areas": { type: "geojson", data: areasData },
    "quest-sides": { type: "geojson", data: sidesData },
    // height quests: shaded relief from the same elevation tiles the quest is judged on
    "quest-dem": {
      type: "raster-dem",
      tiles: [ELEVATION_TILES],
      encoding: "terrarium",
      tileSize: 256,
      maxzoom: 12,
      attribution: "Elevation: Mapzen Terrain Tiles",
    },
    centers: { type: "geojson", data: centerData },
    friend: { type: "geojson", data: friendData },
  },
  layers: [
    {
      id: "quest-hillshade",
      type: "hillshade",
      source: "quest-dem",
      layout: { visibility: showRelief() ? "visible" : "none" },
      paint: {
        "hillshade-exaggeration": 0.55,
        "hillshade-shadow-color": "#4a3b2a",
        "hillshade-highlight-color": "#ffffff",
        "hillshade-accent-color": "#6b5330",
      },
    },
    {
      id: "quest-area-fill",
      type: "fill",
      source: "quest-areas",
      // outlines only: the borders a quest needs, not shaded areas
      paint: { "fill-color": QUEST_GOLD, "fill-opacity": 0 },
    },
    {
      id: "quest-area-line",
      type: "line",
      source: "quest-areas",
      paint: { "line-color": QUEST_GOLD, "line-width": 2, "line-opacity": 0.95 },
    },
    { id: "ring-fill", type: "fill", source: "ring", paint: { "fill-color": COLOR.ring, "fill-opacity": 0.12 } },
    {
      id: "answer-line",
      type: "line",
      source: "answer",
      paint: { "line-color": COLOR.good, "line-width": 3, "line-dasharray": [2, 1.5] },
    },
    { id: "quest-answer-fill", type: "fill", source: "quest-answer", paint: { "fill-color": COLOR.quest, "fill-opacity": 0.13 } },
    {
      id: "quest-answer-line",
      type: "line",
      source: "quest-answer",
      paint: { "line-color": COLOR.quest, "line-width": 3, "line-dasharray": [1, 1.2] },
    },
    { id: "ring-line", type: "line", source: "ring", paint: { "line-color": COLOR.ring, "line-width": 3 } },
    // the equator, drawn when today's side quest is to cross it
    {
      id: "quest-line",
      type: "line",
      source: "quest-lines",
      paint: { "line-color": QUEST_GOLD, "line-width": 2.5, "line-dasharray": [4, 3] },
    },
    {
      id: "quest-line-label",
      type: "symbol",
      source: "quest-lines",
      layout: {
        "symbol-placement": "line",
        "symbol-spacing": 400,
        "text-field": ["get", "name"],
        "text-font": ["Noto Sans Regular"],
        "text-size": 12,
        "text-offset": [0, -0.8],
      },
      // labels in a deeper shade of the quest gold, so they read on light and satellite maps
      paint: { "text-color": "#8a6400", "text-halo-color": "rgba(255,255,255,0.95)", "text-halo-width": 1.6 },
    },
    {
      id: "quest-side-label",
      type: "symbol",
      source: "quest-sides",
      layout: {
        "text-field": ["get", "text"],
        "text-font": ["Noto Sans Bold"],
        "text-size": 12,
        "text-anchor": ["get", "anchor"] as unknown as maplibregl.DataDrivenPropertyValueSpecification<"right">,
        "text-offset": ["get", "offset"] as unknown as maplibregl.DataDrivenPropertyValueSpecification<[number, number]>,
      },
      paint: { "text-color": "#8a6400", "text-halo-color": "rgba(255,255,255,0.95)", "text-halo-width": 1.6 },
    },
    // comparing with a friend: your rings orange, theirs purple; the ring you're on full strength
    {
      id: "friend-line",
      type: "line",
      source: "friend",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: {
        "line-color": ["match", ["get", "who"], "me", COLOR.ring, COLOR.friend],
        "line-width": ["case", ["get", "active"], 3, 2],
        "line-opacity": ["case", ["get", "active"], 1, 0.5],
      },
    },
    {
      id: "friend-dot",
      type: "circle",
      source: "friend",
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": ["case", ["get", "active"], 6, 4.5],
        "circle-color": ["match", ["get", "who"], "me", COLOR.ring, COLOR.friend],
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2.5,
        "circle-opacity": ["case", ["get", "active"], 1, 0.6],
        "circle-stroke-opacity": ["case", ["get", "active"], 1, 0.6],
      },
    },
    {
      id: "friend-label",
      type: "symbol",
      source: "friend",
      filter: ["==", ["geometry-type"], "Point"],
      // (yours above its centre, theirs below, so both show when the rings sit together)
      layout: {
        "text-field": ["get", "label"],
        "text-font": ["Noto Sans Bold"],
        "text-size": 13,
        "text-anchor": ["match", ["get", "who"], "me", "bottom", "top"] as unknown as maplibregl.DataDrivenPropertyValueSpecification<"top">,
        "text-offset": ["match", ["get", "who"], "me", ["literal", [0, -0.9]], ["literal", [0, 0.9]]] as unknown as maplibregl.DataDrivenPropertyValueSpecification<[number, number]>,
        "text-allow-overlap": true,
      },
      paint: {
        "text-color": ["match", ["get", "who"], "me", "#a8361a", "#4b2a9e"],
        "text-halo-color": "rgba(255,255,255,0.95)",
        "text-halo-width": 1.8,
        "text-opacity": ["case", ["get", "active"], 1, 0.7],
      },
    },
    {
      id: "centers",
      type: "circle",
      source: "centers",
      paint: {
        "circle-radius": 6,
        "circle-color": ["match", ["get", "kind"], "answer", COLOR.good, "quest", COLOR.quest, COLOR.ring],
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2.5,
      },
    },
  ],
});

map.on("style.load", () => {
  if (!map.getSource("ring")) {
    const { sources, layers } = gameLayers();
    for (const [id, src] of Object.entries(sources)) map.addSource(id, src);
    for (const l of layers) map.addLayer(l);
  }
  // hint data that arrived while this style was loading went to the old one: send it again
  (map.getSource("quest-lines") as maplibregl.GeoJSONSource | undefined)?.setData(questLines());
  (map.getSource("quest-areas") as maplibregl.GeoJSONSource | undefined)?.setData(areasData);
  (map.getSource("quest-sides") as maplibregl.GeoJSONSource | undefined)?.setData(sidesData);
  updateRing();
});

map.once("load", () => {
  landingDone.then(() => {
    if (locked) showResult(locked, false);
  });
});

/**
 * After the landing screen: its satellite globe cross-fades softly into the day's
 * own map (owner, 2026-11-29: not the ripple, which read as a flash). A day still to pick its map keeps the
 * satellite globe under the picker; picking swaps it (pickMap's caller). A finished
 * day's result brings its own map (showResult's reveal).
 */
if (LANDING)
  landingDone.then(async () => {
    if (!dayMap || locked || difficulty === "easy") {
      if (!dayMap) difficulty = "easy"; // (what's on screen now: the pick swaps it if needed)
      return;
    }
    await revealDone;
    await fadeTo(() => (styleSwap = applyMapStyle(map, difficulty, LANG, gameLayers)));
  });

map.on("move", () => {
  drawOverlay();
  placeSpaceGlow();
});
map.on("resize", () => {
  drawOverlay();
  placeSpaceGlow();
});

/**
 * Keep the pink glow at the globe's edge (and the darker space further out, over
 * the artwork's background: index.html .space) on the globe: centred on it and
 * scaled to its size (it's drawn for a 50 px globe radius).
 */
function placeSpaceGlow() {
  const glow = document.getElementById("space-glow")!;
  const radius = globeRadiusPx(map);
  // zoomed in past the globe's edge, the map covers the space: no glow to place
  const off = radius > 2 * Math.hypot(innerWidth, innerHeight);
  glow.style.visibility = off ? "hidden" : "";
  if (off) return;
  const p = map.project(map.getCenter());
  glow.style.transform = `translate(${p.x}px, ${p.y}px) scale(${radius / 50})`;
}
placeSpaceGlow();
addEventListener("resize", placeSpaceGlow);
addEventListener("resize", () => document.body.classList.contains("landing") || placeArt(map));

map.on("movestart", (e) => {
  if (locked || !(e as { originalEvent?: Event }).originalEvent) return;
  document.body.classList.add("explored");
});

// ---- locking in ----
const lockBtn = $<HTMLButtonElement>("lock-btn");

lockBtn.addEventListener("click", async () => {
  if (ringTooSmall) {
    // not yet: nudge the hint instead
    const hint = $("zoom-hint");
    hint.classList.remove("nudge");
    void hint.offsetWidth; // (restart the animation)
    hint.classList.add("nudge");
    if (TUTORIAL) {
      const hint = $("tut-hint");
      hint.classList.remove("nudge");
      void hint.offsetWidth;
      hint.classList.add("nudge");
    }
    buzz(40);
    return;
  }
  const c = map.getCenter().wrap();
  const center = { lng: c.lng, lat: c.lat };
  // the tutorial: a ring far off the target isn't locked in; the note says so,
  // and an arrow beside the ring points to a city that would do
  if (TUTORIAL && (await tutorialTooFarOff(center))) return;
  if (TUTORIAL) setCoach(null);
  const myAttempt = attempt;
  lockBtn.disabled = true;
  lockBtn.classList.add("counting");
  lockBtn.setAttribute("aria-label", t("counting"));
  buzz(25); // a little tap on phones that support it
  primeAudio();
  try {
    let seaShare: number | undefined;
    let highest: number | null = null;
    const counting = Promise.all([
      populationInRing(center, puzzle.radiusKm),
      // the side quest is a bonus: if the land data can't load, it just doesn't count
      Promise.all([
        readLandBlock(center, puzzle.radiusKm),
        // sea quests: which named waters the ring touches
        quest?.kind === "touchSea" ? loadSeaLookup() : undefined,
        // country quests only need the cells right around the centre
        quest?.kind === "country" ? readCountryBlock(center, 3).then((block) => countryAt(block, center)) : null,
        // height quests: the highest ground in the ring, from the elevation tiles
        quest?.kind === "high" ? highestInRing(center, puzzle.radiusKm) : null,
      ])
        .then(([block, seaAt, country, high]) => {
          const surface = surveyRing(block, center, puzzle.radiusKm, seaAt);
          seaShare = surface.seaShare;
          highest = high;
          return quest ? questDone(quest, surface, center, puzzle.radiusKm, country, high) : false;
        })
        .catch(() => false),
    ]);
    // the animation runs while the count loads, and waits for it
    await lockAnimation(center, counting);
    const [population, done] = await counting;
    if (myAttempt !== attempt) return;
    const s = score(population, puzzle.target);
    const g = gradeRing(stage, s, !!quest, done);
    const result: Result = {
      puzzle: day,
      stage,
      ...center,
      population,
      accuracy: accuracy(population, puzzle.target),
      score: s,
      questDone: quest ? done : undefined,
      grade: g.grade,
      emoji: g.emoji,
      points: g.points,
      seaShare,
      highest: highest ?? undefined,
      map: difficulty,
    };
    if (!UNLIMITED) {
      saveResult(result);
      refreshTrophyDots(); // (a ring can earn a trophy: Ring collector's first, any tier mid-day)
      pushResult(result);
    }
    results[stage] = result;
    locked = result;
    // a happy buzz for a bullseye, a short one otherwise
    buzz(result.grade === "bullseye" ? [40, 70, 40, 70, 90] : result.points > 0 ? [30, 60, 30] : 60);
    lockingAt = null;
    setInteractive(true);
    showResult(result, true);
  } catch (e) {
    console.error(e);
    clearLockAnimation();
    toast(t("loadFailed"));
    lockBtn.disabled = false;
    lockBtn.classList.remove("counting");
    lockBtn.setAttribute("aria-label", t("lockIn"));
  }
});

// ---- results ----
/**
 * A fun one-liner for the result (the caption beside it already says how far
 * off it was). Picked from the tier's list, the same way every time for the
 * same result, so a reload doesn't change it.
 */
function verdict(r: Result): string {
  const seed = Math.abs(Math.round(r.lng * 1000) * 31 + Math.round(r.lat * 1000) * 7 + r.puzzle + r.stage);
  const pick = (key: Parameters<typeof t>[0]) => {
    const lines = t(key).split("|");
    return lines[seed % lines.length];
  };
  if (r.grade === "bullseye") return pick("verdictBullseye");
  if (r.grade === "good") return pick("verdictGood");
  if (r.grade === "pass") return pick("verdictPass");
  if (r.grade === "meh") return pick("verdictMeh");
  if ((r.seaShare ?? 0) >= 0.5) return t("verdictOcean");
  return pick(r.population > puzzle.target ? "verdictBadMany" : "verdictBadFew");
}

let lastBounds: maplibregl.LngLatBounds | null = null;

/** Frame the given rings in the part of the map the panels don't cover. */
/** Frame the locked ring plus whichever answer rings are shown. */
function fitShown(duration: number) {
  const rings = centerPoints.map((p) => ({ center: p.at, radiusKm: puzzle.radiusKm }));
  if (rings.length) fitRings(rings, duration);
}

function fitRings(rings: { center: LngLat; radiusKm: number }[], duration: number) {
  lastBounds = boundsOf(rings);
  map.fitBounds(lastBounds, { padding: padding(), duration, maxZoom: 13 });
}

/** Wide screens: results in a left column (and no bottom sheet). */
const wide = matchMedia("(min-width: 800px)");

// ---- phones: the results panel is a bottom sheet ----
// The handle slides the details shut to a one-line summary (and back). While
// dragging, the details' height follows the finger and the summary fades in;
// on release it eases to whichever state the gesture points at. Wide screens
// show the results in a column with no handle (CSS keeps them open there).
const sheet = (() => {
  const panel = $("result-panel");
  const body = $("result-body");
  const details = $("result-details");
  const summary = $("result-summary");
  const toggle = $("result-toggle");
  const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
  const MS = 320;
  const closedH = () => summary.offsetHeight; // the summary line is all that's left
  const openH = () => details.scrollHeight;
  const isCollapsed = () => panel.classList.contains("collapsed");
  let settle = 0; // pending end-of-slide timer

  /** Show how far open the sheet is (0 shut … 1 open), without animating. */
  function paint(h: number) {
    const p = Math.max(0, Math.min(1, (h - closedH()) / Math.max(1, openH() - closedH())));
    body.style.height = `${h}px`;
    details.style.opacity = String(Math.min(1, p * 1.6)); // the details clear before the summary appears
    summary.style.opacity = String(Math.max(0, 1 - p * 2.2));
  }

  /** Slide to open or shut, from wherever the sheet is now. */
  function slide(collapsed: boolean, animate = true, refit = true) {
    clearTimeout(settle);
    panel.classList.toggle("collapsed", collapsed);
    toggle.setAttribute("aria-expanded", String(!collapsed));
    $("result-toggle-label").textContent = t(collapsed ? "showResults" : "hideResults");
    const done = () => {
      panel.classList.remove("sliding");
      body.style.transition = details.style.transition = summary.style.transition = "";
      // open: the details can still grow (the answer line, the quest), so let them size themselves
      if (!isCollapsed()) body.style.height = "";
      if (refit && lastBounds) map.fitBounds(lastBounds, { padding: padding(), duration: 400, maxZoom: 13 });
    };
    if (!animate || panel.hidden || wide.matches) {
      body.style.height = collapsed ? `${closedH()}px` : "";
      details.style.opacity = collapsed ? "0" : "";
      summary.style.opacity = collapsed ? "1" : "";
      done();
      return;
    }
    panel.classList.add("sliding"); // (clips the details only while they move)
    paint(body.offsetHeight); // from the current height (open is "auto")
    void body.offsetHeight;
    const tr = `${MS}ms ${EASE}`;
    body.style.transition = `height ${tr}`;
    details.style.transition = summary.style.transition = `opacity ${tr}`;
    paint(collapsed ? closedH() : openH());
    settle = window.setTimeout(done, MS + 20);
  }

  // Drag anywhere on the panel: the height follows the finger (swipe up to
  // open, down to shut). On the handle a drag starts at once and a tap
  // toggles; elsewhere it starts only once the finger clearly moves up or
  // down, so taps on the buttons still work. On release a flick or a drag
  // past halfway decides, otherwise it springs back.
  const TAP_PX = 6;
  const START_PX = 10;
  type Drag = { id: number; x: number; y: number; h: number; lastY: number; lastT: number; v: number; onHandle: boolean; active: boolean };
  let drag: Drag | null = null;
  let swallowClick = false; // a drag that ended over a button isn't a click

  const begin = (d: Drag) => {
    clearTimeout(settle);
    body.style.transition = details.style.transition = summary.style.transition = "";
    d.h = body.offsetHeight;
    d.active = true;
    panel.setPointerCapture(d.id);
    panel.classList.add("dragging");
  };

  panel.addEventListener("pointerdown", (e) => {
    if (wide.matches || drag || (e.pointerType === "mouse" && e.button !== 0)) return;
    const onHandle = toggle.contains(e.target as Node);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, h: 0, lastY: e.clientY, lastT: e.timeStamp, v: 0, onHandle, active: false };
    if (onHandle) begin(drag);
  });

  panel.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y;
    if (!drag.active) {
      if (Math.abs(dy) < START_PX || Math.abs(dy) < Math.abs(e.clientX - drag.x)) return;
      begin(drag);
      drag.y = e.clientY; // (no jump: follow from here)
      swallowClick = true;
    }
    const dt = Math.max(1, e.timeStamp - drag.lastT);
    drag.v = 0.7 * ((e.clientY - drag.lastY) / dt) + 0.3 * drag.v; // px/ms, + is down
    drag.lastY = e.clientY;
    drag.lastT = e.timeStamp;
    let h = drag.h - (e.clientY - drag.y);
    // a little give past either end
    const lo = closedH(), hi = openH();
    if (h > hi) h = hi + (h - hi) * 0.25;
    if (h < lo) h = lo - (lo - h) * 0.25;
    paint(Math.max(lo * 0.6, h));
  });

  const release = (e: PointerEvent, cancelled: boolean) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (!d.active) return; // a tap on the panel: let the click through
    panel.classList.remove("dragging");
    if (cancelled) return slide(isCollapsed(), true, false);
    const moved = d.lastY - d.y;
    if (d.onHandle && Math.abs(moved) < TAP_PX) return slide(!isCollapsed());
    // a flick decides; otherwise a quarter of the way is enough to commit
    const FLICK = 0.4; // px/ms
    const p = (body.offsetHeight - closedH()) / Math.max(1, openH() - closedH());
    const collapse = d.v > FLICK ? true : d.v < -FLICK ? false : isCollapsed() ? p < 0.25 : p < 0.75;
    slide(collapse, true, collapse !== isCollapsed());
  };
  panel.addEventListener("pointerup", (e) => release(e, false));
  panel.addEventListener("pointercancel", (e) => release(e, true));
  panel.addEventListener(
    "click",
    (e) => {
      if (!swallowClick) return;
      swallowClick = false;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
  panel.addEventListener("pointerdown", () => (swallowClick = false), true);

  // Scrolling over the panel (wheel, trackpad) works like a swipe: fingers up
  // (natural scrolling: deltaY > 0) opens it, fingers down shuts it to the
  // summary. One gesture, one move: a trackpad's long tail of wheel events is
  // ignored until it goes quiet.
  let wheelSum = 0;
  let wheelUsed = false;
  let wheelQuiet = 0;
  panel.addEventListener(
    "wheel",
    (e) => {
      if (wide.matches || e.ctrlKey) return; // (ctrl + wheel is a pinch zoom)
      e.preventDefault(); // (don't zoom the map underneath)
      clearTimeout(wheelQuiet);
      wheelQuiet = window.setTimeout(() => ((wheelSum = 0), (wheelUsed = false)), 220);
      if (wheelUsed) return;
      wheelSum += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      if (wheelSum > 30 && isCollapsed()) slide(false);
      else if (wheelSum < -30 && !isCollapsed()) slide(true);
      else return;
      wheelUsed = true;
    },
    { passive: false },
  );

  // Keyboard (Enter / Space) arrives as a click with detail 0; pointer taps
  // were already handled on pointerup, so ignore their clicks.
  toggle.addEventListener("click", (e) => {
    if (e.detail === 0) slide(!isCollapsed());
  });
  // shut, the summary line opens it too
  summary.addEventListener("click", () => {
    if (isCollapsed()) slide(false);
  });
  // a wide screen has no sheet: drop any phone-sized inline height
  wide.addEventListener("change", () => slide(false, false, false));

  return { slide };
})();

function setCollapsed(collapsed: boolean, refit = true) {
  sheet.slide(collapsed, false, refit);
}

function boundsOf(rings: { center: LngLat; radiusKm: number }[]) {
  const b = new maplibregl.LngLatBounds();
  for (const { center, radiusKm } of rings) for (const p of circleRing(center, radiusKm, 32)) b.extend(p);
  return b;
}

// While playing, the challenge sits top centre and the lock-in panel bottom
// centre. Once you lock in on a wide screen, the results move to a left column
// (body.showing-result, see CSS) and the map's centre shifts right of it.
const SIDEBAR_PX = 16 + 380 + 16;
const sidebar = () => wide.matches && document.body.classList.contains("showing-result");

function setResultLayout(on: boolean) {
  document.body.classList.toggle("showing-result", on);
  // the challenge card moves with the layout (and on wide screens gets narrower):
  // refit its line, then place the results below its new spot
  requestAnimationFrame(() => {
    fitChallenge();
    updateChallengeBottom();
  });
  // shifting the map's centre waits for any reveal wipe, which needs a still map
  revealDone.then(applyLayoutPadding);
}

/** Keep the rings in the middle of the part of the map the panels don't cover. */
function applyLayoutPadding() {
  if (document.body.classList.contains("landing")) return; // (the landing screen sets its own)
  map.setPadding({ left: sidebar() ? SIDEBAR_PX : 0, top: 0, right: 0, bottom: 0 });
  placeArt(map); // (the artwork's globe stays behind the map's)
}
applyLayoutPadding();
wide.addEventListener("change", applyLayoutPadding);

new ResizeObserver(([entry]) => {
  document.documentElement.style.setProperty("--bottom-h", `${Math.round(entry.borderBoxSize[0].blockSize)}px`);
}).observe(document.querySelector("footer.bottom")!);
// the challenge card grows with the quest; on wide screens the results column starts below it
function updateChallengeBottom() {
  document.documentElement.style.setProperty("--challenge-bottom", `${Math.round($("challenge").getBoundingClientRect().bottom)}px`);
}
new ResizeObserver(updateChallengeBottom).observe($("challenge"));
addEventListener("resize", updateChallengeBottom);

// fitBounds padding is on top of the layout padding above
const padding = () =>
  sidebar()
    ? { top: 60, bottom: 60, left: 40, right: 60 }
    : { top: $("challenge").getBoundingClientRect().bottom + 20, bottom: ($("result-panel").offsetHeight || 220) + 40, left: 30, right: 30 };

// Gauge: log scale from 100x too few (left) to 100x too many (right), target in
// the middle, coloured with the five score bands.
const GAUGE_DECADES = 2.1;

/** Paint the score bands onto the gauge track (symmetric around the target). */
function renderGaugeBands() {
  const stops: string[] = [];
  const pct = (decades: number) => 50 + (50 * decades) / GAUGE_DECADES;
  // edges of each band, in decades from the target
  const edges = SCORE_BANDS.slice(0, -1).map((b) => Math.min(GAUGE_DECADES, Math.log10(ratioForScore(b.min))));
  const bands = SCORE_BANDS.map((b, i) => ({ color: b.color, inner: i === 0 ? 0 : edges[i - 1], outer: edges[i] ?? GAUGE_DECADES }));
  for (const b of [...bands].reverse()) stops.push(`${b.color} ${pct(-b.outer)}%`, `${b.color} ${pct(-b.inner)}%`);
  for (const b of bands) stops.push(`${b.color} ${pct(b.inner)}%`, `${b.color} ${pct(b.outer)}%`);
  $("gauge-track").style.background = `linear-gradient(to right, ${stops.join(", ")})`;
}
renderGaugeBands();
const gaugePos = (ratio: number) =>
  ratio <= 0 ? 0 : 50 + 50 * Math.max(-1, Math.min(1, Math.log10(ratio) / GAUGE_DECADES));

function renderGauge(r: Result, animate: boolean) {
  const marker = $("gauge-marker");
  const ratio = r.population / puzzle.target;
  const pos = gaugePos(ratio);
  const offScale = r.population <= 0 || Math.abs(Math.log10(ratio)) > GAUGE_DECADES;
  marker.classList.toggle("good", r.accuracy >= MATCH_ACCURACY);
  marker.classList.toggle("off-left", offScale && ratio < 1);
  marker.classList.toggle("off-right", offScale && ratio > 1);
  // just a comment ("Solid placement."): the bar above shows how far off it was
  $("verdict").textContent = verdict(r);
  const gauge = $("gauge");
  gauge.classList.remove("animate");
  gauge.style.setProperty("--pos", "50%");
  gauge.style.setProperty("--fill", "0");
  void gauge.offsetWidth; // restart the transition
  if (animate) gauge.classList.add("animate");
  gauge.style.setProperty("--pos", `${pos}%`);
  gauge.style.setProperty("--fill", "1");
}

let revealed = false;

/** Lift the fog: full-colour map with roads and labels once the ring is locked in. */
let revealDone: Promise<void> = Promise.resolve(); // camera moves wait for the wipe

/** Lift the fog: full-colour map with roads and labels once the ring is locked in. */
function revealMap(r: Result, animate: boolean) {
  if (revealed || (r.map ?? STAGES[r.stage].map) === "easy") return;
  revealed = true;
  if (!animate) {
    applyRevealStyle(map, LANG, gameLayers);
    return;
  }
  revealDone = revealWipe(map.project([r.lng, r.lat])).catch((e) => {
    console.error(e);
    $("reveal-snap").hidden = true;
  });
}

/**
 * Circular reveal: snapshot the current map, load the colour map underneath,
 * then grow a soft-edged hole in the snapshot outward from the ring's centre.
 */
async function revealWipe(at: { x: number; y: number }) {
  await rippleTo(at, () => applyRevealStyle(map, LANG, gameLayers));
  updateRing();
}

/**
 * Change the map with a ripple: snapshot the current map, make the change
 * underneath (`change` resolves once the new map has been handed over), then
 * grow a soft-edged hole in the snapshot outward from `at`. Used for the
 * answer reveal and for moving on to the next ring.
 */
async function rippleTo(at: { x: number; y: number }, change: () => Promise<unknown> | void) {
  const snap = $<HTMLCanvasElement>("reveal-snap");
  await snapshotTo(snap);
  setMask(snap, "none");
  snap.hidden = false;
  updateRing();

  // wait for the new map to draw, but not long: slow tiles can fill in as the ripple opens
  const timer = new Promise<void>((resolve) => setTimeout(resolve, 1200));
  const changed = Promise.resolve(change());
  snap.hidden = false; // (a ring switch resets the snapshot; keep it up for the ripple)
  await Promise.race([changed, timer]);
  await Promise.race([new Promise<void>((resolve) => map.once("idle", () => resolve())), timer]);

  const feather = 60;
  const maxR = Math.hypot(Math.max(at.x, innerWidth - at.x), Math.max(at.y, innerHeight - at.y)) + feather;
  // (in dev, window.__revealMs can slow the wipe down for inspection)
  const MS = (import.meta.env.DEV && (window as unknown as { __revealMs?: number }).__revealMs) || 1400;
  await new Promise<void>((resolve) => {
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / MS);
      const e = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2; // ease in-out
      const r = e * maxR;
      setMask(snap, `radial-gradient(circle at ${at.x}px ${at.y}px, transparent ${Math.max(0, r - feather)}px, #000 ${r}px)`);
      if (t < 1) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });

  snap.hidden = true;
}

/** Change the map with a soft cross-fade: a snapshot of it fades out over the changed map. */
async function fadeTo(change: () => Promise<unknown> | void) {
  const snap = $<HTMLCanvasElement>("reveal-snap");
  await snapshotTo(snap);
  setMask(snap, "none");
  snap.style.opacity = "1";
  snap.hidden = false;
  const timer = sleep(1200); // (slow tiles can fill in as it fades)
  await Promise.race([Promise.resolve(change()), timer]);
  await Promise.race([new Promise<void>((r) => map.once("idle", () => r())), timer]);
  snap.style.transition = "opacity 0.7s ease";
  snap.style.opacity = "0";
  await sleep(720);
  snap.hidden = true;
  snap.style.transition = snap.style.opacity = "";
}

function setMask(el: HTMLElement, mask: string) {
  el.style.maskImage = mask;
  el.style.setProperty("-webkit-mask-image", mask);
}

function showResult(r: Result, animate: boolean, view?: "ring" | "day") {
  const myAttempt = attempt;
  const center = { lng: r.lng, lat: r.lat };
  // start the reveal before the layout shifts the map, so the snapshot lines up
  revealMap(r, animate || smoothFit); // (after the landing screen, the map wipes over too, instead of jumping)
  refreshHints(); // locked in: the quest's hint shows on every difficulty
  $("play-panel").hidden = true;
  $("result-panel").hidden = false;
  setResultLayout(true);
  setCollapsed(false, false);
  $("crosshair").classList.add("hidden");
  $("result-target").textContent = fmt(puzzle.target);
  // long numbers (e.g. 1,310,000,000) get a smaller size so the two columns fit
  const longest = Math.max(fmt(r.population).length, fmt(puzzle.target).length);
  for (const id of ["result-pop", "result-target"]) {
    $(id).classList.toggle("long", longest > 9);
    $(id).classList.toggle("very-long", longest > 11);
  }
  const max = STAGES[r.stage].max;
  // "🎯  80 / 80 pts": the level and the points (the 0–100 closeness score
  // behind the level isn't shown; the bar shows how far off the ring was)
  $("result-bar").textContent = r.emoji;
  $("result-points").innerHTML = t("points", { points: fmtPoints(r.points), max });
  $("result-summary").innerHTML = t("summary", { pop: fmt(r.population), emoji: r.emoji, points: fmtPoints(r.points), max });
  // the quest: complete, or not done (so this ring was pass / fail)
  const qr = $("quest-result");
  $("quest-lines").hidden = r.questDone === undefined;
  qr.classList.toggle("done", !!r.questDone);
  qr.textContent = r.questDone ? t("questDoneLine") : t("questMissedLine");
  if (r.highest !== undefined) qr.textContent += t("highestLine", heights(r.highest));
  renderDayEnd();
  // a finished day: one card. Just finished: this ring's result, then the day's card 2 s
  // later; reopened: the day's card; a ring picked from the day's card: that ring
  if (dayDone() && !TUTORIAL) {
    setCardView(view ?? (animate ? "ring" : "day"), false);
    if (animate && !view) {
      revealDone.then(() => {
        clearTimeout(toDayTimer);
        toDayTimer = window.setTimeout(() => myAttempt === attempt && cardView === "ring" && setCardView("day", true), 2000);
      });
    }
  }
  updateRing();
  setCenters([{ kind: "mine", at: center }]);
  showPlace($("result-place"), center, myAttempt);
  renderGauge(r, animate);
  countUp($("result-pop"), r.population, animate ? 1000 : 0);
  if (dayDone()) startCountdown();

  revealDone.then(() => {
    if (myAttempt === attempt) fitRings([{ center, radiusKm: puzzle.radiusKm * 1.3 }], animate ? 800 : smoothFit ? 1400 : 0);
    smoothFit = false;
  });

  // The green ring: the player's own if it hit the target (and, on a ring with
  // a quest, did the quest too); otherwise the closest ring that does. On a
  // ring with a quest, the green ring always does the quest.
  const q = quest;
  $("quest-answer").hidden = true;
  if (r.accuracy >= MATCH_ACCURACY && (!q || r.questDone)) {
    setAnswerLine("found");
    return;
  }
  setAnswerLine("searching");
  if (q) {
    findQuestAnswer(r, q, myAttempt, animate);
    return;
  }
  findClosestAnswer(center, puzzle.radiusKm, puzzle.target, readBlock)
    .then((res) => {
      if (myAttempt === attempt) showAnswer(r, res, animate);
    })
    .catch((e) => {
      console.error(e);
      if (myAttempt === attempt) setAnswerLine("error");
    });
}

function countUp(el: HTMLElement, value: number, ms: number) {
  if (ms <= 0) {
    el.textContent = fmt(value);
    return;
  }
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / ms);
    el.textContent = fmt(value * (1 - (1 - t) ** 3));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** The line under the target: searching, found, or why there's no answer ring. */
function setAnswerLine(state: "searching" | "found" | "error" | "hide", text = "") {
  const el = $("answer-place");
  el.classList.toggle("searching", state === "searching");
  el.title = "";
  if (state === "searching") el.textContent = t("searching");
  else if (state === "found") el.textContent = text || t("foundSelf");
  else if (state === "error") el.textContent = t("searchError");
  else el.textContent = "";
}

/** Fill `el` with "📍 Town, Country" for a point (coordinates until the name arrives). */
function showPlace(el: HTMLElement, at: LngLat, myAttempt: number, prefix = "📍 ") {
  // under the target ("4 km away · …"): just how far, until the name comes (coordinates mean little there)
  const bare = /·\s*$/.test(prefix) ? prefix.replace(/\s*·\s*$/, "") : null;
  el.textContent = bare ?? `${prefix}${coords(at)}`;
  el.title = bare ?? coords(at);
  placeName(at)
    .then((name) => {
      if (myAttempt === attempt && el.isConnected) {
        el.textContent = `${prefix}${name}`;
        el.title = `${prefix}${name}`; // the line may be cut short on phones
      }
    })
    .catch(() => {}); // keep showing coordinates (or just how far)
}

function showAnswer(r: Result, res: AnswerResult, animate: boolean) {
  const a = res.answer ?? res.best;
  if (!a) {
    setAnswerLine("found", t("noneClose", { km: dist(res.searchedKm) }));
    return;
  }
  const where = t("away", { km: dist(a.distanceKm) });
  // under the target: "4 km away · Hong Kong", or the best miss "Best nearby (80%): 15 km away · …"
  setAnswerLine("found");
  showPlace($("answer-place"), a.center, attempt, res.answer ? `${where} · ` : t("noHit", { acc: a.accuracy.toFixed(1), where }));
  setData("answer", circleFeature(a.center, puzzle.radiusKm));
  setCenters([...centerPoints.filter((p) => p.kind !== "answer"), { kind: "answer", at: a.center }]);
  const myAttempt = attempt;
  revealDone.then(() => {
    if (myAttempt === attempt) fitShown(animate ? 1200 : 0);
  });
}

/** Does a ring here do the quest? (Reads the land / country / height data it needs.) */
async function questOkAt(q: Quest, center: LngLat): Promise<boolean> {
  const r = puzzle.radiusKm;
  const blank = { center: 0, touchesSea: false, touchesMainland: false, touchesIsland: false, continents: new Set<never>(), seaShare: 0, seas: new Set<number>() };
  if (GEOMETRY_ONLY.has(q.kind)) return questDone(q, blank, center, r);
  if (q.kind === "country") return questDone(q, blank, center, r, countryAt(await readCountryBlock(center, 3), center));
  if (q.kind === "high") return questDone(q, blank, center, r, null, await highestInRing(center, r));
  const seaAt = q.kind === "touchSea" ? await loadSeaLookup() : undefined;
  return questDone(q, surveyRing(await readLandBlock(center, r), center, r, seaAt), center, r);
}

/**
 * The green ring on a ring with a quest: the closest ring that hits the target
 * (within 5%) and does the quest, searching around the player's ring first,
 * then around places that suit the quest (nearest first). If none is that
 * close, the ring that does the quest and comes closest to the target, with
 * how close it gets: there's always a green ring.
 */
async function findQuestAnswer(r: Result, q: Quest, myAttempt: number, animate: boolean) {
  const player = { lng: r.lng, lat: r.lat };
  const anchors = questAnchors(q, player);
  const origins = [player, ...anchors].slice(0, 7);
  const accept = (c: LngLat) => questOkAt(q, c).catch(() => false);
  let found: { center: LngLat; accuracy: number } | null = null;
  let fallback: { center: LngLat; accuracy: number } | null = null;
  const consider = (a: { center: LngLat; accuracy: number } | null) => {
    if (a && (!fallback || a.accuracy > fallback.accuracy)) fallback = a;
  };
  try {
    for (const [i, origin] of origins.entries()) {
      // right around the player's ring first (just the nearest area), then the quest's places
      const res = await findClosestAnswer(origin, puzzle.radiusKm, puzzle.target, readBlock, accept, i === 0 ? 1 : 3);
      if (myAttempt !== attempt) return;
      if (res.answer) {
        found = res.answer;
        break;
      }
      consider(res.best);
    }
    // last resort: a ring right on one of the quest's places
    if (!found && !fallback) {
      for (const a of anchors) {
        if (!(await accept(a))) continue;
        consider({ center: a, accuracy: accuracy(await populationInRing(a, puzzle.radiusKm), puzzle.target) });
        if (myAttempt !== attempt) return;
      }
    }
  } catch (e) {
    console.error(e);
  }
  if (myAttempt !== attempt) return;
  const shown: { center: LngLat; accuracy: number } | null = found ?? fallback;
  if (!shown) {
    setAnswerLine("error"); // (only if the data couldn't load at all)
    return;
  }
  // under the target, like any green ring: "4 km away · Hong Kong", or "Best nearby (80%): …"
  const where = t("away", { km: dist(haversineKm(player, shown.center)) });
  setAnswerLine("found");
  showPlace($("answer-place"), shown.center, myAttempt, found ? `${where} · ` : t("noHit", { acc: shown.accuracy.toFixed(1), where }));
  setData("answer", circleFeature(shown.center, puzzle.radiusKm));
  setCenters([...centerPoints.filter((p) => p.kind !== "answer"), { kind: "answer", at: shown.center }]);
  revealDone.then(() => {
    if (myAttempt === attempt) fitShown(animate ? 1200 : 0);
  });
}

let countdownTimer: number | undefined;
function startCountdown() {
  if (UNLIMITED) return;
  const el = $("countdown");
  const tick = () => {
    const ms = msUntilNextPuzzle();
    if (ms < 1000) {
      location.reload();
      return;
    }
    const s = Math.floor(ms / 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    el.textContent = `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  };
  tick();
  clearInterval(countdownTimer);
  countdownTimer = window.setInterval(tick, 1000);
}

// ---- the end of a ring: next ring, or the day's total ----
/**
 * After rings 1 and 2: a Next ring button. Once all three are played: the
 * day's rings and total out of 330, the share button and the countdown.
 */
function renderDayEnd() {
  const done = dayDone();
  // the tutorial: Next ring after its first ring, then its end card after the second
  $("next-btn").hidden = stage === 2 || !results[stage] || (TUTORIAL && stage >= 1) || done;
  $("tut-end").hidden = !TUTORIAL || stage < 1 || !results[stage];
  // the tutorial's first ring done: a little confetti, and Next ring asks to be tapped
  const callNext = TUTORIAL && stage === 0 && !!results[0];
  $("next-btn").classList.toggle("tut-call", callNext);
  if (callNext && !celebrated) {
    celebrated = true;
    setTimeout(confetti, 350);
    // and a word, in the tutorial's usual place under the challenge card
    const note = $("tut-note");
    note.textContent = t("tutGoodJob");
    fitTutNote(false);
    note.hidden = false;
    delete note.dataset.kind;
    placeTutNote();
  }
  $("share-btn").hidden = !done || PRACTICE;
  $("practice-btn").hidden = !done || UNLIMITED;
  $("replay-btn").hidden = !done || UNLIMITED;
  $("next-info").hidden = !done || UNLIMITED;
  // a finished day: the streak (all three rings, days in a row), which opens the stats
  const streak = done && !UNLIMITED ? currentStats().currentStreak : 0;
  $("streak-line").hidden = !streak;
  if (streak) $("streak-line").textContent = `${t("streakLine", { n: streak })} · ${t("seeStats")}`;
  showNewTrophies(done && !UNLIMITED && !PRACTICE ? (results[0]?.puzzle ?? null) : null);
  // looking at one ring of a finished day: a way back to the day's card
  $("day-btn").hidden = !done || TUTORIAL;
  if (!done) {
    setCardView("ring", false);
    return;
  }
  // the three rings: tap one for its result (the one on the map now is marked)
  const rows = results.map((r, i) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.className = i === stage ? "day-row on" : "day-row";
    b.innerHTML = `<span>${t("ringN", { n: i + 1 })}</span> <span>${r!.emoji}</span> <span><strong>${fmtPoints(r!.points)}</strong> / ${STAGES[i].max}</span>`;
    b.addEventListener("click", () => reviewRing(i as Stage));
    li.append(b);
    return li;
  });
  $("day-rows").replaceChildren(...rows);
  const total = results.reduce((n, r) => n + (r?.points ?? 0), 0);
  $("day-total").textContent = `${fmtPoints(total)} / ${DAY_MAX}`;
  if (cardView === "day") $("result-summary").innerHTML = t("daySummary", { points: fmtPoints(total), max: DAY_MAX });
}

// ---- a finished day: one card, showing either a ring's result or the day's card ----
let cardView: "ring" | "day" = "ring";
let toDayTimer = 0;

/** Show the ring's result or the day's card in the results card (cross-fading when `animate`). */
function setCardView(view: "ring" | "day", animate: boolean) {
  clearTimeout(toDayTimer);
  const swap = () => {
    cardView = view;
    const panel = $("result-panel");
    panel.classList.toggle("day-card", view === "day");
    $("day-view").hidden = view !== "day";
    if (view === "day") renderDayEnd();
    else if (locked) $("result-summary").innerHTML = t("summary", { pop: fmt(locked.population), emoji: locked.emoji, points: fmtPoints(locked.points), max: STAGES[locked.stage].max });
  };
  const box = $("result-details");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!animate || still || view === cardView) return swap();
  box.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: "ease-in" }).finished.then(() => {
    swap();
    box.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "ease-out" });
  });
}

/**
 * A finished day: show ring `st`'s result. The ring on the map ripples over to
 * that ring (same map, its own ring and answer), and the card shows its result.
 */
async function reviewRing(st: Stage) {
  if (switching || !results[st]) return;
  if (st === stage) return setCardView("ring", true);
  switching = true;
  const snap = $<HTMLCanvasElement>("reveal-snap");
  try {
    setInteractive(false);
    attempt++; // drop the last ring's pending searches
    await revealDone;
    const c = map.project(map.getCenter());
    await rippleTo({ x: c.x, y: c.y }, async () => {
      stage = st;
      puzzle = rings[st];
      quest = questOf(puzzle);
      locked = results[st];
      setData("answer", EMPTY);
      setData("quest-answer", EMPTY);
      $("quest-answer").hidden = true;
      setAnswerLine("hide");
      renderPuzzle();
      cardView = "ring";
      showResult(locked!, false, "ring");
      setCardView("ring", false);
      await sleep(60);
      await Promise.race([new Promise<void>((r) => map.once("idle", () => r())), sleep(700)]);
    });
  } catch (e) {
    console.error(e);
  } finally {
    snap.hidden = true;
    switching = false;
    setInteractive(true);
  }
}
$("day-btn").addEventListener("click", () => setCardView("day", true));

let celebrated = false;
/** A short burst of confetti from the top of the screen (not with reduced motion). */
function confetti() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const colors = ["#e4572e", "#f5b700", "#2a9d8f", "#5b9bd5", "#ffffff", "#7b4fd6"];
  const bits: HTMLElement[] = [];
  for (let i = 0; i < 70; i++) {
    const el = document.createElement("i");
    el.className = "confetti";
    el.style.left = `${Math.random() * 100}vw`;
    el.style.background = colors[i % colors.length];
    el.style.setProperty("--x", `${(Math.random() - 0.5) * 160}px`);
    el.style.setProperty("--r", `${(Math.random() - 0.5) * 900}deg`);
    el.style.setProperty("--d", `${1.6 + Math.random() * 1.4}s`);
    el.style.animationDelay = `${Math.random() * 0.35}s`;
    if (i % 3 === 0) el.style.borderRadius = "50%";
    bits.push(el);
  }
  document.body.append(...bits);
  setTimeout(() => bits.forEach((b) => b.remove()), 3600);
}

/** Back to placing a ring (the current stage's), on the day's map. */
function resetPlay() {
  attempt++;
  locked = null;
  clearLockAnimation();
  $("result-panel").hidden = true;
  setCardView("ring", false);
  $("play-panel").hidden = false;
  setResultLayout(false);
  setCollapsed(false, false);
  lastBounds = null;
  $("crosshair").classList.remove("hidden");
  lockBtn.disabled = false;
  lockBtn.classList.remove("counting");
  lockBtn.setAttribute("aria-label", t("lockIn"));
  setData("answer", EMPTY);
  setData("quest-answer", EMPTY);
  $("quest-answer").hidden = true;
  setAnswerLine("hide");
  setCenters([]);
  document.body.classList.remove("explored");
  const want = ringMap(stage);
  if (difficulty !== want || revealed) {
    difficulty = want;
    styleSwap = applyMapStyle(map, difficulty, LANG, gameLayers);
  }
  revealed = false;
  $("reveal-snap").hidden = true;
  refreshHints();
  updateRing();
}

let styleSwap: Promise<void> = Promise.resolve(); // the last base-map switch (resetPlay)
let switching = false;

/**
 * Start ring `st` of the current day: the results slide away, the camera
 * flies back out to the whole globe, then the next ring's map fades in over
 * the old one.
 */
async function startRing(st: Stage) {
  if (switching) return;
  switching = true;
  const snap = $<HTMLCanvasElement>("reveal-snap");
  try {
    setInteractive(false);
    attempt++; // drop the last ring's pending searches (they'd re-frame the map)
    $("result-panel").hidden = true;
    setChallengeCollapsed(false); // a new ring: show its quest
    setResultLayout(false);
    // (the layout padding changes next, and that would cut a camera move short)
    await revealDone;
    await sleep(30);
    applyLayoutPadding();
    // 1. back out to the globe (the rings shrink away with the map)
    const FLY_MS = 1500;
    map.flyTo({ zoom: wholeGlobeZoom(), duration: FLY_MS, curve: 1.3, essential: true });
    await sleep(FLY_MS + 50);
    // clear the last ring's rings and dots (mine, the green answer, the gold one)
    // and let the map redraw, so only the new ring's dot shows from here on
    setData("answer", EMPTY);
    setData("quest-answer", EMPTY);
    setCenters([]);
    overlay.style.display = "none";
    await Promise.race([new Promise<void>((r) => map.once("idle", () => r())), sleep(600)]);
    map.triggerRepaint();
    await Promise.race([new Promise<void>((r) => map.once("idle", () => r())), sleep(400)]);
    // 2. the next ring's map ripples out from the centre, like the answer reveal
    const c = map.project(map.getCenter());
    await rippleTo({ x: c.x, y: c.y }, () => {
      stage = st;
      puzzle = rings[st];
      quest = questOf(puzzle);
      renderPuzzle();
      resetPlay();
      return styleSwap;
    });
    zoomToRing();
    // the tutorial's second ring: first, what a quest is (and the arrow waits for a turned-down lock-in again)
    if (TUTORIAL && st === 1) {
      tutGuideOn = false;
      setCoach("quest");
    }
  } catch (e) {
    console.error(e);
  } finally {
    snap.hidden = true;
    switching = false;
    setInteractive(true);
  }
}

/** Copy the map's current frame onto a canvas (for the reveal wipe and ring switches). */
function snapshotTo(snap: HTMLCanvasElement): Promise<void> {
  const src = map.getCanvas();
  snap.width = src.width;
  snap.height = src.height;
  // Without preserveDrawingBuffer the WebGL canvas can only be copied inside
  // the frame that drew it, so grab it from a render event.
  return new Promise<void>((resolve) => {
    map.once("render", () => {
      snap.getContext("2d")!.drawImage(src, 0, 0);
      resolve();
    });
    map.triggerRepaint();
  });
}

$("next-btn").addEventListener("click", () => {
  if (stage < 2 && results[stage]) startRing((stage + 1) as Stage);
});

// test mode: retry this ring, or a brand-new random day
$("again-btn").addEventListener("click", () => {
  results[stage] = null;
  resetPlay();
});
$("new-btn").addEventListener("click", async () => {
  if (switching) return;
  practice = true;
  day = randomDay();
  rings = dayRings(day);
  results = [null, null, null];
  dayMap = await pickMap(); // a new day: pick its map
  startRing(0);
});

// ---- sharing: the whole day ("MapRinger #3 · 🎯🌙🟠 263/330") ----
$("share-btn").addEventListener("click", async () => {
  const played = results.filter((r): r is Result => !!r);
  if (!played.length) return;
  // "MapRinger #3 · Hard map" (days from before the map pick: no map)
  const m = played[0].map;
  const title = (n: number) => t("shareTitle", { n }) + (m ? ` · ${t("shareMap", { map: DIFFICULTIES[m].label })}` : "");
  const text = shareText(day, played, location.origin + location.pathname, title, t("ptsUnit"));
  try {
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      await navigator.share({ text });
      return;
    }
    await navigator.clipboard.writeText(text);
    toast(t("copied"));
  } catch (e) {
    if ((e as Error).name !== "AbortError") toast(t("shareFailed"));
  }
});

// ---- stats (from the rings saved in this browser) and practice ----
function currentStats() {
  return computeStats(loadAllDays(), todaysNumber());
}
const statsDialog = $<HTMLDialogElement>("stats-dialog");
/** The stats dialog, on your stats or (accounts on) the Friends or Leaderboard tab; or, from the header's
 * trophy button, the trophies on their own (no tabs: their name is the title). */
type StatsTab = "stats" | "world" | "friends" | "board";
function openStats(tab: StatsTab = "stats", fresh = true) {
  renderStats($("stats-body"), currentStats());
  const solo = tab === "world";
  statsDialog.classList.toggle("trophies-only", solo);
  $("tab-world").hidden = !solo;
  $("tab-stats").hidden = solo;
  $("tab-friends").hidden = solo || !friendsPossible();
  $("tab-board").hidden = solo || !friendsPossible();
  showStatsTab(tab, fresh);
  if (!statsDialog.open) {
    statsDialog.showModal();
    // (focus the dialog, not its first button: no focus ring on "Your stats" when it opens; Tab still reaches everything)
    statsDialog.focus();
  }
}
function showStatsTab(want: StatsTab, fresh = false) {
  const tab: StatsTab = friendsPossible() || want === "world" ? want : "stats";
  for (const [k, pane] of [["stats", "stats-pane"], ["world", "world-pane"], ["friends", "friends-pane"], ["board", "board-pane"]] as const) {
    $(`tab-${k}`).setAttribute("aria-selected", String(tab === k));
    $(pane).hidden = tab !== k;
  }
  $(`tab-${tab}`).scrollIntoView({ block: "nearest", inline: "nearest" });
  if (tab === "friends") renderFriends($("friends-pane"), friendsCtx, fresh);
  if (tab === "board") renderBoard($("board-pane"), boardCtx);
  if (tab === "world") void renderWorld($("world-pane"), worldCtx).then(refreshTrophyDots);
  fadeUnderHead();
}
const worldCtx = { rings: () => loadAllDays().flatMap((d) => d.rings.filter((r): r is Result => !!r)) };
/** A dot on the trophy button while a trophy you've earned is still unseen (world-view.ts). */
function refreshTrophyDots() {
  hasUnseenTrophies(worldCtx.rings())
    .then((on) => {
      $("trophies-btn").classList.toggle("has-dot", on);
      // the day's "new trophy" line glows like the tutorial's lit-up words until the trophies are seen
      $("trophy-line").classList.toggle("beckon", on);
      $("trophies-btn").classList.toggle("beckon", on); // the trophy button glows too, until they're opened
      if (!on && !newTrophies.length) $("trophy-line").hidden = true; // (the "you've earned" line, once seen)
    })
    .catch(() => {}); // (the region data didn't load: no dot this time)
}
// (once the game's up: working trophies out reads the region data, which shouldn't hold up the map)
landingDone.then(() => setTimeout(refreshTrophyDots, 1500));
$("tab-stats").addEventListener("click", () => showStatsTab("stats"));
$("tab-friends").addEventListener("click", () => showStatsTab("friends", true));
$("tab-board").addEventListener("click", () => showStatsTab("board"));
$("stats-btn").addEventListener("click", () => openStats());
$("trophies-btn").addEventListener("click", () => openStats("world"));
// (the explored map open big: Escape closes it, not the dialog; closing the dialog closes it too)
statsDialog.addEventListener("cancel", (e) => {
  if (closeFogMap()) e.preventDefault();
});
statsDialog.addEventListener("close", () => closeFogMap());
/**
 * Scrolled, the words fade out as they go under the title bar (owner, 2026-12-08: the bar's own
 * frosting showed as a pale band with an edge): the open tab's content is masked from the bar's
 * bottom down, and the bar stays clear (style.css). Not over a trophy's page or the big map.
 */
function fadeUnderHead() {
  const pane = [...statsDialog.querySelectorAll<HTMLElement>("[role=tabpanel]")].find((p) => !p.hidden);
  for (const p of statsDialog.querySelectorAll<HTMLElement>("[role=tabpanel]")) if (p !== pane) p.style.maskImage = p.style.webkitMaskImage = "";
  if (!pane) return;
  const covered = statsDialog.classList.contains("trophy-open") || statsDialog.classList.contains("fog-full");
  const under = statsDialog.querySelector(".dialog-head")!.getBoundingClientRect().bottom - pane.getBoundingClientRect().top;
  const fade = !covered && statsDialog.scrollTop > 0 && under > -16 ? `linear-gradient(to bottom, transparent ${Math.max(0, under - 6)}px, #000 ${under + 18}px)` : "";
  pane.style.maskImage = pane.style.webkitMaskImage = fade;
}
statsDialog.addEventListener("scroll", fadeUnderHead, { passive: true });
new MutationObserver(fadeUnderHead).observe(statsDialog, { attributes: true, attributeFilter: ["class", "open"], subtree: false });
$("streak-line").addEventListener("click", () => openStats());

// ---- a finished day's new trophies: a line on the day's card, tapping it celebrates in My World ----
let newTrophies: NewTrophy[] = [];
let newTrophiesFor: number | null = null;
function showNewTrophies(day: number | null) {
  const line = $("trophy-line");
  if (day === null) return void (line.hidden = true);
  if (newTrophiesFor === day) return void (line.hidden = !newTrophies.length && !line.classList.contains("beckon"));
  newTrophiesFor = day;
  newTrophies = [];
  line.hidden = true;
  trophiesNewOn(worldCtx.rings(), day)
    .then(async (list) => {
      if (newTrophiesFor !== day) return;
      // (their reveal already watched: the day's card no longer offers them)
      if (trophiesWatched(day)) list = [];
      newTrophies = list;
      line.hidden = !list.length;
      if (list.length) {
        line.textContent = newTrophyLine(list);
        // the first time the day's card shows them: the popup, a moment after the card (once per day)
        if (!trophyPopupShown(day))
          setTimeout(() => {
            if (newTrophiesFor !== day || document.querySelector("dialog[open]") || trophyPopupShown(day)) return;
            markTrophyPopupShown(day);
            waitNewTrophies();
          }, 1200);
      } else {
        // nothing new today, but trophies from earlier days not seen yet (a returning player): point to them
        const n = await unseenTrophyCount(worldCtx.rings());
        if (newTrophiesFor !== day) return;
        line.hidden = !n;
        if (n) line.textContent = t("trophyUnseen", { n: String(n) });
      }
      refreshTrophyDots();
    })
    .catch((e) => console.warn("new trophies", e));
}
/** The day's new trophies: the first one's reveal, on its page (the trophy line, or the popup's "See it"). */
function seeNewTrophies() {
  $("trophy-line").classList.remove("beckon");
  if (!newTrophies.length) return void openStats("world"); // (earlier unseen trophies: their cards reveal on opening)
  celebrateTrophy(newTrophies, false, watchedNewTrophies);
  openStats("world");
}
/** The day's new trophies' reveal has started: the day's card stops offering them. */
function watchedNewTrophies() {
  if (newTrophiesFor !== null) markTrophiesWatched(newTrophiesFor);
  newTrophies = [];
  $("trophy-line").hidden = true;
}
$("trophy-line").addEventListener("click", seeNewTrophies);
/** The day's new trophies coming up by themselves: the first one's page, waiting for Later or Reveal. */
function waitNewTrophies() {
  $("trophy-line").classList.remove("beckon");
  celebrateTrophy(newTrophies, true, watchedNewTrophies);
  openStats("world");
}
// (dev: the preview's "Popup" button shows the day's new-trophy popup again, whenever)
if (import.meta.env.DEV)
  (window as unknown as { __trophyPopup?: () => boolean }).__trophyPopup = () => {
    if (!newTrophies.length || newTrophiesFor === null || document.querySelector("dialog[open]")) return false;
    waitNewTrophies();
    return true;
  };

const friendsCtx: FriendsCtx = {
  today: todaysNumber(),
  signIn: () => {
    statsDialog.close();
    openSignIn();
  },
  toast: (msg) => toast(msg),
  compare: (name, rings) => {
    statsDialog.close();
    enterCompare(name, rings);
  },
  inviteUrl: (code) => {
    const url = new URL(location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("friend", code);
    return url.toString();
  },
};
// ---- comparing today's rings with a friend's (Friends › a friend › Show on map) ----
// All six rings at once, yours orange and theirs purple. The challenge card shows
// the ring you've zoomed in on (its quest and hints too); the bar at the bottom
// jumps to a ring and goes back to the friend's page. The game's own rings,
// panels and answers are out of the way meanwhile and come back as they were.
const COMPARE_HIDDEN_LAYERS = ["ring-fill", "ring-line", "answer-line", "quest-answer-fill", "quest-answer-line", "centers"];
function setGameRingsShown(on: boolean) {
  for (const id of COMPARE_HIDDEN_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
}

function compareRings(): CompareRing[] {
  if (!comparing) return [];
  const c = comparing;
  const out: CompareRing[] = [];
  for (const st of [0, 1, 2] as Stage[]) {
    const radiusKm = c.puzzles[st].radiusKm;
    const m = c.mine[st];
    const f = c.theirs[st];
    if (m) out.push({ who: "me", name: t("compareYou"), stage: st, at: { lng: m.lng, lat: m.lat }, radiusKm });
    if (f) out.push({ who: "friend", name: c.name, stage: st, at: { lng: f.lng, lat: f.lat }, radiusKm });
  }
  return out;
}

/**
 * Frame some of the compared rings, clear of the challenge card and the bar
 * (a little further out than the fit: on the globe it's only close).
 */
let compareQuietUntil = 0; // (performance.now()) the bar's own camera move is under way: don't follow it
function fitCompare(list: CompareRing[], duration: number) {
  if (!list.length) return;
  // rings far apart (other sides of the world): the whole globe, turned to the middle of them
  // (a fit to their bounds goes wrong on the globe when they span this much)
  const v = list.reduce(
    (acc, r) => {
      const la = (r.at.lat * Math.PI) / 180, lo = (r.at.lng * Math.PI) / 180;
      return [acc[0] + Math.cos(la) * Math.cos(lo), acc[1] + Math.cos(la) * Math.sin(lo), acc[2] + Math.sin(la)];
    },
    [0, 0, 0],
  );
  const mid = { lng: (Math.atan2(v[1], v[0]) * 180) / Math.PI, lat: (Math.atan2(v[2], Math.hypot(v[0], v[1])) * 180) / Math.PI };
  if (Math.max(...list.map((r) => haversineKm(mid, r.at) + r.radiusKm)) > 2500) {
    map.stop();
    compareQuietUntil = performance.now() + duration + 400;
    map.easeTo({ center: [mid.lng, mid.lat], zoom: wholeGlobeZoom(), duration });
    return;
  }
  const b = boundsOf(list.map((r) => ({ center: r.at, radiusKm: r.radiusKm * 1.15 })));
  const cam = map.cameraForBounds(b, {
    padding: { top: $("challenge").getBoundingClientRect().bottom + 24, bottom: $("compare-bar").offsetHeight + 48, left: 40, right: 40 },
    maxZoom: 13,
  });
  if (!cam) return;
  map.stop();
  compareQuietUntil = performance.now() + duration + 400;
  map.easeTo({ ...cam, zoom: Math.max(wholeGlobeZoom(), (cam.zoom ?? map.getZoom()) - 0.3), duration });
}

/** Show ring `st` in the challenge card (its quest and hints) and draw it full strength. */
function setCompareActive(st: Stage) {
  if (!comparing) return;
  comparing.active = st;
  stage = st;
  puzzle = comparing.puzzles[st];
  quest = questOf(puzzle);
  locked = comparing.mine[st];
  renderPuzzle();
  setCompareRings(compareRings(), st);
  for (const btn of $("compare-rings").querySelectorAll<HTMLButtonElement>("button")) btn.setAttribute("aria-pressed", String(Number(btn.dataset.stage) === st));
}

function enterCompare(name: string, theirRings: Result[]) {
  const today = todaysNumber();
  const puzzles = dayRings(today);
  const theirs: (Result | null)[] = [null, null, null];
  for (const r of theirRings) if (r.puzzle === today) theirs[r.stage] = r;
  const mine = ([0, 1, 2] as Stage[]).map((st) => (day === today && results[st]) || loadResult(today, st));
  if (!comparing)
    comparing = {
      name,
      mine,
      theirs,
      puzzles,
      active: 0,
      saved: { stage, puzzle, quest, locked, resultLayout: document.body.classList.contains("showing-result") },
    };
  else Object.assign(comparing, { name, mine, theirs, puzzles });
  document.body.classList.add("comparing");
  if (comparing.saved.resultLayout) setResultLayout(false);
  setGameRingsShown(false);
  // the bar: back to the friend, then a button per ring (your points and theirs)
  $("compare-back-name").textContent = name;
  $("compare-back").setAttribute("aria-label", t("compareBackLabel", { name }));
  $("compare-them").textContent = name;
  const pts = (r: Result | null) => (r ? fmtPoints(r.points) : "–");
  $("compare-rings").replaceChildren(
    ...([0, 1, 2] as Stage[]).map((st) => {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.stage = String(st);
      b.innerHTML = `<strong></strong><span class="me"></span><span class="them"></span>`;
      b.querySelector("strong")!.textContent = t("ringN", { n: st + 1 });
      b.querySelector(".me")!.textContent = pts(mine[st]);
      b.querySelector(".them")!.textContent = pts(theirs[st]);
      b.addEventListener("click", () => {
        setCompareActive(st);
        fitCompare(compareRings().filter((r) => r.stage === st), 1200);
      });
      return b;
    }),
  );
  $("compare-bar").hidden = false;
  setCompareActive(0);
  // all six to start with (zoom in on one and the card follows)
  compareQuietUntil = performance.now() + 2200; // (whatever the game's camera was doing ends meanwhile)
  requestAnimationFrame(() => fitCompare(compareRings(), 1400));
}

/** Zoomed in, the card follows the ring nearest the middle of the map (not while the bar's own moves run). */
map.on("moveend", () => {
  if (!comparing || performance.now() < compareQuietUntil) return;
  if (map.getZoom() < wholeGlobeZoom() + 1) return; // (the whole globe: keep the ring you were on)
  const here = map.getCenter().wrap();
  let best: { st: Stage; d: number } | null = null;
  for (const r of compareRings()) {
    const d = haversineKm({ lng: here.lng, lat: here.lat }, r.at);
    if (!best || d < best.d) best = { st: r.stage, d };
  }
  if (best && best.st !== comparing.active) setCompareActive(best.st);
});

/** Back to the game as it was, and to the friend's page. */
function exitCompare() {
  if (!comparing) return;
  const { saved } = comparing;
  comparing = null;
  stage = saved.stage;
  puzzle = saved.puzzle;
  quest = saved.quest;
  locked = saved.locked;
  friendData = EMPTY;
  (map.getSource("friend") as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY);
  setGameRingsShown(true);
  $("compare-bar").hidden = true;
  document.body.classList.remove("comparing");
  renderPuzzle();
  if (saved.resultLayout) setResultLayout(true);
  drawOverlay();
  if (locked) setTimeout(() => fitShown(900), 50);
  openStats("friends", false); // (the friend's page, not the list)
}
$("compare-back").addEventListener("click", exitCompare);
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && comparing && !document.querySelector("dialog[open]")) exitCompare();
});

const boardCtx: BoardCtx = {
  today: todaysNumber(),
  signIn: () => friendsCtx.signIn(),
  openFriends: () => showStatsTab("friends", true),
};
$("stats-close").addEventListener("click", () => statsDialog.close());

// ---- Game Rabbit accounts (cloud.ts): stats kept in the account, on any device ----
function renderAccount() {
  const a = currentAccount();
  $("account-text").textContent = a ? t("statsSignedIn", { email: a.email }) : t("statsLocal");
  const btn = $("account-btn");
  btn.hidden = !cloudEnabled;
  btn.textContent = a ? t("signOut") : t("signInToKeep");
  // the map picker (the start of each day): guest + sign in, or who's signed in
  $("pick-account").hidden = !cloudEnabled || UNLIMITED; // (practice and test mode save nothing)
  $("pick-account-text").textContent = a ? t("pickSignedIn", { email: a.email }) : t("pickGuest");
  $("pick-signin").hidden = $("pick-account-end").hidden = !!a;
}
$("pick-signin").addEventListener("click", () => openSignIn());
$("account-btn").addEventListener("click", async () => {
  if (!currentAccount()) return openSignIn();
  await signOut();
  toast(t("signedOutToast"));
});

const signInDialog = $<HTMLDialogElement>("signin-dialog");
const emailForm = $<HTMLFormElement>("email-form");
const codeForm = $<HTMLFormElement>("code-form");
const emailInput = $<HTMLInputElement>("signin-email");
const codeInput = $<HTMLInputElement>("signin-code");
function signInError(msg: string | null) {
  $("signin-error").hidden = !msg;
  $("signin-error").textContent = msg ?? "";
}
function showCodeStep(on: boolean) {
  emailForm.hidden = on;
  codeForm.hidden = !on;
  $("google-btn").hidden = $("signin-or").hidden = on || !googleOn;
  signInError(null);
  if (on) {
    $("code-sent").textContent = t("codeSent", { email: emailInput.value.trim() });
    codeInput.value = "";
    codeInput.focus();
    startResendWait();
  } else stopResendWait();
}

// waiting for the code: "Send a new code in 60 s", then a button; the spam hint after a few seconds
const RESEND_S = 60;
const SPAM_HINT_MS = 10_000;
let resendTimer: number | undefined;
let spamTimer: number | undefined;
function stopResendWait() {
  clearInterval(resendTimer);
  clearTimeout(spamTimer);
  $("code-help").hidden = true;
}
function startResendWait() {
  stopResendWait();
  const btn = $<HTMLButtonElement>("resend-btn");
  const until = Date.now() + RESEND_S * 1000;
  const tick = () => {
    const s = Math.ceil((until - Date.now()) / 1000);
    btn.disabled = s > 0;
    btn.textContent = s > 0 ? t("resendIn", { s }) : t("resend");
    if (s <= 0) clearInterval(resendTimer);
  };
  tick();
  resendTimer = window.setInterval(tick, 1000);
  spamTimer = window.setTimeout(() => ($("code-help").hidden = false), SPAM_HINT_MS);
}
$("resend-btn").addEventListener("click", () =>
  busy(codeForm, async () => {
    try {
      await sendCode(emailInput.value.trim());
      signInError(null);
      toast(t("codeResent"));
    } catch (err) {
      console.warn(err);
      signInError(t("sendFailed"));
    }
  }).finally(startResendWait),
);
signInDialog.addEventListener("close", stopResendWait);
let googleOn = false;
function openSignIn() {
  showCodeStep(false);
  signInDialog.showModal();
  googleEnabled().then((on) => {
    googleOn = on;
    if (!codeForm.hidden) return;
    $("google-btn").hidden = $("signin-or").hidden = !on;
  });
}
/** Disable a form's buttons while its request runs. */
async function busy(form: HTMLFormElement, work: () => Promise<void>) {
  const buttons = [...form.querySelectorAll("button")];
  buttons.forEach((b) => (b.disabled = true));
  try {
    await work();
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}
emailForm.addEventListener("submit", (e) => {
  e.preventDefault();
  busy(emailForm, async () => {
    try {
      await sendCode(emailInput.value.trim());
      showCodeStep(true);
    } catch (err) {
      console.warn(err);
      signInError(t("sendFailed"));
    }
  });
});
codeForm.addEventListener("submit", (e) => {
  e.preventDefault();
  busy(codeForm, async () => {
    try {
      await verifyCode(emailInput.value.trim(), codeInput.value.trim());
      signInDialog.close();
      toast(t("signedInToast"));
    } catch (err) {
      console.warn(err);
      signInError(t("signInFailed"));
    }
  });
});
$("code-back").addEventListener("click", () => showCodeStep(false));
$("google-btn").addEventListener("click", () => signInWithGoogle().catch((err) => (console.warn(err), signInError(t("sendFailed")))));
$("signin-close").addEventListener("click", () => signInDialog.close());

onAccount(() => {
  renderAccount();
  if (statsDialog.open) renderStats($("stats-body"), currentStats());
  if (statsDialog.open && !$("friends-pane").hidden) renderFriends($("friends-pane"), friendsCtx, true);
  if (statsDialog.open && !$("board-pane").hidden) renderBoard($("board-pane"), boardCtx);
  addInvitedFriend();
  if (!$("result-panel").hidden) renderDayEnd(); // (the streak line)
});
// ---- an invite link (?friend=CODE, Friends › Copy invite link): add that friend ----
// Signed in, it's added straight away and the Friends tab opens; signed out, the
// code waits (this tab's session) while you sign in.
const INVITE_KEY = "mapringer:invite";
{
  const code = cleanCode(params.get("friend") ?? "");
  if (code) {
    try {
      sessionStorage.setItem(INVITE_KEY, code);
    } catch {
      /* storage unavailable: the link just opens the game */
    }
    const url = new URL(location.href);
    url.searchParams.delete("friend");
    history.replaceState(history.state, "", url);
    // nobody signed in here: ask (once the page has settled)
    if (cloudEnabled && !maybeSignedIn() && !friendsPossibleWithoutAccount())
      setTimeout(() => {
        toast(t("friendsLinkSignIn"));
        openSignIn();
      }, 600);
  }
}
function friendsPossibleWithoutAccount() {
  return import.meta.env.DEV && (params.has("fakefriends") || !cloudEnabled);
}
let addingInvite = false;
async function addInvitedFriend() {
  let code: string | null = null;
  try {
    code = sessionStorage.getItem(INVITE_KEY);
  } catch {
    /* no storage */
  }
  if (!code || addingInvite) return;
  const api = await friendsApi();
  if (!api) return; // (not signed in yet: tried again when the account arrives)
  addingInvite = true;
  try {
    const r = await api.add(code);
    sessionStorage.removeItem(INVITE_KEY);
    const name = r.name || t("friendsNoName");
    if (r.status === "accepted") toast(t("friendsAddAccepted", { name }));
    else if (r.status === "pending") toast(t("friendsAddSent", { name }));
    else if (r.status === "not_found") toast(t("friendsAddNotFound"));
    if (r.status === "accepted" || r.status === "pending") openStats("friends");
  } catch (e) {
    console.warn("invite", e);
  } finally {
    addingInvite = false;
  }
}
if (friendsPossibleWithoutAccount()) addInvitedFriend();

startCloud((days) => {
  // rings from the account (e.g. played on another device): today's change the
  // game itself, so start over from them (unless a ring is being locked in)
  if (!UNLIMITED && days.includes(day) && !lockingAt) return location.reload();
  if (statsDialog.open) renderStats($("stats-body"), currentStats());
  if (!$("result-panel").hidden) renderDayEnd(); // (the streak line)
});

/**
 * Into practice (a fresh page with ?practice; with `replayDay`, that day's
 * rings again, on a map picked afresh) or back to the day's real rings.
 */
function goPractice(on: boolean, replayDay?: number) {
  const url = new URL(location.href);
  for (const k of ["practice", "day", "unlimited"]) url.searchParams.delete(k);
  if (on) url.searchParams.set("practice", "");
  if (on && replayDay) url.searchParams.set("day", String(replayDay));
  // (the dev server plays test mode by default: back to today's rings means the real ones)
  if (!on && import.meta.env.DEV) url.searchParams.set("unlimited", "0");
  goWithin(url);
}
$("replay-btn").addEventListener("click", () => goPractice(true, day));
$("practice-btn").addEventListener("click", () => goPractice(true));
$("stats-practice").addEventListener("click", () => goPractice(true));
$("today-btn").addEventListener("click", () => goPractice(false));

// ---- help ----
const helpDialog = $<HTMLDialogElement>("help-dialog");
$("help-btn").addEventListener("click", () => helpDialog.showModal());

/**
 * How to play fits the screen without scrolling: whatever doesn't fit comes
 * out of the three map pictures first (cropped to strips, down to 40 px), then
 * the demo video (down to 100 px). Screens with room see it as designed.
 */
function fitHelp() {
  if (!helpDialog.open) return;
  const shots = [...helpDialog.querySelectorAll<HTMLImageElement>(".map-shots img")];
  const video = $("demo-video");
  for (const el of [...shots, video]) el.style.height = "";
  const over = () => helpDialog.scrollHeight - helpDialog.clientHeight;
  let extra = over();
  if (extra <= 0) return;
  const shotH = shots[0]?.getBoundingClientRect().height ?? 0;
  const newShot = Math.max(40, shotH - extra);
  for (const img of shots) img.style.height = `${newShot}px`;
  extra = over();
  if (extra <= 0) return;
  const videoH = video.getBoundingClientRect().height;
  video.style.height = `${Math.max(100, videoH - extra)}px`;
}
new MutationObserver(() => requestAnimationFrame(fitHelp)).observe(helpDialog, { attributes: true, attributeFilter: ["open"] });
addEventListener("resize", () => requestAnimationFrame(fitHelp));

/**
 * How-to-play demo: an 8.6 s clip recorded from the real game, its challenge card and Lock
 * in included (day 1, ring 1 on the satellite map; one clip per language and units). The
 * three steps light up with it: step 1 while the opening holds (the ring size and target
 * pulse), step 2 as the globe moves, step 3 from the lock-in on (the marks are
 * scripts/record_demo.mjs's).
 */
{
  const video = $<HTMLVideoElement>("demo-video");
  const demo = $("demo");
  const clip = `${import.meta.env.BASE_URL}help/demo-${LANG}-${IMPERIAL ? "mi" : "km"}`;
  video.src = `${clip}.mp4`;
  video.poster = `${clip}.jpg`;
  video.loop = true;
  const sync = () => {
    const s = video.currentTime;
    demo.dataset.phase = s < 2 ? "rules" : s < 6.5 ? "move" : s < 6.9 ? "lock" : s < 8.4 ? "result" : "end";
    if (helpDialog.open) requestAnimationFrame(sync);
  };
  const start = () => {
    video.currentTime = 0;
    video.play().catch(() => {}); // autoplay can be blocked (e.g. Low Power Mode): the poster shows
    requestAnimationFrame(sync);
  };
  new MutationObserver(() => {
    if (helpDialog.open) start();
    else video.pause();
  }).observe(helpDialog, { attributes: true, attributeFilter: ["open"] });
  if (helpDialog.open) start();
}
/** Before a reload (language, units): keep the map view, and in test mode where you are. */
function stashPlace() {
  const c = map.getCenter();
  const keep: CarryOver = { camera: { center: [c.lng, c.lat], zoom: map.getZoom() } };
  if (UNLIMITED) keep.test = { day, practice, stage, results, map: dayMap };
  try {
    sessionStorage.setItem(CARRY_KEY, JSON.stringify(keep));
  } catch {
    /* storage unavailable: the switch still works, from a fresh start */
  }
}
// (Settings: English / 中文)
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-lang-pick]")) {
  b.setAttribute("aria-checked", String(b.dataset.langPick === LANG));
  b.addEventListener("click", () => {
    if (b.dataset.langPick === LANG) return;
    stashPlace();
    switchLanguage();
  });
}
$("help-close").addEventListener("click", () => helpDialog.close());
try {
  // a first visit plays the tutorial ring instead (marked seen once it's over: markTutorialSeen)
  if (!TUTORIAL && !localStorage.getItem(SEEN_KEY)) {
    landingDone.then(() => helpDialog.showModal());
    localStorage.setItem(SEEN_KEY, "1");
  }
} catch {
  /* storage unavailable */
}

// ---- the tutorial ring: drag, zoom, place and lock in, one tip at a time ----
// a finger, or a phone-sized screen (also the preview's phones, driven by a mouse): pinch, not scroll
const TOUCH = matchMedia("(pointer: coarse), (max-width: 599px)").matches;
function setCoach(step: CoachStep | null) {
  coachStep = step;
  const intro = step === "km" || step === "pop" || step === "quest";
  const gesture = step === "drag" || step === "zoom" || step === "place";
  document.body.classList.toggle("tut-intro-on", intro);
  document.body.classList.toggle("coaching", gesture);
  if (step) document.body.dataset.tut = step;
  else delete document.body.dataset.tut;
  $("tut-shade").hidden = !intro;
  $("tut-hint").hidden = !gesture;
  // every tutorial note goes in one place: the label just under the challenge card
  const note =
    step === "km"
      ? t("tutFixedSize")
      : step === "pop"
        ? t("tutTargetPop")
        : step === "quest"
          ? t("tutQuestNote")
          : step === "zoom"
              ? t(TOUCH ? "tutZoomTouch" : "tutZoom")
              : "";
  $("tut-note").hidden = !note;
  $("tut-note").textContent = note;
  fitTutNote(true);
  delete $("tut-note").dataset.kind;
  if (note) placeTutNote();
  // each highlight stays about 2 s (a tap moves on sooner)
  clearTimeout(tutTimer);
  if (intro) tutTimer = window.setTimeout(nextIntro, step === "quest" ? 3200 : 2200);
  if (gesture) {
    const hint = $("tut-hint");
    hint.dataset.step = step;
    hint.dataset.input = TOUCH ? "touch" : "mouse";
    if (step === "drag") dragShowings = 0;
    placeTutHint();
  }
  syncTutGuide();
}
let tutTimer: number | undefined;
/** The note on one line, shrinking its text to fit (all but the two-line "Good job" message). */
function fitTutNote(oneLine: boolean) {
  const note = $("tut-note");
  note.classList.toggle("one-line", oneLine);
  note.style.fontSize = "";
  if (oneLine && !note.hidden) fitOneLine(note, 15 * textScale(), 11);
}
/**
 * The tutorial's label, just under the challenge card: in the intro, pointing
 * up at the part that's lit up; otherwise centred, with no arrow.
 */
function placeTutNote() {
  const note = $("tut-note");
  const sel = coachStep === "km" ? "#challenge-line .c-km" : coachStep === "pop" ? "#challenge-line .c-pop" : coachStep === "quest" ? "#quest .quest-star" : null;
  note.classList.toggle("no-arrow", !sel);
  const lit = sel ? document.querySelector<HTMLElement>(sel) : null;
  if (!lit) {
    note.style.left = "50%";
    return;
  }
  const r = lit.getBoundingClientRect();
  const half = note.offsetWidth / 2;
  const x = Math.max(16 + half, Math.min(innerWidth - 16 - half, r.left + r.width / 2));
  note.style.left = `${Math.round(x)}px`;
  // (the arrow keeps pointing at the word, even when the label is pushed in from the edge)
  note.style.setProperty("--arrow-x", `${Math.round(r.left + r.width / 2 - (x - half))}px`);
}
/** On from the intro's highlights: the size, then the target, then play. */
function nextIntro() {
  if (coachStep === "km") setCoach("pop");
  else if (coachStep === "pop" || coachStep === "quest") setCoach("drag"); // (the drag hint first, always)
}

/**
 * Where the hand goes: on the globe (just below the centre dot) for dragging
 * and zooming; on the Lock in button, with its caption to the left, for the last step.
 */
function placeTutHint() {
  const el = $("tut-hint");
  if (coachStep === "place") {
    const r = $("lock-btn").getBoundingClientRect();
    el.style.left = "";
    el.style.right = `${Math.round(innerWidth - (r.left + r.width / 2) - 18)}px`;
    el.style.top = `${Math.round(r.top + r.height / 2 - 6)}px`;
  } else {
    el.style.right = "";
    el.style.left = "50%";
    el.style.top = "calc(50% + 34px)";
  }
}
addEventListener("resize", () => {
  if (coachStep) placeTutHint();
  if (coachStep) placeTutNote();
});
/** The ring just became visible (or too small again): on to the next tip, or back one. */
function tutorialRingSize(small: boolean) {
  // (the drag hint waits for a drag: see dragend)
  if (small && coachStep === "place") setCoach("zoom");
  else if (!small && coachStep === "zoom") setCoach("place");
}
// the drag step's note ("Try a crowded city") only from the hand's second showing:
// whoever gets it straight away never needs it (it appears while the hand is hidden)
let dragShowings = 0;
$("tut-hint").addEventListener("animationiteration", (e) => {
  if (e.target !== e.currentTarget || coachStep !== "drag" || ++dragShowings !== 1) return;
  const note = $("tut-note");
  if (note.dataset.kind === "off" && !note.hidden) return; // (a turned-down lock-in's note stays)
  note.textContent = t("tutDragCity");
  fitTutNote(true);
  note.hidden = false;
  placeTutNote();
});

/**
 * The tutorial's guide: cities where each tutorial ring comes out close to
 * its target (measured on the real data; the second ring's also touch the
 * Pacific). While the ring is far from all of them, an arrow beside the ring
 * points to the nearest, with its name.
 */
const TUT_SPOTS: { id: string; lng: number; lat: number }[][] = [
  [
    { id: "chicago", lng: -87.63, lat: 41.88 },
    { id: "toronto", lng: -79.38, lat: 43.65 },
    { id: "philadelphia", lng: -75.17, lat: 39.95 },
    { id: "washington", lng: -77.04, lat: 38.9 },
    { id: "montreal", lng: -73.57, lat: 45.5 },
    { id: "rome", lng: 12.5, lat: 41.9 },
    { id: "milan", lng: 9.19, lat: 45.46 },
    { id: "sydney", lng: 151.21, lat: -33.87 },
    { id: "melbourne", lng: 144.96, lat: -37.81 },
    { id: "kaohsiung", lng: 120.3, lat: 22.63 },
  ],
  [
    { id: "sanDiego", lng: -117.15, lat: 32.83 },
    { id: "seattle", lng: -122.33, lat: 47.61 },
    { id: "vancouver", lng: -123.12, lat: 49.28 },
    { id: "brisbane", lng: 153.03, lat: -27.47 },
    { id: "auckland", lng: 174.76, lat: -36.85 },
    { id: "panama", lng: -79.52, lat: 8.98 },
    { id: "sendai", lng: 140.87, lat: 38.27 },
  ],
];
/** Set once a lock-in was turned down (too few or too many people): only then does the arrow show. */
let tutGuideOn = false;
let tutChecking = false;
/**
 * The tutorial's lock-in check: count the ring first (and on the second ring,
 * check the quest). Within half to double the target, and the quest done, lock
 * in as usual; otherwise say so (the note), show the arrow to a city that
 * would do, and stay put.
 */
async function tutorialTooFarOff(center: LngLat): Promise<boolean> {
  if (tutChecking) return true;
  tutChecking = true;
  lockBtn.classList.add("counting");
  try {
    const [n, questOk] = await Promise.all([populationInRing(center, puzzle.radiusKm), quest ? questOkAt(quest, center) : true]);
    const ratio = n / puzzle.target;
    if (ratio >= 0.5 && ratio <= 2 && questOk) return false;
    tutGuideOn = true;
    const note = $("tut-note");
    // (the quest first: the second ring is there to teach it)
    note.textContent = !questOk
      ? t("tutQuestMissed")
      : t(ratio < 0.5 ? "tutTooFew" : "tutTooMany", { target: people(puzzle.target) });
    note.dataset.kind = "off";
    note.hidden = false;
    // one line (smaller text if it must)
    fitTutNote(true);
    placeTutNote();
    note.classList.remove("nudge");
    void note.offsetWidth;
    note.classList.add("nudge");
    buzz([30, 40, 30]);
    syncTutGuide();
    return true;
  } catch {
    return false; // (couldn't count: just lock in)
  } finally {
    tutChecking = false;
    lockBtn.classList.remove("counting");
  }
}
/** The city the arrow names, glowing on the map (made on first use). */
let cityGlow: maplibregl.Marker | null = null;
function showCityGlow(at: { lng: number; lat: number } | null) {
  if (!at) {
    cityGlow?.remove();
    return;
  }
  if (!cityGlow) {
    const el = document.createElement("div");
    el.className = "tut-city-glow";
    el.innerHTML = "<i></i><i></i>";
    cityGlow = new maplibregl.Marker({ element: el });
  }
  cityGlow.setLngLat([at.lng, at.lat]).addTo(map);
}
function syncTutGuide() {
  const el = $("tut-guide");
  const spots = TUT_SPOTS[stage] ?? [];
  const placing = (coachStep === "drag" || coachStep === "zoom" || coachStep === "place") && !locked && !lockingAt;
  const c = map.getCenter();
  const here = { lng: c.lng, lat: c.lat };
  let best: { id: string; lng: number; lat: number } | null = null;
  let bestKm = Infinity;
  for (const s of spots) {
    const d = haversineKm(here, s);
    if (d < bestKm) [best, bestKm] = [s, d];
  }
  // close enough to one: no arrow
  if (!TUTORIAL || !tutGuideOn || !placing || !best || bestKm < Math.max(puzzle.radiusKm * 1.5, 25)) {
    // there now: the "not enough people here" note has done its job
    if (tutGuideOn && placing && best && bestKm < Math.max(puzzle.radiusKm * 1.5, 25)) {
      const note = $("tut-note");
      if (note.dataset.kind === "off") note.hidden = true;
    }
    el.hidden = true;
    showCityGlow(null);
    return;
  }
  showCityGlow(best);
  // which way it is on screen: projected when it's on this side of the globe, else by compass bearing
  const a = map.project(c);
  let dx: number;
  let dy: number;
  if (bestKm < 5000) {
    const b = map.project([best.lng, best.lat]);
    [dx, dy] = [b.x - a.x, b.y - a.y];
  } else {
    const rad = Math.PI / 180;
    const f1 = here.lat * rad, f2 = best.lat * rad, dl = (best.lng - here.lng) * rad;
    const brg = Math.atan2(Math.sin(dl) * Math.cos(f2), Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl)) - map.getBearing() * rad;
    [dx, dy] = [Math.sin(brg), -Math.cos(brg)];
  }
  const ang = Math.atan2(dy, dx);
  // just outside the ring, on the side the city is
  const edge = map.project([c.lng, Math.min(89, c.lat + puzzle.radiusKm / 111.32)]);
  const ringPx = Math.hypot(edge.x - a.x, edge.y - a.y);
  const { clientWidth: w, clientHeight: h } = map.getContainer();
  const dist = Math.max(56, Math.min(ringPx + 40, Math.min(w, h) / 2 - 60));
  const x = Math.max(70, Math.min(w - 70, a.x + Math.cos(ang) * dist));
  const y = Math.max(90, Math.min(h - 90, a.y + Math.sin(ang) * dist));
  el.style.left = `${Math.round(x)}px`;
  el.style.top = `${Math.round(y)}px`;
  el.style.setProperty("--dir", `${Math.round((ang * 180) / Math.PI)}deg`);
  $("tut-guide-name").textContent = t("tutTryCity", { city: t("tutCity", { id: best.id }) });
  el.hidden = false;
}
let guideFrame = 0;
if (TUTORIAL)
  map.on("move", () => {
    if (guideFrame) return;
    guideFrame = requestAnimationFrame(() => {
      guideFrame = 0;
      syncTutGuide();
    });
  });

/** Out of the tutorial, to today's real rings. */
function endTutorial() {
  markTutorialSeen();
  const url = new URL(location.href);
  for (const k of ["tutorial", "firstvisit", "practice", "day", "unlimited", "stage"]) url.searchParams.delete(k);
  if (import.meta.env.DEV) url.searchParams.set("unlimited", "0");
  goWithin(url);
}
if (TUTORIAL) {
  document.body.classList.add("tutorial");
  $("today-btn").hidden = true;
  $("puzzle-num").hidden = false;
  $("tut-skip").hidden = false;
  landingDone.then(() => setCoach("km"));
  map.on("dragend", () => {
    if (coachStep === "drag") setCoach(ringTooSmall ? "zoom" : "place");
  });
}
// skipping the tutorial: always there in the header, and asked first
const skipDialog = $<HTMLDialogElement>("skip-dialog");
$("tut-skip").addEventListener("click", () => skipDialog.showModal());
$("skip-no").addEventListener("click", () => skipDialog.close());
$("skip-yes").addEventListener("click", endTutorial);
$("tut-shade").addEventListener("click", nextIntro);
$("tut-play").addEventListener("click", endTutorial);
$("tut-again").addEventListener("click", () => {
  markTutorialSeen();
  goPractice(true);
});
/**
 * The tutorial counts as seen (How to play too) once it's over, not when it
 * starts: leave halfway and the next visit starts it again.
 */
function markTutorialSeen() {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    /* storage unavailable */
  }
}
$("replay-tut").addEventListener("click", () => {
  const url = new URL(location.href);
  for (const k of ["practice", "day", "unlimited", "stage", "firstvisit"]) url.searchParams.delete(k);
  url.searchParams.set("tutorial", "");
  goWithin(url);
});

// ---- settings: text size ----
const settingsDialog = $<HTMLDialogElement>("settings-dialog");
const TS_KEY = "mapringer:text-size";
function syncSettings() {
  const now = textScale();
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-ts]")) b.setAttribute("aria-checked", String(Number(b.dataset.ts) === now));
  const theme = document.documentElement.dataset.theme ?? "auto";
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-theme-pick]")) b.setAttribute("aria-checked", String(b.dataset.themePick === theme));
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-units]")) b.setAttribute("aria-checked", String((b.dataset.units === "imperial") === IMPERIAL));
}
// light / dark / auto (the device's): straight away, and remembered (index.html applies it before the first paint)
const THEME_KEY = "mapringer:theme";
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-theme-pick]"))
  b.addEventListener("click", () => {
    const pick = b.dataset.themePick!;
    if (pick === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = pick;
    try {
      if (pick === "auto") localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, pick);
    } catch {
      /* storage unavailable: just this visit */
    }
    syncSettings();
  });
// km / miles: every distance on the page is written again, so reload (keeping your place, like a language switch)
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-units]"))
  b.addEventListener("click", () => {
    if ((b.dataset.units === "imperial") === IMPERIAL) return;
    try {
      localStorage.setItem(UNITS_KEY, b.dataset.units!);
    } catch {
      return; // (nowhere to remember it)
    }
    stashPlace();
    location.reload();
  });
function applyTextSize(scale: number) {
  document.documentElement.style.setProperty("--ts", String(scale));
  document.documentElement.classList.toggle("big-text", scale > 1.05);
  try {
    if (scale === 1) localStorage.removeItem(TS_KEY);
    else localStorage.setItem(TS_KEY, String(scale));
  } catch {
    /* storage unavailable: just this visit */
  }
  syncSettings();
  dispatchEvent(new Event("resize")); // (everything that measures the panels does it again)
}
$("settings-btn").addEventListener("click", () => {
  syncSettings();
  settingsDialog.showModal();
});
$("settings-close").addEventListener("click", () => settingsDialog.close());
document.documentElement.classList.toggle("big-text", textScale() > 1.05);
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-ts]")) b.addEventListener("click", () => applyTextSize(Number(b.dataset.ts)));
if (import.meta.env.DEV) {
  $("dev-tools").hidden = false;
  $("dev-first-visit").addEventListener("click", () => {
    const url = new URL(location.href);
    for (const k of ["practice", "day", "unlimited", "stage", "tutorial"]) url.searchParams.delete(k);
    url.searchParams.set("firstvisit", "");
    location.href = url.toString();
  });
}

// ---- the day's map: picked once, at the start of the day ----
const mapDialog = $<HTMLDialogElement>("map-dialog");
// a map has to be picked: Esc doesn't skip it (closedby="none" in the HTML;
// browsers without that can still close it, so it reopens)
let picking = false;
mapDialog.addEventListener("cancel", (e) => e.preventDefault());
mapDialog.addEventListener("close", () => {
  if (picking) openPicker();
  else $("pick-shade").hidden = true;
});
/**
 * Not a modal: the header (language, stats, help) stays usable while picking.
 * A shade under the picker covers the game below the header instead.
 */
function openPicker() {
  $("pick-shade").hidden = false;
  markLastMap();
  mapDialog.show();
}

/** A returning player: the map they picked last time (an earlier day) is marked "Last time" and pre-selected. */
function markLastMap() {
  const last = todaysEarlierPick ?? loadAllDayMaps()
    .filter((d) => d.day < day)
    .sort((a, b) => b.day - a.day)[0]?.map;
  for (const b of mapDialog.querySelectorAll<HTMLButtonElement>("[data-map]")) {
    const on = !PRACTICE && !TUTORIAL && b.dataset.map === last;
    b.classList.toggle("last", on);
    b.querySelector(".last-tag")?.remove();
    if (on) b.querySelector("strong")!.append(Object.assign(document.createElement("em"), { className: "last-tag", textContent: t("pickLastTime") }));
  }
  const pre = mapDialog.querySelector<HTMLButtonElement>("[data-map].last");
  if (pre) requestAnimationFrame(() => pre.focus({ preventScroll: true }));
}

/** Ask which map to play the day on. */
function pickMap(prepare?: (d: Difficulty) => Promise<void>): Promise<Difficulty> {
  return new Promise((resolve) => {
    const onClick = async (e: Event) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-map]");
      if (!btn) return;
      mapDialog.removeEventListener("click", onClick);
      // (the chosen map loads behind the picker first, so its change never shows)
      if (prepare) await prepare(btn.dataset.map as Difficulty);
      picking = false;
      document.body.classList.remove("picking-map");
      mapDialog.close();
      resolve(btn.dataset.map as Difficulty);
    };
    mapDialog.addEventListener("click", onClick);
    picking = true;
    document.body.classList.add("picking-map");
    openPicker();
  });
}

// a day whose map is already picked (or the tutorial): zoom in to the ring once the globe is up
if (dayMap && !carried && !locked) map.once("load", () => landingDone.then(() => setTimeout(() => zoomToRing(), LANDING ? 150 : 500)));

if (!dayMap && !dayDone()) landingDone.then(() => {
  // no ring until there's a map to play it on (also under a first visit's how-to-play)
  document.body.classList.add("picking-map");
  const ask = () =>
    pickMap(async (d) => {
      // the picked map loads while the picker's still up (at most 1.5 s: slow tiles fill in after)
      if (difficulty === d) return;
      difficulty = d;
      styleSwap = applyMapStyle(map, d, LANG, gameLayers);
      await Promise.race([styleSwap.then(() => new Promise<void>((r) => map.once("idle", () => r()))), sleep(1500)]);
    }).then((d) => {
      dayMap = d;
      if (!UNLIMITED) {
        saveDayMap(day, d);
        pushDayMap(day, d);
      }
      renderPuzzle();
      zoomToRing();
    });
  // first visit: the how-to-play comes first
  if (helpDialog.open) helpDialog.addEventListener("close", ask, { once: true });
  else ask();
});

/**
 * Haptics where the browser allows it (Android Chrome and others; iPhones'
 * Safari has no vibration API, so there it's just the glow).
 */
function buzz(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* not supported */
  }
}

let toastTimer: number | undefined;
function toast(msg: string) {
  const el = $("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.hidden = true), 2500);
}
