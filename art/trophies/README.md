# Ring trophies: working notes

Art for Feature 1 (Explorer achievements and ring trophies). None of this ships yet, and none of it is committed.

## Where things stand (2026-12-04)

- **Form:** four floating rings, with no pedestals (owner's call). Each ring has a medallion floating at its centre: a memorial-coin style coin with a raised rim, denticles, a hairline ring and laurel sprigs; no text. The coin's central device is the track icon as soft relief.
- **Bronze:** a slim plain band, a millgrain row on each edge plus a fine groove, and concentric turned dents across the face. The back face is dressed the same as the front. Approved direction.
- **Silver:** built from the owner's live-tuner numbers, `silver_params.json`. The tuner is `silver_tuner.html`; its layout and twist maths match `ring_silver` in `build.py`. Milestone v1 is saved in `milestones/silver_v1/`: four flat poles of 0.14 × 0.07 spun 65°, 2¼ turns.
- **Diamond:** a pierced filigree band (C-scroll hearts and interlocking pointed arches, scalloped outer rim, beads, small stones), with four small chunky four-pointed rhombus ornaments. The top one is taller and has curled leaves.
- **Gold:** in progress. The owner is hand-annotating the carving in Illustrator, working in `drafts/gold_v2_editable.ai`, over the new reference `drafts/reference_gold_v2.png`. The importer reads the SVG copy (`drafts/gold_v2_editable.svg`), which the owner refreshes with File › Save a Copy › SVG. Once they say it's done:
  1. `<venv>/bin/python art/trophies/import_annotation.py` → `drafts/gold_annotation.json` (layer names: Leaves, Veins / Leaf veins, Stems / fruit stem, Berries / Fruits; Illustrator layer names are handled).
  2. `<venv>/bin/python art/trophies/show_annotation.py` → overlay to check.
  3. Build the gold band's height map from the annotation (not written yet): leaves domed with the midrib as the crest, veins as grooves, stems as rounded ridges (stroke width = thickness), berries as domes, the floor cut back. Band proportions follow the v2 reference, with raised rims on both edges. Note (2026-12-04): the owner likes the gold as it is now: the traced `drafts/gold_height.npy`, plus berry clusters from `add_berries`, carved on both faces. Keep it; don't delete it. An annotation-built map would be an alternative, not a replacement.
- **Coins:** each tier's coin was meant to carry that tier's pedestal motif from the first reference: bronze a beaded border with quatrefoils, silver S-scrolls with stars, gold laurel with a flower, diamond a gothic arch with stars. The current attempt is too thin and faint, and the diamond arch is broken. Still to fix.

## Owner's rules for this work

- Compare every step with the reference image.
- Draft in 2D first (movement and stems, then leaves and fruit), then 3D.
- Don't treat shading in a photo as height: lighting causes part of it. Leaves have a midrib with two halves; don't split a leaf in half.
- Prefer real tracing or annotation to reconstructing by eye.

## Files

- `build.py`: the Blender scene. Run from the repo root: `/Applications/Blender.app/Contents/MacOS/Blender -b -P art/trophies/build.py -- art/trophies/icons.svg <out.png|out_dir> [samples] [w] [h] [clay|glb] [ring index]`. `clay` gives a matte, grey-blue room; `glb` exports `models/<tier>.glb` for the preview page.
- `silver_tuner.html`: a live 3D tuner for the silver ring (the Silver tuner tab of the trophy preview, below). Its JSON goes into `silver_params.json`.
- `milestones/`: saved versions (params, renders, GLB, a script snapshot).
- `zoom.py`: a close-up of any point in a saved `.blend`.
- The old `preview.html` (port 8765) is gone: use the trophy preview below. The gold drafts (`drafts/gold.html?stage=trace|lines|1`) open from the dev server at `/art/trophies/drafts/gold.html`.
- `trophy_tools.py`: the Blender jobs behind the Coin icons tab (a quick render of one coin; re-making a coin's game images and 3D coin). The dev server runs it; usage in the file.
- `icons.svg`: the track icons (the same symbols as the game). The coins use the `ic-<name>-coin` symbols when there is one (made by the Coin icons tab), else `ic-<name>`. `fill="currentColor"` (on the element or its `<g>`) means filled.
- `gold_pattern.py`, `trace_gold.py`, `annotate_gold*.py`, `strip_v2.py`, `quad_v2.py`, `tiles_gold.py`, `annot_v2_render.py`, `complete_annotation.py`, `leaf_annot.py`: experiments in drawing, tracing and auto-annotating the gold carving. All of them fell short (the images were too small, or leaves overlap). Kept for reference.
- `make_editable_svg.py`: writes the layered annotation template over the reference.
- `import_annotation.py`: reads it back.
- The tracing scripts need OpenCV, scikit-image and svgelements in a scratch venv, not the project's: `python3 -m venv <dir> && <dir>/bin/pip install opencv-python-headless scikit-image svgelements`.

## In the game (2026-12-05)

- **The trophy preview:** http://localhost:5173/dev/trophies.html (with `npm run dev`). Three tabs:
  - **Gallery:** the game's images and 3D models, as the game loads them.
  - **Coin icons:** edit each coin's centre icon as 2D vectors, see it as the coin engraves it, save to `icons.svg`, render in Blender, and update the game's files for that coin. Its save and render run in the dev server (`trophyTools` in `vite.config.ts`, dev only).
  - **Silver tuner.**
- **Images:** `sh art/trophies/render_sprites.sh <empty scratch dir>` renders every trophy and writes `public/trophies/<coin>-<tier>.webp`: five tracks × four tiers, plus the one-offs on the special ring.
- **3D models:** `COIN=<coin> Blender -b -P art/trophies/build.py -- art/trophies/icons.svg public/trophies/3d 16 600 600 lite` writes the light, Draco-compressed `ring-<tier>.glb` and `coin-<coin>.glb`. Add `RINGS=0` to export only the coin, `SPECIAL=1` to add `ring-special.glb`. The viewer (`src/trophy-3d.ts`) tints each coin to the ring's metal.
- **Coins:** each achievement has one coin design (`COIN_FRAME` in `build.py`), and the tier only changes the metal. The centre icon is engraved line art on a polished disc: strokes as double lines, filled shapes outlined and densely hatched (cross-hatched where two overlap), the inside of outlines lightly hatched, all one low height (owner: stacked relief looked bulky). The back has the MapRinger wordmark without the ring mark (`wordmark_mask.png`). The diamond tier's coin is platinum with the lines in frosted crystal (a clear coin showed the back's wordmark through it).
- **Diamond ring:** a platinum frame (rims, back filigree, beads, the ornaments' centres) holding the crystal (front filigree, four-pointed ornaments); all crystal looked too clear.
- **Special ring (the one-offs):** the bronze band in a light, pink rose gold (`MET["rose"]`, #f4bcae, `ring_special`), the faces' grooves made into an intertwined guilloche (braids of two wavy grooves passing over and under), and the gold ring's wiggly engraving on the outer edge. Only built with `SPECIAL=1` or `SPRITE_TIERS=special`.
