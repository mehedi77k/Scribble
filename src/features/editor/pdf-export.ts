export interface PdfRasterPage {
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
  const objects = new Array<number>(pages.length * 3 + 3).fill(0);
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
  pages.forEach((page, index) => {
    const pageId = pageObjectIds[index];
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    const widthPoints = (page.width * .75).toFixed(2);
    const heightPoints = (page.height * .75).toFixed(2);
    const contentBytes = encoder.encode(`q\n${widthPoints} 0 0 ${heightPoints} 0 0 cm\n/Im0 Do\nQ`);
    const jpegBuffer = new ArrayBuffer(page.jpeg.length);
    new Uint8Array(jpegBuffer).set(page.jpeg);
    const annotations=(page.links??[]).filter(l=>/^https?:\/\//i.test(l.url)&&l.rect.length===4&&l.rect.every(Number.isFinite)).map(l=>{
      const uri=Array.from(encoder.encode(l.url),b=>b.toString(16).padStart(2,"0")).join("");
      return "<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect ["+l.rect.map(v=>(v*.75).toFixed(2)).join(" ")+"] /A << /S /URI /URI <"+uri+"> >> >>";
    });
    addObject(pageId, [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPoints} ${heightPoints}] `,
      `/Annots [${annotations.join(" ")}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`,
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
