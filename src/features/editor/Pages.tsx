import {useEffect,useRef,useState} from "react";
import * as pdfjs from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type {Sheet,CanvasElement,LegacyNoteDocument} from "../../domain/models";
import {getAssetBlob,saveAssetBlob,getPageElements} from "../../storage/library-repository";

export const formats={infinite:"Infinite",a4:"A4 portrait",landscape:"A4 landscape",letter:"US Letter",wide:"16:9",slide:"4:3",custom:"Custom"};
export function dimensions(s?:Partial<Sheet>,mode="infinite"){
 const f=s?.format??mode;
 const [width,height]=({a4:[794,1123],landscape:[1123,794],letter:[816,1056],wide:[1280,720],slide:[1024,768],custom:[s?.width??794,s?.height??1123]} as Record<string,number[]>)[f]??[1200,800];
 return {width,height,fixed:f!=="infinite"};
}
export async function bitmap(id:string){
 const blob=await getAssetBlob(id);
 if(!blob)throw Error("Template missing");
 const image=new Image(),src=URL.createObjectURL(blob);
 try{image.src=src;await image.decode();return image;}finally{URL.revokeObjectURL(src);}
}
async function templateFile(file:File){
 if(file.size>25*1024*1024||!file.size)throw Error("Choose a nonempty file up to 25 MB.");
 const canvas=document.createElement("canvas");
 const ctx=canvas.getContext("2d")!;
 if(file.type==="application/pdf"){
   pdfjs.GlobalWorkerOptions.workerSrc=worker;
   const task=pdfjs.getDocument({data:await file.arrayBuffer()});
   try{
     const doc=await task.promise;
     const n=doc.numPages===1?1:Number(prompt("Template page (1–"+doc.numPages+")","1"));
     if(!Number.isInteger(n)||n<1||n>doc.numPages)throw Error("Invalid page");
     const page=await doc.getPage(n),v=page.getViewport({scale:1});
     const viewport=page.getViewport({scale:2000/Math.max(v.width,v.height)});
     canvas.width=viewport.width;canvas.height=viewport.height;
     await page.render({canvas,canvasContext:ctx,viewport}).promise;
   }finally{await task.destroy();}
 }else{
   if(!/^image\/(png|jpeg|webp)$/.test(file.type))throw Error("Invalid image");
   const img=await createImageBitmap(file);
   const ratio=Math.min(1,2400/Math.max(img.width,img.height));
   canvas.width=Math.max(1,Math.round(img.width*ratio));canvas.height=Math.max(1,Math.round(img.height*ratio));
   ctx.drawImage(img,0,0,canvas.width,canvas.height);img.close();
 }
 return saveAssetBlob(await new Promise<Blob>((ok,bad)=>canvas.toBlob(b=>b?ok(b):bad(Error("Invalid template")),"image/png")));
}

