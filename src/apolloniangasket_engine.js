(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ApollonianGasketEngine = api;
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ENGINE_VERSION = '1.0.0';
  const WORKSPACE_SCHEMA = 'apollonian-gasket-workspace-v1';
  const PHI = (1 + Math.sqrt(5)) / 2;
  const REFERENCE_DIMENSION = 1.30568;
  const MOD24_QUADRATIC_RESIDUES = Object.freeze([0, 1, 4, 9, 12, 16]);

  const PRESETS = Object.freeze({
    'classic-symmetric': Object.freeze({
      key: 'classic-symmetric',
      name: 'Classic Symmetric',
      curvatures: Object.freeze([-1, 2, 2, 3]),
      integer: true,
      description: 'Iconic twin-circle mirror gasket'
    }),
    'asymmetric-integer': Object.freeze({
      key: 'asymmetric-integer',
      name: 'Asymmetric Integer',
      curvatures: Object.freeze([-6, 11, 14, 15]),
      integer: true,
      description: 'Rich spiral chain of integer bends'
    }),
    'ford-bugle': Object.freeze({
      key: 'ford-bugle',
      name: 'Bugle / Ford-Style',
      curvatures: Object.freeze([-2, 3, 6, 7]),
      integer: true,
      description: 'Dense nested crescent cascade'
    }),
    'three-fold': Object.freeze({
      key: 'three-fold',
      name: 'Three-Fold Symmetric',
      curvatures: Object.freeze([-3, 5, 8, 8]),
      integer: true,
      description: 'Balanced triplet medallion'
    }),
    'deep-diophantine': Object.freeze({
      key: 'deep-diophantine',
      name: 'Deep Diophantine',
      curvatures: Object.freeze([-12, 25, 25, 28]),
      integer: true,
      description: 'Fine filigree ring-necklace geometry'
    }),
    'golden-ratio': Object.freeze({
      key: 'golden-ratio',
      name: 'Continuous Golden Ratio',
      curvatures: Object.freeze([-PHI, 2 * PHI, 2 * PHI, 3 * PHI]),
      integer: false,
      description: 'Continuous real curvatures using the golden ratio scale'
    })
  });

  function finiteNumber(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(label + ' must be a finite number');
    }
    return value;
  }

  function sum(values) {
    let total = 0;
    for (const value of values) total += value;
    return total;
  }

  function positiveMod(value, modulus) {
    return ((value % modulus) + modulus) % modulus;
  }

  function descartesResidual(curvatures) {
    const s = sum(curvatures);
    let q = 0;
    for (const k of curvatures) q += k * k;
    return s * s - 2 * q;
  }

  function normalizeSeedCurvatures(input) {
    if (!Array.isArray(input) || input.length !== 4) {
      throw new Error('seed quadruple must contain exactly four curvatures');
    }
    const values = input.map((value, index) => finiteNumber(value, 'curvature ' + (index + 1)));
    for (const value of values) {
      if (value === 0) throw new Error('curvatures must be nonzero');
    }
    const negative = values.filter((value) => value < 0);
    if (negative.length !== 1) {
      throw new Error('seed quadruple must contain exactly one negative enclosing curvature');
    }
    const outer = negative[0];
    const inner = values.filter((value) => value > 0);
    if (inner.length !== 3) {
      throw new Error('seed quadruple must contain exactly three positive inner curvatures');
    }
    const normalized = [outer].concat(inner);
    const rounded = normalized.map((k) => Math.round(k));
    const exactIntegerSeed = normalized.every((k, index) => Math.abs(k - rounded[index]) < 1e-12 && Number.isSafeInteger(rounded[index]));
    if (exactIntegerSeed) {
      const big = rounded.map((k) => BigInt(k));
      const total = big.reduce((a, b) => a + b, 0n);
      const squares = big.reduce((a, b) => a + b * b, 0n);
      const exactResidual = total * total - 2n * squares;
      if (exactResidual !== 0n) {
        throw new Error('seed quadruple does not satisfy the exact integer Descartes circle theorem, residual ' + exactResidual.toString());
      }
    } else {
      const residual = descartesResidual(normalized);
      let scale = 0;
      for (const k of normalized) scale += k * k;
      const tolerance = Math.max(1e-9, 64 * Number.EPSILON * scale);
      if (Math.abs(residual) > tolerance) {
        throw new Error('seed quadruple does not satisfy the Descartes circle theorem, residual ' + residual);
      }
    }
    return normalized;
  }

  function radiusForCurvature(k) {
    return k < 0 ? -1 / k : 1 / k;
  }

  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function solveLinearSystem(matrixInput, rhsInput) {
    const n = rhsInput.length;
    const a = matrixInput.map((row) => row.slice());
    const b = rhsInput.slice();
    for (let column = 0; column < n; column += 1) {
      let pivot = column;
      for (let row = column + 1; row < n; row += 1) {
        if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
      }
      if (Math.abs(a[pivot][column]) < 1e-30) {
        throw new Error('singular linear system in seed construction');
      }
      if (pivot !== column) {
        const rowSwap = a[column];
        a[column] = a[pivot];
        a[pivot] = rowSwap;
        const valueSwap = b[column];
        b[column] = b[pivot];
        b[pivot] = valueSwap;
      }
      for (let row = column + 1; row < n; row += 1) {
        const factor = a[row][column] / a[column][column];
        for (let q = column; q < n; q += 1) {
          a[row][q] -= factor * a[column][q];
        }
        b[row] -= factor * b[column];
      }
    }
    const x = new Array(n).fill(0);
    for (let row = n - 1; row >= 0; row -= 1) {
      let value = b[row];
      for (let q = row + 1; q < n; q += 1) value -= a[row][q] * x[q];
      x[row] = value / a[row][row];
    }
    return x;
  }

  function refineSeedCenters(curvatures, centers) {
    const outerRadius = -1 / curvatures[0];
    const radii = curvatures.map((k, index) => index === 0 ? outerRadius : 1 / k);
    const anchor = centers[1];
    const p = [centers[2].x, centers[2].y, centers[3].x, centers[3].y];

    function constraints() {
      const c2 = { x: p[0], y: p[1] };
      const c3 = { x: p[2], y: p[3] };
      return [
        { x: c2.x, y: c2.y, tx: 0, ty: 0, expected: outerRadius - radii[2], variables: [0, 1] },
        { x: c3.x, y: c3.y, tx: 0, ty: 0, expected: outerRadius - radii[3], variables: [2, 3] },
        { x: c2.x, y: c2.y, tx: anchor.x, ty: anchor.y, expected: radii[1] + radii[2], variables: [0, 1] },
        { x: c3.x, y: c3.y, tx: anchor.x, ty: anchor.y, expected: radii[1] + radii[3], variables: [2, 3] },
        { x: c3.x, y: c3.y, tx: c2.x, ty: c2.y, expected: radii[2] + radii[3], variables: [2, 3, 0, 1] }
      ];
    }

    for (let iteration = 0; iteration < 14; iteration += 1) {
      const rows = constraints();
      const residuals = [];
      const jacobian = [];
      let maxResidual = 0;
      for (const row of rows) {
        const dx = row.x - row.tx;
        const dy = row.y - row.ty;
        const d = Math.hypot(dx, dy);
        const residual = d - row.expected;
        residuals.push(residual);
        maxResidual = Math.max(maxResidual, Math.abs(residual));
        const line = [0, 0, 0, 0];
        if (d > 0) {
          line[row.variables[0]] = dx / d;
          line[row.variables[1]] = dy / d;
          if (row.variables.length === 4) {
            line[row.variables[2]] = -dx / d;
            line[row.variables[3]] = -dy / d;
          }
        }
        jacobian.push(line);
      }
      if (maxResidual < 2e-14 * Math.max(1, outerRadius)) break;

      const normal = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
      const rhs = [0, 0, 0, 0];
      for (let q = 0; q < residuals.length; q += 1) {
        for (let i = 0; i < 4; i += 1) {
          rhs[i] += jacobian[q][i] * residuals[q];
          for (let j = 0; j < 4; j += 1) {
            normal[i][j] += jacobian[q][i] * jacobian[q][j];
          }
        }
      }
      let step;
      try {
        step = solveLinearSystem(normal, rhs);
      } catch (error) {
        break;
      }
      let stepNorm = 0;
      for (let i = 0; i < 4; i += 1) {
        p[i] -= step[i];
        stepNorm = Math.max(stepNorm, Math.abs(step[i]));
      }
      if (stepNorm < 1e-15 * Math.max(1, outerRadius)) break;
    }

    centers[2] = { x: p[0], y: p[1] };
    centers[3] = { x: p[2], y: p[3] };
    return centers;
  }

  function solveSeedCenters(curvatures) {
    const outerRadius = -1 / curvatures[0];
    const radii = curvatures.map((k, index) => index === 0 ? outerRadius : 1 / k);
    const a = outerRadius - radii[1];
    if (a <= 0) {
      throw new Error('first inner circle must fit inside the enclosing circle');
    }

    const center1 = { x: 0, y: 0 };
    const center2 = { x: a, y: 0 };

    const d02 = outerRadius - radii[2];
    const d12 = radii[1] + radii[2];
    const x2 = (a * a + d02 * d02 - d12 * d12) / (2 * a);
    const y2Squared = Math.max(0, d02 * d02 - x2 * x2);
    const y2 = Math.sqrt(y2Squared);
    const center3 = { x: x2, y: y2 };

    const d03 = outerRadius - radii[3];
    const d13 = radii[1] + radii[3];
    const d23 = radii[2] + radii[3];
    const x3 = (a * a + d03 * d03 - d13 * d13) / (2 * a);
    const y3Squared = Math.max(0, d03 * d03 - x3 * x3);
    const y3Magnitude = Math.sqrt(y3Squared);
    let best = null;
    for (const sign of [1, -1]) {
      const candidate = { x: x3, y: sign * y3Magnitude };
      const error = Math.abs(Math.hypot(candidate.x - center3.x, candidate.y - center3.y) - d23);
      if (!best || error < best.error) best = { center: candidate, error };
    }
    if (!best || !Number.isFinite(best.center.x) || !Number.isFinite(best.center.y)) {
      throw new Error('unable to construct a finite seed embedding');
    }

    const centers = [center1, center2, center3, best.center];
    return refineSeedCenters(curvatures, centers);
  }

  function complexMultiply(a, b) {
    return { x: a.x * b.x - a.y * b.y, y: a.x * b.y + a.y * b.x };
  }

  function complexDescartesResidual(circleRecords) {
    if (!Array.isArray(circleRecords) || circleRecords.length !== 4) {
      throw new Error('complex Descartes residual requires four circles');
    }
    let sumX = 0;
    let sumY = 0;
    let squareX = 0;
    let squareY = 0;
    for (const circle of circleRecords) {
      const b = { x: circle.k * circle.x, y: circle.k * circle.y };
      const b2 = complexMultiply(b, b);
      sumX += b.x;
      sumY += b.y;
      squareX += b2.x;
      squareY += b2.y;
    }
    const totalSquared = complexMultiply({ x: sumX, y: sumY }, { x: sumX, y: sumY });
    return Math.hypot(totalSquared.x - 2 * squareX, totalSquared.y - 2 * squareY);
  }

  function reflectCircle(triple, replaced) {
    let curvatureSum = 0;
    let bx = 0;
    let by = 0;
    for (const circle of triple) {
      curvatureSum += circle.k;
      bx += circle.k * circle.x;
      by += circle.k * circle.y;
    }
    const k = 2 * curvatureSum - replaced.k;
    const reflectedBx = 2 * bx - replaced.k * replaced.x;
    const reflectedBy = 2 * by - replaced.k * replaced.y;
    return {
      k,
      x: reflectedBx / k,
      y: reflectedBy / k
    };
  }

  function compareCandidates(a, b) {
    if (a.k !== b.k) return a.k - b.k;
    if (a.generation !== b.generation) return a.generation - b.generation;
    return a.serial - b.serial;
  }

  class MinHeap {
    constructor() {
      this.items = [];
    }

    get size() {
      return this.items.length;
    }

    push(item) {
      const items = this.items;
      items.push(item);
      let index = items.length - 1;
      while (index > 0) {
        const parent = (index - 1) >> 1;
        if (compareCandidates(items[parent], item) <= 0) break;
        items[index] = items[parent];
        index = parent;
      }
      items[index] = item;
    }

    pop() {
      const items = this.items;
      if (items.length === 0) return null;
      const result = items[0];
      const last = items.pop();
      if (items.length > 0) {
        items[0] = last;
        let index = 0;
        while (true) {
          const left = index * 2 + 1;
          const right = left + 1;
          let smallest = index;
          if (left < items.length && compareCandidates(items[left], items[smallest]) < 0) smallest = left;
          if (right < items.length && compareCandidates(items[right], items[smallest]) < 0) smallest = right;
          if (smallest === index) break;
          const swap = items[index];
          items[index] = items[smallest];
          items[smallest] = swap;
          index = smallest;
        }
      }
      return result;
    }
  }

  function normalizeFabricationOptions(options) {
    const outerDiameterMm = options.outerDiameterMm == null ? 240 : finiteNumber(Number(options.outerDiameterMm), 'outer diameter');
    if (outerDiameterMm < 60 || outerDiameterMm > 400) {
      throw new Error('outer diameter must be in the range [60, 400] mm');
    }
    const kerfMm = options.kerfMm == null ? 0.2 : finiteNumber(Number(options.kerfMm), 'laser kerf');
    const minimumWebMm = options.minimumWebMm == null ? 0.8 : finiteNumber(Number(options.minimumWebMm), 'minimum web width');
    if (kerfMm < 0 || minimumWebMm < 0) throw new Error('fabrication widths must be nonnegative');
    return { outerDiameterMm, kerfMm, minimumWebMm };
  }

  function normalizeGenerationOptions(options, outerRadius, fabrication) {
    const maxCirclesRaw = options.maxCircles == null ? 600 : Number(options.maxCircles);
    if (!Number.isFinite(maxCirclesRaw)) throw new Error('max circle count must be finite');
    const maxCircles = Math.max(4, Math.min(2400, Math.floor(maxCirclesRaw)));
    const scale = fabrication.outerDiameterMm / (2 * outerRadius);
    let minRadius = 0;
    if (options.minRadius != null) {
      minRadius = finiteNumber(Number(options.minRadius), 'minimum normalized radius');
    } else if (options.minRadiusMm != null) {
      minRadius = finiteNumber(Number(options.minRadiusMm), 'minimum radius in mm') / scale;
    }
    if (minRadius < 0) throw new Error('minimum radius must be nonnegative');
    let maxDepth = Infinity;
    if (options.maxDepth != null) {
      const depth = Number(options.maxDepth);
      if (!Number.isFinite(depth) || depth < 0) throw new Error('max depth must be a nonnegative finite number');
      maxDepth = Math.floor(depth);
    }
    return {
      maxCircles,
      minRadius,
      minRadiusMm: minRadius * scale,
      maxDepth
    };
  }

  function circleTangencyError(child, parent) {
    const d = distance(child, parent);
    const expected = parent.k < 0 ? parent.radius - child.radius : parent.radius + child.radius;
    return Math.abs(d - expected);
  }

  function findDuplicate(circles, candidate, outerRadius) {
    const centerTolerance = Math.max(1e-12, outerRadius * 1e-9);
    for (const circle of circles) {
      const kTolerance = Math.max(1e-9, 1e-10 * Math.max(Math.abs(circle.k), Math.abs(candidate.k)));
      if (Math.abs(circle.k - candidate.k) <= kTolerance) {
        if (Math.hypot(circle.x - candidate.x, circle.y - candidate.y) <= centerTolerance) {
          return circle;
        }
      }
    }
    return null;
  }

  function sortedTriple(ids) {
    return ids.slice().sort((a, b) => a - b);
  }

  function generateFromSeed(seedCurvatures, presetInfo, optionsInput) {
    const options = optionsInput || {};
    const seed = normalizeSeedCurvatures(seedCurvatures);
    const centers = solveSeedCenters(seed);
    const outerRadius = -1 / seed[0];
    const fabrication = normalizeFabricationOptions(options);
    const generationOptions = normalizeGenerationOptions(options, outerRadius, fabrication);

    const circles = seed.map((k, index) => ({
      id: index + 1,
      k,
      radius: radiusForCurvature(k),
      x: centers[index].x,
      y: centers[index].y,
      generation: 0,
      parentIds: [],
      replacedId: null,
      seed: true,
      tangencyError: 0,
      reflectionError: 0
    }));
    const byId = new Map(circles.map((circle) => [circle.id, circle]));
    const heap = new MinHeap();
    let serial = 0;
    let candidatesQueued = 0;
    let candidatesPopped = 0;
    let duplicatesSkipped = 0;
    let radiusSkipped = 0;
    let depthSkipped = 0;

    function enqueueReflection(parentIds, replacedId, generation) {
      const parents = parentIds.map((id) => byId.get(id));
      const replaced = byId.get(replacedId);
      if (parents.some((circle) => !circle) || !replaced) return;
      const reflected = reflectCircle(parents, replaced);
      if (!Number.isFinite(reflected.k) || !Number.isFinite(reflected.x) || !Number.isFinite(reflected.y)) return;
      if (reflected.k <= 0) return;
      serial += 1;
      candidatesQueued += 1;
      heap.push({
        k: reflected.k,
        radius: 1 / reflected.k,
        x: reflected.x,
        y: reflected.y,
        generation,
        parentIds: sortedTriple(parentIds),
        replacedId,
        serial
      });
    }

    for (let replacedIndex = 0; replacedIndex < 4; replacedIndex += 1) {
      const replacedId = replacedIndex + 1;
      const triple = [1, 2, 3, 4].filter((id) => id !== replacedId);
      enqueueReflection(triple, replacedId, 1);
    }

    while (circles.length < generationOptions.maxCircles && heap.size > 0) {
      const candidate = heap.pop();
      if (!candidate) break;
      candidatesPopped += 1;
      if (candidate.generation > generationOptions.maxDepth) {
        depthSkipped += 1;
        continue;
      }
      if (candidate.radius < generationOptions.minRadius) {
        radiusSkipped += 1;
        continue;
      }
      const duplicate = findDuplicate(circles, candidate, outerRadius);
      if (duplicate) {
        duplicatesSkipped += 1;
        continue;
      }

      const id = circles.length + 1;
      const circle = {
        id,
        k: candidate.k,
        radius: candidate.radius,
        x: candidate.x,
        y: candidate.y,
        generation: candidate.generation,
        parentIds: candidate.parentIds.slice(),
        replacedId: candidate.replacedId,
        seed: false,
        tangencyError: 0,
        reflectionError: 0
      };
      circles.push(circle);
      byId.set(id, circle);

      for (const replacedId of circle.parentIds) {
        const nextTriple = circle.parentIds.filter((parentId) => parentId !== replacedId).concat(id);
        enqueueReflection(nextTriple, replacedId, circle.generation + 1);
      }
    }

    const depth = circles.reduce((maximum, circle) => Math.max(maximum, circle.generation), 0);
    return {
      engine: 'ApollonianGasketEngine',
      version: ENGINE_VERSION,
      seedKey: presetInfo ? presetInfo.key : 'custom',
      presetName: presetInfo ? presetInfo.name : 'Custom Descartes quadruple',
      presetDescription: presetInfo ? presetInfo.description : 'User supplied Descartes quadruple',
      integerSeed: presetInfo ? presetInfo.integer : seed.every((k) => Math.abs(k - Math.round(k)) < 1e-12),
      seedCurvatures: seed,
      outerRadius,
      generationOptions,
      fabricationOptions: fabrication,
      maxGenerationDepth: depth,
      expansion: {
        order: 'ascending curvature, equivalent to descending radius',
        candidatesQueued,
        candidatesPopped,
        duplicatesSkipped,
        radiusSkipped,
        depthSkipped,
        frontierRemaining: heap.size
      },
      circles
    };
  }

  function resolvePreset(seedOrPreset) {
    if (typeof seedOrPreset === 'string') {
      const preset = PRESETS[seedOrPreset];
      if (!preset) throw new Error('unknown Apollonian preset: ' + seedOrPreset);
      return preset;
    }
    if (seedOrPreset && typeof seedOrPreset === 'object' && Array.isArray(seedOrPreset.curvatures)) {
      return {
        key: seedOrPreset.key || 'custom',
        name: seedOrPreset.name || 'Custom Descartes quadruple',
        curvatures: seedOrPreset.curvatures,
        integer: seedOrPreset.integer == null ? seedOrPreset.curvatures.every((k) => Number.isFinite(k) && Math.abs(k - Math.round(k)) < 1e-12) : !!seedOrPreset.integer,
        description: seedOrPreset.description || 'User supplied Descartes quadruple'
      };
    }
    return null;
  }

  function generatePacking(seedOrPreset, options) {
    const preset = resolvePreset(seedOrPreset);
    const seed = preset ? preset.curvatures : seedOrPreset;
    return generateFromSeed(seed, preset, options || {});
  }

  function seedPairwiseTangencyError(circles) {
    let maximum = 0;
    let worst = null;
    for (let i = 0; i < 4; i += 1) {
      for (let j = i + 1; j < 4; j += 1) {
        const a = circles[i];
        const b = circles[j];
        const d = distance(a, b);
        const expected = a.k < 0 ? a.radius - b.radius : a.radius + b.radius;
        const error = Math.abs(d - expected);
        if (error > maximum) {
          maximum = error;
          worst = { a: a.id, b: b.id };
        }
      }
    }
    return { maximum, worst };
  }

  function isPrimeInteger(n) {
    if (!Number.isSafeInteger(n) || n < 2) return false;
    if (n === 2 || n === 3) return true;
    if (n % 2 === 0 || n % 3 === 0) return false;
    for (let factor = 5; factor <= Math.floor(Math.sqrt(n)); factor += 6) {
      if (n % factor === 0 || n % (factor + 2) === 0) return false;
    }
    return true;
  }

  function legendreSymbol(a, p) {
    if (!isPrimeInteger(p) || p === 2) return null;
    const modulus = BigInt(p);
    const residue = positiveMod(a, p);
    if (residue === 0) return 0;
    let result = 1n;
    let base = BigInt(residue);
    let exponent = BigInt((p - 1) / 2);
    while (exponent > 0n) {
      if ((exponent & 1n) === 1n) result = (result * base) % modulus;
      base = (base * base) % modulus;
      exponent >>= 1n;
    }
    return result === 1n ? 1 : -1;
  }

  const mod24OrbitCache = new Map();

  function computeMod24Orbit(curvatures) {
    const seed = normalizeSeedCurvatures(curvatures);
    const rounded = seed.map((k) => Math.round(k));
    if (seed.some((k, index) => Math.abs(k - rounded[index]) > 1e-9 || !Number.isSafeInteger(rounded[index]))) {
      throw new Error('mod-24 orbit analysis requires a safe integer Descartes quadruple');
    }
    const cacheKey = rounded.join(',');
    if (mod24OrbitCache.has(cacheKey)) return mod24OrbitCache.get(cacheKey);

    const start = rounded.map((k) => positiveMod(k, 24)).sort((a, b) => a - b);
    const keyOf = (state) => state.join(',');
    const seen = new Set([keyOf(start)]);
    const queue = [start];
    const residues = new Set(start);
    let head = 0;
    while (head < queue.length) {
      const state = queue[head];
      head += 1;
      for (let index = 0; index < 4; index += 1) {
        const others = [];
        for (let j = 0; j < 4; j += 1) {
          if (j !== index) others.push(state[j]);
        }
        const next = state.slice();
        next[index] = positiveMod(2 * sum(others) - state[index], 24);
        next.sort((a, b) => a - b);
        const key = keyOf(next);
        if (!seen.has(key)) {
          seen.add(key);
          queue.push(next);
          for (const residue of next) residues.add(residue);
        }
      }
    }
    const result = Object.freeze({
      stateCount: seen.size,
      residues: Object.freeze(Array.from(residues).sort((a, b) => a - b))
    });
    mod24OrbitCache.set(cacheKey, result);
    return result;
  }

  function analyzeIntegerArithmetic(packing) {
    const byId = new Map(packing.circles.map((circle) => [circle.id, circle]));
    const qrSet = new Set(MOD24_QUADRATIC_RESIDUES);
    let maxIntegerDeviation = 0;
    let maxReflectionArithmeticError = 0;
    let mod24ReflectionFailures = 0;
    let safeInteger = true;
    let diophantineTripleCount = 0;
    let allDiophantineTriplesInteger = true;
    let maxDiophantineTripleDeviation = 0;
    const diophantineTripleKeys = new Set();
    const positiveDiophantineTripleKeys = new Set();
    const residues = new Set();
    const signedResidues = new Set();
    const integerValues = new Set();

    for (const circle of packing.circles) {
      const rounded = Math.round(circle.k);
      const deviation = Math.abs(circle.k - rounded);
      maxIntegerDeviation = Math.max(maxIntegerDeviation, deviation);
      if (!Number.isSafeInteger(rounded) || deviation >= 1e-9) safeInteger = false;
      if (deviation < 1e-9) {
        integerValues.add(rounded);
        signedResidues.add(positiveMod(rounded, 24));
        if (rounded > 0) residues.add(positiveMod(rounded, 24));
      }
      if (!circle.seed && circle.parentIds.length === 3 && circle.replacedId != null) {
        const parents = circle.parentIds.map((id) => byId.get(id));
        const replaced = byId.get(circle.replacedId);
        if (parents.every(Boolean) && replaced) {
          const expected = 2 * sum(parents.map((parent) => parent.k)) - replaced.k;
          const arithmeticError = Math.abs(circle.k - expected);
          maxReflectionArithmeticError = Math.max(maxReflectionArithmeticError, arithmeticError);
          if (deviation < 1e-9 && Math.abs(expected - Math.round(expected)) < 1e-9) {
            const expectedResidue = positiveMod(Math.round(expected), 24);
            if (positiveMod(rounded, 24) !== expectedResidue) mod24ReflectionFailures += 1;
          }

          const roundedTriple = parents.map((parent) => Math.round(parent.k));
          const tripleDeviation = Math.max.apply(null, parents.map((parent, index) => Math.abs(parent.k - roundedTriple[index])));
          maxDiophantineTripleDeviation = Math.max(maxDiophantineTripleDeviation, tripleDeviation);
          diophantineTripleCount += 1;
          if (tripleDeviation < 1e-9 && roundedTriple.every((value) => Number.isSafeInteger(value))) {
            const key = roundedTriple.slice().sort((a, b) => a - b).join(',');
            diophantineTripleKeys.add(key);
            if (roundedTriple.every((value) => value > 0)) positiveDiophantineTripleKeys.add(key);
          } else {
            allDiophantineTriplesInteger = false;
          }
        }
      }
    }

    const primeCurvatures = Array.from(integerValues)
      .filter((value) => value > 1 && isPrimeInteger(value))
      .sort((a, b) => a - b);
    const primeDetails = primeCurvatures.map((value) => {
      const residue = positiveMod(value, 24);
      return {
        value,
        residue,
        coprimeTo24: value % 2 !== 0 && value % 3 !== 0,
        quadraticResidueMod24: qrSet.has(residue),
        legendreMinusOne: legendreSymbol(-1, value),
        legendreTwo: legendreSymbol(2, value),
        legendreMinusThree: legendreSymbol(-3, value)
      };
    });

    let mod24Orbit = null;
    let mod24OrbitViolations = [];
    let primeMod24OrbitViolations = [];
    let quadraticResidueOrbit = false;
    if (packing.integerSeed && safeInteger) {
      const orbit = computeMod24Orbit(packing.seedCurvatures);
      const admissible = new Set(orbit.residues);
      mod24OrbitViolations = Array.from(integerValues)
        .filter((value) => Number.isSafeInteger(value) && !admissible.has(positiveMod(value, 24)))
        .sort((a, b) => a - b);
      primeMod24OrbitViolations = primeDetails
        .filter((detail) => !admissible.has(detail.residue))
        .map((detail) => detail.value);
      quadraticResidueOrbit = orbit.residues.every((residue) => qrSet.has(residue));
      mod24Orbit = {
        stateCount: orbit.stateCount,
        admissibleResidues: orbit.residues.slice(),
        observedSignedResidues: Array.from(signedResidues).sort((a, b) => a - b),
        violationCount: mod24OrbitViolations.length,
        primeViolationCount: primeMod24OrbitViolations.length,
        quadraticResidueOrbit
      };
    }

    return {
      allInteger: safeInteger,
      maxIntegerDeviation,
      maxReflectionArithmeticError,
      mod24ReflectionFailures,
      residues: Array.from(residues).sort((a, b) => a - b),
      quadraticResiduesMod24: MOD24_QUADRATIC_RESIDUES.slice(),
      mod24Orbit,
      mod24OrbitViolations,
      primeMod24OrbitViolations,
      quadraticResidueOrbit,
      primeCurvatures,
      primeDetails,
      primeCount: primeCurvatures.length,
      diophantineTriples: {
        count: diophantineTripleCount,
        uniqueCount: diophantineTripleKeys.size,
        positiveUniqueCount: positiveDiophantineTripleKeys.size,
        allInteger: allDiophantineTriplesInteger,
        maxIntegerDeviation: maxDiophantineTripleDeviation
      },
      primeUnitResidueCount: primeDetails.filter((detail) => detail.coprimeTo24).length,
      primeQuadraticResidueCount: primeDetails.filter((detail) => detail.quadraticResidueMod24).length,
      maxAbsoluteCurvature: packing.circles.reduce((maximum, circle) => Math.max(maximum, Math.abs(circle.k)), 0)
    };
  }

  function auditPacking(packing) {
    const byId = new Map(packing.circles.map((circle) => [circle.id, circle]));
    const seedAudit = seedPairwiseTangencyError(packing.circles);
    let maxGeneratedTangencyError = 0;
    let worstGenerated = null;
    let maxReflectionCurvatureError = 0;

    for (const circle of packing.circles) {
      if (circle.seed || circle.parentIds.length !== 3) continue;
      let maximum = 0;
      let worstParent = null;
      for (const parentId of circle.parentIds) {
        const parent = byId.get(parentId);
        if (!parent) continue;
        const error = circleTangencyError(circle, parent);
        if (error > maximum) {
          maximum = error;
          worstParent = parentId;
        }
      }
      circle.tangencyError = maximum;
      const parents = circle.parentIds.map((id) => byId.get(id));
      const replaced = byId.get(circle.replacedId);
      if (replaced && parents.every(Boolean)) {
        const expectedK = 2 * sum(parents.map((parent) => parent.k)) - replaced.k;
        const expectedB = reflectCircle(parents, replaced);
        circle.reflectionError = Math.max(
          Math.abs(circle.k - expectedK),
          Math.hypot(circle.x - expectedB.x, circle.y - expectedB.y)
        );
        maxReflectionCurvatureError = Math.max(maxReflectionCurvatureError, Math.abs(circle.k - expectedK));
      }
      if (maximum > maxGeneratedTangencyError) {
        maxGeneratedTangencyError = maximum;
        worstGenerated = { circleId: circle.id, parentId: worstParent };
      }
    }

    let maxInnerOverlap = 0;
    let worstInnerOverlap = null;
    let maxOuterViolation = 0;
    let worstOuterViolation = null;
    let minimumPositiveGap = Infinity;
    const positiveCircles = packing.circles.filter((circle) => circle.k > 0);
    const outer = packing.circles.find((circle) => circle.k < 0);
    for (let i = 0; i < positiveCircles.length; i += 1) {
      const a = positiveCircles[i];
      const outerDistance = Math.hypot(a.x - outer.x, a.y - outer.y);
      const outerViolation = outerDistance + a.radius - outer.radius;
      if (outerViolation > maxOuterViolation) {
        maxOuterViolation = outerViolation;
        worstOuterViolation = { circleId: a.id };
      }
      const boundaryGap = outer.radius - a.radius - outerDistance;
      if (boundaryGap > 1e-10 * outer.radius) minimumPositiveGap = Math.min(minimumPositiveGap, boundaryGap);
      for (let j = i + 1; j < positiveCircles.length; j += 1) {
        const b = positiveCircles[j];
        const d = distance(a, b);
        const overlap = a.radius + b.radius - d;
        if (overlap > maxInnerOverlap) {
          maxInnerOverlap = overlap;
          worstInnerOverlap = { a: a.id, b: b.id };
        }
        const gap = d - a.radius - b.radius;
        if (gap > 1e-10 * outer.radius) minimumPositiveGap = Math.min(minimumPositiveGap, gap);
      }
    }
    if (!Number.isFinite(minimumPositiveGap)) minimumPositiveGap = 0;

    const seedCircles = packing.circles.slice(0, 4);
    const integer = analyzeIntegerArithmetic(packing);
    return {
      descartesResidual: descartesResidual(packing.seedCurvatures),
      complexDescartesResidual: complexDescartesResidual(seedCircles),
      seedTangencyError: seedAudit.maximum,
      seedTangencyWorst: seedAudit.worst,
      maxGeneratedTangencyError,
      worstGenerated,
      maxReflectionCurvatureError,
      maxInnerOverlap,
      worstInnerOverlap,
      maxOuterViolation,
      worstOuterViolation,
      minimumPositiveGap,
      nonOverlapping: maxInnerOverlap <= 1e-7 && maxOuterViolation <= 1e-7,
      integer
    };
  }

  function computeAreaCoverage(packing) {
    const outerRadius = packing.outerRadius;
    let cumulative = 0;
    let count = 0;
    let monotonic = true;
    let previous = 0;
    const series = [];
    for (const circle of packing.circles) {
      if (circle.k <= 0) continue;
      const ratio = circle.radius / outerRadius;
      cumulative += ratio * ratio;
      count += 1;
      if (cumulative + 1e-15 < previous) monotonic = false;
      previous = cumulative;
      series.push({ circleId: circle.id, count, eta: cumulative, radius: circle.radius });
    }
    return {
      eta: cumulative,
      percent: cumulative * 100,
      monotonic,
      series,
      innerCircleCount: count
    };
  }

  function linearRegression(xs, ys) {
    const n = xs.length;
    if (n < 2) return { slope: NaN, intercept: NaN, rSquared: NaN };
    const meanX = sum(xs) / n;
    const meanY = sum(ys) / n;
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    for (let i = 0; i < n; i += 1) {
      const dx = xs[i] - meanX;
      const dy = ys[i] - meanY;
      sxx += dx * dx;
      sxy += dx * dy;
      syy += dy * dy;
    }
    if (sxx === 0) return { slope: NaN, intercept: NaN, rSquared: NaN };
    const slope = sxy / sxx;
    const intercept = meanY - slope * meanX;
    return { slope, intercept, rSquared: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy) };
  }

  function estimateFractalDimension(packing) {
    const curvatureCounts = new Map();
    for (const circle of packing.circles) {
      if (circle.k <= 0) continue;
      const key = Number(circle.k.toPrecision(13));
      curvatureCounts.set(key, (curvatureCounts.get(key) || 0) + 1);
    }
    const keys = Array.from(curvatureCounts.keys()).sort((a, b) => a - b);
    const points = [];
    let count = 0;
    for (const k of keys) {
      count += curvatureCounts.get(k);
      points.push({ k, count, logK: Math.log(k), logN: Math.log(count) });
    }

    let start = Math.floor(points.length * 0.15);
    let end = Math.ceil(points.length * 0.9);
    if (end - start < 8) {
      start = 0;
      end = points.length;
    }
    const fitPoints = points.slice(start, end);
    const fit = linearRegression(fitPoints.map((point) => point.logK), fitPoints.map((point) => point.logN));
    return {
      dimension: fit.slope,
      intercept: fit.intercept,
      rSquared: fit.rSquared,
      referenceDimension: REFERENCE_DIMENSION,
      referenceAbsoluteError: Math.abs(fit.slope - REFERENCE_DIMENSION),
      sampleCount: fitPoints.length,
      window: { start, end, pointCount: points.length },
      points
    };
  }

  function computeFabricationMetrics(packing, overrides) {
    const fabrication = Object.assign({}, packing.fabricationOptions, overrides || {});
    const normalized = normalizeFabricationOptions(fabrication);
    const scale = normalized.outerDiameterMm / (2 * packing.outerRadius);
    let totalPerimeterMm = 2 * Math.PI * packing.outerRadius * scale;
    const generationMap = new Map();
    let smallestRadiusMm = Infinity;
    let largestRadiusMm = 0;

    for (const circle of packing.circles) {
      if (circle.k <= 0) continue;
      const radiusMm = circle.radius * scale;
      const perimeterMm = 2 * Math.PI * radiusMm;
      totalPerimeterMm += perimeterMm;
      smallestRadiusMm = Math.min(smallestRadiusMm, radiusMm);
      largestRadiusMm = Math.max(largestRadiusMm, radiusMm);
      if (!generationMap.has(circle.generation)) {
        generationMap.set(circle.generation, { generation: circle.generation, count: 0, perimeterMm: 0, smallestRadiusMm: Infinity });
      }
      const entry = generationMap.get(circle.generation);
      entry.count += 1;
      entry.perimeterMm += perimeterMm;
      entry.smallestRadiusMm = Math.min(entry.smallestRadiusMm, radiusMm);
    }

    const positiveCircles = packing.circles.filter((circle) => circle.k > 0);
    const outer = packing.circles.find((circle) => circle.k < 0);
    let minimumWebGapMm = Infinity;
    let minimumAbsoluteWebGapMm = Infinity;
    let tightWebCount = 0;
    let tangentContactCount = 0;
    for (let i = 0; i < positiveCircles.length; i += 1) {
      const a = positiveCircles[i];
      const boundaryGapMm = (packing.outerRadius - a.radius - Math.hypot(a.x - outer.x, a.y - outer.y)) * scale;
      minimumAbsoluteWebGapMm = Math.min(minimumAbsoluteWebGapMm, Math.max(0, boundaryGapMm));
      if (Math.abs(boundaryGapMm) <= 1e-8) tangentContactCount += 1;
      if (boundaryGapMm > 1e-8) {
        minimumWebGapMm = Math.min(minimumWebGapMm, boundaryGapMm);
        if (boundaryGapMm - normalized.kerfMm < normalized.minimumWebMm) tightWebCount += 1;
      }
      for (let j = i + 1; j < positiveCircles.length; j += 1) {
        const b = positiveCircles[j];
        const gapMm = (distance(a, b) - a.radius - b.radius) * scale;
        minimumAbsoluteWebGapMm = Math.min(minimumAbsoluteWebGapMm, Math.max(0, gapMm));
        if (Math.abs(gapMm) <= 1e-8) tangentContactCount += 1;
        if (gapMm > 1e-8) {
          minimumWebGapMm = Math.min(minimumWebGapMm, gapMm);
          if (gapMm - normalized.kerfMm < normalized.minimumWebMm) tightWebCount += 1;
        }
      }
    }
    if (!Number.isFinite(minimumWebGapMm)) minimumWebGapMm = 0;
    if (!Number.isFinite(minimumAbsoluteWebGapMm)) minimumAbsoluteWebGapMm = 0;
    if (!Number.isFinite(smallestRadiusMm)) smallestRadiusMm = 0;

    return {
      outerDiameterMm: normalized.outerDiameterMm,
      outerRadiusMm: normalized.outerDiameterMm / 2,
      scaleMmPerUnit: scale,
      kerfMm: normalized.kerfMm,
      minimumWebMm: normalized.minimumWebMm,
      totalPerimeterMm,
      totalPerimeterMeters: totalPerimeterMm / 1000,
      smallestCircleRadiusMm: smallestRadiusMm,
      largestCircleRadiusMm: largestRadiusMm,
      minimumNontangentWebGapMm: minimumWebGapMm,
      minimumAbsoluteWebGapMm,
      tightWebCount,
      tangentContactCount,
      generationBreakdown: Array.from(generationMap.values()).sort((a, b) => a.generation - b.generation)
    };
  }

  function finalizePacking(packing) {
    packing.audit = auditPacking(packing);
    packing.areaCoverage = computeAreaCoverage(packing);
    packing.fractal = estimateFractalDimension(packing);
    packing.fabrication = computeFabricationMetrics(packing);
    return packing;
  }

  function createPacking(seedOrPreset, options) {
    return finalizePacking(generatePacking(seedOrPreset, options || {}));
  }

  function formatDecimal(value, digits) {
    const precision = digits == null ? 6 : digits;
    let text = Number(value).toFixed(precision);
    text = text.replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
    if (text === '-0') text = '0';
    return text;
  }

  function escapeXml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  const SVG_LAYER_COLORS = Object.freeze([
    '#111111', '#005f73', '#0a9396', '#94d2bd', '#e9d8a6', '#ee9b00', '#ca6702', '#bb3e03', '#ae2012', '#9b2226'
  ]);

  function exportSVG(packing, optionsInput) {
    const options = optionsInput || {};
    const fabrication = packing.fabrication || computeFabricationMetrics(packing);
    const diameter = fabrication.outerDiameterMm;
    const half = diameter / 2;
    const scale = fabrication.scaleMmPerUnit;
    const labels = options.labels !== false;
    const labelMinRadiusMm = options.labelMinRadiusMm == null ? 3.5 : Number(options.labelMinRadiusMm);
    const strokeWidth = options.strokeWidthMm == null ? 0.12 : Number(options.strokeWidthMm);
    const namespace = 'http' + '://www.w3.org/2000/svg';
    const lines = [];
    lines.push('<?xml version="1.0" encoding="UTF-8"?>');
    lines.push('<svg xmlns="' + namespace + '" width="' + formatDecimal(diameter, 4) + 'mm" height="' + formatDecimal(diameter, 4) + 'mm" viewBox="0 0 ' + formatDecimal(diameter, 6) + ' ' + formatDecimal(diameter, 6) + '">');
    lines.push('  <title>' + escapeXml(packing.presetName + ' Apollonian gasket laser-cut study') + '</title>');
    lines.push('  <desc>Exact Descartes circle packing, ' + packing.circles.length + ' circles, outer diameter ' + formatDecimal(diameter, 4) + ' mm.</desc>');
    lines.push('  <g id="outer-frame" data-layer="frame" fill="none" stroke="#000000" stroke-width="' + formatDecimal(strokeWidth, 4) + '">');
    lines.push('    <circle cx="' + formatDecimal(half, 6) + '" cy="' + formatDecimal(half, 6) + '" r="' + formatDecimal(half, 6) + '" data-k="' + formatDecimal(packing.seedCurvatures[0], 8) + '"/>');
    lines.push('  </g>');

    const positive = packing.circles.filter((circle) => circle.k > 0).slice().sort((a, b) => {
      if (a.generation !== b.generation) return a.generation - b.generation;
      return a.id - b.id;
    });
    const generations = new Map();
    for (const circle of positive) {
      if (!generations.has(circle.generation)) generations.set(circle.generation, []);
      generations.get(circle.generation).push(circle);
    }
    for (const generation of Array.from(generations.keys()).sort((a, b) => a - b)) {
      const color = SVG_LAYER_COLORS[generation % SVG_LAYER_COLORS.length];
      lines.push('  <g id="generation-' + generation + '" data-generation="' + generation + '" fill="none" stroke="' + color + '" stroke-width="' + formatDecimal(strokeWidth, 4) + '">');
      for (const circle of generations.get(generation)) {
        const cx = half + circle.x * scale;
        const cy = half - circle.y * scale;
        const r = circle.radius * scale;
        lines.push('    <circle cx="' + formatDecimal(cx, 6) + '" cy="' + formatDecimal(cy, 6) + '" r="' + formatDecimal(r, 6) + '" data-k="' + formatDecimal(circle.k, 8) + '" data-id="' + circle.id + '"/>');
      }
      lines.push('  </g>');
    }
    if (labels) {
      lines.push('  <g id="curvature-labels" data-layer="labels" fill="#000000" font-family="monospace" text-anchor="middle" dominant-baseline="central">');
      for (const circle of positive) {
        const r = circle.radius * scale;
        if (r < labelMinRadiusMm) continue;
        const cx = half + circle.x * scale;
        const cy = half - circle.y * scale;
        const fontSize = Math.max(1.2, Math.min(7, r * 0.42));
        lines.push('    <text x="' + formatDecimal(cx, 6) + '" y="' + formatDecimal(cy, 6) + '" font-size="' + formatDecimal(fontSize, 4) + '" data-circle-id="' + circle.id + '">' + escapeXml(formatDecimal(circle.k, 6)) + '</text>');
      }
      lines.push('  </g>');
    }
    lines.push('</svg>');
    return lines.join('\n') + '\n';
  }

  function csvSafeCell(value) {
    let text = String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
    if (/[",\n\r]/.test(text)) text = '"' + text.replace(/"/g, '""') + '"';
    return text;
  }

  function exportCSV(packing) {
    const fabrication = packing.fabrication || computeFabricationMetrics(packing);
    const scale = fabrication.scaleMmPerUnit;
    const rows = [[
      'id', 'generation', 'curvature', 'radius_units', 'x_units', 'y_units', 'radius_mm', 'x_mm_centered', 'y_mm_centered', 'parent_ids', 'replaced_id', 'tangency_error'
    ]];
    for (const circle of packing.circles) {
      rows.push([
        circle.id,
        circle.generation,
        circle.k,
        circle.radius,
        circle.x,
        circle.y,
        circle.radius * scale,
        circle.x * scale,
        circle.y * scale,
        circle.parentIds.join('|'),
        circle.replacedId == null ? '' : circle.replacedId,
        circle.tangencyError
      ]);
    }
    return rows.map((row) => row.map(csvSafeCell).join(',')).join('\n') + '\n';
  }

  function exportMarkdown(packing) {
    const fabrication = packing.fabrication || computeFabricationMetrics(packing);
    const audit = packing.audit || auditPacking(packing);
    const area = packing.areaCoverage || computeAreaCoverage(packing);
    const fractal = packing.fractal || estimateFractalDimension(packing);
    const lines = [];
    lines.push('# ApollonianGasket laser-cut geometry brief');
    lines.push('');
    lines.push('Preset: ' + packing.presetName + ' (' + packing.seedKey + ')');
    lines.push('Seed quadruple: (' + packing.seedCurvatures.map((k) => formatDecimal(k, 8)).join(', ') + ')');
    lines.push('');
    lines.push('## Exact circle theorem audit');
    lines.push('');
    lines.push('- Descartes residual: ' + audit.descartesResidual.toExponential(8));
    lines.push('- Complex Descartes residual: ' + audit.complexDescartesResidual.toExponential(8));
    lines.push('- Seed tangency error: ' + audit.seedTangencyError.toExponential(8) + ' gasket units');
    lines.push('- Maximum generated tangency error: ' + audit.maxGeneratedTangencyError.toExponential(8) + ' gasket units');
    lines.push('- Maximum inner overlap: ' + audit.maxInnerOverlap.toExponential(8) + ' gasket units');
    lines.push('- Maximum outer containment violation: ' + audit.maxOuterViolation.toExponential(8) + ' gasket units');
    lines.push('- Maximum integer curvature deviation: ' + audit.integer.maxIntegerDeviation.toExponential(8));
    lines.push('- Integer Diophantine parent triples: ' + audit.integer.diophantineTriples.count + ' observations, ' + audit.integer.diophantineTriples.uniqueCount + ' unique');
    lines.push('- Mod-24 reflection failures: ' + audit.integer.mod24ReflectionFailures);
    if (audit.integer.mod24Orbit) {
      lines.push('- Mod-24 admissible residue orbit: ' + audit.integer.mod24Orbit.admissibleResidues.join(', ') + ' across ' + audit.integer.mod24Orbit.stateCount + ' states');
      lines.push('- Mod-24 orbit violations: ' + audit.integer.mod24Orbit.violationCount + ' (prime violations ' + audit.integer.mod24Orbit.primeViolationCount + ')');
      lines.push('- Quadratic-residue orbit modulo 24: ' + (audit.integer.mod24Orbit.quadraticResidueOrbit ? 'yes' : 'no'));
    }
    lines.push('');
    lines.push('## Fractal and coverage metrics');
    lines.push('');
    lines.push('- Circle count including enclosing circle: ' + packing.circles.length);
    lines.push('- Maximum generation depth: ' + packing.maxGenerationDepth);
    lines.push('- Area packing fraction eta: ' + area.eta.toPrecision(10) + ' (' + area.percent.toFixed(6) + '%)');
    lines.push('- Empirical fractal dimension: ' + fractal.dimension.toFixed(6));
    lines.push('- Reference Apollonian dimension: ' + fractal.referenceDimension.toFixed(6));
    lines.push('- Log-log fit R squared: ' + fractal.rSquared.toFixed(8));
    lines.push('');
    lines.push('## Laser fabrication metrics');
    lines.push('');
    lines.push('- Outer diameter: ' + fabrication.outerDiameterMm.toFixed(4) + ' mm');
    lines.push('- Total vector perimeter: ' + fabrication.totalPerimeterMm.toFixed(4) + ' mm (' + fabrication.totalPerimeterMeters.toFixed(5) + ' m)');
    lines.push('- Laser kerf allowance: ' + fabrication.kerfMm.toFixed(4) + ' mm');
    lines.push('- Minimum configured web: ' + fabrication.minimumWebMm.toFixed(4) + ' mm');
    lines.push('- Smallest circle radius: ' + fabrication.smallestCircleRadiusMm.toFixed(6) + ' mm');
    lines.push('- Minimum nontangent web gap: ' + fabrication.minimumNontangentWebGapMm.toFixed(6) + ' mm');
    lines.push('- Minimum absolute web gap including exact tangencies: ' + fabrication.minimumAbsoluteWebGapMm.toFixed(8) + ' mm');
    lines.push('- Exact tangent point contacts: ' + fabrication.tangentContactCount);
    lines.push('- Tight web count after kerf: ' + fabrication.tightWebCount);
    lines.push('');
    lines.push('| Generation | Circles | Perimeter mm | Smallest radius mm |');
    lines.push('| ---: | ---: | ---: | ---: |');
    for (const row of fabrication.generationBreakdown) {
      lines.push('| ' + row.generation + ' | ' + row.count + ' | ' + row.perimeterMm.toFixed(4) + ' | ' + row.smallestRadiusMm.toFixed(6) + ' |');
    }
    lines.push('');
    lines.push('## Cutting notes');
    lines.push('');
    lines.push('1. Use the SVG generation bands as separate laser layers or colors.');
    lines.push('2. Measure material kerf on a test coupon before committing the final sheet.');
    lines.push('3. Exact Apollonian tangencies are point contacts. Add intentional bridges or use the gasket as a stencil if the sheet must remain mechanically connected.');
    lines.push('4. If tight web count is nonzero, reduce circle count, increase the sheet diameter, or increase the minimum radius filter.');
    lines.push('5. The curvature labels are cosmetic and can be hidden in the studio before export.');
    lines.push('');
    return lines.join('\n');
  }

  function quantizedNumber(value) {
    if (!Number.isFinite(value)) return String(value);
    return Number(value.toPrecision(13)).toString();
  }

  function fnv1a(text) {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  function checksumPacking(packing) {
    const parts = [packing.seedCurvatures.map(quantizedNumber).join(','), String(packing.circles.length)];
    for (const circle of packing.circles) {
      parts.push([
        circle.id,
        quantizedNumber(circle.k),
        quantizedNumber(circle.x),
        quantizedNumber(circle.y),
        circle.generation,
        circle.parentIds.join('.'),
        circle.replacedId == null ? 'none' : circle.replacedId
      ].join(':'));
    }
    return fnv1a(parts.join('|'));
  }

  function serializableGenerationOptions(options) {
    return {
      maxCircles: options.maxCircles,
      minRadius: options.minRadius,
      minRadiusMm: options.minRadiusMm,
      maxDepth: Number.isFinite(options.maxDepth) ? options.maxDepth : null
    };
  }

  function exportWorkspace(packing) {
    const workspace = {
      schema: WORKSPACE_SCHEMA,
      engine: 'ApollonianGasketEngine',
      version: packing.version || ENGINE_VERSION,
      seedKey: packing.seedKey,
      presetName: packing.presetName,
      presetDescription: packing.presetDescription,
      seedCurvatures: packing.seedCurvatures.slice(),
      integerSeed: packing.integerSeed,
      generationOptions: serializableGenerationOptions(packing.generationOptions),
      fabricationOptions: {
        outerDiameterMm: packing.fabricationOptions.outerDiameterMm,
        kerfMm: packing.fabricationOptions.kerfMm,
        minimumWebMm: packing.fabricationOptions.minimumWebMm
      },
      circleCount: packing.circles.length,
      maxGenerationDepth: packing.maxGenerationDepth,
      packingChecksum: checksumPacking(packing),
      circles: packing.circles.map((circle) => ({
        id: circle.id,
        k: circle.k,
        radius: circle.radius,
        x: circle.x,
        y: circle.y,
        generation: circle.generation,
        parentIds: circle.parentIds.slice(),
        replacedId: circle.replacedId,
        seed: circle.seed
      }))
    };
    return JSON.stringify(workspace, null, 2) + '\n';
  }

  function packingsApproximatelyEqual(a, b) {
    if (!a || !b || a.circles.length !== b.circles.length) return false;
    for (let i = 0; i < a.circles.length; i += 1) {
      const ca = a.circles[i];
      const cb = b.circles[i];
      const scale = Math.max(1, Math.abs(ca.k), Math.abs(cb.k));
      if (Math.abs(ca.k - cb.k) > 1e-9 * scale) return false;
      if (Math.hypot(ca.x - cb.x, ca.y - cb.y) > 1e-8 * Math.max(1, a.outerRadius)) return false;
      if (ca.generation !== cb.generation) return false;
    }
    return true;
  }

  function importWorkspace(input) {
    const data = typeof input === 'string' ? JSON.parse(input) : input;
    if (!data || data.schema !== WORKSPACE_SCHEMA) {
      throw new Error('not an ApollonianGasket workspace file');
    }
    const generation = data.generationOptions || {};
    const fabrication = data.fabricationOptions || {};
    const options = {
      maxCircles: generation.maxCircles,
      minRadius: generation.minRadius,
      maxDepth: generation.maxDepth == null ? undefined : generation.maxDepth,
      outerDiameterMm: fabrication.outerDiameterMm,
      kerfMm: fabrication.kerfMm,
      minimumWebMm: fabrication.minimumWebMm
    };
    const seedSource = PRESETS[data.seedKey] ? data.seedKey : {
      key: data.seedKey || 'custom',
      name: data.presetName || 'Imported Descartes quadruple',
      curvatures: data.seedCurvatures,
      integer: !!data.integerSeed,
      description: data.presetDescription || 'Imported user supplied Descartes quadruple'
    };
    const packing = createPacking(seedSource, options);
    const checksum = checksumPacking(packing);
    if (data.packingChecksum && data.packingChecksum !== checksum) {
      const exportedPacking = { circles: data.circles || [], outerRadius: packing.outerRadius };
      if (!packingsApproximatelyEqual(packing, exportedPacking)) {
        throw new Error('workspace checksum does not match deterministic regeneration');
      }
    }
    return {
      schema: WORKSPACE_SCHEMA,
      packing,
      checksum,
      importedChecksum: data.packingChecksum || null,
      circleCount: packing.circles.length
    };
  }

  function listPresets() {
    return Object.keys(PRESETS).map((key) => {
      const preset = PRESETS[key];
      return {
        key: preset.key,
        name: preset.name,
        curvatures: preset.curvatures.slice(),
        integer: preset.integer,
        description: preset.description
      };
    });
  }

  return {
    ENGINE_VERSION,
    WORKSPACE_SCHEMA,
    REFERENCE_DIMENSION,
    MOD24_QUADRATIC_RESIDUES,
    PRESETS,
    presets: PRESETS,
    listPresets,
    descartesResidual,
    complexDescartesResidual,
    normalizeSeedCurvatures,
    solveSeedCenters,
    reflectCircle,
    generatePacking: createPacking,
    createPacking,
    generate: createPacking,
    generateRawPacking: generatePacking,
    auditPacking,
    computeAreaCoverage,
    estimateFractalDimension,
    computeFabricationMetrics,
    exportSVG,
    exportCSV,
    csvSafeCell,
    exportMarkdown,
    exportWorkspace,
    importWorkspace,
    checksumPacking,
    computeMod24Orbit,
    isPrimeInteger,
    legendreSymbol
  };
}));
