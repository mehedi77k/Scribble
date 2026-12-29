import Dexie from "dexie";
import {forStorage,toBlob} from "./media";
import { pageProjections } from "./legacy-migration";
import { libraryDb } from "./library-db";
import { expireSessions, getActiveSessionId, isVisible, refreshSession } from "./session";
export { getActiveSessionId, initializeSession, markSessionClosed } from "./session";
import {
  CanvasElementSchema,
  LegacyNoteSchema,
  type AssetRecord,
  type CanvasElement,
  type FolderRecord,
  type NoteRecord,
  type ObjectRecord,
  type PageRecord,
} from "../domain/models";

export interface NoteMetadataUpdate {
  title?: string;
  tags?: string[];
}

const LEGACY_STORAGE_KEY = "scribble-workspace-v1";
const PREVIOUS_LEGACY_STORAGE_KEY = "goat-note-workspace-v1";
const LEGACY_MEDIA_DB = "scribble-media";
const LEGACY_MEDIA_STORE = "assets";

export async function maintainSession(now = Date.now()) {
  if (!refreshSession(now)) return false;
  await removeExpiredSessionNotes(now);
  return true;
}

function openLegacyMediaDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(LEGACY_MEDIA_DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(LEGACY_MEDIA_STORE)) {
        request.result.createObjectStore(LEGACY_MEDIA_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open legacy media storage."));
  });
}

export function collectDocumentMedia(document: NoteRecord["document"]): Set<string> {
  const ids = new Set<string>();
  if (document.pdf?.mediaId) ids.add(document.pdf.mediaId);
  const collect = (elements: CanvasElement[]) => elements.forEach(element => {
    if (element.type === "image") ids.add(element.mediaId);
  });
  collect(document.elements);
  Object.values(document.pdfPages ?? {}).forEach(collect);
  for(const s of [...(document.sheets??[]),...(document.removedPage?[document.removedPage.sheet]:[])]){
    collect(s.elements);if(s.template)ids.add(s.template);
  }
  return ids;
}

async function syncLegacyMedia(document: NoteRecord["document"]): Promise<void> {
  const blobs = await Promise.all([...collectDocumentMedia(document)].map(async id => {
    const asset = await libraryDb.assets.get(id);
    if (!asset) throw new Error(`Referenced media ${id} is missing from workspace storage.`);
    return {id,blob:asset.blob,mediaType:asset.mediaType};
  }));
  if (!blobs.length) return;
  const database = await openLegacyMediaDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(LEGACY_MEDIA_STORE, "readwrite");
      blobs.forEach(asset => transaction.objectStore(LEGACY_MEDIA_STORE).put(asset));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not sync legacy media."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Could not sync legacy media."));
    });
  } finally {
    database.close();
  }
}

export async function syncLegacyDocument(document: NoteRecord["document"]): Promise<string | null> {
  try {
    const note = await getNote(document.id);
    if (!note || note.sessionId || note.trashedAt) return null;
    await syncLegacyMedia(document);
    const latest = await libraryDb.notes.get(document.id);
    if (!latest || latest.trashedAt || latest.document.updatedAt > document.updatedAt) return null;
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY) ??
      localStorage.getItem(PREVIOUS_LEGACY_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) {
      return "Local backup skipped because its saved notes have an invalid format.";
    }
    const legacyNotes = [...parsed];
    const existingIndex = legacyNotes.findIndex(note =>
      typeof note === "object" && note !== null && "id" in note && note.id === document.id,
    );
    const legacyNote = existingIndex < 0 ? null : legacyNotes[existingIndex];
    if (typeof legacyNote === "object" && legacyNote !== null &&
        "updatedAt" in legacyNote && typeof legacyNote.updatedAt === "number" &&
        legacyNote.updatedAt > document.updatedAt) {
      return "Workspace saved, but the legacy copy is newer. Reopen the workspace to import the latest legacy changes before syncing.";
    }
    if (existingIndex < 0) legacyNotes.unshift(document);
    else legacyNotes[existingIndex] = document;
    localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(legacyNotes));
    return null;
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown storage error.";
    return `Workspace saved, but updating the local backup failed: ${detail}`;
  }
}

