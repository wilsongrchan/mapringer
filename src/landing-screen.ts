/**
 * The landing screen, in the game itself (index.html #landing, the owner's
 * artwork MapRinger Landing.ai): the game's own globe, shrunk to the artwork's
 * ball in the middle of a breathing glow, with the MapRinger lockup under it.
 * No top or bottom bar.
 *
 * - A new player: a liquid-glass Play now under the lockup.
 * - A returning player: the screen holds for a second, then Welcome back rises
 *   in under the lockup, and it goes straight in.
 *
 * Going in, there's no page change: the globe grows back to full size (it was
 * the game's map all along, shrunk with CSS) while the glow rushes past and the
 * landing fades, then the game's own UI fades in and the game carries on from
 * there (the tutorial, the map pick, or today's rings). The returned promise
 * settles then.
 */
import type * as maplibregl from "maplibre-gl";
import { t } from "./i18n";

const $ = (id: string) => document.getElementById(id)!;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** One artwork-width (style.css --landing-u): the phone's width, or 46% of a wide screen's height. */
const unit = () => Math.min(innerWidth, innerHeight * 0.46);

/**
 * How wide MapLibre draws the globe, in CSS px: radius 512 · 2^zoom / 2π / cos(centre
 * latitude), seen through its perspective camera 1.5 × the map's height from the
 * centre (the default 36.87° field of view): the edge is where the camera's sight
 * line touches the sphere. (main.ts placeSpaceGlow uses the same.)
 */
export function globeRadiusPx(map: maplibregl.Map): number {
  const f = 1.5 * map.getContainer().clientHeight;
  const R = (512 * 2 ** map.getZoom()) / (2 * Math.PI) / Math.cos((map.getCenter().lat * Math.PI) / 180);
  const x = R / (f + R);
  return (f * x) / Math.sqrt(1 - x * x);
}

/** Shrink the whole map so the globe is the artwork's ball: 19.2% of a width across, centred at 44% of the height. */
function shrink(map: maplibregl.Map) {
  const s = (unit() * 0.192) / (2 * globeRadiusPx(map));
  $("map").style.transform = `translateY(${-0.06 * innerHeight}px) scale(${s})`;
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

export function runLanding(map: maplibregl.Map, returning: boolean): Promise<void> {
  const body = document.body;
  const showLabels = hideLabels(map);
  body.classList.add("landing");
  $("landing").hidden = false;
  shrink(map);
  const onResize = () => shrink(map);
  addEventListener("resize", onResize);

  // the globe turns slowly, like the Earth (a turn a minute)
  const home = map.getCenter();
  let spinning = !still();
  let last = performance.now();
  const spin = (now: number) => {
    if (!spinning) return;
    const c = map.getCenter();
    map.setCenter([c.lng - ((now - last) / 60000) * 360, c.lat]);
    last = now;
    requestAnimationFrame(spin);
  };
  requestAnimationFrame(spin);

  return new Promise<void>((done) => {
    const goIn = async () => {
      spinning = false;
      removeEventListener("resize", onResize);
      const ZOOM_MS = 1600;
      body.classList.add("landing-zoom");
      $("map").style.transform = ""; // (style.css: grows back over ZOOM_MS)
      map.easeTo({ center: home, duration: ZOOM_MS, easing: (x) => 1 - (1 - x) ** 3 });
      setTimeout(showLabels, ZOOM_MS * 0.55); // (the labels fade back in as the globe nears full size)
      await sleep(ZOOM_MS);
      // the game's UI fades in, and the game carries on
      body.classList.remove("landing", "landing-zoom");
      body.classList.add("landed");
      $("landing").hidden = true;
      setTimeout(() => body.classList.remove("landed"), 900);
      done();
    };

    if (returning) {
      sleep(1000).then(async () => {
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
