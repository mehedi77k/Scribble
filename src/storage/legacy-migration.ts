import {forStorage,toBlob} from "./media";
import { libraryDb } from "./library-db";
import {
  LegacyNoteSchema,
  type AssetRecord,
  type CanvasElement,
  type LegacyNoteDocument,
  type NoteRecord,
  type PageRecord,
  type ObjectRecord,
} from "../domain/models";

const STORAGE_KEY = "scribble-workspace-v1";
const LEGACY_STORAGE_KEY = "goat-note-workspace-v1";
const LEGACY_MEDIA_DB = "scribble-media";
const LEGACY_MEDIA_STORE = "assets";

export interface MigrationResult {
  notesImported: number;
  notesUpdated: number;
  assetsImported: number;
}

function collectMediaIds(note: LegacyNoteDocument): Set<string> {
  const ids = new Set<string>();
  if (note.pdf?.mediaId) ids.add(note.pdf.mediaId);
  const collect = (elements: CanvasElement[]) => elements.forEach(element => {
    if (element.type === "image") ids.add(element.mediaId);
  });
  collect(note.elements);
  Object.values(note.pdfPages ?? {}).forEach(collect);
  for(const sheet of [...(note.sheets??[]),...(note.removedPage?[note.removedPage.sheet]:[])]){
    collect(sheet.elements);if(sheet.template)ids.add(sheet.template);
  }
  return ids;
}

function readLegacyMedia(mediaId: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(LEGACY_MEDIA_DB);
    request.onerror = () => reject(request.error ?? new Error("Could not open legacy media storage."));
    request.onsuccess = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(LEGACY_MEDIA_STORE)) {
        database.close();
        reject(new Error(`Legacy media attachment ${mediaId} is missing.`));
        return;
      }
      const transaction = database.transaction(LEGACY_MEDIA_STORE, "readonly");
      const assetRequest = transaction.objectStore(LEGACY_MEDIA_STORE).get(mediaId);
      assetRequest.onsuccess = () => {
        database.close();
        const blob = assetRequest.result?toBlob(assetRequest.result):null;
        if (!blob || typeof blob.arrayBuffer !== "function" ||
            typeof blob.type !== "string" || typeof blob.size !== "number") {
          reject(new Error(`Legacy media attachment ${mediaId} is missing or invalid.`));
          return;
        }
        resolve(blob as Blob);
      };
      assetRequest.onerror = () => {
        database.close();
        reject(assetRequest.error ?? new Error(`Could not read legacy media attachment ${mediaId}.`));
      };
      transaction.onabort = () => {
        database.close();
        reject(transaction.error ?? new Error(`Could not read legacy media attachment ${mediaId}.`));
      };
    };
  });
}

function makeNoteRecord(
  document: LegacyNoteDocument,
  previous?: NoteRecord,
): NoteRecord {
  const updatedAt = document.updatedAt;
  return {
    id: document.id,
    title: document.title || "Untitled note",
    createdAt: previous?.createdAt ?? document.createdAt ?? updatedAt,
    updatedAt,
    folderId: previous?.folderId ?? document.folderId ?? null,
    favorite: previous?.favorite ?? document.favorite ?? false,
    tags: previous?.tags ?? document.tags ?? [],
    trashedAt: previous?.trashedAt ?? document.trashedAt ?? null,
    sourceUpdatedAt: updatedAt,
    document,
  };
}

export function pageProjections(note: NoteRecord): { pages: PageRecord[]; objects: ObjectRecord[] } {
  const source = note.document;
  const pageNumbers = source.pdf
    ? [...new Set([
        ...Object.keys(source.pdfPages ?? {}).map(Number).filter(Number.isInteger),
        source.pdf.currentPage,
      ])].sort((a, b) => a - b)
    : source.sheets?.map((_, i) => i + 1) ?? [1];
  const pages: PageRecord[] = [];
  const objects: ObjectRecord[] = [];

  for (const pageNumber of pageNumbers) {
    const elements = source.pdf
      ? (pageNumber === source.pdf.currentPage ? source.elements : source.pdfPages?.[pageNumber] ?? [])
      : pageNumber === (source.sheetNumber ?? 1) ? source.elements : source.sheets?.[pageNumber - 1]?.elements ?? [];
    const pageId = `${source.id}:${pageNumber}`;
    const size = source.pdf?.pageSizes?.[pageNumber - 1];
    pages.push({
      id: pageId,
      noteId: source.id,
      pageNumber,
      elements,
      backgroundMediaId: source.pdf?.mediaId ?? null,
      width: size?.width ?? null,
      height: size?.height ?? null,
    });
    elements.forEach((element, index) => objects.push({
      id: `${pageId}:${index}`,
      noteId: source.id,
      pageId,
      index,
      type: element.type,
      element,
    }));
  }
  return { pages, objects };
}

