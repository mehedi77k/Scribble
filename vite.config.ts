import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { cpSync, createReadStream, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const vendorRoot = resolve("vendor");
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
  plugins: [
    react(),
    {
      name: "copy-legacy-vendor-assets",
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
          const assetPath = resolve(vendorRoot, `.${pathname.slice("/vendor".length)}`);
          const assetRelativePath = relative(vendorRoot, assetPath);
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
      closeBundle() {
        cpSync("vendor", "dist/vendor", { recursive: true });
        cpSync("legacy", "dist/legacy", { recursive: true });
        const files = readdirSync("dist", { recursive: true, encoding: "utf8" })
          .filter(path => path !== "sw.js" && statSync(resolve("dist", path)).isFile())
          .map(path => "/" + path.replaceAll("\\", "/"))
          .filter(path => !path.startsWith("/vendor/licenses/") && !path.endsWith(".md")).sort();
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
    setupFiles: ["./src/test-setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
  build: {
    // mathjs is a deliberately shared scientific-calculation chunk.
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      input: {
        legacy: "index.html",
        workspace: "workspace.html",
      },
      output: {
        manualChunks: {
          react: ["react", "react-dom"],
          math: ["mathjs"],
          pdf: ["pdfjs-dist"],
          storage: ["dexie"],
          validation: ["zod"],
        },
      },
    },
  },
});

