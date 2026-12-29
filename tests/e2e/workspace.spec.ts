import {PDFDocument} from "pdf-lib";
import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

function createTwoPagePdf(): Uint8Array {
  const pageOne = "1 0 0 rg 10 140 60 50 re f BT /F1 18 Tf 20 100 Td (Page One) Tj ET";
  const pageTwo = "0 0 1 rg 10 140 60 50 re f BT /F1 18 Tf 20 100 Td (Page Two) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${pageOne.length} >>\nstream\n${pageOne}\nendstream`,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 7 0 R >>",
    `<< /Length ${pageTwo.length} >>\nstream\n${pageTwo}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(new TextEncoder().encode(pdf).length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = new TextEncoder().encode(pdf).length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach(offset => { pdf += `${String(offset).padStart(10, "0")} 00000 n \n`; });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

async function savedElements(page: import("@playwright/test").Page): Promise<unknown[]> {
  return page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("engineering-academic-note");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = database.transaction("notes", "readonly");
    const request = transaction.objectStore("notes").getAll();
    const records = await new Promise<unknown[]>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as unknown[]);
      request.onerror = () => reject(request.error);
    });
    database.close();
    for (const record of records) {
      if (typeof record !== "object" || record === null || !("document" in record)) continue;
      const document = record.document;
      if (typeof document !== "object" || document === null || !("elements" in document)) continue;
      if (Array.isArray(document.elements)) return document.elements as unknown[];
    }
    return [];
  });
}

async function savedElementCount(page: import("@playwright/test").Page): Promise<number> {
  return (await savedElements(page)).length;
}

// Start library fixtures on the sole public URL, with the same history state as Open library.
async function startLibrary(page: import("@playwright/test").Page) {
  await page.addInitScript(() => history.replaceState({scribbleLibrary:true}, ""));
  await page.goto("/");
  await expect(page.locator(".save-indicator")).toContainText(/saved/i);
}

async function seedPermanentNote(page: import("@playwright/test").Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("scribble-workspace-v1") !== null) return;
    localStorage.setItem("scribble-workspace-v1", JSON.stringify([{
      id:"original", title:"Original", mode:"infinite", createdAt:100, updatedAt:200, elements:[]
    }]));
  });
}

test("shows the notebook library", async ({ page }) => {
  await startLibrary(page);

  await expect(
    page.getByRole("link", { name: "Scribble home" }),
  ).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Notebook library" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Note inspector" })).toBeVisible();
});

test("opens the canvas and persists drawing, undo, redo, zoom, and reload", async ({ page }) => {
  await startLibrary(page);
  await page.getByRole("button", { name: "Create your first note" }).click();
  await page.getByRole("button", { name: "Open canvas: Note 1" }).click();

  const canvas = page.locator("canvas[aria-label='Editable note canvas']");
  await expect(canvas).toBeVisible();
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) return;

  await page.mouse.move(bounds.x + 60, bounds.y + 60);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 150, bounds.y + 95, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => savedElementCount(page)).toBe(1);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => savedElementCount(page)).toBe(0);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect.poll(() => savedElementCount(page)).toBe(1);

  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(page.locator(".zoom-readout")).toHaveText("120%");
  await page.reload();
  await page.getByRole("button", { name: "Open canvas: Note 1" }).click();
  await expect.poll(() => savedElementCount(page)).toBe(1);
  await expect(page.locator(".zoom-readout")).toHaveText("120%");
  await page.getByRole("button",{name:"Reset view"}).click();
  await expect(page.locator(".zoom-readout")).toHaveText("100%");
});

test("moves a selected stroke, erases only the hit stroke, pans, and cancels a draft", async ({ page }) => {
  await startLibrary(page);
  await page.getByRole("button", { name: "Create your first note" }).click();
  await page.getByRole("button", { name: "Open canvas: Note 1" }).click();
  const canvas = page.locator("canvas[aria-label='Editable note canvas']");
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) return;

  for (const [startX, endX] of [[60, 110], [210, 260]]) {
    await page.mouse.move(bounds.x + startX, bounds.y + 60);
    await page.mouse.down();
    await page.mouse.move(bounds.x + endX, bounds.y + 60, { steps: 5 });
    await page.mouse.up();
  }
  await expect.poll(() => savedElementCount(page)).toBe(2);

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.mouse.move(bounds.x + 85, bounds.y + 60);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 115, bounds.y + 100, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => savedElementCount(page)).toBe(2);
  await expect.poll(async () => {
    const elements = await savedElements(page);
    const first = elements[0] as { points?: Array<{ x: number; y: number }> };
    return first.points?.[0]?.x;
  }).toBe(90);

  await page.getByRole("button", { name: "Eraser", exact:true }).click();
  await page.mouse.click(bounds.x + 115, bounds.y + 100);
  await expect.poll(() => savedElementCount(page)).toBe(1);
  const remaining = await savedElements(page);
  expect((remaining[0] as { points: Array<{ x: number }> }).points[0].x).toBe(210);

  await page.getByRole("button", { name: "Pan" }).click();
  await page.mouse.move(bounds.x + 350, bounds.y + 180);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 370, bounds.y + 190, { steps: 3 });
  await page.mouse.up();
  await expect.poll(() => savedElementCount(page)).toBe(1);

  await page.getByRole("button", { name: "Pen", exact:true }).click();
  await canvas.focus();
  await page.mouse.move(bounds.x + 320, bounds.y + 200);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 340, bounds.y + 220);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(() => savedElementCount(page)).toBe(1);
});

test("creates editable shapes, images, formulas, and restricted graphs", async ({ page }) => {
  await startLibrary(page);
  await page.getByRole("button", { name: "Create your first note" }).click();
  await page.getByRole("button", { name: "Open canvas: Note 1" }).click();
  const canvas = page.locator("canvas[aria-label='Editable note canvas']");
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) return;

  await page.getByRole("button", { name: "Rectangle" }).click();
  await page.mouse.move(bounds.x + 50, bounds.y + 50);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 100, bounds.y + 90, { steps: 3 });
  await page.mouse.up();
  await expect.poll(() => savedElementCount(page)).toBe(1);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.mouse.click(bounds.x + 75, bounds.y + 70);
  await page.getByRole("button", { name: "Rotate selection 90 degrees" }).click();
  await expect.poll(async () => {
    const rectangle = (await savedElements(page))[0] as { transform?: number[] };
    return rectangle.transform;
  }).toEqual([0, 1, -1, 0]);

  await page.getByRole("button", { name: "Formula" }).click();
  await page.getByLabel("LaTeX").fill("x^2");
  await page.getByRole("button", { name: "Render formula" }).click();
  await expect.poll(async () => (await savedElements(page)).filter(element =>
    (element as { type?: string }).type === "formula",
  ).length, { timeout: 15000 }).toBe(1);

  await page.getByRole("button", { name: "Edit formula" }).click();
  await page.getByLabel("LaTeX").fill("x+1");
  await page.getByRole("button", { name: "Render formula" }).click();
  await expect.poll(async () => {
    const formula = (await savedElements(page)).find(element =>
      (element as { type?: string }).type === "formula",
    ) as { latex?: string } | undefined;
    return formula?.latex;
  }, { timeout: 15000 }).toBe("x+1");

  await page.getByRole("button", { name: "Graph", exact:true }).click();
  await page.getByRole("button", { name: "Create graph" }).click();
  await expect.poll(async () => (await savedElements(page)).filter(element =>
    (element as { type?: string }).type === "graph",
  ).length, { timeout: 15000 }).toBe(1);

  const imageBytes = await page.evaluate(async () => {
    const source = document.createElement("canvas");
    source.width = 2;
    source.height = 2;
    const context = source.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable.");
    context.fillStyle = "#cc3344";
    context.fillRect(0, 0, 2, 2);
    const blob = await new Promise<Blob>((resolve, reject) =>
      source.toBlob(value => value ? resolve(value) : reject(new Error("Could not encode the image.")), "image/png"),
    );
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await page.getByRole("button", { name: "Insert image" }).click();
  await page.getByLabel("Choose image to insert").setInputFiles({
    name: "canvas-test.png",
    mimeType: "image/png",
    buffer: Buffer.from(imageBytes),
  });
  await expect.poll(async () => (await savedElements(page)).filter(element =>
    (element as { type?: string }).type === "image",
  ).length, { timeout: 15000 }).toBe(1);
  await expect.poll(() => savedElementCount(page), { timeout: 15000 }).toBe(4);

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button",{name:"Export",exact:true}).click();
  await page.getByRole("button", { name: "Export PDF" }).click();
  const download = await downloadPromise;
  const pdfPath = await download.path();
  expect(pdfPath).not.toBeNull();
  if (!pdfPath) return;
  const pdfText = (await readFile(pdfPath)).toString("latin1");
  expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
  expect(pdfText).toContain("/Count 1");
});

test("renders PDF backgrounds and saves annotations independently per page", async ({ page }) => {
  await startLibrary(page);
  await page.getByRole("button", { name: "Create your first note" }).click();
  await page.evaluate(async pdfBytes => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("engineering-academic-note");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const read = database.transaction("notes", "readonly").objectStore("notes").getAll();
    const records = await new Promise<unknown[]>((resolve, reject) => {
      read.onsuccess = () => resolve(read.result as unknown[]);
      read.onerror = () => reject(read.error);
    });
    const record = records[0] as {
      id: string;
      document: Record<string, unknown>;
    };
    const pdfId = "two-page-test-pdf";
    const blob = new Uint8Array(pdfBytes).buffer;
    const now = Date.now();
    const document = {
      ...record.document,
      mode: "a4",
      pdf: { mediaId: pdfId, pageCount: 2, currentPage: 1, pageSizes: [{ width: 200, height: 200 }, { width: 200, height: 200 }] },
      pdfPages: { "1": [], "2": [] },
      elements: [],
      updatedAt: now,
    };
    const transaction = database.transaction(["notes", "assets", "pages"], "readwrite");
    transaction.objectStore("notes").put({
      ...record,
      updatedAt: now,
      sourceUpdatedAt: now,
      document,
    });
    transaction.objectStore("assets").put({
      id: pdfId,
      blob,
      mediaType: "application/pdf",
      createdAt: now,
    });
    for (const pageNumber of [1, 2]) {
      transaction.objectStore("pages").put({
        id: `${record.id}:${pageNumber}`,
        noteId: record.id,
        pageNumber,
        elements: [],
        backgroundMediaId: pdfId,
        width: 200,
        height: 200,
      });
    }
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    database.close();
  }, Array.from(createTwoPagePdf()));

  await page.reload();
  await page.getByRole("button", { name: "Open canvas: Note 1" }).click();
  await expect(page.getByText("Page 1 / 2")).toBeVisible();
  const canvas = page.locator("canvas[aria-label='Editable note canvas']");
  const pixelAt = (x: number, y: number) => canvas.evaluate((target, point) => {
    const context = target.getContext("2d");
    if (!context) return [];
    const ratioX = target.width / target.clientWidth;
    const ratioY = target.height / target.clientHeight;
    return Array.from(context.getImageData(
      Math.round(point.x * ratioX),
      Math.round(point.y * ratioY),
      1,
      1,
    ).data);
  }, { x, y });
  await expect.poll(() => pixelAt(80, 80)).toEqual([255, 0, 0, 255]);
  await page.getByRole("button", { name: "Next PDF page" }).click();
  await expect(page.getByText("Page 2 / 2")).toBeVisible();
  await expect.poll(() => pixelAt(80, 80)).toEqual([0, 0, 255, 255]);

  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) return;
  await page.mouse.move(bounds.x + 50, bounds.y + 60);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 90, bounds.y + 80, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => savedElementCount(page)).toBe(1);

  await page.getByRole("button", { name: "Previous PDF page" }).click();
  await expect(page.getByText("Page 1 / 2")).toBeVisible();
  await expect.poll(() => savedElementCount(page)).toBe(0);
  await page.getByRole("button", { name: "Next PDF page" }).click();
  await expect(page.getByText("Page 2 / 2")).toBeVisible();
  await expect.poll(() => savedElementCount(page)).toBe(1);

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button",{name:"Export",exact:true}).click();
  await page.getByRole("button", { name: "Export PDF" }).click();
  const download = await downloadPromise;
  const pdfPath = await download.path();
  expect(pdfPath).not.toBeNull();
  if (!pdfPath) return;
  const pdfText = (await readFile(pdfPath)).toString("latin1");
  expect(pdfText.startsWith("%PDF-")).toBe(true);
  expect((await PDFDocument.load(await readFile(pdfPath))).getPageCount()).toBe(2);
  await page.locator("#workspace-pdf").setInputFiles({name:"exported-source.pdf",mimeType:"application/pdf",buffer:await readFile(pdfPath)});
  await expect(page.locator(".document-title")).toContainText("exported-source");
  await page.getByRole("button",{name:"Page settings",exact:true}).click();
  await page.getByLabel("Search PDF").fill("Page Two");
  await page.getByRole("button",{name:"Find next",exact:true}).click();
  await expect(page.getByText("Page 2 / 2",{exact:true})).toBeVisible();
});

test("creates a nested folder and a searchable note that survives reload", async ({ page }) => {
  await startLibrary(page);
  await page.getByRole("button", { name: "Create folder" }).click();
  await page.getByLabel("Folder name").fill("Engineering");
  await page.getByRole("button", { name: "Save" }).click();

  await page.getByRole("button", { name: "Engineering" }).hover();
  await page.getByRole("button", { name: "Add subfolder to Engineering" }).click();
  await page.getByLabel("Folder name").fill("Mechanics");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Mechanics" }).click();
  await page.getByRole("button", { name: "Create your first note" }).click();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Beam calculations");
  await page.getByLabel("Tags").fill("structures, exam");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.locator(".note-card-main", { hasText: "Beam calculations" })).toBeVisible();
  await page.getByRole("textbox", { name: "Search notes by title or tag" }).fill("structures");
  await expect(page.locator(".note-card-main", { hasText: "Beam calculations" })).toBeVisible();
  await page.reload();
  await expect(page.locator(".note-card-main", { hasText: "Beam calculations" })).toBeVisible();
});

test("migrates legacy note metadata and a referenced image without removing the original", async ({ page }) => {
  await startLibrary(page);
  const sourceNote = {
    id: "legacy-e2e-note",
    title: "Legacy drawing",
    createdAt: 100,
    updatedAt: 200,
    mode: "infinite",
    elements: [
      { type: "image", mediaId: "legacy-e2e-image", x: 10, y: 20, width: 80, height: 60 },
      { type: "formula", id: "legacy-formula", latex: "x^2", x: 110, y: 40, width: 100, height: 40 },
      {
        type: "graph", graphType: "cartesian", expression: "x^2", x: 250, y: 30,
        width: 250, height: 180, plotWidth: 250, domainMin: -1, domainMax: 1,
        yMin: -1, yMax: 1, paths: [[{ x: 0, y: 120 }, { x: 125, y: 40 }, { x: 250, y: 120 }]],
      },
      { type: "angle", x: 60, y: 150, radius: 45, angle: Math.PI / 3 },
    ],
  };
  await page.evaluate(async note => {
    const raw = JSON.stringify([note]);
    localStorage.setItem("scribble-workspace-v1", raw);
    const imageCanvas = document.createElement("canvas");
    imageCanvas.width = 2;
    imageCanvas.height = 2;
    const context = imageCanvas.getContext("2d");
    if (!context) throw new Error("Could not prepare the test image.");
    context.fillStyle = "rgb(17, 68, 187)";
    context.fillRect(0, 0, 2, 2);
    const image = await new Promise<Blob>((resolve, reject) => {
      imageCanvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Could not encode the test image.")));
    });
    const storedImage=/AppleWebKit/.test(navigator.userAgent)&&!navigator.userAgent.includes("Chrome")?await image.arrayBuffer():image;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("scribble-media", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("assets", { keyPath: "id" });
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        const transaction = database.transaction("assets", "readwrite");
        transaction.objectStore("assets").put({ id: "legacy-e2e-image", blob:storedImage,mediaType:"image/png" });
        transaction.oncomplete = () => {
          database.close();
          resolve();
        };
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      };
    });
  }, sourceNote);

  await page.reload();
  await expect(page.locator(".note-card-main", { hasText: "Legacy drawing" })).toBeVisible();
  const migration = await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("engineering-academic-note");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = database.transaction(["notes", "assets"], "readonly");
    const noteRequest = transaction.objectStore("notes").get("legacy-e2e-note");
    const assetRequest = transaction.objectStore("assets").get("legacy-e2e-image");
    const [note, asset] = await Promise.all([
      new Promise<unknown>((resolve, reject) => {
        noteRequest.onsuccess = () => resolve(noteRequest.result);
        noteRequest.onerror = () => reject(noteRequest.error);
      }),
      new Promise<unknown>((resolve, reject) => {
        assetRequest.onsuccess = () => resolve(assetRequest.result);
        assetRequest.onerror = () => reject(assetRequest.error);
      }),
    ]);
    database.close();
    const noteRecord = typeof note === "object" && note !== null ? note : {};
    const assetRecord = typeof asset === "object" && asset !== null ? asset : {};
    const noteTitle = "title" in noteRecord && typeof noteRecord.title === "string" ? noteRecord.title : null;
    const createdAt = "createdAt" in noteRecord && typeof noteRecord.createdAt === "number"
      ? noteRecord.createdAt
      : null;
    const blob = "blob" in assetRecord && assetRecord.blob instanceof Blob ? assetRecord.blob : "blob" in assetRecord && assetRecord.blob instanceof ArrayBuffer && "mediaType" in assetRecord ? new Blob([assetRecord.blob],{type:String(assetRecord.mediaType)}) : null;
    return {
      noteTitle,
      createdAt,
      assetType: blob?.type ?? null,
      assetSize: blob?.size ?? 0,
      legacySource: localStorage.getItem("scribble-workspace-v1"),
    };
  });
  expect(migration).toMatchObject({
    noteTitle: "Legacy drawing",
    createdAt: 100,
    assetType: "image/png",
  });
  expect(migration.assetSize).toBeGreaterThan(0);
  expect(migration.legacySource).toContain("legacy-e2e-note");

  await page.getByRole("button", { name: "Open canvas: Legacy drawing" }).click();
  const canvas = page.locator("canvas[aria-label='Editable note canvas']");
  await expect.poll(async () => canvas.evaluate(target => {
    const context = target.getContext("2d");
    if (!context) return [];
    const ratioX = target.width / target.clientWidth;
    const ratioY = target.height / target.clientHeight;
    return Array.from(context.getImageData(Math.round(30 * ratioX), Math.round(40 * ratioY), 1, 1).data);
  })).toEqual([17, 68, 187, 255]);
  await expect(page.locator(".error-banner")).toHaveCount(0);
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) return;
  await page.mouse.move(bounds.x + 120, bounds.y + 100);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 180, bounds.y + 120, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => savedElementCount(page)).toBe(5);
  const saved = await savedElements(page);
  expect((saved[0] as { type: string }).type).toBe("image");
  expect(saved.map(element => (element as { type: string }).type)).toEqual([
    "image", "formula", "graph", "angle", "stroke",
  ]);
  await expect(page.locator('.save-indicator')).toContainText(/Saved/i);
  const synchronizedNote = await page.evaluate(() => {
    const notes = JSON.parse(localStorage.getItem("scribble-workspace-v1") ?? "[]");
    return notes.find((note: { id?: string }) => note.id === "legacy-e2e-note");
  });
  expect(synchronizedNote.elements).toHaveLength(5);
});

test("renames, restores and permanently removes mirrored notes", async ({ page }) => {
  await seedPermanentNote(page);
  await startLibrary(page);
  await page.locator('input[maxlength="60"]').fill("Renamed QA");
  await page.getByText("Save details").click();
  const titles = () => page.evaluate(() => JSON.parse(localStorage.getItem("scribble-workspace-v1") ?? "[]")
    .map((n: { title: string }) => n.title));
  await expect.poll(titles).toEqual(["Renamed QA"]);
  page.on("dialog", dialog => dialog.accept());
  for (const action of ["Restore", "Delete forever"]) {
    await page.locator('[aria-label$="to Trash"]').click();
    await page.getByRole("button", { name: /^Trash/ }).click();
    await page.getByText(action, { exact: true }).click();
    await expect.poll(titles).toEqual(action === "Restore" ? ["Renamed QA"] : []);
    await page.reload();
    await expect(page.getByText("Create note", {exact:true})).toBeVisible();
  }
  await expect(page.getByText("Create your first note")).toBeVisible();
});

test("edits a graph in place and reorders independent pages", async ({ page }) => {
  await startLibrary(page);
  const click = (name: string) => page.getByRole("button", {name, exact: true}).click();
  await click("Create your first note");
  await click("Open canvas: Note 1");
  await click("Graph");
  await click("Create graph");
  await click("Edit graph");
  await page.locator('input[maxlength="200"]').first().fill("x^2");
  await click("Save graph");
  await expect.poll(() => savedElements(page)).toMatchObject([{ type: "graph", expression: "x^2" }]);
  await click("Add page");
  await expect(page.getByText("Page 2 / 2")).toBeVisible();
  await click("Page settings");
  await page.getByLabel("Page template").selectOption("grid");
  await expect(page.getByLabel("Page template")).toHaveValue("grid");
  await click("Move earlier");
  await expect(page.getByText("Page 1 / 2")).toBeVisible();
  await expect.poll(() => savedElementCount(page)).toBe(0);
  await click("Next page");
  await expect.poll(() => savedElements(page)).toMatchObject([{ type: "graph", expression: "x^2" }]);
  await page.reload();
  await click("Open canvas: Note 1");
  await click("Previous page");
  await expect(page.getByText("Page 1 / 2")).toBeVisible();
  await click("Page settings");
  await expect(page.getByLabel("Page template")).toHaveValue("grid");
});

test("restores a library with folders, multiple pages and an image in a clean profile", async ({page,browser}) => {
  await startLibrary(page);
  const click = (name: string) => page.getByRole("button", {name, exact:true}).click();
  await click("Create folder");
  await page.getByLabel("Folder name").fill("Mechanics");
  await click("Save");
  await click("Mechanics");
  await click("Create your first note");
  await page.locator('[aria-label^="Open canvas"]').click();
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    return canvas.toDataURL().split(",")[1];
  });
  await page.getByLabel("Choose image to insert").setInputFiles({
    name:"image.png", mimeType:"image/png", buffer:Buffer.from(png,"base64"),
  });
  await expect.poll(() => savedElementCount(page)).toBe(1);
  await click("Add page");
  await expect(page.getByText("Page 2 / 2")).toBeVisible();
  await page.reload();
  const wait = page.waitForEvent("download");
  await click("Back up library");
  const backup = await wait;
  const fresh = await browser.newPage();
  try {
    await startLibrary(fresh);
    fresh.on("dialog",dialog => dialog.accept());
    await fresh.locator("#library-file").setInputFiles({name:"restored.anote",mimeType:"application/json",buffer:await readFile(await backup.path())});
    await expect(fresh.getByRole("button",{name:"Mechanics",exact:true})).toBeVisible();
    await fresh.locator('[aria-label^="Open canvas"]').click();
    await fresh.getByRole("button",{name:"Previous page"}).click();
    await expect(fresh.getByText("Page 1 / 2")).toBeVisible();
    await expect(fresh.locator(".save-indicator")).toContainText(/saved/i);
    await expect.poll(() => savedElements(fresh)).toMatchObject([{type:"image"}]);
    const download = fresh.waitForEvent("download",{timeout:25000});
    await fresh.getByRole("button",{name:"Export",exact:true}).click();
    await fresh.getByRole("button",{name:"Export PDF",exact:true}).click();
    await expect(fresh.locator(".task-progress")).toHaveCount(0);
    await expect(fresh.locator(".error-banner")).toHaveCount(0);
    expect((await readFile(await (await download).path())).toString("latin1")).toContain("/Count 2");
  } finally { await fresh.close(); }
});

test("calibrates a ruler and edits endpoints", async ({page}) => {
  await startLibrary(page);
  const click = (name: string) => page.getByRole("button",{name,exact:true}).click();
  await click("Create your first note");
  await click("Open canvas: Note 1");
  await click("Ruler");
  const rect = await page.locator("canvas").first().boundingBox();
  if (!rect) throw new Error("missing canvas");
  await page.mouse.move(rect.x+100,rect.y+100);
  await page.mouse.down();
  await page.mouse.move(rect.x+200,rect.y+100,{steps:5});
  await page.mouse.up();
  page.once("dialog",d => d.accept("50"));
  await click("Calibrate page");
  await expect.poll(() => savedElements(page)).toMatchObject([{type:"ruler",mmScale:0.5}]);
  page.once("dialog",d => d.accept("100,100,300,100"));
  await click("Edit endpoints");
  await expect.poll(() => savedElements(page)).toMatchObject([{type:"ruler",mmScale:0.5,x2:300}]);
});

async function drawingBoard(page: import("@playwright/test").Page) {
  await startLibrary(page);
  const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
  await click("Create your first note");
  await click("Open canvas: Note 1");
  const board=page.getByLabel("Editable note canvas");
  const pos=async()=>{const box=await board.boundingBox();if(!box)throw Error("No canvas");return box;};
  const tap=async(x:number,y:number)=>{const box=await pos();await page.mouse.click(box.x+x,box.y+y);};
  const drag=async(...points:number[][])=>{
    const box=await pos();
    for(const [i,[x,y]] of points.entries()){
      await page.mouse.move(box.x+x,box.y+y,{steps:i?8:1});
      if(!i)await page.mouse.down();
    }
    await page.mouse.up();
  };
  return {tap,drag,click};
}

test("text, temporary laser, angle dimension and PNG",async({page})=>{
  const {click,tap,drag}=await drawingBoard(page);
  await click("Laser");
  await drag([30,40],[200,50]);
  await click("Text");
  await tap(80,70);
  await page.getByLabel("Canvas text").fill("Force");
  await click("Insert text");
  await click("Angle dimension");
  await tap(250,200);await tap(340,200);await tap(250,80);
  await expect.poll(()=>savedElements(page)).toMatchObject([{type:"text",text:"Force"},{type:"dimension-angle"}]);
  const download=page.waitForEvent("download");
  await click("Export");await click("Export PNG");
  const file=await download;
  expect((await readFile(await file.path())).subarray(1,4).toString()).toBe("PNG");
});

test("bucket, node editing, lasso and inverse rotation",async({page})=>{
  const {click,tap,drag}=await drawingBoard(page);
  await click("Rectangle");await drag([60,60],[170,140]);
  await click("Bucket");await tap(90,80);
  await expect.poll(()=>savedElements(page)).toMatchObject([{fillColor:"#243747"}]);
  await click("Nodes");await drag([170,140],[200,140]);
  await expect.poll(()=>savedElements(page)).toMatchObject([{x2:200}]);
  await click("Lasso");
  await drag([20,20],[230,20],[230,190],[20,190],[20,20]);
  await click("Rotate selection counterclockwise");
  await expect.poll(()=>savedElements(page)).toMatchObject([{transform:[0,-1,1,0]}]);
});

test("trims intersecting lines, snaps and cuts a stroke",async({page})=>{
  const {click,tap,drag}=await drawingBoard(page);
  await click("Line");await drag([50,80],[250,80]);await drag([150,30],[150,130]);
  await click("Trim");await tap(70,80);
  await expect.poll(()=>savedElements(page)).toMatchObject([{x1:150},{}]);
  await click("Snapping");await click("Line");await drag([254,83],[350,160]);
  await expect.poll(()=>savedElements(page)).toMatchObject([{},{},{x1:250,y1:80}]);
  await click("Pen");await drag([60,210],[300,210]);
  await click("Stroke eraser");await tap(180,210);
  await expect.poll(()=>savedElementCount(page)).toBe(5);
});

test("opens a PDF directly in workspace and exports an annotated page",async({page})=>{
  await startLibrary(page);
  await page.locator("#workspace-pdf").setInputFiles({name:"modern.pdf",mimeType:"application/pdf",buffer:Buffer.from(createTwoPagePdf())});
  await expect(page.getByText("Page 1 / 2")).toBeVisible();
  await page.getByLabel("Next PDF page").click();
  await expect(page.getByText("Page 2 / 2")).toBeVisible();
  const canvas=page.getByLabel("Editable note canvas");
  await canvas.click({position:{x:50,y:50}});
  await expect.poll(()=>savedElementCount(page)).toBe(1);
  const download=page.waitForEvent("download");
  await page.getByRole("button",{name:"Export",exact:true}).click();await page.getByText("Export PNG").click();
  expect((await download).suggestedFilename()).toBe("modern.png");
});

test("uses A4, dark mode, pen presets and legacy JSON round trip",async({page,browser})=>{
  const {click,drag}=await drawingBoard(page);
  await click("Toggle dark mode");
  await expect(page.getByLabel("Toggle dark mode")).toHaveAttribute("aria-pressed","false");
  await click("Toggle dark mode");
  await page.getByLabel("Canvas mode").selectOption("a4");
  await expect(page.getByLabel("Canvas mode")).toHaveValue("a4");
  await click("Ink settings");
  await page.getByLabel("Pen preset").selectOption("8");
  await drag([50,40],[120,60]);
  await expect.poll(()=>savedElements(page)).toMatchObject([{width:8}]);
  await page.reload();
  await expect(page.getByLabel("Toggle dark mode")).toHaveAttribute("aria-pressed","true");
  await page.locator(".file-actions summary").click();
  const download=page.waitForEvent("download");
  await click("Export JSON");
  const path=await (await download).path();
  const fresh=await browser.newPage();
  try{
    await startLibrary(fresh);
    fresh.on("dialog",d=>d.accept());
    await fresh.locator("#library-file").setInputFiles(path);
    await expect.poll(()=>savedElements(fresh)).toMatchObject([{width:8}]);
  }finally{await fresh.close();}
});

test("shows formula preview and graph value table",async({page})=>{
  const {click}=await drawingBoard(page);
  await click("Formula");await page.getByLabel("LaTeX").fill("x^2");
  await expect(page.getByAltText("Formula preview")).toBeVisible();
  await click("Cancel");await click("Graph");
  await page.getByLabel("Show value table").check();await click("Create graph");
  await expect.poll(async()=>((await savedElements(page))[0] as {samples?:unknown[]})?.samples?.length).toBe(11);
});

test("resizes an image and preserves the new dimensions",async({page})=>{
  const {drag}=await drawingBoard(page);
  const png=await page.evaluate(()=> {
    const canvas=document.createElement("canvas");
    canvas.width=100;canvas.height=70;
    return canvas.toDataURL().split(",")[1];
  });
  await page.getByLabel("Choose image to insert").setInputFiles({name:"resize.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")});
  await expect.poll(()=>savedElementCount(page)).toBe(1);
  const item=(await savedElements(page))[0] as {x:number;y:number;width:number;height:number};
  const x=item.x+item.width,y=item.y+item.height;
  await drag([x,y],[x+50,y+35]);
  await expect.poll(()=>savedElements(page)).toMatchObject([{width:150,height:105}]);
});

test("writes and reopens JSON through a sandbox directory handle",async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(window,"showDirectoryPicker",{value:()=>navigator.storage.getDirectory()});
  });
  await startLibrary(page);
  await page.getByText("Create your first note").click();
  await expect(page.locator(".note-card")).toHaveCount(1);
  await page.locator(".file-actions summary").click();
  await page.getByText("Save to folder").click();
  await expect.poll(()=>page.evaluate(async()=>{
    try {
      const f=await (await (await navigator.storage.getDirectory()).getFileHandle("scribble-backup.json")).getFile();
      return JSON.parse(await f.text()).notes.length;
    }catch{return 0;}
  })).toBe(1);
  page.on("dialog",d=>d.accept());
  await page.getByText("Load from folder").click();
  await expect(page.locator(".note-card")).toHaveCount(2);
});

test("mobile tools, shortcuts and note switcher",async({page})=>{
  await page.setViewportSize({width:375,height:740});
  const {click,tap}=await drawingBoard(page);
  await page.locator(".toggle-toolbox").click();
  await click("Text");await tap(65,50);
  await page.getByLabel("Canvas text").fill("Mobile");
  await click("Insert text");
  await expect.poll(()=>savedElements(page)).toMatchObject([{text:"Mobile"}]);
  await page.getByLabel("Editable note canvas").focus();
  await page.keyboard.press("g");
  await expect(page.getByRole("button",{name:"Bucket",exact:true})).toHaveAttribute("aria-pressed","true");
  await page.keyboard.press("b");
  await click("New note");
  await expect(page.getByRole("heading",{name:"Note 2"})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(375);
});

test("Scribble opens one quick note, restores page and view, and keeps toolbars stable",async({page})=>{
  await page.goto("/");
  await expect(page).toHaveTitle("Scribble");
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const board=page.getByLabel("Editable note canvas");
  await expect(board).toBeVisible();
  await expect(page.locator(".file-row")).toHaveCount(1);
  await expect(page.locator(".document-title")).toContainText("Quick Note");
  await button("New note").click();
  await expect(page.locator(".document-title")).toContainText("Note 2");
  await button("Add page").click();
  await expect(page.getByText("Page 2 / 2")).toBeVisible();
  await button("Zoom in").click();
  await page.reload();
  await expect(page.locator(".document-title")).toContainText("Note 2");
  await expect(page.locator(".file-row")).toHaveCount(2);
  await expect(page.getByText("Page 2 / 2")).toBeVisible();
  await expect(page.locator(".zoom-readout")).toHaveText("120%");
  for(const width of [375,768,1366,1920]){
    await page.setViewportSize({width,height:760});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    await expect.poll(async()=> (await board.boundingBox())?.width).toBe(width>=960?width-252:width);
    const rect=await board.boundingBox();
    await button("Toggle Explorer").click();
    await button("Toggle Explorer").click();
    await expect.poll(()=>board.boundingBox()).toEqual(rect);
    await button("Ink settings").click();
    await expect(page.getByLabel("Pen preset")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect.poll(()=>board.boundingBox()).toEqual(rect);
  }
  await page.getByLabel("Find notes").fill("quick");
  await expect(page.locator(".file-row")).toHaveCount(1);
  await page.locator(".file-link").click();
  await expect(page.locator(".document-title")).toContainText("Quick Note");
  await expect(page.locator(".zoom-readout")).toHaveText("100%");
});

test("a stale workspace cannot overwrite a second tab and retry keeps local ink",async({page,context})=>{
  await seedPermanentNote(page);
  await page.goto("/");
  const board=page.getByLabel("Editable note canvas");
  await expect(board).toBeVisible();
  const other=await context.newPage();
  await other.goto(page.url());
  const old=other.getByLabel("Editable note canvas");
  await expect(old).toBeVisible();
  await board.click({position:{x:140,y:140}});
  await expect.poll(()=>savedElementCount(page)).toBe(1);
  const expected=await savedElements(page);
  await old.click({position:{x:240,y:140}});
  await expect(other.getByRole("alert")).toContainText(/another tab|changed/i);
  await expect(other.getByRole("button",{name:"New note",exact:true})).toBeDisabled();
  await expect(other.getByText("Retry save / sync")).toBeVisible();
  expect(await savedElements(page)).toEqual(expected);
  await other.close();
});

test("localStorage quota leaves IndexedDB usable and warns about the permanent copy",async({page})=>{
  await seedPermanentNote(page);
  await page.addInitScript(()=>{
    const original=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if(key==="scribble-workspace-v1") throw new DOMException("Storage quota reached","QuotaExceededError");
      return original.call(this,key,value);
    };
  });
  await page.goto("/");
  page.once("dialog", dialog => dialog.accept("Updated title"));
  await page.getByTitle("Rename note").click();
  await expect(page.locator(".mirror-alert")).toContainText(/quota/i);
  await page.getByText("Dismiss").click();
  await page.getByLabel("Editable note canvas").click({position:{x:80,y:80}});
  await expect.poll(()=>savedElementCount(page)).toBe(1);
  await expect(page.getByRole("alert")).toContainText(/quota/i);
  await page.reload();
  await expect(page.getByLabel("Editable note canvas")).toBeVisible();
  await expect(page.locator(".file-row")).toHaveCount(1);
  expect(await savedElementCount(page)).toBe(1);
});

test("corrupt restore cannot alter existing notes and trash survives an archive",async({page,browser})=>{
  await page.goto("/");
  await page.getByLabel("Editable note canvas").click({position:{x:85,y:85}});
  await expect.poll(()=>savedElementCount(page)).toBe(1);
  await page.getByRole("button",{name:"Open library"}).click();
  await expect(page.locator(".note-card")).toHaveCount(1);
  const original=await savedElements(page);
  await page.locator("#library-file").setInputFiles({name:"broken.anote",mimeType:"application/json",buffer:Buffer.from("{broken")});
  await expect(page.getByRole("alert")).toBeVisible();
  expect(await savedElements(page)).toEqual(original);
  page.on("dialog",dialog=>dialog.accept());
  await page.locator('[aria-label$="to Trash"]').click();
  await expect(page.locator(".note-card")).toHaveCount(0);
  const wait=page.waitForEvent("download");
  await page.getByText("Back up library").click();
  const file=await wait;
  const clean=await browser.newPage();
  try{
    clean.on("dialog",dialog=>dialog.accept());
    await startLibrary(clean);
    await expect(clean.getByText("Create your first note")).toBeVisible();
    await clean.locator("#library-file").setInputFiles(await file.path());
    await expect.poll(()=>savedElements(clean)).toEqual(original);
    await clean.getByRole("button",{name:/^Trash/}).click();
    await expect(clean.getByText("Restore",{exact:true})).toBeVisible();
  }finally{await clean.close();}
});

test("IndexedDB quota offers retry without losing the draft",async({page})=>{
  await page.goto("/");
  const board=page.getByLabel("Editable note canvas");
  await expect(board).toBeVisible();
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(...args:Parameters<typeof put>){
      if(this.name==="notes"){
        IDBObjectStore.prototype.put=put;
        throw new DOMException("Simulated database quota","QuotaExceededError");
      }
      return put.apply(this,args);
    };
  });
  await board.click({position:{x:135,y:155}});
  await expect(page.getByText("Retry save / sync")).toBeVisible();
  expect(await savedElementCount(page)).toBe(0);
  const recovery=page.waitForEvent("download");
  await page.getByText("Download recovery copy").click();
  const draft=JSON.parse(await readFile(await (await recovery).path(),"utf8"));
  expect(draft.notes[0].elements).toHaveLength(1);
  await page.getByText("Retry save / sync").click();
  await expect.poll(()=>savedElementCount(page)).toBe(1);
  await expect(page.getByText("Retry save / sync")).toHaveCount(0);
});

test("four pen slots remember style, eraser and width shortcuts",async({page})=>{
  await page.goto("/");
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  await btn("Pen color 3").click();
  await btn("Ink settings").click();
  await page.getByLabel("Pen name").fill("Lecture");
  await btn("Use #10b981").click();
  await page.getByLabel("Opacity",{exact:true}).fill("45");
  await page.getByLabel("Eraser radius").fill("28");
  await page.getByLabel("Pen preset").selectOption("8");
  await page.reload();
  await expect(btn("Pen color 3")).toHaveAttribute("title",/Lecture.*8 px.*45%/);
  await btn("Ink settings").click();
  await expect(page.getByLabel("Eraser radius")).toHaveValue("28");
  await page.keyboard.press("Escape");
  const canvas=page.getByLabel("Editable note canvas");
  await canvas.focus();
  await page.keyboard.press("]");
  await page.keyboard.press("Numpad1");
  await expect(btn("Pen color 1")).toHaveAttribute("aria-pressed","true");
  await page.keyboard.press("Numpad3");
  await canvas.click({position:{x:110,y:300}});
  await expect.poll(()=>savedElements(page)).toMatchObject([{alpha:.45,width:9,color:"#10b981"}]);
  await page.keyboard.down("Alt");
  await page.mouse.move(500,400);await page.mouse.down();await page.mouse.move(530,400);await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(page.getByLabel("Stroke width")).toHaveValue("14");
  await expect.poll(()=>savedElementCount(page)).toBe(1);
});

test("stylus pressure survives reload and can be disabled",async({page,context})=>{
  await page.goto("/");
  await expect(page.getByLabel("Editable note canvas")).toBeVisible();
  const cdp=await context.newCDPSession(page);
  async function line(y:number){
    for(const [type,x,force] of [["mousePressed",550,.2],["mouseMoved",630,.8],["mouseReleased",630,0]] as const)
      await cdp.send("Input.dispatchMouseEvent",{type,x,y,force,pointerType:"pen",button:"left",buttons:force?1:0});
  }
  await page.getByRole("button",{name:"Ink settings"}).click();
  await page.getByLabel("Pen preset").selectOption("14");
  await page.keyboard.press("Escape");
  await line(400);
  await expect.poll(()=>savedElementCount(page)).toBe(1);
  await page.reload();
  await page.getByRole("button",{name:"Ink settings"}).click();
  await page.getByLabel("Stylus pressure").uncheck();
  await page.keyboard.press("Escape");
  await line(500);
  await expect.poll(()=>savedElementCount(page)).toBe(2);
  const thickness=await page.getByLabel("Editable note canvas").evaluate(el=>{
    const c=el as HTMLCanvasElement,rect=c.getBoundingClientRect();
    const count=(x:number,y:number)=>{
      const pixels=c.getContext("2d")!.getImageData(x-rect.left,y-rect.top-20,1,40).data;
      return pixels.filter((v,i)=>i%4===0 && v>100).length;
    };
    return [count(555,400),count(625,400),count(555,500),count(625,500)];
  });
  expect(thickness[1]).toBeGreaterThan(thickness[0]+5);
  expect(thickness[2]).toBe(14);
  expect(thickness[3]).toBe(14);
  const strokes=await savedElements(page) as {points:{force?:number}[]}[];
  expect(strokes[0].points[0].force).toBeCloseTo(.2);
  expect(strokes[0].points.at(-1)?.force).toBeCloseTo(.8);
  expect(strokes[1].points.every(p=>p.force===undefined)).toBeTruthy();
});

test("touch cancel, pinch, pen only and mouse fallback on phone",async({browser})=>{
  const page=await browser.newPage({hasTouch:true,viewport:{width:375,height:700}});
  await page.goto("/");
  const board=page.getByLabel("Editable note canvas");
  await expect(board).toBeVisible();
  const cdp=await page.context().newCDPSession(page);
  const send=(type:"touchStart"|"touchMove"|"touchEnd"|"touchCancel",...points:number[])=>
    cdp.send("Input.dispatchTouchEvent",{type,touchPoints:points.map((x,id)=>({x,y:420,id}))});
  await send("touchStart",60);await send("touchMove",115);await send("touchCancel");
  await send("touchStart",80);await send("touchStart",80,195);await send("touchMove",80,290);await send("touchEnd");
  await expect(page.locator(".zoom-readout")).not.toHaveText("100%");
  await board.tap({position:{x:170,y:320}});
  await expect.poll(()=>savedElementCount(page)).toBe(1);
  await page.getByRole("button",{name:"Ink settings",exact:true}).first().click();
  await page.getByLabel("Pen only").check();
  await page.keyboard.press("Escape");
  await board.tap({position:{x:200,y:300}});
  await board.click({position:{x:230,y:320}});
  await expect.poll(()=>savedElementCount(page)).toBe(2);
  await expect(page.locator(".zoom-readout")).not.toHaveText("100%");
  await page.close();
});

test("eraser radius changes the hit distance without touching pen width",async({page})=>{
  await page.goto("/");
  const canvas=page.getByLabel("Editable note canvas");
  await canvas.click({position:{x:160,y:320}});
  await expect.poll(()=>savedElementCount(page)).toBe(1);
  await page.getByRole("button",{name:"Eraser",exact:true}).click();
  await canvas.click({position:{x:180,y:320}});
  await page.getByRole("button",{name:"Ink settings"}).click();
  await page.getByLabel("Eraser radius").fill("30");
  await expect(page.getByLabel("Stroke width")).toHaveValue("3");
  await expect.poll(()=>savedElementCount(page)).toBe(1);
  await page.keyboard.press("Escape");
  await canvas.click({position:{x:180,y:320}});
  await expect.poll(()=>savedElementCount(page)).toBe(0);
});

test("P2 calculator precedence, degrees, errors and canvas insertion",async({page})=>{
  const {click}=await drawingBoard(page);
  await click("Calculator");
  const input=page.getByLabel("Calculation",{exact:true});
  for(const [source,answer] of [["2+3×4","14"],["sin(30)","0.5"]]){
    await input.fill(source);await click("=");
    await expect(page.locator(".math-pad output")).toHaveText(answer);
  }
  await input.fill("2+");await click("=");
  await expect(page.locator(".math-pad [role=alert]")).toBeVisible();
  await click("Minimize calculator");await click("Line");await click("Calculator");
  await expect(page.getByText("History (2)")).toBeVisible();
  await input.fill("2+3×4");await click("=");await click("Insert result");
  await expect.poll(()=>savedElements(page)).toMatchObject([{text:"2+3×4 = 14"}]);
});

test("P2 Bengali text edits and PDF link annotation",async({page})=>{
  const {tap,click}=await drawingBoard(page);
  await click("Text");await tap(120,170);
  await page.getByLabel("Canvas text").fill("বাংলা");await click("Insert text");
  await click("Edit text");await page.getByLabel("Canvas text").fill("বাংলা নোট");
  await page.getByLabel("PDF link").fill("https://example.org/a");await click("Save text");
  await expect.poll(()=>savedElements(page)).toMatchObject([{text:"বাংলা নোট",url:"https://example.org/a"}]);
  const download=page.waitForEvent("download");
  await click("Export");await click("Export PDF");
  const data=await readFile(await (await download).path());
  expect(data.toString("latin1")).toContain("/Subtype /Link");
  expect(data.toString("latin1")).toContain(Buffer.from("https://example.org/a").toString("hex"));
});

test("P2 graph card with parabola, implicit circle and two points",async({page})=>{
  const {click}=await drawingBoard(page);
  await click("Graph");
  await page.getByLabel("y = f(x)",{exact:true}).fill("x^2");
  await page.getByLabel("Extra curves",{exact:true}).fill("x^2+y^2=9");
  await page.getByLabel("Point table",{exact:true}).fill("1,1; 2,4");
  await click("Preview graph");await expect(page.getByLabel("Graph preview")).toBeVisible();
  expect(await savedElementCount(page)).toBe(0);
  await click("Create graph");
  await expect.poll(()=>savedElementCount(page)).toBe(1);
  const [graph]=await savedElements(page) as {curves:unknown[][];markers:unknown[]}[];
  expect(graph.curves[0].length).toBeGreaterThan(20);expect(graph.markers.length).toBe(2);
  await click("Edit graph");await expect(page.getByLabel("Point table",{exact:true})).toHaveValue("1,1; 2,4");
});

test("P2 copy, lock, dash, resize, rotation undo and page reload",async({page})=>{
  await page.goto("/");
  const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
  const canvas=page.getByLabel("Editable note canvas");
  await click("Rectangle");
  const box=(await canvas.boundingBox())!;
  const drag=async(x:number,y:number,u:number,v:number)=>{
    await page.mouse.move(box.x+x,box.y+y);await page.mouse.down();
    await page.mouse.move(box.x+u,box.y+v,{steps:5});await page.mouse.up();
  };
  await drag(100,100,300,220);await click("Dash");await click("Hatch");await click("Lock");
  await click("Eraser");await canvas.click({position:{x:140,y:100}});
  await click("Select");await canvas.click({position:{x:150,y:120}});await click("Unlock");
  await click("Rotate selection 90 degrees");
  await expect.poll(()=>savedElements(page)).toMatchObject([{dash:true,hatch:true,transform:[0,1,-1,0]}]);
  await drag(260,260,320,360);
  await expect.poll(async()=>Number((await savedElements(page) as {x2:number}[])[0].x2)).toBeGreaterThan(310);
  await click("Undo");await expect.poll(()=>savedElements(page)).toMatchObject([{x2:300}]);
  await page.reload();await click("Select");await canvas.click({position:{x:200,y:160}});
  await click("Copy");await expect.poll(()=>savedElementCount(page)).toBe(2);
});

test("P2 instruments commit one arc and one full circle",async({page})=>{
  const {click}=await drawingBoard(page);
  await click("Instruments");await click("Draw circle");await page.getByLabel("sweep").fill("90");
  await click("Draw arc");await click("Close instruments");
  await expect.poll(()=>savedElements(page)).toMatchObject([{type:"circle",sweep:360},{type:"circle",sweep:90}]);
});

test("P2 GOAT preview, cancellation, repeated imports and isolated single export",async({page})=>{
  await page.goto("/");await expect(page.locator(".file-row")).toHaveCount(1);
  const file={name:"study.goatnote",mimeType:"application/json",buffer:Buffer.from(JSON.stringify({
    format:"goat-note-backup",version:1,notes:[{title:"Study",pages:[{layers:[
      {strokes:[{points:[{x:10,y:20},{x:40,y:30}],width:4,z:2}],texts:[{text:"বাংলা",x:30,y:40,z:1}],extras:[{type:"other"}]},
      {visible:false,texts:[{text:"hidden",x:5,y:6}]}
    ]},{layers:[{}]}]}]}))};
  for(let i=0;i<3;i++){
    const dialog=page.waitForEvent("dialog");
    const upload=page.locator("#restore-file").setInputFiles(file);
    const prompt=await dialog;expect(prompt.message()).toContain("extras:other");
    if(i)await prompt.accept();else await prompt.dismiss();
    await upload;await expect(page.locator(".file-row")).toHaveCount(1+i);
  }
  await page.locator(".file-link").filter({hasText:"Study"}).first().click();
  const download=page.waitForEvent("download");
  await page.getByRole("button",{name:"Export",exact:true}).click();
  await page.getByRole("button",{name:"Export this note",exact:true}).click();
  const doc=JSON.parse(await readFile(await (await download).path(),"utf8"));
  expect(doc.notes).toHaveLength(1);expect(doc.notes[0].sheets).toHaveLength(2);
  expect(doc.notes[0].elements).toMatchObject([{text:"বাংলা"},{type:"stroke"},{hidden:true}]);
});

test("P2 folder sync pauses on external edits without losing local ink",async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(window,"showDirectoryPicker",{value:()=>navigator.storage.getDirectory()}));
  await page.goto("/");
  await page.getByText("Sync library to folder").click();
  await expect(page.locator(".sync-control small")).toContainText("Saved");
  const name=(await page.locator(".sync-control small").innerText()).split(" · ")[1];
  await page.evaluate(async name=>{
    const f=await (await navigator.storage.getDirectory()).getFileHandle(name);
    const w=await f.createWritable();await w.write("external");await w.close();
  },name);
  await page.getByLabel("Editable note canvas").click();
  await expect(page.locator(".sync-control small")).toContainText("paused");
  expect(await savedElementCount(page)).toBe(1);
  expect(await page.evaluate(async name=>(await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile()).text(),name)).toBe("external");
});

test("P2 calibration survives removing the last ruler and zoom",async({page})=>{
  const {click,drag,tap}=await drawingBoard(page);
  await click("Ruler");await drag([100,100],[300,100]);
  page.once("dialog",d=>d.accept("50"));await click("Calibrate page");
  await expect.poll(()=>savedElements(page)).toMatchObject([{mmScale:.25}]);
  await click("Eraser");await tap(180,100);
  await expect.poll(()=>savedElementCount(page)).toBe(0);
  await click("Zoom in");await click("Ruler");await drag([120,100],[360,100]);
  await expect.poll(()=>savedElements(page)).toMatchObject([{mmScale:.25}]);
  const [r]=await savedElements(page) as {x1:number;x2:number;mmScale:number}[];
  expect((r.x2-r.x1)*r.mmScale).toBeCloseTo(50);
});

test("P2 directional selection and multi-node editing",async({page})=>{
  const {click,drag,tap}=await drawingBoard(page);
  await click("Line");await drag([130,150],[330,150]);await click("Select");
  await drag([50,60],[240,260]);await expect(page.locator(".selection-bar")).toHaveCount(0);
  await drag([240,260],[50,60]);await expect(page.locator(".selection-bar")).toBeVisible();
  await click("Nodes");await page.keyboard.down("Shift");await tap(130,150);await tap(330,150);
  await page.keyboard.up("Shift");await drag([130,150],[150,180]);
  await expect.poll(()=>savedElements(page)).toMatchObject([{x1:150,y1:180,x2:350,y2:180}]);
});

test("P2 permission denial keeps workspace writable",async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(window,"showDirectoryPicker",{value:async()=>{
    throw new DOMException("Not allowed","NotAllowedError");
  }}));
  await page.goto("/");await page.getByText("Sync library to folder").click();
  await expect(page.getByText(/Folder unavailable/)).toBeVisible();
  await page.getByLabel("Editable note canvas").click();
  await expect.poll(()=>savedElementCount(page)).toBe(1);
});

test("Release page layouts, template validation, deletion, undo and navigation",async({page})=>{
 const {click,tap}=await drawingBoard(page);
 await tap(120,120);await click("Page settings");
 await page.getByLabel("Page size",{exact:true}).selectOption("custom");
 await page.getByLabel("width px").fill("640");await page.getByLabel("height px").fill("480");
 const picker=page.locator(".template-file input");
 await picker.setInputFiles({name:"bad.png",mimeType:"image/png",buffer:Buffer.from("no image")});
 await expect(page.locator(".layout-form [role=alert]")).toBeVisible();
 await picker.setInputFiles({name:"test.png",mimeType:"image/png",buffer:await page.locator(".note-canvas").screenshot()});
 await expect(page.getByText("Remove template")).toBeVisible();
 await page.getByText("Repeat on all pages").click();
 page.once("dialog",d=>d.accept());await click("Apply layout");
 await expect.poll(()=>page.evaluate(async()=>{
   const db=await new Promise<IDBDatabase>(ok=>{const q=indexedDB.open("engineering-academic-note");q.onsuccess=()=>ok(q.result);});
   const q=db.transaction("notes").objectStore("notes").getAll();
   return new Promise(ok=>{q.onsuccess=()=>ok(q.result[0].document.sheets?.[0]?.width);});
 })).toBe(640);
 await page.keyboard.press("Escape");await click("Add page");await expect(page.getByText("Page 2 / 2")).toBeVisible();await click("Page settings");
 await expect(page.getByText("Remove template")).toBeVisible();
 await click("Open page 1");await expect(page.getByText("Page 1 / 2")).toBeVisible();await expect.poll(()=>savedElementCount(page)).toBe(1);
 await click("Undo");await expect.poll(()=>savedElementCount(page)).toBe(0);await click("Redo");
 await expect.poll(()=>savedElementCount(page)).toBe(1);
 await click("Page settings");page.once("dialog",d=>d.accept());await click("Delete page");
 await expect(page.getByText("Page 1 / 1")).toBeVisible();
 await expect.poll(()=>savedElementCount(page)).toBe(0);
 await click("Page settings");await click("Undo page deletion");await expect(page.getByText("Page 1 / 2")).toBeVisible();
 await expect.poll(()=>savedElementCount(page)).toBe(1);
 await click("Page settings");await click("Fit width");await expect(page.locator(".zoom-readout")).not.toHaveText("100%");
});

test("Release 101 page range, invalid jump, single and split export",async({page})=>{
 await page.goto("/");await expect(page.locator(".file-row")).toHaveCount(1);
 const doc={id:"long",title:"Long",updatedAt:1,sheets:Array.from({length:101},(_,i)=>({paper:"blank",elements:[{type:"text",x:30,y:30,text:String(i+1)}]})),elements:[{type:"text",x:30,y:30,text:"1"}]};
 page.once("dialog",d=>d.accept());
 await page.locator("#restore-file").setInputFiles({name:"long.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(doc))});
 await page.locator(".file-link").filter({hasText:"Long"}).click();
 const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
 await click("Page settings");await page.getByLabel("Go to page").fill("102");await click("Go");
 await expect(page.getByText("Page 1 / 101")).toBeVisible();
 await page.getByLabel("Go to page").fill("101");await click("Go");await expect(page.getByText("Page 101 / 101")).toBeVisible();
 for(const [name,count] of [["Export range",2],["Current page PDF",1],["Split PDFs (ZIP)",2]] as const){
   await click("Export");await page.getByLabel("Page range").fill("100-101");
   const download=page.waitForEvent("download");await click(name);
   const data=await readFile(await (await download).path());
   expect(data.toString("latin1").match(/\/Type \/Page\b/g)).toHaveLength(count);
   if(name.startsWith("Split")){expect(data.readUInt32LE(0)).toBe(0x04034b50);expect(data.readUInt16LE(data.length-12)).toBe(2);}
 }
 await click("Export");await page.getByLabel("Page range").fill("1-100");await click("Export range");
 await click("Cancel export");await expect(page.locator(".task-progress")).toHaveCount(0);
});

test("Release online install, offline reload, PDF search, annotation and download",async({page,context,browserName})=>{
 test.skip(browserName!=="chromium","Offline interception checked in Chromium");
 await page.goto("/");
 await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
 await context.setOffline(true);await page.reload();
 await page.getByRole("button",{name:"Formula",exact:true}).click();
 await page.getByLabel("LaTeX").fill(String.raw`\mathds{R}+\mathbbm{1}+\ce{H2O}`);
 await expect(page.getByAltText("Formula preview")).toBeVisible();
 await page.getByRole("button",{name:"Cancel",exact:true}).click();
 await page.locator("#workspace-pdf").setInputFiles({name:"offline.pdf",mimeType:"application/pdf",buffer:Buffer.from(createTwoPagePdf())});
 await expect(page.getByText("Page 1 / 2")).toBeVisible();
 const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
 await click("Page settings");await page.getByLabel("Search PDF").fill("Two");await click("Find next");
 await expect(page.getByText("Page 2 / 2")).toBeVisible();
 await page.locator(".note-canvas").click();await expect(page.locator(".save-indicator")).toContainText(/saved/i);
 await page.reload();await expect(page.getByText("Page 2 / 2")).toBeVisible();
 await click("Export");const d=page.waitForEvent("download");await click("Export PDF");
 expect((await d).suggestedFilename()).toContain("offline.pdf");
});

test("Release keyboard dialogs, offline help, accent and panel access",async({page})=>{
 await page.goto("/");
 const board=page.getByLabel("Editable note canvas");
 await board.focus();await page.keyboard.press("?");
 const help=page.getByRole("dialog",{name:"Scribble · Offline help"});
 await expect(help).toBeVisible();
 await page.keyboard.press("Escape");await expect(help).toBeHidden();
 await page.getByLabel("Accent").selectOption("mint");
 await page.reload();await expect(page.getByLabel("Accent")).toHaveValue("mint");
 const graph=page.getByRole("button",{name:"Graph",exact:true});
 await graph.focus();await page.keyboard.press("Enter");
 await expect(page.getByRole("dialog")).toBeVisible();
 await page.keyboard.press("Shift+Tab");
 expect(await page.evaluate(()=>!!document.activeElement?.closest('[role="dialog"]'))).toBeTruthy();
 await page.keyboard.press("Escape");await expect(graph).toBeFocused();
 await board.focus();await page.keyboard.press("b");await expect(page.getByLabel("Explorer",{exact:true})).toBeHidden();
 await page.keyboard.press("b");await expect(page.getByLabel("Explorer",{exact:true})).toBeVisible();
});

test("Release layer order, transformed fill and page border print",async({page})=>{
 const {drag,click,tap}=await drawingBoard(page);
 await page.getByLabel("Canvas mode").selectOption("a4");
 await expect(page.getByLabel("Canvas mode")).toHaveValue("a4");
 await click("Rectangle");await drag([80,100],[250,220]);await click("Rotate selection 90 degrees");
 await click("Fill boundary");await click("Line");await drag([100,150],[400,150]);
 await click("Send to back");
 await expect.poll(()=>savedElements(page)).toMatchObject([{type:"line"},{type:"rect",fillColor:"#243747",transform:[0,1,-1,0]}]);
 await click("Pen");await tap(1,280);
 await expect.poll(()=>savedElementCount(page)).toBe(3);
 const file=page.waitForEvent("download");await click("Export");await click("Export PNG");
 const image=await readFile(await (await file).path());
 const visible=await page.evaluate(async data=>{
   const img=new Image();img.src="data:image/png;base64,"+data;await img.decode();
   const canvas=document.createElement("canvas");canvas.width=img.width;canvas.height=img.height;
   const ctx=canvas.getContext("2d")!;ctx.drawImage(img,0,0);
   const px=ctx.getImageData(0,250,30,60).data;return px.some((v,i)=>i%4===0&&v<150);
 },image.toString("base64"));
 expect(visible).toBeTruthy();
});

test("Release PDF template, all presets and repeated page template restore",async({page})=>{
 const {click}=await drawingBoard(page);
 await click("Page settings");
 const size=page.getByLabel("Page size",{exact:true});
 for(const option of ["letter","wide","slide","landscape","a4"]){
   await size.selectOption(option);await click("Apply layout");
   await expect.poll(()=>page.evaluate(async()=>{
     const db=await new Promise<IDBDatabase>(ok=>{const q=indexedDB.open("engineering-academic-note");q.onsuccess=()=>ok(q.result);});
     const q=db.transaction("notes").objectStore("notes").getAll();
     return new Promise(ok=>{q.onsuccess=()=>{db.close();ok(q.result[0].document.sheets?.[0].format);};});
   })).toBe(option);
 }
 page.once("dialog",d=>d.accept("2"));
 await page.locator(".template-file input").setInputFiles({name:"page.pdf",mimeType:"application/pdf",buffer:Buffer.from(createTwoPagePdf())});
 await expect(page.getByText("Remove template")).toBeVisible();
 await page.getByLabel("Repeat on all pages").check();page.once("dialog",d=>d.accept());await click("Apply layout");
 await page.keyboard.press("Escape");await click("Add page");await expect(page.getByText("Page 2 / 2")).toBeVisible();
 const f=page.waitForEvent("download");await click("Export");await click("Export this note");
 const data=await readFile(await (await f).path());const backup=JSON.parse(data.toString());
 expect(backup.media).toHaveLength(1);
 expect(backup.notes[0].sheets[0].template).toBe(backup.notes[0].sheets[1].template);
 page.once("dialog",d=>d.accept());
 await page.locator("#restore-file").setInputFiles({name:"copy.anote",mimeType:"application/json",buffer:data});
 await expect(page.locator(".file-row")).toHaveCount(2);
});

test("Release interrupted backup keeps the original file",async({page})=>{
 await page.addInitScript(()=>{
   let content="original";
   const file={createWritable:async()=>({
     write:async()=>{throw Error("Interrupted write");},close:async()=>{content="lost";},abort:async()=>{localStorage.setItem("abort-result",content);}
   })};
   Object.defineProperty(window,"showDirectoryPicker",{value:async()=>({getFileHandle:async()=>file})});
 });
 await startLibrary(page);
 await page.getByText("Create your first note").click();
 await page.locator(".file-actions summary").click();page.once("dialog",d=>d.accept());
 await page.getByText("Save to folder").click();
 await expect.poll(()=>page.evaluate(()=>localStorage.getItem("abort-result"))).toBe("original");
 await expect(page.locator(".note-card")).toHaveCount(1);
});

test("Release invalid PDF and cancelled import keep the current note",async({page})=>{
 await page.goto("/");
 await expect(page.locator(".file-row")).toHaveCount(1);
 const input=page.locator("#workspace-pdf");
 await input.setInputFiles({name:"bad.pdf",mimeType:"application/pdf",buffer:Buffer.from("Invalid PDF")});
 await expect(page.locator('[role="alert"]').first()).toBeVisible();
 await expect(page.locator(".file-row")).toHaveCount(1);
 await page.evaluate(()=>{
   const read=File.prototype.arrayBuffer;
   File.prototype.arrayBuffer=async function(){
     await new Promise(ok=>setTimeout(ok,1400));return read.call(this);
   };
 });
 await input.setInputFiles({name:"cancel.pdf",mimeType:"application/pdf",buffer:Buffer.from(createTwoPagePdf())});
 await page.getByRole("button",{name:"Cancel import"}).click();
 await expect(page.locator(".task-progress")).toHaveCount(0);
 await expect(page.locator(".file-row")).toHaveCount(1);
 await expect(page.locator(".document-title")).toContainText("Quick Note");
});

test("Release live stroke is visible before commit and removed by Escape",async({page})=>{
 await page.goto("/");
 const board=page.locator(".note-canvas"),overlay=page.locator(".live-ink");
 await expect(board).toBeVisible();const b=(await board.boundingBox())!;
 await page.mouse.move(b.x+40,b.y+100);await page.mouse.down();
 await page.mouse.move(b.x+250,b.y+100,{steps:12});
 await expect(overlay).toBeVisible();
 await expect.poll(()=>overlay.evaluate(el=>{
   const canvas = el as HTMLCanvasElement;
   const x = Math.round(150 * canvas.width / canvas.clientWidth);
   const y = Math.round(100 * canvas.height / canvas.clientHeight);
   return canvas.getContext("2d")!.getImageData(x,y,1,1).data[3];
 })).toBeGreaterThan(100);
 await page.keyboard.press("Escape");await page.mouse.up();
 await expect(overlay).toBeHidden();
 expect(await savedElementCount(page)).toBe(0);
});

test("Regression: root only, Library keeps the current tab session", async ({ page, request }) => {
  for (const path of ["/classic", "/workspace.html"]) {
    expect((await request.get(path, { headers: { Accept: "text/html" } })).status()).toBe(404);
  }
  await page.goto("/");
  const id = await page.getByLabel("Editable note canvas").evaluate(() => sessionStorage.getItem("scribble-session-id"));
  await page.getByRole("button", { name: "Open library" }).click();
  await expect(page.getByLabel("Notebook library")).toBeVisible();
  expect(new URL(page.url()).search).toBe("");
  await page.getByRole("link", {name:"Scribble home"}).click();
  await expect(page.getByLabel("Editable note canvas")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("scribble-session-id"))).toBe(id);
});

test("Regression: temporary notes and backups are isolated, locked tabs survive cleanup", async ({ page, context }) => {
  await page.goto("/");
  const canvas = page.getByLabel("Editable note canvas");
  await canvas.click({position:{x:110,y:120}});
  await expect.poll(() => savedElementCount(page)).toBe(1);
  const key = await page.evaluate(() => "scribble-session:" + sessionStorage.getItem("scribble-session-id"));
  await page.reload();
  await expect(canvas).toBeVisible();
  expect(await page.evaluate(k => Number(localStorage.getItem(k)),key)).toBeGreaterThan(0);

  const second = await context.newPage();
  await second.goto(page.url());
  await expect(second.getByLabel("Editable note canvas")).toBeVisible();
  await expect(second.locator(".file-row")).toHaveCount(1);
  const backup = second.waitForEvent("download");
  await second.getByRole("button", {name:"Backup",exact:true}).click();
  const doc = JSON.parse(await readFile(await (await backup).path(), "utf8"));
  expect(doc.notes).toHaveLength(1);
  expect(doc.notes[0].elements).toEqual([]);

  const age = async () => second.evaluate(k => localStorage.setItem(k, String(301_000-Date.now())), key);
  const count = () => second.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => {
      const open = indexedDB.open("engineering-academic-note");
      open.onsuccess = () => resolve(open.result);
    });
    const request = db.transaction("notes").objectStore("notes").count();
    db.close();
    return new Promise<number>(resolve => { request.onsuccess = () => resolve(request.result); });
  });
  if (await second.evaluate(() => Boolean(navigator.locks))) {
    await age();
    await second.reload();
    await expect(second.getByLabel("Editable note canvas")).toBeVisible();
    expect(await count()).toBe(2);
    await page.reload();
    await expect(canvas).toBeVisible();
    expect(await page.evaluate(() => "scribble-session:" + sessionStorage.getItem("scribble-session-id"))).toBe(key);
  }
  await page.close();
  await age();
  await second.reload();
  await expect(second.getByLabel("Editable note canvas")).toBeVisible();
  await expect.poll(count).toBe(1);
  expect(await second.evaluate(k => localStorage.getItem(k), key)).toBeNull();
});

test("Regression: scientific keypad, modes, derivative and integral", async ({page}) => {
  await page.goto("/");
  await page.getByRole("button",{name:"Calculator",exact:true}).click();
  const panel = page.getByRole("form",{name:"Calculator panel"});
  const solve = async (keys:string[], answer:string) => {
    for (const name of keys) await panel.getByRole("button",{name,exact:true}).click();
    await expect(panel.locator("output")).toHaveText(answer);
  };
  await solve(["2","+","3","="],"5");
  await solve(["5","n!","="],"120");
  await solve(["1","5","=","HEX"],"F");
  await solve(["BIN"],"1111");
  await solve(["OCT"],"17");
  await solve(["DEC","C","1","a/b","4","=","S⇔D"],"1/4");
  await solve(["C","∫","x","^","2",",","0",",","3",")","="],"9");
  await solve(["C","d/dx","x","^","2",",","3",")","="],"6");
  await solve(["C","Σ","x",",","1",",","5",")","="],"15");
});

test("Regression: an exported note omits deleted pages and BMP attachments round-trip", async ({page}) => {
  const {click}=await drawingBoard(page);
  const bmp = Buffer.from("Qk06AAAAAAAAADYAAAAoAAAAAQAAAAEAAAABABgAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAD/AA==","base64");
  await page.getByLabel("Choose image to insert").setInputFiles({name:"sample.bmp",mimeType:"image/bmp",buffer:bmp});
  await expect.poll(()=>savedElementCount(page)).toBe(1);
  const exportNote = async () => {
    const file=page.waitForEvent("download");
    await click("Export");await click("Export this note");
    return readFile(await (await file).path());
  };
  const original=await exportNote();
  expect(JSON.parse(original.toString()).media[0].data).toContain("data:image/png");
  await click("Add page");
  await expect(page.getByText("Page 2 / 2")).toBeVisible();
  await click("Page settings");await click("Open page 1");
  await expect(page.getByText("Page 1 / 2")).toBeVisible();
  await click("Page settings");page.once("dialog",d=>d.accept());await click("Delete page");
  await expect(page.getByText("Page 1 / 1")).toBeVisible();
  const share = JSON.parse((await exportNote()).toString());
  expect(share.notes[0].removedPage).toBeUndefined();
  expect(share.media).toEqual([]);
  page.once("dialog",d=>d.accept());
  await page.locator("#restore-file").setInputFiles({name:"saved.anote",mimeType:"application/json",buffer:original});
  await expect(page.locator(".file-row")).toHaveCount(2);
});

test("Regression: folder sync pauses only after the last change is written", async ({page}) => {
  await page.addInitScript(()=>Object.defineProperty(window,"showDirectoryPicker",{value:()=>navigator.storage.getDirectory()}));
  await page.goto("/");
  await page.getByText("Sync library to folder").click();
  const status = page.locator(".sync-control small");
  await expect(status).toContainText("Saved");
  const filename = (await status.innerText()).split(" · ")[1];
  await page.getByRole("button",{name:"Open library"}).click();
  await page.getByRole("link",{name:"Scribble home"}).click();
  await page.getByLabel("Editable note canvas").click();
  await page.getByRole("button",{name:"Stop folder sync"}).click();
  await expect(status).toContainText("Sync stopped");
  const count = await page.evaluate(async name => {
    const dir = await navigator.storage.getDirectory();
    const file = await (await dir.getFileHandle(name)).getFile();
    return JSON.parse(await file.text()).notes[0].elements.length;
  }, filename);
  expect(count).toBe(1);
});

test("Regression: formula loader retries without interrupting notes", async ({ browser, baseURL }) => {
  const page = await browser.newPage({baseURL,serviceWorkers:"block"});
  try {
    let requests=0;
    await page.route("**/vendor/mathjax/tex-svg.js",route=> ++requests===1 ? route.abort() : route.continue());
    await page.goto("/");
    await expect(page.getByLabel("Editable note canvas")).toBeVisible();
    expect(requests).toBe(0);
    await page.getByRole("button",{name:"Formula",exact:true}).click();
    await page.getByLabel("LaTeX").fill("x");
    await expect.poll(()=>requests).toBe(1);
    await page.getByLabel("LaTeX").fill("x^2");
    await expect(page.getByAltText("Formula preview")).toBeVisible();
    expect(requests).toBe(2);
  } finally { await page.close(); }
});

test("Regression: dark paper exports light ink and a readable formula", async ({page}) => {
  const {click,drag}=await drawingBoard(page);
  await click("Page settings");
  await page.getByLabel("Page size",{exact:true}).selectOption("a4");
  await page.getByRole("combobox",{name:"Background",exact:true}).selectOption("dark");
  await click("Apply layout");
  await expect(page.getByLabel("Canvas mode")).toHaveValue("a4");
  await page.keyboard.press("Escape");
  await click("Pen");
  await drag([80,110],[220,110]);
  await expect.poll(()=>savedElementCount(page)).toBe(1);
  await click("Formula");
  await page.getByLabel("LaTeX").fill("x^2+1");
  await click("Render formula");
  await expect.poll(()=>savedElementCount(page)).toBe(2);
  const download=page.waitForEvent("download");
  await click("Export"); await click("Export PNG");
  const base64=(await readFile(await (await download).path())).toString("base64");
  const pixels=await page.evaluate(async data=>{
    const img=new Image();img.src="data:image/png;base64,"+data;await img.decode();
    const canvas=document.createElement("canvas");canvas.width=img.width;canvas.height=img.height;
    const ctx=canvas.getContext("2d")!;ctx.drawImage(img,0,0);
    const light=(y:number,h:number)=>ctx.getImageData(0,y,img.width,h).data.filter((v,i)=>i%4===0&&v>160).length;
    return {bg:ctx.getImageData(0,0,1,1).data[0], ink:light(90,40),formula:light(140,img.height-140)};
  },base64);
  expect(pixels.bg).toBeLessThan(50);
  expect(pixels.ink).toBeGreaterThan(30);
  expect(pixels.formula).toBeGreaterThan(30);
});
