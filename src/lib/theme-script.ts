// Inline, render-blocking theme init (D10). Must be the FIRST child of <head>.
// Its sha256 is computed from the built HTML by scripts/postbuild.mjs and injected
// into the CSP in dist/_headers, so the CSP needs no 'unsafe-inline'.
export const themeInitScript =
  "(function(){var d=document.documentElement,t;try{t=localStorage.getItem('theme')}catch(e){}" +
  "if(t!=='light'&&t!=='dark'){t=window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}" +
  "d.setAttribute('data-theme',t)})();";