function checkLegacyRevision(note: NoteRecord) {
  if (note.sessionId) return;
  const raw = localStorage.getItem(LEGACY_STORAGE_KEY) ?? localStorage.getItem(PREVIOUS_LEGACY_STORAGE_KEY) ?? "[]";
  const entries = JSON.parse(raw);
  if (!Array.isArray(entries)) throw new Error("Legacy storage is invalid.");
  const saved = entries.find(entry => entry?.id === note.id);
  if (saved?.updatedAt > note.sourceUpdatedAt || localStorage.getItem("scribble-removed:" + note.id)) {
    throw new Error("This note changed in another window. Reload before editing.");
  }
}

function removeLegacyCopy(id: string) {
  let removed = false;
  for (const key of [LEGACY_STORAGE_KEY, PREVIOUS_LEGACY_STORAGE_KEY]) {
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows)) throw new Error("Invalid legacy storage. Deletion cancelled.");
    const keep = rows.filter(row => row?.id !== id);
    if (keep.length !== rows.length) {
      localStorage.setItem(key, JSON.stringify(keep));
      removed = true;
    }
  }
  return removed;
}

async function mirrorMetadata(noteId: string) {
  const note = await getNote(noteId);
  if (!note || note.sessionId || note.trashedAt) return;
  const warning = await syncLegacyDocument(note.document);
  if (warning) window.dispatchEvent(new CustomEvent("scribble-mirror-warning",{detail:warning}));
}

function normalizeName(name: string): string {
  const normalized = name.trim();
  if (!normalized) throw new Error("Enter a name before saving.");
  if (normalized.length > 60) throw new Error("Names must be 60 characters or fewer.");
  return normalized;
}

function uniqueFolderName(name: string, parentId: string | null, exceptId?: string): Promise<boolean> {
  return listFolders().then(folders => !folders.some(folder =>
    folder.parentId === parentId &&
    folder.id !== exceptId &&
    folder.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
  ));
}

async function descendantFolderIds(folderId: string): Promise<Set<string>> {
  const folders = await listFolders();
  const descendants = new Set<string>();
  const pending = [folderId];
  while (pending.length) {
    const parentId = pending.pop()!;
    for (const child of folders) {
      if (child.parentId === parentId && !descendants.has(child.id)) {
        descendants.add(child.id);
        pending.push(child.id);
      }
    }
  }
  return descendants;
}

export async function listNotes(): Promise<NoteRecord[]> {
  return libraryDb.notes.filter(isVisible).toArray();
}

export async function getNote(noteId: string): Promise<NoteRecord | undefined> {
  const note = await libraryDb.notes.get(noteId);
  return note && isVisible(note) ? note : undefined;
}

export async function getPageElements(noteId: string, pageNumber = 1): Promise<CanvasElement[]> {
  if (!await getNote(noteId)) return [];
  const page = await libraryDb.pages.where("[noteId+pageNumber]").equals([noteId, pageNumber]).first();
  return page?.elements ?? [];
}

async function canReadAsset(asset: AssetRecord) {
  if (asset.sessionId && isVisible(asset)) return true;
  const links = await libraryDb.assetLinks.where("assetId").equals(asset.id).toArray();
  if (!links.length) return isVisible(asset);
  const owners = await libraryDb.notes.bulkGet(links.map(link => link.ownerId));
  return owners.some(owner => owner && isVisible(owner));
}

export async function getAssetBlob(mediaId: string): Promise<Blob | undefined> {
  const asset = await libraryDb.assets.get(mediaId);
  if (asset && await canReadAsset(asset)) return toBlob(asset);
}

async function updateMediaLinks(document: NoteRecord["document"]) {
  const ownerId = document.id;
  const added = collectDocumentMedia(document);
  const links = libraryDb.assetLinks.filter(link => link.ownerId === ownerId);
  await links.filter(link => !added.delete(link.assetId)).delete();
  for (const assetId of added) {
    const asset = await libraryDb.assets.get(assetId);
    if (asset && !await canReadAsset(asset)) throw new Error("Attachment unavailable in this session.");
    await libraryDb.assetLinks.put({ ownerType: "note", ownerId, assetId });
  }
}

