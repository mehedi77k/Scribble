interface Window {
  MathJax?: {
    startup: { promise: Promise<void> };
    tex2svgPromise: (source: string, options: { display: boolean }) => Promise<HTMLElement>;
  };
}
