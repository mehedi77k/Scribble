import {forStorage,toBlob} from "./media";
import {convertGoat} from "./goat";
import { z } from "zod";
import { LegacyNoteSchema, type NoteRecord } from "../domain/models";
import { libraryDb as db } from "./library-db";
import { pageProjections } from "./legacy-migration";
import { collectDocumentMedia, getActiveSessionId, getNote, listFolders, listNotes, syncLegacyDocument } from "./library-repository";

const id = z.string().min(1);
const bundle = z.object({
  format: z.literal("scribble-library"),
  version: z.literal(1),
  folders: z.array(z.object({id, name: z.string().trim().min(1).max(60), parentId: id.nullable()})),
  notes: z.array(LegacyNoteSchema),
  media: z.array(z.object({ id, data: z.string() })),
});

export async function libraryBlob(legacy=false,noteId?:string,draft?:{page:number;elements:NoteRecord["document"]["elements"]}) {
  const sessionId = getActiveSessionId();
  const { notes, folders, assets } = await db.transaction("r", db.notes, db.folders, db.assets, async () => {
    const selected = noteId ? await getNote(noteId) : undefined;
    if (noteId && (!selected || selected.trashedAt !== null)) throw Error("Note unavailable");
    const source = selected ? [selected] : await listNotes();
    const visibleFolders = noteId || legacy ? [] : await listFolders();
    const folderIds = new Set(visibleFolders.map(folder => folder.id));
    const parent = (id: string | null) => id && folderIds.has(id) ? id : null;
    const folders = visibleFolders.map(({id, name, parentId}) => ({id, name, parentId: parent(parentId)}));
    const notes = source.filter(n => !legacy || n.trashedAt === null).map(n => {
      const doc: NoteRecord["document"] = {
        ...n.document, folderId: parent(n.folderId),
        tags: n.tags, favorite: n.favorite, trashedAt: n.trashedAt ?? undefined,
      };
      // A shareable note must not carry undo history or its private attachments.
      if (selected && !draft) delete doc.removedPage;
      return doc;
    });
    if(draft&&noteId){
      const doc=notes[0];
      doc.elements=draft.elements;
      if(doc.pdf){doc.pdf.currentPage=draft.page;doc.pdfPages={...doc.pdfPages,[draft.page]:draft.elements};}
      if(doc.sheets?.[draft.page-1]){doc.sheetNumber=draft.page;doc.sheets[draft.page-1].elements=draft.elements;}
    }
    const ids = new Set(notes.flatMap(n => [...collectDocumentMedia(n)]));
    return { notes, folders, assets: await db.assets.bulkGet([...ids]) };
  });
  const media = [];
  for (const asset of assets) {
    if (!asset) throw new Error("Missing attachment. Backup cancelled.");
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(toBlob(asset));
    });
    media.push({id: asset.id, data});
  }
  if (sessionId !== getActiveSessionId()) throw new Error("Session changed. Backup cancelled.");
  if (legacy) return new Blob([JSON.stringify({format:"scribble-backup",version:2,
    notes, media:media.map(item=>({id:item.id,dataUrl:item.data}))})],{type:"application/json"});
  return new Blob([JSON.stringify({format:"scribble-library", version:1, folders, notes, media})],
    {type:"application/json"});
}
export async function downloadNote(note:NoteRecord) {
  const data=await libraryBlob(false,note.id);
  const link=document.createElement("a");
  link.href=URL.createObjectURL(data);
  link.download=note.title+".anote";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

export async function backupLibrary(legacy=false) {
  const blob=await libraryBlob(legacy);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = legacy?"scribble-backup.json":"notebook.anote";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export async function restoreLibrary(file: File) {
  const sessionId = getActiveSessionId();
  if(file.size>128*1024*1024&&/\.goatnote$/i.test(file.name))throw Error("GOAT file exceeds 128 MB.");
  const input:unknown=JSON.parse(await file.text());
  const goat=/\.goatnote$/i.test(file.name)||!!(input&&typeof input==="object"&&"format" in input&&input.format==="goat-note-backup")?await convertGoat(input):null;
  const raw=goat?.data??input;
  const legacy=z.object({format:z.literal("scribble-backup"),version:z.literal(2),notes:z.array(LegacyNoteSchema),
    media:z.array(z.object({id,dataUrl:z.string()}))}).safeParse(raw);
  const single=LegacyNoteSchema.safeParse(raw);
  const data = bundle.parse(legacy.success ? {format:"scribble-library",version:1,folders:[],notes:legacy.data.notes,
    media:legacy.data.media.map(m=>({id:m.id,data:m.dataUrl}))}
    : Array.isArray(raw)||single.success ? {format:"scribble-library",version:1,folders:[],notes:single.success?[single.data]:raw,media:[]} : raw);
  const folderIds = new Map(data.folders.map(f => [f.id, crypto.randomUUID()]));
  if (folderIds.size !== data.folders.length) throw new Error("Duplicate folder.");
  const parents = new Map(data.folders.map(f => [f.id, f.parentId]));
  for (const folder of data.folders) {
    let parent = folder.parentId;
    let depth = 0;
    while (parent) {
      if (!parents.has(parent) || ++depth > 200) throw new Error("Invalid folder hierarchy.");
      parent = parents.get(parent) ?? null;
    }
  }
  const now = Date.now();
  const root = crypto.randomUUID();
  const assets = new Map<string, {id: string; blob: Blob; mediaType: string; createdAt: number}>();
  const sameData=new Map<string,string>();
  for (const entry of data.media) {
    // Earlier versions stored other browser-decodable raster formats unchanged.
    const header = /^data:(application\/pdf|image\/(?:png|jpeg|gif|webp|bmp|x-ms-bmp|avif|apng|jpg|pjpeg|x-png|heic|heif|jxl|tiff|x-icon|vnd\.microsoft\.icon));base64,/i.exec(entry.data);
    if (!header || assets.has(entry.id)) throw new Error("Invalid attachment.");
    const duplicate=sameData.get(entry.data);
    if(duplicate){assets.set(entry.id,assets.get(duplicate)!);continue;}
    sameData.set(entry.data,entry.id);
    const bytes = Uint8Array.from(atob(entry.data.slice(header[0].length)), c => c.charCodeAt(0));
    const blob = new Blob([bytes], {type:header[1]});
    if (blob.type.startsWith("image/")) {
      const bitmap = await createImageBitmap(blob);
      bitmap.close();
    }
    assets.set(entry.id, {id: crypto.randomUUID(), blob, mediaType: blob.type, createdAt: now});
  }
  const remap = (key: string, kind: "image" | "pdf") => {
    const asset = assets.get(key);
    if (!asset) throw new Error("Missing attachment.");
    if (kind === "pdf" ? asset.mediaType !== "application/pdf" : !asset.mediaType.startsWith("image/")) {
      throw new Error("Wrong attachment type.");
    }
    return asset.id;
  };
  const noteIds = new Map(data.notes.map(doc=>[doc.id,crypto.randomUUID()]));
  if(noteIds.size!==data.notes.length)throw Error("Duplicate note.");
  const records: NoteRecord[] = data.notes.map(doc => {
    doc.id = noteIds.get(doc.id)!;
    doc.updatedAt = now;
    doc.folderId = folderIds.get(doc.folderId ?? "") ?? root;
    if (doc.pdf) doc.pdf.mediaId = remap(doc.pdf.mediaId, "pdf");
    const sheets=[...(doc.sheets??[]),...(doc.removedPage?[doc.removedPage.sheet]:[])];
    for(const sheet of sheets)if(sheet.template)sheet.template=remap(sheet.template, "image");
    for (const list of [doc.elements, ...Object.values(doc.pdfPages ?? {}), ...sheets.map(s => s.elements)]) {
      for (const element of list) {
        if (element.type === "image") element.mediaId = remap(element.mediaId, "image");
        if(element.type==="text"&&element.noteLink){
          const target=noteIds.get(element.noteLink.id);
          if(target)element.noteLink={...element.noteLink,id:target};
          else delete element.noteLink;
        }
      }
    }
    return {id:doc.id, sessionId, title:doc.title, createdAt:doc.createdAt ?? now, updatedAt:now,
      sourceUpdatedAt:now, folderId:doc.folderId, favorite:doc.favorite ?? false, tags:doc.tags ?? [],
      trashedAt:doc.trashedAt ?? null, document:doc};
  });
  if (!window.confirm(goat?.preview??"Restore " + records.length + " notes, " + data.folders.length +
    " folders and " + assets.size + " attachments into a new folder? Existing notes will be kept.")) return;
  const stored=await Promise.all([...new Set(assets.values())].map(async item=>({...item,sessionId,blob:await forStorage(item.blob)})));
  await db.transaction("rw", [db.folders,db.assets,db.notes,db.pages,db.objects,db.assetLinks], async () => {
    if (sessionId !== getActiveSessionId()) throw new Error("Session changed. Reopen the backup to import it.");
    await db.folders.add({id:root,sessionId,name:(goat?"GOAT ":"Restored ") + new Date(now).toISOString(),parentId:null,createdAt:now,updatedAt:now});
    for (const f of data.folders) await db.folders.add({id:folderIds.get(f.id)!, sessionId, name:f.name,
      parentId:folderIds.get(f.parentId ?? "") ?? root, createdAt:now, updatedAt:now});
    await db.assets.bulkAdd(stored);
    await db.notes.bulkAdd(records);
    for (const record of records) {
      const { pages, objects } = pageProjections(record);
      await db.pages.bulkAdd(pages);
      await db.objects.bulkAdd(objects);
      for (const assetId of collectDocumentMedia(record.document)) {
        await db.assetLinks.put({ownerType:"note", ownerId:record.id, assetId});
      }
    }
  });
  for (const record of records) {
    if (record.sessionId || record.trashedAt) continue;
    const warning = await syncLegacyDocument(record.document);
    if (warning) return warning;
  }
}

export async function folderBackup(save:boolean) {
  const picker = (window as Window & {showDirectoryPicker?:(opts:{mode:string})=>Promise<FileSystemDirectoryHandle>}).showDirectoryPicker;
  if (!picker) throw new Error("Folder access needs a supported browser on localhost or HTTPS. Use JSON backup instead.");
  try {
    const dir=await picker.call(window,{mode:save?"readwrite":"read"});
    const name="scribble-backup.json";
    if(!save) return await restoreLibrary(await (await dir.getFileHandle(name)).getFile());
    const blob=await libraryBlob(true);
    try {
      await dir.getFileHandle(name);
      if(!confirm("Replace scribble-backup.json in the selected folder?"))return;
    } catch(error) {
      if(!(error instanceof DOMException && error.name==="NotFoundError"))throw error;
    }
    const writer=await (await dir.getFileHandle(name,{create:true})).createWritable();
    try {await writer.write(blob);await writer.close();}
    catch(error){await writer.abort().catch(()=>{});throw error;}
  }catch(error){
    if(!(error instanceof DOMException && error.name==="AbortError"))throw error;
  }
}