export async function saveAssetBlob(blob: Blob): Promise<string> {
  if (!blob.size) throw new Error("The selected file is empty.");
  const id = crypto.randomUUID();
  await libraryDb.assets.add({
    id,
    sessionId: getActiveSessionId(),
    blob:await forStorage(blob),
    mediaType: blob.type || "application/octet-stream",
    createdAt: Date.now(),
  });
  return id;
}

export async function savePageElements(
  noteId: string,
  pageNumber: number,
  elements: CanvasElement[],
  expected?: CanvasElement[],
): Promise<string | null> {
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    throw new Error("The page number must be a positive integer.");
  }
  const validatedElements = elements.map(element => CanvasElementSchema.parse(element));
  const note = await getNote(noteId);
  if (!note) throw new Error("The note no longer exists.");
  if (expected) {
    checkLegacyRevision(note);
    if (JSON.stringify(expected) !== JSON.stringify(note.document.elements)) {
      throw new Error("This page changed in another tab. Reload before editing.");
    }
  }
  if (!note.document.pdf && (note.document.sheetNumber ?? 1) !== pageNumber) throw new Error("Page changed. Reload before editing.");
  const pageId = `${noteId}:${pageNumber}`;
  const existingPage: PageRecord | undefined = await libraryDb.pages.get(pageId);
  const updatedAt = Math.max(Date.now(),note.updatedAt+1);
  const page: PageRecord = {
    id: pageId,
    noteId,
    pageNumber,
    elements: validatedElements,
    backgroundMediaId: existingPage?.backgroundMediaId ?? null,
    width: existingPage?.width ?? null,
    height: existingPage?.height ?? null,
  };
  const scale=validatedElements.find(el=>typeof el.mmScale==="number"&&el.mmScale>0)?.mmScale;
  const updatedDocument = LegacyNoteSchema.parse(note.document.pdf
    ? {
        ...note.document,
        pdf:scale?{...note.document.pdf,scales:{...note.document.pdf.scales,[pageNumber]:scale}}:note.document.pdf,
        elements: note.document.pdf.currentPage === pageNumber
          ? validatedElements
          : note.document.elements,
        pdfPages: {
          ...note.document.pdfPages,
          [pageNumber]: validatedElements,
        },
        updatedAt,
      }
    : { ...note.document, elements: validatedElements, updatedAt,mmScale:note.document.sheets?undefined:scale??note.document.mmScale,
        sheets: note.document.sheets?.map((sheet, i) => i + 1 === pageNumber
          ? { ...sheet, elements: validatedElements,mmScale:scale??sheet.mmScale } : sheet) });
  const updatedNote: NoteRecord = {
    ...note,
    updatedAt,
    sourceUpdatedAt: updatedAt,
    document: updatedDocument,
  };
  const objects: ObjectRecord[] = validatedElements.map((element, index) => ({
    id: `${pageId}:${index}`,
    noteId,
    pageId,
    index,
    type: element.type,
    element,
  }));

  await libraryDb.transaction(
    "rw",
    libraryDb.notes,
    libraryDb.pages,
    libraryDb.objects,
    libraryDb.assets,
    libraryDb.assetLinks,
    async () => {
      const current = await libraryDb.notes.get(noteId);
      if (!current || current.trashedAt || current.updatedAt !== note.updatedAt ||
          JSON.stringify(current.document) !== JSON.stringify(note.document)) throw new Error("Note changed. Reload before editing.");
      if (expected) checkLegacyRevision(current);
      await libraryDb.notes.put(updatedNote);
      await libraryDb.pages.put(page);
      await libraryDb.objects.where("pageId").equals(pageId).delete();
      await libraryDb.objects.bulkPut(objects);
      await updateMediaLinks(updatedDocument);
    },
  );
  return note.sessionId ? null : syncLegacyDocument(updatedDocument);
}

