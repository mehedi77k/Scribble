import fs from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const vendor = path.join(root, "vendor");
const modules = path.join(root, "node_modules");

async function copy(source, destination) {
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.copyFile(source, destination);
}

async function main() {
  await fs.rm(vendor, { recursive: true, force: true });
  await fs.mkdir(vendor, { recursive: true });

  await fs.cp(
    path.join(modules, "pdfjs-dist", "cmaps"),
    path.join(vendor, "pdfjs", "cmaps"),
    { recursive: true }
  );
  await fs.cp(
    path.join(modules, "pdfjs-dist", "standard_fonts"),
    path.join(vendor, "pdfjs", "standard_fonts"),
    { recursive: true }
  );
  await fs.cp(
    path.join(modules, "pdfjs-dist", "wasm"),
    path.join(vendor, "pdfjs", "wasm"),
    { recursive: true }
  );
  await copy(
    path.join(modules, "mathjax", "tex-svg.js"),
    path.join(vendor, "mathjax", "tex-svg.js")
  );
  await fs.cp(
    path.join(modules, "mathjax", "sre"),
    path.join(vendor, "mathjax", "sre"),
    { recursive: true }
  );
  await fs.cp(
    path.join(modules, "mathjax", "input", "tex", "extensions"),
    path.join(vendor, "mathjax", "input", "tex", "extensions"),
    { recursive: true }
  );

  const licenses = [
    ["pdfjs-dist", "LICENSE"],
    ["mathjax", "LICENSE"],
    ["mathjs", "LICENSE"]
  ];
  for (const [packageName, licenseName] of licenses) {
    await copy(
      path.join(modules, packageName, licenseName),
      path.join(vendor, "licenses", `${packageName}-${licenseName}`)
    );
  }
  for (const name of [
    "LICENSE_JBIG2",
    "LICENSE_OPENJPEG",
    "LICENSE_PDFJS_JBIG2",
    "LICENSE_PDFJS_OPENJPEG",
    "LICENSE_PDFJS_QCMS",
    "LICENSE_PDFJS_QUICKJS",
    "LICENSE_QCMS",
    "LICENSE_QUICKJS"
  ]) {
    await copy(
      path.join(modules, "pdfjs-dist", "wasm", name),
      path.join(vendor, "licenses", `pdfjs-dist-${name}`)
    );
  }
}

main().catch(error => {
  console.error("Could not build local browser libraries.", error);
  process.exitCode = 1;
});
