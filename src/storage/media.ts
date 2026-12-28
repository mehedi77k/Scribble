import type {AssetRecord} from "../domain/models";
// IndexedDB in private WebKit contexts can reject Blob/File values.
export function toBlob(record:Pick<AssetRecord,"blob"|"mediaType">){
  return record.blob instanceof ArrayBuffer?new Blob([record.blob],{type:record.mediaType}):record.blob;
}
export async function forStorage(blob:Blob){
  return typeof blob.arrayBuffer==="function"?blob.arrayBuffer():blob;
}
