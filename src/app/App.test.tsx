import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "./App";
import { libraryDb } from "../storage/library-db";

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState({scribbleLibrary:true}, "");
  await libraryDb.delete();
  await libraryDb.open();
});

describe("Phase 1 notebook library", () => {
  it("creates and persists a note with library metadata", async () => {
    render(<App />);
    await screen.findByText("Nothing here yet");

    fireEvent.click(screen.getByRole("button", { name: "Create your first note" }));
    const title = await screen.findByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Statics review" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Tags" }), {
      target: { value: "engineering, exam" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));

    await waitFor(async () => {
      const note = await libraryDb.notes.toCollection().first();
      expect(note?.title).toBe("Statics review");
      expect(note?.tags).toEqual(["engineering", "exam"]);
    });
    expect(sessionStorage.getItem("engineering-academic-active-note-v1")).toBeTruthy();
  });
});

