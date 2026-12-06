#!/bin/sh
# Renders every trophy image for the game: each track's coin on all four rings, and each one-off's coin
# on the special ring (the gold ring's design in rose gold), then converts them to public/trophies/<coin>-<tier>.webp (512 px).
# Usage (from the repo root): sh art/trophies/render_sprites.sh <empty scratch dir> [samples]
set -e
OUT=${1:?scratch dir}; SAMPLES=${2:-96}
B=/Applications/Blender.app/Contents/MacOS/Blender
for c in rings passport explorer bullseye streak perfect; do
  COIN=$c $B -b -P art/trophies/build.py -- art/trophies/icons.svg "$OUT" "$SAMPLES" 1024 1024 sprites | grep "^sprite" || true
done
for c in border island hemis; do   # (ghost and edge are shelved)
  COIN=$c SPRITE_TIERS=special $B -b -P art/trophies/build.py -- art/trophies/icons.svg "$OUT" "$SAMPLES" 1024 1024 sprites | grep "^sprite" || true
done
mkdir -p public/trophies
python3 - "$OUT" <<'PY'
import sys, glob, os
from PIL import Image
for f in sorted(glob.glob(os.path.join(sys.argv[1], "*.png"))):
    im = Image.open(f).convert("RGBA").resize((512, 512), Image.LANCZOS)
    out = os.path.join("public/trophies", os.path.basename(f)[:-4] + ".webp")
    im.save(out, "WEBP", quality=84, method=6)
    print(out, os.path.getsize(out) // 1024, "KB")
PY
