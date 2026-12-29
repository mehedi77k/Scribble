import {PDFDocument,PDFString,degrees} from "pdf-lib";

export interface PdfRasterPage {
  text?:{value:string;x:number;y:number;size:number;matrix?:number[]}[];
  width: number;
  height: number;
  jpeg: Uint8Array;
  links?:{url:string;rect:number[]}[];
}

export function createPdfBlob(pages: PdfRasterPage[]): Blob {
  if (!pages.length || pages.length > 100) {
    throw new Error("PDF export requires between 1 and 100 pages.");
  }
  pages.forEach(page => {
    if (!Number.isInteger(page.width) || page.width < 1 ||
        !Number.isInteger(page.height) || page.height < 1 || !page.jpeg.length) {
      throw new Error("Every exported page must have valid dimensions and JPEG data.");
    }
  });

  const encoder = new TextEncoder();
  const fontId=pages.length*3+3;
  const characters=[...new Set(pages.flatMap(p=>(p.text??[]).flatMap(line=>Array.from(line.value))))];
  const characterIds=new Map(characters.map((char,i)=>[char,i+1]));
  const hex=(n:number)=>n.toString(16).padStart(4,"0");
  const encodeText=(s:string)=>Array.from(s,c=>hex(characterIds.get(c)!)).join("");
  const objects = new Array<number>(fontId+3).fill(0);
  const pageObjectIds = pages.map((_, index) => 3 + index * 3);
  const parts: BlobPart[] = [];
  let byteLength = 0;
  const append = (part: string | ArrayBuffer) => {
    parts.push(part);
    byteLength += typeof part === "string" ? encoder.encode(part).length : part.byteLength;
  };
  const addObject = (id: number, bodyParts: Array<string | ArrayBuffer>) => {
    objects[id] = byteLength;
    append(`${id} 0 obj\n`);
    bodyParts.forEach(append);
    append("\nendobj\n");
  };

  append("%PDF-1.4\n");
  addObject(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
  addObject(2, [`<< /Type /Pages /Kids [${pageObjectIds.map(id => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`]);
  addObject(fontId,[`<< /Type /Font /Subtype /Type0 /BaseFont /ScribbleText /Encoding /Identity-H /DescendantFonts [${fontId+1} 0 R] /ToUnicode ${fontId+2} 0 R >>`]);
  addObject(fontId+1,["<< /Type /Font /Subtype /CIDFontType2 /BaseFont /ScribbleText /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 >>"]);
  let cmap="/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /ScribbleUnicode def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange\\n".replace(/\\n/g,"\n");
  for(let i=0;i<characters.length;i+=100){
    const batch=characters.slice(i,i+100);
    cmap+=batch.length+" beginbfchar\n"+batch.map((char,j)=>"<"+hex(i+j+1)+"> <"+char.split("").map(c=>hex(c.charCodeAt(0))).join("")+">").join("\n")+"\nendbfchar\n";
  }
  cmap+="endcmap CMapName currentdict /CMap defineresource pop end end";
  addObject(fontId+2,[`<< /Length ${encoder.encode(cmap).length} >>\nstream\n`,cmap,"\nendstream"]);
  pages.forEach((page, index) => {
    const pageId = pageObjectIds[index];
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    const widthPoints = (page.width * .75).toFixed(2);
    const heightPoints = (page.height * .75).toFixed(2);
    const text=(page.text??[]).map(line=>{
      const transform=line.matrix??[1,0,0,1,line.x,page.height-line.y-line.size];
      const matrix=transform.map((value,index)=>index>=4?value*.75:value).join(" ");
      return `BT /F0 ${line.size*.75} Tf 3 Tr ${matrix} Tm <${encodeText(line.value)}> Tj ET`;
    }).join("\n");
    const contentBytes = encoder.encode(`q\n${widthPoints} 0 0 ${heightPoints} 0 0 cm\n/Im0 Do\nQ\n${text}`);
    const jpegBuffer = new ArrayBuffer(page.jpeg.length);
    new Uint8Array(jpegBuffer).set(page.jpeg);
    const annotations=(page.links??[]).filter(l=>/^https?:\/\//i.test(l.url)&&l.rect.length===4&&l.rect.every(Number.isFinite)).map(l=>{
      const uri=Array.from(encoder.encode(l.url),b=>b.toString(16).padStart(2,"0")).join("");
      return "<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect ["+l.rect.map(v=>(v*.75).toFixed(2)).join(" ")+"] /A << /S /URI /URI <"+uri+"> >> >>";
    });
    addObject(pageId, [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPoints} ${heightPoints}] `,
      `/Annots [${annotations.join(" ")}] /Resources << /Font << /F0 ${fontId} 0 R >> /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    ]);
    addObject(contentId, [`<< /Length ${contentBytes.length} >>\nstream\n`, contentBytes.buffer, "\nendstream"]);
    addObject(imageId, [
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} `,
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBuffer.byteLength} >>\nstream\n`,
      jpegBuffer,
      "\nendstream",
    ]);
  });
  const xrefOffset = byteLength;
  append(`xref\n0 ${objects.length}\n0000000000 65535 f \n`);
  for (let id = 1; id < objects.length; id++) {
    append(`${String(objects[id]).padStart(10, "0")} 00000 n \n`);
  }
  append(`trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);
  return new Blob(parts, { type: "application/pdf" });
}

export async function preservePdfSource(raster:Blob,source:Uint8Array,pageNumbers:number[],rasters:PdfRasterPage[]=[]) {
  const original=await PDFDocument.load(source);
  const overlays=await PDFDocument.load(await raster.arrayBuffer());
  const output=await PDFDocument.create();
  const originals=await output.copyPages(original,pageNumbers.map(n=>n-1));
  for(let i=0;i<originals.length;i++){
    const page=output.addPage(originals[i]);
    const overlay=await output.embedPage(overlays.getPage(i));
    const rotation=page.getRotation().angle;
    const angle=((rotation%360)+360)%360;
    const swapped=angle===90||angle===270;
    const crop=page.getCropBox();
    const offsetX=crop.x+(angle===90||angle===180?crop.width:0);
    const offsetY=crop.y+(angle===180||angle===270?crop.height:0);
    const raster=rasters[i];
    for(const link of raster?.links??[]){
      const radians=angle*Math.PI/180;
      const corners=[[link.rect[0],link.rect[1]],[link.rect[2],link.rect[3]]].map(([x,y])=>{
        const sx=x/raster.width*(swapped?crop.height:crop.width);
        const sy=y/raster.height*(swapped?crop.width:crop.height);
        return [offsetX+sx*Math.cos(radians)-sy*Math.sin(radians),offsetY+sx*Math.sin(radians)+sy*Math.cos(radians)];
      });
      page.node.addAnnot(output.context.register(output.context.obj({Type:"Annot",Subtype:"Link",Border:[0,0,0],
        Rect:[Math.min(corners[0][0],corners[1][0]),Math.min(corners[0][1],corners[1][1]),Math.max(corners[0][0],corners[1][0]),Math.max(corners[0][1],corners[1][1])],
        A:{S:"URI",URI:PDFString.of(link.url)}})));
    }
    page.drawPage(overlay,{x:offsetX,
      y:crop.y+(angle===180||angle===270?crop.height:0),
      width:swapped?crop.height:crop.width,height:swapped?crop.width:crop.height,rotate:degrees(angle)});
  }
  return new Blob([new Uint8Array(await output.save())],{type:"application/pdf"});
}