export async function setPdfCurrentPage(noteId: string, pageNumber: number): Promise<string | null> {
  const note = await getNote(noteId);
  if (!note?.document.pdf) throw new Error("This note does not contain a PDF.");
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > note.document.pdf.pageCount) {
    throw new Error("The requested PDF page is outside this document.");
  }
  if (pageNumber === note.document.pdf.currentPage) return null;

  const currentPage = note.document.pdf.currentPage;
  const currentPageRecord = await libraryDb.pages.where("[noteId+pageNumber]")
    .equals([noteId, currentPage]).first();
  const nextPageRecord = await libraryDb.pages.where("[noteId+pageNumber]")
    .equals([noteId, pageNumber]).first();
  const currentElements = currentPageRecord?.elements ?? note.document.elements;
  const nextElements = nextPageRecord?.elements ?? note.document.pdfPages?.[pageNumber] ?? [];
  const updatedAt = Math.max(Date.now(), note.updatedAt + 1);
  const updatedDocument = LegacyNoteSchema.parse({
    ...note.document,
    pdf: { ...note.document.pdf, currentPage: pageNumber },
    elements: nextElements,
    pdfPages: {
      ...note.document.pdfPages,
      [currentPage]: currentElements,
      [pageNumber]: nextElements,
    },
    updatedAt,
  });
  const updatedNote: NoteRecord = {
    ...note,
    updatedAt,
    sourceUpdatedAt: updatedAt,
    document: updatedDocument,
  };
  const pageId = `${noteId}:${pageNumber}`;
  await libraryDb.transaction("rw", libraryDb.notes, libraryDb.pages, async () => {
    const current = await libraryDb.notes.get(noteId);
    if (!current || current.trashedAt || current.updatedAt !== note.updatedAt) throw new Error("Note changed. Reload before editing.");
    checkLegacyRevision(current);
    await libraryDb.notes.put(updatedNote);
    if (!(await libraryDb.pages.get(pageId))) {
      await libraryDb.pages.add({
        id: pageId,
        noteId,
        pageNumber,
        elements: nextElements,
        backgroundMediaId: note.document.pdf?.mediaId ?? null,
        width: null,
        height: null,
      });
    }
  });
  return syncLegacyDocument(updatedDocument);
}

export async function listFolders(): Promise<FolderRecord[]> {
  const folders = await libraryDb.folders.filter(isVisible).toArray();
  const visible = new Set(folders.map(folder => folder.id));
  // A permanent folder placed in a private folder stays reachable from other sessions.
  for (const folder of folders) {
    if (folder.parentId && !visible.has(folder.parentId)) folder.parentId = null;
  }
  return folders;
}

async function getFolder(id: string) {
  const folder = await libraryDb.folders.get(id);
  return folder && isVisible(folder) ? folder : undefined;
}

async function checkDestination(folderId: string | null) {
  if (folderId && !await getFolder(folderId)) throw new Error("The destination folder no longer exists.");
}

export async function createFolder(name: string, parentId: string | null = null): Promise<FolderRecord> {
  const normalized = normalizeName(name);
  if (parentId && !(await getFolder(parentId))) {
    throw new Error("The parent folder no longer exists.");
  }
  if (!(await uniqueFolderName(normalized, parentId))) {
    throw new Error("A folder with that name already exists here.");
  }
  const now = Date.now();
  const folder: FolderRecord = {
    id: crypto.randomUUID(),
    sessionId: getActiveSessionId(),
    name: normalized,
    parentId,
    createdAt: now,
    updatedAt: now,
  };
  await libraryDb.folders.add(folder);
  return folder;
}

export async function renameFolder(folderId: string, name: string): Promise<void> {
  const normalized = normalizeName(name);
  const folder = await getFolder(folderId);
  if (!folder) throw new Error("The folder no longer exists.");
  if (!(await uniqueFolderName(normalized, folder.parentId, folderId))) {
    throw new Error("A folder with that name already exists here.");
  }
  await libraryDb.folders.update(folderId, { name: normalized, updatedAt: Date.now() });
}

