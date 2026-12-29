import {preservePdfSource} from "./pdf-export";
import {OcrPanel} from "./OcrPanel";
import { textLayout, type TextStyle } from "./text-layout";
import {LayoutForm,PageBrowser,dimensions,bitmap} from "./Pages";
import {splitArchive} from "./split-archive";
import {libraryBlob} from "../../storage/backup";
import {Calculator} from "./Calculator";
import { inkKey, loadInk, paintInk, palette, type Pen, type Sample } from "./ink";
import { Icon } from "../../Icon";
import * as geometry from "./geometry.js";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { openPdf, formulaSvg, formulaBlob } from "../../boot";
import { createGraphElement, type GraphType } from "./graph";
import {
  distanceToSegment,
  screenToWorld,
  zoomAtPoint,
  type Point,
  type Viewport,
} from "../../rendering/coordinates";
import { getAssetBlob, getPageElements, saveAssetBlob, savePageElements } from "../../storage/library-repository";
import { CanvasElementSchema, type CanvasElement, type LegacyNoteDocument } from "../../domain/models";
import { createPdfBlob } from "./pdf-export";

type ShapeTool = "line" | "arrow" | "rect" | "ellipse" | "circle" | "ruler" | "polygon" |
  "angle" | "dimension-length" | "dimension-radius";
type CanvasTool = "pen" | "highlighter" | "eraser" | "select" | "pan" | "text" | "laser" | "lasso" | "trim" | "bucket" | "nodes" | "measure" | "split" | ShapeTool;
type SaveStatus = "saving" | "saved" | "failed";

interface CanvasEditorProps {
  focus?:{x:number;y:number;nonce:number};
  linkNotes:import("../../domain/models").NoteRecord[];
  dark:boolean;
  hasDeleted:boolean;
  mmScale?:number;
  noteId: string;
  title: string;
  mode: LegacyNoteDocument["mode"];
  pageNumber: number;
  initialElements: CanvasElement[];
  pdf?: NonNullable<LegacyNoteDocument["pdf"]>;
  sheets?: LegacyNoteDocument["sheets"];
  onSheet: (action: string) => Promise<void>;
  onPdfPageChange: (pageNumber: number) => Promise<void>;
  onSaved: () => Promise<unknown>;
  onSaveStatus: (status: SaveStatus, error?: string) => void;
}

interface RenderedImage {
  image: HTMLImageElement;
  lightInk?: HTMLCanvasElement;
  url: string;
}

