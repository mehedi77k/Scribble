window.MathJax = {
  loader: {
    paths: { mathjax: "vendor/mathjax" },
    load: [
      "[tex]/amscd", "[tex]/bbox", "[tex]/bbm", "[tex]/boldsymbol",
      "[tex]/bussproofs", "[tex]/cancel", "[tex]/cases", "[tex]/centernot",
      "[tex]/colortbl", "[tex]/colorv2", "[tex]/dsfont", "[tex]/empheq",
      "[tex]/enclose", "[tex]/extpfeil", "[tex]/gensymb", "[tex]/mathtools",
      "[tex]/mhchem", "[tex]/physics", "[tex]/textcomp", "[tex]/unicode",
      "[tex]/units", "[tex]/upgreek"
    ]
  },
  tex: {
    packages: {
      "[+]": [
        "amscd", "bbox", "bbm", "boldsymbol", "bussproofs", "cancel",
        "cases", "centernot", "colortbl", "colorv2", "dsfont", "empheq",
        "enclose", "extpfeil", "gensymb", "mathtools", "mhchem",
        "physics", "textcomp", "unicode", "units", "upgreek"
      ]
    }
  },
  startup: { typeset: false },
  svg: { fontCache: "local" }
};
