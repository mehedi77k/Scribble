import {useEffect,useRef,useState} from "react";
import {createWorker,type Worker} from "tesseract.js";
export function OcrPanel({capture,insert,close}:{capture:()=>HTMLCanvasElement|null;insert:(text:string)=>void;close:()=>void}) {
  const worker=useRef<Worker|null>(null);
  const active=useRef(true);
  const [language,setLanguage]=useState("eng+ben");
  const [text,setText]=useState("");
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{active.current=true;return ()=>{active.current=false;void worker.current?.terminate();};},[]);
  const recognize=async()=>{
    const image=capture();
    if(!image)return;
    setBusy(true);setError("");setStatus("Loading local OCR");
    let task:Worker|undefined;
    try{
      task=await createWorker(language,1,{workerPath:"/vendor/ocr/worker.min.js",corePath:"/vendor/ocr/tesseract-core-lstm.wasm.js",
        langPath:"/vendor/ocr",cacheMethod:"none",workerBlobURL:false,
        logger:message=>{if(active.current)setStatus(message.status+" "+Math.round(message.progress*100)+"%");}});
      worker.current=task;
      if(!active.current)return;
      const result=await task.recognize(image);
      if(active.current)setText(result.data.text);
    }catch(err){if(active.current)setError(String(err));}
    finally{await task?.terminate();worker.current=null;if(active.current){setBusy(false);setStatus("");}}
  };
  return <div className="dialog-backdrop"><section className="library-dialog canvas-authoring-dialog" role="dialog" aria-modal="true" aria-label="Local OCR">
    <h2>Read visible canvas text</h2><p>Position the text in view, then recognize. Review and correct the result before inserting. Handwriting recognition may be inaccurate.</p>
    <label>Language<select disabled={busy} value={language} onChange={e=>setLanguage(e.target.value)}><option value="eng+ben">বাংলা + English</option><option value="eng">English</option><option value="ben">বাংলা</option></select></label>
    <button disabled={busy} onClick={()=>void recognize()}>Recognize visible area</button>
    {status&&<p role="status">{status}</p>}{error&&<p role="alert">{error}</p>}
    <label>Corrected text<textarea rows={10} value={text} onChange={e=>setText(e.target.value)}/></label>
    <div className="dialog-actions"><button onClick={close}>Close</button><button disabled={busy||!text.trim()} onClick={()=>{insert(text);close();}}>Insert corrected text</button></div>
  </section></div>;
}
