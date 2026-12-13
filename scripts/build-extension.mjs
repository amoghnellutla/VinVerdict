// Builds Lens, the Chrome extension (extension/), into extension/dist: load that folder in chrome://extensions with
// "Load unpacked" (no Chrome Web Store, so no fee). Each script is one self-contained file (content scripts can't be
// modules). Run: npm run build:extension
import { copyFile, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ext = join(root, "extension");
const out = join(ext, "dist");

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const name of ["background", "content", "sidepanel"]) {
  await build({
    configFile: false,
    logLevel: "warn",
    root: ext,
    resolve: { alias: { "@": join(root, "src") } },
    build: {
      outDir: out,
      emptyOutDir: false,
      target: "chrome120",
      minify: false,
      sourcemap: false,
      lib: { entry: join(ext, "src", `${name}.ts`), formats: ["iife"], name: `vvLens_${name}`, fileName: () => `${name}.js` },
    },
  });
}
await copyFile(join(ext, "manifest.json"), join(out, "manifest.json"));
await copyFile(join(ext, "src", "sidepanel.html"), join(out, "sidepanel.html"));
await copyFile(join(ext, "src", "sidepanel.css"), join(out, "sidepanel.css"));
await copyFile(join(root, "public", "icons", "icon-192.png"), join(out, "icon.png"));
console.log(`Lens built: ${out}`);
