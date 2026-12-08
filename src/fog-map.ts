/**
 * The explored map (the top of the Trophies dialog): where your daily rings have been, the satellite
 * imagery; everywhere else, the Hard map (land, sea and rivers only). Behind the globe, the landing's
 * artwork (owner, 2026-12-07: each ring's circle, at the top of Trophies; then "the background art like
 * the landing", the Hard map against the satellite rather than a fog, and circles drawn on the globe).
 *
 * Two MapLibre maps in step: the Hard map (it takes the drags and zooms), and the satellite, never shown
 * itself: each frame it's painted onto a canvas over the Hard map through a mask of the rings' circles,
 * blurred, so each circle's edge fades (owner: a clipped edge was too harsh). The circles are worked
 * out on the globe (each ring's true circle, its points projected the way the map projects them, the
 * far side folded onto the globe's edge), so they turn with the globe and shrink into its edge.
 * Small in the dialog (still, the whole globe, your latest ring in front); tap it to open it over the
 * whole window, where it drags and zooms.
 */
import * as maplibregl from "maplibre-gl";
import { GLOBE, hardStyle, satelliteFirstStyle } from "./difficulty";
import { circleRing } from "./geo";
import { globeRadiusPx } from "./landing-screen";
import { LANG, t } from "./i18n";
import { ringFor } from "./puzzle";
import type { Result } from "./storage";
import artLandscape from "./assets/landing-landscape.jpg";
import artPortrait from "./assets/landing-portrait.jpg";

type FC = maplibregl.GeoJSONSourceSpecification["data"] & { type: "FeatureCollection" };

interface Spot {
  lng: number;
  lat: number;
  radiusKm: number;
}

/** The artboards (style.css :root): size, and where the painted globe is (radius 113 in both). */
const ART = {
  landscape: { url: artLandscape, w: 3820, h: 2140, gx: 1910, gy: 913 },
  portrait: { url: artPortrait, w: 1159, h: 2536, gx: 579, gy: 1111 },
};
const ART_GLOBE_R = 113;
/** Zoomed in, the art grows at this power of the globe's growth (as in the game: landing-screen.ts ART_DEPTH). */
const ART_DEPTH = 0.35;
/** A circle's points. */
const STEPS = 64;
/** Rings smaller than this on screen are left to the Hard map's dot (no satellite to see in them). */
const MIN_CLIP_PX = 2.5;
/** A circle's edge fades over this much of its radius on screen (the blur, px, at most FEATHER_MAX). */
const FEATHER = 0.2;
const FEATHER_MAX = 16;

let host: HTMLElement | null = null;
let base: maplibregl.Map | null = null; // the Hard map (below, interactive)
let sat: maplibregl.Map | null = null; // the satellite (above, clipped)
let satBox: HTMLElement | null = null;
let mix: HTMLCanvasElement | null = null; // (the satellite through the circles)
const maskCanvas = document.createElement("canvas");
let holes: { path: Path2D; r: number }[] = [];
let lastTop = 0;
let spots: Spot[] = [];
let circles: [number, number][][] = [];
let homeR = 0; // (the globe's radius at the home view: the art's scale is measured from it)

/** The explored map for these rings: one element, kept for the visit (drawn again, it's moved, not rebuilt). */
export function fogMap(rings: Result[]): HTMLElement {
  spots = rings.map((r) => ({ lng: r.lng, lat: r.lat, radiusKm: ringFor(r.puzzle, r.stage).radiusKm }));
  circles = spots.map((s) => circleRing({ lng: s.lng, lat: s.lat }, s.radiusKm, STEPS));
  if (!host) build();
  else {
    host.style.opacity = host.style.transform = host.style.maskImage = host.style.webkitMaskImage = ""; // (the dialog opens at the top)
    (base?.getSource("fog-dots") as maplibregl.GeoJSONSource | undefined)?.setData(centres());
    requestAnimationFrame(() => {
      resize();
      if (!host!.classList.contains("full")) home(false);
    });
  }
  return host!;
}

