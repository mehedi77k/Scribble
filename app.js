const STORAGE_KEY = "scribble-workspace-v1";
const LEGACY_STORAGE_KEY = "goat-note-workspace-v1";
const THEME_KEY = "scribble-theme";
const LEGACY_THEME_KEY = "goat-note-theme";
const GRID_KEY = "scribble-grid";
const LEGACY_GRID_KEY = "goat-note-grid";
const DEFAULT_INK = "#27334a";
const SHORTCUT_COLORS = [DEFAULT_INK, "#2563eb", "#0f766e", "#7c3aed", "#db2777", "#ea580c", "#dc2626"];

const makeNote = (title = "Untitled note") => ({
  id: crypto.randomUUID(),
  title,
  updatedAt: Date.now(),
  mode: "infinite",
  elements: []
});

function isValidElement(element) {
  if (!element || typeof element !== "object") return false;
  if (element.color !== undefined && typeof element.color !== "string") return false;
  if (element.width !== undefined && (!Number.isFinite(element.width) || element.width <= 0)) return false;
  if (element.alpha !== undefined && (!Number.isFinite(element.alpha) || element.alpha < 0 || element.alpha > 1)) return false;

  if (element.type === "stroke") {
    return Array.isArray(element.points) && element.points.length > 0 &&
      element.points.every(point => point && Number.isFinite(point.x) && Number.isFinite(point.y));
  }
  if (["line", "arrow", "rect", "ellipse"].includes(element.type)) {
    return Number.isFinite(element.x1) && Number.isFinite(element.y1) &&
      Number.isFinite(element.x2) && Number.isFinite(element.y2);
  }
  if (element.type === "text") {
    return Number.isFinite(element.x) && Number.isFinite(element.y) && typeof element.text === "string";
  }
  if (element.type === "image") {
    return typeof element.mediaId === "string" && Number.isFinite(element.x) &&
      Number.isFinite(element.y) && Number.isFinite(element.width) && element.width > 0 &&
      Number.isFinite(element.height) && element.height > 0;
  }
  if (element.type === "formula") {
    return typeof element.latex === "string" && element.latex.length <= 2000 &&
      Number.isFinite(element.x) && Number.isFinite(element.y) &&
      Number.isFinite(element.width) && element.width > 0 &&
      Number.isFinite(element.height) && element.height > 0;
  }
  if (element.type === "graph") {
    return ["cartesian", "parametric", "polar"].includes(element.graphType) &&
      [element.x, element.y, element.width, element.height, element.domainMin, element.domainMax,
        element.yMin, element.yMax].every(Number.isFinite) &&
      element.width > 0 && element.height > 0 && element.domainMax > element.domainMin &&
      element.yMax > element.yMin && Array.isArray(element.paths) && element.paths.length <= 501 &&
      element.paths.reduce((count, path) => count + (Array.isArray(path) ? path.length : 0), 0) <= 501 &&
      element.paths.every(path => Array.isArray(path) &&
        path.length <= 1000 && path.every(point => point && Number.isFinite(point.x) && Number.isFinite(point.y)));
  }
  return false;
}

function isValidNote(note) {
  if (!note || typeof note !== "object" || typeof note.title !== "string" ||
      !Array.isArray(note.elements) || note.elements.length > 10000 ||
      !note.elements.every(isValidElement) ||
      (note.mode !== undefined && note.mode !== "infinite" && note.mode !== "a4") ||
      (!note.pdf && note.pdfPages)) return false;
  const validPdfPages = !note.pdfPages ||
    (typeof note.pdfPages === "object" &&
      Object.values(note.pdfPages).every(elements => Array.isArray(elements) &&
        elements.length <= 10000 && elements.every(isValidElement)));
  return !note.pdf || (typeof note.pdf.mediaId === "string" &&
    Number.isInteger(note.pdf.pageCount) && note.pdf.pageCount > 0 && note.pdf.pageCount <= 2000 &&
    Number.isInteger(note.pdf.currentPage) && note.pdf.currentPage > 0 &&
    note.pdf.currentPage <= note.pdf.pageCount && validPdfPages);
}

function loadNotes() {
  try {
    const currentRaw = localStorage.getItem(STORAGE_KEY);
    const raw = currentRaw || localStorage.getItem(LEGACY_STORAGE_KEY);
    const saved = raw ? JSON.parse(raw) : null;
    if (Array.isArray(saved) && saved.length && saved.every(isValidNote)) {
      if (!currentRaw) {
        // The earlier dark-canvas version used near-white as its default ink.
        saved.forEach(note => note.elements.forEach(element => {
          if (element.color?.toLowerCase() === "#f1f5f9") element.color = DEFAULT_INK;
        }));
      }
      return saved;
    }
    if (Array.isArray(saved) && saved.length) console.warn("Saved notes are invalid; starting a fresh note.");
  } catch (error) {
    console.warn("Could not load saved notes.", error);
  }
  return [makeNote("My first note")];
}

let notes = loadNotes();
let activeId = notes[0].id;
let tool = "pen";
let ink = DEFAULT_INK;
let strokeSize = 4;
let zoom = 1;
let panX = 0;
let panY = 0;
let spacePressed = false;
let selectedIndex = null;
let showGrid = (localStorage.getItem(GRID_KEY) || localStorage.getItem(LEGACY_GRID_KEY)) !== "false";
let gesture = null;
let draft = null;
let undoStack = [];
let redoStack = [];
let saveTimer = null;
let toastTimer = null;
let textPoint = null;
let formulaEditIndex = null;
const imageCache = new Map();
const formulaCache = new Map();
const pdfDocumentCache = new Map();
const pdfPageCache = new Map();
const MAX_HISTORY = 40;

const el = {
  canvas: document.querySelector("#noteCanvas"),
  wrap: document.querySelector("#canvasWrap"),
  workspace: document.querySelector("#workspace"),
  sidebar: document.querySelector("#sidebar"),
  notesList: document.querySelector("#notesList"),
  title: document.querySelector("#noteTitleInput"),
  saveState: document.querySelector("#saveState"),
  hint: document.querySelector("#canvasHint"),
  color: document.querySelector("#colorInput"),
  size: document.querySelector("#sizeInput"),
  sizeValue: document.querySelector("#sizeValue"),
  zoomLabel: document.querySelector("#zoomLabel"),
  toolHint: document.querySelector("#toolHint"),
  count: document.querySelector("#noteCount"),
  mode: document.querySelector("#btnMode"),
  modeDialog: document.querySelector("#modeDialog"),
  textDialog: document.querySelector("#textDialog"),
  textInput: document.querySelector("#canvasText"),
  toast: document.querySelector("#toast")
};
const ctx = el.canvas.getContext("2d");
const activeNote = () => notes.find(note => note.id === activeId);

function syncPdfPage(note = activeNote()) {
  if (!note?.pdf) return;
  note.pdfPages ||= {};
  note.pdfPages[note.pdf.currentPage] = note.elements;
}

function getPageSize(note = activeNote()) {
  if (note?.pdf) {
    const size = note.pdf.pageSizes?.[note.pdf.currentPage - 1];
    if (size && Number.isFinite(size.width) && Number.isFinite(size.height)) return size;
    return { width: 794, height: 1123 };
  }
  return { width: 794, height: 1123 };
}

function updatePdfControls(note = activeNote()) {
  const controls = document.querySelector("#pdfPageControls");
  controls.hidden = !note?.pdf;
  if (!note?.pdf) return;
  document.querySelector("#pdfPageLabel").textContent =
    `Page ${note.pdf.currentPage} of ${note.pdf.pageCount}`;
  document.querySelector("#btnPdfPrevious").disabled = note.pdf.currentPage <= 1;
  document.querySelector("#btnPdfNext").disabled = note.pdf.currentPage >= note.pdf.pageCount;
}

