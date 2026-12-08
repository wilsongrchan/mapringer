import type * as maplibregl from "maplibre-gl";
import { t, type Lang } from "./i18n";

export type Difficulty = "easy" | "standard" | "hard";

/** The map each of the day's rings is played on: ring 1 Easy, ring 2 Standard, ring 3 Hard. */
export const DIFFICULTIES: Record<Difficulty, { label: string; blurb: string }> = {
  easy: { label: t("diffEasy"), blurb: t("blurbEasy") },
  standard: { label: t("diffStandard"), blurb: t("blurbStandard") },
  hard: { label: t("diffHard"), blurb: t("blurbHard") },
};

const OFM = "https://tiles.openfreemap.org/styles";

type StyleSpec = maplibregl.StyleSpecification;
type LayerSpec = maplibregl.LayerSpecification;

const srcLayer = (l: LayerSpec) => ("source-layer" in l ? l["source-layer"] : undefined);

/**
 * Easy: satellite imagery with country borders and place / water names on top
 * (a "hybrid" view), built from the Liberty style's label and border layers.
 */
function satellite(style: StyleSpec): StyleSpec {
  const labels = style.layers
    .filter(
      (l) =>
        (l.type === "line" && srcLayer(l) === "boundary") ||
        (l.type === "symbol" && (srcLayer(l) === "place" || srcLayer(l) === "water_name")),
    )
    .map((l): LayerSpec => {
      if (l.type === "line") return { ...l, paint: { ...l.paint, "line-color": "rgba(255,255,255,0.75)" } };
      if (l.type === "symbol")
        return {
          ...l,
          paint: { ...l.paint, "text-color": "#ffffff", "text-halo-color": "rgba(0,0,0,0.8)", "text-halo-width": 1.5 },
        };
      return l;
    });
  return {
    ...style,
    sources: { ...style.sources, "mr-satellite": { ...SATELLITE } },
    layers: [{ id: "mr-satellite", type: "raster", source: "mr-satellite" }, ...labels],
  };
}

const SATELLITE: maplibregl.RasterSourceSpecification = {
  type: "raster",
  tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
  tileSize: 256,
  maxzoom: 18,
  attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
};

/**
 * The satellite imagery alone, as the map's very first style (the landing screen, main.ts): its
 * tiles start at once, not after the full style's been fetched, so the landing's globe is there
 * straight away (owner, 2026-11-29). The Easy style then swaps in round it (same source: kept).
 */
export function satelliteFirstStyle(): StyleSpec {
  return {
    version: 8,
    sources: { "mr-satellite": { ...SATELLITE } },
    layers: [{ id: "mr-satellite", type: "raster", source: "mr-satellite" }],
    projection: GLOBE,
    sky: { ...SKY, "atmosphere-blend": 0 }, // (the landing's: no haze till it zooms in)
  };
}

/** Standard: the light Positron map without roads, railways or airports. */
const ROAD_LAYERS = new Set(["transportation", "transportation_name", "aeroway", "aerodrome_label"]);
function noRoads(style: StyleSpec): StyleSpec {
  return { ...style, layers: style.layers.filter((l) => !ROAD_LAYERS.has(srcLayer(l) ?? "")) };
}

/**
 * Hard: only land, sea, lakes and rivers. Labels, borders, roads, buildings
 * and residential shading all give away where people live.
 */
function blank(style: StyleSpec): StyleSpec {
  const keep = (l: LayerSpec) =>
    l.type === "background" ||
    (l.type === "fill" && srcLayer(l) === "water") ||
    (l.type === "line" && srcLayer(l) === "waterway");
  return { ...style, layers: style.layers.filter(keep) };
}

/**
 * Chinese map labels: prefer Traditional Chinese names, then Chinese, then
 * the local name. (OpenMapTiles carries name:zh-Hant / name:zh where OSM has them.)
 */
const LABEL_LAYERS = new Set(["place", "water_name", "waterway"]);
function chineseLabels(style: StyleSpec): StyleSpec {
  return {
    ...style,
    layers: style.layers.map((l): LayerSpec => {
      if (l.type !== "symbol" || !LABEL_LAYERS.has(srcLayer(l) ?? "")) return l;
      return {
        ...l,
        layout: {
          ...l.layout,
          "text-field": ["coalesce", ["get", "name:zh-Hant"], ["get", "name:zh"], ["get", "name"]],
        },
      };
    }),
  };
}

/**
 * Every style is shown on a spinnable globe: no Mercator stretching near the
 * poles, and a ring looks the same size wherever it is. MapLibre switches to a
 * flat map by itself once you zoom in close.
 */
export const GLOBE = { type: "globe" } as const;
function globe(style: StyleSpec): StyleSpec {
  return {
    ...style,
    projection: GLOBE,
    // a soft atmosphere glow around the globe, fading out as you zoom in (none on the landing's small
    // globe: noHaze)
    sky: noHaze.on ? { ...SKY, "atmosphere-blend": 0 } : SKY,
  };
}

