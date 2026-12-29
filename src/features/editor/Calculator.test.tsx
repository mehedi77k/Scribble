import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Calculator } from "./Calculator";
import { asFraction, calculate, formatValue } from "./scientific";

describe("scientific expressions", () => {
  it.each([
    ["2+3×4", 14], ["−9÷3", -3], ["5!", 120], ["0!", 1], ["17 mod 5", 2],
    ["50%", 0.5], ["200+10%", 220], ["200+10%+10%", 242], ["40%+10", 10.4],
    ["log(100)+ln(e)", 3], ["log(8,2)", 3], ["sum(1,2,3)", 6], ["sum(2,x,1,3)", 6],
    ["sqrt(81)+abs(-2)", 11], ["cbrt(-8)", -2], ["cos(90)", 0], ["sin(30)", 0.5],
    ["atan2(1,1)", 45], ["asin(0.5)", 30], ["acos(-1)", 180], ["atan(1)", 45],
    ["sum(x,1,5)", 15], ["Σ(i^2,1,4)", 30], ["derivative(x^2,3)", 6],
    ["derivative(sin(x),x,0)", Math.PI / 180], ["integral(x^2,0,3)", 9],
    ["∫(x,2,0)", -2], ["2+integral(x,x,0,1)", 2.5], ["integral(sqrt(x),0,1)", 2/3],
  ] as const)("computes %s", (source, value) => {
    expect(calculate(source, true)).toBeCloseTo(value, 9);
  });

  it("uses radians for direct, inverse and numerical functions", () => {
    expect(calculate("sin(π/2)", false)).toBe(1);
    expect(calculate("atan2(1,1)", false)).toBeCloseTo(Math.PI / 4, 9);
    expect(calculate("integral(sin(x),0,π)", false)).toBeCloseTo(2, 8);
    expect(() => calculate("tan(π/2)", false)).toThrow();
  });

  it("converts rational and integer results without truncation", () => {
    expect(asFraction(calculate("-2/3", true))).toBe("-2/3");
    expect(asFraction(0.125)).toBe("1/8");
    expect(formatValue(255, "HEX")).toBe("FF");
    expect(calculate("FF+A", true, "HEX")).toBe(265);
    expect(calculate("101×11", true, "BIN")).toBe(15);
    expect(calculate("17+1", true, "OCT")).toBe(16);
    expect(() => calculate("102", true, "BIN")).toThrow();
    expect(() => formatValue(1.2, "HEX")).toThrow();
  });

  it.each(["", "2+", "1/0", "sqrt(-1)", "(-2)!", "171!", "1.5!", "tan(270)", "atan2(0,0)",
    "sin(90,1)", "log(5,0)", "sum(x,1,10001)", "sum(x,3,1)", "sum(sum(x,1,5),1,5)", "integral(1/x,-1,1)",
    "derivative(abs(x),0)", "x", "x=3", "import(1)", "constructor(1)", "sin.constructor(1)",
    "[1,2]", "1".repeat(201), "(".repeat(16) + "1" + "+1%)".repeat(16),
  ])("rejects invalid, unsupported or unbounded input: %s", source => {
    expect(() => calculate(source, true)).toThrow();
  });
});

describe("calculator keypad", () => {
  afterEach(() => {
    cleanup();
    sessionStorage.clear();
  });
  const open = () => render(<Calculator insert={vi.fn()} close={vi.fn()} />);
  const press = (...keys: string[]) => keys.forEach(key => fireEvent.click(screen.getByText(key, { selector: "button" })));
  const output = () => screen.getByRole("status").textContent;

  it("appends keys, edits at the caret, chains results, and clears errors", () => {
    open();
    press("2", "+", "3", "×", "4", "=");
    expect(output()).toBe("14");
    press("+", "1", "=");
    expect(output()).toBe("15");
    press("5", "n!", "=");
    expect(output()).toBe("120");
    press("1", "7", "MOD", "5", "=");
    expect(output()).toBe("2");
    press("C", "1", "+", "=");
    expect(screen.getByRole("alert")).toBeVisible();
    press("2");
    screen.getByLabelText<HTMLInputElement>("Calculation").setSelectionRange(0, 1);
    press("4", "=");
    expect(output()).toBe("6");
  });

  it("provides function keys, modifier keys, fractions, and memory", () => {
    open();
    press("∫", "x", "^", "2", ",", "0", ",", "3", ")", "=");
    expect(output()).toBe("9");
    press("STO", "C", "RECALL", "+", "1", "=");
    expect(output()).toBe("10");
    press("MC");
    expect(screen.getByRole("button", { name: "RECALL" })).toBeDisabled();
    press("1", "a/b", "4", "=", "S⇔D");
    expect(output()).toBe("1/4");
    press("S⇔D");
    expect(output()).toBe("0.25");
    press("ALPHA", "Ans", "×", "4", "=");
    expect(output()).toBe("1");
    press("SHIFT", "sinh(", "0", ")", "=");
    expect(output()).toBe("0");
  });

  it("converts displayed values, accepts hex C as a digit and restores mode from history", () => {
    open();
    press("1", "5", "=", "HEX");
    expect(output()).toBe("F");
    press("A", "+", "C", "=");
    expect(output()).toBe("16");
    press("BIN");
    expect(output()).toBe("10110");
    press("OCT");
    expect(output()).toBe("26");
    fireEvent.click(screen.getByText("History (2)"));
    press("A+C = 16 · DEG · HEX", "=");
    expect(output()).toBe("16");
  });

  it("restores memory and history only in the same session", () => {
    sessionStorage.setItem("scribble-session-id", "one");
    open();
    press("5", "=", "STO");
    cleanup();
    open();
    expect(screen.getByText("History (1)")).toBeVisible();
    press("RECALL", "=");
    expect(output()).toBe("5");
    cleanup();
    sessionStorage.setItem("scribble-session-id", "two");
    open();
    expect(screen.getByText("History (0)")).toBeVisible();
    expect(screen.getByRole("button", { name: "RECALL" })).toBeDisabled();
  });
});