async function getPdfDocument(mediaId) {
  if (!pdfDocumentCache.has(mediaId)) {
    pdfDocumentCache.set(mediaId, (async () => {
      const blob = await window.ScribbleMedia.get(mediaId);
      if (!blob) throw new Error("The PDF file is missing from this browser's media storage.");
      const { pdfjsLib } = window.ScribbleEngines;
      pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.mjs";
      const documentTask = pdfjsLib.getDocument({
        data: await blob.arrayBuffer(),
        cMapUrl: "vendor/pdfjs/cmaps/",
        cMapPacked: true,
        standardFontDataUrl: "vendor/pdfjs/standard_fonts/",
        wasmUrl: "vendor/pdfjs/wasm/"
      });
      return documentTask.promise;
    })());
  }
  return pdfDocumentCache.get(mediaId);
}

async function ensurePdfPage(note, pageNumber = note.pdf.currentPage) {
  const key = `${note.pdf.mediaId}:${pageNumber}`;
  if (!pdfPageCache.has(key)) {
    const renderTask = (async () => {
      const pdfDocument = await getPdfDocument(note.pdf.mediaId);
      const page = await pdfDocument.getPage(pageNumber);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = 794 / baseViewport.width;
      const viewport = page.getViewport({ scale });
      const pixelRatio = 1.5;
      const pageCanvas = window.document.createElement("canvas");
      pageCanvas.width = Math.ceil(viewport.width * pixelRatio);
      pageCanvas.height = Math.ceil(viewport.height * pixelRatio);
      const pageContext = pageCanvas.getContext("2d");
      await page.render({
        canvasContext: pageContext,
        viewport: page.getViewport({ scale: scale * pixelRatio })
      }).promise;
      if (!note.pdf.pageSizes) note.pdf.pageSizes = [];
      note.pdf.pageSizes[pageNumber - 1] = { width: 794, height: viewport.height };
      return pageCanvas;
    })();
    pdfPageCache.set(key, renderTask);
    renderTask.then(pageCanvas => pdfPageCache.set(key, pageCanvas), () => pdfPageCache.delete(key));
  }
  return pdfPageCache.get(key);
}

async function ensureImage(element) {
  if (!imageCache.has(element.mediaId)) {
    const loadTask = (async () => {
      const blob = await window.ScribbleMedia.get(element.mediaId);
      if (!blob) throw new Error("An inserted image is missing from this browser's media storage.");
      const image = new Image();
      const url = URL.createObjectURL(blob);
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error("Could not decode an inserted image."));
        image.src = url;
      });
      return { image, url };
    })();
    imageCache.set(element.mediaId, loadTask);
    loadTask.then(result => imageCache.set(element.mediaId, result), () => imageCache.delete(element.mediaId));
  }
  return imageCache.get(element.mediaId);
}

async function ensureFormula(element) {
  if (!formulaCache.has(element.id)) {
    const renderTask = (async () => {
      await window.MathJax.startup.promise;
      const rendered = await window.MathJax.tex2svgPromise(element.latex, { display: true });
      const svg = rendered.querySelector("svg");
      if (!svg) throw new Error("MathJax did not produce an SVG formula.");
      const image = new Image();
      const url = URL.createObjectURL(new Blob(
        [new XMLSerializer().serializeToString(svg)],
        { type: "image/svg+xml" }
      ));
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error("Could not decode the rendered formula."));
        image.src = url;
      });
      return { image, url };
    })();
    formulaCache.set(element.id, renderTask);
    renderTask.then(result => formulaCache.set(element.id, result), () => formulaCache.delete(element.id));
  }
  return formulaCache.get(element.id);
}

function preloadVisibleMedia(note) {
  const pending = [];
  if (note.pdf) pending.push(ensurePdfPage(note).catch(error => {
    console.error("Could not render the PDF page.", error);
    if (activeNote() === note) showToast(error.message || "Could not render this PDF page.");
  }));
  note.elements.forEach(element => {
    if (element.type === "image") pending.push(ensureImage(element).catch(error => {
      console.error("Could not load an inserted image.", error);
      if (activeNote() === note) showToast(error.message || "Could not load this image.");
    }));
    if (element.type === "formula") pending.push(ensureFormula(element).catch(error => {
      console.error("Could not render a formula.", error);
      if (activeNote() === note) showToast(error.message || "Could not render this formula.");
    }));
  });
  Promise.all(pending).then(() => {
    if (activeNote() === note) renderCanvas();
  });
}

function saveNotes() {
  try {
    syncPdfPage();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
    el.saveState.classList.remove("saving");
    el.saveState.innerHTML = "<i></i> Saved";
  } catch (error) {
    console.error("Could not save notes.", error);
    el.saveState.classList.remove("saving");
    el.saveState.innerHTML = "<i></i> Save failed";
    showToast("Storage is full. Export notes to keep a backup.");
  }
}

function scheduleSave() {
  syncPdfPage();
  el.saveState.classList.add("saving");
  el.saveState.innerHTML = "<i></i> Saving";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNotes, 260);
}

function showToast(message) {
  el.toast.textContent = message;
  el.toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove("visible"), 2200);
}

function setStrokeSize(size) {
  strokeSize = Math.min(28, Math.max(1, size));
  el.size.value = strokeSize;
  el.sizeValue.value = strokeSize;
  el.sizeValue.textContent = strokeSize;
}

function cycleInkColor(direction) {
  const currentIndex = SHORTCUT_COLORS.indexOf(ink.toLowerCase());
  const nextIndex = currentIndex < 0
    ? (direction > 0 ? 0 : SHORTCUT_COLORS.length - 1)
    : (currentIndex + direction + SHORTCUT_COLORS.length) % SHORTCUT_COLORS.length;
  ink = SHORTCUT_COLORS[nextIndex];
  el.color.value = ink;
}

function renderNotes() {
  el.count.textContent = notes.length;
  el.notesList.innerHTML = "";
  [...notes].sort((a, b) => b.updatedAt - a.updatedAt).forEach(note => {
    const item = document.createElement("div");
    item.className = `note-item${note.id === activeId ? " active" : ""}`;
    item.dataset.id = note.id;
    const thumb = document.createElement("span");
    thumb.className = "note-thumb";
    thumb.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 4h14v16H5zM8 8h8M8 12h5"/></svg>';
    const info = document.createElement("span");
    info.className = "note-info";
    const name = document.createElement("span");
    name.className = "note-name";
    name.textContent = note.title || "Untitled note";
    const meta = document.createElement("span");
    meta.className = "note-meta";
    meta.textContent = `${note.elements.length} ${note.elements.length === 1 ? "object" : "objects"} · ${new Date(note.updatedAt).toLocaleDateString()}`;
    info.append(name, meta);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "note-delete";
    remove.setAttribute("aria-label", `Delete ${note.title || "untitled note"}`);
    remove.textContent = "×";
    item.append(thumb, info, remove);
    el.notesList.append(item);
  });
}

function setActiveNote(id) {
  syncPdfPage(activeNote());
  activeId = id;
  selectedIndex = null;
  const note = activeNote();
  el.title.value = note.title;
  el.mode.textContent = `${note.mode === "a4" ? "A4 page" : "Infinite"} ⌄`;
  document.querySelectorAll(".mode-option").forEach(option => {
    option.classList.toggle("selected", option.value === note.mode);
  });
  undoStack = [];
  redoStack = [];
  updateHistoryButtons();
  renderNotes();
  renderCanvas();
  preloadVisibleMedia(note);
}

function createNote() {
  const note = makeNote(`Note ${notes.length + 1}`);
  notes.unshift(note);
  scheduleSave();
  setActiveNote(note.id);
  el.title.focus();
  el.title.select();
  el.sidebar.classList.remove("mobile-open");
}

function pointFromEvent(event) {
  const rect = el.canvas.getBoundingClientRect();
  const offset = getSceneOffset(rect.width, rect.height, activeNote().mode);
  return { x: (event.clientX - rect.left - panX - offset.x) / zoom, y: (event.clientY - rect.top - panY - offset.y) / zoom };
}

function pushUndo() {
  const note = activeNote();
  if (!note) return;
  undoStack.push(JSON.stringify(note.elements));
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack = [];
  updateHistoryButtons();
}

