# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

MapRinger (Traditional Chinese name 圈地家) is a daily map game: each day has three rings, played in order. Each ring has a fixed radius and a target population, and the player places it anywhere on Earth. It's a static Vite + TypeScript site with no backend. MapLibre GL draws a globe, and population is read straight from Cloud-Optimized GeoTIFFs with HTTP range requests (geotiff.js).

## Rules

- **Pushing to `main` deploys both live sites.** Never push without asking first.
- **Don't change quest pools, variant order, or the order of RNG calls** in `puzzle.ts` or `quests.ts` without asking. Doing so silently changes the puzzles for past days and today.
- **Never regenerate or edit `public/data/*.tif`.** Fix data problems in code (e.g. `src/continent-fixes.json`). If a `.tif` change is truly unavoidable, stop and say so: the owner has to re-upload it to both the `data-v1` release and Vercel Blob.
- `src/countries.json` is append-only.
- `continent-fixes.json` and `build_continent_borders.py` must stay in sync.
- Every user-facing string goes in `i18n.ts`, in both English and Traditional Chinese.
- After any code change, run `npx tsc --noEmit && npm test` and fix failures before reporting done.
- For UI changes, check the result in the dev server with puppeteer-core screenshots before reporting done. puppeteer-core isn't a project dependency, so install it in a scratch folder and drive the system Chrome.
- If the ring-1 UI changes, remind the owner to re-record the how-to-play clip.

## Commands

```sh
npm run dev                      # http://localhost:5173 (test mode on: unlimited retries, "New puzzle")
npm test                         # vitest run (all tests live in tests/game.test.ts)
npx vitest run -t "quest"        # tests whose name matches
npx tsc --noEmit                 # typecheck (npm run build = tsc && vite build)
npm run build                    # dist/ (BASE_PATH=/mapringer/ for GitHub Pages; default base "./")
```

URL params: `?unlimited` (test mode on a live site; on by default in dev), `?unlimited=0` (real one-try rules in dev), `?day=N` (play day N; test mode otherwise starts on a random day), `?lang=zh|en`. In dev, `window.__map` is the MapLibre map and `window.__revealMs` slows the reveal ripple. These are useful for headless checks with puppeteer-core plus the system Chrome; there is no e2e suite.

Tests in `tests/game.test.ts` that need the big data files skip themselves (`describe.skipIf`) when `public/data/*.tif` is missing.

Python data scripts run from the repo's `.venv` (rasterio, numpy, scipy, pyshp, pillow): `.venv/bin/python scripts/<script>.py …`. Each script's docstring gives its usage.

## Data and where it lives

- **`public/data/*.tif` (not in git, too big):**
  - `population.tif` (GHSL 30″)
  - `population_10x.tif` (summed 10× coarser, used for rings ≥ 100 km, `COARSE_FROM_KM`)
  - `land.tif` (1′ mask: 0 sea, `16|continent` mainland, `16|8|continent` island)
  - `countries.tif` (value = index+1 into `src/countries.json`, so only append to that list)

  They're hosted twice:
  - The GitHub release `data-v1`. The Pages workflow downloads them at build time.
  - Vercel Blob for the real site. `vercel.json` rewrites `/data/:file` to Blob, and there is no Vercel CLI here, so the owner uploads to Blob.

  If a `.tif` changes, both places must be updated. Prefer code-side corrections (e.g. `src/continent-fixes.json`) over regenerating a hosted `.tif`.
- **Small generated data (committed, ships with the site):**

  | File | Built by | Used for |
  |---|---|---|
  | `public/hints/countries/*.geojson` | `build_countries.py` | Country outlines |
  | `public/hints/continent-borders.geojson` | `build_continent_borders.py` | Land borders between continents, plus side-label points |
  | `public/hints/seas.png` and `src/quest-zones.json` | `build_quest_zones.py` | A 5′ grid of named-sea labels (from Natural Earth marine polys), and per-quest feasibility caps |

  Rebuild the dependent file when its inputs change: `land.tif`, `continent-fixes.json`, `cities.ts`, `countries.json`, or the sea groups in `build_quest_zones.py`.
- **Elevation** comes from the AWS Terrarium tiles (`src/elevation.ts`). They're read at lock-in for height quests, and also used by the hillshade layer.

## Architecture

- **`puzzle.ts`: the rules.**
  - Each ring is seeded by `(day, stage)`: `ringFor`/`dayRings`.
  - `STAGES`: ring 1 Easy satellite map (max 80), ring 2 Standard (100), ring 3 Hard (150).
  - Ring-3 twists (`empty-giant`, `packed-tiny`, `void`, `mega-crowd`) have hand-measured target ranges.
  - Scoring: log-scale `score()`, giving points = max × score / 100. The emoji levels (`LEVELS`) are only cut-off labels.
  - `gradeRing`: if the quest isn't done, the ring is pass/fail for half the max.
