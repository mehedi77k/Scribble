import {forStorage,toBlob} from "./media";
import { pageProjections } from "./legacy-migration";
import { libraryDb } from "./library-db";
import {
  CanvasElementSchema,
  LegacyNoteSchema,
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
let activeSessionId: string | undefined;

export function setActiveSession(id: string): void { activeSessionId = id; }

export async function removeExpiredSessionNotes(now = Date.now()): Promise<void> {
  const raw = localStorage.getItem("scribble-session-closures");
  if (!raw) return;
  let closures: Record<string, number>;
  try { closures = JSON.parse(raw) as Record<string, number>; } catch { return; }
  for (const [sessionId, closedAt] of Object.entries(closures)) {
    if (sessionId === activeSessionId || now - closedAt < 5 * 60 * 1000) continue;
    const notes = await libraryDb.notes.where("sessionId").equals(sessionId).toArray();
    for (const note of notes) await permanentlyDeleteNote(note.id);
    delete closures[sessionId];
  }
  localStorage.setItem("scribble-session-closures", JSON.stringify(closures));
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
    await syncLegacyMedia(document);
    const latest = await libraryDb.notes.get(document.id);
    if (!latest || latest.trashedAt || latest.document.updatedAt > document.updatedAt) return null;
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY) ??
      localStorage.getItem(PREVIOUS_LEGACY_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) {
      return "Classic view sync skipped because its saved notes have an invalid format.";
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
    return `Workspace saved, but syncing Classic view failed: ${detail}`;
  }
}

function checkLegacyRevision(note: NoteRecord) {
  const raw = localStorage.getItem(LEGACY_STORAGE_KEY) ?? localStorage.getItem(PREVIOUS_LEGACY_STORAGE_KEY) ?? "[]";
  const entries = JSON.parse(raw);
  if (!Array.isArray(entries)) throw new Error("Legacy storage is invalid.");
  const saved = entries.find(entry => entry?.id === note.id);
  if (saved?.updatedAt > note.sourceUpdatedAt || localStorage.getItem("scribble-removed:" + note.id)) {
    throw new Error("This note changed in Classic view. Reload before editing.");
  }
}

function removeLegacyCopy(id: string) {
  for (const key of [LEGACY_STORAGE_KEY, PREVIOUS_LEGACY_STORAGE_KEY]) {
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows)) throw new Error("Invalid legacy storage. Deletion cancelled.");
    const keep = rows.filter(row => row?.id !== id);
    if (keep.length !== rows.length) localStorage.setItem(key, JSON.stringify(keep));
  }
}

async function mirrorMetadata(noteId: string) {
  const note = await libraryDb.notes.get(noteId);
  if (!note || note.trashedAt) return;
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
  return libraryDb.folders.toArray().then(folders => !folders.some(folder =>
    folder.parentId === parentId &&
    folder.id !== exceptId &&
    folder.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
  ));
}

async function descendantFolderIds(folderId: string): Promise<Set<string>> {
  const folders = await libraryDb.folders.toArray();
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
  return libraryDb.notes.toArray();
}

export async function getNote(noteId: string): Promise<NoteRecord | undefined> {
  return libraryDb.notes.get(noteId);
}

export async function getPageElements(noteId: string, pageNumber = 1): Promise<CanvasElement[]> {
  const page = await libraryDb.pages.where("[noteId+pageNumber]").equals([noteId, pageNumber]).first();
  return page?.elements ?? [];
}

export async function getAssetBlob(mediaId: string): Promise<Blob | undefined> {
  const asset=await libraryDb.assets.get(mediaId);
  return asset?toBlob(asset):undefined;
}

export async function saveAssetBlob(blob: Blob): Promise<string> {
  if (!blob.size) throw new Error("The selected file is empty.");
  const id = crypto.randomUUID();
  await libraryDb.assets.add({
    id,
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
  const note = await libraryDb.notes.get(noteId);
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
      const mediaIds = collectDocumentMedia(updatedDocument);
      await libraryDb.assetLinks.toCollection().filter(link =>
        link.ownerType === "note" && link.ownerId === noteId && !mediaIds.has(link.assetId),
      ).delete();
      for (const assetId of mediaIds) {
        await libraryDb.assetLinks.put({ ownerType: "note", ownerId: noteId, assetId });
      }
    },
  );
  return syncLegacyDocument(updatedDocument);
}

export async function setPdfCurrentPage(noteId: string, pageNumber: number): Promise<string | null> {
  const note = await libraryDb.notes.get(noteId);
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
  const updatedAt = Date.now();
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
  return libraryDb.folders.toArray();
}

