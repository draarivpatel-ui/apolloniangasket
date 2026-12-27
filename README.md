# ApollonianGasket

This browser tool explores Apollonian circle packings and exports the generated geometry as SVG, CSV, Markdown, or JSON. It is for geometry hobbyists and people adjusting a design before using a separate cutting program.

Try it at aariv.xyz/apolloniangasket/

## Open locally

Open `index.html` in a browser. To try the service worker, run `python3 -m http.server 8000` from this folder and open the local address it prints. No package install is needed.

## Tests

Run `npm test` with Node.js for the 10 tests and `npm run check` for a syntax check.

## What it does not do

It does not operate a laser cutter or show that a physical sheet will be strong or connected. The area and fractal values describe the finite generated circle list, not a physical measurement or a proof about the infinite gasket.

## How the maths works

`src/apolloniangasket_engine.js` holds the geometry. It starts with four curvatures satisfying Descartes' circle theorem, then uses Vieta reflection, `k_new = 2(k1 + k2 + k3) - k_old`, and the corresponding complex-center reflection to add circles. The same file checks tangency and estimates a fractal dimension from a finite log-log fit.

AI coding tools helped build this project.