function updateHistoryButtons() {
  document.querySelector("#btnUndo").disabled = undoStack.length === 0;
  document.querySelector("#btnRedo").disabled = redoStack.length === 0;
}

function undo() {
  if (!undoStack.length) return;
  const note = activeNote();
  redoStack.push(JSON.stringify(note.elements));
  note.elements = JSON.parse(undoStack.pop());
  selectedIndex = null;
  note.updatedAt = Date.now();
  updateHistoryButtons();
  scheduleSave();
  renderCanvas();
  renderNotes();
}

function redo() {
  if (!redoStack.length) return;
  const note = activeNote();
  undoStack.push(JSON.stringify(note.elements));
  note.elements = JSON.parse(redoStack.pop());
  selectedIndex = null;
  note.updatedAt = Date.now();
  updateHistoryButtons();
  scheduleSave();
  renderCanvas();
  renderNotes();
}

function resizeCanvas() {
  const rect = el.wrap.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  el.canvas.width = Math.round(rect.width * dpr);
  el.canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  renderCanvas();
}

function renderCanvas() {
  const note = activeNote();
  if (!note || !el.canvas.width) return;
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const width = el.canvas.width / dpr;
  const height = el.canvas.height / dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = getComputedStyle(document.body).getPropertyValue("--canvas-bg").trim();
  ctx.fillRect(0, 0, width, height);

  const offset = getSceneOffset(width, height, note.mode);
  if (note.mode === "a4") {
    const pageSize = getPageSize(note);
    const pageW = pageSize.width * zoom;
    const pageH = pageSize.height * zoom;
    const x = offset.x + panX;
    const y = offset.y + panY;
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.35)";
    ctx.shadowBlur = 24;
    ctx.fillStyle = document.body.classList.contains("dark") ? "#f4f5f7" : "#fff";
    ctx.fillRect(x, y, pageW, pageH);
    ctx.restore();
    ctx.strokeStyle = "rgba(90,100,115,.25)";
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, pageW, pageH);
  }

  if (showGrid && note.mode === "infinite") drawGrid(width, height);
  ctx.save();
  ctx.translate(panX + offset.x, panY + offset.y);
  ctx.scale(zoom, zoom);
  if (note.pdf) {
    const pageSize = getPageSize(note);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, pageSize.width, pageSize.height);
    const pageCanvas = pdfPageCache.get(`${note.pdf.mediaId}:${note.pdf.currentPage}`);
    if (pageCanvas && typeof pageCanvas.then !== "function") {
      ctx.drawImage(pageCanvas, 0, 0, pageSize.width, pageSize.height);
    }
  }
  note.elements.forEach(element => drawElement(element));
  if (draft) drawElement(draft);
  drawSelection(note);
  ctx.restore();
  el.hint.classList.toggle("hidden", note.elements.length > 0);
  el.zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
  updatePdfControls(note);
}

function getSceneOffset(width, height, mode) {
  const pageSize = getPageSize();
  return mode === "a4"
    ? { x: (width - pageSize.width * zoom) / 2, y: (height - pageSize.height * zoom) / 2 }
    : { x: 0, y: 0 };
}

function drawGrid(width, height) {
  const step = 28 * zoom;
  if (step < 5) return;
  const offsetX = ((panX % step) + step) % step;
  const offsetY = ((panY % step) + step) % step;
  ctx.save();
  ctx.fillStyle = document.body.classList.contains("dark") ? "rgba(148,163,184,.14)" : "rgba(80,100,120,.16)";
  for (let x = offsetX; x < width; x += step) {
    for (let y = offsetY; y < height; y += step) ctx.fillRect(x, y, 1, 1);
  }
  ctx.restore();
}

function drawElement(element, target = ctx) {
  target.save();
  target.lineCap = "round";
  target.lineJoin = "round";
  target.strokeStyle = element.color || DEFAULT_INK;
  target.fillStyle = element.color || DEFAULT_INK;
  target.lineWidth = element.width || 3;
  target.globalAlpha = element.alpha ?? 1;
  if (element.type === "stroke" && element.points.length) {
    target.beginPath();
    target.moveTo(element.points[0].x, element.points[0].y);
    for (let i = 1; i < element.points.length; i++) {
      const p = element.points[i];
      target.lineTo(p.x, p.y);
    }
    if (element.points.length === 1) target.lineTo(element.points[0].x + .1, element.points[0].y + .1);
    target.stroke();
  } else if (element.type === "line" || element.type === "arrow") {
    target.beginPath();
    target.moveTo(element.x1, element.y1);
    target.lineTo(element.x2, element.y2);
    target.stroke();
    if (element.type === "arrow") {
      const angle = Math.atan2(element.y2 - element.y1, element.x2 - element.x1);
      const head = Math.max(9, element.width * 3);
      target.beginPath();
      target.moveTo(element.x2, element.y2);
      target.lineTo(element.x2 - head * Math.cos(angle - .45), element.y2 - head * Math.sin(angle - .45));
      target.moveTo(element.x2, element.y2);
      target.lineTo(element.x2 - head * Math.cos(angle + .45), element.y2 - head * Math.sin(angle + .45));
      target.stroke();
    }
  } else if (element.type === "rect") {
    target.strokeRect(element.x1, element.y1, element.x2 - element.x1, element.y2 - element.y1);
  } else if (element.type === "ellipse") {
    const x = (element.x1 + element.x2) / 2;
    const y = (element.y1 + element.y2) / 2;
    target.beginPath();
    target.ellipse(x, y, Math.max(1, Math.abs(element.x2 - element.x1) / 2), Math.max(1, Math.abs(element.y2 - element.y1) / 2), 0, 0, Math.PI * 2);
    target.stroke();
  } else if (element.type === "text") {
    target.globalAlpha = 1;
    target.font = "18px Inter, system-ui, sans-serif";
    target.textBaseline = "top";
    element.text.split("\n").forEach((line, index) => target.fillText(line, element.x, element.y + index * 25));
  } else if (element.type === "image" || element.type === "formula") {
    const cached = element.type === "image"
      ? imageCache.get(element.mediaId)
      : formulaCache.get(element.id);
    if (cached && typeof cached.then !== "function") {
      target.drawImage(cached.image, element.x, element.y, element.width, element.height);
    } else if (element.type === "image") {
      ensureImage(element).then(() => {
        if (activeNote()?.elements.includes(element)) renderCanvas();
      }).catch(error => console.error("Could not load an inserted image.", error));
    } else {
      ensureFormula(element).then(() => {
        if (activeNote()?.elements.includes(element)) renderCanvas();
      }).catch(error => console.error("Could not render a formula.", error));
    }
  } else if (element.type === "graph") {
    drawGraph(element, target);
  }
  target.restore();
}

function drawGraph(element, target) {
  const { x, y, width, height, domainMin, domainMax, yMin, yMax } = element;
  const xMin = element.graphType === "cartesian" ? domainMin : yMin;
  const xMax = element.graphType === "cartesian" ? domainMax : yMax;
  const color = element.color || DEFAULT_INK;
  target.save();
  target.globalAlpha = 1;
  target.translate(x, y);
  target.fillStyle = "#fff";
  target.fillRect(0, 0, width, height);
  target.strokeStyle = "#dce2ea";
  target.lineWidth = 1;
  target.strokeRect(0, 0, width, height);
  target.font = "11px system-ui, sans-serif";
  target.fillStyle = "#64748b";
  target.textAlign = "center";
  target.textBaseline = "top";
  const divisions = 10;
  for (let index = 0; index <= divisions; index++) {
    const gridX = width * index / divisions;
    const gridY = height * index / divisions;
    target.strokeStyle = "rgba(100,116,139,.18)";
    target.beginPath();
    target.moveTo(gridX, 0);
    target.lineTo(gridX, height);
    target.moveTo(0, gridY);
    target.lineTo(width, gridY);
    target.stroke();
    const xValue = xMin + (xMax - xMin) * index / divisions;
    target.fillText(Number(xValue.toPrecision(3)).toString(), gridX, height - 14);
  }
  const zeroX = xMin <= 0 && xMax >= 0
    ? width * -xMin / (xMax - xMin)
    : null;
  const zeroY = yMin <= 0 && yMax >= 0
    ? height * yMax / (yMax - yMin)
    : null;
  target.strokeStyle = "#64748b";
  target.lineWidth = 1.5;
  target.beginPath();
  if (zeroX !== null) {
    target.moveTo(zeroX, 0);
    target.lineTo(zeroX, height);
  }
  if (zeroY !== null) {
    target.moveTo(0, zeroY);
    target.lineTo(width, zeroY);
  }
  target.stroke();
  target.strokeStyle = color;
  target.lineWidth = Math.max(2, element.widthLine || 2);
  target.lineCap = "round";
  target.lineJoin = "round";
  target.save();
  target.beginPath();
  target.rect(0, 0, width, height);
  target.clip();
  element.paths.forEach(path => {
    if (!path.length) return;
    target.beginPath();
    target.moveTo(path[0].x, path[0].y);
    path.slice(1).forEach(point => target.lineTo(point.x, point.y));
    target.stroke();
  });
  target.restore();
  target.restore();
}

