// Record the how-to-play demo (public/help/demo-<lang>-<units>.mp4) from the real game: the
// game's own challenge card and Lock in are in the picture, so the clip always matches the game.
//
// Needs the dev server running (npm run dev), puppeteer-core (npm i puppeteer-core in a
// scratch folder) driving Chrome (CHROME=path, default the installed Google Chrome), and
// ffmpeg (FFMPEG=path, or the one in the imageio-ffmpeg pip package, which is in .venv).
// Each frame places the camera and every animated piece exactly, then waits for tiles, so
// it's smooth however slow the render. One run records and encodes all four clips:
//
//   node scripts/record_demo.mjs            (or: node scripts/record_demo.mjs en km)
//   SAMPLE=0,100,200 node scripts/record_demo.mjs en km   (just those frames, kept in the temp folder; no video)
//
// There are four because the challenge is written in the player's language and units
// (main.ts picks demo-<LANG>-<km|mi>).
//
// It plays day 1's first ring (20 km, on the Easy satellite map). The clip is 8.6 s: the
// opening holds while the ring size and target pulse (0–2 s), spin to Asia (2–4.2 s), zoom
// into Hong Kong (4.2–6.2 s), Lock in is pressed (6.5 s), the ring turns green with the
// result (6.9–8.4 s). main.ts lights up the three steps at those marks.
import puppeteer from "puppeteer-core";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [,, onlyLang, onlyUnits] = process.argv;
const SAMPLE = process.env.SAMPLE?.split(",").map(Number);
// (DEV_URL: another dev server, e.g. one started without live reload, so edits elsewhere can't reload a recording)
const DEV_URL = process.env.DEV_URL ?? "http://localhost:5173";
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FFMPEG = process.env.FFMPEG ?? execFileSync(".venv/bin/python", ["-c", "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"]).toString().trim();
const FPS = 30, SECONDS = 8.6;
// the opening hold, then the camera move (as the game's own pan and zoom)
const HOLD = 1.6;
const PRESS = 4.9 + HOLD, GREEN = 5.3 + HOLD, RESULT_END = 6.8 + HOLD;
const START = { lng: -5, lat: 32 }, END = { lng: 114.15, lat: 22.32 };
const Z0 = 0.75, Z1 = 7.6;
const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const clamp = (x) => Math.max(0, Math.min(1, x));
function camera(t) {
  const s = t - HOLD;
  const spin = ease(clamp((s - 0.4) / 2.2));
  const zoom = ease(clamp((s - 2.6) / 2.0));
  return { center: [START.lng + (END.lng - START.lng) * spin, START.lat + (END.lat - START.lat) * spin], zoom: Z0 + (Z1 - Z0) * zoom };
}
/** Everything that moves besides the camera, at time t. */
function look(t) {
  const pulse = t < HOLD + 0.4 ? 0.15 * (1 - Math.cos((2 * Math.PI * t) / 1.6)) : 0; // the ring size and target
  const breath = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / 3.2); // Lock in's glow
  const press = clamp((t - PRESS) / 0.15); // Lock in pressed…
  const gone = clamp((t - GREEN) / 0.2); // …then fades as the result comes up
  const result = clamp((t - GREEN) / 0.25) * (1 - clamp((t - RESULT_END) / 0.25));
  return { t, pulse, breath, press, gone, result, green: t >= GREEN };
}

