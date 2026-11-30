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
 * Until the tap the map is covered by a looping video of the same satellite globe
 * (public/landing/globe.mp4: scripts/render_landing_globe.mjs), so a globe is
 * there at once instead of tiles streaming in; the map turns in step with it
 * underneath and takes over at the same spot.
 */
import type * as maplibregl from "maplibre-gl";
import { t } from "./i18n";

const $ = (id: string) => document.getElementById(id)!;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// the globe video: one westward turn in GLOBE_TURN_S seconds from GLOBE_START_LNG, its globe
// GLOBE_FILL of the frame's width (scripts/render_landing_globe.mjs: keep in sync)
const GLOBE_TURN_S = 36;
const GLOBE_START_LNG = 114.3;
const GLOBE_FILL = 352 / 360;
const LAT = 21.2; // (the video's tilt, and the game's start view's)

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
  art.style.transform = transform(art);
  $("landing-glow-layer").style.transform = art.style.transform;
  // wide screens: the big artboard behind a globe pushed aside (style.css .space-art-wide: shown there only)
  const wide = $("space-art-wide");
  if (!wide.offsetWidth) return;
  wide.style.transform = transform(wide);
  if (f === 1) document.body.classList.add("art-wide-load"); // (in the game now: fetch it, for when it's needed)
  document.body.classList.toggle("art-wide", f === 1 && Math.abs(gx - W / 2) > 1);
}

/**
 * The video's perspective: its frames were drawn (dev/globe-frames.html) in a 360 px box with the
 * globe GLOBE_FILL of it, so the camera was close (1.5 × 360 px away) and you see less of the sphere
 * than the game's camera shows (owner: the globe "twitched inwards" as the map took over). While
 * landing, the map's field of view is widened to see the globe just as the video does, and going in
 * eases it back to the game's: `x` is the sine of the globe's angular radius, which sets how it looks.
 */
const VIDEO_Q = GLOBE_FILL / 3; // (radius / camera distance: 176 / 540)
const VIDEO_X = VIDEO_Q / Math.sqrt(1 + VIDEO_Q * VIDEO_Q);
function videoFov(map: maplibregl.Map) {
  const R = sphere(map.getZoom(), map.getCenter().lat);
  const f = (R * (1 - VIDEO_X)) / VIDEO_X; // (the camera distance that sees the globe as the video does)
  return (2 * Math.atan((0.5 * map.getContainer().clientHeight) / f) * 180) / Math.PI;
}

/**
 * The dev preview's time bar (dev/phone.html): hold the zoom at its start, play, pause, or drag it.
 * `t` is how far along it is (0…1).
 */
