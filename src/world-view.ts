/**
 * The stats dialog's My World tab: what you've explored ("23 countries &
 * regions · 18,400 km² explored") and your ring trophies: one ring per track
 * at its highest tier (or the next one, faint, with a progress bar), then the
 * special one-off rings. Tap a ring for its four tiers, thresholds and the
 * days you earned them, and to turn it round in 3D (trophy-3d.ts, loaded only
 * then).
 *
 * The fog-of-war map goes above the trophies (next step of Feature 1).
 */
import { REGION_LIST } from "./explore";
import { loadRingFacts } from "./explore-data";
import { fogMap } from "./fog-map";
import { LANG, t, type Key } from "./i18n";
import { formatPeople } from "./numbers";
import { fmt, LAUNCH_DATE } from "./puzzle";
import type { Result } from "./storage";
import { computeTrophies, nextTier, TIERS, type OneOffState, type RingMetal, type Tier, type TrackState, type Trophies } from "./trophies";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export const trophyImage = (coin: string, tier: RingMetal) => `${import.meta.env.BASE_URL}trophies/${coin}-${tier}.webp`;
/** A ring's tapestry picture (as the showcase hangs it: trophy-3d.ts). */
const drapeImage = (tier: RingMetal) => `${import.meta.env.BASE_URL}trophies/drapes/${tier}.webp`;
const TIER_KEY: Record<Tier, Key> = { bronze: "tierBronze", silver: "tierSilver", gold: "tierGold", diamond: "tierDiamond" };
const tierName = (i: number) => t(TIER_KEY[TIERS[i]]);
const nameOf = (id: string) => t(`trophy_${id}` as Key);
const howOf = (id: string) => t(`trophyHow_${id}` as Key);
/** One-off rings have their own ring: the gold ring's design in rose gold. */
const ONE_OFF_TIER: RingMetal = "special";

