/**
 * The landing screen, in the game itself (index.html #landing, the owner's
 * artwork MapRinger Landing.ai): the artwork's background, its globe a spinning
 * satellite globe, the MapRinger lockup under it. No top or bottom bar.
 *
 * - A new player: a liquid-glass Play now under the lockup.
 * - A returning player: the logo's just there; after a second Welcome back
 *   appears, left to right, and it goes straight in.
 *
 * The globe is the game's own map at its usual whole-globe view, shrunk (CSS) to
 * the artwork's globe. (MapLibre can't draw its globe that small itself.) Going
 * in is one continuous move: the globe grows back to full size, speeding up,
 * while it spins to where the game starts; then, if there's a ring to play, the
 * map itself zooms on down to it, slowing to rest, at the speed the growing left
 * off. The map only zooms once it's full size, so it's a globe all the way.
 *
 * It's the one globe from the page opening to the game (owner, 2026-11-29: not a video
 * or picture of one swapped for the map, which always showed as an overlay). It fades
 * in once its first tiles are in, so it's never a grey globe filling in, then turns.
 */
import type * as maplibregl from "maplibre-gl";
import { t } from "./i18n";
import { noHaze, SKY } from "./difficulty";

const $ = (id: string) => document.getElementById(id)!;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// the globe turns westward, once in GLOBE_TURN_S seconds, from GLOBE_START_LNG
const GLOBE_TURN_S = 36;
const GLOBE_START_LNG = 114.3;
const LAT = 21.2; // (the game's start view's)
/** The still's saved under this: it's only right for the same screen (size and pixel density). */
const STILL_KEY = "mapringer:landing-still";
const stillKey = () => `${innerWidth}x${innerHeight}@${devicePixelRatio}:1`; // (index.html: keep in sync)
const FADE_IN = 300; // (ms: the globe fading in, once its imagery's in: quick, it should just be there)
const SPIN_UP = 1200; // (ms: then it starts to turn, gently)
const LOAD_WAIT = 4000; // (ms: at most; slow tiles fill in after)

/** Where the artwork has its globe (style.css .landing-spot): its centre and radius, in CSS px. */
export function artGlobe() {
  const r = $("landing-spot").getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 };
}

/**
 * MapLibre's globe through its perspective camera: radius 512 · 2^zoom / 2π / cos(centre
 * latitude), seen from 1.5 × the map's height away (the default 36.87° field of view), so
 * its edge on screen is where the camera's sight line touches the sphere.
 */
const camera = (map: maplibregl.Map, fov = map.getVerticalFieldOfView()) =>
  (0.5 * map.getContainer().clientHeight) / Math.tan((fov * Math.PI) / 360); // (1.5 × the height at the default 36.87°)
// (MapLibre caps the latitude at 85.05° here: centred nearer a pole, uncapped, the globe came out
// several times too big, and the space glow's pink filled the screen)
const MAX_LAT = 85.051129;
const sphere = (zoom: number, lat: number) => (512 * 2 ** zoom) / (2 * Math.PI) / Math.cos((Math.min(Math.abs(lat), MAX_LAT) * Math.PI) / 180);

/** How big the globe is on screen (its radius, CSS px), at `zoom` and field of view `fov` (now's, by default). */
export function globeRadiusPx(map: maplibregl.Map, zoom = map.getZoom(), fov = map.getVerticalFieldOfView()): number {
  const f = camera(map, fov);
  const R = sphere(zoom, map.getCenter().lat);
  const x = R / (f + R);
  return (f * x) / Math.sqrt(1 - x * x);
}

/**
 * The artwork's globe (and its painted glow) behind the game's globe (owner, 2026-11-29: on desktop
 * the results column pushes the globe right, and the art's glow stayed in the middle). A globe's disc
 * sits at the middle of the map's padded area, wherever it's turned, so only the padding and the
 * window move it. The art moves there, grown just enough to still cover the window. `f`: how far
 * (0, the art where the landing has it, to 1).
 */
// Going in, the artwork zooms in too, about its globe, at a fraction of the globe's rate (owner,
// 2026-11-29: with the art still, it read as the globe inflating on a flat backdrop, not zooming
// in; at the globe's own rate, the art's glow filled the screen, "only purple": back to this):
// the globe grows g×, the art g^ART_DEPTH×. The game keeps the art that close, landing or not.
const ART_DEPTH = 0.35;
let artZoom: number | null = null; // (the game's: set going in, or worked out on a page without the landing)
/** How close the art is in the game: where going in from the landing leaves it. */
function gameArtZoom(map: maplibregl.Map) {
  // (the landing's globe grows from the artwork's to the game's whole-globe view: minZoom)
  return Math.max(1, globeRadiusPx(map, map.getMinZoom()) / artGlobe().r) ** ART_DEPTH;
}

