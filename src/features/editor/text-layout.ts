import type {CanvasElement} from "../../domain/models";

export type TextStyle = "plain"|"heading"|"bullet"|"numbered"|"checklist";
let context: CanvasRenderingContext2D | null = null;
export function textLayout(el: Extract<CanvasElement, {type:"text"}>) {
  const ctx = context ??= document.createElement("canvas").getContext("2d")!;
  const style = el.textStyle || "plain";
  const size = Number(el.fontSize || 18) * (style === "heading" ? 1.35 : 1);
  const font = (style === "heading" ? "bold " : "") + size + "px " + String(el.fontFace || "system-ui") + ", Nirmala UI, sans-serif";
  ctx.font = font;
  const width = Number(el.textWidth || 0);
  const lines: string[] = [];
  String(el.text).split("\n").forEach((line, i) => {
    const prefix = style === "bullet" ? "• " : style === "numbered" ? (i+1)+". " : style === "checklist" ? (el.checkedLines?.includes(i) ? "☑ " : "☐ ") : "";
    let row = prefix;
    for (const word of line.split(/(\s+)/u)) {
      if (width && row.trim() && ctx.measureText(row+word).width > width) { lines.push(row.trimEnd()); row=""; }
      if (width && ctx.measureText(word).width > width) {
        for (const {segment:char} of new Intl.Segmenter(undefined,{granularity:"grapheme"}).segment(word)) {
          if(row && ctx.measureText(row+char).width>width){lines.push(row);row="";}
          row+=char;
        }
      } else row+=word;
    }
    lines.push(row);
  });
  return {font,size,lines,width:width||Math.max(1,...lines.map(line=>ctx.measureText(line).width)),height:lines.length*size*1.4};
}