- **`quests.ts`: quests and judging.**
  - `questFor` picks a quest *family*, then a variant, keeping only variants that pass `feasible()`. That compares the ring's target density with the caps in `quest-zones.json`. Twists get fixed quests.
  - `surveyRing` summarises the land-mask cells inside a ring. `continentAt` applies `continent-fixes.json`, which must stay in sync with `build_continent_borders.py`.
  - `questDone` judges a quest. `questAnchors` lists places that suit each quest, used to seed the "closest ring that does the quest" search.
  - Changing pools or the RNG order changes which quest past and current days get.
- **`answer.ts`: the closest-answer search.** `findClosestAnswer` widens the search area in steps, screens candidate centres with per-row prefix sums, then hill-climbs. An optional `accept` predicate keeps only quest-passing rings, and `best`/`near` give fallbacks. `main.ts` always shows a gold quest ring when the green ring doesn't do the quest; "none found" must not happen.
- **`population.ts` / `geo.ts`.** `geo.ts` computes the windows of a ring and the cell-fraction-weighted circle sums. `population.ts` loads blocks from each GeoTIFF.
- **`difficulty.ts`: map styles.** These are OpenFreeMap styles rewritten per map (Easy is satellite with labels, Standard drops roads, Hard keeps only land, water and rivers). Under every style is a low-res copy of the same map (`underlay`: the satellite at zoom 5, or the vector sea at zoom 4), so tiles still loading show a blurry map, never the space behind the globe. They're swapped with a diff `setStyle`, with the game's own sources and layers (`gameLayers` in `main.ts`) appended to every style. After a style loads, hint data is pushed again, because updates made while a style is loading are lost.
- **`main.ts`: the whole UI and its state machine.** The ring being placed is an SVG overlay (`#ring-overlay`), redrawn on every camera move. On lock-in, `lockAnimation` runs while the counts load: frame the ring, trace it, a glow if still loading, then a "ding". The locked ring stays as that overlay (`.settled`), not a map layer. Other parts:
  - The answer reveal and the ring-to-ring switch share `rippleTo`, a snapshot canvas with a growing radial mask. `startRing` flies out to the globe, clears the old rings, then ripples in the next map.
  - Quest hints: gold `#f5b700` lines and outlines, side labels (`quest-sides`), hillshade for height quests, and tap-to-fly via `questFocus`.
  - Pending async work is cancelled by bumping `attempt`.
  - A finished day has one results card with two views (`setCardView`): a ring's result, or the day's card (rings, total, countdown; Other maps, Practice, Share). Locking in the last ring shows its result, then the day's card 2 s after the reveal; a reload opens on the day's card. Tapping a ring on the day's card ripples the map to that ring (`reviewRing`) and shows its result; "Today's total" goes back.
