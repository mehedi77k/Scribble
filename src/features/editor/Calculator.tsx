import {useState} from "react";
import {calculate} from "./graph";
export function Calculator({insert,close}:{insert:(s:string)=>void;close:()=>void}){
  const [deg,setDeg]=useState(true),[source,setSource]=useState(""),[result,setResult]=useState(""),[error,setError]=useState(false);
  const [memory,setMemory]=useState("");
  const [advanced,setAdvanced]=useState(true);
  const [shift,setShift]=useState(false);
  const [base,setBase]=useState<"DEC"|"HEX"|"BIN"|"OCT">("DEC");
  const [history,setHistory]=useState<string[]>(()=>{
    try{const rows=JSON.parse(localStorage.getItem("scribble-calc")||"[]");return Array.isArray(rows)?rows.filter(v=>typeof v==="string").slice(0,20):[];}catch{return [];}
  });
  const edit=(s:string)=>{setSource(s.slice(0,200));setResult("");setError(false);};
  function solve(){
    try{
      const value=String(calculate(source,deg));
      setResult(value);setError(false);
      const rows=[source+" = "+value+" · "+(deg?"DEG":"RAD"),...history].slice(0,20);
      setHistory(rows);
      try{localStorage.setItem("scribble-calc",JSON.stringify(rows));}catch{/* session history remains */}
    }catch{setError(true);setResult("");}
  }
  return <form className="floating math-pad" aria-label="Calculator panel" onSubmit={e=>{e.preventDefault();solve();}}>
    <div className="calc-heading"><strong>Calculator</strong><button type="button" className={shift?"calc-active":""} onClick={()=>setShift(!shift)}>SHIFT</button><button type="button">ALPHA</button><button type="button" onClick={()=>setDeg(!deg)}>{deg?"DEG":"RAD"}</button><button type="button" onClick={()=>setAdvanced(!advanced)}>{advanced?"FULL":"BASIC"}</button>
    <button type="button" aria-label="Minimize calculator" onClick={close}>−</button></div>
    <input autoFocus aria-label="Calculation" placeholder="sin(30) + 2 × 3" value={source} onChange={e=>edit(e.target.value)}/>
    {error?<span role="alert">Invalid expression or non-real result</span>:<output>{result}</output>}
    <div className="calculator-memory"><button type="button" onClick={()=>setMemory(result)}>STO</button><button type="button" onClick={()=>edit(source+memory)}>RECALL</button><button type="button" onClick={()=>setMemory("")}>MC</button><button type="button" onClick={()=>edit(source+"mod")}>MOD</button><button type="button" onClick={()=>edit(source+"%")}>%</button><button type="button" onClick={()=>edit(source+"!")}>n!</button></div>
    <div className="keys">{(advanced?["sin(","cos(","tan(","asin(","acos(","atan(","sqrt(","log(","ln(","exp(","π","e","(",")","7","8","9","÷","^","4","5","6","×","1","2","3","-","0",".","⌫","+","C"]:["7","8","9","÷","^","4","5","6","×","(","1","2","3","-",")","0",".","⌫","+","C"]).map(k=><button type="button" key={k} onClick={()=>edit(k==="C"?"":k==="⌫"?source.slice(0,-1):k==="ln("?source+"log(":k)}>{k}</button>)}</div>
    <div className="calculator-science"><button type="button" onClick={()=>edit(source+"∫(")}>∫</button><button type="button" onClick={()=>edit(source+"derivative(")}>d/dx</button><button type="button" onClick={()=>edit(source+"sum(")}>Σ</button><button type="button" onClick={()=>edit(source+"abs(")}>|x|</button><button type="button" onClick={()=>edit(source+" fraction ")}>a/b</button><button type="button" onClick={()=>edit(source+" ⇔ ")}>S⇔D</button></div>
    <div><button type="submit">=</button><button type="button" disabled={!result} onClick={()=>insert(source+" = "+result)}>Insert result</button></div>
    <div className="calculator-bases">{(["DEC","HEX","BIN","OCT"] as const).map(item=><button type="button" className={base===item?"calc-active":""} key={item} onClick={()=>setBase(item)}>{item}</button>)}<span>Base {base}</span></div>
    <details><summary>History ({history.length})</summary>{history.map((row,i)=><button key={i} type="button" onClick={()=>edit(row.split(" = ")[0])}>{row}</button>)}</details>
  </form>
}
