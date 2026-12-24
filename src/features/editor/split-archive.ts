// ZIP with stored entries. Each PDF already contains compressed JPEG data.
export async function splitArchive(files:{name:string;blob:Blob}[]){
 const parts:BlobPart[]=[],directory:BlobPart[]=[];
 const table=Uint32Array.from({length:256},(_,i)=>{
   for(let n=0;n<8;n++)i=(i>>>1)^((i&1)?0xedb88320:0);
   return i;
 });
 function header(...values:number[]){
   const b=new ArrayBuffer(values.length*2),v=new DataView(b);
   values.forEach((n,i)=>v.setUint16(2*i,n,true));return b;
 }
 let offset=0,size=0;
 for(const file of files){
   const bytes=new Uint8Array(await file.blob.arrayBuffer()),name=new TextEncoder().encode(file.name);
   let crc=0xffffffff;
   for(const byte of bytes)crc=(crc>>>8)^table[(crc^byte)&255];
   crc^=0xffffffff;
   const n=bytes.length;
   const fields=[20,0,0,0,33,crc,crc>>>16,n,n>>>16,n,n>>>16,name.length,0];
   parts.push(header(0x4b50,0x0403,...fields),name,file.blob);
   directory.push(header(0x4b50,0x0201,20,...fields,0,0,0,0,0,offset,offset>>>16),name);
   offset+=30+name.length+n;size+=46+name.length;
 }
 return new Blob([...parts,...directory,header(0x4b50,0x0605,0,0,files.length,files.length,size,size>>>16,offset,offset>>>16,0)],{type:"application/zip"});
}