/** The calendar date of a day number (day 1 = launch day). */
function dateOf(day: number): string {
  const d = new Date(Date.UTC(LAUNCH_DATE.year, LAUNCH_DATE.month - 1, LAUNCH_DATE.day) + (day - 1) * 86_400_000);
  return d.toLocaleDateString(LANG === "zh" ? "zh-Hant" : "en", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

/** A track's number as shown: km² short (2M, 200萬), counts in full. */
function valueText(s: TrackState, n: number): string {
  if (s.def.id !== "explorer") return fmt(n);
  if (LANG === "zh") return formatPeople(n, "zh");
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

// work it out once per set of rings (the dialog reopens often)
let cache: { sig: string; trophies: Promise<Trophies> } | null = null;
function trophiesFor(rings: Result[]): Promise<Trophies> {
  const sig = rings.map((r) => `${r.puzzle}.${r.stage}.${r.grade}`).sort().join(",");
  if (cache?.sig !== sig) {
    cache = { sig, trophies: loadRingFacts(rings).then(({ facts }) => withDemo(computeTrophies(facts))) };
    cache.trophies.catch(() => (cache = null)); // allow a retry
  }
  return cache.trophies;
}

/**
 * The dev server's ?alltrophies (the preview's My World views): every kind of ring on show at once, one
 * track at each tier, bronze to diamond, one not started (its shadow coin), and the special rings, so the
 * art can be checked without months of rings. Never in a build.
 */
function withDemo(tr: Trophies): Trophies {
  if (!import.meta.env.DEV || !new URLSearchParams(location.search).has("alltrophies")) return tr;
  const day = Math.max(5, ...tr.regionFirst.values());
  const tiers = [1, 0, 2, 3, 3, -1]; // (rings silver, passport bronze, explorer gold, bullseye and streak diamond, perfect not started)
  return {
    ...tr,
    tracks: tr.tracks.map((s, i) => {
      const k = tiers[i] ?? -1, th = s.def.thresholds;
      const value = k < 0 ? 0 : k < 3 ? Math.round((th[k] + th[k + 1]) / 2) : th[3];
      return { ...s, tier: k, value, earned: th.map((_, j) => (j <= k ? day - 3 + j : null)) };
    }),
    oneOffs: tr.oneOffs.map((o, i) => ({ ...o, earned: i < 2 ? day - i : null })),
  };
}

/** A trophy (or a new tier of one) earned on a day: from the ring you had to the new one. */
export interface NewTrophy {
  id: string;
  from: RingMetal | "shadow";
  to: RingMetal;
  /** The tier reached (null for a special ring). */
  tier: number | null;
}

/** The trophies a day's rings earned (the day's card tells you; tapping it celebrates the first). */
export async function trophiesNewOn(rings: Result[], day: number): Promise<NewTrophy[]> {
  const tr = await trophiesFor(rings);
  const out: NewTrophy[] = [];
  for (const s of tr.tracks) {
    let top = -1, before = -1;
    s.earned.forEach((d, i) => {
      if (d === day) top = i;
      else if (d !== null && d < day) before = i;
    });
    if (top >= 0) out.push({ id: s.def.id, from: before >= 0 ? TIERS[before] : "shadow", to: TIERS[top], tier: top });
  }
  for (const o of tr.oneOffs) if (o.earned === day) out.push({ id: o.def.id, from: "shadow", to: ONE_OFF_TIER, tier: null });
  return out;
}
/** The words for a day's new trophies on its card. */
export function newTrophyLine(list: NewTrophy[]): string {
  if (list.length > 1) return t("trophyNewMany", { n: list.length });
  const n = list[0];
  return t("trophyNewOne", { name: nameOf(n.id), tier: n.tier === null ? "" : tierName(n.tier) });
}
let celebrate: NewTrophy | null = null;
let celebrateQueue: NewTrophy[] = []; // the day's other new trophies, celebrated one after another
let celebrateWait = false; // the reveal waits for "Reveal" (the day's new trophies, coming up by themselves)
// the day's new trophies, opened from the day's screen (not from the trophies): their pages close the window
// (✕, top right) rather than going back to the trophies; and who to tell once the reveal's started
let celebrateSolo = false;
let onWatched: (() => void) | null = null;
/**
 * Open My World on the first of these trophies, celebrating it (call before showing the My World tab).
 * `wait`: its page opens on the ring you had, light leaking out of it, "You've earned a new trophy!" with
 * Later and Reveal; Reveal plays the reveal right there (main.ts, a moment after the day's card).
 */
export function celebrateTrophy(list: NewTrophy[], wait = false, watched?: () => void) {
  celebrateWait = wait && list.length > 0;
  celebrateSolo = list.length > 0;
  onWatched = watched ?? null;
  [celebrate, ...celebrateQueue] = list;
  pageFor = celebrate ? { id: celebrate.id } : null;
  regionsOpen = false;
}

// ---- the dots: trophies (and tiers) earned that you haven't seen in My World yet. The header's stats
// button and the My World tab get a dot (main.ts), and so do those cards the next time My World opens;
// opening it counts as seeing them all. (A returning player's first visit since trophies came in: every
// trophy they've earned is new to them.) ----
const SEEN_KEY = "mapringer:trophies-seen";
function earnedKeys(tr: Trophies): string[] {
  const keys: string[] = [];
  for (const s of tr.tracks) s.earned.forEach((d, i) => d !== null && keys.push(`${s.def.id}:${i}`));
  for (const o of tr.oneOffs) if (o.earned !== null) keys.push(o.def.id);
  return keys;
}
function unseenIn(tr: Trophies): Set<string> {
  let seen: string[] = [];
  try {
    seen = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
  } catch {
    /* (no storage, or garbled: all new) */
  }
  const had = new Set(seen);
  return new Set(earnedKeys(tr).filter((k) => !had.has(k)));
}
function markSeen(tr: Trophies) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(earnedKeys(tr)));
  } catch {
    /* (no storage) */
  }
}
/** Whether any trophy you've earned is still unseen (for the dots). */
export async function hasUnseenTrophies(rings: Result[]): Promise<boolean> {
  return rings.length > 0 && unseenIn(await trophiesFor(rings)).size > 0;
}
/** How many trophies have something unseen (a returning player's day card points them to My World). */
export async function unseenTrophyCount(rings: Result[]): Promise<number> {
  if (!rings.length) return 0;
  return new Set([...unseenIn(await trophiesFor(rings))].map((k) => k.split(":")[0])).size;
}
/** (unseen trophies by id, for the cards' dots: worked out as My World opens) */
let fresh = new Set<string>();
const isFresh = (id: string) => [...fresh].some((k) => k === id || k.startsWith(`${id}:`));

