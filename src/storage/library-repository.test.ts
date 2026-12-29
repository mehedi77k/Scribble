import { migrateLegacyWorkspace } from "./legacy-migration";
import { beforeEach, describe, expect, it } from "vitest";
import { libraryDb } from "./library-db";
import {
  changeSheet,
  getActiveSessionId,
  getAssetBlob,
  getNote,
  getPageElements,
  initializeSession,
  listFolders,
  maintainSession,
  markSessionClosed,
  removeExpiredSessionNotes,
  saveAssetBlob,
  createFolder,
  updateNoteMetadata,
  createNote,
  deleteFolder,
  listNotes,
  moveFolder,
  moveNote,
  permanentlyDeleteNote,
  restoreNote,
  savePageElements,
  setFavorite,
  trashNote,
} from "./library-repository";

beforeEach(async () => {
  markSessionClosed();
  sessionStorage.clear();
  localStorage.clear();
  await libraryDb.delete();
  await libraryDb.open();
});

describe("library repository", () => {
  it("does not let concurrent metadata changes roll back page edits", async () => {
    const note = await createNote("Paper");
    await Promise.all([
      changeSheet(note.id, "add", note.updatedAt),
      setFavorite(note.id, true),
      updateNoteMetadata(note.id, { title: "Renamed" }),
    ]);
    const fresh = await getNote(note.id);
    expect(fresh?.document).toMatchObject({ title: "Renamed", favorite: true, sheetNumber: 2 });
    expect(fresh?.document.sheets).toHaveLength(2);
  });

  it("restores the same tab within five minutes and keeps other tabs independent", async () => {
    const old = await createNote("Preserved");
    await initializeSession(1_000);
    const session = getActiveSessionId();
    const folder = await createFolder("Private");
    await moveNote(old.id, folder.id);
    expect((await getNote(old.id))?.folderId).toBe(folder.id);
    const file = new File(["test"], "file.pdf", { type: "application/pdf" });
    const note = await createNote("Temporary", folder.id, { file, pageCount: 2 });
    const pdf = note.document.pdf!.mediaId;
    const orphan = await saveAssetBlob(file);
    await savePageElements(note.id, 1, [{ type: "stroke", points: [{ x: 1, y: 2 }] }]);
    expect(localStorage.getItem("scribble-workspace-v1")).not.toContain(note.id);
    markSessionClosed(2_000);
    await initializeSession(301_999);
    expect(getActiveSessionId()).toBe(session);
    expect(await getPageElements(note.id)).toHaveLength(1);
    expect(await getAssetBlob(pdf)).toBeDefined();

    markSessionClosed(302_000);
    sessionStorage.clear();
    await initializeSession(303_000);
    expect(getActiveSessionId()).not.toBe(session);
    expect((await listNotes()).map(n => n.id)).toEqual([old.id]);
    expect(await getNote(note.id)).toBeUndefined();
    expect(await listFolders()).toEqual([]);
    expect(await getPageElements(note.id)).toEqual([]);
    expect(await getAssetBlob(pdf)).toBeUndefined();
    expect(await getAssetBlob(orphan)).toBeUndefined();
    await expect(savePageElements(old.id, 1, [{
      type: "image", mediaId: pdf, x: 0, y: 0, width: 1, height: 1,
    }])).rejects.toThrow(/attachment unavailable/i);
    await expect(setFavorite(note.id, true)).rejects.toThrow();
    await permanentlyDeleteNote(note.id);
    await removeExpiredSessionNotes(601_999);
    expect(await libraryDb.notes.get(note.id)).toBeDefined();
    expect(await maintainSession(602_000)).toBe(true);
    expect(await libraryDb.notes.get(note.id)).toBeUndefined();
    expect(await libraryDb.folders.count()).toBe(0);
    expect(await libraryDb.assets.count()).toBe(0);
    expect(await libraryDb.assetLinks.count()).toBe(0);
    expect(await libraryDb.objects.count()).toBe(0);
    expect(await libraryDb.pages.count()).toBe(1);
    expect(await getNote(old.id)).toMatchObject({folderId:null,document:{folderId:null}});
  });

  it("rejects a stale restored tab and preserves attachments shared with older notes", async () => {
    const permanent = await createNote("Permanent");
    await initializeSession(1_000);
    const mediaId = await saveAssetBlob(new Blob(["image"]));
    const image = { type: "image" as const, mediaId, x: 0, y: 0, width: 100, height: 100 };
    const temp = await createNote("Temporary");
    await savePageElements(temp.id, 1, [image]);
    await savePageElements(permanent.id, 1, [image]);
    markSessionClosed(2_000);
    await initializeSession(302_000);
    expect(getActiveSessionId()).not.toBe(temp.sessionId);
    await removeExpiredSessionNotes(302_000);
    expect(await libraryDb.notes.get(temp.id)).toBeUndefined();
    expect(await getAssetBlob(mediaId)).toBeDefined();
    expect(await libraryDb.assetLinks.count()).toBe(1);
  });

  it("removes old mirrored session documents and PDFs without reimporting them", async () => {
    const file = new File(["old"], "old.pdf", { type: "application/pdf" });
    const old = await createNote("Old temporary note", null, { file, pageCount: 1 });
    const pdf = old.document.pdf!.mediaId;
    const key = "scribble-workspace-v1";
    const mirror = JSON.stringify([{ ...old.document, updatedAt: old.updatedAt + 5_000 }]);
    localStorage.setItem(key, mirror);
    await libraryDb.notes.update(old.id, { sessionId: "abandoned" });
    localStorage.setItem("scribble-session-closures", JSON.stringify({ abandoned: 1_000 }));
    await initializeSession(301_000);
    expect((await migrateLegacyWorkspace()).notesUpdated).toBe(0);
    expect(await getNote(old.id)).toBeUndefined();
    await removeExpiredSessionNotes(301_000);
    expect(await libraryDb.assets.get(pdf)).toBeUndefined();
    expect(localStorage.getItem(key)).toBe("[]");
    const mirroredPdf = await new Promise((resolve, reject) => {
      const req = indexedDB.open("scribble-media");
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const read = req.result.transaction("assets").objectStore("assets").get(pdf);
        read.onerror = () => reject(read.error);
        read.onsuccess = () => resolve(read.result);
        req.result.close();
      };
    });
    expect(mirroredPdf).toBeUndefined();
    localStorage.setItem(key, mirror);
    await migrateLegacyWorkspace();
    expect(await listNotes()).toHaveLength(0);
  });

  it("keeps same-title notes independent and supports note lifecycle operations", async () => {
    const first = await createNote("Lab notes");
    const second = await createNote("Lab notes");
    expect(first.id).not.toBe(second.id);

    const folder = await createFolder("Engineering");
    await moveNote(first.id, folder.id);
    await setFavorite(first.id, true);
    await trashNote(first.id);
    expect((await libraryDb.notes.get(first.id))?.trashedAt).not.toBeNull();

    await restoreNote(first.id);
    const restored = await libraryDb.notes.get(first.id);
    expect(restored?.trashedAt).toBeNull();
    expect(restored?.folderId).toBe(folder.id);
    expect(restored?.favorite).toBe(true);
    expect((await listNotes()).length).toBe(2);

    await trashNote(first.id);
    await permanentlyDeleteNote(first.id);
    expect(await libraryDb.notes.get(first.id)).toBeUndefined();
    expect(await libraryDb.notes.get(second.id)).toBeDefined();
  });

  it("prevents folder cycles and refuses to remove a non-empty folder", async () => {
    const parent = await createFolder("Course");
    const child = await createFolder("Mechanics", parent.id);
    await expect(moveFolder(parent.id, child.id)).rejects.toThrow(/inside itself/);
    await expect(deleteFolder(parent.id)).rejects.toThrow(/contents/);

    await moveFolder(child.id, null);
    await deleteFolder(parent.id);
    expect(await libraryDb.folders.get(parent.id)).toBeUndefined();
    expect((await libraryDb.folders.get(child.id))?.parentId).toBeNull();
  });

  it("rejects duplicate sibling folder names", async () => {
    await createFolder("Research");
    await expect(createFolder("research")).rejects.toThrow(/already exists/);
  });

  it("saves editable page data and mirrors the note into legacy storage", async () => {
    const note = await createNote("Synced drawing");
    const elements = [{
      type: "stroke" as const,
      points: [{ x: 10, y: 20 }, { x: 40, y: 50 }],
      color: "#123456",
      width: 3,
    }];

    expect(await savePageElements(note.id, 1, elements)).toBeNull();
    expect((await libraryDb.notes.get(note.id))?.document.elements).toEqual(elements);
    expect((await libraryDb.pages.get(`${note.id}:1`))?.elements).toEqual(elements);
    expect((await libraryDb.objects.where("noteId").equals(note.id).toArray()).map(object => object.element))
      .toEqual(elements);
    const legacyNotes = JSON.parse(localStorage.getItem("scribble-workspace-v1") ?? "[]");
    expect(legacyNotes[0].elements).toEqual(elements);
  });

  it("does not overwrite a newer legacy edit while saving the workspace copy", async () => {
    const note = await createNote("Conflict note");
    const newerLegacyNote = {
      ...note.document,
      title: "Edited in legacy",
      updatedAt: note.updatedAt + 1000,
    };
    const legacyRaw = JSON.stringify([newerLegacyNote]);
    localStorage.setItem("scribble-workspace-v1", legacyRaw);

    const warning = await savePageElements(note.id, 1, [{
      type: "stroke",
      points: [{ x: 1, y: 2 }],
    }]);

    expect(warning).toMatch(/legacy copy is newer/i);
    expect(localStorage.getItem("scribble-workspace-v1")).toBe(legacyRaw);
    expect((await libraryDb.notes.get(note.id))?.document.elements).toHaveLength(1);
  });
});


it("mirrors renamed notes and prevents stale reimport after permanent deletion", async () => {
  const n = await createNote("Original");
  await updateNoteMetadata(n.id, { title: "Updated", tags: ["lab"] });
  const key = "scribble-workspace-v1";
  const saved = localStorage.getItem(key)!;
  expect(JSON.parse(saved)[0]).toMatchObject({ title: "Updated", tags: ["lab"] });
  await trashNote(n.id);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual([]);
  await restoreNote(n.id);
  expect(JSON.parse(localStorage.getItem(key)!)[0].id).toBe(n.id);
  await trashNote(n.id);
  await permanentlyDeleteNote(n.id);
  localStorage.setItem(key, saved);
  await migrateLegacyWorkspace();
  expect(await listNotes()).toEqual([]);
});
