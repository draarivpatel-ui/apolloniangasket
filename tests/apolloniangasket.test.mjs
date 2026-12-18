import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const engine = require('../src/apolloniangasket_engine.js');

let assertionCount = 0;

function ok(condition, message) {
  assertionCount += 1;
  assert.ok(condition, message);
}

function equal(actual, expected, message) {
  assertionCount += 1;
  assert.equal(actual, expected, message);
}

function deepEqual(actual, expected, message) {
  assertionCount += 1;
  assert.deepStrictEqual(actual, expected, message);
}

function throwsExactly(callback, message) {
  assertionCount += 1;
  assert.throws(callback, undefined, message);
}

function descartesTolerance(seed) {
  let scale = 0;
  for (const k of seed) scale += k * k;
  return Math.max(1e-9, 2e-10 * scale);
}

function overlapReport(packing) {
  const positive = packing.circles.filter((circle) => circle.k > 0);
  const outer = packing.circles.find((circle) => circle.k < 0);
  let overlapViolations = 0;
  let outerViolations = 0;
  let maxOverlap = -Infinity;
  let maxOuterViolation = -Infinity;
  for (let i = 0; i < positive.length; i += 1) {
    const a = positive[i];
    const outerDistance = Math.hypot(a.x - outer.x, a.y - outer.y);
    const outerViolation = outerDistance + a.radius - outer.radius;
    maxOuterViolation = Math.max(maxOuterViolation, outerViolation);
    if (outerViolation > 1e-7) outerViolations += 1;
    for (let j = i + 1; j < positive.length; j += 1) {
      const b = positive[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const overlap = a.radius + b.radius - d;
      maxOverlap = Math.max(maxOverlap, overlap);
      if (overlap > 1e-7) overlapViolations += 1;
    }
  }
  return { overlapViolations, outerViolations, maxOverlap, maxOuterViolation };
}

function duplicateGeometryCount(packing) {
  const positive = packing.circles.filter((circle) => circle.k > 0);
  let duplicates = 0;
  for (let i = 0; i < positive.length; i += 1) {
    for (let j = i + 1; j < positive.length; j += 1) {
      const a = positive[i];
      const b = positive[j];
      const curvatureScale = Math.max(1, Math.abs(a.k), Math.abs(b.k));
      if (Math.abs(a.k - b.k) < 1e-10 * curvatureScale &&
        Math.hypot(a.x - b.x, a.y - b.y) < 1e-9 * Math.max(1, packing.outerRadius)) {
        duplicates += 1;
      }
    }
  }
  return duplicates;
}

function xmlBalance(xml) {
  const withoutDeclaration = xml.replace(/<\?xml[\s\S]*?\?>/, '');
  const tagPattern = /<\/?[A-Za-z][^<>]*>/g;
  const stack = [];
  let tagCount = 0;
  let match;
  while ((match = tagPattern.exec(withoutDeclaration)) !== null) {
    const token = match[0];
    if (token.startsWith('</')) {
      const name = token.slice(2, -1).trim().split(/\s+/)[0];
      if (stack.pop() !== name) return { balanced: false, tagCount, remaining: stack.length };
    } else {
      const name = token.slice(1, -1).trim().split(/\s+/)[0].replace(/\/$/, '');
      tagCount += 1;
      if (!token.endsWith('/>')) stack.push(name);
    }
  }
  return { balanced: stack.length === 0, tagCount, remaining: stack.length };
}

function mulberry32(seed) {
  let state = seed | 0;
  return function random() {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

test('all curated seed quadruples satisfy the exact Descartes identity', () => {
  const presets = engine.listPresets();
  equal(presets.length, 6, 'exactly six curated presets are exposed');
  for (const preset of presets) {
    const seed = engine.normalizeSeedCurvatures(preset.curvatures);
    equal(seed.length, 4, preset.key + ' has four curvatures');
    ok(seed[0] < 0, preset.key + ' has a negative enclosing curvature');
    equal(seed.filter((k) => k > 0).length, 3, preset.key + ' has three positive curvatures');
    const residual = engine.descartesResidual(seed);
    ok(Math.abs(residual) <= descartesTolerance(seed), preset.key + ' Descartes residual is exact');
    if (preset.integer) {
      for (const k of seed) {
        ok(Math.abs(k - Math.round(k)) < 1e-12, preset.key + ' seed curvature is an exact integer');
      }
    } else {
      ok(seed.some((k) => Math.abs(k - Math.round(k)) > 1e-6), preset.key + ' is genuinely noninteger');
    }
  }
});

test('engine exposes both CommonJS and browser global entry points', () => {
  ok(engine && typeof engine.generatePacking === 'function', 'CommonJS export is available');
  const source = readFileSync(join(PROJECT_ROOT, 'src', 'apolloniangasket_engine.js'), 'utf8');
  const context = {};
  vm.runInNewContext(source, context, { filename: 'apolloniangasket_engine.js' });
  ok(context.ApollonianGasketEngine && typeof context.ApollonianGasketEngine.generatePacking === 'function', 'browser global export is available');
  equal(context.ApollonianGasketEngine.WORKSPACE_SCHEMA, engine.WORKSPACE_SCHEMA, 'browser and CommonJS schemas match');
});

test('quadratic residues modulo 24 are independently exact', () => {
  const residues = new Set();
  for (let value = 0; value < 24; value += 1) residues.add((value * value) % 24);
  deepEqual(Array.from(residues).sort((a, b) => a - b), engine.MOD24_QUADRATIC_RESIDUES, 'quadratic residues modulo 24 match direct squaring');
});

test('Vieta reflection and complex center reflection are exact in a canonical quadruple', () => {
  const seed = [-1, 2, 2, 3];
  const centers = engine.solveSeedCenters(seed);
  const circles = seed.map((k, index) => ({
    k,
    radius: k < 0 ? -1 / k : 1 / k,
    x: centers[index].x,
    y: centers[index].y
  }));
  const reflected = engine.reflectCircle([circles[0], circles[1], circles[2]], circles[3]);
  equal(reflected.k, 3, 'Vieta reflected curvature is exactly 3');
  ok(Math.abs(reflected.x) < 1e-12, 'complex reflected x coordinate is centered');
  ok(Math.abs(reflected.y + 2 / 3) < 1e-12, 'complex reflected y coordinate is exact');
  throwsExactly(() => engine.normalizeSeedCurvatures([-1, 2, 2, 4]), 'invalid non-Descartes quadruple is rejected');
  throwsExactly(() => engine.normalizeSeedCurvatures([-1, 2, 2]), 'short quadruple is rejected');
  throwsExactly(() => engine.normalizeSeedCurvatures([1, 2, 2, 3]), 'quadruple without an enclosing negative curvature is rejected');
});

test('all presets preserve tangency, nonoverlap, integer arithmetic, and scaling laws', () => {
  const presets = engine.listPresets();
  for (const preset of presets) {
    const packing = engine.generatePacking(preset.key, {
      maxCircles: 320,
      outerDiameterMm: 240,
      kerfMm: 0.2,
      minimumWebMm: 0.8
    });
    equal(packing.circles.length, 320, preset.key + ' reaches the configured deterministic circle count');
    ok(packing.audit.seedTangencyError < 1e-8, preset.key + ' seed tangency residual below 1e-8');
    ok(packing.audit.maxGeneratedTangencyError < 1e-8, preset.key + ' generated tangency residual below 1e-8');
    ok(packing.audit.complexDescartesResidual < 1e-8, preset.key + ' complex Descartes residual below 1e-8');
    equal(packing.audit.integer.mod24ReflectionFailures, 0, preset.key + ' has no mod-24 reflection failures');

    let previousGeneratedCurvature = 0;
    for (const circle of packing.circles) {
      if (!circle.seed) {
        ok(circle.tangencyError < 1e-8, preset.key + ' circle ' + circle.id + ' exact tangency');
        ok(circle.parentIds.length === 3, preset.key + ' circle ' + circle.id + ' has three parents');
        ok(circle.k >= previousGeneratedCurvature - 1e-9, preset.key + ' circle ' + circle.id + ' honors largest-radius priority order');
        previousGeneratedCurvature = circle.k;
      }
      if (preset.integer) {
        ok(Math.abs(circle.k - Math.round(circle.k)) < 1e-9, preset.key + ' circle ' + circle.id + ' integer curvature');
      }
    }

    const overlaps = overlapReport(packing);
    equal(overlaps.overlapViolations, 0, preset.key + ' has zero overlapping circle interiors');
    equal(overlaps.outerViolations, 0, preset.key + ' has zero outer containment violations');
    ok(overlaps.maxOverlap <= 1e-7, preset.key + ' maximum overlap slack within tolerance');
    ok(overlaps.maxOuterViolation <= 1e-7, preset.key + ' maximum outer violation within tolerance');

    let previousEta = 0;
    for (const point of packing.areaCoverage.series) {
      ok(point.eta >= previousEta - 1e-15, preset.key + ' area coverage is monotonic at circle ' + point.circleId);
      ok(point.eta < 1, preset.key + ' finite area coverage remains below one at circle ' + point.circleId);
      previousEta = point.eta;
    }
    ok(packing.areaCoverage.eta > 0 && packing.areaCoverage.eta < 1, preset.key + ' packing fraction is in (0, 1)');
    ok(packing.fractal.dimension >= 1.10 && packing.fractal.dimension <= 1.50, preset.key + ' fractal dimension estimate in range');
    ok(packing.fractal.rSquared > 0.9, preset.key + ' fractal log-log fit is strongly linear');

    if (preset.integer) {
      ok(packing.audit.integer.allInteger, preset.key + ' integer audit agrees all bends are integral');
      ok(packing.audit.integer.maxIntegerDeviation < 1e-9, preset.key + ' maximum integer deviation below 1e-9');
      equal(packing.audit.integer.diophantineTriples.count, 316, preset.key + ' every generated circle contributes a parent triple');
      ok(packing.audit.integer.diophantineTriples.allInteger, preset.key + ' all parent triples are integer Diophantine triples');
      ok(packing.audit.integer.diophantineTriples.maxIntegerDeviation < 1e-9, preset.key + ' parent triple integer deviation below 1e-9');
      ok(packing.audit.integer.mod24Orbit !== null, preset.key + ' has an independent mod-24 orbit closure');
      equal(packing.audit.integer.mod24Orbit.violationCount, 0, preset.key + ' all observed bends lie in the mod-24 orbit');
      equal(packing.audit.integer.mod24Orbit.primeViolationCount, 0, preset.key + ' all prime bends lie in the mod-24 orbit');
      const independentOrbit = engine.computeMod24Orbit(preset.curvatures);
      deepEqual(packing.audit.integer.mod24Orbit.admissibleResidues, independentOrbit.residues, preset.key + ' mod-24 orbit is reproducible');
      if (preset.key === 'deep-diophantine') {
        deepEqual(independentOrbit.residues, [0, 1, 4, 9, 12, 16], 'deep Diophantine orbit is exactly the quadratic residues modulo 24');
        ok(packing.audit.integer.mod24Orbit.quadraticResidueOrbit, 'deep Diophantine quadratic-residue orbit is detected');
      }
      for (const detail of packing.audit.integer.primeDetails) {
        equal(detail.residue, ((detail.value % 24) + 24) % 24, preset.key + ' prime ' + detail.value + ' residue is exact');
        ok(independentOrbit.residues.includes(detail.residue), preset.key + ' prime ' + detail.value + ' residue is admissible');
        if (detail.value > 3) {
          ok(detail.coprimeTo24, preset.key + ' prime ' + detail.value + ' is coprime to 24');
        }
        for (const symbol of [detail.legendreMinusOne, detail.legendreTwo, detail.legendreMinusThree]) {
          if (symbol !== null) ok(symbol === -1 || symbol === 0 || symbol === 1, preset.key + ' prime ' + detail.value + ' Legendre symbol is exact');
        }
      }
    } else {
      ok(!packing.audit.integer.allInteger, preset.key + ' continuous seed is not misclassified as integral');
    }
  }
});

test('minimum physical radius filtering and geometric deduplication are exact', () => {
  for (const preset of engine.listPresets()) {
    const packing = engine.generatePacking(preset.key, { maxCircles: 260, outerDiameterMm: 240 });
    equal(duplicateGeometryCount(packing), 0, preset.key + ' has zero duplicate circle geometry');
  }

  const filtered = engine.generatePacking('classic-symmetric', {
    maxCircles: 1200,
    minRadiusMm: 0.5,
    outerDiameterMm: 200
  });
  const scale = filtered.fabrication.scaleMmPerUnit;
  ok(filtered.circles.length < 1200, 'physical radius filter terminates before the maximum count');
  for (const circle of filtered.circles) {
    if (circle.k > 0) {
      ok(circle.radius * scale >= 0.5 - 1e-9, 'filtered circle ' + circle.id + ' honors minimum physical radius');
    }
  }
  ok(filtered.generationOptions.minRadiusMm > 0.49 && filtered.generationOptions.minRadiusMm < 0.51, 'minimum physical radius is recorded in millimeters');
});

test('layered SVG export is well formed, physical, and generation banded', () => {
  const packing = engine.generatePacking('classic-symmetric', {
    maxCircles: 220,
    outerDiameterMm: 197,
    kerfMm: 0.18,
    minimumWebMm: 0.75
  });
  const svg = engine.exportSVG(packing, { labels: true });
  ok(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), 'SVG starts with an XML declaration');
  ok(svg.includes('<svg '), 'SVG has a root svg element');
  ok(svg.includes('width="197mm"'), 'SVG physical width is millimeter scaled');
  ok(svg.includes('height="197mm"'), 'SVG physical height is millimeter scaled');
  ok(svg.includes('viewBox="0 0 197 197"'), 'SVG viewBox matches physical diameter');
  ok(svg.includes('id="outer-frame"'), 'SVG includes an outer frame layer');
  ok(svg.includes('id="generation-0"'), 'SVG includes generation zero band');
  ok(svg.includes('id="curvature-labels"'), 'SVG includes curvature labels when enabled');
  const balance = xmlBalance(svg);
  ok(balance.balanced, 'SVG XML tags are balanced');
  ok(balance.tagCount > packing.circles.length, 'SVG contains all circle and layer tags');
  const circleTags = (svg.match(/<circle\b/g) || []).length;
  equal(circleTags, packing.circles.filter((circle) => circle.k > 0).length + 1, 'SVG has one frame circle plus every positive gasket circle');
  const seedCircleMatch = svg.match(/<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)" data-k="2" data-id="2"\/>/);
  ok(seedCircleMatch !== null, 'SVG first integer seed circle is addressable');
  if (seedCircleMatch) {
    deepEqual(seedCircleMatch.slice(1, 4), ['147.75', '98.5', '49.25'], 'SVG seed circle has exact millimeter transform');
  }
  const unlabeled = engine.exportSVG(packing, { labels: false });
  ok(!unlabeled.includes('id="curvature-labels"'), 'SVG label layer can be disabled');

  const fabrication = packing.fabrication;
  const expectedPerimeter = 2 * Math.PI * packing.outerRadius * fabrication.scaleMmPerUnit +
    packing.circles.filter((circle) => circle.k > 0).reduce((total, circle) => total + 2 * Math.PI * circle.radius * fabrication.scaleMmPerUnit, 0);
  ok(Math.abs(fabrication.totalPerimeterMm - expectedPerimeter) < 1e-7, 'total laser perimeter is exactly summed');
  equal(fabrication.generationBreakdown.reduce((total, row) => total + row.count, 0), packing.circles.filter((circle) => circle.k > 0).length, 'generation breakdown accounts for every inner circle');
  ok(fabrication.outerDiameterMm >= 60 && fabrication.outerDiameterMm <= 400, 'outer diameter is within fabrication bounds');
  ok(fabrication.tangentContactCount > 0, 'exact tangent point contacts are counted');
  ok(fabrication.minimumAbsoluteWebGapMm < 1e-7, 'absolute web audit sees mathematically exact tangent contacts');
});

test('CSV, Markdown, and JSON workspace exports are deterministic and safe', () => {
  const packing = engine.generatePacking('asymmetric-integer', {
    maxCircles: 123,
    minRadiusMm: 0.03,
    outerDiameterMm: 222,
    kerfMm: 0.17,
    minimumWebMm: 0.7
  });

  equal(engine.csvSafeCell('=sum(1)'), "'=sum(1)", 'CSV equals prefix is escaped');
  equal(engine.csvSafeCell('+1'), "'+1", 'CSV plus prefix is escaped');
  equal(engine.csvSafeCell('-12'), "'-12", 'CSV minus prefix is escaped');
  equal(engine.csvSafeCell('@name'), "'@name", 'CSV at prefix is escaped');
  equal(engine.csvSafeCell('\tcell'), "'\tcell", 'CSV tab prefix is escaped');
  equal(engine.csvSafeCell('\rcell'), "\"'\rcell\"", 'CSV carriage return prefix is escaped and quoted');
  equal(engine.csvSafeCell('plain,cell'), '"plain,cell"', 'CSV commas are quoted');

  const csv = engine.exportCSV(packing);
  const csvLines = csv.trimEnd().split('\n');
  equal(csvLines.length, packing.circles.length + 1, 'CSV row count matches circle count plus header');
  ok(csvLines[0].startsWith('id,generation,curvature'), 'CSV header is deterministic');
  ok(csvLines[1].includes("'-6"), 'CSV negative enclosing curvature is injection escaped');

  const markdown = engine.exportMarkdown(packing);
  ok(markdown.includes('# ApollonianGasket laser-cut geometry brief'), 'Markdown brief has a title');
  ok(markdown.includes('Descartes residual'), 'Markdown includes theorem audit');
  ok(markdown.includes('Total vector perimeter'), 'Markdown includes laser perimeter');
  ok(!markdown.includes('\u2013') && !markdown.includes('\u2014'), 'Markdown uses no en or em dashes');

  const workspace = engine.exportWorkspace(packing);
  const parsed = JSON.parse(workspace);
  equal(parsed.schema, engine.WORKSPACE_SCHEMA, 'workspace schema is exact');
  equal(parsed.circleCount, packing.circles.length, 'workspace circle count matches');
  const imported = engine.importWorkspace(workspace);
  equal(imported.circleCount, packing.circles.length, 'workspace import regenerates the same circle count');
  equal(imported.checksum, parsed.packingChecksum, 'workspace checksum round-trips exactly');
  equal(engine.exportWorkspace(imported.packing), workspace, 'workspace export/import/export round-trip is byte deterministic');
  throwsExactly(() => engine.importWorkspace({ schema: 'wrong' }), 'invalid workspace schema is rejected');

  const customPacking = engine.generatePacking({
    key: 'custom-double-classic',
    name: 'Custom Double Classic',
    curvatures: [-2, 4, 4, 6],
    integer: true,
    description: 'Scaled custom test quadruple'
  }, { maxCircles: 80, outerDiameterMm: 180 });
  const customWorkspace = engine.exportWorkspace(customPacking);
  const customImported = engine.importWorkspace(customWorkspace);
  equal(customImported.packing.seedKey, 'custom-double-classic', 'custom workspace preset key survives round-trip');
  equal(engine.exportWorkspace(customImported.packing), customWorkspace, 'custom workspace round-trip is byte deterministic');

  const depthLimited = engine.generatePacking('three-fold', { maxCircles: 500, maxDepth: 4, outerDiameterMm: 160 });
  const depthWorkspace = engine.exportWorkspace(depthLimited);
  const depthImported = engine.importWorkspace(depthWorkspace);
  equal(depthImported.packing.maxGenerationDepth, depthLimited.maxGenerationDepth, 'finite maxDepth survives workspace round-trip');
  equal(engine.exportWorkspace(depthImported.packing), depthWorkspace, 'finite maxDepth workspace is byte deterministic');
});

test('132 deterministic seeded fuzz cases reproduce exact geometry and audits', () => {
  const presets = engine.listPresets();
  const cases = 132;
  for (let caseIndex = 0; caseIndex < cases; caseIndex += 1) {
    const random = mulberry32(0xA2027 + caseIndex * 997);
    const preset = presets[caseIndex % presets.length];
    const maxCircles = 60 + Math.floor(random() * 70);
    const outerDiameterMm = 60 + random() * 340;
    const minRadiusMm = random() * 0.08;
    const options = {
      maxCircles,
      outerDiameterMm,
      minRadiusMm,
      kerfMm: random() * 0.35,
      minimumWebMm: random() * 1.2
    };
    if (random() < 0.35) options.maxDepth = 3 + Math.floor(random() * 8);

    const first = engine.generatePacking(preset.key, options);
    const second = engine.generatePacking(preset.key, options);
    const label = 'fuzz ' + caseIndex + ' ' + preset.key;
    equal(engine.checksumPacking(first), engine.checksumPacking(second), label + ' deterministic checksum');
    ok(first.circles.length >= 4, label + ' has at least the seed quadruple');
    ok(first.circles.length <= maxCircles, label + ' honors maximum circle count');
    ok(first.audit.seedTangencyError < 1e-8, label + ' seed tangency exact');
    ok(first.audit.maxGeneratedTangencyError < 1e-8, label + ' generated tangency exact');
    const overlaps = overlapReport(first);
    equal(overlaps.overlapViolations, 0, label + ' zero overlapping interiors');
    equal(overlaps.outerViolations, 0, label + ' zero containment violations');
    ok(first.areaCoverage.eta > 0 && first.areaCoverage.eta < 1, label + ' area fraction bounded');
    ok(first.audit.integer.mod24ReflectionFailures === 0, label + ' exact mod-24 arithmetic');
    if (preset.integer) {
      ok(first.audit.integer.maxIntegerDeviation < 1e-9, label + ' integer curvature audit');
      ok(first.audit.integer.mod24Orbit && first.audit.integer.mod24Orbit.violationCount === 0, label + ' mod-24 orbit closure audit');
    }
  }
});

test('offline application assets, package hygiene, and byte scan are exact', () => {
  const packageJson = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf8'));
  deepEqual(packageJson.dependencies, {}, 'package dependencies are exactly empty');
  deepEqual(packageJson.devDependencies, {}, 'package devDependencies are exactly empty');

  for (const file of [
    'index.html',
    'styles.css',
    'src/app.js',
    'src/apolloniangasket_engine.js',
    'sw.js',
    'manifest.webmanifest',
    'assets/icon-192.png',
    'assets/icon-512.png'
  ]) {
    ok(statSync(join(PROJECT_ROOT, file)).isFile(), file + ' exists');
  }

  for (const icon of ['assets/icon-192.png', 'assets/icon-512.png']) {
    const bytes = readFileSync(join(PROJECT_ROOT, icon));
    deepEqual(Array.from(bytes.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10], icon + ' has a PNG signature');
    const expectedSize = icon.includes('192') ? 192 : 512;
    equal(bytes.readUInt32BE(16), expectedSize, icon + ' IHDR width is exact');
    equal(bytes.readUInt32BE(20), expectedSize, icon + ' IHDR height is exact');
  }

  const manifest = JSON.parse(readFileSync(join(PROJECT_ROOT, 'manifest.webmanifest'), 'utf8'));
  equal(manifest.display, 'standalone', 'manifest is standalone offline capable');
  ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2, 'manifest has local generated icons');
  const serviceWorker = readFileSync(join(PROJECT_ROOT, 'sw.js'), 'utf8');
  for (const asset of ['./index.html', './styles.css', './src/apolloniangasket_engine.js', './src/app.js', './manifest.webmanifest', './assets/icon-192.png', './assets/icon-512.png']) {
    ok(serviceWorker.includes("'" + asset + "'"), 'service worker precaches ' + asset);
  }

  const files = [];
  function walk(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) files.push(full);
    }
  }
  walk(PROJECT_ROOT);
  ok(files.length >= 12, 'project file scan covers the complete deliverable');

  const forbidden = [
    ['plain web scheme', Buffer.from('http' + '://', 'ascii')],
    ['secure web scheme', Buffer.from('https' + '://', 'ascii')],
    ['em dash bytes', Buffer.from([0xe2, 0x80, 0x94])],
    ['en dash bytes', Buffer.from([0xe2, 0x80, 0x93])]
  ];
  const offenders = [];
  for (const file of files) {
    const bytes = readFileSync(file);
    for (const [label, pattern] of forbidden) {
      if (bytes.includes(pattern)) offenders.push(relative(PROJECT_ROOT, file) + ': ' + label);
    }
  }
  deepEqual(offenders, [], 'zero external web schemes and zero en or em dash bytes in every project file');
});

after(() => {
  console.log('EXACT_ASSERTION_COUNT ' + assertionCount);
});