/** The atmosphere: a soft haze round the globe, fading out as you zoom in. */
export const SKY: maplibregl.SkySpecification = { "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 4, 1, 6, 0] };
/**
 * No haze on any style while this is on (the landing screen, till it zooms in: landing-screen.ts
 * fades it in then). Shown at first, then gone as the style loaded, then back going in, the haze
 * read as a white reflection coming and going (owner, 2026-11-29).
 */
export const noHaze = { on: false };

/**
 * A low-res copy of the map under the map (owner, 2026-11-29): the same tiles again, capped at a low
 * zoom, so a few coarse tiles (mostly in already, from the whole-globe view) are stretched over
 * whatever's on screen. Moving fast while zoomed in, a tile that's still loading shows a blurry
 * version of the same map instead of the space behind the globe. Easy: the satellite photos at
 * zoom 5; the vector maps: their sea at zoom 4, over their land colour, only while zoomed out (below
 * zoom 6; past that a stretched zoom-4 coast paints real land as sea).
 */
const LOW_SAT_Z = 5;
const LOW_VECTOR_Z = 4;
function underlay(style: StyleSpec): StyleSpec {
  const sat = style.sources["mr-satellite"];
  if (sat && sat.type === "raster") {
    return {
      ...style,
      sources: { ...style.sources, "mr-low-satellite": { ...sat, maxzoom: LOW_SAT_Z } },
      layers: [{ id: "mr-low-satellite", type: "raster", source: "mr-low-satellite", paint: { "raster-fade-duration": 0 } }, ...style.layers],
    };
  }
  const tiles = style.sources.openmaptiles;
  const water = style.layers.find((l) => l.type === "fill" && srcLayer(l) === "water");
  if (!tiles || tiles.type !== "vector" || !water || water.type !== "fill") return style;
  const low: LayerSpec = {
    id: "mr-low-water",
    type: "fill",
    source: "mr-low",
    "source-layer": "water",
    ...(water.filter ? { filter: water.filter } : {}),
    // Gone by zoom 6: stretched further, its simplified coast drowns real land (Manhattan, Kowloon,
    // small islands) in sea, since the detailed tiles only draw water and land is whatever's below.
    paint: {
      "fill-color": water.paint?.["fill-color"] ?? "#c2c8ca",
      "fill-antialias": false,
      "fill-opacity": ["interpolate", ["linear"], ["zoom"], LOW_VECTOR_Z + 1, 1, LOW_VECTOR_Z + 2, 0],
    },
  };
  // (just above the land colour: the background layer, first in every style)
  const at = style.layers[0]?.type === "background" ? 1 : 0;
  return {
    ...style,
    sources: { ...style.sources, "mr-low": { ...tiles, maxzoom: LOW_VECTOR_Z } },
    layers: [...style.layers.slice(0, at), low, ...style.layers.slice(at)],
  };
}

/** The game's own sources and layers (ring, answer, quest line…), on top of any base map. */
export type GameLayers = () => { sources: StyleSpec["sources"]; layers: LayerSpec[] };

// Each base style is fetched once; switching difficulty then reuses it.
const styleCache = new Map<string, Promise<StyleSpec>>();
function baseStyle(url: string): Promise<StyleSpec> {
  let p = styleCache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`style ${r.status}`);
      return r.json() as Promise<StyleSpec>;
    });
    p.catch(() => styleCache.delete(url)); // allow a retry
    styleCache.set(url, p);
  }
  return p;
}

/** Start downloading the styles we'll switch to, so the first switch is quick. */
export function prefetchStyles(): void {
  for (const name of ["positron", "liberty"]) baseStyle(`${OFM}/${name}`).catch(() => {});
}

let styleRequest = 0; // a newer switch wins over a slower, older one

/**
 * Swap the base map. All our styles share the same OpenMapTiles source, so
 * the change is applied as a diff: tiles already loaded are kept and only the
 * layers change, instead of tearing the whole map down and refetching it.
 * Resolves once the new style has been handed to the map.
 */
async function swapStyle(map: maplibregl.Map, url: string, transform: (s: StyleSpec) => StyleSpec, lang: Lang, game: GameLayers, diff = true): Promise<void> {
  const req = ++styleRequest;
  const style = await buildStyle(url, transform, lang, game);
  if (req !== styleRequest) return;
  map.setStyle(style, { diff });
}

/** The Hard map's style with these layers of ours, for a map of its own (the explored map, fog-map.ts). */
export function hardStyle(lang: Lang, game: GameLayers): Promise<StyleSpec> {
  return buildStyle(`${OFM}/positron`, blank, lang, game);
}

async function buildStyle(url: string, transform: (s: StyleSpec) => StyleSpec, lang: Lang, game: GameLayers): Promise<StyleSpec> {
  const base = structuredClone(await baseStyle(url));
  const localise = lang === "zh" ? chineseLabels : (s: StyleSpec) => s;
  const style = globe(underlay(localise(transform(base))));
  const own = game();
  style.sources = { ...style.sources, ...own.sources };
  // shaded relief goes under the water, borders and labels, so the sea stays
  // flat and the names stay crisp; everything else of ours goes on top
  const relief = own.layers.filter((l) => l.type === "hillshade");
  let at = style.layers.findIndex(
    (l) => (l.type === "fill" && srcLayer(l) === "water") || l.type === "symbol" || (l.type === "line" && srcLayer(l) === "boundary"),
  );
  if (at < 0) at = style.layers.length;
  style.layers = [...style.layers.slice(0, at), ...relief, ...style.layers.slice(at), ...own.layers.filter((l) => l.type !== "hillshade")];
  return style;
}

/**
 * After locking in on Hard or Standard, lift the "fog of war": switch to the
 * full-colour Liberty map (blue water, yellow roads, green forests, all labels).
 */
export function applyRevealStyle(map: maplibregl.Map, lang: Lang, game: GameLayers): Promise<void> {
  return swapStyle(map, `${OFM}/liberty`, (s) => s, lang, game);
}

export function applyMapStyle(map: maplibregl.Map, d: Difficulty, lang: Lang, game: GameLayers, diff = true): Promise<void> {
  const url = d === "easy" ? `${OFM}/liberty` : `${OFM}/positron`;
  const transform = d === "easy" ? satellite : d === "hard" ? blank : noRoads;
  return swapStyle(map, url, transform, lang, game, diff);
}
