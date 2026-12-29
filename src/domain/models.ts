import { z } from "zod";

const finite = z.number().finite();
const pointSchema = z.object({ x: finite, y: finite }).passthrough();
const transformSchema = z
  .tuple([finite, finite, finite, finite])
  .refine(([a, b, c, d]) =>
    Math.abs(Math.abs(a * d - b * c) - 1) <= 1e-8 &&
    Math.abs(a * a + b * b - 1) <= 1e-8 &&
    Math.abs(c * c + d * d - 1) <= 1e-8 &&
    Math.abs(a * c + b * d) <= 1e-8,
  );

const style = {
  color: z.string().optional(),
  fillColor: z.string().optional(),
  width: finite.positive().optional(),
  alpha: finite.min(0).max(1).optional(),
  transform: transformSchema.optional(),
};

const boxStyle = {
  color: z.string().optional(),
  fillColor: z.string().optional(),
  alpha: finite.min(0).max(1).optional(),
  transform: transformSchema.optional(),
};

const strokeSchema = z.object({
  type: z.literal("stroke"),
  points: z.array(pointSchema).min(1),
  ...style,
}).passthrough();

const segmentSchema = z.object({
  type: z.enum(["line", "arrow", "rect", "ellipse", "ruler", "circle"]),
  x1: finite,
  y1: finite,
  x2: finite,
  y2: finite,
  ...style,
}).passthrough();

const polygonSchema = z.object({
  type: z.literal("polygon"),
  x: finite,
  y: finite,
  radius: finite.positive(),
  rotation: finite,
  sides: z.number().int().min(3).max(16),
  ...style,
}).passthrough();

const angleSchema = z.object({
  type: z.literal("angle"),
  x: finite,
  y: finite,
  radius: finite.positive(),
  angle: finite,
  ...style,
}).passthrough();

const dimensionAngleSchema = z.object({
  type: z.literal("dimension-angle"),
  x: finite,
  y: finite,
  radius: finite.positive().max(10000),
  ray1Angle: finite,
  ray2Angle: finite,
  ...style,
}).passthrough();

const dimensionLineSchema = z.object({
  type: z.enum(["dimension-length", "dimension-radius"]),
  x1: finite,
  y1: finite,
  x2: finite,
  y2: finite,
  ...style,
}).passthrough().refine(element =>
  Math.hypot(element.x2 - element.x1, element.y2 - element.y1) > 0,
);

const textSchema = z.object({
  type: z.literal("text"),
  x: finite,
  y: finite,
  text: z.string(),
  textStyle: z.enum(["plain","heading","bullet","numbered","checklist"]).optional(),
  checkedLines: z.array(z.number().int().nonnegative()).optional(),
  noteLink: z.object({id:z.string(),page:z.number().int().positive(),uid:z.string().optional()}).optional(),
  ...style,
}).passthrough();

const imageSchema = z.object({
  type: z.literal("image"),
  mediaId: z.string().min(1),
  x: finite,
  y: finite,
  width: finite.positive(),
  height: finite.positive(),
  ...boxStyle,
}).passthrough();

const formulaSchema = z.object({
  type: z.literal("formula"),
  latex: z.string().max(2000),
  x: finite,
  y: finite,
  width: finite.positive(),
  height: finite.positive(),
  ...boxStyle,
}).passthrough();

const graphSchema = z.object({
  type: z.literal("graph"),
  curves:z.array(z.array(z.tuple([pointSchema,pointSchema])).max(4000)).max(6).optional(),
  markers:z.array(pointSchema).max(200).optional(),
  graphType: z.enum(["cartesian", "parametric", "polar"]),
  x: finite,
  y: finite,
  width: finite.positive(),
  height: finite.positive(),
  domainMin: finite,
  domainMax: finite,
  yMin: finite,
  yMax: finite,
  paths: z.array(z.array(pointSchema).max(1000)).max(501),
  samples: z.array(z.object({
    variable: finite,
    x: finite,
    y: finite,
  }).passthrough()).max(21).optional(),
  color: z.string().optional(),
  widthLine: finite.positive().optional(),
  transform: transformSchema.optional(),
}).passthrough().refine(element =>
  element.domainMin < element.domainMax &&
  element.yMin < element.yMax &&
  element.paths.reduce((count, path) => count + path.length, 0) <= 501,
);