function centres(): FC {
  return {
    type: "FeatureCollection",
    features: spots.map((s) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [s.lng, s.lat] } })),
  };
}

/** Ours on the Hard map: a dot for each ring while the globe's small. */
const ringLayers = () => ({
  sources: {
    "fog-dots": { type: "geojson", data: centres() },
  } as maplibregl.StyleSpecification["sources"],
  layers: [
    {
      id: "fog-dots",
      type: "circle",
      source: "fog-dots",
      maxzoom: 4,
      paint: { "circle-radius": 2.5, "circle-color": "#e4572e", "circle-stroke-color": "#fff", "circle-stroke-width": 1 },
    },
  ] as maplibregl.LayerSpecification[],
});

function build() {
  host = document.createElement("div");
  host.className = "fog-map";
  const art = document.createElement("div");
  art.className = "fog-map-art";
  const baseBox = document.createElement("div");
  baseBox.className = "fog-map-globe";
  satBox = document.createElement("div");
  satBox.className = "fog-map-globe fog-map-sat";
  mix = document.createElement("canvas");
  mix.className = "fog-map-mix";
  // small: the whole thing is a button that opens it big
  const open = document.createElement("button");
  open.type = "button";
  open.className = "fog-map-open";
  open.setAttribute("aria-label", t("fogMapOpen"));
  const hint = document.createElement("span");
  hint.className = "fog-map-hint";
  hint.textContent = t("fogMapOpen");
  open.append(hint);
  open.addEventListener("click", () => setFull(true));
  const close = document.createElement("button");
  close.type = "button";
  close.className = "dialog-x fog-map-close";
  close.setAttribute("aria-label", t("closeLabel"));
  close.textContent = "✕";
  close.addEventListener("click", () => setFull(false));
  host.append(art, baseBox, satBox, mix, open, close);

  const last = spots[spots.length - 1];
  const common = {
    center: (last ? [last.lng, last.lat] : [114.3, 21.2]) as [number, number],
    zoom: 0,
    attributionControl: false as const,
    interactive: true,
    dragRotate: false,
    pitchWithRotate: false,
    reduceMotion: false,
  };
  base = new maplibregl.Map({ ...common, container: baseBox, style: { version: 8, sources: {}, layers: [], projection: GLOBE } });
  base.touchZoomRotate.disableRotation();
  setHandlers(false);
  // (the satellite with no haze of its own: the Hard map's is round the globe already)
  sat = new maplibregl.Map({ ...common, container: satBox, interactive: false, style: { ...satelliteFirstStyle(), sky: { "atmosphere-blend": 0 } } });
  if (import.meta.env.DEV) Object.assign(window, { __fogMap: base, __fogSat: sat }); // (headless checks)
  void hardStyle(LANG, ringLayers).then((style) => base?.setStyle(style));
  base.on("move", follow);
  // (every time the satellite draws: its tiles coming in, or following the Hard map)
  sat.on("render", paint);
  base.once("load", () => home(false));
  // (the dialog lays it out after it's made: size both once it has a size)
  new ResizeObserver(resize).observe(host);
}

function setHandlers(on: boolean) {
  if (!base) return;
  for (const h of [base.dragPan, base.scrollZoom, base.touchZoomRotate, base.doubleClickZoom, base.keyboard]) {
    if (on) h.enable();
    else h.disable();
  }
  if (on) base.touchZoomRotate.disableRotation();
}

function resize() {
  base?.resize();
  sat?.resize();
  follow();
}

/** The satellite map to where the Hard map is, in the same frame; then its circles, and the art. */
function follow() {
  if (!base || !sat || !satBox || !host) return;
  sat.jumpTo({ center: base.getCenter(), zoom: base.getZoom(), bearing: base.getBearing(), pitch: base.getPitch() });
  holes = circlesOnScreen();
  sat.redraw(); // (draws, and paints it through the circles: paint)
  placeArt();
}

