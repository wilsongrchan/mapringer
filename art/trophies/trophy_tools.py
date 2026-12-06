"""The trophy preview's Blender jobs, run by the dev server (vite.config.ts) for the Coin icons tab of
http://localhost:5173/dev/trophies.html. Also usable by hand:

    python3 art/trophies/trophy_tools.py render <coin> <tier>   # a quick render of the coin on that ring;
                                                                 # prints {"url": ...} (a close crop)
    python3 art/trophies/trophy_tools.py publish <coin>          # re-renders the coin's game images
        (public/trophies/<coin>-<tier>.webp: every tier, or the special ring for a one-off) and its 3D coin
        (public/trophies/3d/coin-<coin>.glb), printing progress lines
"""
import json, os, shutil, subprocess, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
ICONS = os.path.join(HERE, "icons.svg")
BLENDER = "/Applications/Blender.app/Contents/MacOS/Blender"
COINS = ["rings", "passport", "explorer", "bullseye", "streak", "perfect", "border", "island", "hemis"]   # (ghost, edge: shelved)
ONE_OFFS = {"border", "island", "hemis"}
TIERS = {"bronze", "silver", "gold", "diamond", "special"}
OUT = os.path.join(HERE, "renders", "editor")


def blender(env_extra, out_dir, samples, size, mode):
    env = dict(os.environ, **env_extra)
    cmd = [BLENDER, "-b", "-P", os.path.join(HERE, "build.py"), "--", ICONS, out_dir, str(samples), str(size), str(size), mode]
    r = subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True)
    if r.returncode != 0 or "Traceback" in r.stderr + r.stdout:
        tail = (r.stdout + r.stderr).strip().splitlines()[-25:]
        raise RuntimeError("\n".join(tail))
    return r.stdout


def quick_render(coin, tier):
    from PIL import Image
    os.makedirs(OUT, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix="coin-")
    try:
        blender({"COIN": coin, "SPRITE_TIERS": tier}, tmp, 32, 1100, "sprites")
        im = Image.open(os.path.join(tmp, f"{coin}-{tier}.png"))
        w, h = im.size
        name = f"{coin}-{tier}-{int(time.time())}.png"
        im.crop((int(w * 0.33), int(h * 0.33), int(w * 0.67), int(h * 0.67))).save(os.path.join(OUT, name))
        for old in os.listdir(OUT):                      # keep the folder small
            if old.startswith(f"{coin}-{tier}-") and old != name: os.remove(os.path.join(OUT, old))
        return f"/art/trophies/renders/editor/{name}"
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def publish(coin):
    from PIL import Image
    class Log:
        def append(self, line): print(line, flush=True)
    log = Log()
    tmp = tempfile.mkdtemp(prefix="publish-")
    try:
        tiers = "special" if coin in ONE_OFFS else "bronze,silver,gold,diamond"
        log.append(f"Rendering {coin} on {tiers.replace(',', ', ')} (a few minutes)…")
        blender({"COIN": coin, "SPRITE_TIERS": tiers}, tmp, 96, 1024, "sprites")
        for t in tiers.split(","):
            im = Image.open(os.path.join(tmp, f"{coin}-{t}.png")).convert("RGBA").resize((512, 512), Image.LANCZOS)
            out = os.path.join(ROOT, "public", "trophies", f"{coin}-{t}.webp")
            im.save(out, "WEBP", quality=84, method=6)
            log.append(f"Saved public/trophies/{coin}-{t}.webp ({os.path.getsize(out) // 1024} KB)")
        log.append("Exporting the 3D coin…")
        blender({"COIN": coin, "RINGS": "0"}, os.path.join(ROOT, "public", "trophies", "3d"), 16, 600, "lite")
        log.append(f"Saved public/trophies/3d/coin-{coin}.glb. Done: reload the game or the gallery.")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    cmd, coin = sys.argv[1], sys.argv[2]
    if coin not in COINS: sys.exit(f"unknown coin {coin}")
    if cmd == "render":
        tier = sys.argv[3] if len(sys.argv) > 3 else "gold"
        if tier not in TIERS: sys.exit(f"unknown tier {tier}")
        print(json.dumps({"url": quick_render(coin, tier)}))
    elif cmd == "publish":
        publish(coin)
    else:
        sys.exit(f"unknown command {cmd}")