interface PdfBackground {
  pageNumber: number;
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

interface PdfRenderState {
  key: string;
  background?: PdfBackground;
  error?: string;
}

function formulaMediaKey(element: CanvasElement): string {
  return `formula:${typeof element.id === "string" ? element.id : ""}:${element.latex}`;
}

function formulaHeight(svg: SVGElement, width: number): number {
  const viewBox = svg.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (!viewBox || viewBox.length !== 4 || !Number.isFinite(viewBox[2]) ||
      !Number.isFinite(viewBox[3]) || viewBox[2] <= 0 || viewBox[3] <= 0) return 48;
  return width * viewBox[3] / viewBox[2];
}

interface DrawGesture {
  kind: "draw";
  pointerId: number;
  points: Sample[];
  color: string;
  width: number;
  alpha: number;
}

interface EraseGesture {
  kind: "erase";
  pointerId: number;
  before: CanvasElement[];
  path: Point[];
}

interface MoveGesture {
  kind: "move";
  pointerId: number;
  before: CanvasElement[];
  indexes: number[];
  start: Point;
}

interface PanGesture {
  kind: "pan";
  pointerId: number;
  start: Point;
  panX: number;
  panY: number;
}

interface BoxGesture {
  kind: "box";
  pointerId: number;
  start: Point;
  current: Point;
}

interface ShapeGesture {
  kind: "shape";
  pointerId: number;
  tool: ShapeTool;
  start: Point;
  current: Point;
  color: string;
  width: number;
}

type ExtraGesture = {kind:"extra"; action:"laser"|"lasso"|"nodes"|"split"|"resize"|"rotate"|"trim"; pointerId:number;
  before:CanvasElement[]; points:Point[]; index:number; node:string };
type Gesture = ExtraGesture | DrawGesture | EraseGesture | MoveGesture | PanGesture | BoxGesture | ShapeGesture;

const TOOL_OPTIONS: Array<{ tool: CanvasTool; label: string; shortcut?: string }> = [
  { tool: "pen", label: "Pen", shortcut: "P" },
  { tool: "highlighter", label: "Highlighter", shortcut: "H" },
  { tool: "eraser", label: "Eraser", shortcut: "E" },
  { tool: "select", label: "Select", shortcut: "V" },
  { tool: "pan", label: "Pan", shortcut: "Space" },
  {tool:"laser", label:"Laser", shortcut:"L"},
  {tool:"text", label:"Text", shortcut:"T"},
  {tool:"lasso", label:"Lasso"},
  {tool:"split", label:"Stroke eraser"},
  {tool:"nodes", label:"Nodes"},
  {tool:"trim", label:"Trim"},
  {tool:"bucket", label:"Bucket", shortcut:"G"},
  {tool:"measure", label:"Angle dimension"},
  { tool: "line", label: "Line" },
  { tool: "arrow", label: "Arrow" },
  { tool: "rect", label: "Rectangle" },
  { tool: "ellipse", label: "Ellipse" },
  { tool: "circle", label: "Compass" },
  { tool: "ruler", label: "Ruler" },
  { tool: "polygon", label: "Triangle" },
  { tool: "angle", label: "Angle" },
  { tool: "dimension-length", label: "Length" },
  { tool: "dimension-radius", label: "Radius" },
];

const SHAPE_TOOLS = new Set<CanvasTool>([
  "line", "arrow", "rect", "ellipse", "circle", "ruler", "polygon", "angle",
  "dimension-length", "dimension-radius",
]);

function isShapeTool(tool: CanvasTool): tool is ShapeTool {
  return SHAPE_TOOLS.has(tool);
}

function createShape(gesture: ShapeGesture): CanvasElement | null {
  const { tool, start, current, color, width } = gesture;
  if (Math.hypot(current.x - start.x, current.y - start.y) < 1) return null;
  const segment = {
    x1: start.x,
    y1: start.y,
    x2: current.x,
    y2: current.y,
    color,
    width,
  };
  if (tool === "line" || tool === "arrow" || tool === "ruler" ||
      tool === "dimension-length" || tool === "dimension-radius") {
    return CanvasElementSchema.parse({ type: tool, ...segment });
  }
  if (tool === "rect" || tool === "ellipse" || tool === "circle") {
    return CanvasElementSchema.parse({ type: tool, ...segment });
  }
  const dx = current.x - start.x;
  const dy = current.y - start.y;
  const radius = Math.hypot(dx, dy);
  if (tool === "polygon") {
    return CanvasElementSchema.parse({
      type: "polygon", x: start.x, y: start.y, radius, rotation: Math.atan2(dy, dx), sides: 3, color, width,
    });
  }
  return CanvasElementSchema.parse({
    type: "angle", x: start.x, y: start.y, radius, angle: Math.atan2(dy, dx), color, width,
  });
}

function cloneElements(elements: CanvasElement[]): CanvasElement[] {
  return structuredClone(elements);
}

function numberValue(element: CanvasElement, key: string): number | null {
  const value = element[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function drawRuler(context: CanvasRenderingContext2D, element: CanvasElement): void {
  const x1 = numberValue(element, "x1")!;
  const y1 = numberValue(element, "y1")!;
  const x2 = numberValue(element, "x2")!;
  const y2 = numberValue(element, "y2")!;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  if (length < 1) return;
  const nx = -dy / length;
  const ny = dx / length;
  const ticks = Math.ceil(length / 20);
  context.save();
  context.font = "10px system-ui, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "bottom";
  for (let index = 0; index <= ticks; index++) {
    const distance = Math.min(index * 20, length);
    const ratio = distance / length;
    const x = x1 + dx * ratio;
    const y = y1 + dy * ratio;
    const major = index % 5 === 0 && distance === index * 20;
    const tick = major ? 12 : 6;
    context.beginPath();
    context.moveTo(x - nx * tick / 2, y - ny * tick / 2);
    context.lineTo(x + nx * tick / 2, y + ny * tick / 2);
    context.stroke();
    if (major && !element.mmScale) context.fillText(String(index), x + nx * 17, y + ny * 17);
  }
  context.fillText(`${measurement(element, length)}`,
    (x1 + x2) / 2 + nx * 28, (y1 + y2) / 2 + ny * 28);
  context.restore();
}

function measurement(element: CanvasElement, length: number) {
  const scale = numberValue(element, "mmScale");
  return scale ? (length * scale).toFixed(2) + " mm" : (length / 20).toFixed(1) + " units";
}

function drawDimensionLine(context: CanvasRenderingContext2D, element: CanvasElement): void {
  const x1 = numberValue(element, "x1")!;
  const y1 = numberValue(element, "y1")!;
  const x2 = numberValue(element, "x2")!;
  const y2 = numberValue(element, "y2")!;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  if (!length) return;
  const nx = -dy / length;
  const ny = dx / length;
  const offset = element.type === "dimension-length" ? 24 : 0;
  const start = { x: x1 + nx * offset, y: y1 + ny * offset };
  const end = { x: x2 + nx * offset, y: y2 + ny * offset };
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(start.x, start.y);
  context.moveTo(x2, y2);
  context.lineTo(end.x, end.y);
  context.moveTo(start.x, start.y);
  context.lineTo(end.x, end.y);
  context.stroke();
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const head = Math.max(7, context.lineWidth * 2);
  for (const [tip, direction] of [[start, angle], [end, angle + Math.PI]] as const) {
    context.beginPath();
    context.moveTo(tip.x, tip.y);
    context.lineTo(tip.x + head * Math.cos(direction - .45), tip.y + head * Math.sin(direction - .45));
    context.moveTo(tip.x, tip.y);
    context.lineTo(tip.x + head * Math.cos(direction + .45), tip.y + head * Math.sin(direction + .45));
    context.stroke();
  }
  context.font = "12px system-ui, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "bottom";
  const prefix = element.type === "dimension-radius" ? "R " : "";
  context.fillText(`${prefix}${measurement(element, length)}`,
    (start.x + end.x) / 2 + nx * 8, (start.y + end.y) / 2 + ny * 8);
}

function drawGraph(
  context: CanvasRenderingContext2D,
  element: Extract<CanvasElement, { type: "graph" }>,
): void {
  const x = numberValue(element, "x")!;
  const y = numberValue(element, "y")!;
  const width = numberValue(element, "width")!;
  const height = numberValue(element, "height")!;
  const plotWidth = numberValue(element, "plotWidth") ?? width;
  const domainMin = numberValue(element, "domainMin")!;
  const domainMax = numberValue(element, "domainMax")!;
  const yMin = numberValue(element, "yMin")!;
  const yMax = numberValue(element, "yMax")!;
  const graphType = element.graphType;
  const xMin = graphType === "cartesian" ? domainMin : yMin;
  const xMax = graphType === "cartesian" ? domainMax : yMax;
  context.save();
  context.globalAlpha = 1;
  context.translate(x, y);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.strokeStyle = "#dce2ea";
  context.lineWidth = 1;
  context.strokeRect(0, 0, width, height);
  context.font = "10px system-ui, sans-serif";
  context.fillStyle = "#64748b";
  context.textAlign = "center";
  context.textBaseline = "top";
  for (let index = 0; index <= 10; index++) {
    const gridX = plotWidth * index / 10;
    const gridY = height * index / 10;
    context.strokeStyle = "rgba(100,116,139,.18)";
    context.beginPath();
    context.moveTo(gridX, 20);
    context.lineTo(gridX, height);
    context.moveTo(0, Math.max(20, gridY));
    context.lineTo(plotWidth, Math.max(20, gridY));
    context.stroke();
    const value = xMin + (xMax - xMin) * index / 10;
    context.fillText(Number(value.toPrecision(3)).toString(), gridX, height - 14);
  }
  context.strokeStyle = "#64748b";
  context.beginPath();
  if (xMin <= 0 && xMax >= 0) {
    const zeroX = plotWidth * -xMin / (xMax - xMin);
    context.moveTo(zeroX, 20);
    context.lineTo(zeroX, height);
  }
  if (yMin <= 0 && yMax >= 0) {
    const zeroY = height * yMax / (yMax - yMin);
    context.moveTo(0, zeroY);
    context.lineTo(plotWidth, zeroY);
  }
  context.stroke();
  context.strokeStyle = typeof element.color === "string" ? element.color : "#243747";
  context.lineWidth = numberValue(element, "widthLine") ?? 2;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.save();
  context.beginPath();
  context.rect(0, 20, plotWidth, height - 20);
  context.clip();
  if (Array.isArray(element.paths)) {
    element.paths.forEach(path => {
      if (!path.length) return;
      context.beginPath();
      context.moveTo(path[0].x, path[0].y);
      path.slice(1).forEach(point => context.lineTo(point.x, point.y));
      context.stroke();
    });
  }
  element.curves?.forEach((paths,i)=>{
    context.strokeStyle=["#e64b62","#059669","#8b5cf6","#f59e0b","#2563eb","#0891b2"][i];
    context.beginPath();
    for(const [a,b] of paths){context.moveTo(a.x,a.y);context.lineTo(b.x,b.y);}
    context.stroke();
  });
  context.fillStyle="#db2777";
  element.markers?.forEach(p=>{context.beginPath();context.arc(p.x,p.y,4,0,Math.PI*2);context.fill();});
  context.restore();
  const expression = typeof element.expression === "string" ? element.expression : "";
  const secondExpression = typeof element.secondExpression === "string" ? element.secondExpression : "";
  const equation = graphType === "cartesian" ? `y = ${expression}`
    : graphType === "parametric" ? `x(t)=${expression}, y(t)=${secondExpression}`
      : `r(theta) = ${expression}`;
  context.font = "10px system-ui, sans-serif";
  context.textAlign = "left";
  context.textBaseline = "top";
  context.fillStyle = "#334155";
  context.fillText((equation+"  "+String(element.series??"").replaceAll("\n","  ")).slice(0,90), 8, 4);
  if (Array.isArray(element.samples) && element.samples.length) {
    const tableX = plotWidth + 14;
    const rowHeight = 24;
    context.font = "10px system-ui, sans-serif";
    context.fillStyle = "#334155";
    context.fillText(element.graphType === "cartesian" ? "x" : element.graphType === "polar" ? "theta" : "t", tableX, 28);
    context.fillText("x", tableX + 52, 28);
    context.fillText("y", tableX + 108, 28);
    element.samples.forEach((sample, index) => {
      const rowY = 48 + index * rowHeight;
      if (rowY + rowHeight > height) return;
      context.fillStyle = index % 2 ? "#f8fafc" : "#ffffff";
      context.fillRect(tableX - 4, rowY - 2, width - tableX - 4, rowHeight);
      context.fillStyle = "#334155";
      context.textAlign = "left";
      context.fillText(Number(sample.variable.toPrecision(3)).toString(), tableX, rowY);
      context.fillText(Number(sample.x.toPrecision(3)).toString(), tableX + 52, rowY);
      context.fillText(Number(sample.y.toPrecision(3)).toString(), tableX + 108, rowY);
    });
  }

  context.restore();
}

function getElementBounds(element: CanvasElement): { x: number; y: number; right: number; bottom: number } | null {
  if (element.type === "text") {
    const x = numberValue(element, "x")!;
    const y = numberValue(element, "y")!;
    const layout = textLayout(element);
    return {
      x,
      y,
      right: x + layout.width,
      bottom: y + layout.height,
    };
  }
  if (element.type === "stroke") {
    const xs = element.points.map(point => point.x);
    const ys = element.points.map(point => point.y);
    return {
      x: Math.min(...xs),
      y: Math.min(...ys),
      right: Math.max(...xs),
      bottom: Math.max(...ys),
    };
  }
  if (element.type === "circle") {
    const x = numberValue(element, "x1")!;
    const y = numberValue(element, "y1")!;
    const radius = Math.hypot(numberValue(element, "x2")! - x, numberValue(element, "y2")! - y);
    return { x: x - radius, y: y - radius, right: x + radius, bottom: y + radius };
  }
  const x1 = numberValue(element, "x1");
  const y1 = numberValue(element, "y1");
  const x2 = numberValue(element, "x2");
  const y2 = numberValue(element, "y2");
  if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
    return {
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      right: Math.max(x1, x2),
      bottom: Math.max(y1, y2),
    };
  }
  const x = numberValue(element, "x");
  const y = numberValue(element, "y");
  const width = numberValue(element, "width");
  const height = numberValue(element, "height");
  if (x !== null && y !== null && width !== null && height !== null) {
    return {
      x,
      y,
      right: x + width,
      bottom: y + height,
    };
  }
  const radius = numberValue(element, "radius");
  if (x !== null && y !== null && radius !== null) {
    return {
      x: x - radius,
      y: y - radius,
      right: x + radius,
      bottom: y + radius,
    };
  }
  return null;
}

function visualBounds(el:CanvasElement){
  const b=getElementBounds(el),c=elementTransformCenter(el);
  if(!b||!c||!el.transform)return b;
  const [a,d,e,f]=el.transform;
  const w=(Math.abs(a)*(b.right-b.x)+Math.abs(e)*(b.bottom-b.y))/2;
  const h=(Math.abs(d)*(b.right-b.x)+Math.abs(f)*(b.bottom-b.y))/2;
  return {x:c.x-w,y:c.y-h,right:c.x+w,bottom:c.y+h};
}
function turn(angle:number):TransformMatrix{
  return [Math.cos(angle),Math.sin(angle),-Math.sin(angle),Math.cos(angle)];
}
function scaleObject(el:CanvasElement,k:number,c:Point){
  const X=(x:number)=>c.x+k*(x-c.x),Y=(y:number)=>c.y+k*(y-c.y);
  if(el.type==="stroke")return {...el,points:el.points.map(p=>({...p,x:X(p.x),y:Y(p.y)}))};
  if(typeof el.x1==="number")return {...el,x1:X(el.x1),y1:Y(Number(el.y1)),x2:X(Number(el.x2)),y2:Y(Number(el.y2))};
  const pos={x:X(Number(el.x)),y:Y(Number(el.y))};
  if(el.type==="text")return {...el,...pos,fontSize:k*Number(el.fontSize||18),textWidth:k*Number(el.textWidth||0)};
  if(el.type==="formula"||el.type==="image"||el.type==="graph")return {...el,...pos,width:el.width*k,height:el.height*k};
  return {...el,...pos,radius:Math.min(10000,k*Number(el.radius))};
}
function pointHitsElement(element: CanvasElement, point: Point, tolerance: number): boolean {
  if(element.hidden)return false;
  const center=elementTransformCenter(element);
  if(element.transform&&center){
    const [a,b,c,d]=element.transform,x=point.x-center.x,y=point.y-center.y;
    point={x:center.x+a*x+b*y,y:center.y+c*x+d*y};
  }
  if (element.type === "stroke") {
    if (element.points.length === 1) {
      return Math.hypot(point.x - element.points[0].x, point.y - element.points[0].y) <= tolerance;
    }
    return element.points.some((current, index) =>
      index > 0 && distanceToSegment(point, element.points[index - 1], current) <= tolerance,
    );
  }
  const x1 = numberValue(element, "x1");
  const y1 = numberValue(element, "y1");
  const x2 = numberValue(element, "x2");
  const y2 = numberValue(element, "y2");
  if (["line", "arrow", "ruler", "dimension-length", "dimension-radius"].includes(element.type) &&
      x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
    return distanceToSegment(
      point,
      { x: x1, y: y1 },
      { x: x2, y: y2 },
    ) <= tolerance;
  }
  const bounds = getElementBounds(element);
  return Boolean(bounds &&
    point.x >= bounds.x - tolerance && point.x <= bounds.right + tolerance &&
    point.y >= bounds.y - tolerance && point.y <= bounds.bottom + tolerance);
}

function moveElement(element: CanvasElement, dx: number, dy: number): CanvasElement {
  if (element.type === "stroke") {
    return { ...element, points: element.points.map(point => ({ ...point, x: point.x + dx, y: point.y + dy })) };
  }
  const x1 = numberValue(element, "x1");
  const y1 = numberValue(element, "y1");
  const x2 = numberValue(element, "x2");
  const y2 = numberValue(element, "y2");
  if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
    return { ...element, x1: x1 + dx, y1: y1 + dy, x2: x2 + dx, y2: y2 + dy };
  }
  const x = numberValue(element, "x");
  const y = numberValue(element, "y");
  if (x !== null && y !== null) {
    return { ...element, x: x + dx, y: y + dy };
  }
  return element;
}

type TransformMatrix = [number, number, number, number];

function multiplyTransform(outer: TransformMatrix, inner: TransformMatrix): TransformMatrix {
  const [a, b, c, d] = outer;
  const [e, f, g, h] = inner;
  return [a * e + c * f, b * e + d * f, a * g + c * h, b * g + d * h];
}

function elementTransformCenter(element: CanvasElement): Point | null {
  if (element.type === "circle") {
    return { x: numberValue(element, "x1")!, y: numberValue(element, "y1")! };
  }
  if (element.type === "polygon" || element.type === "angle" || element.type === "dimension-angle") {
    return { x: numberValue(element, "x")!, y: numberValue(element, "y")! };
  }
  const bounds = getElementBounds(element);
  return bounds ? { x: (bounds.x + bounds.right) / 2, y: (bounds.y + bounds.bottom) / 2 } : null;
}

function transformSelectedElements(
  elements: CanvasElement[],
  indexes: number[],
  matrix: TransformMatrix,
): CanvasElement[] {
  const selected = new Set(indexes);
  const bounds = elements.flatMap((element, index) => {
    const elementBounds = selected.has(index) ? getElementBounds(element) : null;
    return elementBounds ? [elementBounds] : [];
  });
  if (!bounds.length) return elements;
  const groupCenter = {
    x: (Math.min(...bounds.map(bound => bound.x)) + Math.max(...bounds.map(bound => bound.right))) / 2,
    y: (Math.min(...bounds.map(bound => bound.y)) + Math.max(...bounds.map(bound => bound.bottom))) / 2,
  };
  return elements.map((element, index) => {
    if (!selected.has(index)) return element;
    const center = elementTransformCenter(element);
    if (!center) return element;
    const offsetX = center.x - groupCenter.x;
    const offsetY = center.y - groupCenter.y;
    const nextCenter = {
      x: groupCenter.x + matrix[0] * offsetX + matrix[2] * offsetY,
      y: groupCenter.y + matrix[1] * offsetX + matrix[3] * offsetY,
    };
    const moved = moveElement(element, nextCenter.x - center.x, nextCenter.y - center.y);
    const transform = multiplyTransform(matrix, moved.transform ?? [1, 0, 0, 1]);
    return CanvasElementSchema.parse({ ...moved, transform });
  });
}

function elementIntersectsPath(element: CanvasElement, path: Point[], radius: number): boolean {
  if (element.type !== "stroke") return path.some(point => pointHitsElement(element, point, radius));
  if (path.some(point => pointHitsElement(element, point, radius))) return true;
  for (let index = 1; index < path.length; index++) {
    const start = path[index - 1];
    const end = path[index];
    if (element.points.some((point, pointIndex) =>
      pointIndex > 0 && (
        distanceToSegment(start, element.points[pointIndex - 1], point) <= radius ||
        distanceToSegment(end, element.points[pointIndex - 1], point) <= radius ||
        distanceToSegment(element.points[pointIndex - 1], start, end) <= radius ||
        distanceToSegment(point, start, end) <= radius
      ),
    )) return true;
  }
  return false;
}

function inkForPaper(color: string, night: boolean) {
  return night && /^#[01234][0-9a-f][012345][0-9a-f][0-7][0-9a-f]$/i.test(color) ? "#e3ecf6" : color;
}

// Canvas filters are unavailable on some browsers. Tint only the formula, preserving transparency.
function formulaOnDark(media: RenderedImage) {
  if (media.lightInk) return media.lightInk;
  const layer = document.createElement("canvas");
  layer.width = media.image.naturalWidth;
  layer.height = media.image.naturalHeight;
  const ctx = layer.getContext("2d")!;
  ctx.drawImage(media.image, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = "#e3ecf6";
  ctx.fillRect(0, 0, layer.width, layer.height);
  media.lightInk = layer;
  return layer;
}

function drawElement(
  context: CanvasRenderingContext2D,
  element: CanvasElement,
  media: ReadonlyMap<string, RenderedImage>,
  night = false,
): void {
  context.save();
  if (element.transform) {
    const center = elementTransformCenter(element);
    if (center) {
      context.translate(center.x, center.y);
      context.transform(...element.transform, 0, 0);
      context.translate(-center.x, -center.y);
    }
  }
  const color = inkForPaper(typeof element.color === "string" ? element.color : "#243747", night);
  if(element.hidden){context.restore();return;}
  if(element.dash)context.setLineDash([Number(element.dashLength)||10,Number(element.dashGap)||6]);
  context.strokeStyle = color;
  context.fillStyle = typeof element.fillColor === "string" ? element.fillColor : color;
  if(element.hatch && typeof element.fillColor==="string"){
    const tile=document.createElement("canvas");tile.width=tile.height=10;
    const pen=tile.getContext("2d")!;pen.strokeStyle=element.fillColor;pen.moveTo(0,10);pen.lineTo(10,0);pen.stroke();
    context.fillStyle=context.createPattern(tile,"repeat")||element.fillColor;
  }
  context.globalAlpha = numberValue(element, "alpha") ?? 1;
  context.lineWidth = numberValue(element, "width") ?? 3;
  context.lineCap = "round";
  context.lineJoin = "round";

  if (element.type === "stroke") {
    paintInk(context,element.dash?element.points.map(({x,y})=>({x,y})):element.points);
  } else if (["line", "arrow", "ruler", "dimension-length", "dimension-radius"].includes(element.type) &&
      numberValue(element, "x1") !== null && numberValue(element, "y1") !== null &&
      numberValue(element, "x2") !== null && numberValue(element, "y2") !== null) {
    context.beginPath();
    context.moveTo(numberValue(element, "x1")!, numberValue(element, "y1")!);
    context.lineTo(numberValue(element, "x2")!, numberValue(element, "y2")!);
    context.stroke();
    if (element.type === "arrow") {
      const x1 = numberValue(element, "x1")!;
      const y1 = numberValue(element, "y1")!;
      const x2 = numberValue(element, "x2")!;
      const y2 = numberValue(element, "y2")!;
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const head = Math.max(9, context.lineWidth * 3);
      context.setLineDash([]);
      function tip(x:number,y:number,a:number){
        context.beginPath();
        for(const offset of [-.45,.45]){context.moveTo(x,y);context.lineTo(x-head*Math.cos(a+offset),y-head*Math.sin(a+offset));}
        context.stroke();
      }
      if(element.heads==="both")tip(x1,y1,angle+Math.PI);
      if(element.heads==="middle")tip((x1+x2)/2,(y1+y2)/2,angle);
      else tip(x2,y2,angle);
    } else if (element.type === "ruler") {
      drawRuler(context, element);
    } else if (element.type === "dimension-length" || element.type === "dimension-radius") {
      drawDimensionLine(context, element);
    }
  } else if (element.type === "rect") {
    const x1 = numberValue(element, "x1")!;
    const y1 = numberValue(element, "y1")!;
    const x2 = numberValue(element, "x2")!;
    const y2 = numberValue(element, "y2")!;
    context.strokeRect(x1, y1, x2 - x1, y2 - y1);
    if (typeof element.fillColor === "string") {
      context.fillRect(x1, y1, x2 - x1, y2 - y1);
      context.strokeRect(x1, y1, x2 - x1, y2 - y1);
    }
  } else if (element.type === "ellipse") {
    const x1 = numberValue(element, "x1")!;
    const y1 = numberValue(element, "y1")!;
    const x2 = numberValue(element, "x2")!;
    const y2 = numberValue(element, "y2")!;
    context.beginPath();
    context.ellipse(
      (x1 + x2) / 2,
      (y1 + y2) / 2,
      Math.max(1, Math.abs(x2 - x1) / 2),
      Math.max(1, Math.abs(y2 - y1) / 2),
      0,
      0,
      Math.PI * 2,
    );
    if (typeof element.fillColor === "string") context.fill();
    context.stroke();
  } else if (element.type === "circle") {
    const x1 = numberValue(element, "x1")!;
    const y1 = numberValue(element, "y1")!;
    const x2 = numberValue(element, "x2")!;
    const y2 = numberValue(element, "y2")!;
    context.beginPath();
    const start=Number(element.startAngle||0)*Math.PI/180;
    const sweep=Number(element.sweep||360)*Math.PI/180;
    context.arc(x1,y1,Math.hypot(x2-x1,y2-y1),start,start+sweep);
    if (typeof element.fillColor === "string") context.fill();
    context.stroke();
    context.beginPath();
    context.arc(x1, y1, Math.max(2, context.lineWidth), 0, Math.PI * 2);
    context.fill();
  } else if (element.type === "polygon") {
    const sides = numberValue(element, "sides")!;
    const x = numberValue(element, "x")!;
    const y = numberValue(element, "y")!;
    const radius = numberValue(element, "radius")!;
    const rotation = numberValue(element, "rotation")!;
    const points = Array.from({ length: sides }, (_, index) => ({
      x: x + radius * Math.cos(rotation + index * Math.PI * 2 / sides),
      y: y + radius * Math.sin(rotation + index * Math.PI * 2 / sides),
    }));
    context.beginPath();
    context.moveTo(points[0].x, points[0].y);
    points.slice(1).forEach(point => context.lineTo(point.x, point.y));
    context.closePath();
    if (typeof element.fillColor === "string") context.fill();
    context.stroke();
  } else if (element.type === "angle") {
    const x = numberValue(element, "x")!;
    const y = numberValue(element, "y")!;
    const radius = numberValue(element, "radius")!;
    const angle = numberValue(element, "angle")!;
    const arcRadius = Math.min(radius * .45, 70);
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x + radius, y);
    context.moveTo(x, y);
    context.lineTo(x + radius * Math.cos(angle), y + radius * Math.sin(angle));
    context.stroke();
    context.beginPath();
    context.arc(x, y, arcRadius, 0, angle, angle < 0);
    context.stroke();
    context.font = "12px system-ui, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(`${Math.round(Math.abs(angle) * 180 / Math.PI)}°`,
      x + Math.cos(angle / 2) * (arcRadius + 16),
      y + Math.sin(angle / 2) * (arcRadius + 16));
  } else if (element.type === "dimension-angle") {
    const x = numberValue(element, "x")!;
    const y = numberValue(element, "y")!;
    const radius = numberValue(element, "radius")!;
    const firstAngle = numberValue(element, "ray1Angle")!;
    const secondAngle = numberValue(element, "ray2Angle")!;
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x + radius * Math.cos(firstAngle), y + radius * Math.sin(firstAngle));
    context.moveTo(x, y);
    context.lineTo(x + radius * Math.cos(secondAngle), y + radius * Math.sin(secondAngle));
    context.stroke();
    let sweep = (secondAngle - firstAngle + Math.PI * 2) % (Math.PI * 2);
    if (sweep > Math.PI) sweep -= Math.PI * 2;
    context.beginPath();
    context.arc(x, y, radius * .45, firstAngle, firstAngle + sweep, sweep < 0);
    context.stroke();
    context.font = "12px system-ui, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(`${Math.round(Math.abs(sweep) * 180 / Math.PI)}°`,
      x + Math.cos(firstAngle + sweep / 2) * (radius * .45 + 15),
      y + Math.sin(firstAngle + sweep / 2) * (radius * .45 + 15));
  } else if (element.type === "image" || element.type === "formula") {
    const image = media.get(element.type === "image" ? element.mediaId : formulaMediaKey(element));
    if (image) {
      context.drawImage(night && element.type === "formula" ? formulaOnDark(image) : image.image, numberValue(element, "x")!, numberValue(element, "y")!,
        numberValue(element, "width")!, numberValue(element, "height")!);
    }
  } else if (element.type === "graph") {
    context.save();context.translate(element.x,element.y);context.scale(element.height/360,element.height/360);
    drawGraph(context,{...element,x:0,y:0,height:360,width:element.width*360/element.height});context.restore();
  } else if (element.type === "text") {
    const layout=textLayout(element);
    const fontSize=layout.size;
    context.font=layout.font;
    if(element.url)context.fillStyle="#1599ed";
    context.textBaseline = "top";
    const lines = layout.lines;
    lines.forEach((line, index) =>
      context.fillText(line, numberValue(element, "x")!, numberValue(element, "y")! + index * fontSize*1.4),
    );
  }
  context.restore();
}

