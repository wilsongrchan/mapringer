// Record the landing screen's spinning globe (public/landing/globe.mp4 and its
// first frame, globe.jpg): one full turn of the game's satellite globe, so the
// landing shows a globe at once and loops it, instead of the live map's tiles
// streaming in. landing-screen.ts hands over to the live map, at the same
// longitude, as it zooms in.
//
// Needs the dev server running (npm run dev), puppeteer-core (npm i puppeteer-core
// in a scratch folder) driving Chrome (CHROME=…, default the installed Google Chrome),
// and ffmpeg (FFMPEG=…, or the one in the imageio-ffmpeg pip package). Each frame
// turns the globe exactly and waits for its tiles, so it's smooth however slow the render.
//
//   node scripts/render_landing_globe.mjs
//
// One turn in TURN_S seconds at FPS, westward like the Earth seen from space; the
// frames are 360 × 360 on black (the landing masks the globe out with a circle).
// Keep TURN_S, FPS and START_LNG in sync with landing-screen.ts (GLOBE_LOOP).
import puppeteer from "puppeteer-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";

const TURN_S = 36, FPS = 20, START_LNG = 114.3;
const FRAMES = process.env.FRAMES ?? "/tmp/mapringer-globe-frames/";
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FFMPEG = process.env.FFMPEG ?? "ffmpeg";
const DEV = process.env.DEV_URL ?? "http://localhost:5173";
// (frames already there are kept, so a run that stopped can carry on: FRESH=1 starts over)
if (process.env.FRESH) rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });

const browser = await puppeteer.launch({ executablePath: CHROME, headless: "shell" });
const page = await browser.newPage();
await page.setViewport({ width: 360, height: 360, deviceScaleFactor: 1 });
await page.goto(`${DEV}/dev/globe-frames.html`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => !!window.ready); // (true once it exists: its promise resolves to nothing)
await page.evaluate(() => window.ready);
const n = TURN_S * FPS;
for (let i = 0; i < n; i++) {
  const file = `${FRAMES}f${String(i).padStart(4, "0")}.png`;
  if (existsSync(file)) continue;
  const lng = START_LNG - (360 * i) / n;
  await page.evaluate((lng) => window.frame(lng), lng);
  await page.screenshot({ path: file, clip: { x: 0, y: 0, width: 360, height: 360 } });
  if (i % 60 === 0) console.log(`frame ${i} / ${n}`);
}
await browser.close();

mkdirSync("public/landing", { recursive: true });
execFileSync(FFMPEG, ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", `${FRAMES}f%04d.png`,
  "-c:v", "libx264", "-profile:v", "main", "-pix_fmt", "yuv420p", "-crf", "26", "-preset", "slow",
  "-movflags", "+faststart", "-an", "public/landing/globe.mp4"]);
execFileSync(FFMPEG, ["-y", "-loglevel", "error", "-i", `${FRAMES}f0000.png`, "-q:v", "3", "public/landing/globe.jpg"]);
console.log("wrote public/landing/globe.mp4 and globe.jpg");
