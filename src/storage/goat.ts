import {z} from "zod";
import {CanvasElementSchema,type CanvasElement} from "../domain/models";

const obj=z.record(z.string(),z.unknown());
const page=z.object({layers:z.array(obj).max(500).optional()}).passthrough();
const backup=z.object({format:z.literal("goat-note-backup"),version:z.literal(1),
 notes:z.array(z.object({pages:z.array(page).min(1).max(500),title:z.string().optional(),name:z.string().optional(),pageConfig:obj.optional()})).min(1).max(500)});
const unit=z.number().finite().positive().max(100000);
const point=z.object({x:z.number().finite(),y:z.number().finite(),p:z.number().optional()});
export async function convertGoat(raw:unknown){
 const input=backup.parse(raw),media:{id:string;data:string}[]=[],notes=[];
 const skipped=new Map<string,number>();
 let pages=0,hidden=0,graphs=0,total=0;
 const skip=(key:string)=>skipped.set(key,(skipped.get(key)??0)+1);
 const images=new Map<string,string>();
 async function image(src:unknown){
   if(typeof src!=="string"||!/^data:image\/(png|jpeg|webp|gif);base64,/i.test(src)||src.length>32_000_000)throw Error("Invalid GOAT image");
   const old=images.get(src);if(old)return old;
   const img=new Image();img.src=src;await img.decode();
   if(img.naturalWidth*img.naturalHeight>40000000)throw Error("Image too large");
   const id=crypto.randomUUID();images.set(src,id);media.push({id,data:src});return id;
 }
 for(const note of input.notes){
   const sheets=[];
   for(const p of note.pages){
     if(++pages>2000)throw Error("Too many pages");
     const config=note.pageConfig??{};
     const width=unit.parse(p.width??config.width??config.w??800),height=unit.parse(p.height??config.height??config.h??1100);
     const elements:CanvasElement[]=[];
     const bg=p.bgDataUrl||config.templateDataUrl;
     if(bg)elements.push({type:"image",mediaId:await image(bg),x:0,y:0,width,height,locked:true});
     for(const layer of p.layers?.length?p.layers:[p]){
       const items:{kind:string;v:Record<string,unknown>;z:number}[]=[];
       for(const [kind,list] of Object.entries(layer)){
         if(!["strokes","texts","images","equations","dims","fills"].includes(kind)){
           if(Array.isArray(list)&&kind!=="layers")for(const entry of list)skip(kind+":"+String(entry?.type??"unknown").slice(0,50));
           continue;
         }
         for(const v of z.array(obj).max(10000).parse(list??[])){
           if(++total>100000)throw Error("Too many objects");
           items.push({kind,v,z:Number(v.z??v.zIndex??v._z??0)});
         }
       }
       for(const {kind,v} of items.sort((a,b)=>a.z-b.z)){
         const base={locked:Boolean(v.locked||layer.locked),hidden:layer.visible===false,layerName:String(layer.name??""),
           color:typeof v.color==="string"?v.color:"#243747",alpha:v.opacity??1};
         if(base.hidden)hidden++;
         let el:unknown;
         const box={x:v.x,y:v.y,width:v.w??v.width,height:v.h??v.height};
         if(kind==="images"||kind==="fills"&&(v.src||v.dataUrl)){
           if(v.graphData)graphs++;
           el={...base,...box,type:"image",mediaId:await image(v.src??v.dataUrl)};
         }else if(kind==="strokes"){
           const dash=obj.safeParse(v.dash);
           el={...base,type:"stroke",width:v.width??3,dash:dash.success,dashLength:dash.data?.len,dashGap:dash.data?.gap,
             points:z.array(point).min(1).max(200000).parse(v.points).map(({x,y,p})=>({x,y,force:p}))};
         }else if(kind==="texts")el={...base,type:"text",text:v.text,x:v.x,y:v.y,fontSize:v.fontSize??18,textWidth:v.w??0};
         else if(kind==="equations")el={...base,...box,type:"formula",latex:v.latex};
         else if(kind==="dims"&&v.kind==="length")el={...base,type:"dimension-length",x1:v.x1,y1:v.y1,x2:v.x2,y2:v.y2};
         else if(kind==="dims"&&v.kind==="radius")el={...base,type:"dimension-radius",x1:v.cx,y1:v.cy,x2:v.px,y2:v.py};
         else if(kind==="dims"&&v.kind==="angle")el={...base,type:"dimension-angle",x:v.vx,y:v.vy,radius:v.radius??50,
           ray1Angle:Math.atan2(Number(v.p1y)-Number(v.vy),Number(v.p1x)-Number(v.vx)),ray2Angle:Math.atan2(Number(v.p2y)-Number(v.vy),Number(v.p2x)-Number(v.vx))};
         else {skip(kind+":"+String(v.kind??v.type??"unknown"));continue;}
         elements.push(CanvasElementSchema.parse(el));
       }
     }
     sheets.push({elements,paper:"blank"});
   }
   notes.push({id:crypto.randomUUID(),title:(note.title||note.name||"GOAT Note").slice(0,60),updatedAt:Date.now(),mode:"infinite",sheetNumber:1,elements:sheets[0].elements,sheets});
 }
 const preview=["GOAT Note v1 preview",notes.length+" notes · "+pages+" pages · "+media.length+" images",hidden+" hidden objects · "+graphs+" graphs as images",
 "Unsupported (skipped): "+([...skipped].map(([key,n])=>key+" × "+n).join(", ")||"none"),"Settings unchanged. Import as a new folder?"].join("\n");
 return {preview,data:{format:"scribble-library",version:1,notes,folders:[],media}};
}
