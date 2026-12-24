import {z} from "zod";
import type {Point} from "../../rendering/coordinates";

export const inkKey="scribble-ink-v1";
export const palette=["#243747","#1599ed","#e8a522","#f36473","#10b981","#a78bfa","#e879f9","#ffffff"];
const pen=z.object({
  name:z.string().max(24),color:z.string().regex(/^#[0-9a-f]{6}$/i),
  width:z.number().min(1).max(24),opacity:z.number().min(5).max(100),pressure:z.boolean()
});
const settings=z.object({
  pens:z.array(pen).length(4),active:z.number().int().min(0).max(3),
  radius:z.number().min(2).max(60),penOnly:z.boolean()
});
export type Pen=z.infer<typeof pen>;
export function loadInk():z.infer<typeof settings>{
  try{return settings.parse(JSON.parse(localStorage.getItem(inkKey)??"null"));}
  catch{return {active:0,radius:10,penOnly:false,pens:["Graphite","Azure","Amber","Coral"].map((name,i)=>({
    name,color:palette[i],opacity:100,width:3,pressure:true
  }))};}
}

export type Sample=Point & {force?:unknown};
// One filled outline keeps overlapping segments at the same opacity.
export function paintInk(ctx:CanvasRenderingContext2D,points:Sample[]){
  const radius=(p:Sample)=>ctx.lineWidth*.5*(typeof p.force==="number" && p.force>0 && p.force<=1 ? .25+1.5*p.force : 1);
  ctx.beginPath();
  if(points.length>1 && !points.some(p=>typeof p.force==="number")){
    ctx.moveTo(points[0].x,points[0].y);
    for(let i=1;i<points.length;i++)ctx.lineTo(points[i].x,points[i].y);
    ctx.stroke();
    return;
  }
  for(let i=0;i<points.length;i++){
    const b=points[i],r=radius(b);
    ctx.moveTo(b.x+r,b.y);
    ctx.arc(b.x,b.y,r,0,2*Math.PI);
    if(!i)continue;
    const a=points[i-1],s=radius(a),d=Math.hypot(b.x-a.x,b.y-a.y);
    if(!d)continue;
    const x=(a.y-b.y)/d,y=(b.x-a.x)/d;
    ctx.moveTo(a.x+x*s,a.y+y*s);
    ctx.lineTo(a.x-x*s,a.y-y*s);
    ctx.lineTo(b.x-x*r,b.y-y*r);
    ctx.lineTo(b.x+x*r,b.y+y*r);
    ctx.closePath();
  }
  ctx.fill();
}