const clock = { t: 0, paused: false };
if (import.meta.env.DEV) {
  (window as unknown as { __landing: object }).__landing = {
    play: () => (clock.paused = false),
    pause: () => (clock.paused = true),
    seek: (t: number) => {
      clock.t = Math.max(0, Math.min(1, t));
      clock.paused = true;
    },
    state: () => ({ ...clock, zooming: document.body.classList.contains("landing-zoom") }),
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
  const was = new Map<string, { text: unknown; icon: unknown }>();
  const hide = () => {
    for (const l of map.getStyle()?.layers ?? []) {
      if (l.type !== "symbol" || was.has(l.id)) continue;
      was.set(l.id, { text: map.getPaintProperty(l.id, "text-opacity"), icon: map.getPaintProperty(l.id, "icon-opacity") });
      set(l.id, "text-opacity", 0);
      set(l.id, "icon-opacity", 0);
    }
  };
  map.on("styledata", hide);
  if (map.isStyleLoaded()) hide();
  return () => {
    map.off("styledata", hide);
    for (const [id, v] of was) {
      if (!map.getLayer(id)) continue;
      set(id, "text-opacity", v.text);
      set(id, "icon-opacity", v.icon);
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

  // the map's globe, seen as the video sees it, shrunk to the artwork's (its size, where it has it);
  // the video's the same
  const gameFov = map.getVerticalFieldOfView();
  const fit = () => {
    map.setVerticalFieldOfView(videoFov(map));
    const a = artGlobe();
    const r = globeRadiusPx(map);
    const shrunk = a.r / r;
    const transform = `translate(${a.x - innerWidth / 2}px, ${a.y - innerHeight / 2}px) scale(${shrunk})`;
    $("map").style.transform = transform;
    $("landing-globe-layer").style.transform = transform;
    const v = $("landing-globe");
    v.style.width = `${(2 * r) / GLOBE_FILL}px`;
    v.style.left = `${innerWidth / 2}px`;
    v.style.top = `${innerHeight / 2}px`;
  };
  fit();
  map.once("load", fit); // (again once the map's up)
  addEventListener("resize", fit);

  // the video: its first frame at once (the poster), then the loop
  const video = $("landing-globe") as HTMLVideoElement;
  video.poster = "landing/globe.jpg";
  video.src = "landing/globe.mp4";
  video.preload = "auto";
  if (!still()) video.play().catch(() => {}); // (reduced motion: the still globe)

  // the map turns with the video underneath (so its tiles are in by the tap)
  const lat = LAT;
  const videoLng = () => GLOBE_START_LNG - (360 * (video.currentTime % GLOBE_TURN_S)) / GLOBE_TURN_S;
  let following = true;
  const follow = () => {
    if (!following) return;
    map.setCenter([videoLng(), lat]);
    requestAnimationFrame(follow);
  };
  requestAnimationFrame(follow);

  // MapLibre's atmosphere, the haze round the globe (difficulty.ts globe(): "atmosphere-blend"): none
  // while the video shows (it's masked to the disc), then faded in with the zoom, not switched on
  // as the map takes over (owner, 2026-11-29). `k`: 0 none … 1 the style's own.
  // (the style's own is by zoom, 1 at the whole-globe view, where the growing ends: put back then)
  let sky: maplibregl.SkySpecification | undefined;
  let hazy = -1;
  const haze = (k: number) => {
    if (k === hazy || !map.isStyleLoaded()) return;
    sky ??= map.getSky() ?? {};
    hazy = k;
    map.setSky(k >= 1 ? sky : { ...sky, "atmosphere-blend": k });
  };

  return new Promise<void>((done) => {
    const goIn = async () => {
      following = false;
      removeEventListener("resize", fit);
      map.setCenter([videoLng(), lat]); // (the map takes over exactly where the video is)
      body.classList.add("landing-zoom"); // (style.css: the map shows, the video and the mark go)
      const to = target();
      const slow = import.meta.env.DEV && new URLSearchParams(location.search).has("landingslow") ? 6 : 1; // (dev: to check it frame by frame)
      // One move on one curve, measured in zoom levels: from the artwork's globe up to full size
      // (`grow`: the map's CSS shrink undone), then on with the map's own zoom down to where the
      // game starts (`zoomOn`: a ring, if there's one to play). It spins to the start on the way.
      haze(0);
      const spot = artGlobe();
      const z0 = map.getZoom();
      const fov0 = map.getVerticalFieldOfView(); // (the video's view: eased back to the game's as it grows)
      const rEnd = globeRadiusPx(map, z0, gameFov); // (the globe's size at the end of the growing)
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
      // the globe keeps turning at the video's speed as the move starts (the curve alone starts from
      // still: the spin stopped, then went again), that turn fading out by the end (t(1-t)²: its
      // speed at the start is the spin's, and it's gone, still, at the end)
      const spin = -(360 / (GLOBE_TURN_S * 1000)) * MS; // (degrees of longitude per whole move)
      // (with no spot to reach, it just keeps turning, slowing to rest: speed spin at the start, 0 at the end)
      const carry = (t: number) => (to.center ? spin * t * (1 - t) ** 2 : spin * (t - t * t / 2));
      const dx = spot.x - innerWidth / 2, dy = spot.y - innerHeight / 2;
      const layers = [$("map"), $("landing-globe-layer")];
      await new Promise<void>((settle) => {
        clock.t = 0;
        clock.paused = import.meta.env.DEV && localStorage.getItem("mapringer:dev-landing-hold") === "1";
        let last = performance.now();
        const frame = (now: number) => {
          if (!clock.paused) clock.t = Math.min(1, clock.t + (now - last) / MS);
          last = now;
          const t = clock.t;
          const z = curve(t) * total; // (how far along, in zoom levels)
          const zg = Math.min(z, grow); // (of which growing)
          // the globe grows from the artwork's to full size (`rho`, its radius on screen), its view
          // easing from the video's to the game's; the map's CSS shrink makes up the difference
          const fov = fov0 + (gameFov - fov0) * (grow > 0 ? zg / grow : 1);
          map.setVerticalFieldOfView(fov);
          const rho = spot.r * 2 ** zg;
          const scale = z < grow ? rho / globeRadiusPx(map, z0, fov) : 1;
          const f = rEnd > spot.r ? (rho - spot.r) / (rEnd - spot.r) : 1; // (the centre moves to the middle as it grows)
          haze(z < grow ? Math.round(f * 100) / 100 : 1); // (the atmosphere fades in as it grows: the video has none)
          // (never "none" mid-move: the browser would rebuild the map's layer, a hitch at full size)
          const transform = `translate(${dx * (1 - f)}px, ${dy * (1 - f)}px) scale(${scale})`;
          for (const el of layers) el.style.transform = transform;
          // (the artwork's globe goes with the map's, to where the game has it, zooming in with it)
          placeArt(map, f, 2 ** (ART_DEPTH * zg));
          map.jumpTo({ zoom: z0 + Math.max(0, z - grow), center: [from.lng + dLng * curve(t) + carry(t), from.lat + dLat * curve(t)] });
          if (t < 1 || clock.paused) requestAnimationFrame(frame);
          else {
            for (const el of layers) el.style.transform = "";
            map.setVerticalFieldOfView(gameFov);
            haze(1);
            artZoom = 2 ** (ART_DEPTH * grow); // (where the art's got to: the game keeps it)
            settle();
          }
        };
        requestAnimationFrame(frame);
      });
      // the labels come back once it's still (restyling every label layer mid-move would make it hitch)
      showLabels();
      body.classList.remove("landing", "landing-zoom", "landing-returning");
      body.classList.add("landed"); // (style.css: the game's UI fades in)
      $("landing").hidden = true;
      video.pause();
      video.removeAttribute("src");
      video.load(); // (lets the video go)
      setTimeout(() => body.classList.remove("landed"), 900);
      done();
    };

    if (returning) {
      // (after the logo's entrance, if any: --logo-end, style.css)
      const logoEnd = parseFloat(getComputedStyle(body).getPropertyValue("--logo-end")) || 1;
      sleep(logoEnd * 1000).then(async () => {
        const w = $("landing-welcome");
        w.textContent = t("landingWelcome");
        w.hidden = false;
        await sleep(1400);
        goIn();
      });
    } else {
      const play = $("landing-play") as HTMLButtonElement;
      play.textContent = t("landingPlay");
      play.hidden = false;
      play.addEventListener("click", goIn, { once: true });
    }
  });
}
