import {liveQuery} from "dexie";
import {useEffect,useRef,useState} from "react";
import {libraryDb} from "./library-db";
import {libraryBlob} from "./backup";

export function FolderSync(){
  const [message,setMessage]=useState("");
  const [running,setRunning]=useState(false);
  const stop=useRef<()=>void>(()=>{});
  useEffect(()=>()=>stop.current(),[]);
  async function start(){
    const pick=(window as Window & {showDirectoryPicker?:(o:{mode:string})=>Promise<FileSystemDirectoryHandle>}).showDirectoryPicker;
    if(!pick){setMessage("Folder access unavailable. Use Backup.");return;}
    try{
      const dir=await pick.call(window,{mode:"readwrite"});
      const name="Scribble-"+crypto.randomUUID().slice(0,12)+".anote";
      let alive=true,busy=false,dirty=false,previous:File|undefined,timer=0;
      const handle=await dir.getFileHandle(name,{create:true});
      setRunning(true);setMessage("Starting folder backup…");
      const fail=()=>{stop.current();setRunning(false);setMessage("Sync paused. Check permissions or external changes. Local notes kept.");};
      async function save(){
        if(!alive||busy)return;
        busy=true;dirty=false;
        try{
          const data=await libraryBlob();
          if(!alive)return;
          const writer=await handle.createWritable();
          try{
            const file=await handle.getFile();
            if(previous?previous.size!==file.size||previous.lastModified!==file.lastModified:file.size!==0)
              throw Error("Conflict");
            await writer.write(data);
            if(!alive){await writer.abort();return;}
            const latest=await handle.getFile();
            if(latest.lastModified!==file.lastModified||latest.size!==file.size)throw Error("Conflict");
            await writer.close();
            previous=await handle.getFile();
            if(alive)setMessage("Saved · "+name);
          }catch(e){await writer.abort().catch(()=>{});throw e;}
        }catch{if(alive)fail();}
        finally{busy=false;if(dirty&&alive)timer=window.setTimeout(save,500);}
      }
      const sub=liveQuery(async()=>Promise.all([libraryDb.notes.toArray(),libraryDb.folders.toArray()])).subscribe({
        next:()=>{dirty=true;clearTimeout(timer);timer=window.setTimeout(save,500);},error:fail
      });
      stop.current=()=>{alive=false;clearTimeout(timer);sub.unsubscribe();};
    }catch(e){if(!(e instanceof DOMException&&e.name==="AbortError"))setMessage("Folder unavailable. Local notes kept.");}
  }
  return <div className="sync-control">
    <button title="One-way library backup while the workspace is open. Creates a new file each session." onClick={()=>{
      if(running){stop.current();setRunning(false);setMessage("");}else void start();
    }}>{running?"Stop folder sync":"Sync library to folder"}</button>
    {message&&<small role="status">{message}</small>}
  </div>;
}