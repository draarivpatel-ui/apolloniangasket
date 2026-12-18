(function () {
  'use strict';

  const engine = window.ApollonianGasketEngine;
  const STORAGE_KEY = 'apolloniangasket-studio-settings-v1';
  const DEFAULTS = Object.freeze({
    preset: 'classic-symmetric',
    customSeed: null,
    outerDiameterMm: 240,
    maxCircles: 1200,
    minRadiusMm: 0.05,
    kerfMm: 0.2,
    minimumWebMm: 0.8,
    palette: 'depth',
    labels: true,
    depthLimit: null,
    theme: null
  });

  const dom = {};
  const state = Object.assign({}, DEFAULTS);
  let packing = null;
  let packingTransform = null;
  let hoverCircle = null;
  let selectedCircle = null;
  let regenerateTimer = 0;
  let resizeFrame = 0;

  function byId(id) {
    return document.getElementById(id);
  }

  function collectDom() {
    for (const id of [
      'themeToggle', 'presetSelect', 'outerDiameter', 'outerDiameterOut', 'maxCircles', 'maxCirclesOut',
      'minRadius', 'minRadiusOut', 'kerfInput', 'webInput', 'paletteSelect', 'labelToggle', 'depthScrubber',
      'depthOut', 'downloadSvg', 'downloadCsv', 'downloadMd', 'downloadJson', 'printButton', 'importJson',
      'resetAutosave', 'status', 'packingCanvas', 'scalingCanvas', 'inspector', 'metricsList'
    ]) {
      dom[id] = byId(id);
    }
  }

  function finiteOr(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function clamp(value, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, value));
  }

  function formatNumber(value, digits) {
    if (!Number.isFinite(value)) return 'not finite';
    return Number(value).toLocaleString(undefined, {
      minimumFractionDigits: 0,
      maximumFractionDigits: digits == null ? 4 : digits
    });
  }

  function formatScientific(value) {
    if (!Number.isFinite(value)) return 'not finite';
    if (value === 0) return '0 exact';
    return value.toExponential(3);
  }

  function formatCurvature(k) {
    const rounded = Math.round(k);
    if (Math.abs(k - rounded) < 1e-8 && Math.abs(rounded) < 1e12) return String(rounded);
    return formatNumber(k, 3);
  }

  function positiveMod(value, modulus) {
    return ((value % modulus) + modulus) % modulus;
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') return;
      if (typeof saved.preset === 'string' && (engine.PRESETS[saved.preset] || saved.preset === 'imported-custom')) {
        state.preset = saved.preset;
      }
      if (Array.isArray(saved.customSeed) && saved.customSeed.length === 4 && saved.customSeed.every((value) => Number.isFinite(Number(value)))) {
        state.customSeed = saved.customSeed.map(Number);
      } else {
        state.customSeed = null;
        if (state.preset === 'imported-custom') state.preset = DEFAULTS.preset;
      }
      state.outerDiameterMm = clamp(finiteOr(saved.outerDiameterMm, state.outerDiameterMm), 60, 400);
      state.maxCircles = clamp(Math.round(finiteOr(saved.maxCircles, state.maxCircles)), 50, 1200);
      state.minRadiusMm = clamp(finiteOr(saved.minRadiusMm, state.minRadiusMm), 0, 1.5);
      state.kerfMm = clamp(finiteOr(saved.kerfMm, state.kerfMm), 0, 1);
      state.minimumWebMm = clamp(finiteOr(saved.minimumWebMm, state.minimumWebMm), 0, 4);
      if (['depth', 'mod24', 'engraving', 'stained'].includes(saved.palette)) state.palette = saved.palette;
      if (typeof saved.labels === 'boolean') state.labels = saved.labels;
      if (saved.depthLimit == null || Number.isSafeInteger(saved.depthLimit)) state.depthLimit = saved.depthLimit;
      if (saved.theme === 'light' || saved.theme === 'dark') state.theme = saved.theme;
    } catch (error) {
      console.warn('Ignoring invalid autosave', error);
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        preset: state.preset,
        customSeed: state.customSeed,
        outerDiameterMm: state.outerDiameterMm,
        maxCircles: state.maxCircles,
        minRadiusMm: state.minRadiusMm,
        kerfMm: state.kerfMm,
        minimumWebMm: state.minimumWebMm,
        palette: state.palette,
        labels: state.labels,
        depthLimit: state.depthLimit,
        theme: state.theme
      }));
    } catch (error) {
      console.warn('Autosave unavailable', error);
    }
  }

  function setTheme(theme) {
    state.theme = theme;
    document.body.dataset.theme = theme;
    dom.themeToggle.textContent = theme === 'light' ? 'Use dark theme' : 'Use light theme';
    dom.themeToggle.setAttribute('aria-label', theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme');
  }

  function initialTheme() {
    if (state.theme) return state.theme;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }

  function populatePresets() {
    dom.presetSelect.replaceChildren();
    for (const preset of engine.listPresets()) {
      const option = document.createElement('option');
      option.value = preset.key;
      option.textContent = preset.name + ' (' + preset.curvatures.map((k) => formatNumber(k, 4)).join(', ') + ')';
      option.title = preset.description;
      dom.presetSelect.append(option);
    }
  }

  function ensureImportedPresetOption() {
    let option = dom.presetSelect.querySelector('option[value="imported-custom"]');
    if (!option) {
      option = document.createElement('option');
      option.value = 'imported-custom';
      option.textContent = 'Imported custom quadruple';
      dom.presetSelect.append(option);
    }
  }

  function applyStateToControls() {
    if (state.preset === 'imported-custom') ensureImportedPresetOption();
    dom.presetSelect.value = state.preset;
    dom.outerDiameter.value = String(state.outerDiameterMm);
    dom.maxCircles.value = String(state.maxCircles);
    dom.minRadius.value = String(state.minRadiusMm);
    dom.kerfInput.value = String(state.kerfMm);
    dom.webInput.value = String(state.minimumWebMm);
    dom.paletteSelect.value = state.palette;
    dom.labelToggle.checked = state.labels;
    updateOutputs();
  }

  function updateOutputs() {
    dom.outerDiameterOut.value = formatNumber(state.outerDiameterMm, 0) + ' mm';
    dom.maxCirclesOut.value = String(state.maxCircles);
    dom.minRadiusOut.value = formatNumber(state.minRadiusMm, 2) + ' mm';
    const maxDepth = packing ? packing.maxGenerationDepth : 0;
    dom.depthScrubber.max = String(maxDepth);
    const visibleDepth = state.depthLimit == null ? maxDepth : clamp(state.depthLimit, 0, maxDepth);
    dom.depthScrubber.value = String(visibleDepth);
    dom.depthOut.value = visibleDepth >= maxDepth ? 'all (' + maxDepth + ')' : String(visibleDepth);
  }

  function readGeometryControls() {
    state.outerDiameterMm = clamp(finiteOr(dom.outerDiameter.value, 240), 60, 400);
    state.maxCircles = clamp(Math.round(finiteOr(dom.maxCircles.value, 1200)), 50, 1200);
    state.minRadiusMm = clamp(finiteOr(dom.minRadius.value, 0.05), 0, 1.5);
    state.kerfMm = clamp(finiteOr(dom.kerfInput.value, 0.2), 0, 1);
    state.minimumWebMm = clamp(finiteOr(dom.webInput.value, 0.8), 0, 4);
    updateOutputs();
  }

  function scheduleRegenerate() {
    window.clearTimeout(regenerateTimer);
    regenerateTimer = window.setTimeout(regenerateNow, 140);
  }

  function regenerateNow() {
    window.clearTimeout(regenerateTimer);
    readGeometryControls();
    const seed = state.preset === 'imported-custom' && state.customSeed ? state.customSeed : state.preset;
    try {
      packing = engine.generatePacking(seed, {
        maxCircles: state.maxCircles,
        minRadiusMm: state.minRadiusMm,
        outerDiameterMm: state.outerDiameterMm,
        kerfMm: state.kerfMm,
        minimumWebMm: state.minimumWebMm
      });
      if (state.depthLimit == null || state.depthLimit > packing.maxGenerationDepth) {
        state.depthLimit = packing.maxGenerationDepth;
      }
      selectedCircle = null;
      hoverCircle = null;
      updateOutputs();
      renderAll();
      updateMetrics();
      saveSettings();
      const audit = packing.audit;
      dom.status.textContent = 'Generated ' + packing.circles.length + ' circles. Max tangency residual ' +
        audit.maxGeneratedTangencyError.toExponential(3) + ', fractal dimension estimate ' +
        packing.fractal.dimension.toFixed(5) + ', area coverage ' + packing.areaCoverage.percent.toFixed(4) + '%.';
    } catch (error) {
      dom.status.textContent = 'Generation error: ' + error.message;
    }
  }

  function canvasColors() {
    const style = getComputedStyle(document.body);
    return {
      ink: style.getPropertyValue('--ink').trim() || '#edf5ff',
      muted: style.getPropertyValue('--muted').trim() || '#a9bacd',
      line: style.getPropertyValue('--line').trim() || '#30445c',
      accent: style.getPropertyValue('--accent').trim() || '#55b7ff',
      warn: style.getPropertyValue('--warn').trim() || '#ffc857',
      canvas: style.getPropertyValue('--canvas').trim() || '#050b13',
      light: document.body.dataset.theme === 'light'
    };
  }

  function fitCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    const width = Math.max(2, Math.round(rect.width * ratio));
    const height = Math.max(2, Math.round(rect.height * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    return { width, height, ratio };
  }

  function hsla(hue, saturation, lightness, alpha) {
    return 'hsla(' + Math.round(hue) + ', ' + Math.round(saturation) + '%, ' + Math.round(lightness) + '%, ' + alpha + ')';
  }

  function circleStyle(circle, maxDepth, colors) {
    const depthFraction = maxDepth > 0 ? circle.generation / maxDepth : 0;
    if (state.palette === 'mod24') {
      const integer = Math.round(circle.k);
      const residue = positiveMod(Number.isSafeInteger(integer) ? integer : Math.floor(circle.k), 24);
      const hue = residue * 15;
      return {
        fill: hsla(hue, 78, colors.light ? 48 : 55, 0.78),
        stroke: hsla(hue, 88, colors.light ? 28 : 76, 0.95),
        label: colors.light ? '#ffffff' : '#06111f'
      };
    }
    if (state.palette === 'engraving') {
      const lightness = colors.light ? 92 - depthFraction * 55 : 14 + depthFraction * 48;
      return {
        fill: hsla(0, 0, lightness, 0.92),
        stroke: colors.light ? hsla(0, 0, 8, 0.9) : hsla(0, 0, 88, 0.8),
        label: lightness > 55 ? '#07111f' : '#f5f8fc'
      };
    }
    if (state.palette === 'stained') {
      const hue = positiveMod(circle.id * 137.508 + circle.generation * 29, 360);
      return {
        fill: hsla(hue, 82, colors.light ? 56 : 50, 0.82),
        stroke: hsla(hue + 24, 78, colors.light ? 28 : 78, 0.96),
        label: '#ffffff'
      };
    }
    const hue = 198 + depthFraction * 132;
    const lightness = colors.light ? 62 - depthFraction * 18 : 42 + depthFraction * 18;
    return {
      fill: hsla(hue, 72, lightness, 0.72),
      stroke: hsla(hue, 88, colors.light ? 28 : 78, 0.95),
      label: lightness > 52 ? '#07111f' : '#f5f8fc'
    };
  }

  function visiblePositiveCircles() {
    if (!packing) return [];
    const depth = state.depthLimit == null ? packing.maxGenerationDepth : state.depthLimit;
    return packing.circles.filter((circle) => circle.k > 0 && circle.generation <= depth);
  }

  function renderPacking() {
    if (!packing) return;
    const canvas = dom.packingCanvas;
    const ctx = canvas.getContext('2d');
    const fit = fitCanvas(canvas);
    const w = fit.width;
    const h = fit.height;
    const colors = canvasColors();
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = colors.canvas;
    ctx.fillRect(0, 0, w, h);

    const margin = 0.465;
    const scale = Math.min(w, h) * margin / packing.outerRadius;
    const cx = w / 2;
    const cy = h / 2;
    packingTransform = { cx, cy, scale, ratio: fit.ratio };

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, packing.outerRadius * scale, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = colors.light ? '#f8fbff' : '#07111e';
    ctx.fillRect(0, 0, w, h);

    const circles = visiblePositiveCircles().slice().sort((a, b) => {
      if (a.radius !== b.radius) return b.radius - a.radius;
      return a.id - b.id;
    });
    const lineWidth = Math.max(0.65 * fit.ratio, scale * packing.outerRadius * 0.0007);
    const labelData = [];
    for (const circle of circles) {
      const x = cx + circle.x * scale;
      const y = cy - circle.y * scale;
      const r = circle.radius * scale;
      if (x + r < 0 || x - r > w || y + r < 0 || y - r > h) continue;
      const style = circleStyle(circle, packing.maxGenerationDepth, colors);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = style.fill;
      ctx.fill();
      ctx.lineWidth = lineWidth;
      ctx.strokeStyle = style.stroke;
      ctx.stroke();
      if (state.labels && r > 9 * fit.ratio) labelData.push({ circle, x, y, r, style });
    }

    for (const item of labelData) {
      const fontSize = Math.max(7 * fit.ratio, Math.min(item.r * 0.42, 15 * fit.ratio));
      ctx.font = '700 ' + fontSize + 'px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = item.style.label;
      ctx.fillText(formatCurvature(item.circle.k), item.x, item.y);
    }

    ctx.restore();
    ctx.beginPath();
    ctx.arc(cx, cy, packing.outerRadius * scale, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1.2 * fit.ratio, lineWidth * 1.4);
    ctx.strokeStyle = colors.ink;
    ctx.stroke();

    const highlighted = selectedCircle || hoverCircle;
    if (highlighted && highlighted.k > 0 && highlighted.generation <= (state.depthLimit == null ? packing.maxGenerationDepth : state.depthLimit)) {
      ctx.beginPath();
      ctx.arc(cx + highlighted.x * scale, cy - highlighted.y * scale, highlighted.radius * scale, 0, Math.PI * 2);
      ctx.lineWidth = Math.max(2 * fit.ratio, lineWidth * 2);
      ctx.strokeStyle = colors.warn;
      ctx.stroke();
    }
  }

  function drawPanelFrame(ctx, box, colors, title) {
    ctx.strokeStyle = colors.line;
    ctx.lineWidth = 1;
    ctx.strokeRect(box.x, box.y, box.width, box.height);
    ctx.fillStyle = colors.ink;
    ctx.font = '700 ' + 11 * box.ratio + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(title, box.x + 8 * box.ratio, box.y + 7 * box.ratio);
  }

  function plotTicks(ctx, box, colors, xMin, xMax, yMin, yMax, xLabel, yLabel) {
    const ratio = box.ratio;
    ctx.strokeStyle = colors.line;
    ctx.fillStyle = colors.muted;
    ctx.lineWidth = 1;
    ctx.font = 9 * ratio + 'px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 4; i += 1) {
      const tx = box.x + box.left + (box.width - box.left - box.right) * i / 4;
      const xValue = xMin + (xMax - xMin) * i / 4;
      ctx.beginPath();
      ctx.moveTo(tx, box.y + box.top);
      ctx.lineTo(tx, box.y + box.height - box.bottom);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillText(formatNumber(xValue, 1), tx, box.y + box.height - box.bottom + 13 * ratio);

      const ty = box.y + box.height - box.bottom - (box.height - box.top - box.bottom) * i / 4;
      const yValue = yMin + (yMax - yMin) * i / 4;
      ctx.beginPath();
      ctx.moveTo(box.x + box.left, ty);
      ctx.lineTo(box.x + box.width - box.right, ty);
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.fillText(formatNumber(yValue, 1), box.x + box.left - 5 * ratio, ty);
    }
    ctx.fillStyle = colors.ink;
    ctx.textAlign = 'center';
    ctx.fillText(xLabel, box.x + box.width / 2, box.y + box.height - 9 * ratio);
    ctx.save();
    ctx.translate(box.x + 12 * ratio, box.y + box.height / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();
  }

  function pointMapper(box, xMin, xMax, yMin, yMax) {
    return function map(x, y) {
      return {
        x: box.x + box.left + (x - xMin) / Math.max(1e-12, xMax - xMin) * (box.width - box.left - box.right),
        y: box.y + box.height - box.bottom - (y - yMin) / Math.max(1e-12, yMax - yMin) * (box.height - box.top - box.bottom)
      };
    };
  }

  function drawLogLogPlot(ctx, box, colors) {
    drawPanelFrame(ctx, box, colors, 'Cumulative curvature scaling');
    const points = packing.fractal.points;
    if (!points || points.length < 2) return;
    const xMin = Math.min.apply(null, points.map((point) => point.logK));
    const xMax = Math.max.apply(null, points.map((point) => point.logK));
    const yMax = Math.max.apply(null, points.map((point) => point.logN)) * 1.04;
    plotTicks(ctx, box, colors, xMin, xMax, 0, yMax, 'ln curvature K', 'ln N(k <= K)');
    const map = pointMapper(box, xMin, xMax, 0, yMax);

    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x + box.left, box.y + box.top, box.width - box.left - box.right, box.height - box.top - box.bottom);
    ctx.clip();
    ctx.beginPath();
    points.forEach((point, index) => {
      const mapped = map(point.logK, point.logN);
      if (index === 0) ctx.moveTo(mapped.x, mapped.y);
      else ctx.lineTo(mapped.x, mapped.y);
    });
    ctx.lineWidth = 1.8 * box.ratio;
    ctx.strokeStyle = colors.accent;
    ctx.stroke();

    const meanX = points.reduce((total, point) => total + point.logK, 0) / points.length;
    const meanY = points.reduce((total, point) => total + point.logN, 0) / points.length;
    const yAtMin = meanY + packing.fractal.referenceDimension * (xMin - meanX);
    const yAtMax = meanY + packing.fractal.referenceDimension * (xMax - meanX);
    const a = map(xMin, yAtMin);
    const b = map(xMax, yAtMax);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.setLineDash([5 * box.ratio, 4 * box.ratio]);
    ctx.lineWidth = 1.2 * box.ratio;
    ctx.strokeStyle = colors.warn;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    ctx.fillStyle = colors.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.font = 9.5 * box.ratio + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText('fit D = ' + packing.fractal.dimension.toFixed(5) + ', reference = 1.30568', box.x + box.left + 4 * box.ratio, box.y + box.top + 14 * box.ratio);
  }

  function drawAreaPlot(ctx, box, colors) {
    drawPanelFrame(ctx, box, colors, 'Area coverage convergence');
    const series = packing.areaCoverage.series;
    if (!series || series.length < 2) return;
    const xMax = series.length;
    const yMin = Math.max(0, Math.min.apply(null, series.map((point) => point.eta)) - 0.015);
    plotTicks(ctx, box, colors, 1, xMax, yMin, 1, 'inner circles added', 'packing fraction eta');
    const map = pointMapper(box, 1, xMax, yMin, 1);

    const topA = map(1, 1);
    const topB = map(xMax, 1);
    ctx.beginPath();
    ctx.moveTo(topA.x, topA.y);
    ctx.lineTo(topB.x, topB.y);
    ctx.setLineDash([4 * box.ratio, 4 * box.ratio]);
    ctx.strokeStyle = colors.warn;
    ctx.lineWidth = 1.2 * box.ratio;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    series.forEach((point, index) => {
      const mapped = map(point.count, point.eta);
      if (index === 0) ctx.moveTo(mapped.x, mapped.y);
      else ctx.lineTo(mapped.x, mapped.y);
    });
    ctx.lineWidth = 1.8 * box.ratio;
    ctx.strokeStyle = colors.accent;
    ctx.stroke();

    ctx.fillStyle = colors.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.font = 9.5 * box.ratio + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText('eta = ' + packing.areaCoverage.eta.toFixed(7) + ' (' + packing.areaCoverage.percent.toFixed(4) + '%)', box.x + box.left + 4 * box.ratio, box.y + box.top + 14 * box.ratio);
  }

  function renderScaling() {
    if (!packing) return;
    const canvas = dom.scalingCanvas;
    const ctx = canvas.getContext('2d');
    const fit = fitCanvas(canvas);
    const colors = canvasColors();
    ctx.clearRect(0, 0, fit.width, fit.height);
    ctx.fillStyle = colors.canvas;
    ctx.fillRect(0, 0, fit.width, fit.height);

    const gap = 10 * fit.ratio;
    const outerPad = 7 * fit.ratio;
    const landscape = fit.width > fit.height * 1.65;
    let first;
    let second;
    if (landscape) {
      const width = (fit.width - outerPad * 2 - gap) / 2;
      const height = fit.height - outerPad * 2;
      first = { x: outerPad, y: outerPad, width, height, ratio: fit.ratio };
      second = { x: outerPad + width + gap, y: outerPad, width, height, ratio: fit.ratio };
    } else {
      const width = fit.width - outerPad * 2;
      const height = (fit.height - outerPad * 2 - gap) / 2;
      first = { x: outerPad, y: outerPad, width, height, ratio: fit.ratio };
      second = { x: outerPad, y: outerPad + height + gap, width, height, ratio: fit.ratio };
    }
    for (const box of [first, second]) {
      box.left = 42 * fit.ratio;
      box.right = 10 * fit.ratio;
      box.top = 28 * fit.ratio;
      box.bottom = 29 * fit.ratio;
    }
    drawLogLogPlot(ctx, first, colors);
    drawAreaPlot(ctx, second, colors);
  }

  function renderAll() {
    renderPacking();
    renderScaling();
  }

  function metricRow(term, value) {
    const dt = document.createElement('dt');
    dt.textContent = term;
    const dd = document.createElement('dd');
    dd.textContent = value;
    return [dt, dd];
  }

  function updateMetrics() {
    if (!packing) return;
    const audit = packing.audit;
    const fabrication = packing.fabrication;
    const rows = [
      metricRow('Descartes residual', formatScientific(audit.descartesResidual)),
      metricRow('Complex residual', formatScientific(audit.complexDescartesResidual)),
      metricRow('Seed tangency', formatScientific(audit.seedTangencyError)),
      metricRow('Generated tangency', formatScientific(audit.maxGeneratedTangencyError)),
      metricRow('Inner overlap', formatScientific(audit.maxInnerOverlap)),
      metricRow('Outer violation', formatScientific(audit.maxOuterViolation)),
      metricRow('Integer curvatures', packing.integerSeed ? 'exact, deviation ' + formatScientific(audit.integer.maxIntegerDeviation) : 'continuous golden-ratio seed'),
      metricRow('Mod-24 failures', String(audit.integer.mod24ReflectionFailures)),
      metricRow('Diophantine triples', audit.integer.diophantineTriples.uniqueCount + ' unique / ' + audit.integer.diophantineTriples.count + ' observed'),
      metricRow('Mod-24 orbit', audit.integer.mod24Orbit ? audit.integer.mod24Orbit.admissibleResidues.join(', ') + ' / violations ' + audit.integer.mod24Orbit.violationCount : 'continuous seed'),
      metricRow('Prime curvatures', audit.integer.primeCount + ' audited'),
      metricRow('Fractal dimension', packing.fractal.dimension.toFixed(6) + ' (R^2 ' + packing.fractal.rSquared.toFixed(5) + ')'),
      metricRow('Area coverage', packing.areaCoverage.percent.toFixed(5) + '%'),
      metricRow('Cut perimeter', formatNumber(fabrication.totalPerimeterMm, 2) + ' mm'),
      metricRow('Smallest radius', formatNumber(fabrication.smallestCircleRadiusMm, 5) + ' mm'),
      metricRow('Minimum web gap', formatNumber(fabrication.minimumNontangentWebGapMm, 5) + ' mm'),
      metricRow('Tangent contacts', String(fabrication.tangentContactCount)),
      metricRow('Tight webs', String(fabrication.tightWebCount)),
      metricRow('Checksum', engine.checksumPacking(packing))
    ];
    dom.metricsList.replaceChildren(...rows.flat());
  }

  function pointerToGeometry(event) {
    if (!packingTransform) return null;
    const rect = dom.packingCanvas.getBoundingClientRect();
    const scaleX = dom.packingCanvas.width / Math.max(1, rect.width);
    const scaleY = dom.packingCanvas.height / Math.max(1, rect.height);
    const px = (event.clientX - rect.left) * scaleX;
    const py = (event.clientY - rect.top) * scaleY;
    return {
      x: (px - packingTransform.cx) / packingTransform.scale,
      y: -(py - packingTransform.cy) / packingTransform.scale
    };
  }

  function hitTest(point) {
    if (!point || !packing) return null;
    const depth = state.depthLimit == null ? packing.maxGenerationDepth : state.depthLimit;
    let best = null;
    for (const circle of packing.circles) {
      if (circle.k <= 0 || circle.generation > depth) continue;
      const d = Math.hypot(point.x - circle.x, point.y - circle.y);
      if (d <= circle.radius && (!best || circle.radius < best.radius)) best = circle;
    }
    return best;
  }

  function describeCircle(circle, pinned) {
    if (!circle) {
      dom.inspector.textContent = 'No circle selected. Move across the gasket to inspect it.';
      return;
    }
    const scale = packing.fabrication.scaleMmPerUnit;
    const radiusMm = circle.radius * scale;
    const xMm = circle.x * scale;
    const yMm = circle.y * scale;
    dom.inspector.innerHTML = '<strong>k = ' + formatCurvature(circle.k) + '</strong>' +
      ' - radius ' + formatNumber(radiusMm, 5) + ' mm' +
      ' - center (' + formatNumber(circle.x, 6) + ', ' + formatNumber(circle.y, 6) + ') units' +
      ' / (' + formatNumber(xMm, 4) + ', ' + formatNumber(yMm, 4) + ') mm' +
      '<br>generation ' + circle.generation +
      ' - tangency error ' + formatScientific(circle.tangencyError) +
      ' - parents ' + (circle.parentIds.length ? circle.parentIds.join(', ') : 'seed') +
      (pinned ? ' - pinned' : '');
  }

  function updateHover(event, pinned) {
    const hit = hitTest(pointerToGeometry(event));
    hoverCircle = hit;
    if (pinned && hit) selectedCircle = hit;
    describeCircle(selectedCircle || hoverCircle, !!selectedCircle);
    renderPacking();
  }

  function downloadText(filename, mimeType, text) {
    const blob = new Blob([text], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportBaseName() {
    if (!packing) return 'apollonian-gasket';
    return 'apollonian-' + packing.seedKey + '-' + packing.circles.length + 'circles-' + Math.round(packing.fabrication.outerDiameterMm) + 'mm';
  }

  function bindEvents() {
    dom.themeToggle.addEventListener('click', () => {
      setTheme(state.theme === 'light' ? 'dark' : 'light');
      saveSettings();
      renderAll();
    });

    dom.presetSelect.addEventListener('change', () => {
      state.preset = dom.presetSelect.value;
      if (state.preset !== 'imported-custom') state.customSeed = null;
      state.depthLimit = null;
      scheduleRegenerate();
    });
    for (const control of [dom.outerDiameter, dom.maxCircles, dom.minRadius]) {
      control.addEventListener('input', () => {
        readGeometryControls();
        scheduleRegenerate();
      });
    }
    for (const control of [dom.kerfInput, dom.webInput]) {
      control.addEventListener('change', () => {
        readGeometryControls();
        scheduleRegenerate();
      });
    }
    dom.paletteSelect.addEventListener('change', () => {
      state.palette = dom.paletteSelect.value;
      saveSettings();
      renderPacking();
    });
    dom.labelToggle.addEventListener('change', () => {
      state.labels = dom.labelToggle.checked;
      saveSettings();
      renderPacking();
    });
    dom.depthScrubber.addEventListener('input', () => {
      state.depthLimit = Math.round(finiteOr(dom.depthScrubber.value, 0));
      updateOutputs();
      saveSettings();
      renderPacking();
    });

    dom.downloadSvg.addEventListener('click', () => {
      if (!packing) return;
      downloadText(exportBaseName() + '.svg', 'image/svg+xml;charset=utf-8', engine.exportSVG(packing, { labels: state.labels }));
    });
    dom.downloadCsv.addEventListener('click', () => {
      if (!packing) return;
      downloadText(exportBaseName() + '.csv', 'text/csv;charset=utf-8', engine.exportCSV(packing));
    });
    dom.downloadMd.addEventListener('click', () => {
      if (!packing) return;
      downloadText(exportBaseName() + '.md', 'text/markdown;charset=utf-8', engine.exportMarkdown(packing));
    });
    dom.downloadJson.addEventListener('click', () => {
      if (!packing) return;
      downloadText(exportBaseName() + '.json', 'application/json;charset=utf-8', engine.exportWorkspace(packing));
    });
    dom.printButton.addEventListener('click', () => window.print());

    dom.importJson.addEventListener('change', async () => {
      const file = dom.importJson.files && dom.importJson.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const result = engine.importWorkspace(text);
        packing = result.packing;
        if (engine.PRESETS[packing.seedKey]) {
          state.preset = packing.seedKey;
          state.customSeed = null;
        } else {
          state.preset = 'imported-custom';
          state.customSeed = packing.seedCurvatures.slice();
          ensureImportedPresetOption();
        }
        state.outerDiameterMm = packing.fabricationOptions.outerDiameterMm;
        state.maxCircles = clamp(packing.generationOptions.maxCircles, 50, 1200);
        state.minRadiusMm = packing.generationOptions.minRadiusMm;
        state.kerfMm = packing.fabricationOptions.kerfMm;
        state.minimumWebMm = packing.fabricationOptions.minimumWebMm;
        state.depthLimit = packing.maxGenerationDepth;
        applyStateToControls();
        renderAll();
        updateMetrics();
        saveSettings();
        dom.status.textContent = 'Imported workspace with ' + result.circleCount + ' circles. Deterministic checksum ' + result.checksum + '.';
      } catch (error) {
        dom.status.textContent = 'Import error: ' + error.message;
      } finally {
        dom.importJson.value = '';
      }
    });

    dom.resetAutosave.addEventListener('click', () => {
      try { localStorage.removeItem(STORAGE_KEY); } catch (error) { console.warn(error); }
      Object.assign(state, DEFAULTS);
      setTheme(initialTheme());
      applyStateToControls();
      regenerateNow();
    });

    dom.packingCanvas.addEventListener('pointermove', (event) => updateHover(event, false));
    dom.packingCanvas.addEventListener('click', (event) => updateHover(event, true));
    dom.packingCanvas.addEventListener('pointerleave', () => {
      hoverCircle = null;
      describeCircle(selectedCircle, !!selectedCircle);
      renderPacking();
    });
    dom.packingCanvas.addEventListener('keydown', (event) => {
      if (!packing) return;
      const current = state.depthLimit == null ? packing.maxGenerationDepth : state.depthLimit;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        const delta = event.key === 'ArrowLeft' ? -1 : 1;
        state.depthLimit = clamp(current + delta, 0, packing.maxGenerationDepth);
        updateOutputs();
        saveSettings();
        renderPacking();
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        const circles = visiblePositiveCircles().slice().sort((a, b) => a.id - b.id);
        if (!circles.length) return;
        const delta = event.key === 'ArrowUp' ? -1 : 1;
        const currentIndex = selectedCircle ? circles.findIndex((circle) => circle.id === selectedCircle.id) : -1;
        const nextIndex = currentIndex < 0 ? (delta > 0 ? 0 : circles.length - 1) : positiveMod(currentIndex + delta, circles.length);
        selectedCircle = circles[nextIndex];
        hoverCircle = null;
        describeCircle(selectedCircle, true);
        renderPacking();
      }
    });

    window.addEventListener('resize', () => {
      if (resizeFrame) cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = 0;
        renderAll();
      });
    });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (window.location.protocol === 'file:') return;
    navigator.serviceWorker.register('sw.js').catch((error) => {
      console.warn('Service worker registration failed', error);
    });
  }

  function init() {
    collectDom();
    if (!engine) {
      dom.status.textContent = 'Geometry engine failed to load.';
      return;
    }
    populatePresets();
    loadSettings();
    setTheme(initialTheme());
    applyStateToControls();
    bindEvents();
    regenerateNow();
    registerServiceWorker();
  }

  init();
}());
