// Local Chrome/WebCodecs benchmark harness. Uses the installed stable Chrome,
// not a downloaded browser, so results reflect this machine.
import { chromium } from "playwright-core";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, ...v] = a.replace(/^--/, "").split("=");
  return [k, v.join("=") || "true"];
}));
const mode = args.mode ?? "probe";
const outDir = resolve("artifacts/spike");
await mkdir(outDir, { recursive: true });
const executablePath = args.chrome ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const headless = args.headless !== "false";
const browser = await chromium.launch({
  executablePath,
  headless,
  args: ["--autoplay-policy=no-user-gesture-required", "--enable-features=SharedArrayBuffer", "--ignore-gpu-blocklist"],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const page = await context.newPage();
const consoleMessages = [];
page.on("console", (msg) => { consoleMessages.push(`[${msg.type()}] ${msg.text()}`); if (args.verbose === "true" || msg.type() === "error") console.error(`[browser:${msg.type()}] ${msg.text()}`); });
page.on("pageerror", (err) => { consoleMessages.push(`[pageerror] ${err.message}`); console.error(`[pageerror] ${err.message}`); });
const base = args.url ?? "http://127.0.0.1:5173/spike.html";
const started = Date.now();
await page.goto(base, { waitUntil: "domcontentloaded", timeout: 30_000 });
await page.waitForFunction(() => Boolean(window.__reelSpike), null, { timeout: 30_000 });
const result = { mode, chrome: await browser.version(), headless, startedAt: new Date().toISOString() };
try {
  if (mode === "probe") {
    result.capabilities = await page.evaluate(() => window.__reelSpike.probe());
    await page.screenshot({ path: resolve(outDir, "capabilities.png") });
  } else if (mode === "preview" || mode === "export") {
    if (args.query) await page.goto(`${base}?${args.query}`, { waitUntil: "domcontentloaded" });
    const frames = Number(args.frames ?? (mode === "preview" ? 90 : 60));
    result.init = await page.evaluate(({ frames }) => window.__reelSpike.initPreview(Math.max(90, frames), 1), { frames });
    await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    result.firstFrame = await page.evaluate(() => window.__reelSpike.preview(30));
    await page.screenshot({ path: resolve(outDir, `preview-frame30-${mode}.png`) });
    if (mode === "preview") {
      result.benchmark = await page.evaluate(({ frames }) => window.__reelSpike.previewBenchmark(frames), { frames });
    } else {
      const clips = Number(args.clips ?? 1);
      const preset = args.preset ?? "reel-1080p30-v1";
      const downloadPromise = page.waitForEvent("download", { timeout: 15 * 60_000 });
      const exportPromise = page.evaluate(({ preset, clips }) => window.__reelSpike.export(preset, clips, undefined, true), { preset, clips });
      const [summary, download] = await Promise.all([exportPromise, downloadPromise]);
      const outPath = resolve(outDir, args.out ?? `export-${preset}-${summary.frames}f.mp4`);
      await download.saveAs(outPath);
      result.export = summary;
      result.output = outPath;
    }
  } else throw new Error(`Unknown mode ${mode}`);
  result.ok = true;
} catch (error) {
  result.ok = false;
  result.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  try { await page.screenshot({ path: resolve(outDir, `error-${mode}.png`) }); } catch {}
} finally {
  result.elapsedMs = Date.now() - started;
  result.consoleTail = consoleMessages.slice(-25);
  await writeFile(resolve(outDir, `${mode}-result.json`), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
