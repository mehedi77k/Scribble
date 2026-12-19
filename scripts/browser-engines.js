import * as pdfjsLib from "pdfjs-dist/build/pdf.mjs";
import { all, create } from "mathjs";

globalThis.ScribbleEngines = {
  pdfjsLib,
  math: create(all)
};