function getElementBounds(element) {
  if (element.type === "stroke") {
    if (!element.points.length) return { x: 0, y: 0, width: 0, height: 0 };
    const xs = element.points.map(point => point.x);
    const ys = element.points.map(point => point.y);
    return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  }
  if (element.type === "text") {
    ctx.save();
    ctx.font = "18px Inter, system-ui, sans-serif";
    const width = Math.max(...element.text.split("\n").map(line => ctx.measureText(line).width));
    ctx.restore();
    return { x: element.x, y: element.y, width, height: element.text.split("\n").length * 25 };
  }
  if (["image", "formula", "graph"].includes(element.type)) {
    return { x: element.x, y: element.y, width: element.width, height: element.height };
  }
  return {
    x: Math.min(element.x1, element.x2),
    y: Math.min(element.y1, element.y2),
    width: Math.abs(element.x2 - element.x1),
    height: Math.abs(element.y2 - element.y1)
  };
}

function drawSelection(note) {
  if (selectedIndex === null || !note.elements[selectedIndex]) return;
  const bounds = getElementBounds(note.elements[selectedIndex]);
  const padding = 6 / zoom;
  ctx.save();
  ctx.strokeStyle = getComputedStyle(document.body).getPropertyValue("--accent").trim();
  ctx.lineWidth = 1 / zoom;
  ctx.setLineDash([4 / zoom, 3 / zoom]);
  ctx.strokeRect(bounds.x - padding, bounds.y - padding, bounds.width + padding * 2, bounds.height + padding * 2);
  if (note.elements[selectedIndex].type === "image") {
    ctx.setLineDash([]);
    ctx.fillStyle = getComputedStyle(document.body).getPropertyValue("--accent").trim();
    ctx.fillRect(bounds.x + bounds.width - 4 / zoom, bounds.y + bounds.height - 4 / zoom, 8 / zoom, 8 / zoom);
  }
  ctx.restore();
}

function distanceToSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (!lengthSquared) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  return Math.hypot(point.x - start.x - t * dx, point.y - start.y - t * dy);
}

function elementContainsPoint(element, point, tolerance) {
  if (element.type === "stroke") {
    if (element.points.length === 1) return Math.hypot(element.points[0].x - point.x, element.points[0].y - point.y) <= tolerance;
    return element.points.some((start, index) => index > 0 && distanceToSegment(point, element.points[index - 1], start) <= tolerance);
  }
  if (element.type === "line" || element.type === "arrow") {
    return distanceToSegment(point, { x: element.x1, y: element.y1 }, { x: element.x2, y: element.y2 }) <= tolerance;
  }
  const bounds = getElementBounds(element);
  if (["text", "rect", "image", "formula", "graph"].includes(element.type)) {
    return point.x >= bounds.x - tolerance && point.x <= bounds.x + bounds.width + tolerance &&
      point.y >= bounds.y - tolerance && point.y <= bounds.y + bounds.height + tolerance;
  }
  if (element.type === "ellipse") {
    const rx = bounds.width / 2;
    const ry = bounds.height / 2;
    if (!rx || !ry) return false;
    const normalizedDistance = Math.hypot((point.x - bounds.x - rx) / rx, (point.y - bounds.y - ry) / ry);
    return Math.abs(normalizedDistance - 1) <= tolerance / Math.min(rx, ry);
  }
  return false;
}

function findElementAt(point) {
  const elements = activeNote().elements;
  for (let index = elements.length - 1; index >= 0; index--) {
    if (elementContainsPoint(elements[index], point, 10 / zoom)) return index;
  }
  return null;
}

function isImageResizeHandle(element, point) {
  if (element?.type !== "image") return false;
  const bounds = getElementBounds(element);
  const tolerance = 8 / zoom;
  return Math.abs(point.x - bounds.x - bounds.width) <= tolerance &&
    Math.abs(point.y - bounds.y - bounds.height) <= tolerance;
}

function moveElement(element, dx, dy) {
  if (element.type === "stroke") {
    element.points.forEach(point => {
      point.x += dx;
      point.y += dy;
    });
  } else if (element.type === "text") {
    element.x += dx;
    element.y += dy;
  } else if (["image", "formula", "graph"].includes(element.type)) {
    element.x += dx;
    element.y += dy;
  } else {
    element.x1 += dx;
    element.y1 += dy;
    element.x2 += dx;
    element.y2 += dy;
  }
}

function updateNote() {
  const note = activeNote();
  if (!note) return;
  note.updatedAt = Date.now();
  renderNotes();
  scheduleSave();
}

function getToolLabel() {
  const labels = {
    pen: "Pen · draw on the canvas",
    highlighter: "Highlighter · draw to emphasize",
    eraser: "Eraser · remove nearby strokes",
    select: "Select · drag an object to move it",
    pan: "Pan · drag to move around",
    text: "Text · click the canvas to add a text note",
    line: "Line · drag to draw a line",
    arrow: "Arrow · drag to draw an arrow",
    rect: "Rectangle · drag to draw a rectangle",
    ellipse: "Ellipse · drag to draw an ellipse"
  };
  return labels[tool];
}

function setTool(next) {
  tool = next;
  if (tool !== "select") selectedIndex = null;
  document.querySelectorAll(".tool-btn").forEach(button => button.classList.toggle("active", button.dataset.tool === tool));
  el.canvas.className = `tool-${tool}`;
  el.toolHint.textContent = getToolLabel();
  renderCanvas();
}

function zoomAt(nextZoom, clientX, clientY) {
  const rect = el.canvas.getBoundingClientRect();
  const x = clientX === undefined ? rect.width / 2 : clientX - rect.left;
  const y = clientY === undefined ? rect.height / 2 : clientY - rect.top;
  const oldOffset = getSceneOffset(rect.width, rect.height, activeNote().mode);
  const worldX = (x - panX - oldOffset.x) / zoom;
  const worldY = (y - panY - oldOffset.y) / zoom;
  zoom = Math.min(3, Math.max(.25, nextZoom));
  const newOffset = getSceneOffset(rect.width, rect.height, activeNote().mode);
  panX = x - worldX * zoom - newOffset.x;
  panY = y - worldY * zoom - newOffset.y;
  renderCanvas();
}

function eraseAt(point) {
  const note = activeNote();
  const radius = (strokeSize * 2 + 12) / zoom;
  let removed = false;
  note.elements = note.elements.filter(element => {
    let hit = false;
    if (element.type === "stroke") {
      hit = element.points.length === 1
        ? Math.hypot(element.points[0].x - point.x, element.points[0].y - point.y) < radius
        : element.points.some((start, index) => index > 0 && distanceToSegment(point, element.points[index - 1], start) < radius);
    } else if (element.type === "text") {
      const bounds = getElementBounds(element);
      hit = point.x >= bounds.x - radius && point.x <= bounds.x + bounds.width + radius &&
        point.y >= bounds.y - radius && point.y <= bounds.y + bounds.height + radius;
    } else if (element.type === "line" || element.type === "arrow") {
      hit = distanceToSegment(point, { x: element.x1, y: element.y1 }, { x: element.x2, y: element.y2 }) < radius;
    } else {
      const bounds = getElementBounds(element);
      hit = point.x >= bounds.x - radius && point.x <= bounds.x + bounds.width + radius &&
        point.y >= bounds.y - radius && point.y <= bounds.y + bounds.height + radius;
    }
    if (hit) removed = true;
    return !hit;
  });
  if (removed) {
    selectedIndex = null;
    renderCanvas();
  }
}

