import { migrateLegacyWorkspace } from "./legacy-migration";
import { beforeEach, describe, expect, it } from "vitest";
import { libraryDb } from "./library-db";
import {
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
  localStorage.clear();
  await libraryDb.delete();
  await libraryDb.open();
});

describe("library repository", () => {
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