- **`cloud.ts`: Game Rabbit accounts (optional).** Supabase (`game-rabbit`, made through the Vercel Marketplace, US West), shared by every Game Rabbit game: one session key (`gamerabbit:auth`) on the shared gamerabbit.io origin. Sign-in is an emailed code or Google. Signing in merges this browser's rings with the account's (the account's copy wins), and each new ring or map pick is also inserted. Tables and row-level security live in `supabase/schema.sql` (insert/select only, own rows only); apply it with `scripts/apply_schema.mjs`. Only `NEXT_PUBLIC_SUPABASE_*` reaches the browser (`envPrefix` in `vite.config.ts`); never expose the secret/service keys. Builds without those vars (GitHub Pages, tests) have no accounts. Auth settings (email template, redirect URLs, SMTP, Google) are set in the Supabase dashboard, not in code.
- **`friends.ts` / `friends-view.ts`: friends (the stats dialog's Friends tab).** They reuse the shared Game Rabbit friend list from Kowloon Dragons (`gamerabbit_profiles` with nickname and friend code, `gamerabbit_friends`, its `gamerabbit_add_friend` / `gamerabbit_accept_friend` functions; `Kowloon_Dragons/supabase/friends.sql`), so friends and codes are the same in every game. `supabase/friends.sql` adds MapRinger's part, enforced in the database: friends always see your scores without locations (`mapringer_friend_rings`), and see where you put *today's* rings only once they've finished all three of today's rings, never past days, unless you've hidden them (`mapringer_friend_today`, `mapringer_settings.hide_rings`). Apply it with `node scripts/apply_schema.mjs supabase/friends.sql` after Kowloon's. Invite links are `?friend=CODE`. On the dev server `?fakefriends` (or no Supabase settings) gives made-up friends (`friends-fake.ts`, dropped from builds); the preview's Friends views use it.
- **`board.ts` / `board-view.ts`: the daily leaderboard (the stats dialog's Leaderboard tab).** Today's three-ring totals among friends or everyone, ranked by `mapringer_board` in `supabase/leaderboard.sql` (apply it after `friends.sql`). It's locked until you've finished today's rings, lists only players who've finished, shows the top 50 plus your row, caps each ring's points at its max, and leaves out players who switched off the global board (`mapringer_settings.hide_board`). `rankBoard` mirrors the SQL for the dev fake and tests.
- **`landing-screen.ts`: the landing screen, every time the page opens** (a finished day too), except a language switch's reload, moving within the game (`goWithin`: out of the tutorial or practice, a one-time session flag), practice, and friend invite links; `?nolanding` skips it (the preview's non-Landing views, `record_demo.mjs`). `index.html`'s first-paint script decides and `main.ts` `LANDING` follows it. The owner's artwork (`MapRinger Landing.ai`: portrait and landscape backgrounds in `src/assets`, the EN/ZH lockups outlined into `index.html`) is the game's space, kept behind the game's globe as the padding moves it (`placeArt`; on wide screens, behind a globe the results column pushes aside, a crop of the big 5000 × 4000 artboard, `landing-wide.jpg`); the globe is the game's own map shrunk (CSS) to the artwork's globe, the one globe from the page opening to the game (no video or picture swapped for it: they always showed as an overlay); from the very first frame a still of its first angle stands in (`.landing-still`: this screen's own capture of the live globe, saved in localStorage, else `public/landing/globe-first.png`), the live globe fading in over it once its imagery's in (`satelliteFirstStyle` starts that with the map), then turning; no haze or borders on the small globe (`noHaze`), all on the landing's one clock (the preview's Landing time bar can hold, play and drag it). Going in is one eased timeline: un-shrink, the artwork zooming with it at a third of the rate, then the map's own zoom, the globe still turning (to Hong Kong for the tutorial; otherwise slowing to rest), ending where the game starts (`landingDone` holds the game's start until then). Use the owner's art as is: no recolouring, cropping or added grain.
- **My World and ring trophies (the stats dialog's My World tab).**
  - `explore.ts` / `explore-data.ts`: which countries & regions each ring's land touches and the merged land area, read from `public/hints/regions.tif` (1′) and `regions_5x.tif` (5′); small rings' footprints are cached in localStorage.
  - `trophies.ts`: every trophy in one place. Tracks with four tiers (Ring collector 1/30/120/360 rings, Passport, Explorer, Bullseye, Streak, Perfect day), one-off "special rings", and shelved ones (`SHELVED_ONE_OFFS`). `computeTrophies` replays saved rings and notes the day each tier was earned; earned stays earned.
  - `world-view.ts`: the grid (unearned trophies show a shadow coin), the full-window trophy page (words over the 3D, only the current and next tier, full screen), the countries list, and the celebration: the day's card says "🏆 New trophy…" (`trophiesNewOn`), and tapping it plays the reveal (`celebrateTrophy`). It never plays by itself in the game.
  - `trophy-3d.ts` (three.js, loaded lazily): a white room, the tier's tapestry (`public/trophies/drapes/`, the owner's backgrounds from the last two artboards of `MapRinger Landing.ai`), the ring turning; drag to spin, grab the coin to spin it alone, pinch to zoom a little (it springs back). The reveal is a pure function of time (`applyParty`): spin-up, light from inside the coin, flash (the tapestry and reflections change inside it), slow-down, a gleam round the rim, a glint, and the words fade back. On the dev server `window.__reveal` lets the phone preview's Trophy reveal bar hold, scrub and step it.
  - The art is made in Blender: `art/trophies/` (`build.py`; README there). Images `public/trophies/<coin>-<tier>.webp`, light 3D models `public/trophies/3d/`. The trophy preview is `/dev/trophies.html` (Gallery, Coin icons, a vector editor that saves `art/trophies/icons.svg` and runs Blender through `vite.config.ts` on the dev server only, and the Silver tuner); the phone preview links to it.
- **`i18n.ts`** holds every user-facing string in English and Traditional Chinese (`t(key, vars)`). The language is auto-detected, and switching reloads the page; `CarryOver` in sessionStorage keeps your place. Chinese uses 萬/億 only in the question panel. **`places.ts`** does reverse geocoding (Nominatim, rate-limited) with `seas.ts` sea or ocean names as a fallback. **`storage.ts`** keeps one localStorage entry per (day, ring); nothing is saved in test mode.

## Deploy

Pushing to `main` deploys both sites:
- **GitHub Pages:** `.github/workflows/pages.yml` downloads the data-v1 tifs, runs the tests, builds with `BASE_PATH`, and deploys to the test site https://wilsongrchan.github.io/mapringer/?unlimited.
- **Vercel:** builds https://www.gamerabbit.io/mapringer/.

If a Pages deploy gets stuck on `deploy-pages`, cancel and re-run it. Commits must use the GitHub noreply email (`302737298+wilsongrchan@users.noreply.github.com`, set in the repo's git config); pushes with a personal email are rejected.

The how-to-play clip is recorded from the real game with `scripts/record_demo.mjs` (puppeteer-core + Chrome + ffmpeg; usage in the file). Re-record it when the ring-1 UI changes.
