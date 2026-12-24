import { beforeEach, describe, expect, it } from "vitest";
import { libraryDb } from "./library-db";
import { migrateLegacyWorkspace } from "./legacy-migration";

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error(`Database ${name} is blocked.`));
  });
}

beforeEach(async () => {
  localStorage.clear();
  await libraryDb.delete();
  await libraryDb.open();
  await deleteDatabase("scribble-media");
});

describe("legacy workspace migration", () => {
  it("copies valid editable notes and their page projection without changing the source", async () => {
    const source = [{
      id: "legacy-note-1",
      title: "Beam analysis",
      createdAt: 100,
      updatedAt: 200,
      mode: "infinite",
      elements: [{ type: "line", x1: 10, y1: 20, x2: 90, y2: 80 }],
    }];
    const raw = JSON.stringify(source);
    localStorage.setItem("scribble-workspace-v1", raw);

    const first = await migrateLegacyWorkspace();
    const second = await migrateLegacyWorkspace();
    const note = await libraryDb.notes.get("legacy-note-1");

    expect(first).toEqual({ notesImported: 1, notesUpdated: 0, assetsImported: 0 });
    expect(second).toEqual({ notesImported: 0, notesUpdated: 0, assetsImported: 0 });
    expect(note?.title).toBe("Beam analysis");
    expect(note?.createdAt).toBe(100);
    expect(await libraryDb.pages.count()).toBe(1);
    expect(await libraryDb.objects.count()).toBe(1);
    expect((await libraryDb.objects.toCollection().first())?.element.type).toBe("line");
    expect(localStorage.getItem("scribble-workspace-v1")).toBe(raw);
  });

  it("does not import a note whose attachment is missing", async () => {
    const raw = JSON.stringify([{
      id: "legacy-image-note",
      title: "Image note",
      updatedAt: 200,
      mode: "infinite",
      elements: [{
        type: "image",
        mediaId: "missing-image",
        x: 10,
        y: 20,
        width: 80,
        height: 60,
      }],
    }]);
    localStorage.setItem("scribble-workspace-v1", raw);

    await expect(migrateLegacyWorkspace()).rejects.toThrow(/attachment.*missing/i);
    expect(await libraryDb.notes.count()).toBe(0);
    expect(localStorage.getItem("scribble-workspace-v1")).toBe(raw);
  });

  it("does not import malformed data or mark it as migrated", async () => {
    localStorage.setItem("scribble-workspace-v1", JSON.stringify([{ id: "bad", title: "Broken" }]));

    await expect(migrateLegacyWorkspace()).rejects.toThrow(/invalid/);
    expect(await libraryDb.notes.count()).toBe(0);
    expect(localStorage.getItem("scribble-workspace-v1")).toBeTruthy();
  });
});