export const CanvasElementSchema = z.union([
  strokeSchema,
  segmentSchema,
  polygonSchema,
  angleSchema,
  dimensionAngleSchema,
  dimensionLineSchema,
  textSchema,
  imageSchema,
  formulaSchema,
  graphSchema,
]);

export const PdfSchema = z.object({
  mediaId: z.string().min(1),
  pageCount: z.number().int().min(1).max(2000),
  currentPage: z.number().int().min(1).max(2000),
  scales:z.record(z.string(),finite.positive()).optional(),
  pageSizes: z.array(z.object({
    width: finite.positive(),
    height: finite.positive(),
  }).passthrough()).optional(),
}).passthrough().refine(pdf => pdf.currentPage <= pdf.pageCount);

export const sheetSchema=z.object({
  uid:z.string().optional(),
  mmScale:finite.positive().optional(),
  paper:z.enum(["dots","blank","lined","grid"]),
  format:z.enum(["infinite","a4","landscape","letter","wide","slide","custom"]).optional(),
  width:finite.min(96).max(4096).optional(),height:finite.min(96).max(4096).optional(),
  tone:z.enum(["auto","white","dark"]).optional(),
  template:z.string().min(1).optional(),repeat:z.boolean().optional(),
  elements:z.array(CanvasElementSchema).max(10000)
});
export type Sheet=z.infer<typeof sheetSchema>;
export const LegacyNoteSchema = z.object({
  id: z.string().min(1),
  title: z.string().max(60),
  updatedAt: finite,
  createdAt: finite.optional(),
  mode: z.enum(["infinite", "a4"]).optional(),
  elements: z.array(CanvasElementSchema).max(10000),
  pdf: PdfSchema.optional(),
  mmScale:finite.positive().optional(),
  sheets:z.array(sheetSchema).min(1).max(500).optional(),
  removedPage:z.object({position:z.number().int().min(0).max(499),sheet:sheetSchema}).optional(),
  sheetNumber: z.number().int().positive().optional(),
  pdfPages: z.record(z.string(), z.array(CanvasElementSchema).max(10000)).optional(),
  folderId: z.string().nullable().optional(),
  favorite: z.boolean().optional(),
  tags: z.array(z.string().max(40)).max(30).optional(),
  trashedAt: finite.optional(),
}).passthrough().refine(note => (!note.pdfPages || Boolean(note.pdf)) && (!note.sheets || (!note.pdf && (note.sheetNumber ?? 1) <= note.sheets.length)));

export type CanvasElement = z.infer<typeof CanvasElementSchema>;
export type LegacyNoteDocument = z.infer<typeof LegacyNoteSchema>;

export interface NoteRecord {
  id: string;
  sessionId?: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  folderId: string | null;
  favorite: boolean;
  tags: string[];
  trashedAt: number | null;
  sourceUpdatedAt: number;
  document: LegacyNoteDocument;
}

export interface FolderRecord {
  id: string;
  sessionId?: string;
  name: string;
  parentId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface PageRecord {
  id: string;
  noteId: string;
  pageNumber: number;
  elements: CanvasElement[];
  backgroundMediaId: string | null;
  width: number | null;
  height: number | null;
}

export interface ObjectRecord {
  id: string;
  noteId: string;
  pageId: string;
  index: number;
  type: string;
  element: CanvasElement;
}

export interface AssetRecord {
  id: string;
  sessionId?: string;
  blob: Blob | ArrayBuffer;
  mediaType: string;
  createdAt: number;
}

export interface AssetLinkRecord {
  ownerType: "note";
  ownerId: string;
  assetId: string;
}

export interface KeyedRecord {
  key: string;
  value: unknown;
}

export interface SnapshotRecord {
  sessionId?: string;
  name?: string;
  bundle?: string;
  id: string;
  createdAt: number;
  noteId: string;
  document: LegacyNoteDocument;
}

