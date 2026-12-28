import {test,expect} from "@playwright/test";

function largePdf(){
 const pages=101;
 const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Count "+pages+" /Kids ["+
 Array.from({length:pages},(_,i)=>(3+i*2)+" 0 R").join(" ")+"] >>"];
 for(let i=0;i<pages;i++){
   objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 300] /Resources << >> /Contents "+(4+i*2)+" 0 R >>");
   const stream="0.2 0.4 0.8 rg 10 20 60 70 re f\n"+"% padding for file size\n".repeat(4400);
   objects.push("<< /Length "+stream.length+" >>\nstream\n"+stream+"endstream");
 }
 let pdf="%PDF-1.4\n";const offsets:number[]=[];
 objects.forEach((o,i)=>{offsets.push(pdf.length);pdf+=i+1+" 0 obj\n"+o+"\nendobj\n";});
 const index=pdf.length;
 pdf+="xref\n0 "+(objects.length+1)+"\n0000000000 65535 f \n";
 for(const n of offsets)pdf+=String(n).padStart(10,"0")+" 00000 n \n";
 return Buffer.from(pdf+"trailer\n<< /Size "+(objects.length+1)+" /Root 1 0 R >>\nstartxref\n"+index+"\n%%EOF\n");
}

test("Large PDF opens on page 101 after an offline browser tab restart",async({page,context})=>{
 test.setTimeout(120000);
 const url="/workspace.html";
 await page.goto(url);await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
 const buffer=largePdf();expect(buffer.length).toBeGreaterThan(10000000);
 await page.locator("#workspace-pdf").setInputFiles({name:"large.pdf",mimeType:"application/pdf",buffer});
 await expect(page.getByText("Page 1 / 101")).toBeVisible({timeout:45000});
 await page.getByRole("button",{name:"Page settings"}).click();
 await page.getByLabel("Go to page").fill("101");await page.getByRole("button",{name:"Go",exact:true}).click();
 await expect(page.getByText("Page 101 / 101")).toBeVisible();
 await page.locator(".note-canvas").click({position:{x:90,y:100}});
 await expect(page.locator(".save-indicator")).toContainText(/Saved/i,{timeout:15000});
 await page.close();await context.setOffline(true);
 const reopened=await context.newPage();await reopened.goto(url);
 await expect(reopened.getByText("Page 101 / 101")).toBeVisible({timeout:20000});
 await reopened.getByRole("button",{name:"Export",exact:true}).click();
 await reopened.getByLabel("Page range").fill("100-101");const d=reopened.waitForEvent("download");
 await reopened.getByRole("button",{name:"Export range"}).click();
 const {readFile}=await import("node:fs/promises");
 const bytes=await readFile(await (await d).path());
 expect(bytes.toString("latin1").match(/\/Type \/Page\b/g)).toHaveLength(2);
});

for(const count of [500,5000]){
 test("Frame timing on "+count+" strokes",async({page})=>{
  test.setTimeout(120000);
  await page.goto("/workspace.html");
  await expect(page.locator(".file-row")).toHaveCount(1);
  const elements=Array.from({length:count},(_,i)=>({type:"stroke",width:2,color:"#1599ed",points:[{x:i%900,y:i*31%510},{x:10+i%900,y:10+i*31%510}]}));
  const data={id:"bench",title:"Bench",updatedAt:1,elements};
  page.once("dialog",d=>d.accept());
  await page.locator("#restore-file").setInputFiles({name:"bench.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(data))});
  await page.locator(".file-link").filter({hasText:"Bench"}).click();
  await expect(page.locator(".document-title")).toContainText("Bench");
  await page.waitForTimeout(600);
  const board=page.locator(".note-canvas");
  const b=(await board.boundingBox())!;
  await page.mouse.move(b.x+75,b.y+65);await page.mouse.down();
  const times=await board.evaluate(async c=>{
    const canvas=c as HTMLCanvasElement,r=canvas.getBoundingClientRect(),intervals:number[]=[];
    let last=0;
    for(let i=0;i<130;i++){
      const t=await new Promise<number>(ok=>requestAnimationFrame(ok));
      if(i>=10)intervals.push(t-last);
      last=t;
      for(let k=0;k<4;k++)canvas.dispatchEvent(new PointerEvent("pointermove",{bubbles:true,pointerId:1,pointerType:"mouse",buttons:1,clientX:r.x+75+i*4+k,clientY:r.y+150+65*Math.sin((i*4+k)/20)}));
    }
    return intervals.sort((a,b)=>a-b);
  });
  await page.mouse.up();
  console.log("Frame timing",count,"median",times[59],"p95",times[113]);
  await expect.poll(()=>page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>(ok=>{const q=indexedDB.open("engineering-academic-note");q.onsuccess=()=>ok(q.result);});
    const q=db.transaction("notes").objectStore("notes").getAll();
    return new Promise<number>(ok=>{q.onsuccess=()=>{db.close();ok(q.result.find(n=>n.title==="Bench").document.elements.at(-1).points.length);};});
  }),{timeout:30000}).toBeGreaterThan(400);
 });
}