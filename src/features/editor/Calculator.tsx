import { useLayoutEffect, useRef, useState } from "react";
import { asFraction, calculate, formatValue, radices, type Base } from "./scientific";

const functions = ["sin(", "cos(", "tan(", "asin(", "acos(", "atan(", "sqrt(", "log(", "ln(", "exp(", "π", "e", "(", ")", ","];
const shifted = ["sinh(", "cosh(", "tanh(", "asinh(", "acosh(", "atanh(", "cbrt(", "log2(", "10^", "^2", "^3", "π", "(", ")", ","];
const alpha = ["x", "Ans", "atan2(", "min(", "max(", "floor(", "ceil(", "round(", "sign(", "abs(", "π", "e", "(", ")", ","];
const digits = ["7", "8", "9", "÷", "^", "4", "5", "6", "×", "1", "2", "3", "-", "0", ".", "⌫", "+", "C"];
const basic = ["7", "8", "9", "÷", "^", "4", "5", "6", "×", "(", "1", "2", "3", "-", ")", "0", ".", "⌫", "+", "C"];
const science = [
  ["∫", "integral(", "integral(x^2, 0, 3)"],
  ["d/dx", "derivative(", "derivative(x^2, 3)"],
  ["Σ", "sum(", "sum(x, 1, 5)"],
  ["|x|", "abs(", "Absolute value"],
  ["a/b", "/", "Divide numerator by denominator"],
];

type Entry = { source: string; value: number; degrees: boolean; base: Base };
type Stored = { history: Entry[]; memory: number | null };
const storageKey = "scribble-calc";

function readStored(): Stored {
  try {
    const data = JSON.parse(sessionStorage.getItem(storageKey) || "null");
    if (data?.id && data.id === sessionStorage.getItem("scribble-session-id") && Array.isArray(data.history)) {
      const history = data.history.filter((row: Entry) =>
        typeof row?.source === "string" && row.source.length <= 200 &&
        typeof row.degrees === "boolean" && Object.hasOwn(radices, row.base) &&
        (row.base === "DEC" ? Number.isFinite(row.value) : Number.isSafeInteger(row.value))
      ).slice(0, 20);
      return { history, memory: Number.isFinite(data.memory) ? data.memory : null };
    }
  } catch { /* Storage may be unavailable. */ }
  return { history: [], memory: null };
}