export async function moveFolder(folderId: string, parentId: string | null): Promise<void> {
  const folder = await getFolder(folderId);
  if (!folder) throw new Error("The folder no longer exists.");
  await checkDestination(parentId);
  const descendants = await descendantFolderIds(folderId);
  if (parentId === folderId || (parentId !== null && descendants.has(parentId))) {
    throw new Error("A folder cannot be moved inside itself or one of its descendants.");
  }
  if (!(await uniqueFolderName(folder.name, parentId, folderId))) {
    throw new Error("A folder with that name already exists at the destination.");
  }
  await libraryDb.folders.update(folderId, { parentId, updatedAt: Date.now() });
}

export async function deleteFolder(folderId: string): Promise<void> {
  const folder = await getFolder(folderId);
  if (!folder) return;
  const [hasChildren, hasNotes] = await Promise.all([
    libraryDb.folders.where("parentId").equals(folderId).count(),
    libraryDb.notes.where("folderId").equals(folderId).count(),
  ]);
  if (hasChildren || hasNotes) {
    throw new Error("Move or delete the folder's contents before deleting this folder.");
  }
  await libraryDb.folders.delete(folderId);
}

export async function createNote(title = "Untitled note", folderId: string | null = null,
  attachment?: {file:File; pageCount:number}): Promise<NoteRecord> {
  const normalized = normalizeName(title);
  if (folderId && !(await getFolder(folderId))) {
    throw new Error("The destination folder no longer exists.");
  }
  const now = Date.now();
  const storedFile=attachment?await forStorage(attachment.file):undefined;
  const mediaId=attachment ? crypto.randomUUID() : null;
  const document = LegacyNoteSchema.parse({
    id: crypto.randomUUID(),
    title: normalized,
    createdAt: now,
    updatedAt: now,
    mode: attachment?"a4":"infinite",
    ...(attachment ? {pdf:{mediaId,pageCount:attachment.pageCount,currentPage:1},pdfPages:{"1":[]}} : {}),
    elements: [],
    folderId,
    favorite: false,
    tags: [],
  });
  const record: NoteRecord = {
    id: document.id,
    sessionId: getActiveSessionId(),
    title: normalized,
    createdAt: now,
    updatedAt: now,
    folderId,
    favorite: false,
    tags: [],
    trashedAt: null,
    sourceUpdatedAt: now,
    document,
  };
  await libraryDb.transaction("rw", libraryDb.notes, libraryDb.pages, libraryDb.assets, libraryDb.assetLinks, async () => {
    if(storedFile && mediaId){
      await libraryDb.assets.add({id:mediaId,sessionId:record.sessionId,blob:storedFile,mediaType:"application/pdf",createdAt:now});
      await libraryDb.assetLinks.add({ownerId:record.id,ownerType:"note",assetId:mediaId});
    }
    await libraryDb.notes.add(record);
    await libraryDb.pages.add({
      id: `${record.id}:1`,
      noteId: record.id,
      pageNumber: 1,
      elements: [],
      backgroundMediaId: mediaId,
      width: null,
      height: null,
    });
  });
  await mirrorMetadata(record.id);
  return record;
}

// Read the current document in the same transaction as the metadata write.
// A delayed rename or favorite change must not roll back a page edit.
async function editNote(noteId: string, change: (note: NoteRecord) => void | Promise<void>) {
  await libraryDb.transaction("rw", libraryDb.notes, libraryDb.folders, async () => {
    const note = await getNote(noteId);
    if (!note) throw new Error("The note no longer exists.");
    checkLegacyRevision(note);
    await change(note);
    note.updatedAt = Math.max(Date.now(), note.updatedAt + 1);
    note.sourceUpdatedAt = note.updatedAt;
    note.document = LegacyNoteSchema.parse({
      ...note.document,
      title: note.title,
      tags: note.tags,
      folderId: note.folderId,
      favorite: note.favorite,
      trashedAt: note.trashedAt ?? undefined,
      updatedAt: note.updatedAt,
    });
    if (note.trashedAt) removeLegacyCopy(noteId);
    await libraryDb.notes.put(note);
  });
  await mirrorMetadata(noteId);
}