function addText(point, text) {
  const note = activeNote();
  pushUndo();
  note.elements.push({ type: "text", x: point.x, y: point.y, text, color: ink });
  updateNote();
  renderCanvas();
}

let previewRequest = 0;
async function updateFormulaPreview() {
  const request = ++previewRequest;
  const input = document.querySelector("#formulaInput").value.trim();
  const preview = document.querySelector("#formulaPreview");
  const error = document.querySelector("#formulaError");
  error.textContent = "";
  preview.replaceChildren();
  if (!input) return;
  try {
    await window.MathJax.startup.promise;
    const rendered = await window.MathJax.tex2svgPromise(input, { display: true });
    if (request === previewRequest) preview.replaceChildren(rendered);
  } catch (renderError) {
    if (request === previewRequest) error.textContent = renderError.message || "Invalid LaTeX expression.";
  }
}

function openFormulaEditor(element, index = null) {
  formulaEditIndex = index;
  document.querySelector("#formulaInput").value = element?.latex || "";
  document.querySelector("#formulaError").textContent = "";
  document.querySelector("#formulaPreview").replaceChildren();
  document.querySelector("#formulaDialog").showModal();
  updateFormulaPreview();
}

function compileExpression(expression, variables) {
  const { math } = window.ScribbleEngines;
  const tree = math.parse(expression);
  const functions = new Set([
    "sin", "cos", "tan", "asin", "acos", "atan", "atan2", "sinh", "cosh", "tanh",
    "sqrt", "abs", "exp", "log", "log10", "log2", "min", "max", "floor", "ceil", "round", "sign"
  ]);
  const operators = new Set(["+", "-", "*", "/", "^", "%", "mod"]);
  function validate(node) {
    if (node.isConstantNode) return typeof node.value === "number";
    if (node.isSymbolNode) return variables.has(node.name) || ["pi", "e"].includes(node.name);
    if (node.isParenthesisNode) return validate(node.content);
    if (node.isOperatorNode) return operators.has(node.op) && node.args.every(validate);
    if (node.isFunctionNode) {
      return node.fn.isSymbolNode && functions.has(node.fn.name) && node.args.every(validate);
    }
    return false;
  }
  if (!validate(tree)) throw new Error("Use numbers, x/t/θ, arithmetic, and supported math functions only.");
  return tree.compile();
}

function buildGraphElement() {
  const graphType = document.querySelector("#graphType").value;
  const firstExpression = graphType === "cartesian"
    ? document.querySelector("#graphFx").value.trim()
    : graphType === "parametric"
      ? document.querySelector("#graphXt").value.trim()
      : document.querySelector("#graphRTheta").value.trim();
  const secondExpression = graphType === "parametric"
    ? document.querySelector("#graphYt").value.trim()
    : "";
  const domainMin = Number(document.querySelector("#graphMin").value);
  const domainMax = Number(document.querySelector("#graphMax").value);
  const yMin = Number(document.querySelector("#graphYMin").value);
  const yMax = Number(document.querySelector("#graphYMax").value);
  if (![domainMin, domainMax, yMin, yMax].every(Number.isFinite) ||
      domainMin >= domainMax || yMin >= yMax) {
    throw new Error("Graph ranges must be finite and increasing.");
  }
  const domainSpan = domainMax - domainMin;
  if (domainSpan > 1e6 || yMax - yMin > 1e6) {
    throw new Error("Graph ranges must be smaller than 1,000,000 units.");
  }
  if (!firstExpression || (graphType === "parametric" && !secondExpression)) {
    throw new Error("Enter an expression for each graph equation.");
  }
  const variables = new Set([graphType === "cartesian" ? "x" : graphType === "polar" ? "theta" : "t"]);
  const first = compileExpression(firstExpression, variables);
  const second = graphType === "parametric" ? compileExpression(secondExpression, variables) : null;
  const width = 520;
  const height = 360;
  const paths = [];
  let path = [];
  for (let index = 0; index <= 500; index++) {
    const variable = domainMin + domainSpan * index / 500;
    const scope = { [graphType === "cartesian" ? "x" : graphType === "polar" ? "theta" : "t"]: variable };
    try {
      let x;
      let y;
      if (graphType === "cartesian") {
        x = variable;
        y = first.evaluate(scope);
      } else if (graphType === "parametric") {
        x = first.evaluate(scope);
        y = second.evaluate(scope);
      } else {
        const radius = first.evaluate(scope);
        x = radius * Math.cos(variable);
        y = radius * Math.sin(variable);
      }
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("non-finite sample");
      const xMin = graphType === "cartesian" ? domainMin : yMin;
      const xMax = graphType === "cartesian" ? domainMax : yMax;
      if (x < xMin - 10 * (xMax - xMin) || x > xMax + 10 * (xMax - xMin) ||
          y < yMin - 10 * (yMax - yMin) || y > yMax + 10 * (yMax - yMin)) {
        throw new Error("sample outside graph");
      }
      const point = {
        x: width * (x - xMin) / (xMax - xMin),
        y: height * (yMax - y) / (yMax - yMin)
      };
      if (path.length && Math.abs(point.y - path[path.length - 1].y) > height * 2) {
        paths.push(path);
        path = [];
      }
      path.push(point);
    } catch {
      // Discontinuous or non-real samples end one curve segment and start another.
      if (path.length) paths.push(path);
      path = [];
    }
  }
  if (path.length) paths.push(path);
  if (!paths.some(points => points.length > 1)) throw new Error("This expression has no plottable values in the chosen range.");
  const center = canvasCenterPoint();
  return {
    type: "graph",
    graphType,
    expression: firstExpression,
    secondExpression,
    domainMin,
    domainMax,
    yMin,
    yMax,
    x: center.x - width / 2,
    y: center.y - height / 2,
    width,
    height,
    color: ink,
    paths
  };
}

function canvasCenterPoint() {
  const rect = el.canvas.getBoundingClientRect();
  const offset = getSceneOffset(rect.width, rect.height, activeNote().mode);
  return {
    x: (rect.width / 2 - panX - offset.x) / zoom,
    y: (rect.height / 2 - panY - offset.y) / zoom
  };
}

function addPdfPage(note, pageNumber) {
  if (!note.pdfPages) note.pdfPages = {};
  note.pdfPages[note.pdf.currentPage] = note.elements;
  note.pdf.currentPage = pageNumber;
  note.elements = note.pdfPages[pageNumber] || [];
  selectedIndex = null;
  undoStack = [];
  redoStack = [];
  updateHistoryButtons();
  scheduleSave();
  renderCanvas();
  preloadVisibleMedia(note);
}