/** The satellite through the rings' circles, their edges blurred (drawn straight after it renders, while its picture's still there). */
function paint() {
  if (!sat || !mix) return;
  const src = sat.getCanvas();
  const W = src.width, H = src.height;
  if (!W || !H) return;
  if (mix.width !== W || mix.height !== H) {
    mix.width = maskCanvas.width = W;
    mix.height = maskCanvas.height = H;
  }
  const k = W / (sat.getContainer().clientWidth || 1); // (device pixels per CSS px)
  const m = maskCanvas.getContext("2d")!;
  m.setTransform(1, 0, 0, 1, 0, 0);
  m.clearRect(0, 0, W, H);
  // (the blur is each circle's shadow: drawn off the canvas, its shadow thrown back onto it. A canvas
  // filter blur isn't drawn in every browser: the owner's showed hard edges; shadows blur everywhere)
  const off = W + 2000; // (device px)
  m.setTransform(k, 0, 0, k, -off, 0);
  m.fillStyle = "#000";
  m.shadowColor = "#000";
  m.shadowOffsetX = off;
  m.shadowOffsetY = 0;
  for (const h of holes) {
    m.shadowBlur = 2 * Math.min(h.r * FEATHER, FEATHER_MAX) * k; // (shadowBlur is twice the blur's spread)
    m.fill(h.path);
  }
  m.shadowBlur = 0;
  m.shadowColor = "transparent";
  const g = mix.getContext("2d")!;
  g.globalCompositeOperation = "source-over";
  g.clearRect(0, 0, W, H);
  if (!holes.length) return;
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = "destination-in";
  g.drawImage(maskCanvas, 0, 0);
  g.globalCompositeOperation = "source-over";
}

