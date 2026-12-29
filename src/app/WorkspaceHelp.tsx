import {useEffect,useRef,useState} from "react";

export function WorkspaceHelp(){
 const dialog=useRef<HTMLDialogElement>(null);
 const [update,setUpdate]=useState(false);
 const [estimate,setEstimate]=useState("");
 useEffect(()=>{
   let alive=true;
   const open=(e:KeyboardEvent)=>{
     if(e.key!=="?"||e.ctrlKey||e.altKey||e.metaKey||document.querySelector('[role="dialog"]')||
       (e.target instanceof HTMLElement&&e.target.closest("input,select,textarea,[contenteditable]")))return;
     e.preventDefault();dialog.current?.showModal();
   };
   window.addEventListener("keydown",open);
   if(navigator.serviceWorker)void navigator.serviceWorker.ready.then(r=>{
     if(!alive)return;
     if(r.waiting)setUpdate(true);
     r.addEventListener("updatefound",()=>{
       const worker=r.installing;
       worker?.addEventListener("statechange",()=>{
         if(alive&&worker.state==="installed"&&r.waiting)setUpdate(true);
       });
     });
   });
   return ()=>{alive=false;window.removeEventListener("keydown",open);};
 },[]);
 return <>
  <button className="help-link" onClick={()=>dialog.current?.showModal()}>Help &amp; shortcuts {update?" · Update ready":"(?)"}</button>
  <dialog className="workspace-help" ref={dialog} aria-labelledby="help-title" onKeyDown={e=>e.stopPropagation()} onToggle={e=>{
    if(!e.currentTarget.open)return;
    void navigator.storage?.estimate?.().then(v=>setEstimate(Math.round((v.usage??0)/1048576)+" MB used on this device")).catch(()=>{});
  }}>
   <form method="dialog"><button className="close-help">Close</button></form>
   <h2 id="help-title">Scribble · Offline help</h2>
   <p>New notes, imports and attachments belong to this tab. Restore the same tab within 5 minutes of closing. After that, temporary notes expire and Scribble removes them when it can run again. Older permanent notes are shared in this browser profile. Use separate profiles on shared devices. Clearing site data erases local notes. Use Backup to keep a separate library file. Export this note saves one .anote. Import restores a copy in a new folder.</p>
   <small>{estimate}</small>
   {update&&<p>Update ready. Wait for Saved, close all Scribble tabs and reopen.</p>}
   <h3>Keyboard</h3>
   <p>Focus the canvas before using drawing shortcuts. Tab moves to controls. Enter or Space activates buttons.</p>
   <dl>{[["B","Toggle Explorer"],["P / H / E","Pen, highlighter, eraser"],["V / T / L / G","Select, text, laser, bucket"],["[ / ] / C","Width down, width up, next color"],["Num 1–4","Select a pen"],["Space + drag","Pan"],["Alt + drag","Resize pen or copy selection"],["Ctrl Z / Ctrl Y","Undo or redo on this page"],["Esc","Cancel drawing or close a menu"]].map(([key,label])=><div key={key}><dt>{key}</dt><dd>{label}</dd></div>)}</dl>
   <h3>Pages &amp; PDF</h3>
   <p>Open the page counter to jump, fit, search PDF text or set a template. Repeat applies the layout to existing and new pages. Only the most recent deleted page can be restored. Export up to 100 pages at a time. Enter a range such as 5-8 for separate PDFs in a ZIP.</p>
   <h3>Drawing</h3><p>Shift-click nodes to move them together. A left-to-right selection encloses objects. Right to left includes touching bounds. Two fingers pan and zoom. Pen only blocks finger drawing.</p>
  </dialog>
 </>;
}

export function useDialogKeys(){
 useEffect(()=>{
   let active:HTMLElement|null=null;
   let previous:HTMLElement|null=null;
   const remember=(e:Event)=>{
     if(e.target instanceof HTMLElement&&!e.target.closest('[role="dialog"]'))previous=e.target;
   };
   const sync=()=>{
     if(typeof document==='undefined')return;
     const dialog=document.querySelector<HTMLElement>('[role="dialog"]');
     if(dialog===active)return;
     if(!dialog&&active&&previous?.isConnected)previous.focus({preventScroll:true});
     active=dialog;
     if(dialog&&!dialog.contains(document.activeElement))dialog.querySelector<HTMLElement>("input,textarea,select,button")?.focus();
   };
   const keys=(e:KeyboardEvent)=>{
     if(!active)return;
     if(e.key==="Escape"){
       e.preventDefault();e.stopPropagation();
       active.querySelector<HTMLButtonElement>(".dialog-actions button[type=button]")?.click();
     }
     if(e.key!=="Tab")return;
     const list=Array.from(active.querySelectorAll<HTMLElement>("button,input,select,textarea,a[href]")).filter(el=>!el.matches(":disabled")&&el.getClientRects().length);
     const edge=e.shiftKey?list[0]:list.at(-1);
     if(document.activeElement===edge){e.preventDefault();(e.shiftKey?list.at(-1):list[0])?.focus();}
   };
   const observer=new MutationObserver(sync);observer.observe(document.body,{subtree:true,childList:true});
   document.addEventListener("focusin",remember);window.addEventListener("keydown",keys,true);
   return ()=>{observer.disconnect();document.removeEventListener("focusin",remember);window.removeEventListener("keydown",keys,true);};
 },[]);
}