export function Calculator({ insert, close }: { insert: (text: string) => void; close: () => void }) {
  const [source, setSource] = useState("");
  const [result, setResult] = useState<number | null>(null);
  const [fraction, setFraction] = useState("");
  const [error, setError] = useState("");
  const [degrees, setDegrees] = useState(true);
  const [advanced, setAdvanced] = useState(true);
  const [modifier, setModifier] = useState<"SHIFT" | "ALPHA" | null>(null);
  const [base, setBase] = useState<Base>("DEC");
  const [{ history, memory }, setStored] = useState(readStored);
  const input = useRef<HTMLInputElement>(null);
  const cursor = useRef<number | null>(null);
  const answer = fraction || (result === null ? "" : formatValue(result, base));
  const keys = modifier === "SHIFT" ? shifted : modifier === "ALPHA" ? alpha : advanced ? functions : [];
  const keypad = base === "HEX" && !modifier
    ? ["A", "B", "C", "D", "E", "F", ...basic.slice(0, -1), "AC"]
    : [...keys, ...(keys.length ? digits : basic)];
  const hint = science.slice(0, 3).find(([, prefix]) => source.includes(prefix));

  useLayoutEffect(() => {
    if (cursor.current !== null) input.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  }, [source]);

  function store(data: Stored) {
    setStored(data);
    try {
      const id = sessionStorage.getItem("scribble-session-id");
      if (id) sessionStorage.setItem(storageKey, JSON.stringify({ ...data, id }));
    } catch { /* Keep the in-memory copy. */ }
  }

  function edit(next: string, caret: number | null = null) {
    if (next.length > 200) {
      setError("Use up to 200 characters");
      return;
    }
    cursor.current = caret;
    setSource(next);
    setResult(null);
    setFraction("");
    setError("");
  }

  function press(token: string) {
    setModifier(null);
    if (token === "AC" || (token === "C" && (base !== "HEX" || modifier))) return edit("");
    if (result !== null && token !== "⌫") {
      const value = formatValue(result, base);
      const previous = result < 0 ? "(" + value + ")" : value;
      const text = /^(?:[+\-×÷/^!%]| mod )/.test(token) ? previous + token : token;
      return edit(text, text.length);
    }
    let start = input.current?.selectionStart ?? source.length;
    const end = input.current?.selectionEnd ?? start;
    if (token === "⌫") {
      if (start === end) start = Math.max(0, start - 1);
      token = "";
    }
    edit(source.slice(0, start) + token + source.slice(end), start + token.length);
  }

  function attempt(action: () => void) {
    try {
      action();
      setError("");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      setError(/^(Use a safe integer|No simple fraction|Integral did not converge)/.test(message)
        ? message : "Invalid expression or non-real result");
    }
  }

  function solve() {
    attempt(() => {
      const value = calculate(source, degrees, base);
      setResult(value);
      setFraction("");
      store({ history: [{ source, value, degrees, base }, ...history].slice(0, 20), memory });
    });
  }

  function changeBase(next: Base) {
    if (next === base) return;
    attempt(() => {
      if (source.trim()) {
        const value = result ?? calculate(source, degrees, base);
        const text = formatValue(value, next);
        edit(text, text.length);
        setResult(value);
      }
      setBase(next);
    });
  }

  function recall(value: number) {
    attempt(() => {
      const literal = formatValue(value, base);
      press(value < 0 ? "(" + literal + ")" : literal);
    });
  }

  function toggleFraction() {
    attempt(() => {
      const value = result ?? calculate(source, degrees, base);
      setFraction(fraction ? "" : asFraction(value));
      setResult(value);
    });
  }

  return <form className="floating math-pad" aria-label="Calculator panel" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}
    onSubmit={event => { event.preventDefault(); solve(); }}>
    <div className="calc-heading" style={{ flexWrap: "wrap" }}>
      <strong>Calculator</strong>
      {(["SHIFT", "ALPHA"] as const).map(key =>
        <button type="button" key={key} aria-pressed={modifier === key} className={modifier === key ? "calc-active" : ""}
          onClick={() => setModifier(modifier === key ? null : key)}>{key}</button>)}
      <button type="button" onClick={() => { setDegrees(!degrees); edit(source); }}>{degrees ? "DEG" : "RAD"}</button>
      <button type="button" onClick={() => { setAdvanced(!advanced); setModifier(null); }}>{advanced ? "FULL" : "BASIC"}</button>
      <button type="button" aria-label="Minimize calculator" onClick={close}>−</button>
    </div>
    <input ref={input} autoFocus autoComplete="off" spellCheck={false} maxLength={200} aria-label="Calculation"
      placeholder="sin(30) + 2 × 3" value={source} onChange={event => edit(event.target.value)} />
    {error ? <span role="alert">{error}</span> : <output>{answer}</output>}
    {hint && result === null && <small>Example: {hint[2]}</small>}
    <div className="calculator-memory" style={{ flexWrap: "wrap" }}>
      <button type="button" className={memory !== null ? "calc-active" : ""}
        onClick={() => attempt(() => store({ history, memory: result ?? calculate(source, degrees, base) }))}>STO</button>
      <button type="button" disabled={memory === null} onClick={() => memory !== null && recall(memory)}>RECALL</button>
      <button type="button" disabled={memory === null} onClick={() => store({ history, memory: null })}>MC</button>
      <button type="button" onClick={() => press(" mod ")}>MOD</button>
      <button type="button" onClick={() => press("%")}>%</button>
      <button type="button" onClick={() => press("!")}>n!</button>
    </div>
    <div className="keys">{keypad.map(key =>
      <button type="button" key={key} disabled={key === "Ans" && history.length === 0}
        onClick={() => key === "Ans" ? recall(history[0].value) : press(key)}>{key}</button>
    )}</div>
    <div className="calculator-science" style={{ flexWrap: "wrap" }}>
      {science.map(([label, prefix, title], i) =>
        <button type="button" key={label} title={title} onClick={() => {
          press(prefix);
          if (i < 3) setModifier("ALPHA");
        }}>{label}</button>)}
      <button type="button" title="Toggle fraction and decimal" disabled={base !== "DEC"} onClick={toggleFraction}>S⇔D</button>
    </div>
    <div>
      <button type="submit">=</button>
      <button type="button" disabled={!answer || !!error} onClick={() => insert(source + " = " + answer)}>Insert result</button>
    </div>
    <div className="calculator-bases" style={{ flexWrap: "wrap" }}>
      {(Object.keys(radices) as Base[]).map(item =>
        <button type="button" className={base === item ? "calc-active" : ""} key={item}
          onClick={() => changeBase(item)}>{item}</button>)}
      <span>Base {base}</span>
    </div>
    <details>
      <summary>History ({history.length})</summary>
      {history.map((row, i) => <button key={i} type="button" onClick={() => {
        setDegrees(row.degrees); setBase(row.base); setModifier(null); edit(row.source);
      }}>{row.source} = {formatValue(row.value, row.base)} · {row.degrees ? "DEG" : "RAD"}{row.base !== "DEC" && " · " + row.base}</button>)}
    </details>
  </form>;
}
