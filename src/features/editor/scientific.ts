import {
  isConstantNode, isFunctionNode, isOperatorNode, isParenthesisNode,
  isSymbolNode, parse, type MathNode,
} from "mathjs";

export const radices = { DEC: 10, HEX: 16, BIN: 2, OCT: 8 } as const;
export type Base = keyof typeof radices;

function check(valid: boolean): asserts valid {
  if (!valid) throw Error("Invalid expression or non-real result");
}

export function formatValue(value: number, base: Base): string {
  check(Number.isFinite(value));
  if (base === "DEC") return String(value);
  if (!Number.isSafeInteger(value)) throw Error("Use a safe integer to change base");
  return value.toString(radices[base]).toUpperCase();
}

// Continued fractions avoid displaying the binary representation of e.g. 1/3.
export function asFraction(value: number): string {
  if (Number.isSafeInteger(value)) return String(value);
  let x = Math.abs(value);
  let p = 1, q = 0, prevP = 0, prevQ = 1;
  for (let i = 0; i < 32; i++) {
    const digit = Math.floor(x);
    [p, prevP] = [digit * p + prevP, p];
    [q, prevQ] = [digit * q + prevQ, q];
    if (q > 1_000_000 || !Number.isSafeInteger(p)) break;
    if (Math.abs(p / q - Math.abs(value)) <= Math.abs(value) * 1e-11) {
      return String(Math.sign(value) * p) + "/" + q;
    }
    x = 1 / (x - digit);
  }
  throw Error("No simple fraction");
}

function normalize(source: string, base: Base): string {
  check(source.trim().length > 0 && source.length <= 200);
  let clean = source.replaceAll("×", "*").replaceAll("÷", "/").replaceAll("−", "-")
    .replaceAll("π", "pi").replaceAll("∫", "integral").replaceAll("Σ", "sum")
    .replace(/\bMOD\b/g, "mod");
  // mathjs otherwise reads the sign after a percentage as a signed modulo operand.
  for (let end = clean.search(/%\s*[+-]/); end >= 0; end = clean.search(/%\s*[+-]/)) {
    let start = end, depth = 0;
    while (start > 0) {
      const ch = clean[start - 1];
      if (!depth && (ch === "(" || ch === ",")) break;
      if (ch === ")") depth++;
      if (ch === "(") depth--;
      start--;
    }
    clean = clean.slice(0, start) + "(" + clean.slice(start, end + 1) + ")" + clean.slice(end + 1);
  }
  if (base === "DEC") return clean;
  return clean.replace(/[a-z0-9_.]+/gi, token => {
    if (!/^[0-9.]/.test(token) && !(base === "HEX" && /^[a-f]+$/i.test(token))) return token;
    const radix = radices[base];
    check([...token].every(digit => parseInt(digit, 16) < radix));
    const n = parseInt(token, radix);
    check(Number.isSafeInteger(n));
    return String(n);
  });
}

function operator(op: string, [a, b]: number[]): number {
  switch (op) {
    case "+": return b === undefined ? a : a + b;
    case "-": return b === undefined ? -a : a - b;
    case "*": return a * b;
    case "/": return a / b;
    case "^": return a ** b;
    case "%":
    case "mod": return a - b * Math.floor(a / b);
    case "!": {
      check(Number.isInteger(a) && a >= 0 && a <= 170);
      let result = 1;
      for (let n = 2; n <= a; n++) result *= n;
      return result;
    }
    default: throw Error("Unsupported operator");
  }
}

const unary = {
  abs: Math.abs, sqrt: Math.sqrt, cbrt: Math.cbrt, ln: Math.log, log10: Math.log10,
  log2: Math.log2, exp: Math.exp, floor: Math.floor, ceil: Math.ceil, round: Math.round,
  sign: Math.sign, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  asinh: Math.asinh, acosh: Math.acosh, atanh: Math.atanh,
};

function scalar(name: string, args: number[], degrees: boolean): number {
  const [a, b] = args;
  const unit = degrees ? Math.PI / 180 : 1;
  if (name === "min" || name === "max") return Math[name](...args);
  if (name === "atan2") {
    check(args.length === 2 && (a !== 0 || b !== 0));
    return Math.atan2(a, b) / unit;
  }
  if (name === "log" && args.length === 2) {
    check(b > 0 && b !== 1);
    return Math.log(a) / Math.log(b);
  }
  check(args.length === 1);
  if (name === "log") return Math.log10(a);
  if (name === "asin" || name === "acos" || name === "atan") return Math[name](a) / unit;
  if (name === "sin" || name === "cos" || name === "tan") {
    const angle = degrees ? (a % 360) * unit : a;
    if (name === "tan") check(Math.abs(Math.cos(angle)) > 1e-14);
    const result = Math[name](angle);
    return Math.abs(angle) > 1 && Math.abs(result) < 1e-14 ? 0 : result;
  }
  check(Object.hasOwn(unary, name));
  return unary[name as keyof typeof unary](a);
}

