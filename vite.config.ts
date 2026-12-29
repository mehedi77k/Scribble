import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { cpSync, createReadStream, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const vendorRoot = resolve("vendor");
const ocrFiles = new Map([
  ["worker.min.js", "node_modules/tesseract.js/dist/worker.min.js"],
  ["tesseract-LICENSE.txt","node_modules/tesseract.js/LICENSE.md"],
  ["core-LICENSE.txt","node_modules/tesseract.js-core/LICENSE"],
  ...readdirSync("node_modules/tesseract.js-core").filter(name=>/^tesseract-core-lstm\.(wasm\.js|wasm)$/.test(name)).map(name=>[name,"node_modules/tesseract.js-core/"+name]),
  ...["eng","ben"].map(lang=>[lang+".traineddata.gz","node_modules/@tesseract.js-data/"+lang+"/4.0.0/"+lang+".traineddata.gz"])
] as [string,string][]);
const fontRoot = resolve("node_modules/@mathjax");
const fontExtensions = ["bbm", "dsfont", "mhchem"].map(name => "mathjax-" + name + "-font-extension/svg.js");
const glyphs = "mathjax-newcm-font/svg/dynamic/";
const vendorContentTypes: Record<string, string> = {
  ".bcmap": "application/octet-stream",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".otf": "font/otf",
  ".pfb": "application/octet-stream",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

export default defineConfig({
  appType: "mpa",
  plugins: [
    react(),
    {
      name: "local-offline-assets",
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          let pathname: string;
          try {
            pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
          } catch {
            next();
            return;
          }
          if (!pathname.startsWith("/vendor/")) {
            next();
            return;
          }
          const ocr=ocrFiles.get(pathname.slice("/vendor/ocr/".length));
          if(pathname.startsWith("/vendor/ocr/")&&ocr){
            response.setHeader("Content-Type",ocr.endsWith(".wasm")?"application/wasm":ocr.endsWith(".js")?"text/javascript":"application/octet-stream");
            createReadStream(ocr).on("error",next).pipe(response);return;
          }
          const font = pathname.slice("/vendor/fonts/".length);
          const localFont = pathname.startsWith("/vendor/fonts/") &&
            (fontExtensions.includes(font) || (font.startsWith(glyphs) && /^[\w-]+\.js$/.test(font.slice(glyphs.length))));
          const root = localFont ? fontRoot : vendorRoot;
          const assetPath = resolve(root, localFont ? font : "." + pathname.slice("/vendor".length));
          const assetRelativePath = relative(root, assetPath);
          if (assetRelativePath.startsWith("..") || isAbsolute(assetRelativePath)) {
            response.statusCode = 403;
            response.end();
            return;
          }
          try {
            if (!statSync(assetPath).isFile()) {
              next();
              return;
            }
          } catch {
            next();
            return;
          }
          response.setHeader("Content-Type", vendorContentTypes[assetPath.slice(assetPath.lastIndexOf("."))] ?? "application/octet-stream");
          response.setHeader("Cache-Control", "no-cache");
          createReadStream(assetPath).on("error", next).pipe(response);
        });
      },
      // A unit test or dev server shutdown must never write into a running preview.
      writeBundle() {
        cpSync("vendor", "dist/vendor", { recursive: true });
        for(const [name,path] of ocrFiles)cpSync(path,resolve("dist/vendor/ocr",name));
        for (const font of fontExtensions) {
          cpSync(resolve(fontRoot, font), resolve("dist/vendor/fonts", font));
        }
        // Rare glyph sets (~10 MB) are cached on first use, outside the initial offline download.
        cpSync(resolve(fontRoot, glyphs), resolve("dist/vendor/fonts", glyphs), {recursive: true});
        const files = readdirSync("dist", { recursive: true, encoding: "utf8" })
          .filter(path => path !== "sw.js" && statSync(resolve("dist", path)).isFile())
          .map(path => "/" + path.replaceAll("\\", "/"))
          .filter(path => !path.startsWith("/vendor/fonts/" + glyphs) && !path.startsWith("/vendor/licenses/") && !path.endsWith(".md")).sort();
        const worker = readFileSync("scripts/offline-worker.js", "utf8");
        const hash = createHash("sha256").update(worker);
        for (const path of files) hash.update(path).update(readFileSync("dist" + path));
        writeFileSync("dist/sw.js", "const version = " + JSON.stringify(hash.digest("hex")) +
          ", files = " + JSON.stringify(files) + ";\n" + worker);
      },
    },
  ],
  test: {
    environment: "jsdom",
    maxWorkers: 2,
    setupFiles: ["./src/test-setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
  build: {
    // mathjs is a deliberately shared scientific-calculation chunk.
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      input: {
        main: "index.html",
      },
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules\/(react|react-dom|scheduler)\// },
            { name: "math", test: /node_modules\/mathjs\// },
            { name: "pdf", test: /node_modules\/pdfjs-dist\// },
            { name: "storage", test: /node_modules\/dexie\// },
            { name: "validation", test: /node_modules\/zod\// },
          ],
        },
      },
    },
  },
});