export interface WorldCtx {
  rings: () => Result[];
}

let pageFor: { id: string } | null = null; // the trophy page that's open, if any
let regionsOpen = false; // the countries & regions list is open

export async function renderWorld(root: HTMLElement, ctx: WorldCtx): Promise<void> {
  const rings = ctx.rings();
  if (!root.childElementCount || !root.querySelector(".world-body")) {
    root.replaceChildren(el("div", "world-body"));
  }
  const body = root.querySelector<HTMLElement>(".world-body")!;
  if (!rings.length) {
    body.replaceChildren(fogMap([]), el("p", "world-note", t("worldEmpty")), trophyGrid(computeTrophies([]), root));
    return;
  }
  if (!cache) body.replaceChildren(el("p", "world-note", t("worldLoading")));
  let trophies: Trophies;
  try {
    trophies = await trophiesFor(rings);
  } catch {
    body.replaceChildren(el("p", "world-note", t("worldError")));
    return;
  }
  const head = el("p", "world-headline");
  // countries & regions, with "See more" right after them; the area explored on its own line
  const regionsLine = el("span", "world-line");
  regionsLine.innerHTML = t("worldRegions", { regions: trophies.regions.length });
  const see = el("button", "link-btn world-see-all", t("regionsSeeAll"));
  see.type = "button";
  see.addEventListener("click", () => openRegions(root, trophies));
  regionsLine.append(" ", see);
  const areaLine = el("span", "world-line");
  areaLine.innerHTML = t("worldArea", { area: fmt(trophies.areaKm2) });
  head.append(regionsLine, areaLine);
  // (kept for the visit: My World drawn again, the cards not opened yet keep their dots and reveals)
  for (const k of unseenIn(trophies)) fresh.add(k);
  markSeen(trophies);
  // (at the bottom: what counts)
  // (the explored map first: the satellite where your rings have been, on the Hard map: fog-map.ts)
  body.replaceChildren(fogMap(rings), head, trophyGrid(trophies, root), el("p", "world-note world-foot", t("worldDailyOnly")));
  if (regionsOpen) openRegions(root, trophies);
  else if (pageFor) openPage(root, trophies, pageFor.id);
}

function trophyGrid(tr: Trophies, root: HTMLElement): HTMLElement {
  const box = el("div", "trophies");
  box.append(el("h3", "", t("trophiesTitle")));
  const grid = el("div", "trophy-grid");
  for (const s of tr.tracks) grid.append(trackCard(s, () => openFresh(root, tr, s.def.id)));
  box.append(grid);
  const shown = tr.oneOffs.filter((o) => !o.def.hidden || o.earned !== null);
  box.append(el("h3", "", t("trophiesOneOffs")));
  const og = el("div", "trophy-grid one-offs");
  for (const o of shown) og.append(oneOffCard(o, () => openFresh(root, tr, o.def.id)));
  box.append(og);
  return box;
}

/**
 * Open a trophy's page from its card. One with a dot (earned but not seen yet: a returning player's
 * trophies from before, or ones whose day's card wasn't tapped) plays its reveal the first time, from the
 * ring they'd seen before (or the shadow coin) to the one they have now (owner, 2026-12-06).
 */
function openFresh(root: HTMLElement, tr: Trophies, id: string) {
  if (isFresh(id)) {
    const track = tr.tracks.find((s) => s.def.id === id);
    if (track && track.tier >= 0) {
      // (the lowest tier not seen yet: the reveal starts from the one below it)
      const firstNew = Math.min(...[...fresh].filter((k) => k.startsWith(`${id}:`)).map((k) => +k.split(":")[1]));
      celebrate = { id, from: firstNew > 0 ? TIERS[firstNew - 1] : "shadow", to: TIERS[track.tier], tier: track.tier };
    } else if (!track) celebrate = { id, from: "shadow", to: ONE_OFF_TIER, tier: null };
    celebrateQueue = [];
  }
  openPage(root, tr, id);
}

