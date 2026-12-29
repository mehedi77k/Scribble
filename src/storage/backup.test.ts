import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { libraryBlob, restoreLibrary } from "./backup";
import { libraryDb as db } from "./library-db";
import {
  changeSheet, createFolder, createNote, getActiveSessionId, initializeSession,
  listFolders, listNotes, markSessionClosed, savePageElements,
} from "./library-repository";

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  await db.delete();
  await db.open();
  await initializeSession();
});

afterEach(() => {
  markSessionClosed();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function exportData(noteId?: string) {
  const blob = await libraryBlob(false, noteId);
  const reader = new FileReader();
  return new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

it("excludes deleted pages and their attachments from single-note shares", async () => {
  const folder = await createFolder("Private");
  const { id } = await createNote("Shared", folder.id);
  await changeSheet(id, "add");
  await savePageElements(id, 2, [{ type: "image", mediaId: "private", x: 1, y: 2, width: 1, height: 1 }]);
  await changeSheet(id, "delete");
  const shared = JSON.parse(await exportData(id));
  expect(shared.notes[0]).not.toHaveProperty("removedPage");
  expect(shared.notes[0].folderId).toBeNull();
  expect(shared.media).toEqual([]);
  // A recovery backup still needs the attachment, even on a removed page.
  await expect(libraryBlob()).rejects.toThrow("Missing attachment");
});

it("scopes backups and restored records to the current session, including BMP attachments", async () => {
  const folder = await createFolder("Private");
  const { id } = await createNote("Private note", folder.id);
  const original = await exportData();
  expect(original).not.toContain(getActiveSessionId());
  markSessionClosed();
  sessionStorage.clear();
  await initializeSession();
  await expect(libraryBlob(false, id)).rejects.toThrow("Note unavailable");
  expect(JSON.parse(await exportData())).toMatchObject({notes: [], folders: [], media: []});

  const data = JSON.parse(original);
  data.notes[0].elements.push({type: "image", mediaId: "bmp", x: 0, y: 0, width: 1, height: 1});
  data.media.push({id: "bmp", data: "data:image/bmp;base64,Qk06AAAAAAAAADYAAAAoAAAAAQAAAAEAAAABABgAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAD/AA=="});
  const file = Object.assign(new File([], "sample.anote"), {text: async () => JSON.stringify(data)});
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const close = vi.fn();
  vi.stubGlobal("createImageBitmap", async () => ({close}));
  await restoreLibrary(file);
  const sessionId = getActiveSessionId();
  expect(close).toHaveBeenCalledTimes(1);
  expect(await listNotes()).toMatchObject([{sessionId, title: "Private note"}]);
  expect(await listFolders()).toMatchObject([{sessionId}, {sessionId}]);
  expect(await db.assets.toArray()).toMatchObject([{sessionId, mediaType: "image/bmp"}]);
});
