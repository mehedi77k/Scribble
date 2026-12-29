import {beforeEach,it,expect,vi} from "vitest";
import {libraryDb} from "./library-db";
import {createNote,initializeSession,markSessionClosed,removeExpiredSessionNotes,savePageElements} from "./library-repository";
import {listVersions,saveVersion,searchContents,type SearchHit} from "./notebook-tools";
beforeEach(async()=>{
  markSessionClosed();sessionStorage.clear();localStorage.clear();
  await libraryDb.delete();await libraryDb.open();await initializeSession(1000);
});
it("finds Bengali text on its page and excludes other sessions",async()=>{
  const note=await createNote("Research");
  await savePageElements(note.id,1,[{type:"text",x:20,y:30,text:"আমার বাংলা লেখা"}]);
  const fresh=(await libraryDb.notes.get(note.id))!;
  const hits:SearchHit[]=[];
  await searchContents([fresh],"বাংলা",new AbortController().signal,h=>hits.push(h));
  expect(hits).toMatchObject([{page:1,x:20,y:30}]);
  await libraryDb.notes.update(note.id,{sessionId:"another"});
  const hidden:SearchHit[]=[];
  await searchContents([fresh],"বাংলা",new AbortController().signal,h=>hidden.push(h));
  expect(hidden).toEqual([]);
});
it("keeps versions isolated and deletes them at session expiry",async()=>{
  const note=await createNote("Private");
  await saveVersion(note.id,"Draft");
  expect(await listVersions(note.id)).toMatchObject([{name:"Draft"}]);
  markSessionClosed(2000);
  await initializeSession(302000);await removeExpiredSessionNotes(302000);
  expect(await listVersions(note.id)).toEqual([]);
  expect(await libraryDb.snapshots.count()).toBe(0);
});
it("cancels search before reading notes",async()=>{
  const controller=new AbortController();controller.abort();
  const hit=vi.fn();
  await searchContents([await createNote("Private")],"Private",controller.signal,hit);
  expect(hit).not.toHaveBeenCalled();
});