function ringImg(src: string, state: "earned", alt: string) {
  const img = el("img", `trophy-img ${state}`);
  img.src = src;
  img.alt = alt;
  img.loading = "lazy";
  img.decoding = "async";
  img.width = img.height = 256;
  return img;
}

function trackCard(s: TrackState, open: () => void): HTMLElement {
  const card = el("button", isFresh(s.def.id) ? "trophy-card has-dot" : "trophy-card");
  card.type = "button";
  card.dataset.id = s.def.id;
  const next = nextTier(s);
  card.append(s.tier >= 0 ? ringImg(trophyImage(s.def.icon, TIERS[s.tier]), "earned", `${nameOf(s.def.id)} · ${tierName(s.tier)}`) : coinShadow(s.def.icon, nameOf(s.def.id), "silver"));
  card.append(el("strong", "trophy-name", nameOf(s.def.id)));
  if (next) {
    card.append(el("span", "trophy-sub", s.value > 0 || s.tier >= 0 ? t("trophyProgress", { tier: tierName(next.tier), have: valueText(s, s.value), need: valueText(s, next.need) + (s.def.id === "explorer" ? " km²" : "") }) : t("trophyNotStarted")));
    const prev = next.tier > 0 ? s.def.thresholds[next.tier - 1] : 0;
    const bar = el("span", "trophy-bar");
    const fill = el("span", `trophy-fill tier-${TIERS[next.tier]}`);
    fill.style.width = `${Math.max(0, Math.min(1, (s.value - prev) / (next.need - prev))) * 100}%`;
    bar.append(fill);
    card.append(bar);
  } else card.append(el("span", "trophy-sub", t("trophyAllRings")));
  card.addEventListener("click", open);
  return card;
}

function oneOffCard(o: OneOffState, open: () => void): HTMLElement {
  const card = el("button", isFresh(o.def.id) ? "trophy-card has-dot" : "trophy-card");
  card.type = "button";
  card.dataset.id = o.def.id;
  card.append(o.earned !== null ? ringImg(trophyImage(o.def.icon, ONE_OFF_TIER), "earned", nameOf(o.def.id)) : coinShadow(o.def.icon, nameOf(o.def.id), ONE_OFF_TIER));
  card.append(el("strong", "trophy-name", nameOf(o.def.id)));
  card.append(el("span", "trophy-sub", o.earned !== null ? dateOf(o.earned) : t("trophyNotYet")));
  card.addEventListener("click", open);
  return card;
}

/** A trophy you haven't earned: only its coin, as a shadow (no ring). */
function coinShadow(coin: string, alt: string, metal: RingMetal) {
  const box = el("span", "trophy-coin-shadow");
  box.append(ringImg(trophyImage(coin, metal), "earned", alt)); // (a picture that exists for this coin)
  return box;
}

/**
 * A trophy's own page: the whole dialog is its showcase (trophy-3d.ts), with the words over it: the name,
 * how to earn it, the tier you have and only the next one. Tap a tier you have to see it; full screen.
 */
