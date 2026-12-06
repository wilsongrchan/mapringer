import { spawn } from "node:child_process";
import { copyFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { defineConfig, type Plugin } from "vite";

// Relative base by default: gamerabbit.io serves this build at /mapringer/ through a
// rewrite, so absolute /assets/... paths would 404 there. GitHub Pages can still
// override it with BASE_PATH=/<repo>/.
//
// NEXT_PUBLIC_SUPABASE_* (URL and the publishable/anon key, both public by design)
// come from the Supabase integration on Vercel; nothing else from the env reaches
// the browser. (Never prefix a secret like SUPABASE_SECRET_KEY into the build.)
export default defineConfig({
  base: process.env.BASE_PATH ?? "./",
  envPrefix: ["VITE_", "NEXT_PUBLIC_SUPABASE_"],
  plugins: [trophyTools()],
  // the trophy art changes often (the Coin icons tab saves icons.svg, Blender writes its renders in art/):
  // don't reload open pages for it. (public/ stays watched: the server only serves files it knows about)
  server: { watch: { ignored: ["**/art/**", "**/.venv/**"] } },
});

/**
 * The trophy preview's Coin icons tab (dev/trophies.html, dev server only): save
 * art/trophies/icons.svg, and run Blender through art/trophies/trophy_tools.py
 * (a quick render of one coin; re-making a coin's game images and 3D coin).
 */
function trophyTools(): Plugin {
  const COINS = new Set(["rings", "passport", "explorer", "bullseye", "streak", "perfect", "border", "island", "hemis"]); // (ghost, edge: shelved)
  const TIERS = new Set(["bronze", "silver", "gold", "diamond", "special"]);
  const job = { running: false, coin: "", log: [] as string[], done: false, error: "" };
  let busy = false; // one Blender at a time
  const body = (req: IncomingMessage) =>
    new Promise<string>((ok) => {
      let s = "";
      req.on("data", (c) => (s += c));
      req.on("end", () => ok(s));
    });
  const send = (res: ServerResponse, code: number, obj: unknown) => {
    res.statusCode = code;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(obj));
  };
  const tools = (args: string[], line?: (s: string) => void) =>
    new Promise<string>((ok, fail) => {
      const p = spawn("python3", ["art/trophies/trophy_tools.py", ...args]);
      let out = "";
      let err = "";
      p.stdout.on("data", (c) => {
        out += c;
        if (line) for (const l of String(c).split("\n")) if (l.trim()) line(l.trim());
      });
      p.stderr.on("data", (c) => (err += c));
      p.on("close", (code) => (code === 0 ? ok(out) : fail(new Error((err || out).trim().split("\n").slice(-12).join("\n")))));
    });
  return {
    name: "trophy-tools",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__trophies", async (req, res) => {
        try {
          if (req.method === "GET" && req.url === "/job") return send(res, 200, job);
          if (req.method !== "POST") return send(res, 405, { error: "POST only" });
          const text = await body(req);
          if (req.url === "/save") {
            if (!text.includes("<svg") || !text.includes("</svg>")) return send(res, 400, { error: "not an SVG" });
            copyFileSync("art/trophies/icons.svg", "art/trophies/icons.svg.bak");
            writeFileSync("art/trophies/icons.svg", text);
            return send(res, 200, { ok: true });
          }
          const { coin, tier = "gold" } = JSON.parse(text || "{}");
          if (!COINS.has(coin)) return send(res, 400, { error: "unknown coin" });
          if (busy) return send(res, 409, { error: job.running ? `Still updating ${job.coin}` : "Blender is busy" });
          if (req.url === "/render") {
            if (!TIERS.has(tier)) return send(res, 400, { error: "unknown tier" });
            busy = true;
            try {
              return send(res, 200, JSON.parse((await tools(["render", coin, tier])).trim().split("\n").pop()!));
            } finally {
              busy = false;
            }
          }
          if (req.url === "/publish") {
            busy = true;
            Object.assign(job, { running: true, coin, log: [], done: false, error: "" });
            tools(["publish", coin], (l) => job.log.push(l))
              .then(() => (job.done = true))
              .catch((e) => (job.error = String(e.message ?? e)))
              .finally(() => {
                job.running = false;
                busy = false;
              });
            return send(res, 200, { ok: true });
          }
          send(res, 404, { error: "not found" });
        } catch (e) {
          send(res, 500, { error: String((e as Error).message ?? e) });
        }
      });
    },
  };
}