el.canvas.addEventListener("pointerdown", event => {
  if (event.button !== 0 && event.pointerType === "mouse") return;
  event.preventDefault();
  el.canvas.setPointerCapture(event.pointerId);
  const point = pointFromEvent(event);
  if (tool === "text") {
    textPoint = point;
    el.textDialog.showModal();
    el.textInput.focus();
    return;
  }
  if (tool === "pan" || event.button === 1 || spacePressed) {
    gesture = { type: "pan", x: event.clientX, y: event.clientY, panX, panY };
    el.canvas.classList.add("is-panning");
    return;
  }
  if (tool === "select") {
    if (selectedIndex !== null && isImageResizeHandle(activeNote().elements[selectedIndex], point)) {
      const image = activeNote().elements[selectedIndex];
      gesture = {
        type: "resize",
        index: selectedIndex,
        startX: point.x,
        startY: point.y,
        width: image.width,
        height: image.height,
        changed: false
      };
      return;
    }
    selectedIndex = findElementAt(point);
    if (selectedIndex !== null) gesture = { type: "move", index: selectedIndex, last: point, moved: false };
    renderCanvas();
    return;
  }
  selectedIndex = null;
  pushUndo();
  if (tool === "eraser") {
    gesture = { type: "eraser" };
    eraseAt(point);
    return;
  }
  if (tool === "pen" || tool === "highlighter") {
    const pressure = event.pressure > 0 ? event.pressure : .5;
    draft = {
      type: "stroke",
      color: ink,
      width: tool === "highlighter" ? strokeSize * 3 : strokeSize * (.55 + pressure),
      alpha: tool === "highlighter" ? .26 : 1,
      points: [point]
    };
    gesture = { type: "draw" };
    renderCanvas();
    return;
  }
  if (["line", "arrow", "rect", "ellipse"].includes(tool)) {
    draft = { type: tool, x1: point.x, y1: point.y, x2: point.x, y2: point.y, color: ink, width: strokeSize, alpha: 1 };
    gesture = { type: "shape" };
  }
});

el.canvas.addEventListener("pointermove", event => {
  if (!gesture) return;
  const point = pointFromEvent(event);
  if (gesture.type === "pan") {
    panX = gesture.panX + event.clientX - gesture.x;
    panY = gesture.panY + event.clientY - gesture.y;
  } else if (gesture.type === "draw") {
    draft.points.push(point);
  } else if (gesture.type === "eraser") {
    eraseAt(point);
  } else if (gesture.type === "move") {
    const dx = point.x - gesture.last.x;
    const dy = point.y - gesture.last.y;
    if (dx || dy) {
      if (!gesture.moved) {
        pushUndo();
        gesture.moved = true;
      }
      moveElement(activeNote().elements[gesture.index], dx, dy);
      gesture.last = point;
    }
  } else if (gesture.type === "resize") {
    const image = activeNote().elements[gesture.index];
    const width = Math.max(32, gesture.width + point.x - gesture.startX);
    const height = Math.max(32, gesture.height + point.y - gesture.startY);
    if (!gesture.changed && (width !== image.width || height !== image.height)) {
      pushUndo();
      gesture.changed = true;
    }
    image.width = width;
    image.height = height;
  } else if (gesture.type === "shape") {
    draft.x2 = point.x;
    draft.y2 = point.y;
  }
  renderCanvas();
});

function finishGesture(event) {
  if (!gesture) return;
  if (gesture.type === "draw" || gesture.type === "shape") {
    if (draft) activeNote().elements.push(draft);
    draft = null;
    updateNote();
  } else if (gesture.type === "eraser") {
    updateNote();
  } else if (gesture.type === "move" && gesture.moved) {
    updateNote();
  } else if (gesture.type === "resize" && gesture.changed) {
    updateNote();
  }
  gesture = null;
  el.canvas.classList.remove("is-panning");
  renderCanvas();
}
el.canvas.addEventListener("pointerup", finishGesture);
el.canvas.addEventListener("pointercancel", finishGesture);
el.canvas.addEventListener("dblclick", event => {
  const point = pointFromEvent(event);
  const elements = activeNote().elements;
  for (let index = elements.length - 1; index >= 0; index--) {
    const element = elements[index];
    if (element.type === "formula" && elementContainsPoint(element, point, 10 / zoom)) {
      openFormulaEditor(element, index);
      return;
    }
  }
});
el.canvas.addEventListener("wheel", event => {
  event.preventDefault();
  zoomAt(zoom * (event.deltaY < 0 ? 1.1 : .9), event.clientX, event.clientY);
}, { passive: false });

document.querySelectorAll(".tool-btn").forEach(button => button.addEventListener("click", () => setTool(button.dataset.tool)));
document.querySelector("#btnSidebarToggle").addEventListener("click", () => {
  if (window.matchMedia("(max-width: 680px)").matches) el.sidebar.classList.toggle("mobile-open");
  else el.sidebar.classList.toggle("collapsed");
});
document.querySelector("#btnNewNote").addEventListener("click", createNote);
document.querySelector("#btnNewNoteAlt").addEventListener("click", createNote);
el.notesList.addEventListener("click", event => {
  const item = event.target.closest(".note-item");
  if (!item) return;
  if (event.target.closest(".note-delete")) {
    if (notes.length === 1) {
      notes[0] = makeNote("My first note");
      activeId = notes[0].id;
    } else {
      notes = notes.filter(note => note.id !== item.dataset.id);
      if (activeId === item.dataset.id) activeId = notes[0].id;
    }
    setActiveNote(activeId);
    scheduleSave();
    return;
  }
  setActiveNote(item.dataset.id);
});
el.title.addEventListener("input", () => {
  const note = activeNote();
  if (!note) return;
  note.title = el.title.value;
  updateNote();
});
el.color.addEventListener("input", () => { ink = el.color.value; });
el.size.addEventListener("input", () => setStrokeSize(Number(el.size.value)));
document.querySelector("#btnUndo").addEventListener("click", undo);
document.querySelector("#btnRedo").addEventListener("click", redo);
document.querySelector("#btnZoomIn").addEventListener("click", () => zoomAt(zoom * 1.15));
document.querySelector("#btnZoomOut").addEventListener("click", () => zoomAt(zoom / 1.15));
document.querySelector("#btnZoomReset").addEventListener("click", () => {
  zoom = 1;
  panX = 0;
  panY = 0;
  renderCanvas();
});
document.querySelector("#btnGrid").addEventListener("click", event => {
  showGrid = !showGrid;
  event.currentTarget.classList.toggle("active", showGrid);
  localStorage.setItem(GRID_KEY, String(showGrid));
  renderCanvas();
});
document.querySelector("#btnMode").addEventListener("click", () => {
  document.querySelectorAll(".mode-option").forEach(option => option.classList.toggle("selected", option.value === activeNote().mode));
  el.modeDialog.showModal();
});
el.modeDialog.addEventListener("click", event => {
  const option = event.target.closest(".mode-option");
  if (!option) return;
  event.preventDefault();
  const note = activeNote();
  note.mode = option.value;
  el.mode.textContent = `${option.value === "a4" ? "A4 page" : "Infinite"} ⌄`;
  el.modeDialog.close();
  scheduleSave();
  renderCanvas();
});
function toggleTheme() {
  document.body.classList.toggle("dark");
  localStorage.setItem(THEME_KEY, document.body.classList.contains("dark") ? "dark" : "light");
  renderCanvas();
}
document.querySelector("#btnTheme").addEventListener("click", toggleTheme);
document.querySelector("#btnThemeSidebar").addEventListener("click", toggleTheme);
document.querySelector("#btnCancelText").addEventListener("click", () => el.textDialog.close());
document.querySelector("#textForm").addEventListener("submit", event => {
  event.preventDefault();
  const text = el.textInput.value.trim();
  if (text && textPoint) addText(textPoint, text);
  el.textInput.value = "";
  el.textDialog.close();
  textPoint = null;
});

