/**
 * The explored map (the top of the Trophies dialog): a flat world map, the satellite imagery where your
 * daily rings have been, the Hard map (land, sea and rivers only) everywhere else (owner, 2026-12-07/08:
 * each ring's circle; the Hard map against the satellite, not a fog; a flat map, not a globe; Equal
 * Earth was wanted, but MapLibre only draws Mercator flat, so Mercator).
 *
 * Two MapLibre maps in step: the Hard map (it takes the drags and zooms), and the satellite, never shown
 * itself: each frame it's painted onto a canvas over the Hard map through a mask of the rings' circles,
 * blurred, so each circle's edge fades (owner: a clipped edge was too harsh). Each circle is the ring's
 * true circle, its points projected the way the map projects them, so it's the shape the map draws.
 * It never zooms out past the whole world filling its box; pushed further it squeezes and springs back,
 * like the game's globe, the landing's artwork behind. Small in the dialog (your latest ring in the
 * middle); tap it to open it over the whole window, where it drags and zooms.
 */
import * as maplibregl from "maplibre-gl";
import { hardStyle, satelliteFirstStyle } from "./difficulty";
import { circleRing } from "./geo";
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

/** The artboards (style.css :root): size, and where the painted globe is (the art's middle, for us). */
const ART = {
  landscape: { url: artLandscape, w: 3820, h: 2140, gx: 1910, gy: 913 },
  portrait: { url: artPortrait, w: 1159, h: 2536, gx: 579, gy: 1111 },
};
/** How much more than just covering the box the art is drawn (1.15 was too blue; its globe matched to the globe's, too purple and grainy: owner). */
const ART_ZOOM = 1.6;
/** Flat: the map projection for both maps. */
const FLAT = { type: "mercator" } as const;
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
let spots: Spot[] = [];
let circles: [number, number][][] = [];