function openPage(root: HTMLElement, tr: Trophies, id: string) {
  pageFor = { id };
  // seen now: its dot goes, and it won't play again
  for (const k of [...fresh]) if (k === id || k.startsWith(`${id}:`)) fresh.delete(k);
  root.querySelectorAll<HTMLElement>(".trophy-card.has-dot").forEach((c) => c.dataset.id === id && c.classList.remove("has-dot"));
  root.querySelector(".trophy-page")?.remove();
  const dialog = root.closest("dialog");
  const page = el("div", "trophy-page");
  const close = () => {
    pageFor = null;
    celebrateSolo = false;
    if (document.fullscreenElement === page) document.exitFullscreen().catch(() => {});
    page.remove();
    root.classList.remove("paging");
    dialog?.classList.remove("trophy-open");
  };
  // back: just the arrow (its name for screen readers)
  const back = el("button", "trophy-back", "←");
  back.type = "button";
  back.setAttribute("aria-label", t("trophiesTitle"));
  back.title = t("trophiesTitle");
  back.addEventListener("click", close);
  // (from the day's screen: ✕ at the top right closes the window, nothing to go back to)
  if (celebrateSolo) {
    back.textContent = "✕";
    back.classList.add("trophy-close");
    back.setAttribute("aria-label", t("closeLabel"));
    back.title = t("closeLabel");
    back.removeEventListener("click", close);
    back.addEventListener("click", () => dialog?.close());
  }

  const track = tr.tracks.find((s) => s.def.id === id);
  const one = tr.oneOffs.find((o) => o.def.id === id);
  const coin = track ? track.def.icon : one!.def.icon;
  const earnedAny = track ? track.tier >= 0 : one!.earned !== null;
  page.classList.toggle("unearned", !earnedAny);
  // just earned (from the day's card): the ring you had spins up, flashes and turns into the new one
  const party = celebrate?.id === id ? celebrate : null;
  celebrate = null;
  const waiting = !!party && celebrateWait;
  celebrateWait = false;

  // while it plays, only the scene: the words and buttons hidden until the transformation's done
  // (and while it waits for Reveal: only the scene and the waiting words)
  if (party && (waiting || !matchMedia("(prefers-reduced-motion: reduce)").matches)) {
    page.classList.add("partying");
    dialog?.classList.add("trophy-partying");
  }
  // waiting: "You've earned a new trophy!", which (the category; the tier's the surprise), Later and Reveal,
  // on the room's white under the ring, coming in a moment after it
  let reveal: Promise<void> | undefined;
  // (playing straight away: watched now)
  if (party && !waiting) {
    onWatched?.();
    onWatched = null;
  }
  if (waiting) {
    let go = () => {};
    reveal = new Promise<void>((r) => (go = r));
    const all = [party!, ...celebrateQueue];
    const wait = el("div", "trophy-wait");
    const later = el("button", "trophy-wait-later", t("trophyPopupLater"));
    later.type = "button";
    later.addEventListener("click", () => dialog?.close());
    const see = el("button", "primary", t("trophyPopupSee"));
    see.type = "button";
    see.addEventListener("click", () => {
      wait.remove();
      go();
      onWatched?.();
      onWatched = null;
    });
    const buttons = el("div", "trophy-wait-buttons");
    buttons.append(later, see);
    wait.append(
      el("h2", "", all.length > 1 ? t("trophyPopupMany", { n: all.length }) : t("trophyPopupOne")),
      el("p", "trophy-wait-name", all.map((n) => nameOf(n.id)).join(t("listJoin"))),
      buttons,
    );
    page.append(wait);
    requestAnimationFrame(() => see.focus({ focusVisible: false } as FocusOptions));
  }
  const tierShown: RingMetal = party ? party.to : track ? TIERS[Math.max(0, track.tier)] : ONE_OFF_TIER;
  const stage = el("div", "trophy-stage");
  // while the 3D loads: the tapestry's picture with the orange ring turning on it (plain white for a trophy
  // not earned yet); the ring's picture stays only if 3D can't run
  const loading = el("div", "trophy-loading");
  loading.setAttribute("role", "status");
  loading.setAttribute("aria-label", t("trophy3dLoading"));
  loading.append(el("span", "ring-spinner"));
  const setLoading = (tier: RingMetal | "shadow") => {
    loading.style.backgroundImage = earnedAny && tier !== "shadow" ? `url("${drapeImage(tier)}")` : "none";
    stage.classList.remove("live");
  };
  // (a celebration starts from the old ring's tapestry: plain white for a first tier)
  setLoading(party ? party.from : tierShown);
  stage.append(earnedAny ? ringImg(trophyImage(coin, tierShown), "earned", nameOf(id)) : coinShadow(coin, nameOf(id), track ? "silver" : ONE_OFF_TIER), loading);

  // full screen: the page itself (on iPhone, where pages can't go full screen, it fills the window instead)
  const full = el("button", "trophy-full-btn");
  full.type = "button";
  const setFullLabel = () => {
    const on = document.fullscreenElement === page || page.classList.contains("pseudo-full");
    // four corners pointing out (go full screen) or in (leave it)
    full.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${on ? "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" : "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"}"/></svg>`;
    full.setAttribute("aria-label", t(on ? "trophyExitFullscreen" : "trophyFullscreen"));
    full.title = full.getAttribute("aria-label")!;
    page.classList.toggle("is-full", on);
  };
  full.addEventListener("click", () => {
    if (document.fullscreenElement === page) document.exitFullscreen().catch(() => {});
    else if (page.classList.contains("pseudo-full")) page.classList.remove("pseudo-full");
    else if (page.requestFullscreen) page.requestFullscreen().catch(() => page.classList.add("pseudo-full"));
    else page.classList.add("pseudo-full");
    setTimeout(setFullLabel, 50);
  });
  document.addEventListener("fullscreenchange", setFullLabel);
  setFullLabel();

  // the words, over the bottom of the scene
  const info = el("div", "trophy-info");
  // not earned yet: what unlocks it, in place of the description and tiers
  const unlock = t(`trophyUnlock_${id}` as Key, { n: track ? valueText(track, track.def.thresholds[0]) : "" });
  info.append(el("h3", "trophy-title", nameOf(id)), el("p", earnedAny ? "trophy-how" : "trophy-how trophy-unlock", earnedAny ? howOf(id) : unlock));
  const steps = el("div", "trophy-steps");
  const chip = (label: string, sub: string, tier: RingMetal | null, extra?: HTMLElement, amount?: string) => {
    const c = el(tier ? "button" : "div", "trophy-step");
    if (tier) {
      (c as HTMLButtonElement).type = "button";
      c.addEventListener("click", () => show3d(tier));
    }
    const txt = el("span", "trophy-step-text");
    txt.append(el("strong", "", label));
    if (amount) txt.append(el("small", "trophy-step-amount", amount));
    txt.append(el("small", "", sub));
    c.append(txt);
    if (extra) c.append(extra);
    steps.append(c);
  };
  if (!earnedAny) {
    // started but not there yet: just the progress towards it
    if (track && track.value > 0) {
      const bar = el("span", "trophy-bar");
      const fill = el("span", "trophy-fill tier-bronze");
      fill.style.width = `${Math.max(0, Math.min(1, track.value / track.def.thresholds[0])) * 100}%`;
      bar.append(fill);
      chip(`${valueText(track, track.value)} / ${valueText(track, track.def.thresholds[0])}`, "", null, bar);
    }
  } else if (track) {
    if (track.tier >= 0) chip(tierName(track.tier), dateOf(track.earned[track.tier]!), TIERS[track.tier], undefined,
      t(`trophyAmount_${track.def.id}` as Key, { n: valueText(track, track.def.thresholds[track.tier]) }));
    const next = nextTier(track);
    if (next) {
      const prev = next.tier > 0 ? track.def.thresholds[next.tier - 1] : 0;
      const bar = el("span", "trophy-bar");
      const fill = el("span", `trophy-fill tier-${TIERS[next.tier]}`);
      fill.style.width = `${Math.max(0, Math.min(1, (track.value - prev) / (next.need - prev))) * 100}%`;
      bar.append(fill);
      chip(t("trophyNext", { tier: tierName(next.tier) }), `${valueText(track, track.value)} / ${valueText(track, next.need)}`, null, bar);
    } else chip(t("trophyAllRings"), "", null);
  } else chip(dateOf(one!.earned!), "", null);
  info.append(steps);
  if (id === "passport") {
    const see = el("button", "trophy-see-all", t("regionsSeeAll"));
    see.type = "button";
    see.addEventListener("click", () => {
      close();
      openRegions(root, tr);
    });
    info.append(see);
  }
  // (not earned yet, only a flat grey coin: nothing to admire full screen)
  if (earnedAny) info.append(full); // (placed at the info's top right: the bottom right of the scene)
  page.append(stage, info, back);

  // the showcase starts by itself; the picture stays if 3D can't run
  let current: RingMetal = tierShown;
  let run = 0;
  const show3d = (tier: RingMetal) => {
    if (tier === current && stage.classList.contains("live")) return;
    current = tier;
    setLoading(tier);
    open3d();
  };
  let partyLeft = party; // (only the first showing celebrates)
  const open3d = async () => {
    const mine = ++run;
    stage.classList.remove("failed");
    try {
      const { showTrophy3d } = await import("./trophy-3d");
      if (mine !== run || !stage.isConnected) return;
      const p = partyLeft;
      partyLeft = null;
      await showTrophy3d(stage, coin, current, {
        shadow: !earnedAny,
        celebrateFrom: p?.from,
        teaseUntil: p ? reveal : undefined,
        onRestart: p
          ? () => {
              page.classList.add("partying");
              dialog?.classList.add("trophy-partying");
              page.querySelector(".trophy-next-new")?.remove();
            }
          : undefined,
        onDone: p
          ? () => {
              // the transformation's over: the words and buttons come back, slowly
              page.classList.remove("partying");
              dialog?.classList.remove("trophy-partying");
              // more new today: on to the next one's celebration
              const next = celebrateQueue[0];
              if (next && page.isConnected) {
                const go = el("button", "trophy-next-new", t("trophyNextNew", { name: nameOf(next.id) }));
                go.type = "button";
                go.addEventListener("click", () => {
                  celebrate = celebrateQueue.shift() ?? null;
                  openPage(root, tr, next.id);
                });
                info.append(go); // (beside the full-screen button: it comes in with the words)
              }
            }
          : undefined,
      });
      if (mine === run) stage.classList.add("live");
    } catch (e) {
      console.warn("trophy 3d", e);
      if (mine === run) stage.classList.add("failed");
    }
  };
  requestAnimationFrame(open3d);
  root.append(page);
  root.classList.add("paging");
  dialog?.scrollTo({ top: 0 });
  dialog?.classList.add("trophy-open");
  // closing the dialog leaves the trophy page (and full screen)
  dialog?.addEventListener("close", close, { once: true });
}