export function updateNoteMetadata(noteId: string, update: NoteMetadataUpdate) {
  return editNote(noteId, note => {
    if (update.title !== undefined) note.title = normalizeName(update.title);
    if (update.tags !== undefined) {
      const tags = [...new Set(update.tags.map(tag => tag.trim()).filter(Boolean))];
      if (tags.length > 30 || tags.some(tag => tag.length > 40)) {
        throw new Error("Use up to 30 tags, each 40 characters or fewer.");
      }
      note.tags = tags;
    }
  });
}

export function moveNote(noteId: string, folderId: string | null) {
  return editNote(noteId, async note => {
    await checkDestination(folderId);
    note.folderId = folderId;
  });
}

export function setFavorite(noteId: string, favorite: boolean) {
  return editNote(noteId, note => { note.favorite = favorite; });
}

export function trashNote(noteId: string) {
  return editNote(noteId, note => { note.trashedAt = Date.now(); });
}

export function restoreNote(noteId: string) {
  return editNote(noteId, note => { note.trashedAt = null; });
}

async function deleteLegacyMedia(ids: Set<string>) {
  const database = await openLegacyMediaDatabase();
  try {
    if (!database.objectStoreNames.contains(LEGACY_MEDIA_STORE)) return;
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(LEGACY_MEDIA_STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("Could not delete old media."));
      const store = tx.objectStore(LEGACY_MEDIA_STORE);
      for (const id of ids) store.delete(id);
    });
  } finally {
    database.close();
  }
}

async function eraseRecords(scope: { noteId: string } | { sessionId: string }) {
  const db = libraryDb;
  await db.transaction("rw", [db.notes, db.pages, db.objects, db.assetLinks, db.meta,
    db.folders, db.assets, db.snapshots], async () => {
    const notes = "sessionId" in scope
      ? await db.notes.where("sessionId").equals(scope.sessionId).toArray()
      : [await getNote(scope.noteId)].filter((note): note is NoteRecord => !!note);
    const ids = new Set(notes.map(note => note.id));
    const media = new Set(notes.flatMap(note => [...collectDocumentMedia(note.document)]));
    for (const note of notes) {
      const mirrored = removeLegacyCopy(note.id);
      if (mirrored || !note.sessionId) {
        await db.meta.put({ key: "deleted:" + note.id, value: Date.now() });
      }
    }
    if (ids.size) {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith("scribble-view:") && ids.has(key.split(":")[1])) localStorage.removeItem(key);
      }
      await db.notes.bulkDelete([...ids]);
      await db.pages.where("noteId").anyOf([...ids]).delete();
      await db.objects.where("noteId").anyOf([...ids]).delete();
      await db.snapshots.where("noteId").anyOf([...ids]).delete();
      await db.assetLinks.filter(link => ids.has(link.ownerId)).delete();
    }
    if ("sessionId" in scope) {
      await db.snapshots.filter(snapshot => snapshot.sessionId === scope.sessionId).delete();
      // Include cancelled uploads and media later erased from the canvas.
      const uploads = await db.assets.where("sessionId").equals(scope.sessionId).primaryKeys();
      for (const id of uploads) media.add(id);
      const folders = await db.folders.where("sessionId").equals(scope.sessionId).primaryKeys();
      if (folders.length) {
        // Older items retain their lifetime when moved into a temporary folder.
        await db.notes.where("folderId").anyOf(folders).modify(note => {
          note.folderId = note.document.folderId = null;
        });
        await db.folders.where("parentId").anyOf(folders).modify({ parentId: null });
        await db.folders.bulkDelete(folders);
      }
    }
    if (!media.size) return;
    await db.assetLinks.where("assetId").anyOf([...media]).each(link => { media.delete(link.assetId); });
    if (media.size) {
      await db.assets.bulkDelete([...media]);
      // Older versions copied attachments to a second IndexedDB database.
      await Dexie.waitFor(deleteLegacyMedia(media));
    }
  });
}

