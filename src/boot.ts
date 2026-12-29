const loadClassicScript = (source: string) => new Promise<void>((resolve, reject) => {
  const script = document.createElement("script");
  script.src = source;
  script.onload = () => resolve();
  script.onerror = () => reject(new Error(`Could not load ${source}`));
  document.body.append(script);
});

const loadLegacyRuntime = async () => {
  await loadClassicScript("/legacy/mathjax-config.js");
  await loadClassicScript("/vendor/mathjax/tex-svg.js");

  if (document.querySelector("#root")) {
    await import("./main");
    return;
  }

  await loadClassicScript("/vendor/engines.js");
  await loadClassicScript("/legacy/media-store.js");
  await loadClassicScript("/legacy/app.js");
};

loadLegacyRuntime().catch(error => {
  console.error("Scribble could not start.", error);
});