function eraseElements(elements: CanvasElement[], path: Point[], radius: number): CanvasElement[] {
  return elements.filter(element => element.locked || element.hidden || !elementIntersectsPath(element, path, radius));
}

type UndoStack={undo:CanvasElement[][];redo:CanvasElement[][]};
const histories=new Map<string,{snapshot:string;stack:UndoStack}>();
export function CanvasEditor({
  dark,hasDeleted,
  mmScale,
  focus,linkNotes,
  noteId,
  pageNumber,
  initialElements,
  pdf,
  sheets, onSheet, onPdfPageChange,
  onSaved,
  onSaveStatus,
  mode,
  title,
}: CanvasEditorProps) {
  const currentSheet=sheets?.[pageNumber-1];
  const {width:pageWidth,height:pageHeight,fixed}=dimensions(currentSheet,mode);
  const template=currentSheet?.template;
  const [backgroundImage,setBackgroundImage]=useState<{key:string;image:HTMLImageElement}|null>(null);
  const paperTone=currentSheet?.tone;
  const paper = sheets?.[pageNumber - 1]?.paper ?? "dots";
  const sheetCount = sheets?.length ?? 1;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ocrOpen,setOcrOpen]=useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const savedPage = useRef(initialElements);
  const elementsRef = useRef(cloneElements(initialElements));
  const historyKey=noteId+":"+(currentSheet?.uid??pageNumber);
  const [history]=useState<UndoStack>(()=>{
    const previous=histories.get(historyKey);
    return previous&&previous.snapshot===JSON.stringify(initialElements)?previous.stack:{undo:[],redo:[]};
  });
  const historyRef=useRef(history);
  useEffect(()=>()=>{
    histories.delete(historyKey);
    histories.set(historyKey,{snapshot:JSON.stringify(elementsRef.current),stack:history});
    if(histories.size>12)histories.delete(histories.keys().next().value!);
  },[historyKey,history]);
  const gestureRef = useRef<Gesture | null>(null);
  const pendingSaveRef = useRef<CanvasElement[] | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const saveRef = useRef(onSaved);
  const statusRef = useRef(onSaveStatus);
  const spacePressedRef = useRef(false);
  const mediaRef = useRef(new Map<string, RenderedImage>());
  const pendingMediaRef = useRef(new Map<string, Promise<RenderedImage>>());
  const mountedRef = useRef(true);
  const [elements, setElements] = useState<CanvasElement[]>(() => cloneElements(initialElements));

  const [shapeDraft, setShapeDraft] = useState<CanvasElement | null>(null);
  const [panel,setPanel]=useState<string|null>(null);
  const [expanded,setExpanded]=useState(false);
  const [trail, setTrail] = useState<Point[]>([]);
  const [anglePoints,setAnglePoints] = useState<Point[]>([]);
  const [nodeGroup,setNodeGroup]=useState<{index:number;id:string}[]>([]);
  const [hoverPoint,setHoverPoint] = useState<Point|null>(null);
  const [textAt,setTextAt] = useState<Point|null>(null);
  const [textValue,setTextValue] = useState("");
  const [snapAngles,setSnapAngles] = useState(false);
  const [snapOptions,setSnapOptions] = useState(() => {
    const defaults = {endpoints:true,intersections:true,centers:true,strokeEdges:true};
    try {return {...defaults,...JSON.parse(localStorage.getItem("workspace-snaps") || "{}")} as typeof defaults;}
    catch {return defaults;}
  });
  const [grid,setGrid] = useState(() => localStorage.getItem("workspace-grid") !== "off");
  const [sides,setSides] = useState(3);
  const fadeTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(fadeTimer.current), []);
  const [tool, selectTool] = useState<CanvasTool>("pen");
  const [selectedIndexes, setSelectedIndexes] = useState<number[]>([]);
  const [boxSelection, setBoxSelection] = useState<{ start: Point; current: Point } | null>(null);
  const setTool = useCallback((next:CanvasTool) => {
    selectTool(next);setNodeGroup([]);
    setAnglePoints([]);
    setHoverPoint(null);
    setTrail([]);
    if (next !== "select" && next !== "nodes") setSelectedIndexes([]);
  }, []);
  const viewKey="scribble-view:"+noteId+":"+(currentSheet?.uid??pageNumber);
  const [viewport, setViewport] = useState<Viewport>(()=>{
    try {
      const v=JSON.parse(localStorage.getItem(viewKey)??"null");
      if(v && [v.zoom,v.panX,v.panY].every(Number.isFinite) && v.zoom>=0.05 && v.zoom<=20)return v;
    }catch { /* Ignore malformed display preferences. */ }
    return { zoom: 1, panX: 0, panY: 0 };
  });
  useEffect(()=>{
    const remember=()=>{try{localStorage.setItem(viewKey,JSON.stringify(viewport));}catch{/* View state is optional. */}};
    remember();
    window.addEventListener("pagehide",remember);
    return ()=>window.removeEventListener("pagehide",remember);
  },[viewKey,viewport]);
  const inkLayer=useRef<HTMLCanvasElement>(null);
  const draftFrame=useRef(0);
  useEffect(()=>()=>cancelAnimationFrame(draftFrame.current),[]);
  // Pointer samples stay in the gesture. Repaint just the live stroke once per frame.
  const setDraft=useCallback((stroke:DrawGesture|null)=>{
    const layer=inkLayer.current;
    if(!layer)return;
    if(!stroke){
      cancelAnimationFrame(draftFrame.current);
      draftFrame.current=0;
      layer.hidden=true;
      return;
    }
    if(draftFrame.current)return;
    draftFrame.current=requestAnimationFrame(()=>{
      draftFrame.current=0;
      const base=canvasRef.current;
      if(!base)return;
      if(layer.width!==base.width)layer.width=base.width;
      if(layer.height!==base.height)layer.height=base.height;
      const ctx=layer.getContext("2d");
      if(!ctx)return;
      layer.hidden=false;
      ctx.resetTransform();ctx.clearRect(0,0,layer.width,layer.height);
      const ratio=Math.max(1,window.devicePixelRatio||1);
      ctx.setTransform(ratio*viewport.zoom,0,0,ratio*viewport.zoom,ratio*viewport.panX,ratio*viewport.panY);
      const night=!pdf&&(paperTone==="dark"||(!paperTone||paperTone==="auto")&&dark&&!fixed);
      ctx.fillStyle=ctx.strokeStyle=inkForPaper(stroke.color, night);
      ctx.lineWidth=stroke.width;ctx.lineCap="round";ctx.lineJoin="round";ctx.globalAlpha=stroke.alpha;
      paintInk(ctx,stroke.points);
    });
  },[viewport,dark,fixed,pdf,paperTone]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(()=>{
    if(!focus)return;
    const frame=requestAnimationFrame(()=>setViewport({zoom:1,panX:40-focus.x,panY:80-focus.y}));
    return ()=>cancelAnimationFrame(frame);
  },[focus]);
  const [ink,showInk]=useState(loadInk);
  const currentInk=useRef(ink);
  const [inkWarning,setInkWarning]=useState(false);
  const setInk=useCallback((change:typeof ink | ((old:typeof ink)=>typeof ink))=>{
    const next=typeof change==="function"?change(currentInk.current):change;
    currentInk.current=next;
    showInk(next);
    try{localStorage.setItem(inkKey,JSON.stringify(next));setInkWarning(false);}
    catch{setInkWarning(true);}
  },[]);
  const pen=ink.pens[ink.active];
  const {color,width:strokeWidth}=pen;
  const updatePen=useCallback((change:Partial<Pen>|((p:Pen)=>Partial<Pen>))=>{
    setInk(old=>({...old,pens:old.pens.map((p,i)=>i===old.active?
      {...p,...(typeof change==="function"?change(p):change)}:p)}));
  },[setInk]);
  const choosePen=useCallback((active:number)=>{
    setInk(old=>({...old,active}));setTool("pen");setPanel(null);setExpanded(false);
  },[setTool,setInk]);
  const touches=useRef(new Map<number,Point>());
  const widthDrag=useRef<{id:number;x:number;width:number}|null>(null);
  const stylus=useRef<number|null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasPendingSave, setHasPendingSave] = useState(false);
  useEffect(()=>{
    if(!hasPendingSave)return;
    const warn=(e:BeforeUnloadEvent)=>{if(pendingSaveRef.current){e.preventDefault();e.returnValue=true;}};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[hasPendingSave]);
  const [isExporting, setIsExporting] = useState(false);
  const [formulaDialogOpen, setFormulaDialogOpen] = useState(false);
  const [preview,setPreview]=useState("");
  const [formulaSource, setFormulaSource] = useState("");
  const [formulaEditIndex, setFormulaEditIndex] = useState<number | null>(null);
  const [formulaError, setFormulaError] = useState<string | null>(null);
  const [editGraph, setEditGraph] = useState<number | null>(null);
  const selected = selectedIndexes.length === 1 ? elements[selectedIndexes[0]] : undefined;
  const locked=selectedIndexes.some(i=>elements[i]?.locked);
  const frame=selected && !locked ? visualBounds(selected):null;
  const [guide,setGuide]=useState<null|{x:number;y:number;length:number;angle:number;sweep:number;kind:string;fixed:boolean}>(null);
  const [graphDialogOpen, setGraphDialogOpen] = useState(false);
  const [showTable, setShowTable] = useState(false);
  const [graphType, setGraphType] = useState<GraphType>("cartesian");
  const [graphExpression, setGraphExpression] = useState("sin(x)");
  const [graphSecondExpression, setGraphSecondExpression] = useState("");
  const [graphDomainMin, setGraphDomainMin] = useState("-10");
  const [graphDomainMax, setGraphDomainMax] = useState("10");
  const [graphYMin, setGraphYMin] = useState("-10");
  const [graphYMax, setGraphYMax] = useState("10");
  const [graphError, setGraphError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [mediaAttempt, retryMedia] = useState(0);
  const [mediaRevision, setMediaRevision] = useState(0);
  const [pdfRenderState, setPdfRenderState] = useState<PdfRenderState | null>(null);
  const pdfMediaId = pdf?.mediaId;
  const pdfRenderKey = pdfMediaId ? `${pdfMediaId}:${pageNumber}` : "";
  const pdfBackground = pdfRenderState?.key === pdfRenderKey ? pdfRenderState.background ?? null : null;
  const pdfError = pdfRenderState?.key === pdfRenderKey ? pdfRenderState.error ?? null : null;

  const installElements = useCallback((next: CanvasElement[]) => {
    elementsRef.current = next;
    setElements(next);
  }, []);

  useEffect(() => {
    saveRef.current = onSaved;
    statusRef.current = onSaveStatus;
  }, [onSaved, onSaveStatus]);

  useEffect(() => {
    const renderedMedia = mediaRef.current;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      renderedMedia.forEach(rendered => URL.revokeObjectURL(rendered.url));
      renderedMedia.clear();
    };
  }, []);

  useEffect(() => {
    const requiredMedia = new Map<string, CanvasElement>();
    elements.forEach(element => {
      if (element.type === "image") requiredMedia.set(element.mediaId, element);
      if (element.type === "formula") requiredMedia.set(formulaMediaKey(element), element);
    });

    requiredMedia.forEach((element, key) => {
      if (mediaRef.current.has(key) || pendingMediaRef.current.has(key)) return;
      const load = async (): Promise<RenderedImage> => {
        let blob: Blob;
        if (element.type === "image") {
          const asset = await getAssetBlob(element.mediaId);
          if (!asset) throw new Error(`Image attachment ${element.mediaId} is missing from this workspace.`);
          blob = asset;
        } else if (element.type === "formula") {
          blob = await formulaBlob(element.latex);
        } else {
          throw new Error("Unsupported media object.");
        }
        const url = URL.createObjectURL(blob);
        const image = new Image();
        await new Promise<void>((resolve, reject) => {
          image.onload = () => resolve();
          image.onerror = () => reject(new Error(`Could not decode ${element.type} object.`));
          image.src = url;
        }).catch(loadError => {
          URL.revokeObjectURL(url);
          throw loadError;
        });
        return { image, url };
      };
      const pending = load();
      pendingMediaRef.current.set(key, pending);
      void pending.then(rendered => {
        pendingMediaRef.current.delete(key);
        if (!mountedRef.current) {
          URL.revokeObjectURL(rendered.url);
          return;
        }
        mediaRef.current.set(key, rendered);
        setRenderError(null);
        setMediaRevision(revision => revision + 1);
      }).catch(loadError => {
        pendingMediaRef.current.delete(key);
        if (!mountedRef.current) return;
        setRenderError(loadError instanceof Error ? loadError.message : "Could not load this canvas object.");
      });
    });
  }, [elements, mediaAttempt]);

  useEffect(() => {
    if (!pdfMediaId) return;
    let cancelled = false;
    let cancelRender: (() => void) | undefined;
    let destroyDocument: (() => void) | undefined;
    const renderPdfPage = async () => {
      const blob = await getAssetBlob(pdfMediaId);
      if (!blob) throw new Error("The PDF file is missing from this workspace.");
      const loadingTask = openPdf(await blob.arrayBuffer());
      destroyDocument = () => { void loadingTask.destroy(); };
      const documentProxy = await loadingTask.promise;
      const page = await documentProxy.getPage(pageNumber);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = 794 / baseViewport.width;
      const viewport = page.getViewport({ scale });
      const pixelRatio = 1.5;
      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = Math.ceil(viewport.width * pixelRatio);
      pageCanvas.height = Math.ceil(viewport.height * pixelRatio);
      const context = pageCanvas.getContext("2d");
      if (!context) throw new Error("Could not create a PDF page canvas.");
      const pageRenderTask = page.render({
        canvas: pageCanvas,
        canvasContext: context,
        viewport: page.getViewport({ scale: scale * pixelRatio }),
      });
      cancelRender = () => pageRenderTask.cancel();
      await pageRenderTask.promise;
      if (cancelled) return;
      setPdfRenderState({
        key: pdfRenderKey,
        background: {
          pageNumber,
          canvas: pageCanvas,
          width: viewport.width,
          height: viewport.height,
        },
      });
    };
    void renderPdfPage().catch(loadError => {
      if (!cancelled) {
        setPdfRenderState({
          key: pdfRenderKey,
          error: loadError instanceof Error ? loadError.message : "Could not render this PDF page.",
        });
      }
    });
    return () => {
      cancelled = true;
      cancelRender?.();
      destroyDocument?.();
    };
  }, [pageNumber, pdfMediaId, pdfRenderKey]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const updateSize = (width: number, height: number) => {
      setSize({ width: Math.max(1, width), height: Math.max(1, height) });
    };
    if (typeof ResizeObserver === "undefined") {
      const update = () => updateSize(canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height);
      update();
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    const observer = new ResizeObserver(([entry]) => {
      updateSize(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  const persist = useCallback((next: CanvasElement[]) => {
    const snapshot = cloneElements(next);
    pendingSaveRef.current = snapshot;
    setHasPendingSave(true);
    setError(null);
    statusRef.current("saving");
    const queuedSave = saveQueueRef.current.then(async () => {
      const legacySyncError = await savePageElements(noteId, pageNumber, snapshot, savedPage.current);
      // Match the canonical property order stored by the schema before comparing the next revision.
      savedPage.current = snapshot.map(item=>CanvasElementSchema.parse(item));
      await saveRef.current();
      if (pendingSaveRef.current === snapshot) {
        pendingSaveRef.current = null;
        setHasPendingSave(false);
        statusRef.current("saved");
        setError(legacySyncError);
      }
    }).catch(saveError => {
      if (pendingSaveRef.current !== snapshot) return;
      const message = saveError instanceof Error ? saveError.message : "Could not save this page.";
      setError(message);
      statusRef.current("failed", message);
    });
    saveQueueRef.current = queuedSave;
    return queuedSave;
  }, [noteId, pageNumber]);

  const pushUndo = useCallback((before: CanvasElement[]) => {
    historyRef.current.undo.push(before);
    if (historyRef.current.undo.length > 60) historyRef.current.undo.shift();
    historyRef.current.redo = [];
  }, []);

  const undo = useCallback(() => {
    const previous = historyRef.current.undo.pop();
    if (!previous) return;
    historyRef.current.redo.push(cloneElements(elementsRef.current));
    installElements(previous);
    void persist(previous);
    setSelectedIndexes([]);
  }, [installElements, persist]);

  const redo = useCallback(() => {
    const next = historyRef.current.redo.pop();
    if (!next) return;
    historyRef.current.undo.push(cloneElements(elementsRef.current));
    installElements(next);
    void persist(next);
    setSelectedIndexes([]);
  }, [installElements, persist]);

  const commitElement = useCallback((element: CanvasElement) => {
    const before = elementsRef.current;
    const next = [...before, element];
    pushUndo(before);
    installElements(next);
    setSelectedIndexes([next.length - 1]);
    void persist(next);
  }, [installElements, persist, pushUndo]);

  const transformSelection = useCallback((matrix: TransformMatrix) => {
    const before = elementsRef.current;
    if(selectedIndexes.some(i=>before[i]?.locked))return;
    const next = transformSelectedElements(before, selectedIndexes, matrix);
    if (next === before) return;
    pushUndo(before);
    installElements(next);
    void persist(next);
  }, [installElements, persist, pushUndo, selectedIndexes]);

  useEffect(()=>{
    if(!template)return;
    let cancelled=false;
    void bitmap(template).then(image=>{if(!cancelled)setBackgroundImage({key:template,image});}).catch(()=>{if(!cancelled)setError("Cannot open page template.");});
    return ()=>{cancelled=true;};
  },[template]);
  const [progress,setProgress]=useState("Preparing…");
  const abortExport=useRef(false);
  const [range,setRange]=useState("");
  const exportPdf = async (png=false,kind:"all"|"single"|"split"|"range"="all") => {
    if(isExporting)return;
    abortExport.current=false;setProgress("Preparing…");
    const checkpoint=async()=>{
      await new Promise(resolve=>setTimeout(resolve,0));
      if(abortExport.current||!mountedRef.current)throw new DOMException("Cancelled","AbortError");
    };
    setIsExporting(true);
    setError(null);
    const temporaryUrls: string[] = [];
    let destroyPdf: (() => Promise<void>) | undefined;
    try {
      const single=png||kind==="single";
      let pageCount = single?1:pdf?.pageCount??sheetCount;
      let firstPage = single?pageNumber:1;
      if(kind==="range"||kind==="split"&&range.trim()||pageCount>100) {
        const choice=range.trim()||(kind==="range"?"":window.prompt("Choose up to 100 pages (1-"+pageCount+")","1-100"));
        if (choice === null) return;
        const match = /^(\d+)(?:-(\d+))?$/.exec(choice.trim());
        firstPage = Number(match?.[1]);
        const last = Number(match?.[2] ?? firstPage);
        if (!match || firstPage < 1 || last > pageCount || last < firstPage || last - firstPage >= 100)
          throw new Error("Choose a valid range of up to 100 pages.");
        pageCount = last - firstPage + 1;
      }
      let originalPdf:Uint8Array|undefined;
      let pdfDocument: Awaited<ReturnType<typeof openPdf>["promise"]> | null = null;
      if (pdf) {
        const blob = await getAssetBlob(pdf.mediaId);
        if (!blob) throw new Error("The PDF file is missing from this workspace.");
        originalPdf=new Uint8Array(await blob.arrayBuffer());
        const loadingTask = openPdf(originalPdf.slice().buffer);
        pdfDocument = await loadingTask.promise;
        destroyPdf = () => loadingTask.destroy();
      }

      await checkpoint();
      const pages = await Promise.all(Array.from({ length: pageCount }, async (_, index) => {
        const currentPage = index + firstPage;
        return pdf || sheets
          ? currentPage === pageNumber
            ? cloneElements(elementsRef.current)
            : getPageElements(noteId, currentPage)
          : cloneElements(elementsRef.current);
      }));
      const media = new Map(mediaRef.current);
      for (const element of pages.flat()) {
        if (element.type !== "image" && element.type !== "formula") continue;
        await checkpoint();
        const key = element.type === "image" ? element.mediaId : formulaMediaKey(element);
        if (media.has(key)) continue;
        let blob: Blob;
        if (element.type === "image") {
          const imageBlob = await getAssetBlob(element.mediaId);
          if (!imageBlob) throw new Error(`Image attachment ${element.mediaId} is missing from this workspace.`);
          blob = imageBlob;
        } else {
          blob = await formulaBlob(element.latex);
        }
        const url = URL.createObjectURL(blob);
        temporaryUrls.push(url);
        const image = new Image();
        await new Promise<void>((resolve, reject) => {
          image.onload = () => resolve();
          image.onerror = () => reject(new Error(`Could not decode ${element.type} object for PDF export.`));
          image.src = url;
        });
        media.set(key, { image, url });
      }

      const rasterPages: import("./pdf-export").PdfRasterPage[] = [];
      for (let index = 0; index < pageCount; index++) {
        const elementsOnPage = pages[index];
        setProgress("Rendering "+(index+1)+" / "+pageCount);
        await checkpoint();
        const sheet=sheets?.[firstPage+index-1];
        const dims=dimensions(sheet,mode);
        let width=dims.width,height=dims.height;
        let background: HTMLCanvasElement | null = null;
        if (pdfDocument) {
          const pageProxy = await pdfDocument.getPage(index + firstPage);
          const baseViewport = pageProxy.getViewport({ scale: 1 });
          const scale = 794 / baseViewport.width;
          const viewport = pageProxy.getViewport({ scale });
          width = Math.ceil(viewport.width);
          height = Math.ceil(viewport.height);
          background = document.createElement("canvas");
          const pixelRatio = 1.5;
          background.width = Math.ceil(width * pixelRatio);
          background.height = Math.ceil(height * pixelRatio);
          const pdfContext = background.getContext("2d");
          if (!pdfContext) throw new Error("Could not create a PDF page for export.");
          await pageProxy.render({
            canvas: background,
            canvasContext: pdfContext,
            viewport: pageProxy.getViewport({ scale: scale * pixelRatio }),
          }).promise;
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Could not create an export canvas.");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, width, height);
        if (background) context.drawImage(background, 0, 0, width, height);
        const night=sheet?.tone==="dark";
        if(night){context.fillStyle="#0e1219";context.fillRect(0,0,width,height);}

        if (!pdf && !dims.fixed) {
          const bounds = elementsOnPage.filter(el=>!el.hidden).map(visualBounds).filter((bounds): bounds is NonNullable<typeof bounds> =>
            bounds !== null,
          );
          const minX = bounds.length ? Math.min(...bounds.map(bounds => bounds.x)) : 0;
          const minY = bounds.length ? Math.min(...bounds.map(bounds => bounds.y)) : 0;
          const maxX = bounds.length ? Math.max(...bounds.map(bounds => bounds.right)) : width;
          const maxY = bounds.length ? Math.max(...bounds.map(bounds => bounds.bottom)) : height;
          const contentWidth = Math.max(1, maxX - minX);
          const contentHeight = Math.max(1, maxY - minY);
          const scale = Math.min(1, (width - 100) / contentWidth, (height - 100) / contentHeight);
          context.translate(
            (width - contentWidth * scale) / 2 - minX * scale,
            (height - contentHeight * scale) / 2 - minY * scale,
          );
          context.scale(scale, scale);
        }
        if(!pdf&&dims.fixed){
          const bounds=elementsOnPage.filter(el=>!el.hidden).map(visualBounds).filter(b=>b!==null);
          if(bounds.some(b=>b.x<=12||b.y<=12||b.right>=width-12||b.bottom>=height-12)){
            const pad=Math.min(24,Math.max(4,...elementsOnPage.map(e=>e.type==="stroke"?e.width??3:3)));
            const k=Math.min((width-2*pad)/width,(height-2*pad)/height);
            context.translate(width*(1-k)/2,height*(1-k)/2);context.scale(k,k);
          }
        }
        if(sheet?.template)context.drawImage(await bitmap(sheet.template),0,0,width,height);
        elementsOnPage.forEach(el=>drawElement(context,el,media,night));
        await checkpoint();
        if(png){
          const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error("Cannot encode PNG.")),"image/png"));
          const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=(title||"note")+".png";a.click();
          window.setTimeout(()=>URL.revokeObjectURL(a.href),30000);return;
        }
        const jpeg = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Could not encode a PDF page.")), "image/jpeg", .88),
        );
        const matrix=context.getTransform();
        const links=elementsOnPage.flatMap(el=>{
          if(el.hidden||el.type!=="text"||typeof el.url!=="string"||!/^https?:\/\//i.test(el.url))return [];
          const b=visualBounds(el)!;
          return [{url:el.url,rect:[b.x*matrix.a+matrix.e,height-b.bottom*matrix.d-matrix.f,b.right*matrix.a+matrix.e,height-b.y*matrix.d-matrix.f]}];
        });
        const text=elementsOnPage.flatMap(el=>{
          if(el.type!=="text"||el.hidden)return [];
          const layout=textLayout(el);
          const transform=DOMMatrix.fromMatrix(matrix);
          const center=elementTransformCenter(el);
          if(el.transform&&center){
            transform.translateSelf(center.x,center.y);
            transform.multiplySelf(new DOMMatrix([...el.transform,0,0]));
            transform.translateSelf(-center.x,-center.y);
          }
          return layout.lines.map((value,i)=>{
            const baseline=new DOMPoint(el.x,el.y+i*layout.size*1.4+layout.size).matrixTransform(transform);
            return {value,x:baseline.x,y:baseline.y,size:layout.size,
              matrix:[transform.a,-transform.b,-transform.c,transform.d,baseline.x,height-baseline.y]};
          });
        });
        rasterPages.push({links,text,
          width,
          height,
          jpeg: new Uint8Array(await jpeg.arrayBuffer()),
        });
      }
      setProgress("Packaging…");await checkpoint();
      const packagePdf=async(pages:typeof rasterPages,start:number)=>{
        const blob=createPdfBlob(pages);
        return originalPdf?preservePdfSource(blob,originalPdf,pages.map((_,i)=>start+i),pages):blob;
      };
      const blob=kind==="split"?await splitArchive(await Promise.all(rasterPages.map(async(p,i)=>({name:"page-"+(firstPage+i)+".pdf",blob:await packagePdf([p],firstPage+i)})))):await packagePdf(rasterPages,firstPage);
      await checkpoint();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${(title || "note").replace(/[<>:"/\\|?*]+/g, "-")}.${kind==="split"?"zip":"pdf"}`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (exportError) {
      if(abortExport.current)return;
      setError(exportError instanceof Error ? exportError.message : "Could not export this note as a PDF.");
    } finally {
      temporaryUrls.forEach(url => URL.revokeObjectURL(url));
      if (destroyPdf) {
        try {
          await destroyPdf();
        } catch (cleanupError) {
          console.error("Could not close the PDF after export.", cleanupError);
        }
      }
      setIsExporting(false);
    }
  };

  const addImageFile = useCallback(async (file: File) => {
    if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
      setError("Choose a raster image such as PNG, JPEG, GIF, or WebP.");
      return;
    }
    if (!file.size || file.size > 20 * 1024 * 1024) {
      setError("Images must be non-empty and 20 MB or smaller.");
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      const dimensions = await new Promise<{ width: number; height: number }>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
        image.onerror = () => reject(new Error("This image could not be decoded."));
        image.src = url;
      });
      const scale = Math.min(1, 700 / dimensions.width, 520 / dimensions.height);
      const width = dimensions.width * scale;
      const height = dimensions.height * scale;
      const center = screenToWorld({ x: size.width / 2, y: size.height / 2 }, viewport);
      let attachment: Blob = file;
      if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
        // Normalize browser-specific formats for portable backups.
        if (dimensions.width * dimensions.height > 32_000_000) throw Error("Choose a smaller image.");
        const surface = document.createElement("canvas");
        surface.width = dimensions.width;
        surface.height = dimensions.height;
        const source = new Image();
        source.src = url;
        await source.decode();
        surface.getContext("2d")!.drawImage(source, 0, 0);
        attachment = await new Promise<Blob>((resolve, reject) => surface.toBlob(
          data => data ? resolve(data) : reject(Error("Could not convert this image.")), "image/png"
        ));
      }
      const mediaId = await saveAssetBlob(attachment);
      const imageElement = CanvasElementSchema.parse({
        type: "image",
        mediaId,
        x: center.x - width / 2,
        y: center.y - height / 2,
        width,
        height,
      });
      commitElement(imageElement);
      setTool("select");
    } catch (imageError) {
      setError(imageError instanceof Error ? imageError.message : "Could not insert this image.");
    } finally {
      URL.revokeObjectURL(url);
    }
  }, [commitElement, size.height, size.width, viewport, setTool]);

  const handleImageInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) void addImageFile(file);
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLElement>) => {
    if (event.target instanceof HTMLElement &&
        ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName)) return;
    const file = [...event.clipboardData.items]
      .find(item => item.kind === "file" && item.type.startsWith("image/"))
      ?.getAsFile();
    if (!file) return;
    event.preventDefault();
    void addImageFile(file);
  };

  const openFormulaDialog = (index: number | null = null) => {
    const existing = index === null ? null : elementsRef.current[index];
    setFormulaEditIndex(index);
    setFormulaSource(existing?.type === "formula" ? existing.latex : "");
    setFormulaError(null);
    setFormulaDialogOpen(true);
  };

  useEffect(()=>{
    if(!formulaDialogOpen || !formulaSource.trim())return;
    let live=true;
    const timer=window.setTimeout(async()=>{
      try {
        const svg=await formulaSvg(formulaSource.trim());
        if(live && svg)setPreview("data:image/svg+xml;charset=utf-8,"+encodeURIComponent(new XMLSerializer().serializeToString(svg)));
      } catch { if(live)setPreview(""); }
    },220);
    return ()=>{live=false;window.clearTimeout(timer);};
  },[formulaDialogOpen,formulaSource]);

  const handleFormulaSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const latex = formulaSource.trim();
    if (!latex || latex.length > 2000) {
      setFormulaError("Enter a formula with 1-2,000 characters.");
      return;
    }
    try {
      const svg = await formulaSvg(latex);
      const current = elementsRef.current;
      const editIndex = formulaEditIndex;
      const existing = editIndex === null ? null : current[editIndex];
      const width = existing?.type === "formula" ? existing.width : 240;
      const height = formulaHeight(svg, width);
      if (editIndex !== null && existing?.type === "formula") {
        const formula = CanvasElementSchema.parse({ ...existing, latex, height });
        const next = [...current];
        next[editIndex] = formula;
        pushUndo(current);
        installElements(next);
        setSelectedIndexes([editIndex]);
        void persist(next);
      } else {
        const center = screenToWorld({ x: size.width / 2, y: size.height / 2 }, viewport);
        const formula = CanvasElementSchema.parse({
          type: "formula",
          id: crypto.randomUUID(),
          latex,
          x: center.x - width / 2,
          y: center.y - height / 2,
          width,
          height,
        });
        commitElement(formula);
      }
      setFormulaDialogOpen(false);
    } catch (formulaErrorValue) {
      setFormulaError(formulaErrorValue instanceof Error
        ? formulaErrorValue.message
        : "Could not render this formula.");
    }
  };

  const [series,setSeries]=useState(""),[pointTable,setPointTable]=useState("");
  const [calculator,setCalculator]=useState(false);
  const [editingText,setEditingText]=useState<number|null>(null);
  const [fontSize,setFontSize]=useState(18),[fontFace,setFontFace]=useState("system-ui"),[url,setUrl]=useState("");
  const [textStyle,setTextStyle]=useState<TextStyle>("plain");
  const [checkedLines,setCheckedLines]=useState<number[]>([]);
  const [noteLink,setNoteLink]=useState<{id:string;page:number;uid?:string}>();
  const [textWidth,setTextWidth]=useState(0);
  const previewGraph=useRef<HTMLCanvasElement>(null);
  const handleGraphSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const center = screenToWorld({ x: size.width / 2, y: size.height / 2 }, viewport);
      const graph = createGraphElement({
        type: graphType, showTable,series,pointTable,
        expression: graphExpression,
        secondExpression: graphSecondExpression,
        domainMin: Number(graphDomainMin),
        domainMax: Number(graphDomainMax),
        yMin: Number(graphYMin),
        yMax: Number(graphYMax),
      }, center, color);
      if((event.nativeEvent as SubmitEvent).submitter?.getAttribute("value")==="preview" && graph.type==="graph"){
        const canvas=previewGraph.current!;
        canvas.hidden=false;canvas.width=graph.width;canvas.height=graph.height;
        drawGraph(canvas.getContext("2d")!,{...graph,x:0,y:0});setGraphError(null);return;
      }
      if (editGraph === null) commitElement(graph);
      else {
        const before = elementsRef.current;
        const old = before[editGraph];
        if (old?.type !== "graph") throw new Error("Select the graph again.");
        const next = before.slice();
        next[editGraph] = CanvasElementSchema.parse({ ...graph, x: old.x, y: old.y, transform: old.transform, color: old.color ?? color });
        pushUndo(before);
        installElements(next);
        void persist(next);
      }
      setGraphDialogOpen(false);
      setGraphError(null);
    } catch (graphErrorValue) {
      setGraphError(graphErrorValue instanceof Error ? graphErrorValue.message : "Could not create this graph.");
    }
  };

  const replaceScene = (next:CanvasElement[]) => {
    pushUndo(elementsRef.current);
    installElements(next);
    setSelectedIndexes([]);
    void persist(next);
  };
  const finishGesture = useCallback((event: {pointerId:number}, cancelled = false, keepCapture=false) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const canvas = canvasRef.current;
    if (!keepCapture && canvas?.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    gestureRef.current = null;
    if (gesture.kind === "extra") {
      if (cancelled) { installElements(gesture.before); setTrail([]); return; }
      if (gesture.action === "laser") {
        fadeTimer.current = window.setTimeout(() => setTrail([]), 850);
      } else if (gesture.action === "lasso") {
        setTrail([]);
        const path = gesture.points;
        const ids = gesture.before.flatMap((element,index) => {
          if(element.hidden)return [];
          const {x,y,width:w,height:h} = geometry.getElementBounds(element);
          return path.length >= 3 && ([[x,y],[x+w,y],[x,y+h],[x+w,y+h],[x+w/2,y+h/2]].some(([x,y]) =>
            geometry.pointInPolygon({x,y},path)) || path.some(p => p.x>=x && p.x<=x+w && p.y>=y && p.y<=y+h)) ? [index] : [];
        });
        setTool("select");
        setSelectedIndexes(ids);
      } else if (elementsRef.current !== gesture.before) {
        pushUndo(gesture.before);
        void persist(elementsRef.current);
      }
      return;
    }
    if (gesture.kind === "draw") {
      setDraft(null);
      if (cancelled || gesture.points.length === 0) return;
      const element = CanvasElementSchema.parse({
        type: "stroke",
        points: gesture.points,
        color: gesture.color,
        width: gesture.width,
        alpha: gesture.alpha,
      });
      const next = [...elementsRef.current, element];
      pushUndo(elementsRef.current);
      installElements(next);
      void persist(next);
    } else if (gesture.kind === "erase") {
      const next = cancelled ? gesture.before : elementsRef.current;
      if (cancelled) installElements(gesture.before);
      else if (JSON.stringify(next) !== JSON.stringify(gesture.before)) {
        pushUndo(gesture.before);
        void persist(next);
      }
    } else if (gesture.kind === "move") {
      if (cancelled) {
        installElements(gesture.before);
        return;
      }
      const final = elementsRef.current;
      const moved = JSON.stringify(final) !== JSON.stringify(gesture.before);
      if (moved) {
        pushUndo(gesture.before);
        void persist(final);
      }
    } else if (gesture.kind === "shape") {
      setShapeDraft(null);
      if (cancelled) return;
      const element = createShape(gesture);
      if (element?.type === "polygon") element.sides = sides;
      if (element) {
        const scale = elementsRef.current.find(el => typeof el.mmScale === "number")?.mmScale??mmScale;
        commitElement(scale && ["ruler", "dimension-length", "dimension-radius"].includes(element.type)
          ? CanvasElementSchema.parse({ ...element, mmScale: scale }) : element);
      }
    } else if (gesture.kind === "box") {
      setBoxSelection(null);
      if (cancelled) return;
      const left = Math.min(gesture.start.x, gesture.current.x);
      const right = Math.max(gesture.start.x, gesture.current.x);
      const top = Math.min(gesture.start.y, gesture.current.y);
      const bottom = Math.max(gesture.start.y, gesture.current.y);
      const hits = elementsRef.current.flatMap((element, index) => {
        const bounds = visualBounds(element);
        if(element.hidden)return [];
        if(gesture.start.x<gesture.current.x)return bounds&&bounds.x>=left&&bounds.right<=right&&bounds.y>=top&&bounds.bottom<=bottom?[index]:[];
        return bounds && bounds.x <= right && bounds.right >= left &&
          bounds.y <= bottom && bounds.bottom >= top ? [index] : [];
      });
      setSelectedIndexes(hits);
    }
  }, [commitElement, installElements, persist, pushUndo, setTool, sides,mmScale,setDraft]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if(event.key==="Escape"){setPanel(null);setExpanded(false);}
      const target = event.target;
      if (target instanceof HTMLElement &&
          (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"].includes(target.tagName))) return;
      if (event.code === "Space") {
        spacePressedRef.current = true;
        if (!gestureRef.current) event.preventDefault();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
      } else if (event.key === "Escape" && gestureRef.current) {
        const gesture = gestureRef.current;
        const canvas = canvasRef.current;
        if (canvas && canvas.hasPointerCapture(gesture.pointerId)) {
          canvas.releasePointerCapture(gesture.pointerId);
        }
        if (gesture.kind === "extra") { installElements(gesture.before); setTrail([]); }
        if (gesture.kind === "draw") setDraft(null);
        if (gesture.kind === "shape") setShapeDraft(null);
        if (gesture.kind === "erase" || gesture.kind === "move") installElements(gesture.before);
        if (gesture.kind === "box") setBoxSelection(null);
        gestureRef.current = null;
      } else if ((event.key === "Delete" || event.key === "Backspace") && selectedIndexes.length) {
        event.preventDefault();
        const selected = new Set(selectedIndexes);
        const next = elementsRef.current.filter((el, index) => el.locked || !selected.has(index));
        pushUndo(elementsRef.current);
        installElements(next);
        setSelectedIndexes([]);
        void persist(next);
      } else if (!event.ctrlKey && !event.metaKey) {
        const key = event.key.toLowerCase();
        if (key === "escape") { setAnglePoints([]); setTextAt(null); setTrail([]); }
        if (key === "[" || key === "]") updatePen(p=>({width:Math.min(24,Math.max(1,p.width+(key==="]"?1:-1)))}));
        if(/^Numpad[1-4]$/.test(event.code)){event.preventDefault();choosePen(+event.code.slice(-1)-1);}
        if(key==="c") updatePen(p=>({color:palette[(palette.indexOf(p.color)+(event.shiftKey?-1:1)+palette.length)%palette.length]}));
        const shortcuts: Record<string, CanvasTool> = {p:"pen",h:"highlighter",e:"eraser",v:"select",l:"laser",t:"text",g:"bucket"};
        const nextTool = shortcuts[event.key.toLowerCase()];
        if (nextTool) setTool(nextTool);
      }
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") spacePressedRef.current = false;
    };
    const handleBlur = () => { spacePressedRef.current = false; };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, [installElements, persist, pushUndo, redo, selectedIndexes, undo, setTool, choosePen, updatePen,setDraft]);

  const sceneCache=useRef<{items:CanvasElement[];key:string;canvas:HTMLCanvasElement}|null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !size.width || !size.height) return;
    const pixelRatio = Math.max(1, window.devicePixelRatio || 1);
    if(canvas.width!==Math.round(size.width*pixelRatio))canvas.width=Math.round(size.width*pixelRatio);
    if(canvas.height!==Math.round(size.height*pixelRatio))canvas.height=Math.round(size.height*pixelRatio);
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, size.width, size.height);
    const night=!pdf&&(paperTone==="dark"||(!paperTone||paperTone==="auto")&&dark&&!fixed);
    context.fillStyle = dark?"#0e1219":"#f8fafc";
    context.fillRect(0, 0, size.width, size.height);
    context.setTransform(
      pixelRatio * viewport.zoom,
      0,
      0,
      pixelRatio * viewport.zoom,
      pixelRatio * viewport.panX,
      pixelRatio * viewport.panY,
    );
    if(!pdf&&fixed){
      context.fillStyle=night?"#0e1219":"white";context.fillRect(0,0,pageWidth,pageHeight);
      if(backgroundImage&&backgroundImage.key===template)context.drawImage(backgroundImage.image,0,0,pageWidth,pageHeight);
      context.strokeStyle="#8596af";context.strokeRect(0,0,pageWidth,pageHeight);
    }else if(!pdf&&paperTone&&paperTone!=="auto"){
      context.fillStyle=night?"#0e1219":"white";
      context.fillRect(-viewport.panX/viewport.zoom,-viewport.panY/viewport.zoom,size.width/viewport.zoom,size.height/viewport.zoom);
    }
    if (pdfBackground?.pageNumber === pageNumber) {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, pdfBackground.width, pdfBackground.height);
      context.drawImage(pdfBackground.canvas, 0, 0, pdfBackground.width, pdfBackground.height);
    }
    context.fillStyle = night?"rgba(147,175,205,.22)":"rgba(60,78,91,.22)";
    if (grid && !pdfBackground && paper !== "blank") {
      const x0 = Math.floor(-viewport.panX / viewport.zoom / 28) * 28;
      const y0 = Math.floor(-viewport.panY / viewport.zoom / 28) * 28;
      const w = size.width / viewport.zoom + 28;
      const h = size.height / viewport.zoom + 28;
      const line = .8 / viewport.zoom;
      for (let y = y0; y < y0 + h; y += 28) {
        if (paper === "dots") {
          for (let x = x0; x < x0 + w; x += 28) context.fillRect(x, y, 1.35/viewport.zoom, 1.35/viewport.zoom);
        } else context.fillRect(x0, y, w, line);
      }
      if (paper === "grid") for (let x = x0; x < x0 + w; x += 28) context.fillRect(x, y0, line, h);
    }
    const paint=(item:CanvasElement)=>drawElement(context,item,mediaRef.current,night);
    if(elements.length<300)elements.forEach(paint);
    else{
      const key=JSON.stringify([viewport,size,pixelRatio,night,mediaRevision]);
      let cached=sceneCache.current;
      if(!cached||cached.items!==elements||cached.key!==key){
        const layer=cached?.canvas??document.createElement("canvas");
        layer.width=canvas.width;layer.height=canvas.height;
        const ctx=layer.getContext("2d")!;
        ctx.setTransform(context.getTransform());
        for(const item of elements)drawElement(ctx,item,mediaRef.current,night);
        cached={items:elements,key,canvas:layer};sceneCache.current=cached;
      }
      context.save();context.resetTransform();context.drawImage(cached.canvas,0,0);context.restore();
    }
    if (shapeDraft) paint(shapeDraft);
    if(guide){
      const a=guide.angle*Math.PI/180;
      const x=guide.x+guide.length*Math.cos(a),y=guide.y+guide.length*Math.sin(a);
      context.save();context.strokeStyle="#0eafef";context.lineWidth=2/viewport.zoom;
      context.beginPath();context.moveTo(guide.x,guide.y);context.lineTo(x,y);context.stroke();
      if(guide.kind==="Compass"){
        context.beginPath();context.setLineDash([6,4]);context.arc(guide.x,guide.y,guide.length,a,a+guide.sweep*Math.PI/180);context.stroke();
      }else{
        context.translate(guide.x,guide.y);context.rotate(a);context.fillStyle="#29b8ef33";
        context.fillRect(0,0,guide.length,24);
        for(let i=0;i<=guide.length;i+=10){context.beginPath();context.moveTo(i,0);context.lineTo(i,i%50?7:16);context.stroke();}
      }
      context.restore();
    }
    selectedIndexes.forEach(index => {
      const bounds = elements[index] ? visualBounds(elements[index]) : null;
      if (!bounds) return;
      context.save();
      context.strokeStyle = "#245b77";
      context.lineWidth = 1 / viewport.zoom;
      context.setLineDash([4 / viewport.zoom, 3 / viewport.zoom]);
      context.strokeRect(bounds.x - 5 / viewport.zoom, bounds.y - 5 / viewport.zoom,
        bounds.right - bounds.x + 10 / viewport.zoom, bounds.bottom - bounds.y + 10 / viewport.zoom);
      context.restore();
    });
    if (boxSelection) {
      context.save();
      context.strokeStyle = "#245b77";
      context.fillStyle = "rgba(36, 91, 119, .08)";
      context.lineWidth = 1 / viewport.zoom;
      context.setLineDash([4 / viewport.zoom, 3 / viewport.zoom]);
      const x = Math.min(boxSelection.start.x, boxSelection.current.x);
      const y = Math.min(boxSelection.start.y, boxSelection.current.y);
      const width = Math.abs(boxSelection.current.x - boxSelection.start.x);
      const height = Math.abs(boxSelection.current.y - boxSelection.start.y);
      context.fillRect(x, y, width, height);
      context.strokeRect(x, y, width, height);
      context.restore();
    }
    context.save();
    const unit = 1/viewport.zoom;
    context.lineWidth = 1.6*unit;
    context.strokeStyle = "#12698e";
    context.fillStyle = "#fff";
    const handle = ({x,y}:Point) => {
      context.beginPath(); context.arc(x,y,4*unit,0,Math.PI*2); context.fill(); context.stroke();
    };
    if (tool === "nodes") {
      elements.forEach((item,index)=>{
        if(item.hidden||item.locked)return;
        geometry.getEditableNodes(item).forEach(node=>{
          handle(node.point);
          if(nodeGroup.some(g=>g.index===index&&g.id===node.id)){
            context.beginPath();context.arc(node.point.x,node.point.y,8/viewport.zoom,0,Math.PI*2);context.strokeStyle="#e8a522";context.stroke();
          }
        });
      });
    }
    if(hoverPoint&&isShapeTool(tool))handle(hoverPoint);
    if(guide){handle(guide);handle({x:guide.x+guide.length*Math.cos(guide.angle*Math.PI/180),y:guide.y+guide.length*Math.sin(guide.angle*Math.PI/180)});}
    if(frame && tool==="select"){
      handle({x:frame.right,y:frame.bottom});
      handle({x:(frame.right+frame.x)/2,y:frame.y-24/viewport.zoom});
    }
    if (anglePoints.length) {
      const v = anglePoints[0];
      for (const p of [...anglePoints.slice(1), ...(hoverPoint?[hoverPoint]:[])]) {
        context.beginPath();context.moveTo(v.x,v.y);context.lineTo(p.x,p.y);context.stroke();
      }
      anglePoints.forEach(handle);
    }
    if (trail.length) {
      context.beginPath();
      context.moveTo(trail[0].x,trail[0].y);
      trail.forEach(p=>context.lineTo(p.x,p.y));
      if (tool==="laser") {
        context.strokeStyle="#f83249";context.lineWidth=4*unit;context.lineCap="round";
        context.shadowColor="#ff4255";context.shadowBlur=8;
        const end=trail[trail.length-1];
        context.lineTo(end.x+.1,end.y);
      } else {
        context.closePath();context.setLineDash([5*unit,4*unit]);context.fillStyle="#3383be22";context.fill();
      }
      context.stroke();
    }
    context.restore();
  }, [pageWidth,pageHeight,backgroundImage,template,paperTone,fixed,nodeGroup,frame, guide, dark, grid, pdf, anglePoints, hoverPoint, selected, tool, trail, paper, boxSelection, elements, mediaRevision, pageNumber, pdfBackground, selectedIndexes, shapeDraft, size, viewport]);

  const [snapping, setSnapping] = useState(()=>localStorage.getItem("workspace-snapping")==="on");
  const eventPoint = (event: React.PointerEvent<HTMLCanvasElement>): { screen: Point; world: Point } => {
    const rect = event.currentTarget.getBoundingClientRect();
    const screen = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const world = screenToWorld(screen, viewport);
    const gesture = gestureRef.current;
    if ((isShapeTool(tool) || tool==="measure") && !event.altKey) {
      const end = snapping ? geometry.getSnappedPoint(world,elementsRef.current,viewport.zoom,snapOptions) : world;
      const start = gesture?.kind==="shape" ? gesture.start : anglePoints[0];
      if (start && (tool==="rect" || tool==="ellipse")){
        if(!event.shiftKey)return {screen,world:end};
        const dx=end.x-start.x,dy=end.y-start.y,side=Math.max(Math.abs(dx),Math.abs(dy));
        return {screen,world:{x:start.x+Math.sign(dx||1)*side,y:start.y+Math.sign(dy||1)*side}};
      }
      if (start && (snapAngles || event.shiftKey)) {
        const dx = end.x-start.x, dy=end.y-start.y;
        const angle=Math.round(Math.atan2(dy,dx)*12/Math.PI)*Math.PI/12;
        const length=Math.hypot(dx,dy);
        return {screen, world:{x:start.x+length*Math.cos(angle),y:start.y+length*Math.sin(angle)}};
      }
      return {screen,world:end};
    }
    return {screen,world};
  };

  const sample=(point:Point,e:PointerEvent):Sample=>
    tool==="pen" && pen.pressure && e.pointerType==="pen" && e.pressure>0 ? {...point,force:e.pressure}:point;
  const releaseInput=(id:number)=>{
    if(guideDrag.current?.id===id)guideDrag.current=null;
    touches.current.delete(id);
    if(stylus.current===id)stylus.current=null;
    if(widthDrag.current?.id===id)widthDrag.current=null;
  };
  const guideDrag=useRef<{id:number;center:boolean}|null>(null);
  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if(event.button!==0 || widthDrag.current || stylus.current!==null)return;
    const fingers=touches.current;
    const active=gestureRef.current;
    if(active && !fingers.has(active.pointerId))return;
    if(event.pointerType==="touch"){
      if(fingers.size>=2)return;
      fingers.set(event.pointerId,eventPoint(event).screen);
      event.currentTarget.setPointerCapture(event.pointerId);
      if(active)finishGesture(active,true,true);
      if(fingers.size>1 || (ink.penOnly && tool!=="pan"))return;
    }else{
      if(active)finishGesture(active,true);
      fingers.clear();
      if(event.pointerType==="pen")stylus.current=event.pointerId;
    }
    setPanel(null);setExpanded(false);
    event.currentTarget.focus({preventScroll:true});
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const { screen, world } = eventPoint(event);
    if(guide&&!guide.fixed){
      const a=guide.angle*Math.PI/180;
      const center=Math.hypot(world.x-guide.x,world.y-guide.y)<14/viewport.zoom;
      if(center||Math.hypot(world.x-guide.x-guide.length*Math.cos(a),world.y-guide.y-guide.length*Math.sin(a))<14/viewport.zoom){
        guideDrag.current={id:event.pointerId,center};return;
      }
    }
    if(frame && tool==="select"){
      const rotate=Math.hypot(world.x-(frame.right+frame.x)/2,world.y-frame.y+24/viewport.zoom)<10/viewport.zoom;
      if(rotate || Math.hypot(world.x-frame.right,world.y-frame.bottom)<10/viewport.zoom){
        gestureRef.current={kind:"extra",action:rotate?"rotate":"resize",before:elementsRef.current,points:[world],index:selectedIndexes[0],node:"",pointerId:event.pointerId};
        return;
      }
    }
    if(tool==="pen" && event.altKey){
      widthDrag.current={id:event.pointerId,x:event.clientX,width:strokeWidth};
      setPanel("ink");return;
    }
    if (tool === "pan" || spacePressedRef.current) {
      gestureRef.current = { kind: "pan", pointerId: event.pointerId, start: screen, panX: viewport.panX, panY: viewport.panY };
    } else if (tool==="text") {
      setEditingText(null);setTextWidth(480);setUrl("");setTextStyle("plain");setCheckedLines([]);setNoteLink(undefined);setTextValue(""); setTextAt(world);
    } else if (tool==="measure") {
      if(anglePoints.length && Math.hypot(world.x-anglePoints[0].x,world.y-anglePoints[0].y)<1)return;
      if (anglePoints.length < 2) { setAnglePoints([...anglePoints,world]); return; }
      const [v,a] = anglePoints;
      commitElement({type:"dimension-angle",x:v.x,y:v.y,
        radius:Math.max(24,Math.min(100,Math.hypot(a.x-v.x,a.y-v.y),Math.hypot(world.x-v.x,world.y-v.y))),
        ray1Angle:Math.atan2(a.y-v.y,a.x-v.x),ray2Angle:Math.atan2(world.y-v.y,world.x-v.x),color,width:strokeWidth});
      setAnglePoints([]);setHoverPoint(null);
    } else if (tool==="bucket" || tool==="trim") {
      const next=cloneElements(elementsRef.current);
      if (tool==="trim") {
        gestureRef.current={kind:"extra",action:"trim",pointerId:event.pointerId,before:elementsRef.current,points:[world],index:-1,node:""};
        if (geometry.trimLineAt(world,next,viewport.zoom)) installElements(next);
      } else {
        for (let i=next.length-1;i>=0;i--) {
          if (next[i].locked || next[i].hidden || !geometry.elementContainsFillPoint(next[i],world)) continue;
          if (event.shiftKey) delete next[i].fillColor;
          else next[i].fillColor=color;
          replaceScene(next);break;
        }
      }
    } else if (tool==="laser" || tool==="lasso" || tool==="nodes" || tool==="split") {
      const before=elementsRef.current;
      const g:ExtraGesture={kind:"extra",action:tool,before,points:[world],
        index:selectedIndexes[0]??-1,node:"",pointerId:event.pointerId};
      if (tool==="nodes") {
        let distance=12/viewport.zoom;
        before.forEach((item,index)=>{
          if(item.locked||item.hidden)return;
          for(const node of geometry.getEditableNodes(item)) {
            const d=Math.hypot(world.x-node.point.x,world.y-node.point.y);
            if(d<=distance){distance=d;g.node=node.id;g.index=index;}
          }
        });
        if(!g.node){setNodeGroup([]);return;}
        const chosen=nodeGroup.some(n=>n.index===g.index&&n.id===g.node);
        if(event.shiftKey){
          setNodeGroup(chosen?nodeGroup.filter(n=>n.index!==g.index||n.id!==g.node):[...nodeGroup,{index:g.index,id:g.node}]);return;
        }
        if(!chosen)setNodeGroup([{index:g.index,id:g.node}]);
      } else if(tool==="laser"||tool==="lasso") {
        window.clearTimeout(fadeTimer.current);setTrail([world]);
      } else if(tool==="split") {
        setSelectedIndexes([]); installElements(cutInk(before,world));
      }
      gestureRef.current=g;
    } else if (tool === "pen" || tool === "highlighter") {
      const draw: DrawGesture = {
        kind: "draw",
        pointerId: event.pointerId,
        points: [sample(world,event.nativeEvent)],
        color,
        width: tool === "highlighter" ? Math.max(12, strokeWidth * 3) : strokeWidth,
        alpha: tool === "highlighter" ? .25 : pen.opacity/100,
      };
      gestureRef.current = draw;
      setDraft(draw);
    } else if (isShapeTool(tool)) {
      const shape: ShapeGesture = {
        kind: "shape",
        pointerId: event.pointerId,
        tool,
        start: world,
        current: world,
        color,
        width: strokeWidth,
      };
      gestureRef.current = shape;
    } else if (tool === "eraser") {
      const before = cloneElements(elementsRef.current);
      gestureRef.current = { kind: "erase", pointerId: event.pointerId, before, path: [world] };
      setSelectedIndexes([]);
      installElements(eraseElements(before, [world], ink.radius / viewport.zoom));
    } else if (tool === "select") {
      let hit = -1;
      for (let index = elementsRef.current.length - 1; index >= 0; index--) {
        if (pointHitsElement(elementsRef.current[index], world, 9 / viewport.zoom)) {
          hit = index;
          break;
        }
      }
      if (hit < 0) {
        gestureRef.current = { kind: "box", pointerId: event.pointerId, start: world, current: world };
        setBoxSelection({ start: world, current: world });
        if (!event.shiftKey) setSelectedIndexes([]);
        return;
      }
      let nextSelection = selectedIndexes;
      if (event.shiftKey) {
        nextSelection = selectedIndexes.includes(hit)
          ? selectedIndexes.filter(index => index !== hit)
          : [...selectedIndexes, hit];
      } else if (!selectedIndexes.includes(hit)) {
        nextSelection = [hit];
      }
      if(event.altKey){
        const before=elementsRef.current;
        const copies=nextSelection.map(i=>({...structuredClone(before[i]),id:crypto.randomUUID(),locked:false}));
        nextSelection=copies.map((_,i)=>before.length+i);
        replaceScene([...before,...copies]);
      }
      setSelectedIndexes(nextSelection);
      if(nextSelection.some(i=>elementsRef.current[i]?.locked))return;
      gestureRef.current = {
        kind: "move",
        pointerId: event.pointerId,
        before: cloneElements(elementsRef.current),
        indexes: nextSelection,
        start: world,
      };
    }
  };

  const cutInk = (items:CanvasElement[],point:Point) => items.flatMap(item=>{
    if(item.locked||item.hidden||item.type!=="stroke")return [item];
    const copy=structuredClone(item);
    geometry.bakeStrokeTransform(copy);
    const cut=geometry.eraseStrokeAt(copy,point,ink.radius/viewport.zoom);
    return cut.changed ? cut.elements : [item];
  });
  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const gesture = gestureRef.current;
    if(guide&&guideDrag.current?.id===event.pointerId){
      const p=eventPoint(event).world;
      setGuide(guideDrag.current.center?{...guide,...p}:{...guide,angle:Math.atan2(p.y-guide.y,p.x-guide.x)*180/Math.PI,length:Math.max(1,Math.min(5000,Math.hypot(p.x-guide.x,p.y-guide.y)))});
      return;
    }
    const drag=widthDrag.current;
    if(drag?.id===event.pointerId){
      updatePen({width:Math.max(1,Math.min(24,drag.width+Math.round((event.clientX-drag.x)/6)))});
      return;
    }
    const fingers=touches.current;
    if(event.pointerType==="touch"){
      const old=fingers.get(event.pointerId);
      if(!old)return;
      const pos=eventPoint(event).screen;
      fingers.set(event.pointerId,pos);
      if(fingers.size===2){
        const anchor=[...fingers.values()].find(p=>p!==pos)!;
        const distance=(p:Point)=>Math.max(1,Math.hypot(p.x-anchor.x,p.y-anchor.y));
        const ratio=distance(pos)/distance(old);
        setViewport(v=>zoomAtPoint(v,v.zoom*ratio,anchor));
        return;
      }
    }
    if(isShapeTool(tool)&&snapping){
      const {world,screen}=eventPoint(event),raw=screenToWorld(screen,viewport);
      setHoverPoint(world.x===raw.x&&world.y===raw.y?null:world);
    }
    if(tool==="measure" && anglePoints.length) setHoverPoint(eventPoint(event).world);
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const { screen, world } = eventPoint(event);
    if(gesture.kind==="extra"){
      if(gesture.action==="laser"||gesture.action==="lasso"){
        gesture.points.push(world);
        if(gesture.action==="laser" && gesture.points.length>2000)gesture.points.shift();
        setTrail([...gesture.points]);
      }else if(gesture.action==="trim"){
        const last=gesture.points[0];
        if(Math.hypot(world.x-last.x,world.y-last.y)>8/viewport.zoom){
          const next=elementsRef.current.slice();
          if(geometry.trimLineAt(world,next,viewport.zoom))installElements(next);
          gesture.points[0]=world;
        }
      }else if(gesture.action==="split"){
        installElements(cutInk(elementsRef.current,world));
      }else{
        const next=gesture.before.slice();
        const item=structuredClone(next[gesture.index]);
        if(gesture.action==="rotate"||gesture.action==="resize" && item.type!=="image"){
          const c=elementTransformCenter(item)!;
          const a=gesture.points[0];
          const k=Math.max(.05,Math.min(20,Math.hypot(world.x-c.x,world.y-c.y)/Math.max(1,Math.hypot(a.x-c.x,a.y-c.y))));
          const angle=Math.atan2(world.y-c.y,world.x-c.x)-Math.atan2(a.y-c.y,a.x-c.x);
          const changed=gesture.action==="rotate"?{...item,transform:multiplyTransform(turn(angle),item.transform??[1,0,0,1])}:scaleObject(item,k,c);
          const valid=CanvasElementSchema.safeParse(changed);
          if(valid.success){next[gesture.index]=valid.data;installElements(next);}
          return;
        }
        if(gesture.action==="resize" && item.type==="image"){
          const w=Math.max(12,world.x-item.x);
          item.height=event.shiftKey?item.height*w/item.width:Math.max(12,world.y-item.y);
          item.width=w;
        }else {
          const point = snapping && !event.altKey ? geometry.getSnappedPoint(world,gesture.before.filter((_,i)=>i!==gesture.index),viewport.zoom,snapOptions) : world;
          if(nodeGroup.length>1&&nodeGroup.some(n=>n.index===gesture.index&&n.id===gesture.node)){
            const dx=point.x-gesture.points[0].x,dy=point.y-gesture.points[0].y;
            for(const index of new Set(nodeGroup.map(n=>n.index))){
              if(!next[index]||next[index].locked||next[index].hidden)continue;
              const target=structuredClone(next[index]);
              const nodes=geometry.getEditableNodes(target).filter(n=>nodeGroup.some(g=>g.index===index&&g.id===n.id));
              for(const n of nodes)geometry.moveEditableNode(target,n.id,{x:n.point.x+dx,y:n.point.y+dy});
              if(!CanvasElementSchema.safeParse(target).success)return;
              next[index]=target;
            }
            installElements(next);return;
          }
          geometry.moveEditableNode(item,gesture.node,point);
        }
        if(CanvasElementSchema.safeParse(item).success){next[gesture.index]=item;installElements(next);}
      }
      return;
    }
    if (gesture.kind === "draw") {
      const rect=event.currentTarget.getBoundingClientRect();
      const events=event.nativeEvent.getCoalescedEvents?.()??[];
      for(const e of [...events,event.nativeEvent]){
        const p=screenToWorld({x:e.clientX-rect.left,y:e.clientY-rect.top},viewport);
        const last=gesture.points[gesture.points.length-1];
        if(Math.hypot(p.x-last.x,p.y-last.y)>.5/viewport.zoom)gesture.points.push(sample(p,e));
      }
      setDraft(gesture);
    } else if (gesture.kind === "erase") {
      const last = gesture.path[gesture.path.length - 1];
      if (Math.hypot(world.x - last.x, world.y - last.y) > 1 / viewport.zoom) {
        gesture.path.push(world);
        installElements(eraseElements(gesture.before, gesture.path, ink.radius / viewport.zoom));
      }
    } else if (gesture.kind === "move") {
      const dx = world.x - gesture.start.x;
      const dy = world.y - gesture.start.y;
      const selected = new Set(gesture.indexes);
      installElements(gesture.before.map((element, index) =>
        selected.has(index) ? moveElement(element, dx, dy) : element,
      ));
    } else if (gesture.kind === "pan") {
      setViewport(current => ({
        ...current,
        panX: gesture.panX + screen.x - gesture.start.x,
        panY: gesture.panY + screen.y - gesture.start.y,
      }));
    } else if (gesture.kind === "box") {
      gesture.current = world;
      setBoxSelection({ start: gesture.start, current: world });
    } else if (gesture.kind === "shape") {
      gesture.current = world;
      const shape=createShape(gesture);
      if(shape?.type==="polygon") shape.sides=sides;
      setShapeDraft(shape);
    }
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const gesture = gestureRef.current;
    if (gesture?.kind === "shape" && gesture.pointerId === event.pointerId) {
      gesture.current = eventPoint(event).world;
    }
    releaseInput(event.pointerId);
    finishGesture(event);
  };
  const handlePointerCancel = (event: React.PointerEvent<HTMLCanvasElement>) => {
    releaseInput(event.pointerId);
    finishGesture(event,true);
  };

  const handleWheel = (event: React.WheelEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    setViewport(current => zoomAtPoint(
      current,
      current.zoom * (event.deltaY < 0 ? 1.1 : .9),
      { x: event.clientX - rect.left, y: event.clientY - rect.top },
    ));
  };

  const resizeViewport = (factor: number) => {
    setViewport(current => zoomAtPoint(
      current,
      current.zoom * factor,
      { x: size.width / 2, y: size.height / 2 },
    ));
  };

  const selectedFormulaIndex = selectedIndexes.length === 1 &&
    elements[selectedIndexes[0]]?.type === "formula" ? selectedIndexes[0] : null;
  const sheetAction = async (action: string) => {
    if(isExporting)return;
    await saveQueueRef.current;
    if (!pendingSaveRef.current) await onSheet(action);
  };
  const changePdfPage = async (nextPage: number) => {
    if(isExporting)return;
    await saveQueueRef.current;
    if (!pendingSaveRef.current) await onPdfPageChange(nextPage);
  };

  const jump=(n:number)=>{
    if(!Number.isInteger(n)||n<1||n>(pdf?.pageCount??sheetCount))return;
    setPanel(null);if(pdf)void changePdfPage(n);else void sheetAction("jump:"+n);
  };
  const paintThumb=useCallback((ctx:CanvasRenderingContext2D,items:CanvasElement[])=>{
    items.forEach(el=>drawElement(ctx,el,mediaRef.current));
  },[]);
  const styleSelection=(changes:Record<string,unknown>)=>{
    const before=elementsRef.current;
    const next=before.map((el,i)=>selectedIndexes.includes(i)?CanvasElementSchema.parse({...el,...changes}):el);
    pushUndo(before);installElements(next);void persist(next);
  };
  const renderTools=(ids:CanvasTool[])=>ids.map(id=>{
    const option=TOOL_OPTIONS.find(o=>o.tool===id)!;
    const label=id==="polygon" && sides!==3?"Polygon":option.label;
    const tip=label+(option.shortcut?" ("+option.shortcut+")":"");
    return <button key={id} className="square" aria-label={label} title={id==="nodes"?"Shift-click nodes, then drag":tip} aria-pressed={tool===id}
      onClick={()=>{if(id==="pen" && tool==="pen")setPanel(panel==="ink"?null:"ink");else setPanel(null);
        setTool(id);setExpanded(false);}}><Icon name={id}/></button>;
  });
  const toggle=(name:string)=>{setExpanded(false);setPanel(panel===name?null:name);
  };
  return (
    <section className="canvas-editor" aria-label="Canvas editor" onPaste={handlePaste}>
      <div className={"ribbon"+(expanded?" expanded":"")} role="toolbar" aria-label="Canvas tools">
        <div className="primary-row" onWheel={event=>{
          if(Math.abs(event.deltaY)>Math.abs(event.deltaX)){event.currentTarget.scrollLeft+=event.deltaY;event.preventDefault();}
        }}>
          {renderTools(["select","lasso","pan"])}<i/>
          {renderTools(["pen"])}
          {ink.pens.map((slot,i)=><button key={i} title={(slot.name||"Pen "+(i+1))+" · "+slot.width+" px · "+slot.opacity+"%"} aria-label={"Pen color "+(i+1)}
            className="swatch" aria-pressed={ink.active===i && tool==="pen"} onClick={()=>choosePen(i)}
            onDoubleClick={()=>setPanel("ink")}>
            <span style={{background:dark && slot.color==="#243747"?"#edf3fa":slot.color,opacity:Math.max(.35,slot.opacity/100)}}/></button>)}
          <button className="square" aria-label="Ink settings" aria-expanded={panel==="ink"} onClick={()=>toggle("ink")} title="Ink & width"><Icon name="settings"/></button>
          <i/>{renderTools(["highlighter","laser","eraser","split","bucket","text"])}
          <button className="square" title="Formula" aria-label="Formula" onClick={()=>{setPanel(null);openFormulaDialog();}}><Icon name="formula"/></button>
          <button className="square" title="Insert image" aria-label="Insert image" onClick={()=>imageInputRef.current?.click()}><Icon name="image"/></button>
          <input ref={imageInputRef} className="sr-only" type="file" accept="image/png,image/jpeg,image/gif,image/webp" aria-label="Choose image to insert" onChange={handleImageInput}/>
        </div>
        <div className="geometry-row" onWheel={event=>{
          if(Math.abs(event.deltaY)>Math.abs(event.deltaX)){event.currentTarget.scrollLeft+=event.deltaY;event.preventDefault();}
        }}>
          {renderTools(["line","arrow","rect","circle","ellipse","polygon"])}
          <select title="Polygon sides" aria-label="Drawing polygon sides" value={sides} onChange={e=>{setSides(+e.target.value);setTool("polygon");}}>
            {Array.from({length:14},(_,i)=><option key={i} value={i+3}>N {i+3}</option>)}
          </select>
          <i/>{renderTools(["ruler","angle","dimension-length","dimension-radius","measure","nodes","trim"])}<i/>
          <button title="Movable ruler and compass" aria-label="Instruments" onClick={()=>{setExpanded(false);setGuide(guide?null:{...screenToWorld({x:size.width*.35,y:size.height*.55},viewport),length:Math.min(160,size.width*.3)/viewport.zoom,angle:0,sweep:360,kind:"Compass",fixed:false});}}>∠</button>
          <button title="Graph" className="square" aria-label="Graph" onClick={()=>{setSeries("");setPointTable("");setEditGraph(null);setGraphError(null);setGraphDialogOpen(true);setPanel(null);}}><Icon name="graph"/></button>
          <button title="Calculator" aria-label="Calculator" aria-pressed={calculator} onClick={()=>{setCalculator(!calculator);setExpanded(false);}}>∑</button>
          <button title="Grid" className="square" aria-label="Grid" aria-pressed={grid} onClick={()=>{localStorage.setItem("workspace-grid",grid?"off":"on");setGrid(!grid);}}><Icon name="grid"/></button>
          <button aria-label="Snap 15°" title="Snap 15°" aria-pressed={snapAngles} onClick={()=>setSnapAngles(!snapAngles)}>15°</button>
          <button className="square" title="Snapping" aria-label="Snapping" aria-pressed={snapping} onClick={()=>{setSnapping(!snapping);localStorage.setItem("workspace-snapping",snapping?"off":"on");}}><Icon name="snap"/></button>
          <button title="Snap options" aria-label="Snap options" onClick={()=>toggle("snap")}>⌄</button>
        </div>
      </div>
      <div className="history-tools">
        <button className="square" aria-label="Undo" title="Undo (Ctrl+Z)" onClick={undo}><Icon name="undo"/></button>
        <button className="square" aria-label="Redo" title="Redo (Ctrl+Y)" onClick={redo}><Icon name="redo"/></button>
      </div>
      <button className="export-key" aria-label="Export" aria-expanded={panel==="export"} onClick={()=>toggle("export")}><Icon name="download"/><span>Export</span></button>
      <button className="toggle-toolbox" aria-label="All tools" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}><Icon name={expanded?"close":"settings"}/></button>
      <div className="mode-key">
        {pdf?<span>PDF</span>:<select aria-label="Canvas mode" value={mode??"infinite"} onChange={e=>void sheetAction(e.target.value)}>
          <option value="infinite">Infinite</option><option value="a4">A4 page</option>
        </select>}
      </div>
      {isExporting&&<div className="floating task-progress"><span role="status">{progress}</span><button onClick={()=>{abortExport.current=true;}}>Cancel export</button></div>}
      {panel==="export" && <div className="floating export-menu">
        <label>Pages<input placeholder="1-3" aria-label="Page range" value={range} onChange={e=>setRange(e.target.value)}/></label>
        <button onClick={()=>{setPanel(null);void exportPdf(false,"single");}}>Current page PDF</button>
        <button onClick={()=>{setPanel(null);void exportPdf(false,"range");}}>Export range</button>
        <button onClick={()=>{setPanel(null);void exportPdf(false,"split");}}>Split PDFs (ZIP)</button>
        <button disabled={hasPendingSave} onClick={async()=>{
          try{
            await saveQueueRef.current;if(pendingSaveRef.current)return;
            const a=document.createElement("a");a.href=URL.createObjectURL(await libraryBlob(false,noteId));
            a.download=(title||"Note")+".anote";a.click();setPanel(null);
            setTimeout(()=>URL.revokeObjectURL(a.href),30000);
          }catch{setError("Could not export this note. Check attachments.");}
        }}>Export this note</button>
        <button disabled={isExporting} onClick={()=>{setPanel(null);void exportPdf();}}>Export PDF</button>
        <button disabled={isExporting} onClick={()=>{setPanel(null);void exportPdf(true);}}>Export PNG</button>
      </div>}
      {panel==="ink" && <div className="floating ink-menu">
        <strong>Pen {ink.active+1} settings</strong>
        {inkWarning && <small role="alert">Pen changes are temporary. Storage unavailable.</small>}
        <input aria-label="Pen name" maxLength={24} value={pen.name} onChange={e=>updatePen({name:e.target.value})}/>
        <div className="ink-palette">{palette.map(hex=><button key={hex} aria-label={"Use "+hex} style={{background:hex}} aria-pressed={hex===color} onClick={()=>updatePen({color:hex})}/>)}</div>
        <select aria-label="Pen preset" value={[2,4,8,14].includes(strokeWidth)?strokeWidth:0} onChange={e=>{if(+e.target.value)updatePen({width:+e.target.value});}}>
          <option value="0">Custom</option><option value="2">Fine</option><option value="4">Regular</option><option value="8">Bold</option><option value="14">Marker</option>
        </select>
        <label>Ink <input type="color" aria-label="Ink color" value={color} onChange={e=>updatePen({color:e.target.value})}/></label>
        <label>{strokeWidth} px <input aria-label="Stroke width" type="range" min="1" max="24" value={strokeWidth} onChange={e=>updatePen({width:+e.target.value})}/></label>
        <label>Opacity {pen.opacity}% <input aria-label="Opacity" type="range" min="5" max="100" value={pen.opacity} onChange={e=>updatePen({opacity:+e.target.value})}/></label>
        <label>Eraser {ink.radius} px <input aria-label="Eraser radius" type="range" min="2" max="60" value={ink.radius} onChange={e=>setInk({...ink,radius:+e.target.value})}/></label>
        <label><input type="checkbox" checked={pen.pressure} onChange={()=>updatePen({pressure:!pen.pressure})}/>Stylus pressure</label>
        <label><input type="checkbox" checked={ink.penOnly} onChange={()=>setInk({...ink,penOnly:!ink.penOnly})}/>Pen only</label>
        <small>Pen only blocks finger ink. Mouse stays enabled. Pinch to zoom.</small>
        <small>Numpad 1–4 · [ ] or Alt + drag for width</small>
      </div>}
      {panel==="snap" && <div className="floating snap-menu"><strong>Snap options</strong>
        {Object.entries(snapOptions).map(([key,checked])=><label key={key}><input type="checkbox" checked={checked} onChange={()=>{
          const next={...snapOptions,[key]:!checked}; setSnapOptions(next);setSnapping(true);localStorage.setItem("workspace-snapping","on");
          localStorage.setItem("workspace-snaps",JSON.stringify(next));
        }}/>{key==="strokeEdges"?"Stroke edges":key}</label>)}</div>}
      {selectedIndexes.length>0 && <div className="selection-bar floating">
        <button onClick={()=>styleSelection({locked:!locked})}>{locked?"Unlock":"Lock"}</button>
        <button onClick={()=>{
          const before=elementsRef.current;
          const copies=selectedIndexes.map(i=>({...moveElement(structuredClone(before[i]),20,20),id:crypto.randomUUID(),locked:false}));
          replaceScene([...before,...copies]);setSelectedIndexes(copies.map((_,i)=>before.length+i));setTool("select");
        }}>Copy</button>
        {!locked && <>
        {selected && typeof selected.x1 === "number" && !selected.transform &&
          <button onClick={() => {
            const input = window.prompt("Endpoints: x1, y1, x2, y2",
              [selected.x1, selected.y1, selected.x2, selected.y2].join(", "));
            if (input === null) return;
            const values = input.split(",").map(v => v.trim() ? Number(v) : NaN);
            const [x1,y1,x2,y2] = values;
            if (values.length !== 4 || !values.every(Number.isFinite) || Math.hypot(x2-x1,y2-y1) < 1 ||
              Math.hypot(x2-x1,y2-y1) > 100000) return setError("Enter two distinct, valid endpoints.");
            const next = elementsRef.current.slice();
            next[selectedIndexes[0]] = CanvasElementSchema.parse({ ...selected, x1,y1,x2,y2 });
            pushUndo(elementsRef.current);
            installElements(next);
            void persist(next);
          }}>Edit endpoints</button>}
        {selected?.type === "polygon" && <select aria-label="Polygon sides" value={selected.sides} onChange={e => {
          const next = elementsRef.current.slice();
          next[selectedIndexes[0]] = {...selected, sides:Number(e.target.value)};
          pushUndo(elementsRef.current);
          installElements(next);
          void persist(next);
        }}>{Array.from({length:14}, (_,i) => <option key={i} value={i+3}>{i+3} sides</option>)}</select>}
        {selected?.type==="text" && <button onClick={()=>{
          setEditingText(selectedIndexes[0]);setTextAt({x:selected.x,y:selected.y});setTextValue(selected.text);
          setFontFace(String(selected.fontFace??"system-ui"));setFontSize(Number(selected.fontSize??18));
          setTextStyle(selected.textStyle??"plain");setCheckedLines(selected.checkedLines??[]);setNoteLink(selected.noteLink);setUrl(String(selected.url??""));setTextWidth(Number(selected.textWidth??0));
        }}>Edit text</button>}
        {selectedFormulaIndex !== null &&
          <button type="button" onClick={() => openFormulaDialog(selectedFormulaIndex)}>Edit formula</button>}
        {selected?.type === "graph" && <button onClick={() => {
          setSeries(String(selected.series??""));setPointTable(String(selected.pointTable??""));
          setEditGraph(selectedIndexes[0]);
          setShowTable(Boolean(selected.samples?.length));
          setGraphType(selected.graphType);
          setGraphExpression(String(selected.expression ?? ""));
          setGraphSecondExpression(String(selected.secondExpression ?? ""));
          setGraphDomainMin(String(selected.domainMin));
          setGraphDomainMax(String(selected.domainMax));
          setGraphYMin(String(selected.yMin));
          setGraphYMax(String(selected.yMax));
          setGraphError(null);
          setGraphDialogOpen(true);
        }}>Edit graph</button>}
        {selected && ["ruler", "dimension-length", "dimension-radius"].includes(selected.type) &&
          <button onClick={() => {
            const input = window.prompt("Known length of selected measurement in millimetres");
            if (input === null) return;
            const mm = Number(input);
            const distance = Math.hypot(Number(selected.x2) - Number(selected.x1), Number(selected.y2) - Number(selected.y1));
            if (!(mm > 0 && mm <= 100000 && distance > 0)) return setError("Enter a length from 0 to 100000 mm, excluding zero.");
            const before = elementsRef.current;
            const next = before.map(el => ["ruler", "dimension-length", "dimension-radius"].includes(el.type)
              ? CanvasElementSchema.parse({ ...el, mmScale: mm / distance }) : el);
            pushUndo(before);
            installElements(next);
            void persist(next);
          }}>Calibrate page</button>}
        {selectedIndexes.length > 0 && <>
          <span className="canvas-toolbar-divider" />
          <button type="button" aria-label="Rotate selection counterclockwise" onClick={()=>transformSelection([0,-1,1,0])}>Rotate −90°</button>
          <button type="button" aria-label="Rotate selection 90 degrees"
            onClick={() => transformSelection([0, 1, -1, 0])}>Rotate 90°</button>
          <button type="button" aria-label="Flip selection horizontally"
            onClick={() => transformSelection([-1, 0, 0, 1])}>Flip H</button>
          <button type="button" aria-label="Flip selection vertically"
            onClick={() => transformSelection([1, 0, 0, -1])}>Flip V</button>
        </>}
        <button onClick={()=>transformSelection(turn(-Math.PI/12))}>−15°</button>
        <button onClick={()=>transformSelection(turn(Math.PI/12))}>+15°</button>
        <button onClick={()=>styleSelection({dash:!selected?.dash})}>{selected?.dash?"Solid":"Dash"}</button>
        {selected?.dash===true&&<button onClick={()=>{
          const input=prompt("Dash length, gap",[selected.dashLength||10,selected.dashGap||6].join(", "));
          if(!input)return;
          const vals=input.split(",").map(Number);
          if(vals.length===2&&vals.every(n=>n>=1&&n<=500))styleSelection({dashLength:vals[0],dashGap:vals[1]});
          else setError("Use two values between 1 and 500.");
        }}>Dash spacing</button>}
        <button onClick={()=>styleSelection({color})}>Apply ink</button>
        {["Bring to front","Send to back"].map((label,i)=><button key={label} onClick={()=>{
          const before=elementsRef.current,chosen=before.filter((_,k)=>selectedIndexes.includes(k)),rest=before.filter((_,k)=>!selectedIndexes.includes(k));
          replaceScene(i?[...chosen,...rest]:[...rest,...chosen]);
          setSelectedIndexes(chosen.map((_,k)=>i?k:k+rest.length));
        }}>{label}</button>)}
        {selected && ["rect","circle","ellipse","polygon"].includes(selected.type)&&<>
          <button onClick={()=>styleSelection({fillColor:color,hatch:false})}>Fill boundary</button>
          <button onClick={()=>styleSelection({fillColor:color,hatch:true})}>Hatch</button>
          <button onClick={()=>styleSelection({fillColor:undefined,hatch:false})}>Clear fill</button>
        </>}
        {selected?.type==="arrow"&&<select aria-label="Arrowheads" value={String(selected.heads||"end")} onChange={e=>styleSelection({heads:e.target.value})}><option value="end">End</option><option value="both">Both</option><option value="middle">Middle</option></select>}
        </>}
      </div>}
      <div className="page-dock floating">
        <button aria-label={pdf?"Previous PDF page":"Previous page"} disabled={pageNumber<=1}
          onClick={()=>pdf?void changePdfPage(pageNumber-1):void sheetAction("previous")}>‹</button>
        <button aria-label="Page settings" onClick={()=>toggle("page")}>Page {pageNumber} / {pdf?.pageCount??sheetCount}</button>
        <button aria-label={pdf?"Next PDF page":"Next page"} disabled={pageNumber>=(pdf?.pageCount??sheetCount)}
          onClick={()=>pdf?void changePdfPage(pageNumber+1):void sheetAction("next")}>›</button>
        {!pdf && <button title="Add page" aria-label="Add page" disabled={sheetCount>=500} onClick={()=>void sheetAction("add")}><Icon name="plus"/></button>}
      </div>
      {panel==="page" && <div className="floating page-menu">
        <button onClick={()=>{setPanel(null);setOcrOpen(true);}}>Read text with local OCR</button>
        <form onSubmit={e=>{e.preventDefault();jump(Number(new FormData(e.currentTarget).get("number")));}}>
          <label>Go to page<input name="number" type="number" min={1} max={pdf?.pageCount??sheetCount} required defaultValue={pageNumber}/></label><button>Go</button>
        </form>
        <button onClick={()=>{
          const zoom=Math.max(.05,Math.min(4,(size.width-24)/(pdfBackground?.width??pageWidth)));
          setViewport({zoom,panX:12,panY:12});setPanel(null);
        }}>Fit width</button>
        <PageBrowser noteId={noteId} page={pageNumber} count={pdf?.pageCount??sheetCount} sheets={sheets} pdf={pdf} jump={jump} paint={paintThumb}/>
        {!pdf&&<>
          <strong>Paper</strong>
          <select className="mini-mode" aria-label="Paper size" value={mode??"infinite"} onChange={e=>void sheetAction(e.target.value)}>
            <option value="infinite">Infinite</option><option value="a4">A4 page</option>
          </select>
          <select aria-label="Page template" value={paper} onChange={e=>void sheetAction(e.target.value)}>
            <option value="dots">Dots</option><option value="blank">Blank</option><option value="lined">Lined</option><option value="grid">Grid</option>
          </select>
          <button disabled={pageNumber<=1} onClick={()=>void sheetAction("left")}>Move earlier</button>
          <button disabled={pageNumber>=sheetCount} onClick={()=>void sheetAction("right")}>Move later</button>
          <LayoutForm sheet={currentSheet} mode={mode} hasDeleted={hasDeleted} action={sheetAction}/>
        </>}
      </div>}
      <div className="zoom-dock floating">
        <button type="button" aria-label="Zoom out" onClick={() => resizeViewport(1 / 1.2)}>−</button>
        <span className="zoom-readout" aria-label="Zoom level">{Math.round(viewport.zoom * 100)}%</span>
        <button type="button" aria-label="Zoom in" onClick={() => resizeViewport(1.2)}>+</button>
        <button type="button" onClick={() => setViewport({ zoom: 1, panX: 0, panY: 0 })} aria-label="Reset view">Reset</button>
      </div>
      {tool==="measure" && <small className="tool-advice">{["Click the vertex","Choose the first ray","Choose the second ray"][anglePoints.length]}</small>}
      {pdfError && <div className="error-banner" role="alert">{pdfError}</div>}
      {renderError && <div className="error-banner" role="alert">{renderError} <button onClick={()=>retryMedia(n=>n+1)}>Retry</button></div>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      {error&&hasPendingSave&&<button className="rescue-note" onClick={async()=>{
        try{
          const blob=await libraryBlob(false,noteId,{page:pageNumber,elements:elementsRef.current});
          const link=document.createElement("a");link.href=URL.createObjectURL(blob);link.download="Scribble-recovery.anote";link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        }catch{setError("Recovery export failed. Keep this tab open and retry.");}
      }}>Download recovery copy</button>}
      {error && hasPendingSave && (
        <button className="secondary-button retry-save-button" type="button"
          onClick={() => {
            const pending = pendingSaveRef.current;
            if (pending) void persist(pending);
          }}>
          Retry save / sync
        </button>
      )}
      <canvas
        ref={canvasRef}
        className={`note-canvas tool-${tool}`}
        aria-label="Editable note canvas"
        tabIndex={0}
        onDoubleClick={e=>{
          const r=e.currentTarget.getBoundingClientRect();
          const p=screenToWorld({x:e.clientX-r.left,y:e.clientY-r.top},viewport);
          for(let i=elements.length-1;i>=0;i--){
            const item=elements[i];
            if(!item.locked&&item.type==="formula" && pointHitsElement(item,p,10/viewport.zoom)){openFormulaDialog(i);break;}
          }
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel} onLostPointerCapture={handlePointerCancel}
        onWheel={handleWheel}
      />
      <canvas aria-hidden="true" hidden ref={inkLayer} className="live-ink"/>
      {guide && <div className="floating instruments">
        <select aria-label="Instrument" disabled={guide.fixed} value={guide.kind} onChange={e=>setGuide({...guide,kind:e.target.value})}><option>Compass</option><option>Ruler</option></select>
        {(["length","angle","sweep"] as const).map(k=>k==="sweep"&&guide.kind==="Ruler"?null:<label key={k}>{k}<input type="number" disabled={guide.fixed} value={+guide[k].toFixed(2)} onChange={e=>setGuide({...guide,[k]:Math.min(k==="length"?5000:360,Math.max(k==="angle"?-360:1,+e.target.value))})}/></label>)}
        <button onClick={()=>setGuide({...guide,fixed:!guide.fixed})}>{guide.fixed?"Release":"Fix"}</button>
        <button onClick={()=>{
          const a=guide.angle*Math.PI/180;
          commitElement({type:guide.kind==="Compass"?"circle":"line",x1:guide.x,y1:guide.y,x2:guide.x+guide.length*Math.cos(a),y2:guide.y+guide.length*Math.sin(a),startAngle:guide.angle,sweep:guide.sweep,color,width:strokeWidth});
        }}>{guide.kind==="Compass"?guide.sweep===360?"Draw circle":"Draw arc":"Draw line"}</button>
        <button aria-label="Close instruments" onClick={()=>setGuide(null)}>×</button>
      </div>}
      {ocrOpen&&<OcrPanel capture={()=>canvasRef.current} close={()=>setOcrOpen(false)} insert={text=>commitElement({type:"text",...screenToWorld({x:40,y:80},viewport),text,color,textWidth:480})}/>}
      {calculator && <Calculator close={()=>setCalculator(false)} insert={text=>{commitElement({type:"text",...screenToWorld({x:size.width/3,y:size.height/2},viewport),text,color});setCalculator(false);}}/>}
      {textAt && <div className="dialog-backdrop"><section role="dialog" aria-modal="true" aria-label="Add text" className="library-dialog canvas-authoring-dialog">
        <form onSubmit={e=>{e.preventDefault();if(!textValue.trim())return;
          const old=editingText===null?undefined:elementsRef.current[editingText];
          const item=CanvasElementSchema.parse({...old,type:"text",...textAt,text:textValue,color:old?.color??color,fontSize,fontFace,url,textWidth,textStyle,checkedLines,noteLink});
          if(editingText===null)commitElement(item);
          else replaceScene(elementsRef.current.map((el,i)=>i===editingText?item:el));
          setTextAt(null);}}>
          <label>Link to note<select value={noteLink?.id??""} onChange={e=>setNoteLink(e.target.value?{id:e.target.value,page:1,uid:linkNotes.find(n=>n.id===e.target.value)?.document.sheets?.[0]?.uid}:undefined)}><option value="">None</option>{linkNotes.map(n=><option key={n.id} value={n.id}>{n.title}</option>)}</select></label>
          {noteLink&&<label>Linked page<input type="number" min="1" max={linkNotes.find(n=>n.id===noteLink.id)?.document.pdf?.pageCount??linkNotes.find(n=>n.id===noteLink.id)?.document.sheets?.length??1} value={noteLink.page} onChange={e=>setNoteLink({...noteLink,page:Number(e.target.value),uid:linkNotes.find(n=>n.id===noteLink.id)?.document.sheets?.[Number(e.target.value)-1]?.uid})}/></label>}
          <label>Paragraph style<select value={textStyle} onChange={e=>{setTextStyle(e.target.value as TextStyle);if(!textWidth)setTextWidth(480);}}>
            {["plain","heading","bullet","numbered","checklist"].map(s=><option key={s}>{s}</option>)}</select></label>
          {textStyle==="checklist" && textValue.split("\n").map((line,i)=><label key={i}><input type="checkbox" checked={checkedLines.includes(i)} onChange={e=>setCheckedLines(e.target.checked?[...checkedLines,i]:checkedLines.filter(n=>n!==i))}/>{line}</label>)}
          <label>Font<select value={fontFace} onChange={e=>setFontFace(e.target.value)}>{["system-ui","Nirmala UI","Noto Sans Bengali","serif","monospace"].map(f=><option key={f}>{f}</option>)}</select></label>
          <label>Size<input type="number" min="6" max="240" value={fontSize} onChange={e=>setFontSize(+e.target.value)}/></label>
          <label>Text width (0 auto)<input type="number" min="0" max="4000" value={textWidth} onChange={e=>setTextWidth(+e.target.value)}/></label>
          <label>PDF link<input type="url" pattern="https?://.+" maxLength={1500} value={url} onChange={e=>setUrl(e.target.value)}/></label>
          <label>Canvas text<textarea autoFocus required rows={4} maxLength={100000} value={textValue}
            onKeyDown={e=>{if(e.key==="Escape")setTextAt(null);}} onChange={e=>setTextValue(e.target.value)}/></label>
          <div className="dialog-actions"><button type="button" className="secondary-button" onClick={()=>setTextAt(null)}>Cancel</button>
          <button type="submit" className="primary-button">{editingText===null?"Insert text":"Save text"}</button></div>
        </form></section></div>}
      {formulaDialogOpen && (
        <div className="dialog-backdrop">
          <section className="library-dialog canvas-authoring-dialog" role="dialog" aria-modal="true"
            aria-labelledby="formula-dialog-title">
            <h2 id="formula-dialog-title">{formulaEditIndex === null ? "Insert formula" : "Edit formula"}</h2>
            <form onSubmit={event => void handleFormulaSubmit(event)}>
              <label>LaTeX
                <textarea autoFocus rows={5} maxLength={2000} required value={formulaSource}
                  placeholder="e.g. \frac{-b \pm \sqrt{b^2-4ac}}{2a}"
                  onChange={event => setFormulaSource(event.target.value)} />
              </label>
              {preview && formulaSource.trim() && <img className="formula-preview" alt="Formula preview" src={preview}/>}
              {formulaError && <p className="authoring-error" role="alert">{formulaError}</p>}
              <div className="dialog-actions">
                <button type="button" className="secondary-button" onClick={() => setFormulaDialogOpen(false)}>Cancel</button>
                <button type="submit" className="primary-button">Render formula</button>
              </div>
            </form>
          </section>
        </div>
      )}
      {graphDialogOpen && (
        <div className="dialog-backdrop">
          <section className="library-dialog canvas-authoring-dialog" role="dialog" aria-modal="true"
            aria-labelledby="graph-dialog-title">
            <h2 id="graph-dialog-title">{editGraph === null ? "Create graph" : "Edit graph"}</h2>
            <form onChange={()=>{if(previewGraph.current)previewGraph.current.hidden=true;}} onSubmit={handleGraphSubmit}>
              <label>Graph type
                <select value={graphType} onChange={event => {
                  const value = event.target.value;
                  if (value === "cartesian" || value === "parametric" || value === "polar") setGraphType(value);
                }}>
                  <option value="cartesian">Cartesian (y = f(x))</option>
                  <option value="parametric">Parametric (x(t), y(t))</option>
                  <option value="polar">Polar (r = f(theta))</option>
                </select>
              </label>
              <label>{graphType === "cartesian" ? "y = f(x)"
                : graphType === "parametric" ? "x(t) =" : "r(theta) ="}
                <input required maxLength={200} value={graphExpression}
                  onChange={event => setGraphExpression(event.target.value)} />
              </label>
              {graphType === "parametric" && <label>y(t) =
                <input required maxLength={200} value={graphSecondExpression}
                  onChange={event => setGraphSecondExpression(event.target.value)} />
              </label>}
              <fieldset className="graph-range-fields">
                <legend>{graphType === "cartesian" ? "x range" : graphType === "polar" ? "theta range" : "t range"}</legend>
                <label>Minimum<input type="number" step="any" value={graphDomainMin}
                  onChange={event => setGraphDomainMin(event.target.value)} /></label>
                <label>Maximum<input type="number" step="any" value={graphDomainMax}
                  onChange={event => setGraphDomainMax(event.target.value)} /></label>
              </fieldset>
              <fieldset className="graph-range-fields">
                <legend>y range</legend>
                <label>Minimum<input type="number" step="any" value={graphYMin}
                  onChange={event => setGraphYMin(event.target.value)} /></label>
                <label>Maximum<input type="number" step="any" value={graphYMax}
                  onChange={event => setGraphYMax(event.target.value)} /></label>
              </fieldset>
              <label><input type="checkbox" checked={showTable} onChange={e => setShowTable(e.target.checked)} />Show value table</label>
              <label>Extra curves · one per line<textarea aria-label="Extra curves" placeholder="x^2+y^2=9" rows={2} maxLength={1200} value={series} onChange={e=>setSeries(e.target.value)}/></label>
          <label>Point table · x,y<textarea aria-label="Point table" placeholder="1,2; 3,4" rows={2} maxLength={4000} value={pointTable} onChange={e=>setPointTable(e.target.value)}/></label>
          <canvas ref={previewGraph} hidden aria-label="Graph preview" style={{width:"100%",height:"auto"}}/>
              {graphError && <p className="authoring-error" role="alert">{graphError}</p>}
              <div className="dialog-actions">
                <button type="button" className="secondary-button" onClick={() => setGraphDialogOpen(false)}>Cancel</button>
                <button type="submit" className="primary-button">{editGraph === null ? "Create graph" : "Save graph"}</button>
                <button type="submit" value="preview" className="secondary-button">Preview graph</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </section>
  );
}