export async function createFolder(name: string, parentId: string | null = null): Promise<FolderRecord> {
  const normalized = normalizeName(name);
  if (parentId && !(await libraryDb.folders.get(parentId))) {
    throw new Error("The parent folder no longer exists.");
  }
  if (!(await uniqueFolderName(normalized, parentId))) {
    throw new Error("A folder with that name already exists here.");
  }
  const now = Date.now();
  const folder: FolderRecord = {
    id: crypto.randomUUID(),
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
  const folder = await libraryDb.folders.get(folderId);
  if (!folder) throw new Error("The folder no longer exists.");
  if (!(await uniqueFolderName(normalized, folder.parentId, folderId))) {
    throw new Error("A folder with that name already exists here.");
  }
  await libraryDb.folders.update(folderId, { name: normalized, updatedAt: Date.now() });
}

export async function moveFolder(folderId: string, parentId: string | null): Promise<void> {
  const folder = await libraryDb.folders.get(folderId);
  if (!folder) throw new Error("The folder no longer exists.");
  if (parentId && !(await libraryDb.folders.get(parentId))) {
    throw new Error("The destination folder no longer exists.");
  }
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
  const folder = await libraryDb.folders.get(folderId);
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
  if (folderId && !(await libraryDb.folders.get(folderId))) {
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
    sessionId: activeSessionId,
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
      await libraryDb.assets.add({id:mediaId,blob:storedFile,mediaType:"application/pdf",createdAt:now});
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

export async function updateNoteMetadata(noteId: string, update: NoteMetadataUpdate): Promise<void> {
  const note = await libraryDb.notes.get(noteId);
  if (!note) throw new Error("The note no longer exists.");
  checkLegacyRevision(note);
  const title = update.title === undefined ? note.title : normalizeName(update.title);
  const tags = update.tags === undefined
    ? note.tags
    : [...new Set(update.tags.map(tag => tag.trim()).filter(Boolean))];
  if (tags.length > 30 || tags.some(tag => tag.length > 40)) {
    throw new Error("Use up to 30 tags, each 40 characters or fewer.");
  }
  const now = Date.now();
  const document = LegacyNoteSchema.parse({
    ...note.document,
    title,
    tags,
    updatedAt: now,
  });
  await libraryDb.notes.update(noteId, {
    title,
    tags,
    updatedAt: now,
    sourceUpdatedAt: now,
    document,
  });
  await mirrorMetadata(noteId);
}

export async function moveNote(noteId: string, folderId: string | null): Promise<void> {
  const note = await libraryDb.notes.get(noteId);
  if (!note) throw new Error("The note no longer exists.");
  if (folderId && !(await libraryDb.folders.get(folderId))) {
    throw new Error("The destination folder no longer exists.");
  }
  checkLegacyRevision(note);
  await libraryDb.notes.update(noteId, {
    folderId,
    updatedAt: Date.now(),
    document: { ...note.document, folderId },
  });
  await mirrorMetadata(noteId);
}

export async function setFavorite(noteId: string, favorite: boolean): Promise<void> {
  const note = await libraryDb.notes.get(noteId);
  if (!note) throw new Error("The note no longer exists.");
  checkLegacyRevision(note);
  await libraryDb.notes.update(noteId, {
    favorite,
    document: { ...note.document, favorite },
  });
  await mirrorMetadata(noteId);
}

export async function trashNote(noteId: string): Promise<void> {
  const note = await libraryDb.notes.get(noteId);
  if (!note) throw new Error("The note no longer exists.");
  checkLegacyRevision(note);
  const trashedAt = Date.now();
  removeLegacyCopy(noteId);
  await libraryDb.notes.update(noteId, {
    trashedAt,
    updatedAt: trashedAt,
    document: { ...note.document, trashedAt, updatedAt: trashedAt },
  });
}

export async function restoreNote(noteId: string): Promise<void> {
  const note = await libraryDb.notes.get(noteId);
  if (!note) throw new Error("The note no longer exists.");
  const updatedAt = Date.now();
  const document = { ...note.document, updatedAt };
  delete document.trashedAt;
  await libraryDb.notes.update(noteId, {
    trashedAt: null,
    sourceUpdatedAt: updatedAt,
    updatedAt,
    document,
  });
  await mirrorMetadata(noteId);
}

export async function permanentlyDeleteNote(noteId: string): Promise<void> {
  await libraryDb.transaction(
    "rw",
    libraryDb.notes,
    libraryDb.pages,
    libraryDb.objects,
    libraryDb.assetLinks,
    libraryDb.meta,
    async () => {
      removeLegacyCopy(noteId);
      await libraryDb.meta.put({ key: "deleted:" + noteId, value: Date.now() });
      await libraryDb.notes.delete(noteId);
      await libraryDb.pages.where("noteId").equals(noteId).delete();
      await libraryDb.objects.where("noteId").equals(noteId).delete();
      await libraryDb.assetLinks.toCollection().filter(link =>
        link.ownerType === "note" && link.ownerId === noteId,
      ).delete();
    },
  );
}


export async function changeSheet(id: string, action: string,expected?:number) {
  const document = await libraryDb.transaction("rw", libraryDb.notes, libraryDb.pages, libraryDb.objects,libraryDb.assetLinks, async () => {
    const note = await libraryDb.notes.get(id);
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
    const updatedAt = Date.now();
    const document = LegacyNoteSchema.parse({ ...doc,mode:sheets[i].format==="infinite"?"infinite":"a4", sheets, sheetNumber: i + 1, elements: sheets[i].elements, updatedAt });
    const record = { ...note, document, updatedAt, sourceUpdatedAt: updatedAt };
    const { pages, objects } = pageProjections(record);
    await libraryDb.notes.put(record);
    await libraryDb.pages.where("noteId").equals(id).delete();
    await libraryDb.objects.where("noteId").equals(id).delete();
    await libraryDb.pages.bulkPut(pages);
    await libraryDb.objects.bulkPut(objects);
    await libraryDb.assetLinks.toCollection().filter(l=>l.ownerType==="note"&&l.ownerId===id).delete();
    for(const assetId of collectDocumentMedia(document))await libraryDb.assetLinks.put({ownerType:"note",ownerId:id,assetId});
    return document;
  });
  const warning = await syncLegacyDocument(document);
  if (warning) throw new Error(warning);
}