/** A region's flag (from its two-letter code), or a globe where it has none. */
function flagOf(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return "🌐";
  return String.fromCodePoint(...[...code].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

/** Every country & region: the ones your rings have touched (with the day they first did) and the rest. */
function openRegions(root: HTMLElement, tr: Trophies) {
  regionsOpen = true;
  root.querySelector(".regions-page")?.remove();
  const page = el("div", "regions-page");
  const back = el("button", "link-btn regions-back", `← ${t("myWorldTab")}`);
  back.type = "button";
  back.addEventListener("click", () => {
    regionsOpen = false;
    page.remove();
    root.classList.remove("paging");
  });
  page.append(back, el("h3", "regions-title", t("regionsTitle")));
  const collator = new Intl.Collator(LANG === "zh" ? "zh-Hant" : "en");
  const nameOfRegion = (i: number) => (LANG === "zh" ? REGION_LIST[i].zh : REGION_LIST[i].en);
  const all = REGION_LIST.map((_, i) => i).sort((a, b) => collator.compare(nameOfRegion(a), nameOfRegion(b)));
  const visited = all.filter((i) => tr.regionFirst.has(i + 1));
  const notYet = all.filter((i) => !tr.regionFirst.has(i + 1));
  // Visited | Not yet
  const bar = el("div", "board-scope regions-scope");
  bar.setAttribute("role", "group");
  const list = el("ul", "regions-list");
  let showing: "visited" | "notyet" = visited.length ? "visited" : "notyet";
  const draw = () => {
    for (const b of bar.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.which === showing));
    const items = showing === "visited" ? visited : notYet;
    list.replaceChildren(
      ...items.map((i) => {
        const li = el("li", showing === "visited" ? "got" : "");
        li.append(el("span", "regions-flag", flagOf(REGION_LIST[i].flag)), el("span", "regions-name", nameOfRegion(i)));
        if (showing === "visited") li.append(el("small", "regions-date", dateOf(tr.regionFirst.get(i + 1)!)));
        return li;
      }),
    );
    if (!items.length) list.append(el("li", "regions-empty", t("regionsNone")));
  };
  for (const [which, label] of [["visited", t("regionsVisited", { n: visited.length })], ["notyet", t("regionsNotYet", { n: notYet.length })]] as const) {
    const b = el("button", "", label);
    b.type = "button";
    b.dataset.which = which;
    b.addEventListener("click", () => {
      showing = which;
      draw();
    });
    bar.append(b);
  }
  draw();
  page.append(bar, list);
  root.append(page);
  root.classList.add("paging");
  root.closest("dialog")?.scrollTo({ top: 0 });
}