document.querySelector("#btnAddFormula").addEventListener("click", () => openFormulaEditor(null));
document.querySelector("#btnCancelFormula").addEventListener("click", () => {
  document.querySelector("#formulaDialog").close();
  formulaEditIndex = null;
});
document.querySelector("#formulaInput").addEventListener("input", updateFormulaPreview);
document.querySelector("#formulaForm").addEventListener("submit", async event => {
  event.preventDefault();
  const latex = document.querySelector("#formulaInput").value.trim();
  const error = document.querySelector("#formulaError");
  error.textContent = "";
  try {
    await window.MathJax.startup.promise;
    const rendered = await window.MathJax.tex2svgPromise(latex, { display: true });
    const preview = document.querySelector("#formulaPreview");
    preview.replaceChildren(rendered);
    const svg = rendered.querySelector("svg");
    if (!svg) throw new Error("Could not render this formula.");
    const bounds = svg.getBoundingClientRect();
    const note = activeNote();
    pushUndo();
    let formula;
    if (formulaEditIndex !== null && note.elements[formulaEditIndex]?.type === "formula") {
      formula = note.elements[formulaEditIndex];
      formula.latex = latex;
      formula.width = Math.max(50, Math.min(600, bounds.width || formula.width));
      formula.height = Math.max(24, Math.min(300, bounds.height || formula.height));
      const cached = formulaCache.get(formula.id);
      if (cached?.url) URL.revokeObjectURL(cached.url);
      formulaCache.delete(formula.id);
    } else {
      const point = canvasCenterPoint();
      formula = {
        type: "formula",
        id: crypto.randomUUID(),
        latex,
        x: point.x,
        y: point.y,
        width: Math.max(50, Math.min(600, bounds.width || 160)),
        height: Math.max(24, Math.min(300, bounds.height || 48))
      };
      note.elements.push(formula);
    }
    selectedIndex = note.elements.indexOf(formula);
    formulaEditIndex = null;
    updateNote();
    renderCanvas();
    preloadVisibleMedia(note);
    document.querySelector("#formulaDialog").close();
  } catch (renderError) {
    error.textContent = renderError.message || "Could not render this formula.";
  }
});

document.querySelector("#btnAddGraph").addEventListener("click", () => {
  document.querySelector("#graphError").textContent = "";
  document.querySelector("#graphDialog").showModal();
});
document.querySelector("#btnCancelGraph").addEventListener("click", () => {
  document.querySelector("#graphDialog").close();
});
document.querySelector("#graphType").addEventListener("change", event => {
  const type = event.target.value;
  document.querySelector("#cartesianFields").hidden = type !== "cartesian";
  document.querySelector("#parametricFields").hidden = type !== "parametric";
  document.querySelector("#polarFields").hidden = type !== "polar";
  document.querySelector("#graphFx").required = type === "cartesian";
  document.querySelector("#graphXt").required = type === "parametric";
  document.querySelector("#graphYt").required = type === "parametric";
  document.querySelector("#graphRTheta").required = type === "polar";
  document.querySelector("#graphDomainLabel").textContent =
    type === "cartesian" ? "x range" : type === "parametric" ? "t range" : "θ range";
  document.querySelector("#graphYMinLabel").textContent = type === "cartesian" ? "y minimum" : "coordinate minimum";
  document.querySelector("#graphYMaxLabel").textContent = type === "cartesian" ? "y maximum" : "coordinate maximum";
});
document.querySelector("#graphForm").addEventListener("submit", event => {
  event.preventDefault();
  const error = document.querySelector("#graphError");
  error.textContent = "";
  try {
    const graph = buildGraphElement();
    pushUndo();
    activeNote().elements.push(graph);
    selectedIndex = activeNote().elements.length - 1;
    updateNote();
    renderCanvas();
    document.querySelector("#graphDialog").close();
    showToast("Graph added to canvas");
  } catch (graphError) {
    error.textContent = graphError.message || "Could not plot this expression.";
  }
});

document.querySelector("#btnInsertImage").addEventListener("click", () => {
  document.querySelector("#imageInput").click();
});
document.querySelector("#imageInput").addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  let mediaId;
  try {
    if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
      throw new Error("Choose a PNG, JPEG, GIF, WebP, or other raster image.");
    }
    if (file.size > 20 * 1024 * 1024) throw new Error("Images must be 20 MB or smaller.");
    mediaId = crypto.randomUUID();
    await window.ScribbleMedia.put(mediaId, file);
    const preview = new Image();
    const url = URL.createObjectURL(file);
    await new Promise((resolve, reject) => {
      preview.onload = resolve;
      preview.onerror = () => reject(new Error("This image could not be decoded."));
      preview.src = url;
    });
    URL.revokeObjectURL(url);
    const scale = Math.min(1, 700 / preview.naturalWidth, 520 / preview.naturalHeight);
    const point = canvasCenterPoint();
    const image = {
      type: "image",
      mediaId,
      x: point.x - preview.naturalWidth * scale / 2,
      y: point.y - preview.naturalHeight * scale / 2,
      width: preview.naturalWidth * scale,
      height: preview.naturalHeight * scale
    };
    pushUndo();
    activeNote().elements.push(image);
    selectedIndex = activeNote().elements.length - 1;
    updateNote();
    renderCanvas();
    preloadVisibleMedia(activeNote());
    showToast("Image added · drag to move, use the corner to resize");
  } catch (error) {
    if (mediaId) await window.ScribbleMedia.delete(mediaId).catch(storageError =>
      console.error("Could not remove a failed image import.", storageError));
    console.error("Could not insert image.", error);
    showToast(error.message || "Could not insert this image.");
  }
  event.target.value = "";
});

document.querySelector("#btnOpenPdf").addEventListener("click", () => {
  document.querySelector("#pdfInput").click();
});
document.querySelector("#pdfInput").addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  const mediaId = crypto.randomUUID();
  let importedNote = null;
  try {
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      throw new Error("Choose a PDF document.");
    }
    if (file.size > 100 * 1024 * 1024) throw new Error("PDF files must be 100 MB or smaller.");
    await window.ScribbleMedia.put(mediaId, file);
    const pdfDocument = await getPdfDocument(mediaId);
    if (!pdfDocument.numPages || pdfDocument.numPages > 2000) {
      throw new Error("This PDF must contain between 1 and 2,000 pages.");
    }
    importedNote = makeNote(file.name.replace(/\.pdf$/i, "") || "PDF notes");
    importedNote.mode = "a4";
    importedNote.pdf = { mediaId, pageCount: pdfDocument.numPages, currentPage: 1, pageSizes: [] };
    importedNote.pdfPages = { 1: [] };
    notes.unshift(importedNote);
    setActiveNote(importedNote.id);
    await ensurePdfPage(importedNote);
    renderCanvas();
    scheduleSave();
    showToast(`Opened PDF · ${pdfDocument.numPages} ${pdfDocument.numPages === 1 ? "page" : "pages"}`);
  } catch (error) {
    await window.ScribbleMedia.delete(mediaId).catch(storageError =>
      console.error("Could not remove a failed PDF import.", storageError));
    pdfDocumentCache.delete(mediaId);
    if (importedNote) {
      notes = notes.filter(note => note !== importedNote);
      if (activeId === importedNote.id) setActiveNote(notes[0].id);
      scheduleSave();
    }
    console.error("Could not open PDF.", error);
    showToast(error.message || "Could not open this PDF.");
  }
  event.target.value = "";
});
document.querySelector("#btnPdfPrevious").addEventListener("click", () => {
  const note = activeNote();
  if (note?.pdf && note.pdf.currentPage > 1) addPdfPage(note, note.pdf.currentPage - 1);
});
document.querySelector("#btnPdfNext").addEventListener("click", () => {
  const note = activeNote();
  if (note?.pdf && note.pdf.currentPage < note.pdf.pageCount) addPdfPage(note, note.pdf.currentPage + 1);
});

async function loadNoteAssets(note) {
  const pending = [];
  if (note.pdf) pending.push(ensurePdfPage(note));
  note.elements.forEach(element => {
    if (element.type === "image") pending.push(ensureImage(element));
    if (element.type === "formula") pending.push(ensureFormula(element));
  });
  await Promise.all(pending);
}