const b = await puppeteer.launch({ executablePath: CHROME, protocolTimeout: 120_000, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
for (const lang of onlyLang ? [onlyLang] : ["en", "zh"])
  for (const units of onlyUnits ? [onlyUnits] : ["km", "mi"]) {
    const name = `demo-${lang}-${units}`;
    const frames = join(tmpdir(), `mapringer-frames-${name}`);
    rmSync(frames, { recursive: true, force: true });
    mkdirSync(frames, { recursive: true });
    const p = await b.newPage();
    // 375 × 200 CSS px (the help dialog's 15:8), so the game's phone UI sits as on a phone; 600 × 320 video
    await p.setViewport({ width: 375, height: 200, deviceScaleFactor: 1.6, isMobile: true, hasTouch: true });
    await p.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await p.evaluateOnNewDocument((u) => {
      localStorage.clear();
      localStorage.setItem("mapringer:seen-help", "1");
      localStorage.setItem("mapringer:units", u);
    }, units === "mi" ? "imperial" : "metric");
    await p.goto(`${DEV_URL}/?day=1&lang=${lang}&nolanding`);
    await p.waitForSelector('button[data-map="easy"]', { visible: true, timeout: 30000 });
    await p.evaluate(() => document.querySelector('button[data-map="easy"]').click());
    await p.waitForFunction(() => window.__map?.getLayer("ring-line") && window.__map.getLayer("mr-satellite"), { timeout: 30000 });
    await new Promise((r) => setTimeout(r, 3000));
    // (the space glow's breathing runs on the clip's clock, set each frame: on the wall clock,
    // frames taken at uneven times caught it at random and it flickered)
    // the game as it is, minus what the clip doesn't need (header, zoom out, credits), and
    // brought in to fit the small frame; plus the result chip (the game's own result card
    // doesn't fit 200 px)
    const resultHtml = await p.evaluate(async () => (await import("/src/i18n.ts")).t("demoResult"));
    // (day 1's ring 1 is now a smaller target: the clip keeps the one it lands on, Hong Kong's
    // 6,500,000, as the result chip's real count shows; the size is the game's own, in its units)
    await p.evaluate(async () => {
      const { people } = await import("/src/i18n.ts");
      for (const s of document.querySelectorAll("#challenge-line strong"))
        if (!/km|mi|公里|英里/.test(s.textContent)) s.textContent = people(6_500_000);
    });
    await p.addStyleTag({ content: `
      .topbar,.bottom,#globe-btn,.zoom-hint,.maplibregl-control-container{display:none!important}
      .challenge{top:8px!important}
      .lock-wrap{bottom:10px!important;right:12px!important}
      .lock-ring{--size:66px;animation:none!important;transition:none!important}
      .space-glow::before{animation-play-state:paused!important;animation-delay:calc(var(--rec-t,0) * -1s)!important}
      .space-glow::after{animation-play-state:paused!important;animation-delay:calc((var(--rec-t,0) + 3.2) * -1s)!important}
      body.demo-green #ring-overlay-path{stroke:#2a9d8f!important;fill:rgba(42,157,143,.25)!important} body.demo-green .crosshair{background:#2a9d8f}
      #rec-result{position:fixed;left:50%;bottom:12px;padding:7px 14px;border-radius:999px;white-space:nowrap;font-size:15px;color:var(--fg);
        background:var(--glass-grain),linear-gradient(180deg,var(--glass-sheen),transparent 40%),var(--glass-fill);
        -webkit-backdrop-filter:var(--glass-blur);backdrop-filter:var(--glass-blur);
        box-shadow:inset 0 0 0 .5px var(--glass-rim),inset 0 1px 0 var(--glass-sheen),0 4px 14px rgba(0,0,0,.18)}` });
    await p.evaluate((html) => {
      const el = document.createElement("div");
      el.id = "rec-result";
      el.innerHTML = html;
      document.body.append(el);
    }, resultHtml);
    const settle = () => p.evaluate(() => Promise.race([new Promise((r) => window.__map.once("idle", r)), new Promise((r) => setTimeout(r, 3000))]));
    const total = Math.round(FPS * SECONDS);
    for (let i = 0; i < total; i++) {
      if (SAMPLE && !SAMPLE.includes(i)) continue;
      const t = i / FPS;
      await p.evaluate((cam, l) => {
        const m = window.__map;
        m.jumpTo(cam);
        document.documentElement.style.setProperty("--rec-t", String(l.t));
        document.body.classList.toggle("demo-green", l.green);
        m.setPaintProperty("ring-line", "line-color", l.green ? "#2a9d8f" : "#e4572e");
        m.setPaintProperty("ring-fill", "fill-color", l.green ? "#2a9d8f" : "#e4572e");
        for (const s of document.querySelectorAll(".challenge-line strong")) {
          s.style.borderRadius = "4px";
          s.style.background = `rgba(228, 87, 46, ${l.pulse})`;
        }
        const lock = document.getElementById("lock-btn");
        // (greyed out while the ring is too small to see, as in the game: no glow then)
        const glow = 10 + 8 * l.breath + 8 * l.press;
        lock.style.boxShadow = lock.classList.contains("need-zoom") ? "" : `0 2px 10px rgba(0,0,0,.3), 0 0 ${glow}px ${1 + 3 * l.breath + 3 * l.press}px rgba(228,87,46,${0.45 + 0.15 * l.breath + 0.25 * l.press})`;
        lock.style.transform = `scale(${1 - 0.12 * l.press})`;
        lock.style.opacity = String(1 - l.gone);
        const res = document.getElementById("rec-result");
        res.style.opacity = String(l.result);
        res.style.transform = `translate(-50%, ${6 * (1 - l.result)}px)`;
      }, camera(t), look(t));
      await settle();
      // (a software-rendered frame can stall now and then: try it again)
      for (let tries = 1; ; tries++) {
        try {
          await p.screenshot({ path: join(frames, `f${String(i).padStart(4, "0")}.png`) });
          break;
        } catch (e) {
          if (tries >= 3) throw e;
          console.log(name, "frame", i, "retrying");
        }
      }
      if (i % 30 === 0) console.log(name, "frame", i, "/", total);
    }
    await p.close();
    if (SAMPLE) {
      console.log(name, "samples in", frames);
      continue;
    }
    execFileSync(FFMPEG, ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(frames, "f%04d.png"), "-c:v", "libx264", "-profile:v", "main", "-pix_fmt", "yuv420p",
      "-crf", "27", "-preset", "slow", "-movflags", "+faststart", "-an", `public/help/${name}.mp4`]);
    execFileSync(FFMPEG, ["-y", "-loglevel", "error", "-i", join(frames, "f0000.png"), "-q:v", "4", `public/help/${name}.jpg`]);
    rmSync(frames, { recursive: true, force: true });
    console.log(name, "done");
  }
await b.close();
