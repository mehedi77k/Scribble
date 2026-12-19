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
  return element.type === "text" && Number.isFinite(element.x) &&
    Number.isFinite(element.y) && typeof element.text === "string";
}

function isValidNote(note) {
  return note && typeof note === "object" && typeof note.title === "string" &&
    Array.isArray(note.elements) && note.elements.every(isValidElement) &&
    (note.mode === undefined || note.mode === "infinite" || note.mode === "a4");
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

function saveNotes() {
  try {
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
    meta.textContent = `${note.elements.length} ${note.elements.length === 1 ? "stroke" : "strokes"} · ${new Date(note.updatedAt).toLocaleDateString()}`;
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
    const pageW = 794 * zoom;
    const pageH = 1123 * zoom;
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
  note.elements.forEach(element => drawElement(element));
  if (draft) drawElement(draft);
  drawSelection(note);
  ctx.restore();
  el.hint.classList.toggle("hidden", note.elements.length > 0);
  el.zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
}

function getSceneOffset(width, height, mode) {
  return mode === "a4"
    ? { x: (width - 794 * zoom) / 2, y: (height - 1123 * zoom) / 2 }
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
  }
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
  if (element.type === "text" || element.type === "rect") {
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

function moveElement(element, dx, dy) {
  if (element.type === "stroke") {
    element.points.forEach(point => {
      point.x += dx;
      point.y += dy;
    });
  } else if (element.type === "text") {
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
  }
  gesture = null;
  el.canvas.classList.remove("is-panning");
  renderCanvas();
}
el.canvas.addEventListener("pointerup", finishGesture);
el.canvas.addEventListener("pointercancel", finishGesture);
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

function exportPng() {
  const note = activeNote();
  const out = document.createElement("canvas");
  const width = note.mode === "a4" ? 794 : Math.max(1200, el.canvas.clientWidth);
  const height = note.mode === "a4" ? 1123 : Math.max(800, el.canvas.clientHeight);
  const scale = note.mode === "a4" ? 1 : Math.min(1, 1600 / Math.max(width, height));
  out.width = Math.round(width * scale);
  out.height = Math.round(height * scale);
  const outCtx = out.getContext("2d");
  outCtx.fillStyle = note.mode === "a4" ? "#ffffff" : getComputedStyle(document.body).getPropertyValue("--canvas-bg").trim();
  outCtx.fillRect(0, 0, out.width, out.height);
  outCtx.save();
  if (note.mode === "a4") {
    note.elements.forEach(element => drawElement(element, outCtx));
  } else {
    const points = [];
    note.elements.forEach(element => {
      if (element.type === "stroke") points.push(...element.points);
      else if (element.type === "text") points.push({ x: element.x, y: element.y });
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
  out.toBlob(blob => {
    if (!blob) return showToast("Could not export this note.");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${(note.title || "note").replace(/[<>:"/\\|?*]+/g, "-")}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    showToast("Canvas exported as PNG");
  });
}
document.querySelector("#btnExport").addEventListener("click", exportPng);

document.querySelector("#btnBackup").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(notes, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "scribble-backup.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  showToast("Notes backup downloaded");
});
document.querySelector("#btnImport").addEventListener("click", () => document.querySelector("#importInput").click());
document.querySelector("#importInput").addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const imported = Array.isArray(data) ? data : [data];
    if (!imported.length || !imported.every(isValidNote)) {
      throw new Error("This file is not a valid Scribble notes backup.");
    }
    notes.unshift(...imported.map(note => ({ ...note, id: crypto.randomUUID(), updatedAt: Date.now() })));
    scheduleSave();
    setActiveNote(notes[0].id);
    showToast(`Imported ${imported.length} ${imported.length === 1 ? "note" : "notes"}`);
  } catch (error) {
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
new ResizeObserver(resizeCanvas).observe(el.wrap);
