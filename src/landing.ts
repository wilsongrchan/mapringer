/**
 * The landing screen mockup (landing.html), from the owner's artwork: the game's
 * own globe, small and slowly turning where the artwork has its placeholder
 * ball, with the MapRinger lockup under it. No top or bottom bar.
 *
 * - A new player: a liquid-glass Play now under the wordmark.
 * - A returning player (has played before in this browser): the screen holds
 *   for a second, then Welcome back rises in under the wordmark, and it goes
 *   straight in.
 * Going in: the mark and the glow fade, the globe zooms in to the game's start
 * view, and the game takes over (where a new day asks to pick a map).
 *
 * ?new / ?returning force one or the other.
 */
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { applyMapStyle, GLOBE } from "./difficulty";
import { LANG, t } from "./i18n";
import { loadAllDays } from "./storage";

maplibregl.setWorkerUrl(maplibreWorkerUrl); // (as main.ts does)

const $ = (id: string) => document.getElementById(id)!;
const params = new URLSearchParams(location.search);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// one artwork-width (landing.css --u): the phone's width, or 46% of a wide screen's height
const unit = () => Math.min(innerWidth, innerHeight * 0.46);
// (main.ts wholeGlobeZoom: the game's start view)
const gameZoom = () => {
  const room = Math.max(160, Math.min(innerWidth, innerHeight - 260)) * 0.92;
  return Math.max(0.6, Math.min(2.2, Math.log2((room * Math.PI) / 512)));
};
const START: [number, number] = [114.3, 21.2]; // (where the game's globe starts: just south of Hong Kong)

/**
 * How wide the globe is drawn at `zoom`, in CSS px. MapLibre's globe has radius
 * 512 · 2^zoom / 2π / cos(centre latitude), seen through a perspective camera
 * 1.5 × the map's height from the centre (its default 36.87° field of view):
 * the visible edge is where the camera's sight line touches the sphere.
 */
function globeWidth(zoom: number, lat: number) {
  const f = 1.5 * innerHeight;
  const R = (512 * 2 ** zoom) / (2 * Math.PI) / Math.cos((lat * Math.PI) / 180);
  const x = R / (f + R);
  return 2 * f * (x / Math.sqrt(1 - x * x));
}

/**
 * The map is always drawn at the game's own start view, and the whole map layer
 * is shrunk (CSS) so the globe is the artwork's ball: 19.2% of --u across, its
 * centre at 44% of the height. Shrinking keeps it sharp; zooming in is just
 * scaling back up to 1, which lands exactly on the game's start view.
 */
function placeSmall() {
  const s = (unit() * 0.192) / globeWidth(gameZoom(), START[1]);
  $("globe").style.transform = `translateY(${-0.06 * innerHeight}px) scale(${s})`;
}

const map = new maplibregl.Map({
  container: $("globe"),
  style: { version: 8, sources: {}, layers: [], projection: GLOBE },
  center: START,
  zoom: gameZoom(),
  interactive: false,
  attributionControl: false,
  reduceMotion: false,
});
placeSmall();
applyMapStyle(map, "hard", LANG, () => ({ sources: {}, layers: [] })).then(tintBlue);

/**
 * A blue globe, like the artwork's ball, instead of the Hard map's grey and white:
 * the sea in the ball's blue, the land a pale blue-white. (This page only; the
 * game keeps its own map colours.)
 */
function tintBlue() {
  for (const l of map.getStyle().layers) {
    if (l.type === "background") map.setPaintProperty(l.id, "background-color", "#dce6f7");
    else if (l.type === "fill") map.setPaintProperty(l.id, "fill-color", "#4f86c6");
    else if (l.type === "line") map.setPaintProperty(l.id, "line-color", "#4f86c6");
  }
}
if (import.meta.env.DEV) (window as unknown as { __map: maplibregl.Map }).__map = map;

// turn slowly, like the Earth (a turn a minute), until it zooms in
let spinning = true;
let last = performance.now();
const spin = (now: number) => {
  if (!spinning) return;
  const c = map.getCenter();
  map.setCenter([c.lng - ((now - last) / 60000) * 360, c.lat]);
  last = now;
  requestAnimationFrame(spin);
};
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) requestAnimationFrame(spin);

addEventListener("resize", () => {
  if (!spinning) return;
  map.setZoom(gameZoom());
  placeSmall();
});

/** Into the game: the mark and glow fade, the globe zooms in to the game's start view, then the game. */
async function goIn() {
  spinning = false;
  $("landing").classList.add("zooming");
  const ZOOM_MS = 1600;
  // the globe grows back to full size (the game's start view), turning back to where the game starts
  $("globe").style.transform = "none";
  map.easeTo({ center: START, duration: ZOOM_MS, easing: (x) => 1 - (1 - x) ** 3 });
  await sleep(ZOOM_MS + 100);
  if (params.has("stay")) return; // (screenshots: stop at the zoomed-in globe)
  // the game (a mockup hand-off: it opens on its own globe, and a new day asks to pick a map)
  location.href = "./" + (LANG === "zh" ? "?lang=zh" : "");
}

const returning = params.has("returning") || (!params.has("new") && loadAllDays().length > 0);

if (returning) {
  // hold the screen a second, then Welcome back, then straight in
  await sleep(1000);
  const w = $("welcome");
  w.textContent = t("landingWelcome");
  w.hidden = false;
  await sleep(1400);
  await goIn();
} else {
  const play = $("play") as HTMLButtonElement;
  play.textContent = t("landingPlay");
  play.hidden = false;
  play.addEventListener("click", () => goIn(), { once: true });
}