/** The explored map for these rings: one element, kept for the visit (drawn again, it's moved, not rebuilt). */
export function fogMap(rings: Result[]): HTMLElement {
  spots = rings.map((r) => ({ lng: r.lng, lat: r.lat, radiusKm: ringFor(r.puzzle, r.stage).radiusKm }));
  circles = spots.map((s) => circleRing({ lng: s.lng, lat: s.lat }, s.radiusKm, STEPS));
  if (!host) build();
  else {
    host.style.maskImage = host.style.webkitMaskImage = "";
    shutTo(false, false); // (the dialog opens at the top, the map open)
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

/** Ours on the Hard map: a dot for each ring while the map's zoomed out. */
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
  base = new maplibregl.Map({ ...common, container: baseBox, style: { version: 8, sources: {}, layers: [], projection: FLAT } });
  base.touchZoomRotate.disableRotation();
  setHandlers(false);
  const { sky: _sky, ...satStyle } = satelliteFirstStyle();
  sat = new maplibregl.Map({ ...common, container: satBox, interactive: false, style: { ...satStyle, projection: FLAT } });
  if (import.meta.env.DEV) Object.assign(window, { __fogMap: base, __fogSat: sat }); // (headless checks)
  void hardStyle(LANG, ringLayers).then(({ sky: _sky, ...style }) => base?.setStyle({ ...style, projection: FLAT }));
  base.on("move", follow);
  squeezeAtLimit(baseBox);
  // (every time the satellite draws: its tiles coming in, or following the Hard map)
  sat.on("render", paint);
  base.once("load", () => home(false));
  // (the dialog lays it out after it's made: size both once it has a size)
  new ResizeObserver(resize).observe(host);
}

/**
 * Zooming out past the whole world, as the game's globe does (main.ts): the map and its satellite
 * patches squeeze a little smaller, the art behind,, harder the further you push, then spring back with a small overshoot
 * when you let go. Wheel / trackpad pinch and two-finger pinch.
 */
function squeezeAtLimit(box: HTMLElement) {
  const MAX_SQUEEZE = 0.14;
  const SPRING = "transform 560ms cubic-bezier(0.34, 1.56, 0.64, 1)";
  let squeeze = 0;
  let letGo = 0;
  const atMin = () => !!base && base.getZoom() <= base.getMinZoom() + 0.02;
  const paint = (spring: boolean) => {
    if (!base || !host) return;
    for (const el of [base.getCanvas(), mix, host.querySelector<HTMLElement>(".fog-map-art")]) {
      if (!el) continue;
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
  box.addEventListener(
    "wheel",
    (e) => {
      if (e.deltaY <= 0 || !atMin() || !host?.classList.contains("full")) return;
      const x = (e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) / (e.ctrlKey ? 120 : 700);
      squeeze += (1 - squeeze) * Math.min(1, x);
      paint(false);
      clearTimeout(letGo);
      letGo = window.setTimeout(springBack, 160); // (the wheel has no "let go": a pause is one)
    },
    { passive: true },
  );
  let pinchAtMin: number | null = null;
  const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  box.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches.length !== 2 || !host?.classList.contains("full")) return;
      const d = spread(e.touches);
      if (!atMin()) return void (pinchAtMin = null);
      if (pinchAtMin === null || d > pinchAtMin) pinchAtMin = d;
      const x = 1 - d / pinchAtMin;
      squeeze = x / (x + 0.35);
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

/** The rings' circles on screen (each its own path, and how big it is); near the date line, on both sides. */
function circlesOnScreen(): { path: Path2D; r: number }[] {
  const map = base!;
  const box = map.getContainer();
  const w = box.clientWidth, h = box.clientHeight;
  const world = 512 * 2 ** map.getZoom(); // (the world's width on screen: the map wraps round)
  const out: { path: Path2D; r: number }[] = [];
  for (const ring of circles) {
    const pts: string[] = [];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [lng, lat] of ring) {
      const p = map.project([lng, lat]);
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
      pts.push(`${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
    }
    const size = Math.max(maxX - minX, maxY - minY);
    if (size < MIN_CLIP_PX * 2 || maxY < 0 || minY > h) continue;
    const path = new Path2D(`M${pts.join("L")}Z`);
    // (this copy of the world, and the ones either side that are on screen)
    for (let k = -2; k <= 2; k++) {
      const dx = k * world;
      if (maxX + dx < 0 || minX + dx > w) continue;
      if (!k) out.push({ path, r: size / 2 });
      else {
        const copy = new Path2D();
        copy.addPath(path, new DOMMatrix().translate(dx, 0));
        out.push({ path: copy, r: size / 2 });
      }
    }
  }
  return out;
}

/** The landing's artwork behind the map (seen as it squeezes at the zoom limit): its middle in the box's. */
function placeArt() {
  if (!host) return;
  const art = host.querySelector<HTMLElement>(".fog-map-art")!;
  const w = art.clientWidth, h = art.clientHeight; // (the art's box: the map's own can be part shut)
  if (!w || !h) return;
  const a = w / h >= 0.905 ? ART.landscape : ART.portrait;
  const s = Math.max(w / 2 / a.gx, w / 2 / (a.w - a.gx), h / 2 / a.gy, h / 2 / (a.h - a.gy)) * ART_ZOOM;
  art.style.backgroundImage = `url("${a.url}")`;
  art.style.backgroundSize = `${a.w * s}px ${a.h * s}px`;
  art.style.backgroundPosition = `${w / 2 - a.gx * s}px ${h / 2 - a.gy * s}px`;
}

/** The whole world filling the box (no zooming out past it), your latest ring in the middle. */
function home(animate: boolean) {
  if (!base) return;
  const last = spots[spots.length - 1];
  const box = base.getContainer();
  const w = box.clientWidth || 1, h = box.clientHeight || 1;
  // (the world, square in this projection, as wide and as tall as the box at least)
  const zoom = Math.max(Math.log2(Math.max(w, h) / 512), -2);
  const center = (last ? [last.lng, Math.max(-50, Math.min(60, last.lat))] : [114.3, 21.2]) as [number, number];
  base.setMinZoom(zoom);
  sat?.setMinZoom(zoom);
  if (animate) base.easeTo({ center, zoom, duration: 600 });
  else base.jumpTo({ center, zoom });
  follow();
}

function setFull(on: boolean) {
  if (!host || !base) return;
  if (on) shutTo(false, false);
  host.classList.toggle("full", on);
  host.style.maskImage = host.style.webkitMaskImage = "";
  host.closest("dialog")?.classList.toggle("fog-full", on);
  setHandlers(on);
  requestAnimationFrame(() => {
    resize();
    home(!on);
    if (on) host!.querySelector<HTMLButtonElement>(".fog-map-close")?.focus();
  });
}

// ---- scrolling the trophies: the map slides shut like the results panel (main.ts sheet): pushed up
// from the top of the list, its height follows the finger (and the list on past it); let go, it eases
// open or shut, a flick or how far it went deciding. Pulled down at the top of the list, it slides open
// again. A trackpad or wheel: one gesture, one move. (Owner, 2026-12-08: scrolling it away and
// snapping, the browser's or a glide of our own, wasn't smooth.) ----
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const MS = 320;
const GAP = 14; // (the space under it, which shuts with it)
let shut = false;
let settle = 0;

function scroller(): HTMLElement | null {
  return host?.closest<HTMLElement>("dialog") ?? null;
}
const openH = () => parseFloat(getComputedStyle(host!).getPropertyValue("--fog-h")) || 210;

/** How open the map is, in px of its height (0 shut … openH), without animating. */
function paintOpen(h: number) {
  const H = openH();
  const p = Math.max(0, Math.min(1, h / H));
  host!.style.height = `${Math.max(0, h)}px`;
  host!.style.marginBottom = `${GAP * p}px`;
  host!.style.opacity = String(Math.min(1, p * 1.6));
}

/** Slide open or shut, from wherever it is now. */
function shutTo(to: boolean, animate = true) {
  if (!host) return;
  clearTimeout(settle);
  shut = to;
  host.classList.toggle("shut", to);
  const done = () => {
    host!.style.transition = "";
    if (!shut) host!.style.height = host!.style.marginBottom = host!.style.opacity = "";
  };
  if (!animate) {
    host.style.transition = "";
    if (to) paintOpen(0);
    done();
    return;
  }
  paintOpen(host.offsetHeight); // (from where it is)
  void host.offsetHeight;
  host.style.transition = `height ${MS}ms ${EASE}, margin-bottom ${MS}ms ${EASE}, opacity ${MS}ms ${EASE}`;
  paintOpen(to ? 0 : openH());
  settle = window.setTimeout(done, MS + 20);
}

/** The map's in play: in the open dialog, small, showing. */
function live(target: EventTarget | null): HTMLElement | null {
  const d = scroller();
  if (!d || !host || host.classList.contains("full") || !host.offsetParent || !(target instanceof Node) || !d.contains(target)) return null;
  return d;
}

type Drag = { id: number; x: number; y: number; h: number; top: number; lastY: number; lastT: number; v: number; on: boolean | null };
let drag: Drag | null = null;

document.addEventListener(
  "touchstart",
  (e) => {
    const d = live(e.target);
    if (!d || e.touches.length !== 1) return void (drag = null);
    const t = e.touches[0];
    drag = { id: t.identifier, x: t.clientX, y: t.clientY, h: 0, top: d.scrollTop, lastY: t.clientY, lastT: e.timeStamp, v: 0, on: null };
  },
  { capture: true, passive: true },
);

document.addEventListener(
  "touchmove",
  (e) => {
    const d = live(e.target);
    if (!drag || !d) return;
    const t = [...e.touches].find((x) => x.identifier === drag!.id);
    if (!t) return;
    const dy = t.clientY - drag.y;
    if (drag.on === null) {
      if (!dy || Math.abs(dy) < Math.abs(t.clientX - drag.x)) return void (Math.abs(t.clientX - drag.x) > 4 && (drag.on = false));
      // at the top of the list: up shuts an open map, down opens a shut one
      drag.on = d.scrollTop <= 0 && (shut ? dy > 0 : dy < 0);
      if (!drag.on) return;
      clearTimeout(settle);
      host!.style.transition = "";
      drag.h = host!.offsetHeight;
      drag.y = t.clientY; // (follow from here)
      drag.top = 0;
    }
    if (!drag.on) return;
    e.preventDefault(); // (we move it, not the browser)
    const dt = Math.max(1, e.timeStamp - drag.lastT);
    drag.v = 0.7 * ((t.clientY - drag.lastY) / dt) + 0.3 * drag.v; // px/ms, + is down
    drag.lastY = t.clientY;
    drag.lastT = e.timeStamp;
    const H = openH();
    let h = drag.h + (t.clientY - drag.y);
    if (h > H) h = H + (h - H) * 0.25; // (a little give past open)
    paintOpen(Math.max(0, h));
    // pushed on past shut, the list scrolls on with the finger
    d.scrollTop = h < 0 ? -h : 0;
  },
  { capture: true, passive: false },
);

const release = () => {
  const g = drag;
  drag = null;
  if (!g?.on || !host) return;
  const FLICK = 0.4; // px/ms
  const p = host.offsetHeight / openH();
  const to = g.v < -FLICK ? true : g.v > FLICK ? false : shut ? p < 0.25 : p < 0.75;
  shutTo(to);
  // a flick up on past it carries the list on a little
  const d = scroller();
  if (to && d && g.v < -FLICK && d.scrollTop > 0) d.scrollBy({ top: Math.min(400, -g.v * 220), behavior: "smooth" });
};
document.addEventListener("touchend", release, { capture: true, passive: true });
document.addEventListener("touchcancel", release, { capture: true, passive: true });

let wheelSum = 0;
let wheelUsed = false;
let wheelQuiet = 0;
document.addEventListener(
  "wheel",
  (e) => {
    const d = live(e.target);
    if (!d || e.ctrlKey || d.scrollTop > 0) return;
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    if (shut ? dy >= 0 : dy <= 0) return; // (the list's own scroll)
    e.preventDefault();
    clearTimeout(wheelQuiet);
    wheelQuiet = window.setTimeout(() => ((wheelSum = 0), (wheelUsed = false)), 220);
    if (wheelUsed) return;
    wheelSum += dy;
    if (wheelSum > 30 && !shut) shutTo(true);
    else if (wheelSum < -30 && shut) shutTo(false);
    else return;
    wheelUsed = true;
  },
  { capture: true, passive: false },
);

// (scrolled with the map still open (the keyboard, a scrollbar), its top fades under the dialog's
// title bar rather than showing through the bar as a pale band with a hard line: owner, 2026-12-08)
document.addEventListener(
  "scroll",
  (e) => {
    const d = scroller();
    if (!d || e.target !== d || host!.classList.contains("full")) return;
    const head = d.querySelector<HTMLElement>(".dialog-head");
    const under = head ? head.getBoundingClientRect().bottom - host!.getBoundingClientRect().top : 0;
    const fade = under > 0 ? `linear-gradient(to bottom, transparent ${Math.max(0, under - 18)}px, #000 ${under + 14}px)` : "";
    host!.style.maskImage = host!.style.webkitMaskImage = fade;
  },
  { capture: true, passive: true },
);

/** Close the big map (the dialog closing, or Escape while it's open). */
export function closeFogMap(): boolean {
  if (!host?.classList.contains("full")) return false;
  setFull(false);
  return true;
}
