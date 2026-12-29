import {useEffect,useState} from "react";
import type {NoteRecord,SnapshotRecord} from "../domain/models";
import {listVersions,notePages,restoreVersion,saveVersion,searchContents,type SearchHit} from "../storage/notebook-tools";
export function NotebookTools({notes,note,busy,onOpen,onRefresh}:{notes:NoteRecord[];note:NoteRecord|null|undefined;busy:boolean;onOpen:(hit:SearchHit)=>Promise<void>;onRefresh:()=>Promise<unknown>}) {
  const [query,setQuery]=useState("");
  const [hits,setHits]=useState<SearchHit[]>([]);
  const [working,setWorking]=useState(false);
  const [error,setError]=useState("");
  const [name,setName]=useState("");
  const [versions,setVersions]=useState<SnapshotRecord[]>([]);
  const [preview,setPreview]=useState<SnapshotRecord|null>(null);
  const [saving,setSaving]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      setHits([]);setError("");setWorking(!!query.trim());
      void searchContents(notes,query,controller.signal,hit=>setHits(old=>[...old,hit]))
        .catch(err=>{if(!controller.signal.aborted)setError(String(err));})
        .finally(()=>{if(!controller.signal.aborted)setWorking(false);});
    },250);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[notes,query]);
  useEffect(()=>{
    let active=true;
    void (note?listVersions(note.id):Promise.resolve([])).then(rows=>{if(active){setPreview(null);setVersions(rows);}}).catch(err=>{if(active)setError(String(err));});
    return ()=>{active=false;};
  },[note]);
  const run=async(action:()=>Promise<unknown>)=>{
    setSaving(true);setError("");
    try{await action();}catch(err){setError(String(err));}finally{setSaving(false);}
  };
  return <details className="notebook-tools">
    <summary>Search, outline &amp; versions</summary>
    <label>Search all content<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Notes and PDF text"/></label>
    {working&&<p role="status">Searching…</p>}
    {!working&&query.trim()&&!hits.length&&<p>No matching content.</p>}
    <ul>{hits.map((hit,i)=><li key={i}><button disabled={busy} onClick={()=>void run(()=>onOpen(hit))}>{hit.title} · Page {hit.page}<small style={{display:"block",whiteSpace:"normal"}}>{hit.text}</small></button></li>)}</ul>
    {note&&<>
      <details><summary>Outline &amp; links</summary>
        {notePages(note).flatMap(p=>p.elements.flatMap((el,i)=>el.type==="text"&&(el.textStyle==="heading"||el.noteLink)?[
          <div key={p.page+":"+i}><button disabled={busy} onClick={()=>void run(()=>onOpen({id:note.id,title:note.title,page:p.page,text:el.text,x:el.x,y:el.y}))}>{el.text.slice(0,80)} · {p.page}</button>
          {el.noteLink&&<button disabled={busy} onClick={()=>void run(()=>onOpen({id:el.noteLink!.id,page:el.noteLink!.page,uid:el.noteLink!.uid,title:"",text:""}))}>Open linked page</button>}</div>
        ]:[]))}
        <p>Backlinks</p>
        {notes.filter(n=>n.trashedAt===null).flatMap(n=>notePages(n).flatMap(p=>p.elements.flatMap((el,i)=>el.type==="text"&&el.noteLink?.id===note.id?[
          <button key={n.id+":"+p.page+":"+i} disabled={busy} onClick={()=>void run(()=>onOpen({id:n.id,title:n.title,page:p.page,text:el.text,x:el.x,y:el.y}))}>{n.title} · Page {p.page}</button>
        ]:[])))}
      </details>
      <details><summary>Versions</summary>
        <p>Versions expire with this session. Download a copy for long-term storage.</p>
        <label>Version name<input maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label>
        <button disabled={busy||saving} onClick={()=>void run(async()=>{await saveVersion(note.id,name);setVersions(await listVersions(note.id));setName("");})}>Save named version</button>
        {versions.map(v=><button key={v.id} disabled={saving} onClick={()=>setPreview(v)}>{v.name} · {new Date(v.createdAt).toLocaleString()}</button>)}
        {preview&&<section aria-label="Version preview"><strong>{preview.name}</strong>
          {notePages({...note,document:preview.document}).map(p=><div key={p.page}>Page {p.page} · {p.elements.length} objects
            <p style={{whiteSpace:"pre-wrap"}}>{p.elements.filter(el=>el.type==="text").map(el=>el.text).join("\n")}</p></div>)}
          <button disabled={busy||saving} onClick={()=>void run(async()=>{await restoreVersion(preview.id);await onRefresh();})}>Restore as a new copy</button>
        </section>}
      </details>
    </>}
    {error&&<p role="alert">{error}</p>}
  </details>;
}