async function exportPng() {
  const note = activeNote();
  await loadNoteAssets(note);
  const out = document.createElement("canvas");
  const pageSize = getPageSize(note);
  const width = note.mode === "a4" ? pageSize.width : Math.max(1200, el.canvas.clientWidth);
  const height = note.mode === "a4" ? pageSize.height : Math.max(800, el.canvas.clientHeight);
  const scale = note.mode === "a4" ? 1 : Math.min(1, 1600 / Math.max(width, height));
  out.width = Math.round(width * scale);
  out.height = Math.round(height * scale);
  const outCtx = out.getContext("2d");
  outCtx.fillStyle = note.mode === "a4" ? "#ffffff" : getComputedStyle(document.body).getPropertyValue("--canvas-bg").trim();
  outCtx.fillRect(0, 0, out.width, out.height);
  outCtx.save();
  if (note.mode === "a4") {
    if (note.pdf) {
      const page = await ensurePdfPage(note);
      outCtx.drawImage(page, 0, 0, out.width, out.height);
    }
    note.elements.forEach(element => drawElement(element, outCtx));
  } else {
    const points = [];
    note.elements.forEach(element => {
      if (element.type === "stroke") points.push(...element.points);
      else if (element.type === "text") points.push({ x: element.x, y: element.y });
      else if (["image", "formula", "graph"].includes(element.type)) {
        points.push(
          { x: element.x, y: element.y },
          { x: element.x + element.width, y: element.y + element.height }
        );
      }
      else points.push({ x: element.x1, y: element.y1 }, { x: element.x2, y: element.y2 });
    });
    const minX = points.length ? Math.min(...points.map(p => p.x)) : 0;
    const minY = points.length ? Math.min(...points.map(p => p.y)) : 0;
    const maxX = points.length ? Math.max(...points.map(p => p.x)) : width;
    const maxY = points.length ? Math.max(...points.map(p => p.y)) : height;
    const contentWidth = Math.max(1, maxX - minX);
    const contentHeight = Math.max(1, maxY - minY);
    const fitScale = Math.min(1, (width - 100) / contentWidth, (height - 100) / contentHeight) * scale;
    outCtx.translate((out.width - contentWidth * fitScale) / 2 - minX * fitScale, (out.height - contentHeight * fitScale) / 2 - minY * fitScale);
    outCtx.scale(fitScale, fitScale);
    note.elements.forEach(element => drawElement(element, outCtx));
  }
  outCtx.restore();
  const blob = await new Promise(resolve => out.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not export this note.");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${(note.title || "note").replace(/[<>:"/\\|?*]+/g, "-")}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    showToast("Canvas exported as PNG");
}
document.querySelector("#btnExport").addEventListener("click", () => {
  exportPng().catch(error => {
    console.error("Could not export this note.", error);
    showToast(error.message || "Could not export this note.");
  });
});

function getReferencedMediaIds(noteList) {
  const ids = new Set();
  noteList.forEach(note => {
    if (note.pdf?.mediaId) ids.add(note.pdf.mediaId);
    note.elements.forEach(element => {
      if (element.type === "image") ids.add(element.mediaId);
    });
    Object.values(note.pdfPages || {}).forEach(elements => elements.forEach(element => {
      if (element.type === "image") ids.add(element.mediaId);
    }));
  });
  return ids;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("Could not read a media attachment."));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl) {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(dataUrl);
  if (!match) throw new Error("A backup contains an invalid media attachment.");
  const binary = atob(match[2].replace(/\s/g, ""));
  if (binary.length > 100 * 1024 * 1024) throw new Error("A backup attachment exceeds 100 MB.");
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: match[1] });
}

document.querySelector("#btnBackup").addEventListener("click", async () => {
  try {
    syncPdfPage();
    const media = [];
    for (const id of getReferencedMediaIds(notes)) {
      const blob = await window.ScribbleMedia.get(id);
      if (!blob) throw new Error("A PDF or image is missing from this browser's media storage.");
      media.push({ id, dataUrl: await blobToDataUrl(blob) });
    }
    const backup = { format: "scribble-backup", version: 2, notes, media };
    const blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "scribble-backup.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  showToast("Notes backup downloaded");
  } catch (error) {
    console.error("Backup failed.", error);
    showToast(error.message || "Could not create a notes backup.");
  }
});
document.querySelector("#btnImport").addEventListener("click", () => document.querySelector("#importInput").click());
document.querySelector("#importInput").addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  const storedMedia = [];
  try {
    const data = JSON.parse(await file.text());
    const isBundle = data && data.format === "scribble-backup" && data.version === 2;
    const imported = isBundle ? data.notes : Array.isArray(data) ? data : [data];
    if (!Array.isArray(imported) || !imported.length || !imported.every(isValidNote)) {
      throw new Error("This file is not a valid Scribble notes backup.");
    }
    const mediaMap = new Map();
    if (isBundle) {
      if (!Array.isArray(data.media)) throw new Error("This backup has an invalid media list.");
      for (const attachment of data.media) {
        if (!attachment || typeof attachment.id !== "string" || typeof attachment.dataUrl !== "string" ||
            mediaMap.has(attachment.id)) {
          throw new Error("This backup has an invalid media attachment.");
        }
        const blob = dataUrlToBlob(attachment.dataUrl);
        if (!(blob.type.startsWith("image/") && blob.type !== "image/svg+xml") &&
            blob.type !== "application/pdf") {
          throw new Error("This backup contains an unsupported attachment type.");
        }
        const id = crypto.randomUUID();
        await window.ScribbleMedia.put(id, blob);
        storedMedia.push(id);
        mediaMap.set(attachment.id, id);
      }
    }
    const requiredMedia = getReferencedMediaIds(imported);
    for (const id of requiredMedia) {
      if (!mediaMap.has(id)) throw new Error("This backup is missing a PDF or image attachment.");
    }
    const clonedNotes = imported.map(note => {
      const clone = JSON.parse(JSON.stringify(note));
      clone.id = crypto.randomUUID();
      clone.updatedAt = Date.now();
      if (clone.pdf) clone.pdf.mediaId = mediaMap.get(clone.pdf.mediaId);
      const remapElements = elements => elements.forEach(element => {
        if (element.type === "image") element.mediaId = mediaMap.get(element.mediaId);
        if (element.type === "formula") element.id = crypto.randomUUID();
      });
      remapElements(clone.elements);
      Object.values(clone.pdfPages || {}).forEach(remapElements);
      return clone;
    });
    notes.unshift(...clonedNotes);
    scheduleSave();
    setActiveNote(notes[0].id);
    preloadVisibleMedia(activeNote());
    showToast(`Imported ${imported.length} ${imported.length === 1 ? "note" : "notes"}`);
  } catch (error) {
    await Promise.all(storedMedia.map(id => window.ScribbleMedia.delete(id).catch(storageError =>
      console.error("Could not remove a failed backup attachment.", storageError))));
    console.error("Import failed.", error);
    showToast(error.message || "Could not import that file.");
  }
  event.target.value = "";
});

document.addEventListener("keydown", event => {
  const typing = ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName);
  if (event.code === "Space" && !typing) {
    event.preventDefault();
    spacePressed = true;
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !typing) {
    event.preventDefault();
    event.shiftKey ? redo() : undo();
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y" && !typing) {
    event.preventDefault();
    redo();
  } else if (!typing && !event.ctrlKey && !event.metaKey) {
    const shortcuts = { p: "pen", h: "highlighter", e: "eraser", v: "select", t: "text" };
    if (shortcuts[event.key.toLowerCase()]) setTool(shortcuts[event.key.toLowerCase()]);
    if (event.key.toLowerCase() === "b") document.querySelector("#btnSidebarToggle").click();
    if (event.key === "[") setStrokeSize(strokeSize - 1);
    if (event.key === "]") setStrokeSize(strokeSize + 1);
    if (event.key.toLowerCase() === "c") cycleInkColor(event.shiftKey ? -1 : 1);
  }
});
document.addEventListener("keyup", event => {
  if (event.code === "Space") spacePressed = false;
});
window.addEventListener("blur", () => { spacePressed = false; });

if ((localStorage.getItem(THEME_KEY) || localStorage.getItem(LEGACY_THEME_KEY)) === "dark") document.body.classList.add("dark");
document.querySelector("#btnGrid").classList.toggle("active", showGrid);
el.mode.textContent = `${activeNote().mode === "a4" ? "A4 page" : "Infinite"} ⌄`;
el.title.value = activeNote().title;
renderNotes();
updateHistoryButtons();
resizeCanvas();
preloadVisibleMedia(activeNote());
new ResizeObserver(resizeCanvas).observe(el.wrap);