export function placeArt(map: maplibregl.Map, f = 1, zoom = (artZoom ??= gameArtZoom(map))) {
  const s = artGlobe();
  const { left = 0, right = 0, top = 0, bottom = 0 } = map.getPadding();
  const W = innerWidth, H = innerHeight;
  const gx = left + (W - left - right) / 2;
  const gy = top + (H - top - bottom) / 2;
  /** Moved there, grown just enough (if at all) to cover the window. (Scaled about the artwork's globe: style.css transform-origin.) */
  const transform = (el: HTMLElement) => {
    const L = el.offsetLeft, T = el.offsetTop, R = L + el.offsetWidth, B = T + el.offsetHeight;
    const k = Math.max(1, gx / (s.x - L), (W - gx) / (R - s.x), gy / (s.y - T), (H - gy) / (B - s.y));
    return `translate(${(gx - s.x) * f}px, ${(gy - s.y) * f}px) scale(${Math.max(zoom, 1 + (k - 1) * f)})`;
  };
  const art = $("space-art");
  art.style.transform = transform(art); // (its breathing glow's inside it)
  // wide screens: the big artboard behind a globe pushed aside (style.css .space-art-wide: shown there only)
  const wide = $("space-art-wide");
  if (!wide.offsetWidth) return;
  wide.style.transform = transform(wide);
  if (f === 1) document.body.classList.add("art-wide-load"); // (in the game now: fetch it, for when it's needed)
  document.body.classList.toggle("art-wide", f === 1 && Math.abs(gx - W / 2) > 1);
}

/**
 * The landing's clock (runLanding): T, ms since the page opened. The dev preview's time bar
 * (dev/phone.html) can stop it, play it, or drag it anywhere from the first paint to the end of the
 * zoom (window.__landing).
 */
const WELCOME_HOLD = 1400; // (Welcome back shows this long before going in)
const clock = { T: 0, paused: false, scrubbed: false, welcomeAt: Infinity, zoomAt: Infinity, readyAt: Infinity, end: Infinity };
if (import.meta.env.DEV) {
  (window as unknown as { __landing: object }).__landing = {
    play: () => (clock.paused = false),
    pause: () => {
      clock.paused = true;
      clock.scrubbed = true;
    },
    seek: (T: number) => {
      clock.T = Math.max(0, Math.min(Number.isFinite(clock.end) ? clock.end : Infinity, T));
      clock.paused = true;
      clock.scrubbed = true;
    },
    state: () => ({ ...clock }),
  };
}

/** CSS's cubic-bezier(x1, y1, x2, y2) as an easing function. */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const at = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  return (x: number) => {
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 30; i++) {
      t = (lo + hi) / 2;
      if (at(x1, x2, t) < x) lo = t;
      else hi = t;
    }
    return at(y1, y2, t);
  };
}

/**
 * No labels on the small globe (they'd be specks): every symbol layer's text and
 * icons go clear while landing, including layers of a style that loads meanwhile.
 * The returned function brings them back (MapLibre fades them in).
 */
function hideLabels(map: maplibregl.Map): () => void {
  // (put back exactly what each layer had, whatever its type: undefined puts back the default)
  const set = map.setPaintProperty.bind(map) as (id: string, prop: string, value: unknown) => void;
  const get = map.getPaintProperty.bind(map) as (id: string, prop: string) => unknown;
  const was = new Map<string, Record<string, unknown>>();
  const hide = () => {
    for (const l of map.getStyle()?.layers ?? []) {
      // (labels; and country borders: the landing's small globe is just the earth)
      const props = l.type === "symbol" ? ["text-opacity", "icon-opacity"] : l.type === "line" && "source-layer" in l && l["source-layer"] === "boundary" ? ["line-opacity"] : null;
      if (!props || was.has(l.id)) continue;
      was.set(l.id, Object.fromEntries(props.map((p) => [p, get(l.id, p)])));
      for (const p of props) set(l.id, p, 0);
    }
  };
  map.on("styledata", hide);
  if (map.isStyleLoaded()) hide();
  return () => {
    map.off("styledata", hide);
    for (const [id, v] of was) {
      if (!map.getLayer(id)) continue;
      for (const [p, value] of Object.entries(v)) set(id, p, value);
    }
  };
}

