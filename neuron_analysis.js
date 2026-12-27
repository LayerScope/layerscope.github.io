/* Live Milestone 4 neuron concentration, channel/unit ranking, ReLU switch-rate, and spatial map panel. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.NeuronAnalysisEngine = api.engine;
    root.NeuronAnalysis = api.panel;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LAYER_META = [
    { name: 'Conv 1', shape: [8, 8, 8], relu: true },
    { name: 'Conv 2', shape: [8, 8, 12], relu: true },
    { name: 'Max pool', shape: [4, 4, 12], relu: true },
    { name: 'Conv 3', shape: [4, 4, 16], relu: true },
    { name: 'Dense', shape: [1, 1, 64], relu: true },
    { name: 'Logits', shape: [1, 1, 10], relu: false },
  ];

  function computeConcentration(energies, maxPoints = 65) {
    const n = energies.length;
    let total = 0;
    for (let i = 0; i < n; i++) total += energies[i];
    if (total <= 0) {
      return {
        n_units: n,
        is_zero: true,
        top1_share: null,
        top5_share: null,
        top10pct_share: null,
        k50: null,
        k80: null,
        k80_fraction: null,
        effective_units: null,
        effective_fraction: null,
        gini: null,
        curve_x: [0, 1],
        curve_y: [0, 0],
      };
    }
    const desc = Array.from(energies).sort((x, y) => y - x);
    const cum = new Float64Array(n);
    let acc = 0;
    let sumSqP = 0;
    let giniNum = 0;
    for (let i = 0; i < n; i++) {
      const p = desc[i] / total;
      acc += desc[i];
      cum[i] = acc / total;
      sumSqP += p * p;
      // Ascending index (n - i) gives exact discrete Gini
      const rankAsc = n - i;
      giniNum += (2 * rankAsc - n - 1) * desc[i];
    }
    cum[n - 1] = 1.0;

    const kFor = (t) => {
      for (let i = 0; i < n; i++) if (cum[i] >= t - 1e-12) return i + 1;
      return n;
    };
    const k50 = kFor(0.5);
    const k80 = kFor(0.8);
    const eff = Math.max(1, Math.min(n, 1 / sumSqP));
    const gini = Math.max(0, Math.min(1, giniNum / (n * total)));

    const curve_x = [0];
    const curve_y = [0];
    if (n <= maxPoints) {
      for (let k = 1; k <= n; k++) {
        curve_x.push(k / n);
        curve_y.push(cum[k - 1]);
      }
    } else {
      const ks = new Set([1, n]);
      for (let i = 0; i < maxPoints; i++) {
        ks.add(Math.max(1, Math.min(n, Math.round(1 + (i * (n - 1)) / (maxPoints - 1)))));
      }
      for (const k of Array.from(ks).sort((x, y) => x - y)) {
        curve_x.push(k / n);
        curve_y.push(cum[k - 1]);
      }
    }

    return {
      n_units: n,
      is_zero: false,
      top1_share: cum[0],
      top5_share: cum[Math.min(5, n) - 1],
      top10pct_share: cum[Math.max(1, Math.ceil(0.1 * n)) - 1],
      k50,
      k80,
      k80_fraction: k80 / n,
      effective_units: eff,
      effective_fraction: eff / n,
      gini,
      curve_x,
      curve_y,
    };
  }

  function computeSwitchRates(clean, pert) {
    const n = clean.length;
    let on = 0, off = 0, stayedOn = 0, stayedOff = 0;
    let minV = Infinity;
    for (let i = 0; i < n; i++) {
      const a = clean[i], b = pert[i];
      if (a < minV) minV = a;
      if (b < minV) minV = b;
      const cOn = a > 0, pOn = b > 0;
      if (!cOn && pOn) on++;
      else if (cOn && !pOn) off++;
      else if (cOn && pOn) stayedOn++;
      else stayedOff++;
    }
    return {
      n_units: n,
      is_nonnegative: minV >= 0,
      switch_rate: (on + off) / n,
      turned_on_rate: on / n,
      turned_off_rate: off / n,
      stayed_on_rate: stayedOn / n,
      stayed_off_rate: stayedOff / n,
    };
  }

  function analyzeLayerActivations(clean, pert, layerIdx) {
    const meta = LAYER_META[layerIdx];
    const [h, w, c] = meta.shape;
    const n = clean.length;
    const sq = new Float64Array(n);
    const abs = new Float64Array(n);
    let totalSq = 0;
    for (let i = 0; i < n; i++) {
      const d = pert[i] - clean[i];
      abs[i] = Math.abs(d);
      sq[i] = d * d;
      totalSq += sq[i];
    }

    const unitConc = computeConcentration(sq);
    const switchRates = computeSwitchRates(clean, pert);

    // Channel ranking for conv layers (H*W > 1), unit ranking for dense/logits
    let rankingItems = [];
    if (h * w > 1) {
      const chSq = new Float64Array(c);
      const chSw = new Float64Array(c);
      for (let pos = 0; pos < h * w; pos++) {
        for (let ch = 0; ch < c; ch++) {
          const i = pos * c + ch;
          chSq[ch] += sq[i];
          if ((clean[i] > 0) !== (pert[i] > 0)) chSw[ch] += 1;
        }
      }
      rankingItems = Array.from({ length: c }, (_, ch) => ({
        index: ch,
        label: 'Channel ' + (ch + 1),
        energy_share: totalSq > 0 ? chSq[ch] / totalSq : 0,
        l2: Math.sqrt(chSq[ch]),
        switch_rate: chSw[ch] / (h * w),
        detail: `ℓ₂ ${Math.sqrt(chSq[ch]).toFixed(2)} · sw ${((chSw[ch] / (h * w)) * 100).toFixed(1)}%`,
      })).sort((x, y) => y.energy_share - x.energy_share);
    } else {
      rankingItems = Array.from({ length: n }, (_, u) => ({
        index: u,
        label: layerIdx === 5 ? 'Class ' + u : 'Unit ' + (u + 1),
        energy_share: totalSq > 0 ? sq[u] / totalSq : 0,
        l2: abs[u],
        switch_rate: (clean[u] > 0) !== (pert[u] > 0) ? 1 : 0,
        detail: `|Δ| ${abs[u].toFixed(2)}` + (meta.relu ? ` · ${(clean[u] > 0) !== (pert[u] > 0) ? 'switched' : 'same gate'}` : ''),
      })).sort((x, y) => y.energy_share - x.energy_share);
    }

    // Spatial [H, W] full-tensor L2 map for conv layers
    let spatialL2 = null;
    if (h * w > 1) {
      spatialL2 = [];
      for (let r = 0; r < h; r++) {
        const row = [];
        for (let col = 0; col < w; col++) {
          let sumSq = 0;
          const base = (r * w + col) * c;
          for (let ch = 0; ch < c; ch++) sumSq += sq[base + ch];
          row.push(Math.sqrt(sumSq));
        }
        spatialL2.push(row);
      }
    }

    return {
      meta,
      unitConcentration: unitConc,
      switchRates,
      rankingItems,
      spatialL2,
    };
  }

  // -------------------------------------------------------------------------
  // Browser panel controller rendered inside /neurons/ (#nAnalysisSection)
  // -------------------------------------------------------------------------

  let selectedLayer = 4; // Default to Dense (64 units) for immediate concentration insight
  let initialized = false;
  let lastSvgs = { conc: '', rank: '', sw: '', spatial: '' };

  function dlSvg(name, svg) {
    if (!svg) return;
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  function bindOnce() {
    if (initialized) return;
    initialized = true;
    const selEl = document.getElementById('naLayer');
    if (!selEl) return;
    selEl.innerHTML = LAYER_META.map(
      (m, i) => `<option value="${i}" ${i === selectedLayer ? 'selected' : ''}>${m.name} (${m.shape[0] * m.shape[1] * m.shape[2]} units)</option>`
    ).join('');
    selEl.onchange = (e) => {
      selectedLayer = Number(e.target.value);
      refresh();
    };
    document.getElementById('naDlConc').onclick = () => dlSvg('layerscope-concentration.svg', lastSvgs.conc);
    document.getElementById('naDlRank').onclick = () => dlSvg('layerscope-ranking.svg', lastSvgs.rank);
    document.getElementById('naDlSwitch').onclick = () => dlSvg('layerscope-switch-rates.svg', lastSvgs.sw);
    document.getElementById('naDlSpatial').onclick = () => dlSvg('layerscope-spatial-map.svg', lastSvgs.spatial);
  }

  function refresh() {
    const section = document.getElementById('nAnalysisSection');
    if (!section || typeof a === 'undefined' || !a || !b || typeof LayerScopeCharts === 'undefined') return;
    bindOnce();

    const activeLabel = kind === 'random' ? 'random' : kind;
    const controlKind = kind === 'random' ? 'pgd' : 'random';
    const controlNet = forward(perturb(s, eps, controlKind));

    const activeRes = analyzeLayerActivations(a.acts[selectedLayer], b.acts[selectedLayer], selectedLayer);
    const ctrlRes = analyzeLayerActivations(a.acts[selectedLayer], controlNet.acts[selectedLayer], selectedLayer);

    // KPI summary row
    const uc = activeRes.unitConcentration;
    const sw = activeRes.switchRates;
    const kpiHtml = [
      {
        k: 'Units for 80% of ‖Δ‖₂² (k80)',
        v: uc.is_zero ? '-' : `${uc.k80} / ${uc.n_units}`,
        s: uc.is_zero ? 'Zero difference' : `${(uc.k80_fraction * 100).toFixed(1)}% of units · ${controlKind}: ${ctrlRes.unitConcentration.k80 ?? '-'}/${uc.n_units}`,
      },
      {
        k: 'Effective units (N_eff)',
        v: uc.is_zero ? '-' : `${uc.effective_units.toFixed(1)} / ${uc.n_units}`,
        s: uc.is_zero ? 'Zero difference' : `${(uc.effective_fraction * 100).toFixed(1)}% active · Gini ${uc.gini.toFixed(2)}`,
      },
      {
        k: 'Top-10% unit share',
        v: uc.is_zero ? '-' : `${(uc.top10pct_share * 100).toFixed(1)}%`,
        s: uc.is_zero ? 'Zero difference' : `Top-1 unit: ${(uc.top1_share * 100).toFixed(1)}%`,
      },
      {
        k: 'Gate switch rate (0 ↔ >0)',
        v: `${(sw.switch_rate * 100).toFixed(1)}%`,
        s: `On ${(sw.turned_on_rate * 100).toFixed(1)}% · Off ${(sw.turned_off_rate * 100).toFixed(1)}% · ${controlKind}: ${(ctrlRes.switchRates.switch_rate * 100).toFixed(1)}%`,
      },
    ]
      .map((x) => `<div class="cmp-kpi"><div class="k">${x.k}</div><div class="v">${x.v}</div><div class="s">${x.s}</div></div>`)
      .join('');
    document.getElementById('naKpis').innerHTML = kpiHtml;

    // 1. Concentration curve comparing active perturbation vs paired control
    lastSvgs.conc = LayerScopeCharts.renderConcentrationPlot({
      width: 780,
      height: 390,
      level: 'unit',
      title: `Concentration curve · ${activeRes.meta.name} (Sample #${String(sample + 1).padStart(3, '0')})`,
      subtitle: `Comparing ${activeLabel} vs. ${controlKind} at ε = ${eps} on full activations (${uc.n_units} units).`,
      series: [
        { condition: activeLabel, label: activeLabel, ...uc },
        { condition: controlKind, label: controlKind, ...ctrlRes.unitConcentration },
      ],
    });
    document.getElementById('naConcPlot').innerHTML = lastSvgs.conc;

    // 2. Top channels / units ranking
    const topItems = activeRes.rankingItems.slice(0, 10);
    lastSvgs.rank = LayerScopeCharts.renderChannelRankingPlot({
      width: 780,
      title: `Top ${topItems.length} ${activeRes.spatialL2 ? 'channels' : 'units'} · ${activeRes.meta.name} (${activeLabel})`,
      subtitle: `Full-tensor squared ℓ₂ share (exact additive decomposition of ‖Δ‖₂²).`,
      items: topItems,
    });
    document.getElementById('naRankPlot').innerHTML = lastSvgs.rank;

    // 3. ReLU switch rates across all 5 post-ReLU layers
    const reluIndices = [0, 1, 2, 3, 4];
    const activeSw = reluIndices.map((idx) => computeSwitchRates(a.acts[idx], b.acts[idx]));
    const ctrlSw = reluIndices.map((idx) => computeSwitchRates(a.acts[idx], controlNet.acts[idx]));
    lastSvgs.sw = LayerScopeCharts.renderSwitchRatePlot({
      width: 780,
      height: 360,
      title: `ReLU gate switch rates (${activeLabel} vs. ${controlKind})`,
      subtitle: `Sample #${String(sample + 1).padStart(3, '0')} · ε = ${eps} · fraction of post-ReLU units flipping 0 ↔ >0.`,
      sites: reluIndices.map((idx) => ({ site_id: LAYER_META[idx].name, label: LAYER_META[idx].name })),
      series: [
        { condition: activeLabel, label: activeLabel, values: activeSw },
        { condition: controlKind, label: controlKind, values: ctrlSw },
      ],
    });
    document.getElementById('naSwitchPlot').innerHTML = lastSvgs.sw;

    // 4. Full-resolution spatial map for conv layers
    const spatialCard = document.getElementById('naSpatialCard');
    if (activeRes.spatialL2 && ctrlRes.spatialL2) {
      spatialCard.hidden = false;
      const [h, w] = activeRes.meta.shape;
      lastSvgs.spatial = LayerScopeCharts.renderSpatialMapPlot({
        width: 780,
        height: 360,
        title: `Spatial ℓ₂ difference map · ${activeRes.meta.name} (${h}×${w})`,
        subtitle: `Full-resolution spatial norm across all ${activeRes.meta.shape[2]} channels · shared color scale.`,
        panels: [
          { condition: activeLabel, label: `${activeLabel} (${h}×${w})`, grid: activeRes.spatialL2 },
          { condition: controlKind, label: `${controlKind} (${h}×${w})`, grid: ctrlRes.spatialL2 },
        ],
      });
      document.getElementById('naSpatialPlot').innerHTML = lastSvgs.spatial;
    } else {
      spatialCard.hidden = true;
      lastSvgs.spatial = '';
    }
  }

  return {
    engine: {
      LAYER_META,
      computeConcentration,
      computeSwitchRates,
      analyzeLayerActivations,
    },
    panel: { refresh },
  };
});
