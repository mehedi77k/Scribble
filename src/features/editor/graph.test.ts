import { describe, expect, it } from "vitest";
import { createGraphElement } from "./graph";

describe("restricted graph construction", () => {
  it("creates editable Cartesian, parametric, and polar paths", () => {
    const center = { x: 400, y: 300 };
    const cartesian = createGraphElement({
      type: "cartesian",
      expression: "x^2",
      secondExpression: "",
      domainMin: -2,
      domainMax: 2,
      yMin: 0,
      yMax: 4,
    }, center, "#145b7a");
    const parametric = createGraphElement({
      type: "parametric",
      expression: "cos(t)",
      secondExpression: "sin(t)",
      domainMin: 0,
      domainMax: Math.PI * 2,
      yMin: -1,
      yMax: 1,
    }, center, "#145b7a");
    const polar = createGraphElement({
      type: "polar",
      expression: "2*cos(3*theta)",
      secondExpression: "",
      domainMin: 0,
      domainMax: Math.PI * 2,
      yMin: -2,
      yMax: 2,
    }, center, "#145b7a");

    expect(cartesian.type).toBe("graph");
    expect(parametric.type).toBe("graph");
    expect(polar.type).toBe("graph");
    for (const graph of [cartesian, parametric, polar]) {
      if (graph.type === "graph") {
        expect(graph.paths.reduce((count, path) => count + path.length, 0)).toBeLessThanOrEqual(501);
      }
    }
  });

  it("rejects unsupported syntax and invalid graph ranges", () => {
    expect(() => createGraphElement({
      type: "cartesian",
      expression: "x + (globalThis.process.exit())",
      secondExpression: "",
      domainMin: -1,
      domainMax: 1,
      yMin: -1,
      yMax: 1,
    }, { x: 0, y: 0 }, "#000000")).toThrow(/supported math functions/i);
    expect(() => createGraphElement({
      type: "cartesian",
      expression: "x",
      secondExpression: "",
      domainMin: 2,
      domainMax: 1,
      yMin: -1,
      yMax: 1,
    }, { x: 0, y: 0 }, "#000000")).toThrow(/ranges must be finite/i);
  });
});