export async function migrateLegacyWorkspace(): Promise<MigrationResult> {
  const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY);
  if (!raw) return { notesImported: 0, notesUpdated: 0, assetsImported: 0 };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error("Legacy notes could not be parsed; the original browser data was left unchanged.", { cause: error });
  }
  if (!Array.isArray(parsed)) {
    throw new Error("Legacy note storage has an invalid shape; the original browser data was left unchanged.");
  }
  // Only an explicit removal in the legacy editor can move an existing note to Trash.
  const liveIds = new Set(parsed.map(row => row?.id));
  const removals = Object.keys(localStorage).filter(key => key.startsWith("scribble-removed:"));
  if (removals.length) {
    await libraryDb.transaction("rw", libraryDb.notes, async () => {
      for (const key of removals) {
        const id = key.slice("scribble-removed:".length);
        const removedAt = Number(localStorage.getItem(key));
        const note = await libraryDb.notes.get(id);
        if (!liveIds.has(id) && note && !note.sessionId && !note.trashedAt && removedAt >= note.updatedAt) {
          await libraryDb.notes.update(id, { trashedAt: removedAt, updatedAt: removedAt,
            document: { ...note.document, trashedAt: removedAt, updatedAt: removedAt } });
        }
      }
    });
    removals.forEach(key => localStorage.removeItem(key));
  }
  if (!parsed.length) return { notesImported: 0, notesUpdated: 0, assetsImported: 0 };

  // Older builds mirrored temporary notes without their session IDs. Never
  // import those mirrors as permanent notes or revive a deleted note.
  const existing = await libraryDb.notes.bulkGet(parsed.map(row => typeof row?.id === "string" ? row.id : ""));
  const deleted = await libraryDb.meta.bulkGet(parsed.map(row => "deleted:" + row?.id));
  const notes = parsed.filter((_, i) => !existing[i]?.sessionId && !deleted[i]).map((entry, index) => {
    const result = LegacyNoteSchema.safeParse(entry);
    if (!result.success) {
      throw new Error(`Legacy note ${index + 1} is invalid; the original browser data was left unchanged.`);
    }
    return result.data;
  });

  const previousNotes = await libraryDb.notes.bulkGet(notes.map(note => note.id));
  const records = notes.map((note, index) => makeNoteRecord(note, previousNotes[index]));
  const changedRecords = records.filter((record, index) =>
    !previousNotes[index] || (!previousNotes[index]?.trashedAt && record.sourceUpdatedAt > previousNotes[index]!.sourceUpdatedAt),
  );

  const referencedMedia = new Set(changedRecords.flatMap(record => [...collectMediaIds(record.document)]));
  const assetRecords: AssetRecord[] = [];
  for (const mediaId of referencedMedia) {
    if (await libraryDb.assets.get(mediaId)) continue;
    const blob = await readLegacyMedia(mediaId);
    assetRecords.push({
      id: mediaId,
      blob:await forStorage(blob),
      mediaType: blob.type || "application/octet-stream",
      createdAt: Date.now(),
    });
  }

  const pageRows: PageRecord[] = [];
  const objectRows: ObjectRecord[] = [];
  changedRecords.forEach(record => {
    const projections = pageProjections(record);
    pageRows.push(...projections.pages);
    objectRows.push(...projections.objects);
  });

  const importedIds = changedRecords.map(record => record.id);
  await libraryDb.transaction(
    "rw",
    [libraryDb.notes,
    libraryDb.pages,
    libraryDb.objects,
    libraryDb.assets,
    libraryDb.assetLinks,
    libraryDb.meta],
    async () => {
      for (const record of changedRecords) {
        const current = await libraryDb.notes.get(record.id);
        if (await libraryDb.meta.get("deleted:" + record.id) || current?.sessionId || current?.trashedAt || (current && current.sourceUpdatedAt > record.sourceUpdatedAt)) {
          throw new Error("Library changed during import. Reload to refresh.");
        }
      }
      await libraryDb.notes.bulkPut(changedRecords);
      if (importedIds.length) {
        await libraryDb.pages.where("noteId").anyOf(importedIds).delete();
        await libraryDb.objects.where("noteId").anyOf(importedIds).delete();
      }
      await libraryDb.pages.bulkPut(pageRows);
      await libraryDb.objects.bulkPut(objectRows);
      await libraryDb.assets.bulkPut(assetRecords);
      for (const note of changedRecords) {
        await libraryDb.assetLinks.filter(link => link.ownerId === note.id).delete();
        for (const assetId of collectMediaIds(note.document)) {
          await libraryDb.assetLinks.put({ ownerType: "note", ownerId: note.id, assetId });
        }
      }
    },
  );

  return {
    notesImported: changedRecords.filter(record => !previousNotes[notes.findIndex(note => note.id === record.id)]).length,
    notesUpdated: changedRecords.filter(record => previousNotes[notes.findIndex(note => note.id === record.id)]).length,
    assetsImported: assetRecords.length,
  };
}