type Sample = (x: number) => number;
const isVariable = (node: MathNode) => isSymbolNode(node) && ["x", "i", "n"].includes(node.name);

function derivative(f: Sample, x: number): number {
  const h = Math.max(1, Math.abs(x)) / 16384;
  const y = f(x);
  const left = (3 * y - 4 * f(x - h) + f(x - 2 * h)) / (2 * h);
  const right = (-3 * y + 4 * f(x + h) - f(x + 2 * h)) / (2 * h);
  // One-sided slopes disagree at corners and jumps.
  check(Math.abs(left - right) <= 1e-6 * Math.max(1, Math.abs(left), Math.abs(right)));
  const inner = (f(x + h) - f(x - h)) / (2 * h);
  return Number(((2 * inner + (left + right) / 2) / 3).toPrecision(10));
}

function integral(f: Sample, lo: number, hi: number): number {
  // Adaptive Simpson quadrature: sample difficult intervals more densely.
  function refine(a: number, b: number, left: number, mid: number, right: number, depth: number): number {
    const center = (a + b) / 2;
    const first = f((a + center) / 2), last = f((center + b) / 2);
    const coarse = (b - a) * (left + 4 * mid + right) / 6;
    const split = (b - a) * (left + 4 * first + 2 * mid + 4 * last + right) / 12;
    const correction = (split - coarse) / 15;
    if (depth >= 3 && Math.abs(correction) <= 1e-12 * Math.max(1, Math.abs(split))) return split + correction;
    if (depth >= 26) throw Error("Integral did not converge");
    return refine(a, center, left, first, mid, depth + 1) + refine(center, b, mid, last, right, depth + 1);
  }
  return Number(refine(lo, hi, f(lo), f((lo + hi) / 2), f(hi), 0).toPrecision(10));
}

// Parse syntax with mathjs, but evaluate only bounded, real-valued scalar operations.
// Calculus and factorial cannot enter the graph renderer's per-point evaluator.
export function calculate(source: string, degrees: boolean, base: Base = "DEC"): number {
  const tree = parse(normalize(source, base));
  let size = 0;
  tree.traverse(() => check(++size <= 256));
  let remaining = 120_000;
  function evaluate(node: MathNode, x?: number): number {
    check(--remaining >= 0);
    let n: number;
    if (isConstantNode(node) && typeof node.value === "number") n = node.value;
    else if (isSymbolNode(node)) {
      if (node.name === "pi") n = Math.PI;
      else if (node.name === "e") n = Math.E;
      else {
        check(x !== undefined && isVariable(node));
        n = x;
      }
    } else if (isParenthesisNode(node)) n = evaluate(node.content, x);
    else if (isOperatorNode(node)) n = operator(node.op, node.args.map(arg => evaluate(arg, x)));
    else if (isFunctionNode(node) && isSymbolNode(node.fn)) {
      const name = node.fn.name;
      const args = node.args;
      if (name === "sum" && args.length && !isVariable(args[1]) && !args[0].filter(isVariable).length) {
        n = args.reduce((total, arg) => total + evaluate(arg, x), 0);
      } else if (name === "integral" || name === "derivative" || name === "sum") {
        check(x === undefined);
        const explicitX = isVariable(args[1]);
        const bounds = args.slice(explicitX ? 2 : 1);
        check(bounds.length === (name === "derivative" ? 1 : 2));
        const sample = (v: number) => evaluate(args[0], v);
        const lo = evaluate(bounds[0]);
        if (name === "derivative") n = derivative(sample, lo);
        else {
          const hi = evaluate(bounds[1]);
          if (name === "integral") n = integral(sample, lo, hi);
          else {
            check(Number.isSafeInteger(lo) && Number.isSafeInteger(hi) && hi >= lo && hi - lo < 10_000);
            n = 0;
            for (let i = lo; i <= hi; i++) n += sample(i);
          }
        }
      } else n = scalar(name, args.map(arg => evaluate(arg, x)), degrees);
    } else throw Error("Unsupported expression");
    check(Number.isFinite(n));
    return n;
  }
  const value = evaluate(tree);
  if (base !== "DEC" && !Number.isSafeInteger(value)) throw Error("Use a safe integer in this base");
  const rounded = Number.isSafeInteger(value) ? value : Number(value.toPrecision(12));
  check(Number.isFinite(rounded));
  return rounded;
}