export function permanentlyDeleteNote(noteId: string) {
  return eraseRecords({ noteId });
}

export function removeExpiredSessionNotes(now = Date.now()) {
  return expireSessions(now, sessionId => eraseRecords({ sessionId }));
}


export async function changeSheet(id: string, action: string,expected?:number) {
  const document = await libraryDb.transaction("rw", libraryDb.notes, libraryDb.pages, libraryDb.objects, libraryDb.assets, libraryDb.assetLinks, async () => {
    const note = await getNote(id);
    if(expected && note?.updatedAt!==expected)throw Error("This note has changed. Reopen the page.");
    if (!note || note.document.pdf || note.trashedAt) throw new Error("Note unavailable.");
    checkLegacyRevision(note);
    const doc = note.document;
    const sheets:import("../domain/models").Sheet[] = doc.sheets ?? [{paper:"dots",elements:doc.elements,mmScale:doc.mmScale}];
    let i=(doc.sheetNumber??1)-1;
    for(const s of sheets){
      s.uid??=String(sheets.indexOf(s)+1);
      s.format??=doc.mode??"infinite";
    }
    const current=sheets[i];
    current.elements=doc.elements;
    if(action==="a4"||action==="infinite")current.format=action;
    else if(action.startsWith("layout:")){
      const {format,width,height,tone,template,repeat}=JSON.parse(action.slice(7));
      const changes={format,width,height,tone,template,repeat};
      Object.assign(current,changes);
      if(repeat)for(const sheet of sheets)Object.assign(sheet,changes);
    }
    else if(action==="add"||action==="duplicate"){
      if(sheets.length>=500)throw Error("500 page limit");
      const page={...current,uid:crypto.randomUUID(),elements:action==="duplicate"?structuredClone(current.elements):[]};
      if(!page.repeat && action==="add")delete page.template;
      sheets.splice(++i,0,page);
    }
    else if(action==="delete"){
      if(sheets.length<2)throw Error("Keep at least one page");
      doc.removedPage={position:i,sheet:sheets.splice(i,1)[0]};
      i=Math.min(i,sheets.length-1);
    }
    else if(action==="restore"&&doc.removedPage){
      if(sheets.length>=500)throw Error("500 page limit");
      i=Math.min(doc.removedPage.position,sheets.length);
      sheets.splice(i,0,doc.removedPage.sheet);
      delete doc.removedPage;
    }
    else if(action.startsWith("jump:"))i=Number(action.slice(5))-1;
    else if (action === "next") i++;
    else if (action === "previous") i--;
    else if (action === "left" || action === "right") {
      const j = i + (action === "left" ? -1 : 1);
      if (!sheets[j]) throw new Error("Invalid page position.");
      [sheets[i], sheets[j]] = [sheets[j], sheets[i]];
      i = j;
    } else if (action === "dots" || action === "blank" || action === "lined" || action === "grid") {
      sheets[i].paper = action;
    } else throw new Error("Unknown page action.");
    if (!sheets[i]) throw new Error("Page unavailable.");
    const updatedAt = Math.max(Date.now(), note.updatedAt + 1);
    const document = LegacyNoteSchema.parse({ ...doc,mode:sheets[i].format==="infinite"?"infinite":"a4", sheets, sheetNumber: i + 1, elements: sheets[i].elements, updatedAt });
    const record = { ...note, document, updatedAt, sourceUpdatedAt: updatedAt };
    const { pages, objects } = pageProjections(record);
    await libraryDb.notes.put(record);
    await libraryDb.pages.where("noteId").equals(id).delete();
    await libraryDb.objects.where("noteId").equals(id).delete();
    await libraryDb.pages.bulkPut(pages);
    await libraryDb.objects.bulkPut(objects);
    await updateMediaLinks(document);
    return document;
  });
  const warning = await syncLegacyDocument(document);
  if (warning) throw new Error(warning);
}