type Props={sheet?:Sheet;mode?:string;hasDeleted:boolean;action:(s:string)=>Promise<void>};
export function LayoutForm({sheet,mode,hasDeleted,action}:Props){
 const [format,setFormat]=useState(sheet?.format??mode??"infinite");
 const [template,setTemplate]=useState(sheet?.template);
 const [loading,setLoading]=useState(false),[error,setError]=useState("");
 const dims=dimensions(sheet,mode);
 return <>
 <form className="layout-form" onSubmit={e=>{
   e.preventDefault();const data=new FormData(e.currentTarget);
   const repeat=data.has("repeat");
   if(repeat&&!confirm("Apply this size, background and template to every page and future pages?"))return;
   void action("layout:"+JSON.stringify({format:template&&format==="infinite"?"a4":format,width:Number(data.get("width")),height:Number(data.get("height")),tone:data.get("tone"),template,repeat}));
 }}>
 <label>Page size<select aria-label="Page size" value={format} onChange={e=>setFormat(e.target.value)}>
 {Object.entries(formats).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 <div hidden={format!=="custom"}>{(["width","height"] as const).map(key=><label key={key}>{key} px<input type="number" name={key} min={96} max={4096} required defaultValue={dims[key]}/></label>)}</div>
 <label>Background<select name="tone" defaultValue={sheet?.tone??"auto"}><option value="auto">Automatic</option><option value="white">White</option><option value="dark">Dark</option></select></label>
 <label className="template-file">Image or PDF template<input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={async e=>{
   const file=e.target.files?.[0];e.target.value="";if(!file)return;
   setLoading(true);setError("");
   try{setTemplate(await templateFile(file));if(format==="infinite")setFormat("a4");}
   catch{setError("Invalid template. Choose PNG, JPEG, WebP or a PDF page up to 25 MB.");}
   finally{setLoading(false);}
 }}/></label>
 {error&&<small role="alert">{error}</small>}
 {template&&<button type="button" onClick={()=>setTemplate(undefined)}>Remove template</button>}
 <label>Repeat on all pages<input type="checkbox" name="repeat" defaultChecked={sheet?.repeat}/></label>
 <button disabled={loading} type="submit">{loading?"Reading…":"Apply layout"}</button>
 </form>
 <button onClick={()=>void action("duplicate")}>Duplicate page</button>
 <button disabled={!sheet} onClick={()=>{if(confirm("Delete this page? Only the last deleted page can be restored."))void action("delete");}}>Delete page</button>
 {hasDeleted&&<button onClick={()=>void action("restore")}>Undo page deletion</button>}
 </>;
}

type BrowserProps={noteId:string;page:number;count:number;sheets?:Sheet[];pdf?:LegacyNoteDocument["pdf"];jump:(n:number)=>void;paint:(ctx:CanvasRenderingContext2D,items:CanvasElement[])=>void};
export function PageBrowser({noteId,page,count,sheets,pdf,jump,paint}:BrowserProps){
 const [start,setStart]=useState(Math.floor((page-1)/6)*6);
 const [query,setQuery]=useState(""),[status,setStatus]=useState("");
 const container=useRef<HTMLDivElement>(null);
 const search=useRef<AbortController|null>(null);
 useEffect(()=>{
   let ended=false,task:ReturnType<typeof pdfjs.getDocument>|undefined;
   async function render(){
     let doc;
     if(pdf){
       const blob=await getAssetBlob(pdf.mediaId);if(!blob||ended)return;
       pdfjs.GlobalWorkerOptions.workerSrc=worker;
       const data=await blob.arrayBuffer();if(ended)return;
       task=pdfjs.getDocument({data});doc=await task.promise;
     }
     for(let i=start;i<Math.min(count,start+6)&&!ended;i++){
       const c=container.current?.querySelectorAll("canvas")[i-start];if(!c)return;
       const ctx=c.getContext("2d")!;
       const s=sheets?.[i];
       const items=s?.elements??await getPageElements(noteId,i+1);
       if(ended)return;
       c.width=150;c.height=160;
       ctx.fillStyle=s?.tone==="dark"?"#111827":"white";ctx.fillRect(0,0,150,160);
       if(doc){
         const p=await doc.getPage(i+1),v=p.getViewport({scale:1}),k=Math.min(150/v.width,160/v.height);
         await p.render({canvas:c,canvasContext:ctx,viewport:p.getViewport({scale:k})}).promise;
         ctx.scale(k*v.width/794,k*v.width/794);
       }else{
         const {width,height}=dimensions(s);
         const k=Math.min(150/width,160/height);ctx.scale(k,k);
         if(s?.template)ctx.drawImage(await bitmap(s.template),0,0,width,height);
       }
       for(const el of items){
         if(el.type==="image"&&!el.hidden)ctx.drawImage(await bitmap(el.mediaId),el.x,el.y,el.width,el.height);
         else paint(ctx,[el]);
       }
     }
   }
   void render().catch(()=>{if(!ended)setStatus("Some thumbnails could not load.");});
   return ()=>{ended=true;void task?.destroy();search.current?.abort();};
 },[count,noteId,start,pdf,sheets,paint]);
 async function find(){
   if(!pdf||!query.trim())return;
   search.current?.abort();const controller=new AbortController();search.current=controller;
   const signal=controller.signal;
   setStatus("Searching…");
   try{
     const blob=await getAssetBlob(pdf.mediaId);if(!blob)throw Error();
     const task=pdfjs.getDocument({data:await blob.arrayBuffer()});
     signal.addEventListener("abort",()=>void task.destroy(),{once:true});
     try{
       const doc=await task.promise;
       for(let i=0;i<count&&!signal.aborted;i++){
         const n=(page+i)%count+1;
         const p=await doc.getPage(n),text=await p.getTextContent();
         if(signal.aborted)return;
         if(text.items.map(o=>"str" in o?o.str:"").join(" ").toLowerCase().includes(query.trim().toLowerCase())){
           setStatus("Match on page "+n);jump(n);return;
         }
       }
       if(!signal.aborted)setStatus("No match in selectable text.");
     }finally{await task.destroy();}
   }catch{if(!signal.aborted)setStatus("Search unavailable.");}
 }
 return <div className="page-browser">
 {pdf&&<form onSubmit={e=>{e.preventDefault();void find();}}><input aria-label="Search PDF" placeholder="Search PDF text" value={query} onChange={e=>setQuery(e.target.value)}/><button>Find next</button></form>}
 <small role="status">{status}</small>
 <div ref={container} className="thumbs">{Array.from({length:Math.min(6,count-start)},(_,i)=><button key={start+i} aria-label={"Open page "+(start+i+1)} aria-current={page===start+i+1?"page":undefined} onClick={()=>jump(start+i+1)}><canvas aria-hidden="true"/>{start+i+1}</button>)}</div>
 <div><button disabled={!start} onClick={()=>setStart(start-6)}>Previous 6</button><button disabled={start+6>=count} onClick={()=>setStart(start+6)}>Next 6</button></div>
 </div>;
}