/** The rings' circles on screen, worked out on the globe (each its own path, and how big it is). */
function circlesOnScreen(): { path: Path2D; r: number }[] {
  const map = base!;
  const c = map.project(map.getCenter());
  const R = globeRadiusPx(map);
  const centre = map.getCenter();
  const rad = Math.PI / 180;
  const sinC = Math.sin(centre.lat * rad), cosC = Math.cos(centre.lat * rad);
  // (how far round towards you: < 0 is round the back of the globe)
  const toward = (lng: number, lat: number) => sinC * Math.sin(lat * rad) + cosC * Math.cos(lat * rad) * Math.cos((lng - centre.lng) * rad);
  const out: { path: Path2D; r: number }[] = [];
  for (const ring of circles) {
    let front = false;
    const pts: string[] = [];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [lng, lat] of ring) {
      let p = map.project([lng, lat]);
      if (toward(lng, lat) < 0) {
        // round the back: onto the globe's edge, the same way out from its middle
        const dx = p.x - c.x, dy = p.y - c.y;
        const len = Math.hypot(dx, dy) || 1;
        p = new maplibregl.Point(c.x + (dx / len) * R, c.y + (dy / len) * R);
      } else front = true;
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
      pts.push(`${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
    }
    const size = Math.max(maxX - minX, maxY - minY);
    if (!front || size < MIN_CLIP_PX * 2) continue;
    out.push({ path: new Path2D(`M${pts.join("L")}Z`), r: size / 2 });
  }
  return out;
}

/** The landing's artwork behind the globe: its painted globe on ours, growing slower than ours as you zoom in. */
function placeArt() {
  if (!base || !host) return;
  const art = host.querySelector<HTMLElement>(".fog-map-art")!;
  const w = host.clientWidth, h = host.clientHeight;
  if (!w || !h) return;
  const a = w / h >= 0.905 ? ART.landscape : ART.portrait;
  const R = globeRadiusPx(base);
  const r0 = homeR || R;
  const k = (r0 / ART_GLOBE_R) * Math.max(1, R / r0) ** ART_DEPTH;
  const s = Math.max(k, w / a.w, h / a.h); // (never smaller than the box)
  const c = base.project(base.getCenter());
  art.style.backgroundImage = `url("${a.url}")`;
  art.style.backgroundSize = `${a.w * s}px ${a.h * s}px`;
  art.style.backgroundPosition = `${c.x - a.gx * s}px ${c.y - a.gy * s}px`;
}

/** The whole globe, your latest ring in front. */
function home(animate: boolean) {
  if (!base) return;
  const last = spots[spots.length - 1];
  const box = base.getContainer();
  const w = box.clientWidth || 1, h = box.clientHeight || 1;
  // (the globe's radius ~40% of the short side)
  const zoom = Math.max(Math.log2((Math.min(w, h) * 0.4 * 2 * Math.PI) / 512), -2);
  const center = (last ? [last.lng, last.lat] : [114.3, 21.2]) as [number, number];
  // (the art's scale is measured from the whole globe at this size)
  homeR = globeRadiusPx(base, zoom);
  if (animate) base.easeTo({ center, zoom, duration: 600 });
  else base.jumpTo({ center, zoom });
  follow();
}

function setFull(on: boolean) {
  if (!host || !base) return;
  host.classList.toggle("full", on);
  host.style.opacity = host.style.transform = host.style.maskImage = host.style.webkitMaskImage = "";
  host.closest("dialog")?.classList.toggle("fog-full", on);
  setHandlers(on);
  requestAnimationFrame(() => {
    resize();
    home(!on);
    if (on) host!.querySelector<HTMLButtonElement>(".fog-map-close")?.focus();
  });
}

// ---- scrolling the trophies: the map scrolls away (fading as it goes), and, let go part way, the list
// glides on past it (you were scrolling down) or back to it (up): nothing changes size under your finger ----
function scroller(): HTMLElement | null {
  return host?.closest<HTMLElement>("dialog") ?? null;
}

/** How far the list scrolls for the map to be just gone under the dialog's title bar. */
function pastMap(d: HTMLElement): number {
  const head = d.querySelector<HTMLElement>(".dialog-head");
  const under = head ? head.getBoundingClientRect().bottom : d.getBoundingClientRect().top;
  return Math.max(0, d.scrollTop + host!.getBoundingClientRect().bottom + 14 - under);
}

/** The map fades and sinks a little as it scrolls away. */
function fadeOut(d: HTMLElement) {
  const end = pastMap(d) || 1;
  const f = Math.min(1, d.scrollTop / end);
  host!.style.opacity = String(1 - f * 0.85);
  host!.style.transform = f ? `scale(${1 - f * 0.06})` : "";
  // (under the dialog's title bar its top fades out, rather than showing through the bar's frosting
  // as a pale band with a hard line: owner, 2026-12-08)
  const head = d.querySelector<HTMLElement>(".dialog-head");
  const under = head ? head.getBoundingClientRect().bottom - host!.getBoundingClientRect().top : 0;
  const fade = under > 0 ? `linear-gradient(to bottom, transparent ${Math.max(0, under - 18)}px, #000 ${under + 14}px)` : "";
  host!.style.maskImage = host!.style.webkitMaskImage = fade;
}

let settleTimer = 0;
let lastDy = 0;
let touching = false;
let gliding = false;
function settle() {
  const d = scroller();
  if (!d || !host || touching || host.classList.contains("full")) return;
  const end = pastMap(d);
  const top = d.scrollTop;
  if (top <= 0 || top >= end - 1) return;
  gliding = true;
  d.scrollTo({ top: lastDy >= 0 ? end : 0, behavior: "smooth" });
  setTimeout(() => (gliding = false), 600);
}

document.addEventListener(
  "scroll",
  (e) => {
    const d = scroller();
    if (!d || e.target !== d || host!.classList.contains("full")) return;
    const top = d.scrollTop;
    if (top !== lastTop) lastDy = top - lastTop;
    lastTop = top;
    fadeOut(d);
    if (gliding) return;
    clearTimeout(settleTimer);
    settleTimer = window.setTimeout(settle, 140);
  },
  { capture: true, passive: true },
);
document.addEventListener("touchstart", () => (touching = true), { passive: true });
document.addEventListener(
  "touchend",
  () => {
    touching = false;
    clearTimeout(settleTimer);
    settleTimer = window.setTimeout(settle, 140);
  },
  { passive: true },
);

/** Close the big map (the dialog closing, or Escape while it's open). */
export function closeFogMap(): boolean {
  if (!host?.classList.contains("full")) return false;
  setFull(false);
  return true;
}
