import { describe, expect, it, vi } from "vitest";
import { Blob as NodeBlob } from "node:buffer";
import { createPdfBlob } from "./pdf-export";

describe("PDF export container", () => {
  it("writes page objects, byte offsets, and a valid cross-reference table", async () => {
    vi.stubGlobal("Blob", NodeBlob);
    try {
      const blob = createPdfBlob([
        { width: 200, height: 300, jpeg: new Uint8Array([1, 2, 3]) },
        { width: 400, height: 500, jpeg: new Uint8Array([4, 5, 6, 7]) },
      ]);
      const source = new TextDecoder().decode(await blob.arrayBuffer());

      expect(blob.type).toBe("application/pdf");
      expect(source.startsWith("%PDF-1.4")).toBe(true);
      expect(source).toContain("/Count 2");
      const xrefOffset = Number(source.match(/startxref\n(\d+)/)?.[1]);
      expect(source.slice(xrefOffset, xrefOffset + 4)).toBe("xref");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rejects invalid pages and exports over the memory limit", () => {
    expect(() => createPdfBlob([])).toThrow(/between 1 and 100 pages/i);
    expect(() => createPdfBlob([{ width: 0, height: 10, jpeg: new Uint8Array([1]) }]))
      .toThrow(/valid dimensions/i);
    const tooManyPages = Array.from({ length: 101 }, () => ({
      width: 1,
      height: 1,
      jpeg: new Uint8Array([1]),
    }));
    expect(() => createPdfBlob(tooManyPages)).toThrow(/between 1 and 100 pages/i);
  });
});
