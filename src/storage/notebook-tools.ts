import type {NoteRecord, CanvasElement} from "../domain/models";
import {libraryDb as db} from "./library-db";
import {getActiveSessionId, getNote, getAssetBlob} from "./library-repository";
import {libraryBlob, restoreLibrary} from "./backup";
import {openPdf} from "../boot";

export function notePages(note:NoteRecord) {
  const doc=note.document;
  if(doc.pdf) return Array.from({length:doc.pdf.pageCount},(_,i)=>({page:i+1,elements:doc.pdfPages?.[i+1]??[]}));
  return doc.sheets?.map((s,i)=>({page:i+1,elements:s.elements,uid:s.uid}))??[{page:1,elements:doc.elements}];
}
export type SearchHit={id:string;title:string;page:number;text:string;x?:number;y?:number;uid?:string};
const normalize=(text:string)=>text.normalize("NFC").toLocaleLowerCase();
export async function searchContents(notes:NoteRecord[],query:string,signal:AbortSignal,onHit:(hit:SearchHit)=>void) {
  const session=getActiveSessionId();
  const needle=normalize(query.trim());
  if(!needle)return;
  const report=(note:NoteRecord,page:number,text:string,element?:CanvasElement)=>{
    if(signal.aborted||session!==getActiveSessionId())return;
    const index=normalize(text).indexOf(needle);
    if(index>=0)onHit({id:note.id,title:note.title,page,text:text.slice(Math.max(0,index-40),index+needle.length+100),
      ...(element?.type==="text"?{x:element.x,y:element.y}:{})});
  };
  for(const note of notes) {
    if(signal.aborted||session!==getActiveSessionId())return;
    if(!await getNote(note.id)||note.trashedAt!==null)continue;
    report(note,1,[note.title,...note.tags].join(" "));
    for(const page of notePages(note))for(const el of page.elements)if(el.type==="text"&&!el.hidden)report(note,page.page,el.text,el);
    if(!note.document.pdf)continue;
    const blob=await getAssetBlob(note.document.pdf.mediaId);
    if(!blob)continue;
    const task=openPdf(await blob.arrayBuffer());
    const cancel=()=>{void task.destroy();};
    signal.addEventListener("abort",cancel,{once:true});
    try {
      const pdf=await task.promise;
      for(let page=1;page<=pdf.numPages&&!signal.aborted;page++){
        const content=await (await pdf.getPage(page)).getTextContent();
        report(note,page,content.items.map(item=>"str" in item?item.str:"").join(" "));
      }
    } finally {signal.removeEventListener("abort",cancel);await task.destroy();}
  }
}
export async function saveVersion(noteId:string,name:string) {
  const sessionId=getActiveSessionId();
  if(!sessionId)throw Error("Open a session first.");
  const note=await getNote(noteId);
  if(!note||note.trashedAt!==null)throw Error("Note unavailable.");
  const bundle=await (await libraryBlob(false,noteId)).text();
  await db.transaction("rw",db.notes,db.snapshots,async()=>{
    if(sessionId!==getActiveSessionId()||!await getNote(noteId))throw Error("Session changed.");
    await db.snapshots.add({id:crypto.randomUUID(),createdAt:Date.now(),noteId,document:JSON.parse(bundle).notes[0],
      sessionId,name:name.trim().slice(0,100)||"Version",bundle});
  });
}
export async function listVersions(noteId:string) {
  if(!await getNote(noteId))return [];
  return (await db.snapshots.where("noteId").equals(noteId).toArray())
    .filter(v=>v.sessionId===getActiveSessionId()).sort((a,b)=>b.createdAt-a.createdAt);
}
export async function restoreVersion(id:string) {
  const row=await db.snapshots.get(id);
  if(!row||row.sessionId!==getActiveSessionId()||!row.bundle||!await getNote(row.noteId))throw Error("Version unavailable.");
  return restoreLibrary(new File([row.bundle],"version.anote",{type:"application/json"}));
}
