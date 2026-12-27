/* LayerScope shared vector figure renderer (browser, Node.js, and offline HTML). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.LayerScopeCharts = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const THEME = {
    paper: '#faf8f3',
    surface: '#fffefa',
    white: '#ffffff',
    ink: '#28241e',
    muted: '#706a60',
    soft: '#8c8377',
    line: '#ded9cd',
    grid: '#e6dfd3',
    accent: '#cb4819',
    palette: ['#e33e25', '#514b62', '#285ddb', '#0e7c66', '#c97a16', '#8c3b8e'],
    outcomeColors: {
      clean_correct_stayed_correct: '#2a7f62',
      clean_correct_became_incorrect: '#e33e25',
      clean_incorrect_stayed_incorrect: '#a99f91',
      clean_incorrect_became_correct: '#285ddb',
      unchanged: '#2a7f62',
      flipped: '#e33e25',
      no_predictions: '#a99f91',
    },
    fontSans: '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif',
    fontSerif: 'Fraunces, Georgia, "Times New Roman", serif',
    fontMono: '"DM Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  };

  function esc(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&apos;');
  }

  function fmtNum(v, precision = 3) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '-';
    if (v === 0) return '0';
    const abs = Math.abs(v);
    if (abs >= 1e5 || (abs > 0 && abs < 1e-3)) return v.toExponential(1);
    return Number(v.toFixed(precision)).toString();
  }

  function fmtFixed(v, precision = 3) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '-';
    return v.toFixed(precision);
  }

  function shorten(text, maxLen = 16) {
    const s = String(text ?? '');
    return s.length > maxLen ? s.slice(0, maxLen - 1) + '…' : s;
  }

  function metricSymbol(metric) {
    if (metric === 'l2') return 'ℓ₂';
    if (metric === 'linf') return 'ℓ∞';
    if (metric === 'rms') return 'RMS';
    return String(metric || '');
  }

  function conditionColor(name, index) {
    const low = String(name || '').toLowerCase();
    if (low === 'pgd' || low === 'fgsm' || low === 'attack' || low === 'adversarial') {
      return THEME.palette[0];
    }
    if (low === 'random' || low === 'noise' || low === 'control') {
      return THEME.palette[1];
    }
    return THEME.palette[index % THEME.palette.length];
  }

  function niceLinearTicks(minVal, maxVal, targetCount = 4) {
    let lo = Math.min(minVal, 0);
    let hi = maxVal;
    if (lo === hi) {
      hi = lo === 0 ? 1 : lo + Math.abs(lo) * 0.5;
    }
    const span = hi - lo;
    const rawStep = span / Math.max(1, targetCount);
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep || 1)));
    const mult = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((m) => m * mag >= rawStep) || 10;
    const step = mult * mag;
    const niceLo = Math.floor(lo / step) * step;
    const niceHi = Math.ceil(hi / step) * step;
    const ticks = [];
    for (let v = niceLo; v <= niceHi + step * 1e-6; v += step) {
      ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    }
    return { min: niceLo, max: niceHi, ticks };
  }

  function niceLogTicks(positiveValues) {
    const minPos = Math.min(...positiveValues);
    const maxPos = Math.max(...positiveValues);
    const loExp = Math.floor(Math.log10(minPos));
    const hiExp = Math.max(loExp + 1, Math.ceil(Math.log10(maxPos)));
    const ticks = [];
    const stride = Math.max(1, Math.ceil((hiExp - loExp) / 6));
    for (let e = loExp; e <= hiExp; e += stride) {
      ticks.push(Math.pow(10, e));
    }
    if (ticks[ticks.length - 1] !== Math.pow(10, hiExp)) {
      ticks.push(Math.pow(10, hiExp));
    }
    return { minExp: loExp, maxExp: hiExp, ticks };
  }

  function svgHeader(width, height, ariaLabel) {
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
      `viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(ariaLabel)}" ` +
      `font-family='${THEME.fontSans}'>`
    );
  }

  function renderHeaderBlock(parts, width, title, subtitle) {
    parts.push(`<rect width="${width}" height="100%" fill="${THEME.white}"/>`);
    parts.push(
      `<text x="32" y="40" font-family='${THEME.fontSerif}' font-size="24" font-weight="400" ` +
        `fill="${THEME.ink}" letter-spacing="-0.6">${esc(title)}</text>`
    );
    if (subtitle) {
      parts.push(
        `<text x="32" y="64" font-size="13.5" fill="${THEME.muted}">${esc(subtitle)}</text>`
      );
    }
  }

  function renderFootnote(parts, width, height, footnote) {
    if (!footnote) return;
    parts.push(
      `<text x="32" y="${height - 14}" font-size="11.5" fill="${THEME.soft}">${esc(footnote)}</text>`
    );
  }

  /**
   * Layer-wise perturbation trajectories across conditions (medians + IQR ribbons).
   */
  function renderLayerPlot(spec) {
    const width = Number(spec.width || 860);
    const height = Number(spec.height || 430);
    const sites = spec.sites || [];
    const series = spec.series || [];
    const metric = spec.metric || 'linf';
    const scale = spec.scale === 'log' ? 'log' : 'linear';
    const showIqr = spec.show_iqr !== false;
    const pairedNote = spec.paired_counts || null;
    const title = spec.title || `Layer-wise ${metricSymbol(metric)} perturbation distance`;
    const subtitle = spec.subtitle || '';
    const footnote =
      spec.footnote ||
      'Solid lines show per-site medians; shaded bands show interquartile range (Q25–Q75).';

    const pad = {
      left: 74,
      right: 34,
      top: subtitle ? 110 : 88,
      bottom: pairedNote ? 86 : 66,
    };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const parts = [svgHeader(width, height, title)];
    renderHeaderBlock(parts, width, title, subtitle);

    // Legend on its own row below subtitle so long labels never collide
    const legY = subtitle ? 88 : 66;
    let legX = pad.left;
    for (let i = 0; i < series.length; i++) {
      const s = series[i];
      const col = s.color || conditionColor(s.condition, i);
      const label = s.label || s.condition;
      const itemW = Math.max(82, label.length * 7.6 + 44);
      const dash = i === 1 ? ' stroke-dasharray="5 3"' : '';
      parts.push(
        `<line x1="${legX}" y1="${legY}" x2="${legX + 22}" y2="${legY}" stroke="${col}" stroke-width="2.6"${dash}/>` +
          `<circle cx="${legX + 11}" cy="${legY}" r="3.8" fill="${col}" stroke="${THEME.white}" stroke-width="1.3"/>` +
          `<text x="${legX + 29}" y="${legY + 4}" font-size="13" font-weight="600" fill="${THEME.ink}">${esc(label)}</text>`
      );
      legX += itemW;
    }

    // Collect numeric values
    const allVals = [];
    for (const s of series) {
      for (const pt of s.points || []) {
        if (Number.isFinite(pt.median)) allVals.push(pt.median);
        if (showIqr) {
          if (Number.isFinite(pt.q25)) allVals.push(pt.q25);
          if (Number.isFinite(pt.q75)) allVals.push(pt.q75);
        }
      }
    }

    const posVals = allVals.filter((v) => v > 0);
    if (!sites.length || !series.length) {
      parts.push(
        `<text x="${width / 2}" y="${pad.top + plotH / 2}" text-anchor="middle" font-size="15" fill="${THEME.muted}">No data to display.</text>`
      );
      renderFootnote(parts, width, height, footnote);
      parts.push('</svg>');
      return parts.join('');
    }
    if (scale === 'log' && !posVals.length) {
      parts.push(
        `<text x="${width / 2}" y="${pad.top + plotH / 2}" text-anchor="middle" font-size="15" fill="${THEME.muted}">All distances are zero. Log scale requires positive values.</text>`
      );
      renderFootnote(parts, width, height, footnote);
      parts.push('</svg>');
      return parts.join('');
    }

    const xOf = (idx) =>
      sites.length === 1 ? pad.left + plotW / 2 : pad.left + (idx * plotW) / (sites.length - 1);

    let yOf;
    let ticks;
    if (scale === 'log') {
      const logSpec = niceLogTicks(posVals);
      ticks = logSpec.ticks;
      yOf = (v) => {
        if (!(v > 0)) return null;
        const lv = Math.log10(v);
        return pad.top + plotH - ((lv - logSpec.minExp) / (logSpec.maxExp - logSpec.minExp)) * plotH;
      };
    } else {
      const maxVal = Math.max(0, ...allVals);
      const linSpec = niceLinearTicks(0, maxVal || 1, 4);
      ticks = linSpec.ticks;
      yOf = (v) =>
        pad.top + plotH - ((v - linSpec.min) / (linSpec.max - linSpec.min || 1)) * plotH;
    }

    // Subtle plot background and gridlines
    parts.push(
      `<rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" rx="6" fill="${THEME.surface}" stroke="${THEME.line}" stroke-width="1"/>`
    );
    for (const tv of ticks) {
      const py = yOf(tv);
      if (py === null) continue;
      parts.push(
        `<line x1="${pad.left}" y1="${py.toFixed(2)}" x2="${pad.left + plotW}" y2="${py.toFixed(2)}" ` +
          `stroke="${THEME.grid}" stroke-dasharray="${tv === 0 ? 'none' : '4 4'}" stroke-width="1"/>` +
          `<text x="${pad.left - 10}" y="${(py + 4).toFixed(2)}" text-anchor="end" font-family='${THEME.fontMono}' font-size="11.5" fill="${THEME.muted}">${esc(fmtNum(tv, 3))}</text>`
      );
    }

    // Y-axis label
    const yAxisLabel = `${metricSymbol(metric)} distance${scale === 'log' ? ' (log₁₀)' : ''}`;
    parts.push(
      `<text x="20" y="${pad.top + plotH / 2}" text-anchor="middle" font-size="12.5" font-weight="600" ` +
        `fill="${THEME.muted}" transform="rotate(-90 20 ${pad.top + plotH / 2})">${esc(yAxisLabel)}</text>`
    );

    // X-axis vertical guide ticks & labels
    sites.forEach((site, idx) => {
      const px = xOf(idx);
      parts.push(
        `<line x1="${px.toFixed(2)}" y1="${pad.top + plotH}" x2="${px.toFixed(2)}" y2="${pad.top + plotH + 5}" stroke="${THEME.muted}" stroke-width="1"/>` +
          `<text x="${px.toFixed(2)}" y="${pad.top + plotH + 22}" text-anchor="middle" font-size="12.5" font-weight="600" fill="${THEME.ink}">${esc(shorten(site.label || site.site_id, 14))}</text>`
      );
      if (pairedNote && pairedNote[idx]) {
        parts.push(
          `<text x="${px.toFixed(2)}" y="${pad.top + plotH + 40}" text-anchor="middle" font-family='${THEME.fontMono}' font-size="11" fill="${THEME.muted}">${esc(pairedNote[idx])}</text>`
        );
      }
    });

    // Draw IQR bands first, then median lines & markers
    if (showIqr) {
      series.forEach((s, si) => {
        const col = s.color || conditionColor(s.condition, si);
        const upper = [];
        const lower = [];
        (s.points || []).forEach((pt, idx) => {
          const yHi = yOf(pt.q75);
          const yLo = yOf(pt.q25);
          if (yHi !== null && yLo !== null) {
            const px = xOf(idx);
            upper.push(`${px.toFixed(2)},${yHi.toFixed(2)}`);
            lower.unshift(`${px.toFixed(2)},${yLo.toFixed(2)}`);
          }
        });
        if (upper.length >= 2) {
          parts.push(
            `<polygon points="${upper.concat(lower).join(' ')}" fill="${col}" fill-opacity="0.14"/>`
          );
        }
      });
    }

    series.forEach((s, si) => {
      const col = s.color || conditionColor(s.condition, si);
      const dash = si === 1 ? ' stroke-dasharray="7 4"' : '';
      let path = '';
      let penDown = false;
      (s.points || []).forEach((pt, idx) => {
        const py = yOf(pt.median);
        if (py === null) {
          penDown = false;
          return;
        }
        const px = xOf(idx);
        path += (penDown ? 'L' : 'M') + `${px.toFixed(2)} ${py.toFixed(2)} `;
        penDown = true;
      });
      if (path) {
        parts.push(
          `<path d="${path.trim()}" fill="none" stroke="${col}" stroke-width="2.6"${dash}/>`
        );
      }
      (s.points || []).forEach((pt, idx) => {
        const py = yOf(pt.median);
        if (py === null) return;
        const px = xOf(idx);
        const siteName = sites[idx]?.label || sites[idx]?.site_id || '';
        const fillCol = si === 1 ? THEME.white : col;
        parts.push(
          `<circle class="ls-point" cx="${px.toFixed(2)}" cy="${py.toFixed(2)}" r="5" ` +
            `fill="${fillCol}" stroke="${col}" stroke-width="2.2" ` +
            `data-chart="layers" data-condition="${esc(s.condition)}" data-site="${esc(siteName)}" ` +
            `data-median="${esc(fmtFixed(pt.median, 4))}" data-q25="${esc(fmtFixed(pt.q25, 4))}" ` +
            `data-q75="${esc(fmtFixed(pt.q75, 4))}" data-n="${esc(pt.n ?? '')}">` +
            `<title>${esc(s.label || s.condition)} · ${esc(siteName)}: median ${fmtFixed(pt.median, 3)} (IQR ${fmtFixed(pt.q25, 3)}–${fmtFixed(pt.q75, 3)})</title>` +
            `</circle>`
        );
      });
    });

    renderFootnote(parts, width, height, footnote);
    parts.push('</svg>');
    return parts.join('');
  }

  /**
   * Paired per-image differences (condition_a - condition_b) with IQR bars and optional bootstrap CI.
   */
  function renderPairedDiffPlot(spec) {
    const width = Number(spec.width || 860);
    const height = Number(spec.height || 420);
    const points = spec.points || [];
    const metric = spec.metric || 'linf';
    const condA = spec.condition_a || 'A';
    const condB = spec.condition_b || 'B';
    const title = spec.title || `Paired ${metricSymbol(metric)} difference (${condA} − ${condB})`;
    const subtitle =
      spec.subtitle ||
      `Within-image differences computed before summarizing across ${points[0]?.n_pairs ?? 0} paired samples.`;
    const footnote =
      spec.footnote ||
      'Markers show median paired difference; thick bars show IQR (Q25–Q75); whiskers (when shown) show paired bootstrap CI.';

    const pad = { left: 74, right: 34, top: 96, bottom: 78 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const parts = [svgHeader(width, height, title)];
    renderHeaderBlock(parts, width, title, subtitle);

    if (!points.length) {
      parts.push(
        `<text x="${width / 2}" y="${pad.top + plotH / 2}" text-anchor="middle" font-size="15" fill="${THEME.muted}">No paired comparisons available.</text>`
      );
      renderFootnote(parts, width, height, footnote);
      parts.push('</svg>');
      return parts.join('');
    }

    const vals = [0];
    for (const p of points) {
      vals.push(p.diff_median, p.diff_q25, p.diff_q75);
      if (p.diff_ci) vals.push(p.diff_ci.low, p.diff_ci.high);
    }
    const minVal = Math.min(...vals);
    const maxVal = Math.max(...vals);
    const lin = niceLinearTicks(minVal, maxVal || 1, 5);
    const xOf = (idx) =>
      points.length === 1 ? pad.left + plotW / 2 : pad.left + (idx * plotW) / (points.length - 1);
    const yOf = (v) => pad.top + plotH - ((v - lin.min) / (lin.max - lin.min || 1)) * plotH;

    parts.push(
      `<rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" rx="6" fill="${THEME.surface}" stroke="${THEME.line}" stroke-width="1"/>`
    );

    for (const tv of lin.ticks) {
      const py = yOf(tv);
      const isZero = tv === 0;
      parts.push(
        `<line x1="${pad.left}" y1="${py.toFixed(2)}" x2="${pad.left + plotW}" y2="${py.toFixed(2)}" ` +
          `stroke="${isZero ? THEME.ink : THEME.grid}" stroke-opacity="${isZero ? '0.55' : '1'}" ` +
          `stroke-dasharray="${isZero ? '6 4' : '4 4'}" stroke-width="${isZero ? '1.4' : '1'}"/>` +
          `<text x="${pad.left - 10}" y="${(py + 4).toFixed(2)}" text-anchor="end" font-family='${THEME.fontMono}' font-size="11.5" fill="${THEME.muted}">${esc(fmtNum(tv, 3))}</text>`
      );
    }

    parts.push(
      `<text x="20" y="${pad.top + plotH / 2}" text-anchor="middle" font-size="12.5" font-weight="600" ` +
        `fill="${THEME.muted}" transform="rotate(-90 20 ${pad.top + plotH / 2})">${esc(`Δ ${metricSymbol(metric)} (${condA} − ${condB})`)}</text>`
    );

    // Connecting median line
    const linePath = points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xOf(idx).toFixed(2)} ${yOf(p.diff_median).toFixed(2)}`)
      .join(' ');
    parts.push(
      `<path d="${linePath}" fill="none" stroke="${THEME.accent}" stroke-width="2.2" stroke-opacity="0.75"/>`
    );

    points.forEach((p, idx) => {
      const px = xOf(idx);
      const yMed = yOf(p.diff_median);
      const yQ25 = yOf(p.diff_q25);
      const yQ75 = yOf(p.diff_q75);
      const label = p.label || p.site_id;

      // IQR thick vertical bar
      parts.push(
        `<line x1="${px.toFixed(2)}" y1="${yQ75.toFixed(2)}" x2="${px.toFixed(2)}" y2="${yQ25.toFixed(2)}" ` +
          `stroke="${THEME.accent}" stroke-opacity="0.34" stroke-width="10" stroke-linecap="round"/>`
      );

      // Optional bootstrap CI whiskers
      if (p.diff_ci) {
        const yLo = yOf(p.diff_ci.low);
        const yHi = yOf(p.diff_ci.high);
        parts.push(
          `<line x1="${px.toFixed(2)}" y1="${yHi.toFixed(2)}" x2="${px.toFixed(2)}" y2="${yLo.toFixed(2)}" stroke="${THEME.ink}" stroke-width="1.6"/>` +
            `<line x1="${(px - 6).toFixed(2)}" y1="${yHi.toFixed(2)}" x2="${(px + 6).toFixed(2)}" y2="${yHi.toFixed(2)}" stroke="${THEME.ink}" stroke-width="1.6"/>` +
            `<line x1="${(px - 6).toFixed(2)}" y1="${yLo.toFixed(2)}" x2="${(px + 6).toFixed(2)}" y2="${yLo.toFixed(2)}" stroke="${THEME.ink}" stroke-width="1.6"/>`
        );
      }

      // Median circle
      parts.push(
        `<circle class="ls-point" cx="${px.toFixed(2)}" cy="${yMed.toFixed(2)}" r="5.5" ` +
          `fill="${THEME.palette[0]}" stroke="${THEME.white}" stroke-width="2" ` +
          `data-chart="diff" data-site="${esc(label)}" data-median="${esc(fmtFixed(p.diff_median, 4))}" ` +
          `data-q25="${esc(fmtFixed(p.diff_q25, 4))}" data-q75="${esc(fmtFixed(p.diff_q75, 4))}" ` +
          `data-gt="${esc(`${p.n_a_greater_b}/${p.n_pairs}`)}">` +
          `<title>${esc(label)}: median diff ${fmtFixed(p.diff_median, 3)} (IQR ${fmtFixed(p.diff_q25, 3)}–${fmtFixed(p.diff_q75, 3)}), ${p.n_a_greater_b}/${p.n_pairs} positive</title>` +
          `</circle>`
      );

      // X-axis label & paired count
      parts.push(
        `<text x="${px.toFixed(2)}" y="${pad.top + plotH + 22}" text-anchor="middle" font-size="12.5" font-weight="600" fill="${THEME.ink}">${esc(shorten(label, 14))}</text>` +
          `<text x="${px.toFixed(2)}" y="${pad.top + plotH + 40}" text-anchor="middle" font-family='${THEME.fontMono}' font-size="11" fill="${THEME.muted}">${p.n_a_greater_b}/${p.n_pairs}</text>`
      );
    });

    renderFootnote(parts, width, height, footnote);
    parts.push('</svg>');
    return parts.join('');
  }

  /**
   * Prediction outcome breakdown with separate denominators for flips and clean-correct errors.
   */
  function renderOutcomePlot(spec) {
    const outcomes = spec.outcomes || [];
    const width = Number(spec.width || 860);
    const rowH = 74;
    const height = Number(spec.height || Math.max(250, 148 + outcomes.length * rowH));
    const title = spec.title || 'Prediction outcomes by condition';
    const labeled = outcomes.some((o) => o.label_policy === 'labeled');
    const subtitle =
      spec.subtitle ||
      (labeled
        ? 'Separate denominators: errors among clean-correct samples vs. flips among all paired inputs.'
        : 'Unlabeled evaluation: reports prediction flips among all paired inputs only.');
    const footnote =
      spec.footnote ||
      'Unsuccessful perturbations (stayed correct) remain included in primary distance analyses.';

    const parts = [svgHeader(width, height, title)];
    renderHeaderBlock(parts, width, title, subtitle);

    const strataOrder = labeled
      ? [
          { key: 'clean_correct_stayed_correct', label: 'Clean-correct · stayed correct' },
          { key: 'clean_correct_became_incorrect', label: 'Clean-correct · became incorrect' },
          { key: 'clean_incorrect_stayed_incorrect', label: 'Clean-incorrect · stayed incorrect' },
          { key: 'clean_incorrect_became_correct', label: 'Clean-incorrect · became correct' },
        ]
      : [
          { key: 'unchanged', label: 'Prediction unchanged' },
          { key: 'flipped', label: 'Prediction flipped' },
        ];

    // Legend with automatic row wrapping so labels never clip at the right edge
    let lx = 32;
    let ly = 90;
    let legendRows = 1;
    for (const st of strataOrder) {
      const itemW = Math.ceil(st.label.length * 6.8 + 42);
      if (lx > 32 && lx + itemW > width - 32) {
        lx = 32;
        ly += 22;
        legendRows++;
      }
      const col = THEME.outcomeColors[st.key] || THEME.muted;
      parts.push(
        `<rect x="${lx}" y="${ly - 10}" width="12" height="12" rx="3" fill="${col}"/>` +
          `<text x="${lx + 18}" y="${ly}" font-size="12" fill="${THEME.ink}">${esc(st.label)}</text>`
      );
      lx += itemW;
    }

    const barLeft = 140;
    const barW = width - barLeft - 270;
    const startY = 104 + legendRows * 22;
    const resolvedHeight = Number(spec.height || Math.max(250, startY + outcomes.length * rowH + 34));
    parts[0] = svgHeader(width, resolvedHeight, title);

    outcomes.forEach((o, idx) => {
      const y = startY + idx * rowH;
      const total = Math.max(1, o.n_pairs || 0);
      parts.push(
        `<text x="${barLeft - 14}" y="${y + 20}" text-anchor="end" font-size="14" font-weight="700" fill="${THEME.ink}">${esc(o.condition)}</text>` +
          `<text x="${barLeft - 14}" y="${y + 38}" text-anchor="end" font-family='${THEME.fontMono}' font-size="11.5" fill="${THEME.muted}">n = ${o.n_pairs}</text>`
      );
      parts.push(
        `<rect x="${barLeft}" y="${y + 4}" width="${barW}" height="32" rx="6" fill="${THEME.paper}" stroke="${THEME.line}"/>`
      );

      let cursor = barLeft;
      for (const st of strataOrder) {
        const count = (o.strata_counts && o.strata_counts[st.key]) || 0;
        if (!count) continue;
        const segW = (count / total) * barW;
        const col = THEME.outcomeColors[st.key] || THEME.muted;
        parts.push(
          `<rect x="${cursor.toFixed(2)}" y="${y + 4}" width="${segW.toFixed(2)}" height="32" fill="${col}">` +
            `<title>${esc(o.condition)} · ${esc(st.label)}: ${count} / ${total}</title></rect>`
        );
        if (segW >= 34) {
          parts.push(
            `<text x="${(cursor + segW / 2).toFixed(2)}" y="${y + 24}" text-anchor="middle" font-family='${THEME.fontMono}' font-size="11.5" font-weight="600" fill="${THEME.white}">${count}</text>`
          );
        }
        cursor += segW;
      }

      // Separate denominator summary on the right
      const rx = barLeft + barW + 16;
      const flipPct = o.flip_rate !== null && o.flip_rate !== undefined ? `${(o.flip_rate * 100).toFixed(1)}%` : '-';
      parts.push(
        `<text x="${rx}" y="${y + 16}" font-family='${THEME.fontMono}' font-size="11.5" fill="${THEME.ink}">Flips: ${o.n_flips}/${o.n_pairs} (${flipPct})</text>`
      );
      if (o.label_policy === 'labeled' && o.n_clean_correct !== null) {
        const errPct =
          o.error_rate_among_clean_correct !== null
            ? `${(o.error_rate_among_clean_correct * 100).toFixed(1)}%`
            : '-';
        parts.push(
          `<text x="${rx}" y="${y + 34}" font-family='${THEME.fontMono}' font-size="11.5" fill="${THEME.accent}">Errors: ${o.n_errors_among_clean_correct}/${o.n_clean_correct} (${errPct})</text>`
        );
      } else {
        parts.push(
          `<text x="${rx}" y="${y + 34}" font-size="11.5" fill="${THEME.muted}">Unlabeled (flips only)</text>`
        );
      }
    });

    renderFootnote(parts, width, resolvedHeight, footnote);
    parts.push('</svg>');
    return parts.join('');
  }

  /**
   * Static vector figure for a single ComparisonRun (matches Layers page conventions).
   */
  function renderSinglePairFigure(spec) {
    const layers = spec.layers || [];
    const metric = spec.metric || 'l2';
    const scale = spec.scale === 'log' ? 'log' : 'linear';
    const width = Number(spec.width || 860);
    const height = Number(spec.height || 390);
    const title = spec.title || `${spec.model || 'Model'} · ${spec.method || 'Paired inputs'}`;
    const preds = spec.predictions || null;
    const first = layers[0];
    const last = layers[layers.length - 1];
    const firstVal = first ? Number(first[metric]) : 0;
    const lastVal = last ? Number(last[metric]) : 0;
    const ratio = firstVal > 0 ? lastVal / firstVal : null;
    const ratioText =
      ratio === null
        ? 'undefined (zero denominator)'
        : `${fmtFixed(ratio, 2)}× (${last.name} / ${first.name})`;
    const predText = preds
      ? `Clean: ${preds[0].label} (${(preds[0].score * 100).toFixed(1)}%) → Perturbed: ${preds[1].label} (${(preds[1].score * 100).toFixed(1)}%)`
      : '';
    const subtitle = [
      `Metric: ${metricSymbol(metric)}`,
      `Net ratio: ${ratioText}`,
      predText,
    ]
      .filter(Boolean)
      .join('  ·  ');

    return renderLayerPlot({
      width,
      height,
      metric,
      scale,
      show_iqr: false,
      title,
      subtitle,
      footnote:
        spec.footnote ||
        'Full-tensor distances computed prior to preview reduction. Tensor size and activation scale affect raw values.',
      sites: layers.map((l) => ({ site_id: l.name, label: l.name })),
      series: [
        {
          condition: spec.method || 'Perturbed',
          label: spec.method || 'Perturbed',
          color: THEME.palette[0],
          points: layers.map((l) => {
            const v = Number(l[metric]);
            return { median: v, q25: v, q75: v, n: 1 };
          }),
        },
      ],
    });
  }

  /**
   * Concentration / Lorenz curve: cumulative share of squared L2 energy vs. top fraction of units.
   */
  function renderConcentrationPlot(spec) {
    const width = Number(spec.width || 860);
    const height = Number(spec.height || 430);
    const series = spec.series || [];
    const title = spec.title || 'Perturbation energy concentration across units';
    const subtitle =
      spec.subtitle ||
      'Steeper curves indicate fewer units carry most of the squared ℓ₂ difference; dashed diagonal is uniform.';
    const footnote =
      spec.footnote ||
      'Computed on full activation tensors before any preview reduction. k80: fewest units carrying 80% of ‖Δ‖₂².';

    const pad = { left: 74, right: 34, top: 112, bottom: 64 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const parts = [svgHeader(width, height, title)];
    renderHeaderBlock(parts, width, title, subtitle);

    // Legend row cleanly below subtitle
    let legX = pad.left;
    const legY = 88;
    series.forEach((s, i) => {
      const col = s.color || conditionColor(s.condition, i);
      const dash = i === 1 ? ' stroke-dasharray="6 3"' : '';
      const meta =
        !s.is_zero && s.k80 !== null && s.k80 !== undefined
          ? ` (k80=${s.k80}/${s.n_units}, Gini=${Number(s.gini).toFixed(2)})`
          : s.is_zero
            ? ' (zero diff)'
            : '';
      const lbl = (s.label || s.condition) + meta;
      parts.push(
        `<line x1="${legX}" y1="${legY}" x2="${legX + 22}" y2="${legY}" stroke="${col}" stroke-width="2.6"${dash}/>` +
          `<text x="${legX + 28}" y="${legY + 4}" font-size="12.5" font-weight="600" fill="${THEME.ink}">${esc(lbl)}</text>`
      );
      legX += Math.max(150, lbl.length * 6.9 + 44);
    });

    parts.push(
      `<rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" rx="6" fill="${THEME.surface}" stroke="${THEME.line}"/>`
    );

    const xOf = (f) => pad.left + f * plotW;
    const yOf = (f) => pad.top + plotH - f * plotH;

    // Gridlines at 0%, 25%, 50%, 75%, 100%
    for (const frac of [0, 0.25, 0.5, 0.75, 1.0]) {
      const py = yOf(frac);
      const px = xOf(frac);
      parts.push(
        `<line x1="${pad.left}" y1="${py.toFixed(2)}" x2="${pad.left + plotW}" y2="${py.toFixed(2)}" stroke="${THEME.grid}" stroke-dasharray="${frac === 0 ? 'none' : '4 4'}"/>` +
          `<text x="${pad.left - 10}" y="${(py + 4).toFixed(2)}" text-anchor="end" font-family='${THEME.fontMono}' font-size="11.5" fill="${THEME.muted}">${Math.round(frac * 100)}%</text>` +
          `<line x1="${px.toFixed(2)}" y1="${pad.top + plotH}" x2="${px.toFixed(2)}" y2="${pad.top + plotH + 5}" stroke="${THEME.muted}"/>` +
          `<text x="${px.toFixed(2)}" y="${pad.top + plotH + 22}" text-anchor="middle" font-family='${THEME.fontMono}' font-size="11.5" fill="${THEME.muted}">${Math.round(frac * 100)}%</text>`
      );
    }

    // 80% horizontal guide & uniform diagonal
    const y80 = yOf(0.8);
    parts.push(
      `<line x1="${pad.left}" y1="${y80.toFixed(2)}" x2="${pad.left + plotW}" y2="${y80.toFixed(2)}" stroke="${THEME.accent}" stroke-opacity="0.35" stroke-dasharray="3 3"/>` +
        `<text x="${pad.left + plotW - 6}" y="${(y80 - 5).toFixed(2)}" text-anchor="end" font-family='${THEME.fontMono}' font-size="10.5" fill="${THEME.accent}">80% energy</text>` +
        `<line x1="${xOf(0).toFixed(2)}" y1="${yOf(0).toFixed(2)}" x2="${xOf(1).toFixed(2)}" y2="${yOf(1).toFixed(2)}" stroke="${THEME.soft}" stroke-width="1.3" stroke-dasharray="5 5"/>`
    );

    parts.push(
      `<text x="20" y="${pad.top + plotH / 2}" text-anchor="middle" font-size="12.5" font-weight="600" fill="${THEME.muted}" transform="rotate(-90 20 ${pad.top + plotH / 2})">Cumulative share of ‖Δ‖₂²</text>` +
        `<text x="${pad.left + plotW / 2}" y="${pad.top + plotH + 42}" text-anchor="middle" font-size="12.5" font-weight="600" fill="${THEME.muted}">Top fraction of ${esc(spec.level === 'channel' ? 'channels' : 'units')}</text>`
    );

    series.forEach((s, si) => {
      const col = s.color || conditionColor(s.condition, si);
      const dash = si === 1 ? ' stroke-dasharray="7 4"' : '';
      const xs = s.curve_x || [];
      const ys = s.curve_y || [];
      if (xs.length < 2) return;
      const d = xs
        .map((x, idx) => `${idx === 0 ? 'M' : 'L'}${xOf(x).toFixed(2)} ${yOf(ys[idx]).toFixed(2)}`)
        .join(' ');
      if (si === 0 && !s.is_zero) {
        parts.push(
          `<path d="${d} L${xOf(1).toFixed(2)} ${yOf(0).toFixed(2)} L${xOf(0).toFixed(2)} ${yOf(0).toFixed(2)} Z" fill="${col}" fill-opacity="0.09"/>`
        );
      }
      parts.push(`<path d="${d}" fill="none" stroke="${col}" stroke-width="2.6"${dash}/>`);
      if (!s.is_zero && s.k80_fraction !== null && s.k80_fraction !== undefined) {
        const kx = xOf(s.k80_fraction);
        parts.push(
          `<circle cx="${kx.toFixed(2)}" cy="${y80.toFixed(2)}" r="4.8" fill="${si === 1 ? THEME.white : col}" stroke="${col}" stroke-width="2">` +
            `<title>${esc(s.label || s.condition)}: ${s.k80} of ${s.n_units} (${(s.k80_fraction * 100).toFixed(1)}%) carry 80% of ‖Δ‖₂²</title></circle>`
        );
      }
    });

    renderFootnote(parts, width, height, footnote);
    parts.push('</svg>');
    return parts.join('');
  }

  /**
   * Horizontal bar ranking of top-K channels or scalar units by squared L2 share.
   */
  function renderChannelRankingPlot(spec) {
    const items = spec.items || [];
    const width = Number(spec.width || 860);
    const rowH = 34;
    const startY = 100;
    const height = Number(spec.height || Math.max(240, startY + items.length * rowH + 46));
    const title = spec.title || 'Top ranked channels by share of ‖Δ‖₂²';
    const subtitle = spec.subtitle || '';
    const footnote =
      spec.footnote ||
      'Ranked on full tensors by share of squared ℓ₂ perturbation energy (exact additive decomposition of ‖Δ‖₂²).';

    const parts = [svgHeader(width, height, title)];
    renderHeaderBlock(parts, width, title, subtitle);

    if (!items.length) {
      parts.push(
        `<text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-size="14" fill="${THEME.muted}">No ranked entries available.</text>`
      );
      renderFootnote(parts, width, height, footnote);
      parts.push('</svg>');
      return parts.join('');
    }

    const barLeft = 148;
    const barW = width - barLeft - 235;
    const maxShare = Math.max(1e-9, ...items.map((x) => Number(x.energy_share || 0)));

    items.forEach((it, idx) => {
      const y = startY + idx * rowH;
      const share = Number(it.energy_share || 0);
      const fillW = Math.max(2, (share / maxShare) * barW);
      parts.push(
        `<text x="${barLeft - 12}" y="${y + 17}" text-anchor="end" font-size="12.5" font-weight="600" fill="${THEME.ink}">${esc(it.label)}</text>` +
          `<rect x="${barLeft}" y="${y + 3}" width="${barW}" height="20" rx="5" fill="${THEME.paper}" stroke="${THEME.line}"/>` +
          `<rect x="${barLeft}" y="${y + 3}" width="${fillW.toFixed(2)}" height="20" rx="5" fill="${THEME.palette[0]}" fill-opacity="${(0.45 + 0.55 * (share / maxShare)).toFixed(2)}">` +
          `<title>${esc(it.label)}: ${(share * 100).toFixed(2)}% of ‖Δ‖₂²</title></rect>` +
          `<text x="${barLeft + barW + 12}" y="${y + 17}" font-family='${THEME.fontMono}' font-size="11.5" fill="${THEME.ink}">${(share * 100).toFixed(1)}% · ${esc(it.detail || '')}</text>`
      );
    });

    renderFootnote(parts, width, height, footnote);
    parts.push('</svg>');
    return parts.join('');
  }

  /**
   * Layer-by-layer ReLU gate switch rate comparison across conditions.
   */
  function renderSwitchRatePlot(spec) {
    const width = Number(spec.width || 860);
    const height = Number(spec.height || 410);
    const sites = spec.sites || [];
    const series = spec.series || [];
    const title = spec.title || 'ReLU / positive-gate switch rates across layers';
    const subtitle =
      spec.subtitle ||
      'Fraction of activation units flipping between inactive (≤ 0) and active (> 0) across passes.';
    const footnote =
      spec.footnote ||
      'Switch rate = turned-on rate + turned-off rate, measured on full activation tensors.';

    const pad = { left: 74, right: 34, top: 110, bottom: 68 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const parts = [svgHeader(width, height, title)];
    renderHeaderBlock(parts, width, title, subtitle);

    // Legend
    let legX = pad.left;
    const legY = 86;
    series.forEach((s, i) => {
      const col = s.color || conditionColor(s.condition, i);
      const lbl = s.label || s.condition;
      parts.push(
        `<rect x="${legX}" y="${legY - 9}" width="14" height="12" rx="3" fill="${col}"/>` +
          `<text x="${legX + 20}" y="${legY + 1}" font-size="12.5" font-weight="600" fill="${THEME.ink}">${esc(lbl)}</text>`
      );
      legX += Math.max(90, lbl.length * 7.6 + 44);
    });

    const maxRate = Math.max(
      0.05,
      ...series.flatMap((s) => (s.values || []).map((v) => Number(v.switch_rate || 0)))
    );
    const lin = niceLinearTicks(0, Math.min(1.0, maxRate * 1.15), 4);
    const yOf = (v) => pad.top + plotH - ((v - lin.min) / (lin.max - lin.min || 1)) * plotH;

    parts.push(
      `<rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" rx="6" fill="${THEME.surface}" stroke="${THEME.line}"/>`
    );
    for (const tv of lin.ticks) {
      const py = yOf(tv);
      parts.push(
        `<line x1="${pad.left}" y1="${py.toFixed(2)}" x2="${pad.left + plotW}" y2="${py.toFixed(2)}" stroke="${THEME.grid}" stroke-dasharray="${tv === 0 ? 'none' : '4 4'}"/>` +
          `<text x="${pad.left - 10}" y="${(py + 4).toFixed(2)}" text-anchor="end" font-family='${THEME.fontMono}' font-size="11.5" fill="${THEME.muted}">${(tv * 100).toFixed(0)}%</text>`
      );
    }
    parts.push(
      `<text x="20" y="${pad.top + plotH / 2}" text-anchor="middle" font-size="12.5" font-weight="600" fill="${THEME.muted}" transform="rotate(-90 20 ${pad.top + plotH / 2})">Gate switch rate</text>`
    );

    const groupW = plotW / Math.max(1, sites.length);
    const nCond = Math.max(1, series.length);
    const barW = Math.min(34, (groupW * 0.68) / nCond);

    sites.forEach((site, si) => {
      const cx = pad.left + (si + 0.5) * groupW;
      const totalBarW = nCond * barW + (nCond - 1) * 4;
      series.forEach((s, ci) => {
        const entry = (s.values || [])[si] || { switch_rate: 0, turned_on_rate: 0, turned_off_rate: 0 };
        const rate = Number(entry.switch_rate || 0);
        const col = s.color || conditionColor(s.condition, ci);
        const bx = cx - totalBarW / 2 + ci * (barW + 4);
        const by = yOf(rate);
        const bh = Math.max(0, pad.top + plotH - by);
        parts.push(
          `<rect x="${bx.toFixed(2)}" y="${by.toFixed(2)}" width="${barW.toFixed(2)}" height="${bh.toFixed(2)}" rx="4" fill="${col}">` +
            `<title>${esc(s.label || s.condition)} · ${esc(site.label)}: ${(rate * 100).toFixed(2)}% (on ${(entry.turned_on_rate * 100).toFixed(2)}%, off ${(entry.turned_off_rate * 100).toFixed(2)}%)</title></rect>` +
            `<text x="${(bx + barW / 2).toFixed(2)}" y="${Math.max(pad.top + 12, by - 5).toFixed(2)}" text-anchor="middle" font-family='${THEME.fontMono}' font-size="10.5" fill="${THEME.ink}">${(rate * 100).toFixed(1)}%</text>`
        );
      });
      parts.push(
        `<text x="${cx.toFixed(2)}" y="${pad.top + plotH + 22}" text-anchor="middle" font-size="12.5" font-weight="600" fill="${THEME.ink}">${esc(shorten(site.label || site.site_id, 13))}</text>`
      );
    });

    renderFootnote(parts, width, height, footnote);
    parts.push('</svg>');
    return parts.join('');
  }

  /**
   * Side-by-side full-resolution [H, W] spatial difference heatmaps with shared color scale.
   */
  function renderSpatialMapPlot(spec) {
    const panels = spec.panels || [];
    const width = Number(spec.width || 860);
    const height = Number(spec.height || 390);
    const title = spec.title || 'Spatial perturbation difference map';
    const subtitle = spec.subtitle || 'Shared color scale across conditions on full-resolution feature coordinates.';
    const footnote = spec.footnote || 'Black outline marks the peak spatial position in each panel.';

    const parts = [svgHeader(width, height, title)];
    renderHeaderBlock(parts, width, title, subtitle);

    if (!panels.length) {
      parts.push(`<text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-size="14" fill="${THEME.muted}">No spatial map available.</text></svg>`);
      return parts.join('');
    }

    const allVals = panels.flatMap((p) => (p.grid || []).flat());
    const maxV = Math.max(1e-12, ...allVals);
    const startRgb = [255, 241, 232];
    const endRgb = [206, 53, 19];

    const n = panels.length;
    const gap = 36;
    const topY = 98;
    const availW = width - 64 - gap * (n - 1);
    const mapSize = Math.min(220, availW / n, height - topY - 76);
    const totalW = n * mapSize + (n - 1) * gap;
    const startX = (width - totalW) / 2;

    panels.forEach((panel, pi) => {
      const grid = panel.grid || [];
      const rows = grid.length;
      const cols = rows ? grid[0].length : 0;
      const ox = startX + pi * (mapSize + gap);
      const oy = topY + 20;
      const cw = mapSize / Math.max(1, cols);
      const ch = mapSize / Math.max(1, rows);

      parts.push(
        `<text x="${(ox + mapSize / 2).toFixed(1)}" y="${topY + 8}" text-anchor="middle" font-size="13.5" font-weight="700" fill="${THEME.ink}">${esc(panel.label)}</text>` +
          `<rect x="${ox.toFixed(1)}" y="${oy.toFixed(1)}" width="${mapSize.toFixed(1)}" height="${mapSize.toFixed(1)}" rx="5" fill="${THEME.white}" stroke="${THEME.line}"/>`
      );
      let peakR = 0, peakC = 0, peakV = -1;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const val = Number(grid[r][c] || 0);
          if (val > peakV) { peakV = val; peakR = r; peakC = c; }
          const t = Math.max(0, Math.min(1, val / maxV));
          const rgb = startRgb.map((a, k) => Math.round(a + (endRgb[k] - a) * t)).join(',');
          parts.push(
            `<rect x="${(ox + c * cw + 0.5).toFixed(2)}" y="${(oy + r * ch + 0.5).toFixed(2)}" width="${Math.max(1, cw - 1).toFixed(2)}" height="${Math.max(1, ch - 1).toFixed(2)}" fill="rgb(${rgb})">` +
              `<title>${esc(panel.label)} [${r + 1},${c + 1}]: ${val.toFixed(4)}</title></rect>`
          );
        }
      }
      if (rows && cols) {
        parts.push(
          `<rect x="${(ox + peakC * cw + 1.5).toFixed(2)}" y="${(oy + peakR * ch + 1.5).toFixed(2)}" width="${Math.max(1, cw - 3).toFixed(2)}" height="${Math.max(1, ch - 3).toFixed(2)}" fill="none" stroke="${THEME.ink}" stroke-width="2"/>`
        );
      }
      parts.push(
        `<text x="${(ox + mapSize / 2).toFixed(1)}" y="${(oy + mapSize + 18).toFixed(1)}" text-anchor="middle" font-family='${THEME.fontMono}' font-size="11" fill="${THEME.muted}">peak [${peakR + 1},${peakC + 1}] = ${peakV.toFixed(3)}</text>`
      );
    });

    renderFootnote(parts, width, height, footnote);
    parts.push('</svg>');
    return parts.join('');
  }

  /**
   * Graph-cut flow conservation chart: total cut sum vs target logit delta (and branch split).
   */
  function renderCutConservationPlot(spec) {
    const cuts = spec.cuts || [];
    const width = Number(spec.width || 860);
    const height = Number(spec.height || 390);
    const targetDelta = Number(spec.logit_delta || 0);
    const title = spec.title || 'Graph-cut attribution conservation check';
    const subtitle =
      spec.subtitle ||
      `Target logit change Δz = ${targetDelta >= 0 ? '+' : ''}${targetDelta.toFixed(4)} · max |error| = ${Number(spec.max_abs_error || 0).toExponential(1)}`;
    const footnote =
      spec.footnote ||
      'Every bar sums signed edge contributions crossing a complete s-t cut; dashed line marks exact measured Δz.';

    const pad = { left: 74, right: 34, top: 96, bottom: 72 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const parts = [svgHeader(width, height, title)];
    renderHeaderBlock(parts, width, title, subtitle);

    const vals = [0, targetDelta, ...cuts.map((c) => Number(c.sum_contribution || 0))];
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const lin = niceLinearTicks(lo, hi || 1, 4);
    const yOf = (v) => pad.top + plotH - ((v - lin.min) / (lin.max - lin.min || 1)) * plotH;

    parts.push(
      `<rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" rx="6" fill="${THEME.surface}" stroke="${THEME.line}"/>`
    );
    for (const tv of lin.ticks) {
      const py = yOf(tv);
      parts.push(
        `<line x1="${pad.left}" y1="${py.toFixed(2)}" x2="${pad.left + plotW}" y2="${py.toFixed(2)}" stroke="${THEME.grid}" stroke-dasharray="${tv === 0 ? 'none' : '4 4'}"/>` +
          `<text x="${pad.left - 10}" y="${(py + 4).toFixed(2)}" text-anchor="end" font-family='${THEME.fontMono}' font-size="11.5" fill="${THEME.muted}">${esc(fmtNum(tv, 3))}</text>`
      );
    }

    const yZero = yOf(0);
    const yTarget = yOf(targetDelta);
    const stepW = plotW / Math.max(1, cuts.length);
    const barW = Math.min(34, stepW * 0.62);

    cuts.forEach((c, idx) => {
      const cx = pad.left + (idx + 0.5) * stepW;
      const v = Number(c.sum_contribution || 0);
      const yv = yOf(v);
      const top = Math.min(yv, yZero);
      const bh = Math.max(2, Math.abs(yv - yZero));
      const col = c.n_edges > 1 ? THEME.palette[2] : THEME.palette[0];
      parts.push(
        `<rect x="${(cx - barW / 2).toFixed(2)}" y="${top.toFixed(2)}" width="${barW.toFixed(2)}" height="${bh.toFixed(2)}" rx="4" fill="${col}" fill-opacity="0.78">` +
          `<title>Cut ${c.cut_index + 1} (${esc(c.prefix_last_node)}, ${c.n_edges} edge(s)): sum=${v.toFixed(6)}, err=${Number(c.abs_error).toExponential(2)}</title></rect>` +
          `<text x="${cx.toFixed(2)}" y="${pad.top + plotH + 20}" text-anchor="middle" font-size="11" font-weight="600" fill="${THEME.ink}">${esc(shorten(c.prefix_last_node, 10))}</text>` +
          `<text x="${cx.toFixed(2)}" y="${pad.top + plotH + 36}" text-anchor="middle" font-family='${THEME.fontMono}' font-size="10" fill="${THEME.muted}">${c.n_edges}e</text>`
      );
    });

    // Exact target logit delta reference line
    parts.push(
      `<line x1="${pad.left}" y1="${yTarget.toFixed(2)}" x2="${pad.left + plotW}" y2="${yTarget.toFixed(2)}" stroke="${THEME.ink}" stroke-width="1.8" stroke-dasharray="6 4"/>` +
        `<text x="${pad.left + plotW - 6}" y="${(yTarget - 6).toFixed(2)}" text-anchor="end" font-family='${THEME.fontMono}' font-size="11" font-weight="600" fill="${THEME.ink}">Δz = ${targetDelta >= 0 ? '+' : ''}${targetDelta.toFixed(4)}</text>`
    );

    renderFootnote(parts, width, height, footnote);
    parts.push('</svg>');
    return parts.join('');
  }

  /**
   * Dispatch any typed figure specification to its vector SVG renderer.
   */
  function renderFigure(spec) {
    const kind = spec.kind || 'layers';
    if (kind === 'layers') return renderLayerPlot(spec);
    if (kind === 'paired_diff') return renderPairedDiffPlot(spec);
    if (kind === 'outcomes') return renderOutcomePlot(spec);
    if (kind === 'single_pair') return renderSinglePairFigure(spec);
    if (kind === 'concentration') return renderConcentrationPlot(spec);
    if (kind === 'channel_ranking') return renderChannelRankingPlot(spec);
    if (kind === 'switch_rates') return renderSwitchRatePlot(spec);
    if (kind === 'spatial_map') return renderSpatialMapPlot(spec);
    if (kind === 'cut_conservation') return renderCutConservationPlot(spec);
    throw new Error('Unknown figure kind: ' + kind);
  }

  /**
   * Build a self-contained offline interactive HTML study report using this shared renderer.
   */
  function buildOfflineStudyHtml(bundle, chartsSource) {
    const title = bundle.title || `${bundle.model_name || 'LayerScope'} · Research Study Report`;
    const safeJson = JSON.stringify(bundle).replaceAll('</', '<\\/');
    const safeCharts = String(chartsSource || '').replaceAll('</script>', '<\\/script>');

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{--paper:#faf8f3;--surface:#fffefa;--ink:#28241e;--muted:#706a60;--line:#ded9cd;--accent:#cb4819;--red:#e33e25;--blue:#285ddb;--serif:Fraunces,Georgia,serif;--sans:"DM Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;--mono:"DM Mono",ui-monospace,Menlo,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.55 var(--sans);-webkit-font-smoothing:antialiased}
.wrap{max-width:1160px;margin:0 auto;padding:28px 24px 64px}
header{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:16px;padding-bottom:20px;border-bottom:1px solid var(--line)}
h1{margin:0;font:400 clamp(28px,3.2vw,42px)/1.14 var(--serif);letter-spacing:-0.04em}
h1 em{color:var(--accent);font-style:normal}
h2{margin:0 0 10px;font:400 22px/1.2 var(--serif);letter-spacing:-0.03em}
.sub{color:var(--muted);margin-top:6px;font-size:14.5px}
.badge{font:12px var(--mono);color:var(--muted);background:#f1ece1;border:1px solid var(--line);border-radius:999px;padding:4px 11px}
.toolbar{display:flex;flex-wrap:wrap;gap:14px;align-items:end;background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px 18px;margin:22px 0}
.ctrl{display:flex;flex-direction:column;gap:5px;min-width:130px}
.ctrl label{font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
select,button{font:600 13.5px var(--sans);color:var(--ink);background:var(--surface);border:1px solid #d5cdc0;border-radius:8px;padding:7px 11px;cursor:pointer}
select:hover,button:hover{background:#f4ecdf}
.seg{display:inline-flex;background:#f1eee6;border-radius:8px;padding:3px;gap:2px}
.seg button{border:0;background:none;padding:5px 12px;border-radius:6px;color:var(--muted)}
.seg button[aria-pressed=true]{background:#fff;color:var(--ink);box-shadow:0 1px 3px #3e2e1320}
.grid{display:grid;grid-template-columns:1fr;gap:22px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:20px 22px;box-shadow:0 3px 12px #5f401007}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px}
.svg-host{position:relative;overflow-x:auto}
.svg-host svg{width:100%;height:auto;display:block}
.table-wrap{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:13.5px}
th,td{padding:9px 12px;border-bottom:1px solid var(--line);text-align:right}
th:first-child,td:first-child{text-align:left;font-weight:600}
th{color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.03em}
td.mono{font-family:var(--mono)}
.kpi-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:0 0 20px}
.kpi{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:13px 16px}
.kpi .k{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.kpi .v{font:400 26px/1.2 var(--serif);margin-top:4px;color:var(--ink)}
.kpi .s{font:12px var(--mono);color:var(--muted);margin-top:4px}
details summary{cursor:pointer;font-weight:700;color:var(--muted);font-size:13.5px}
pre{background:#f5f1e7;border:1px solid var(--line);border-radius:10px;padding:14px;overflow:auto;font:12px/1.5 var(--mono);max-height:360px}
#ls-tip{position:fixed;pointer-events:none;z-index:99;background:var(--ink);color:#fff;padding:7px 10px;border-radius:8px;font:12px/1.4 var(--mono);box-shadow:0 6px 18px #00000030;display:none}
footer{margin-top:34px;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);font-size:13px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px}
</style>
</head>
<body>
<div class="wrap">
<header>
  <div>
    <h1>LayerScope <em>Study Report</em></h1>
    <div class="sub" id="subtitle"></div>
  </div>
  <span class="badge" id="metaBadge"></span>
</header>

<section class="toolbar" aria-label="Figure controls">
  <div class="ctrl">
    <label for="metricSel">Metric</label>
    <div class="seg" id="metricSel">
      <button data-metric="linf" aria-pressed="true">ℓ∞</button>
      <button data-metric="l2" aria-pressed="false">ℓ₂</button>
      <button data-metric="rms" aria-pressed="false">RMS</button>
    </div>
  </div>
  <div class="ctrl">
    <label for="scaleSel">Scale</label>
    <div class="seg" id="scaleSel">
      <button data-scale="linear" aria-pressed="true">Linear</button>
      <button data-scale="log" aria-pressed="false">Log</button>
    </div>
  </div>
  <div class="ctrl">
    <label for="stratumSel">Outcome stratum</label>
    <select id="stratumSel"></select>
  </div>
  <div class="ctrl">
    <label for="condASel">Condition A</label>
    <select id="condASel"></select>
  </div>
  <div class="ctrl">
    <label for="condBSel">Condition B</label>
    <select id="condBSel"></select>
  </div>
</section>

<div class="kpi-row" id="kpis"></div>

<div class="grid">
  <section class="card">
    <div class="card-head">
      <h2>Layer-wise distributions</h2>
      <button id="dlLayers">Download SVG</button>
    </div>
    <div class="svg-host" id="layersHost"></div>
  </section>

  <section class="card" id="diffCard">
    <div class="card-head">
      <h2>Paired within-image differences</h2>
      <button id="dlDiff">Download SVG</button>
    </div>
    <div class="svg-host" id="diffHost"></div>
  </section>

  <section class="card">
    <div class="card-head">
      <h2>Paired summary table</h2>
    </div>
    <div class="table-wrap" id="tableHost"></div>
  </section>

  <section class="card" id="outcomesCard">
    <div class="card-head">
      <h2>Prediction outcomes</h2>
      <button id="dlOutcomes">Download SVG</button>
    </div>
    <div class="svg-host" id="outcomesHost"></div>
  </section>

  <section class="card">
    <details>
      <summary>Run manifest &amp; reproducibility metadata</summary>
      <pre id="manifestPre"></pre>
    </details>
  </section>
</div>

<footer>
  <span>Generated offline by LayerScope · Shared web rendering module (no external network requests)</span>
  <span id="footerInfo"></span>
</footer>
</div>
<div id="ls-tip"></div>

<script>
${safeCharts}
</script>
<script>
(function(){
  const BUNDLE = ${safeJson};
  const C = window.LayerScopeCharts;
  const state = {
    metric: BUNDLE.default_metric || 'linf',
    scale: BUNDLE.default_scale || 'linear',
    stratum: 'all',
    condA: (BUNDLE.default_pair && BUNDLE.default_pair[0]) || BUNDLE.conditions[0],
    condB: (BUNDLE.default_pair && BUNDLE.default_pair[1]) || BUNDLE.conditions[Math.min(1, BUNDLE.conditions.length - 1)]
  };

  document.getElementById('subtitle').textContent = BUNDLE.subtitle || (BUNDLE.model_name + ' · ' + BUNDLE.sample_count + ' paired samples');
  document.getElementById('metaBadge').textContent = (BUNDLE.label_policy || 'unlabeled') + ' · ' + (BUNDLE.input_space || 'input') + ' space';
  document.getElementById('manifestPre').textContent = JSON.stringify(BUNDLE.manifest || {}, null, 2);
  document.getElementById('footerInfo').textContent = BUNDLE.created_at ? ('Saved ' + BUNDLE.created_at) : '';

  const stratumSel = document.getElementById('stratumSel');
  for (const st of BUNDLE.strata || [{key:'all', label:'All paired samples'}]) {
    const opt = document.createElement('option');
    opt.value = st.key;
    opt.textContent = st.label;
    stratumSel.appendChild(opt);
  }
  const condASel = document.getElementById('condASel');
  const condBSel = document.getElementById('condBSel');
  for (const c of BUNDLE.conditions || []) {
    const oa = document.createElement('option'); oa.value = c; oa.textContent = c; condASel.appendChild(oa);
    const ob = document.createElement('option'); ob.value = c; ob.textContent = c; condBSel.appendChild(ob);
  }
  condASel.value = state.condA;
  condBSel.value = state.condB;
  if ((BUNDLE.conditions || []).length < 2) {
    condBSel.disabled = true;
  }

  let latestSvgs = { layers: '', diff: '', outcomes: '' };

  function downloadSvg(filename, svg) {
    if (!svg) return;
    const blob = new Blob([svg], {type: 'image/svg+xml;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  function findPairComparisons() {
    const key = state.metric + '|' + state.stratum + '|' + state.condA + '|' + state.condB;
    if (BUNDLE.paired_tables && BUNDLE.paired_tables[key]) return BUNDLE.paired_tables[key];
    const revKey = state.metric + '|' + state.stratum + '|' + state.condB + '|' + state.condA;
    if (BUNDLE.paired_tables && BUNDLE.paired_tables[revKey]) {
      return BUNDLE.paired_tables[revKey].map((p) => ({
        site_id: p.site_id,
        label: p.label,
        n_pairs: p.n_pairs,
        median_a: p.median_b, q25_a: p.q25_b, q75_a: p.q75_b,
        median_b: p.median_a, q25_b: p.q25_a, q75_b: p.q75_a,
        n_a_greater_b: p.n_b_greater_a,
        n_equal: p.n_equal,
        n_b_greater_a: p.n_a_greater_b,
        diff_median: -p.diff_median,
        diff_q25: -p.diff_q75,
        diff_q75: -p.diff_q25,
        diff_ci: p.diff_ci ? { low: -p.diff_ci.high, high: -p.diff_ci.low, level: p.diff_ci.level, n_bootstrap: p.diff_ci.n_bootstrap } : null
      }));
    }
    return null;
  }

  function renderAll() {
    document.querySelectorAll('#metricSel button').forEach(b => b.setAttribute('aria-pressed', b.dataset.metric === state.metric));
    document.querySelectorAll('#scaleSel button').forEach(b => b.setAttribute('aria-pressed', b.dataset.scale === state.scale));

    const distKey = state.metric + '|' + state.stratum;
    const dists = (BUNDLE.distributions && BUNDLE.distributions[distKey]) || {};
    const sites = BUNDLE.sites || [];
    const activeConds = state.condA === state.condB ? [state.condA] : [state.condA, state.condB];
    const pairRows = state.condA !== state.condB ? findPairComparisons() : null;

    const layerSeries = activeConds.map((cond) => ({
      condition: cond,
      label: cond,
      points: sites.map((s) => (dists[cond] && dists[cond][s.site_id]) || { median: 0, q25: 0, q75: 0, n: 0 })
    }));

    const pairedCounts = pairRows ? pairRows.map(p => p.n_a_greater_b + '/' + p.n_pairs) : null;
    const layerSpec = {
      kind: 'layers',
      metric: state.metric,
      scale: state.scale,
      title: 'Layer-wise ' + (state.metric === 'linf' ? 'ℓ∞' : state.metric === 'l2' ? 'ℓ₂' : 'RMS') + ' distance across ' + activeConds.join(' vs. '),
      subtitle: (BUNDLE.model_name || 'Model') + ' · stratum: ' + stratumSel.selectedOptions[0].textContent,
      sites: sites,
      series: layerSeries,
      paired_counts: pairedCounts
    };
    latestSvgs.layers = C.renderLayerPlot(layerSpec);
    document.getElementById('layersHost').innerHTML = latestSvgs.layers;

    const diffCard = document.getElementById('diffCard');
    if (pairRows && pairRows.length) {
      diffCard.hidden = false;
      latestSvgs.diff = C.renderPairedDiffPlot({
        kind: 'paired_diff',
        metric: state.metric,
        condition_a: state.condA,
        condition_b: state.condB,
        points: pairRows
      });
      document.getElementById('diffHost').innerHTML = latestSvgs.diff;
    } else {
      diffCard.hidden = true;
      latestSvgs.diff = '';
    }

    // KPIs
    const kpiHost = document.getElementById('kpis');
    const kpis = [];
    const nShown = pairRows ? pairRows[0].n_pairs : (layerSeries[0]?.points[0]?.n || BUNDLE.sample_count);
    kpis.push({ k: 'Paired samples', v: String(nShown), s: stratumSel.selectedOptions[0].textContent });
    if (pairRows && pairRows.length) {
      const last = pairRows[pairRows.length - 1];
      kpis.push({
        k: 'Final site paired diff (' + last.label + ')',
        v: (last.diff_median >= 0 ? '+' : '') + last.diff_median.toFixed(3),
        s: 'IQR [' + last.diff_q25.toFixed(3) + ', ' + last.diff_q75.toFixed(3) + '] · ' + last.n_a_greater_b + '/' + last.n_pairs + ' larger'
      });
    }
    const ratios = (BUNDLE.ratios && BUNDLE.ratios[state.condA] && BUNDLE.ratios[state.condA][state.metric]) || null;
    if (ratios) {
      kpis.push({
        k: 'Median ratio (' + state.condA + ')',
        v: ratios.median !== null ? ratios.median.toFixed(2) + '×' : '-',
        s: ratios.last_site + ' / ' + ratios.first_site + ' · excluded: ' + ratios.n_excluded
      });
    }
    kpiHost.innerHTML = kpis.map(x => '<div class="kpi"><div class="k">' + x.k + '</div><div class="v">' + x.v + '</div><div class="s">' + x.s + '</div></div>').join('');

    // Table
    const tableHost = document.getElementById('tableHost');
    if (pairRows && pairRows.length) {
      const mSym = state.metric === 'linf' ? 'ℓ∞' : state.metric === 'l2' ? 'ℓ₂' : 'RMS';
      tableHost.innerHTML = '<table><thead><tr><th>Site</th><th>Median ' + state.condA + ' ' + mSym + ' (IQR)</th><th>Median ' + state.condB + ' ' + mSym + ' (IQR)</th><th>' + state.condA + ' &gt; ' + state.condB + '</th><th>Median paired diff</th></tr></thead><tbody>' +
        pairRows.map(p =>
          '<tr><td>' + p.label + '</td>' +
          '<td class="mono">' + p.median_a.toFixed(3) + ' (' + p.q25_a.toFixed(3) + '–' + p.q75_a.toFixed(3) + ')</td>' +
          '<td class="mono">' + p.median_b.toFixed(3) + ' (' + p.q25_b.toFixed(3) + '–' + p.q75_b.toFixed(3) + ')</td>' +
          '<td class="mono">' + p.n_a_greater_b + ' / ' + p.n_pairs + '</td>' +
          '<td class="mono">' + p.diff_median.toFixed(3) + '</td></tr>'
        ).join('') + '</tbody></table>';
    } else {
      tableHost.innerHTML = '<p style="color:var(--muted)">Select two distinct conditions to view paired differences.</p>';
    }

    // Outcomes
    const outcomesCard = document.getElementById('outcomesCard');
    if (BUNDLE.outcomes && BUNDLE.outcomes.length) {
      outcomesCard.hidden = false;
      latestSvgs.outcomes = C.renderOutcomePlot({ kind: 'outcomes', outcomes: BUNDLE.outcomes });
      document.getElementById('outcomesHost').innerHTML = latestSvgs.outcomes;
    } else {
      outcomesCard.hidden = true;
    }
  }

  document.getElementById('metricSel').onclick = (e) => {
    if (!e.target.dataset.metric) return;
    state.metric = e.target.dataset.metric;
    renderAll();
  };
  document.getElementById('scaleSel').onclick = (e) => {
    if (!e.target.dataset.scale) return;
    state.scale = e.target.dataset.scale;
    renderAll();
  };
  stratumSel.onchange = () => { state.stratum = stratumSel.value; renderAll(); };
  condASel.onchange = () => { state.condA = condASel.value; renderAll(); };
  condBSel.onchange = () => { state.condB = condBSel.value; renderAll(); };
  document.getElementById('dlLayers').onclick = () => downloadSvg('layerscope-layers-' + state.metric + '.svg', latestSvgs.layers);
  document.getElementById('dlDiff').onclick = () => downloadSvg('layerscope-paired-diff-' + state.metric + '.svg', latestSvgs.diff);
  document.getElementById('dlOutcomes').onclick = () => downloadSvg('layerscope-outcomes.svg', latestSvgs.outcomes);

  // Interactive tooltip on hover
  const tip = document.getElementById('ls-tip');
  document.addEventListener('pointermove', (e) => {
    const pt = e.target.closest && e.target.closest('.ls-point');
    if (!pt) { tip.style.display = 'none'; return; }
    const lines = [];
    if (pt.dataset.condition) lines.push(pt.dataset.condition + ' · ' + pt.dataset.site);
    else lines.push(pt.dataset.site);
    lines.push('median: ' + pt.dataset.median);
    lines.push('IQR: ' + pt.dataset.q25 + ' – ' + pt.dataset.q75);
    if (pt.dataset.gt) lines.push('A > B: ' + pt.dataset.gt);
    tip.textContent = lines.join('\\n');
    tip.style.whiteSpace = 'pre';
    tip.style.left = (e.clientX + 14) + 'px';
    tip.style.top = (e.clientY + 14) + 'px';
    tip.style.display = 'block';
  });

  renderAll();
})();
</script>
</body>
</html>`;
  }

  return {
    THEME,
    renderLayerPlot,
    renderPairedDiffPlot,
    renderOutcomePlot,
    renderSinglePairFigure,
    renderConcentrationPlot,
    renderChannelRankingPlot,
    renderSwitchRatePlot,
    renderSpatialMapPlot,
    renderCutConservationPlot,
    renderFigure,
    buildOfflineStudyHtml,
  };
});
