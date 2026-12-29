import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";

export function openPdf(data: ArrayBuffer) {
  GlobalWorkerOptions.workerSrc = worker;
  return getDocument({
    data,
    cMapUrl: "/vendor/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/vendor/pdfjs/standard_fonts/",
    wasmUrl: "/vendor/pdfjs/wasm/",
  });
}

let renderer: Promise<NonNullable<Window["MathJax"]>> | undefined;

async function loadRenderer() {
  const config = {
    loader: {
      paths: { mathjax: "/vendor/mathjax", fonts: "/vendor/fonts" },
      load: [
        "[tex]/amscd", "[tex]/bbox", "[tex]/bbm", "[tex]/boldsymbol",
        "[tex]/bussproofs", "[tex]/cancel", "[tex]/cases", "[tex]/centernot",
        "[tex]/colortbl", "[tex]/colorv2", "[tex]/dsfont", "[tex]/empheq",
        "[tex]/enclose", "[tex]/extpfeil", "[tex]/gensymb", "[tex]/mathtools",
        "[tex]/mhchem", "[tex]/physics", "[tex]/textcomp", "[tex]/unicode",
        "[tex]/units", "[tex]/upgreek"
      ]
    },
    tex: {
      packages: {
        "[+]": [
          "amscd", "bbox", "bbm", "boldsymbol", "bussproofs", "cancel",
          "cases", "centernot", "colortbl", "colorv2", "dsfont", "empheq",
          "enclose", "extpfeil", "gensymb", "mathtools", "mhchem",
          "physics", "textcomp", "unicode", "units", "upgreek"
        ]
      }
    },
    startup: { typeset: false },
    svg: { fontCache: "local" }
  };
  Object.assign(window, { MathJax: config });
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/vendor/mathjax/tex-svg.js";
    script.onload = () => { script.remove(); resolve(); };
    script.onerror = () => { script.remove(); reject(Error("Formula renderer unavailable. Please retry.")); };
    document.head.append(script);
  });
  const math = window.MathJax;
  if (!math?.startup?.promise) throw Error("The local formula renderer did not start.");
  await math.startup.promise;
  return math;
}

export async function formulaSvg(latex: string) {
  renderer ??= loadRenderer().catch(error => {
    renderer = undefined;
    throw error;
  });
  const math = await renderer;
  const node = await math.tex2svgPromise(latex, { display: true });
  const svg = node.querySelector("svg");
  if (!svg) throw Error("This formula could not be rendered.");
  return svg;
}

export async function formulaBlob(latex: string) {
  const svg = await formulaSvg(latex);
  return new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" });
}