/**
 * Show the landing until the player goes in, then zoom in to `target()`'s camera
 * (where the game starts: the whole globe, or a ring). Settles once it's there.
 */
export function runLanding(map: maplibregl.Map, returning: boolean, target: () => { center?: [number, number]; zoom: number }): Promise<void> {
  // (`center`: where to end up; none, it ends where the spin comes to rest)
  const body = document.body;
  body.classList.add("landing");
  $("landing").hidden = false;
  const showLabels = hideLabels(map);

  // the map's globe, shrunk to the artwork's (its size, where it has it)
  const fit = () => {
    const a = artGlobe();
    const r = globeRadiusPx(map);
    const shrunk = a.r / r;
    const transform = `translate(${a.x - innerWidth / 2}px, ${a.y - innerHeight / 2}px) scale(${shrunk})`;
    $("map").style.transform = transform;
  };
  fit();
  map.once("load", fit); // (again once the map's up)
  addEventListener("resize", fit);


  // MapLibre's atmosphere, the haze round the globe (difficulty.ts globe(): "atmosphere-blend"): none
  // on the landing's small globe (the artwork's globe has none), then faded in with the zoom, not
  // switched on (owner, 2026-11-29). `k`: 0 none … 1 the style's own.
  // (the style's own is by zoom, 1 at the whole-globe view, where the growing ends: put back then)
  // (none from the first frame: main.ts's first style has none, and noHaze keeps any style that
  // loads meanwhile clear; it only comes in going in)
  noHaze.on = true;
  let hazy = 0;
  const haze = (k: number) => {
    if (k === hazy || !map.isStyleLoaded()) return;
    hazy = k;
    map.setSky(k >= 1 ? SKY : { ...SKY, "atmosphere-blend": k });
  };

  // ---- one clock for the whole landing: T, ms since the page opened (the logo's entrance runs from
  // the first paint). Welcome back, the globe's turning, the zoom and its fades all go by it, so it
  // all stays in step, and the dev preview's time bar can stop or drag it (clock.T). ----
  const lat = LAT;
  const welcome = $("landing-welcome");
  const mark = document.querySelector<HTMLElement>(".landing-mark")!;
  const logoEnd = (parseFloat(getComputedStyle(body).getPropertyValue("--logo-end")) || 1) * 1000; // (style.css)
  const welcomeAt = returning ? logoEnd : Infinity; // (after the logo's entrance, if any)
  let zoomAt = returning ? logoEnd + WELCOME_HOLD : Infinity; // (a new player: when they tap Play now)
  clock.T = performance.now();
  clock.paused = import.meta.env.DEV && localStorage.getItem("mapringer:dev-landing-hold") === "1";
  clock.scrubbed = clock.paused;
  clock.welcomeAt = welcomeAt;
  clock.zoomAt = zoomAt;
  clock.end = Infinity;

  // the map's ready once its first tiles are in (readyAt): it fades in, then turns, speeding up
  // gently to its pace. Where it's turned to, and how fast, by the clock:
  let readyAt = Infinity;
  const speed = still() ? 0 : 360 / (GLOBE_TURN_S * 1000); // (degrees per ms; reduced motion: still)
  const turned = (T: number) => {
    const s = T - readyAt - FADE_IN;
    return s <= 0 ? 0 : speed * (s < SPIN_UP ? (s * s) / (2 * SPIN_UP) : s - SPIN_UP / 2);
  };
  const turnSpeed = (T: number) => Math.max(0, Math.min(1, (T - readyAt - FADE_IN) / SPIN_UP)) * speed;
  const lngAt = (T: number) => GLOBE_START_LNG - turned(T);
  // the still (index.html .landing-still): shown till the live globe's in over it; and, once the live
  // globe's drawn at its first angle, saved from it for next time (this screen's own pixels: then the
  // live one comes in over it with no change)
  const stillImg = $("landing-still") as HTMLImageElement;
  let saved = false;
  const saveStill = () => {
    try {
      const c = map.getCanvas();
      const k = c.width / c.clientWidth; // (device px per CSS px)
      const p = map.project(map.getCenter()); // (the globe's centre, in the map's own, unshrunk px)
      const r = globeRadiusPx(map);
      const size = Math.round(2 * artGlobe().r * devicePixelRatio);
      const out = document.createElement("canvas");
      out.width = out.height = size;
      out.getContext("2d")!.drawImage(c, (p.x - r) * k, (p.y - r) * k, 2 * r * k, 2 * r * k, 0, 0, size, size);
      localStorage.setItem(STILL_KEY, JSON.stringify({ key: stillKey(), src: out.toDataURL("image/png") }));
    } catch {
      /* (no storage: the default still next time) */
    }
  };

  /** The zoom starts at zoomAt, but not before the globe's showing (a slow load: Welcome back waits). */
  const zoomStart = () => Math.max(zoomAt, readyAt + FADE_IN);

  type Zoom = { MS: number; draw: (ms: number) => void };
  let zoom: Zoom | null = null;
  /** The zoom in, worked out as it starts: from where the globe's turned to now, to target()'s camera. */
  const planZoom = (): Zoom => {
    removeEventListener("resize", fit);
    const startT = zoomStart();
    map.setCenter([lngAt(startT), lat]);
    haze(0);
    const to = target();
    const slow = import.meta.env.DEV && new URLSearchParams(location.search).has("landingslow") ? 6 : 1; // (dev: to check it frame by frame)
    // One move on one curve, measured in zoom levels: from the artwork's globe up to full size
    // (`grow`), then on with the map's own zoom down to where the game starts (`zoomOn`: a ring, if
    // there's one to play), turning on the way.
    const spot = artGlobe();
    const z0 = map.getZoom();
    const rEnd = globeRadiusPx(map, z0); // (the globe's size at the end of the growing)
    const grow = Math.log2(rEnd / spot.r);
    const zoomOn = Math.max(0, to.zoom - z0);
    const total = grow + zoomOn;
    const MS = (1400 + 220 * total) * slow;
    const from = map.getCenter();
    // to a given spot (the tutorial's Hong Kong): westward, the way the globe's already turning,
    // unless that's the long way round by far (turning back reads as the spin stopping)
    const west = (((from.lng - (to.center?.[0] ?? from.lng)) % 360) + 360) % 360;
    const dLng = !to.center ? 0 : west <= 200 ? -west : 360 - west;
    const dLat = (to.center?.[1] ?? from.lat) - from.lat;
    const curve = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
    // the globe keeps turning at its pace as the move starts (the curve alone starts from still: the
    // spin stopped, then went again), that turn fading out by the end (t(1-t)²: its speed at the
    // start is the spin's, and it's gone, still, at the end)
    const spin = -turnSpeed(startT) * MS; // (degrees of longitude per whole move)
    // (with no spot to reach, it just keeps turning, slowing to rest: speed spin at the start, 0 at the end)
    const carry = (t: number) => (to.center ? spin * t * (1 - t) ** 2 : spin * (t - (t * t) / 2));
    const dx = spot.x - innerWidth / 2, dy = spot.y - innerHeight / 2;
    const ease = (x: number) => x * x * (3 - 2 * x);
    return {
      MS,
      draw: (ms) => {
        const t = Math.min(1, ms / MS);
        // the logo and Welcome back fade and sink away
        const m = ease(Math.min(1, ms / 600));
        mark.style.transition = "none";
        mark.style.opacity = String(1 - m);
        mark.style.transform = `translateX(-50%) translateY(${10 * m}px) scale(${1 - 0.06 * m})`;
        const z = curve(t) * total; // (how far along, in zoom levels)
        const zg = Math.min(z, grow); // (of which growing)
        // the globe grows from the artwork's to full size (`rho`, its radius on screen): the map's
        // CSS shrink, undone
        const rho = spot.r * 2 ** zg;
        const scale = z < grow ? rho / rEnd : 1;
        const f = rEnd > spot.r ? (rho - spot.r) / (rEnd - spot.r) : 1; // (the centre moves to the middle as it grows)
        haze(z < grow ? Math.round(f * 100) / 100 : 1); // (the atmosphere fades in as it grows)
        // (never "none" mid-move: the browser would rebuild the map's layer, a hitch at full size)
        $("map").style.transform = `translate(${dx * (1 - f)}px, ${dy * (1 - f)}px) scale(${scale})`;
        // (the artwork's globe goes with the map's, to where the game has it, zooming in with it)
        placeArt(map, f, 2 ** (ART_DEPTH * zg));
        map.jumpTo({ zoom: z0 + Math.max(0, z - grow), center: [from.lng + dLng * curve(t) + carry(t), from.lat + dLat * curve(t)] });
        artZoom = 2 ** (ART_DEPTH * grow); // (where the art gets to: the game keeps it)
      },
    };
  };
  /** (dev: dragged back to before the zoom: the landing as it was) */
  const unZoom = () => {
    zoom = null;
    body.classList.remove("landing-zoom");
    for (const el of [$("map"), mark]) el.removeAttribute("style");
    $("space-art").style.transform = $("space-art-wide").style.transform = "";
    fit();
    addEventListener("resize", fit);
    haze(0);
  };

  // (dev, scrubbing: the page's CSS animations, the logo's entrance, Welcome back's sweep, the
  // breathing, follow the clock too; each runs from when it started, Welcome back's from welcomeAt)
  const animFrom = new WeakMap<Animation, number>();
  const syncAnimations = () => {
    for (const a of document.getAnimations()) {
      if (!("animationName" in a)) continue; // (CSS animations; not transitions)
      let from = animFrom.get(a);
      if (from === undefined) {
        const el = (a.effect as KeyframeEffect | null)?.target as Element | null;
        from = el && welcome.contains(el) ? welcomeAt : typeof a.startTime === "number" ? a.startTime : clock.T;
        animFrom.set(a, from);
      }
      a.pause();
      a.currentTime = Math.max(0, clock.T - from);
    }
  };

  return new Promise<void>((done) => {
    const finish = () => {
      $("map").style.transform = "";
      $("map").style.opacity = "";
      haze(1);
      noHaze.on = false;
      // the labels come back once it's still (restyling every label layer mid-move would make it hitch)
      showLabels();
      body.classList.remove("landing", "landing-zoom", "landing-returning");
      body.classList.add("landed"); // (style.css: the game's UI fades in)
      $("landing").hidden = true;
      mark.removeAttribute("style");
      if (clock.scrubbed) for (const a of document.getAnimations()) a.play(); // (dev: the game's own run on)
      setTimeout(() => body.classList.remove("landed"), 900);
      clock.end = clock.T;
      done();
    };

    const T0 = clock.T;
    let last = performance.now();
    const tick = (now: number) => {
      if (!clock.paused) clock.T += now - last;
      last = now;
      const T = clock.T;
      if (clock.scrubbed) syncAnimations();
      // the globe's imagery in (main.ts starts it with the map: difficulty.ts satelliteFirstStyle),
      // or waited long enough: it fades in
      if (readyAt === Infinity && ((map.getSource("mr-satellite") && map.isSourceLoaded("mr-satellite")) || T - T0 > LOAD_WAIT)) {
        readyAt = clock.readyAt = T;
      }
      // Welcome back, once the logo's there
      if (returning) {
        if (T >= welcomeAt && welcome.hidden) {
          welcome.textContent = t("landingWelcome");
          welcome.hidden = false;
        } else if (T < welcomeAt && !welcome.hidden) welcome.hidden = true;
      }
      const start = zoomStart();
      if (T < start) {
        if (zoom) unZoom();
        // the globe fades in once it's ready, then turns
        const shown = Math.max(0, Math.min(1, (T - readyAt) / FADE_IN));
        $("map").style.opacity = String(0.01 + 0.99 * shown * shown * (3 - 2 * shown));
        stillImg.style.visibility = shown < 1 ? "" : "hidden";
        if (readyAt < Infinity && !saved && turned(T) === 0) {
          saved = true;
          map.once("render", saveStill); // (in the frame it's drawn: the canvas is still readable then)
          map.triggerRepaint();
        }
        map.setCenter([lngAt(T), lat]);
      } else {
        if (!zoom) {
          zoom = planZoom();
          $("map").style.opacity = "1";
          stillImg.style.visibility = "hidden";
          body.classList.add("landing-zoom"); // (style.css: no more taps on the landing)
          clock.zoomAt = start;
          clock.end = start + zoom.MS;
        }
        zoom.draw(T - start);
        if (T >= clock.end && !clock.paused) return finish();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    if (!returning) {
      const play = $("landing-play") as HTMLButtonElement;
      play.textContent = t("landingPlay");
      play.hidden = false;
      play.addEventListener("click", () => (zoomAt = clock.zoomAt = clock.T), { once: true });
    }
  });
}
