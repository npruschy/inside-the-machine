import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { verifyAssets, verifyDistribution } from "../../tools/verify-build.mjs";

/** Files the service worker does not precache: the compiler assets are cached by the compile worker. */
const NOT_PRECACHED = /^(sw\.js|\.DS_Store|assets\/(llvm\.wasm|sysroot\.bin|manifest\.json)|licenses\/.*)$|\.map$/;

/** Writes dist/sw.js: the template with this build's version and the list of files of the app shell. */
function serviceWorker(): Plugin {
  let outDir = "dist";
  let publicDir = "public";
  let production = true;
  let manifest: Buffer;
  return {
    name: "itm-service-worker",
    apply: "build",
    configResolved(c) {
      outDir = path.resolve(c.root, c.build.outDir);
      publicDir = c.publicDir;
      production = c.mode !== "test";
    },
    buildStart() {
      try { manifest = verifyAssets(path.join(publicDir, "assets")); }
      catch (e) { this.error(`Cannot build the application: ${e instanceof Error ? e.message : String(e)} Run tools/build-assets.sh first.`); }
    },
    writeBundle() {
      const list: string[] = [];
      const walk = (dir: string) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, e.name);
          if (e.isDirectory()) walk(full);
          else {
            const rel = path.relative(outDir, full).split(path.sep).join("/");
            if (!NOT_PRECACHED.test(rel)) list.push(rel);
          }
        }
      };
      walk(outDir);
      list.sort();
      const hash = createHash("sha256").update(manifest);
      for (const f of list) hash.update(f).update(fs.readFileSync(path.join(outDir, f)));
      const template = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "sw/sw.js"), "utf8");
      hash.update(template);
      fs.writeFileSync(path.join(outDir, "sw.js"), template
        .replace('"__VERSION__"', JSON.stringify(hash.digest("hex").slice(0, 16)))
        .replace("[/*PRECACHE*/]", JSON.stringify(list)));
      verifyDistribution(outDir, production);
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  // Relative URLs everywhere: the static site can be served from any path (GitHub Pages project sites use /repo/).
  base: "./",
  build: {
    target: "es2022", assetsInlineLimit: 0, modulePreload: false,
    rollupOptions: { output: { manualChunks(id) {
      if (id.includes("/node_modules/three/")) return "three";
      if (/\/node_modules\/(?:@codemirror|@lezer|codemirror)\//.test(id)) return "editor";
    } } },
  },
  worker: { format: "es" },
});
