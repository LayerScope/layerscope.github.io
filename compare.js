/* LayerScope Compare page: study importer, paired cohort statistics, and example drill-down. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.CompareEngine = api.engine;
    root.ComparePage = api.page;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_STUDY_BYTES = 20 * 1024 * 1024;
  const STRATUM_LABELS = {
    all: 'All paired samples',
    clean_correct_stayed_correct: 'Clean-correct · stayed correct',
    clean_correct_became_incorrect: 'Clean-correct · became incorrect',
    clean_incorrect: 'Clean-incorrect (all)',
    clean_incorrect_stayed_incorrect: 'Clean-incorrect · stayed incorrect',
    clean_incorrect_became_correct: 'Clean-incorrect · became correct',
    flipped: 'Prediction flipped',
    unchanged: 'Prediction unchanged',
  };

  function ensure(ok, msg) {
    if (!ok) throw new Error(msg);
  }

  function isFiniteNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function quantile(sorted, q) {
    if (!sorted.length) return 0;
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  function quantiles(values) {
    if (!values.length) return { q25: 0, median: 0, q75: 0, min: 0, max: 0 };
    const s = values.slice().sort((a, b) => a - b);
    return {
      q25: quantile(s, 0.25),
      median: quantile(s, 0.5),
      q75: quantile(s, 0.75),
      min: s[0],
      max: s[s.length - 1],
    };
  }

  function median(values) {
    return quantiles(values).median;
  }

  /**
   * Validate a versioned LayerScope Study JSON (kind: "layerscope-study", version: 1).
   */
  function validateStudy(raw) {
    ensure(raw && typeof raw === 'object', 'Expected a JSON object for a LayerScope study.');
    ensure(
      raw.kind === 'layerscope-study' && raw.version === 1,
      'Expected a version 1 LayerScope study file (kind: "layerscope-study", version: 1). For single-pair files, use Import data.'
    );
    ensure(Array.isArray(raw.sites) && raw.sites.length >= 1, 'Study must include at least one site.');
    ensure(Array.isArray(raw.conditions) && raw.conditions.length >= 1, 'Study must include at least one condition.');
    ensure(Array.isArray(raw.samples) && raw.samples.length >= 1, 'Study must include at least one sample.');

    const nSites = raw.sites.length;
    const conds = raw.conditions.map(String);
    const seenIds = new Set();

    const sites = raw.sites.map((s, idx) => {
      ensure(s && typeof s.site_id === 'string' && s.site_id.trim(), 'Site ' + (idx + 1) + ' is missing site_id.');
      return {
        site_id: s.site_id.trim(),
        label: (typeof s.label === 'string' && s.label.trim()) ? s.label.trim() : s.site_id.trim(),
        module_path: typeof s.module_path === 'string' ? s.module_path : s.site_id.trim(),
        execution_order: Number.isInteger(s.execution_order) ? s.execution_order : idx,
        shape: Array.isArray(s.shape) ? s.shape : [],
        numel: Number.isInteger(s.numel) ? s.numel : 0,
      };
    });

    const samples = raw.samples.map((s, idx) => {
      ensure(s && (typeof s.id === 'number' || typeof s.id === 'string'), 'Sample at index ' + idx + ' is missing id.');
      const key = String(s.id);
      ensure(!seenIds.has(key), 'Duplicate sample id in study: ' + key);
      seenIds.add(key);
      ensure(s.conditions && typeof s.conditions === 'object', 'Sample ' + key + ' is missing conditions.');

      const condOut = {};
      for (const c of conds) {
        const entry = s.conditions[c];
        ensure(entry && typeof entry === 'object', 'Sample ' + key + ' is missing condition ' + c + '.');
        for (const m of ['l2', 'linf', 'rms']) {
          const arr = entry[m];
          ensure(
            Array.isArray(arr) && arr.length === nSites && arr.every((v) => isFiniteNum(v) && v >= 0),
            'Sample ' + key + ', condition ' + c + ': invalid ' + m + ' distance array.'
          );
        }
        condOut[c] = {
          prediction: entry.prediction ?? null,
          label: entry.label ?? (entry.prediction !== null && entry.prediction !== undefined ? String(entry.prediction) : null),
          score: isFiniteNum(entry.score) ? entry.score : null,
          flipped: typeof entry.flipped === 'boolean' ? entry.flipped : null,
          clean_correct: typeof entry.clean_correct === 'boolean' ? entry.clean_correct : null,
          perturbed_correct: typeof entry.perturbed_correct === 'boolean' ? entry.perturbed_correct : null,
          became_incorrect: typeof entry.became_incorrect === 'boolean' ? entry.became_incorrect : null,
          stratum: typeof entry.stratum === 'string' ? entry.stratum : 'no_predictions',
          budget: isFiniteNum(entry.budget) ? entry.budget : null,
          replicates: Number.isInteger(entry.replicates) ? entry.replicates : 1,
          l2: entry.l2.slice(),
          linf: entry.linf.slice(),
          rms: entry.rms.slice(),
        };
      }
      return {
        id: s.id,
        ordinal: Number.isInteger(s.ordinal) ? s.ordinal : idx,
        truth: s.truth ?? null,
        clean_prediction: s.clean_prediction ?? null,
        clean_label: s.clean_label ?? (s.clean_prediction !== null && s.clean_prediction !== undefined ? String(s.clean_prediction) : null),
        clean_score: isFiniteNum(s.clean_score) ? s.clean_score : null,
        conditions: condOut,
      };
    });

    const modelName = (raw.model && typeof raw.model.name === 'string' && raw.model.name.trim())
      ? raw.model.name.trim()
      : 'Imported study';
    const nonInput = sites.filter((s) => s.site_id !== 'input');
    const epPool = nonInput.length ? nonInput : sites;
    const ratioEndpoints = {
      first_site: raw.ratio_endpoints?.first_site || epPool[0].site_id,
      last_site: raw.ratio_endpoints?.last_site || epPool[epPool.length - 1].site_id,
    };

    return {
      kind: 'layerscope-study',
      version: 1,
      model: {
        name: modelName,
        weights_id: raw.model?.weights_id || null,
        builtin_digits: Boolean(raw.model?.builtin_digits),
      },
      input_space: typeof raw.input_space === 'string' ? raw.input_space : 'input',
      label_policy: raw.label_policy === 'labeled' || samples.some((s) => s.truth !== null) ? 'labeled' : 'unlabeled',
      replicate_agg: raw.replicate_agg || 'median',
      sites,
      conditions: conds,
      ratio_endpoints: ratioEndpoints,
      manifest: raw.manifest || {},
      samples,
    };
  }

  /**
   * Parse a tidy LayerScope measurements.csv (from StudyResult.to_csv) into a validated Study object.
   */
  function parseCsvLines(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    const src = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && src[i + 1] === '\n') i++;
        row.push(field);
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
    if (field !== '' || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    return rows;
  }

  function parseOptBool(v) {
    if (v === '' || v === undefined) return null;
    if (v.toLowerCase() === 'true') return true;
    if (v.toLowerCase() === 'false') return false;
    return null;
  }

  function parseOptNum(v) {
    if (v === '' || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function parseId(v) {
    return /^-?\d+$/.test(v) ? Number(v) : v;
  }

  function parseStudyCsv(text, filename) {
    const rows = parseCsvLines(text);
    ensure(rows.length >= 2, 'CSV file must contain a header row and at least one measurement row.');
    const header = rows[0].map((h) => h.trim());
    const idx = Object.fromEntries(header.map((h, i) => [h, i]));
    for (const req of ['sample_id', 'condition', 'site_id', 'l2', 'linf']) {
      ensure(Object.hasOwn(idx, req), 'Missing required LayerScope CSV column: ' + req);
    }

    const siteMap = new Map();
    const condList = [];
    const sampleOrder = [];
    const sampleMap = new Map();
    const metricsMap = new Map();
    const condMetaMap = new Map();
    const repSets = new Map();
    let inputSpace = 'input';

    for (let r = 1; r < rows.length; r++) {
      const cols = rows[r];
      if (cols.length < header.length) continue;
      const get = (k) => (Object.hasOwn(idx, k) ? cols[idx[k]].trim() : '');
      const sid = parseId(get('sample_id'));
      const sidKey = String(sid);
      const cond = get('condition');
      const siteId = get('site_id');
      const l2 = Number(get('l2'));
      const linf = Number(get('linf'));
      const numel = parseOptNum(get('numel')) || 1;
      const rmsRaw = parseOptNum(get('rms'));
      const rms = rmsRaw !== null ? rmsRaw : l2 / Math.sqrt(numel);
      ensure(Number.isFinite(l2) && Number.isFinite(linf) && Number.isFinite(rms), 'Invalid numeric metric on CSV line ' + (r + 1));

      if (!condList.includes(cond)) condList.push(cond);
      if (!sampleMap.has(sidKey)) {
        sampleOrder.push(sidKey);
        sampleMap.set(sidKey, {
          id: sid,
          truth: parseOptNum(get('truth')),
          clean_prediction: parseOptNum(get('clean_prediction')),
          clean_label: get('clean_label') || null,
          clean_score: parseOptNum(get('clean_score')),
        });
      }
      if (!siteMap.has(siteId)) {
        const ord = parseOptNum(get('execution_order'));
        siteMap.set(siteId, {
          site_id: siteId,
          label: siteId,
          module_path: get('module_path') || siteId,
          execution_order: ord !== null ? ord : siteMap.size,
          shape: get('shape') ? get('shape').split('x').map(Number).filter(Number.isFinite) : [],
          numel,
        });
      }
      if (get('input_space')) inputSpace = get('input_space');

      const mKey = sidKey + '\0' + cond + '\0' + siteId;
      if (!metricsMap.has(mKey)) metricsMap.set(mKey, { l2: [], linf: [], rms: [] });
      const bucket = metricsMap.get(mKey);
      bucket.l2.push(l2);
      bucket.linf.push(linf);
      bucket.rms.push(rms);

      const cKey = sidKey + '\0' + cond;
      if (!repSets.has(cKey)) repSets.set(cKey, new Set());
      repSets.get(cKey).add(get('replicate') || '0');
      if (!condMetaMap.has(cKey)) {
        condMetaMap.set(cKey, {
          prediction: parseOptNum(get('prediction')),
          label: get('predicted_label') || null,
          score: parseOptNum(get('score')),
          flipped: parseOptBool(get('flipped')),
          clean_correct: parseOptBool(get('clean_correct')),
          perturbed_correct: parseOptBool(get('perturbed_correct')),
          became_incorrect: parseOptBool(get('became_incorrect')),
          stratum: get('outcome_stratum') || 'no_predictions',
          budget: parseOptNum(get('declared_budget')),
        });
      }
    }

    const sites = Array.from(siteMap.values()).sort(
      (a, b) => a.execution_order - b.execution_order || a.site_id.localeCompare(b.site_id)
    );
    const samples = sampleOrder.map((sidKey, ordinal) => {
      const base = sampleMap.get(sidKey);
      const conditions = {};
      for (const cond of condList) {
        const cKey = sidKey + '\0' + cond;
        const cm = condMetaMap.get(cKey);
        ensure(cm, 'Sample ' + sidKey + ' is missing condition ' + cond + ' in CSV.');
        const l2Arr = [];
        const linfArr = [];
        const rmsArr = [];
        for (const s of sites) {
          const b = metricsMap.get(sidKey + '\0' + cond + '\0' + s.site_id);
          ensure(b, 'Sample ' + sidKey + ', condition ' + cond + ' is missing site ' + s.site_id + '.');
          l2Arr.push(median(b.l2));
          linfArr.push(median(b.linf));
          rmsArr.push(median(b.rms));
        }
        conditions[cond] = {
          ...cm,
          replicates: repSets.get(cKey)?.size || 1,
          l2: l2Arr,
          linf: linfArr,
          rms: rmsArr,
        };
      }
      return { ...base, ordinal, conditions };
    });

    const title = filename ? filename.replace(/\.csv$/i, '') : 'CSV study';
    return validateStudy({
      kind: 'layerscope-study',
      version: 1,
      model: { name: title, builtin_digits: false },
      input_space: inputSpace,
      label_policy: samples.some((s) => s.truth !== null) ? 'labeled' : 'unlabeled',
      replicate_agg: 'median',
      sites,
      conditions: condList,
      samples,
      manifest: { source_file: filename || 'measurements.csv', imported_from: 'csv' },
    });
  }

  /**
   * Filter paired samples by outcome stratum (evaluated on condA) and optional class/truth filter.
   */
  function filterSamples(study, opts) {
    const condA = opts.condA || study.conditions[0];
    const stratum = opts.stratum || 'all';
    const classFilter = opts.classFilter ?? 'all';
    const query = String(opts.query || '').trim().toLowerCase();

    return study.samples.filter((s) => {
      const c = s.conditions[condA];
      if (!c) return false;
      if (stratum !== 'all') {
        if (stratum === 'clean_incorrect') {
          if (c.clean_correct !== false) return false;
        } else if (stratum === 'flipped') {
          if (c.flipped !== true) return false;
        } else if (stratum === 'unchanged') {
          if (c.flipped !== false) return false;
        } else if (c.stratum !== stratum) {
          return false;
        }
      }
      if (classFilter !== 'all') {
        if (String(s.truth) !== String(classFilter)) return false;
      }
      if (query) {
        const idStr = String(s.id).toLowerCase();
        const ordStr = ('#' + String(s.ordinal + 1).padStart(3, '0')).toLowerCase();
        if (!idStr.includes(query) && !ordStr.includes(query)) return false;
      }
      return true;
    });
  }

  /**
   * Compute full aggregate cohort distributions, paired differences, outcomes, and ratios.
   */
  function computeCohortStats(study, samples, opts) {
    const metric = opts.metric || 'linf';
    const condA = opts.condA || study.conditions[0];
    const condB = opts.condB || study.conditions[Math.min(1, study.conditions.length - 1)];
    const hasPair = condA !== condB && study.conditions.includes(condB);
    const activeConds = hasPair ? [condA, condB] : [condA];

    const series = activeConds.map((cond) => ({
      condition: cond,
      label: cond,
      points: study.sites.map((site, si) => {
        const vals = samples.map((s) => s.conditions[cond][metric][si]);
        const q = quantiles(vals);
        return { median: q.median, q25: q.q25, q75: q.q75, n: vals.length };
      }),
    }));

    let paired = null;
    if (hasPair) {
      paired = study.sites.map((site, si) => {
        const aVals = samples.map((s) => s.conditions[condA][metric][si]);
        const bVals = samples.map((s) => s.conditions[condB][metric][si]);
        const diffs = aVals.map((v, i) => v - bVals[i]);
        let gt = 0, eq = 0, lt = 0;
        for (let i = 0; i < aVals.length; i++) {
          if (aVals[i] > bVals[i]) gt++;
          else if (aVals[i] < bVals[i]) lt++;
          else eq++;
        }
        const qa = quantiles(aVals);
        const qb = quantiles(bVals);
        const qd = quantiles(diffs);
        return {
          site_id: site.site_id,
          label: site.label,
          n_pairs: samples.length,
          median_a: qa.median,
          q25_a: qa.q25,
          q75_a: qa.q75,
          median_b: qb.median,
          q25_b: qb.q25,
          q75_b: qb.q75,
          n_a_greater_b: gt,
          n_equal: eq,
          n_b_greater_a: lt,
          diff_median: qd.median,
          diff_q25: qd.q25,
          diff_q75: qd.q75,
        };
      });
    }

    // Outcomes per condition on the filtered cohort with separate denominators
    const outcomes = activeConds.map((cond) => {
      const n = samples.length;
      const entries = samples.map((s) => s.conditions[cond]);
      const hasPreds = n > 0 && entries.every((e) => e.flipped !== null);
      const isLabeled = study.label_policy === 'labeled' && samples.every((s) => s.truth !== null);
      if (!hasPreds) {
        return {
          condition: cond,
          label_policy: isLabeled ? 'labeled' : 'unlabeled',
          n_pairs: n,
          n_flips: 0,
          flip_rate: null,
          n_clean_correct: null,
          n_clean_incorrect: null,
          n_errors_among_clean_correct: null,
          error_rate_among_clean_correct: null,
          n_stayed_correct_among_clean_correct: null,
          strata_counts: { no_predictions: n },
        };
      }
      const nFlips = entries.filter((e) => e.flipped).length;
      const strataCounts = {};
      for (const e of entries) {
        strataCounts[e.stratum] = (strataCounts[e.stratum] || 0) + 1;
      }
      if (isLabeled) {
        const nCleanCorrect = entries.filter((e) => e.clean_correct === true).length;
        const nCleanIncorrect = entries.filter((e) => e.clean_correct === false).length;
        const nErrors = entries.filter((e) => e.became_incorrect === true).length;
        const nStayed = entries.filter((e) => e.clean_correct === true && e.perturbed_correct === true).length;
        return {
          condition: cond,
          label_policy: 'labeled',
          n_pairs: n,
          n_flips: nFlips,
          flip_rate: n ? nFlips / n : null,
          n_clean_correct: nCleanCorrect,
          n_clean_incorrect: nCleanIncorrect,
          n_errors_among_clean_correct: nErrors,
          error_rate_among_clean_correct: nCleanCorrect ? nErrors / nCleanCorrect : null,
          n_stayed_correct_among_clean_correct: nStayed,
          strata_counts: strataCounts,
        };
      }
      return {
        condition: cond,
        label_policy: 'unlabeled',
        n_pairs: n,
        n_flips: nFlips,
        flip_rate: n ? nFlips / n : null,
        n_clean_correct: null,
        n_clean_incorrect: null,
        n_errors_among_clean_correct: null,
        error_rate_among_clean_correct: null,
        n_stayed_correct_among_clean_correct: null,
        strata_counts: strataCounts,
      };
    });

    // Amplification ratio naming both sites + reporting zero-denominator exclusions
    const firstIdx = Math.max(0, study.sites.findIndex((s) => s.site_id === study.ratio_endpoints.first_site));
    const lastIdx = Math.max(0, study.sites.findIndex((s) => s.site_id === study.ratio_endpoints.last_site));
    const ratioByCond = {};
    for (const cond of activeConds) {
      const valid = [];
      let excluded = 0;
      for (const s of samples) {
        const denom = s.conditions[cond][metric][firstIdx];
        const numer = s.conditions[cond][metric][lastIdx];
        if (denom > 0) valid.push(numer / denom);
        else excluded++;
      }
      const q = valid.length ? quantiles(valid) : null;
      ratioByCond[cond] = {
        first_site: study.sites[firstIdx].label,
        last_site: study.sites[lastIdx].label,
        n_total: samples.length,
        n_valid: valid.length,
        n_excluded: excluded,
        median: q ? q.median : null,
        q25: q ? q.q25 : null,
        q75: q ? q.q75 : null,
      };
    }

    return { series, paired, outcomes, ratios: ratioByCond, hasPair };
  }

  function rankSamples(study, samples, opts) {
    const metric = opts.metric || 'linf';
    const condA = opts.condA || study.conditions[0];
    const condB = opts.condB || study.conditions[Math.min(1, study.conditions.length - 1)];
    const hasPair = condA !== condB && study.conditions.includes(condB);
    const siteIdx = Math.min(Math.max(0, opts.siteIdx ?? study.sites.length - 1), study.sites.length - 1);
    const sortBy = opts.sortBy || 'diff_desc';

    const decorated = samples.map((s) => {
      const aVal = s.conditions[condA][metric][siteIdx];
      const bVal = hasPair ? s.conditions[condB][metric][siteIdx] : 0;
      return { sample: s, aVal, bVal, diff: hasPair ? aVal - bVal : aVal };
    });

    decorated.sort((x, y) => {
      if (sortBy === 'diff_desc') return y.diff - x.diff || x.sample.ordinal - y.sample.ordinal;
      if (sortBy === 'diff_asc') return x.diff - y.diff || x.sample.ordinal - y.sample.ordinal;
      if (sortBy === 'a_desc') return y.aVal - x.aVal || x.sample.ordinal - y.sample.ordinal;
      return x.sample.ordinal - y.sample.ordinal;
    });
    return decorated;
  }

  // -------------------------------------------------------------------------
  // Interactive browser controller for /compare/
  // -------------------------------------------------------------------------

  const studies = new Map();
  const state = {
    initialized: false,
    loading: false,
    studyKey: 'builtin:digits',
    metric: 'linf',
    scale: 'linear',
    condA: 'pgd',
    condB: 'random',
    stratum: 'all',
    classFilter: 'all',
    focusSiteIdx: 6,
    sortBy: 'diff_desc',
    query: '',
    selectedSampleId: null,
    returnContext: null,
  };
  let latestSvgs = { layers: '', diff: '', outcomes: '', sample: '' };

  function escHtml(v) {
    return String(v ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&apos;');
  }

  function metricSym(m) {
    return m === 'l2' ? 'ℓ₂' : m === 'linf' ? 'ℓ∞' : 'RMS';
  }

  function triggerSvgDownload(filename, svg) {
    if (!svg) return;
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  function getActiveStudy() {
    return studies.get(state.studyKey) || null;
  }

  function syncConditionDefaults(study) {
    if (!study.conditions.includes(state.condA)) state.condA = study.conditions[0];
    if (!study.conditions.includes(state.condB)) {
      state.condB = study.conditions[Math.min(1, study.conditions.length - 1)];
    }
    if (state.focusSiteIdx >= study.sites.length) state.focusSiteIdx = study.sites.length - 1;
    state.stratum = 'all';
    state.classFilter = 'all';
    state.query = '';
    state.selectedSampleId = null;
  }

  function populateSelectors(study) {
    const studySel = document.getElementById('cmpStudy');
    studySel.innerHTML = Array.from(studies.entries())
      .map(
        ([key, st]) =>
          `<option value="${escHtml(key)}" ${key === state.studyKey ? 'selected' : ''}>${escHtml(st.model.name)} (${st.samples.length} samples)</option>`
      )
      .join('');

    const condASel = document.getElementById('cmpCondA');
    const condBSel = document.getElementById('cmpCondB');
    condASel.innerHTML = study.conditions
      .map((c) => `<option value="${escHtml(c)}" ${c === state.condA ? 'selected' : ''}>${escHtml(c)}</option>`)
      .join('');
    condBSel.innerHTML = study.conditions
      .map((c) => `<option value="${escHtml(c)}" ${c === state.condB ? 'selected' : ''}>${escHtml(c)}</option>`)
      .join('');
    condBSel.disabled = study.conditions.length < 2;

    // Outcome strata counts on full study for condA
    const counts = {};
    let cleanIncorrect = 0, flipped = 0, unchanged = 0;
    for (const s of study.samples) {
      const c = s.conditions[state.condA];
      counts[c.stratum] = (counts[c.stratum] || 0) + 1;
      if (c.clean_correct === false) cleanIncorrect++;
      if (c.flipped === true) flipped++;
      if (c.flipped === false) unchanged++;
    }
    const stratumOpts = [['all', `All paired samples (${study.samples.length})`]];
    if (study.label_policy === 'labeled') {
      if (counts.clean_correct_stayed_correct) {
        stratumOpts.push(['clean_correct_stayed_correct', `Clean-correct · stayed correct (${counts.clean_correct_stayed_correct})`]);
      }
      if (counts.clean_correct_became_incorrect) {
        stratumOpts.push(['clean_correct_became_incorrect', `Clean-correct · became incorrect (${counts.clean_correct_became_incorrect})`]);
      }
      if (cleanIncorrect) {
        stratumOpts.push(['clean_incorrect', `Clean-incorrect (${cleanIncorrect})`]);
      }
    }
    if (flipped) stratumOpts.push(['flipped', `Prediction flipped (${flipped})`]);
    if (unchanged) stratumOpts.push(['unchanged', `Prediction unchanged (${unchanged})`]);

    const stratumSel = document.getElementById('cmpStratum');
    if (!stratumOpts.some(([k]) => k === state.stratum)) state.stratum = 'all';
    stratumSel.innerHTML = stratumOpts
      .map(([k, lbl]) => `<option value="${escHtml(k)}" ${k === state.stratum ? 'selected' : ''}>${escHtml(lbl)}</option>`)
      .join('');

    // Class filter (when labeled)
    const classWrap = document.getElementById('cmpClassWrap');
    const classSel = document.getElementById('cmpClass');
    if (study.label_policy === 'labeled') {
      classWrap.hidden = false;
      const classes = Array.from(new Set(study.samples.map((s) => s.truth).filter((v) => v !== null))).sort((a, b) => a - b);
      const classOpts = [['all', 'All classes']].concat(classes.map((c) => [String(c), 'Class ' + c]));
      if (!classOpts.some(([k]) => k === String(state.classFilter))) state.classFilter = 'all';
      classSel.innerHTML = classOpts
        .map(([k, lbl]) => `<option value="${escHtml(k)}" ${k === String(state.classFilter) ? 'selected' : ''}>${escHtml(lbl)}</option>`)
        .join('');
    } else {
      classWrap.hidden = true;
      state.classFilter = 'all';
    }

    // Focus site selector
    const siteSel = document.getElementById('cmpFocusSite');
    siteSel.innerHTML = study.sites
      .map((s, i) => `<option value="${i}" ${i === state.focusSiteIdx ? 'selected' : ''}>${escHtml(s.label)}</option>`)
      .join('');
  }

  function renderSampleDrawer(study, ranked, stats) {
    const drawer = document.getElementById('cmpDrawer');
    if (state.selectedSampleId === null || !ranked.length) {
      drawer.hidden = true;
      latestSvgs.sample = '';
      return;
    }
    let pos = ranked.findIndex((r) => String(r.sample.id) === String(state.selectedSampleId));
    if (pos < 0) {
      state.selectedSampleId = ranked[0].sample.id;
      pos = 0;
    }
    const item = ranked[pos];
    const s = item.sample;
    const cA = s.conditions[state.condA];
    const cB = stats.hasPair ? s.conditions[state.condB] : null;
    drawer.hidden = false;

    const ordLabel = '#' + String(s.ordinal + 1).padStart(3, '0');
    document.getElementById('cmpSampleTitle').textContent =
      `Sample ${ordLabel} · ID ${s.id}` + (s.truth !== null ? ` · True class ${s.truth}` : '');

    const predParts = [];
    if (s.clean_label !== null) predParts.push(`Clean: ${s.clean_label}`);
    if (cA.label !== null) predParts.push(`${state.condA}: ${cA.label}`);
    if (cB && cB.label !== null) predParts.push(`${state.condB}: ${cB.label}`);
    predParts.push(STRATUM_LABELS[cA.stratum] || cA.stratum);
    document.getElementById('cmpSampleMeta').textContent = predParts.join(' · ');

    document.getElementById('cmpSamplePos').textContent = `${pos + 1} / ${ranked.length} in current filter`;
    document.getElementById('cmpPrevSample').disabled = pos <= 0;
    document.getElementById('cmpNextSample').disabled = pos >= ranked.length - 1;

    // Optional 8x8 digit preview if builtin Digits CNN
    const thumbWrap = document.getElementById('cmpSampleThumb');
    thumbWrap.innerHTML = '';
    if (study.model.builtin_digits && typeof model !== 'undefined' && model.test && model.test[s.ordinal]) {
      const cv = document.createElement('canvas');
      cv.width = 8;
      cv.height = 8;
      cv.setAttribute('aria-label', 'Digit ' + s.truth);
      const g = cv.getContext('2d');
      model.test[s.ordinal].x.forEach((z, idx) => {
        g.fillStyle = 'hsl(28,10%,' + (12 + 87 * z) + '%)';
        g.fillRect(idx % 8, Math.floor(idx / 8), 1, 1);
      });
      thumbWrap.appendChild(cv);
      thumbWrap.hidden = false;
    } else {
      thumbWrap.hidden = true;
    }

    // Live deep-link buttons for built-in Digits CNN
    const liveActions = document.getElementById('cmpLiveLinks');
    if (study.model.builtin_digits && typeof model !== 'undefined' && model.test && model.test[s.ordinal]) {
      liveActions.hidden = false;
      liveActions.dataset.ordinal = String(s.ordinal);
      liveActions.dataset.sampleId = String(s.id);
    } else {
      liveActions.hidden = true;
    }

    // Per-sample paired chart rendered with shared LayerScopeCharts
    const sampleSeries = [
      {
        condition: state.condA,
        label: `${state.condA} (this sample)`,
        points: study.sites.map((site, si) => {
          const v = cA[state.metric][si];
          return { median: v, q25: v, q75: v, n: 1 };
        }),
      },
    ];
    if (cB) {
      sampleSeries.push({
        condition: state.condB,
        label: `${state.condB} (this sample)`,
        points: study.sites.map((site, si) => {
          const v = cB[state.metric][si];
          return { median: v, q25: v, q75: v, n: 1 };
        }),
      });
    }
    latestSvgs.sample = LayerScopeCharts.renderLayerPlot({
      kind: 'layers',
      width: 780,
      height: 330,
      metric: state.metric,
      scale: state.scale,
      show_iqr: false,
      title: `Sample ${ordLabel} (ID ${s.id}) · ${metricSym(state.metric)} across layers`,
      subtitle: predParts.join(' · '),
      footnote: 'Individual paired trajectory. Aggregate cohort charts and filters remain preserved above.',
      sites: study.sites,
      series: sampleSeries,
    });
    document.getElementById('cmpSamplePlot').innerHTML = latestSvgs.sample;

    // Per-site numeric breakdown table for this sample vs cohort median
    const rowsHtml = study.sites
      .map((site, si) => {
        const va = cA[state.metric][si];
        const vb = cB ? cB[state.metric][si] : null;
        const diff = vb !== null ? va - vb : null;
        const cohortMed = stats.paired ? stats.paired[si].diff_median : stats.series[0].points[si].median;
        return (
          `<tr><td>${escHtml(site.label)}</td>` +
          `<td class="mono">${va.toFixed(4)}</td>` +
          (vb !== null ? `<td class="mono">${vb.toFixed(4)}</td>` : '') +
          (diff !== null
            ? `<td class="mono ${diff > 0 ? 'pos' : diff < 0 ? 'neg' : ''}">${diff >= 0 ? '+' : ''}${diff.toFixed(4)}</td>` +
              `<td class="mono muted">${cohortMed >= 0 ? '+' : ''}${cohortMed.toFixed(3)}</td>`
            : `<td class="mono muted">${cohortMed.toFixed(3)}</td>`) +
          `</tr>`
        );
      })
      .join('');

    document.getElementById('cmpSampleTable').innerHTML =
      `<table><thead><tr><th>Site</th><th>${escHtml(state.condA)} ${metricSym(state.metric)}</th>` +
      (cB ? `<th>${escHtml(state.condB)} ${metricSym(state.metric)}</th><th>Sample Δ</th><th>Cohort med. Δ</th>` : `<th>Cohort med.</th>`) +
      `</tr></thead><tbody>${rowsHtml}</tbody></table>`;
  }

  function render() {
    const study = getActiveStudy();
    if (!study) return;
    populateSelectors(study);

    document.querySelectorAll('#cmpMetric button').forEach((b) =>
      b.setAttribute('aria-pressed', b.dataset.metric === state.metric)
    );
    document.querySelectorAll('#cmpScale button').forEach((b) =>
      b.setAttribute('aria-pressed', b.dataset.scale === state.scale)
    );
    document.getElementById('cmpSort').value = state.sortBy;
    document.getElementById('cmpSearch').value = state.query;

    const filtered = filterSamples(study, state);
    const emptyEl = document.getElementById('cmpEmpty');
    const contentEl = document.getElementById('cmpContent');
    if (!filtered.length) {
      emptyEl.hidden = false;
      contentEl.hidden = true;
      return;
    }
    emptyEl.hidden = true;
    contentEl.hidden = false;

    const stats = computeCohortStats(study, filtered, state);
    const ranked = rankSamples(study, filtered, state);
    const focusSite = study.sites[state.focusSiteIdx];
    const focusPaired = stats.paired ? stats.paired[state.focusSiteIdx] : null;
    const outA = stats.outcomes[0];
    const ratioA = stats.ratios[state.condA];

    // KPIs
    const kpis = [
      {
        label: 'Filtered paired samples',
        value: `${filtered.length} / ${study.samples.length}`,
        sub: `${study.model.name} · ${study.input_space} space`,
      },
    ];
    if (focusPaired) {
      kpis.push({
        label: `Paired diff at ${focusSite.label}`,
        value: `${focusPaired.diff_median >= 0 ? '+' : ''}${focusPaired.diff_median.toFixed(3)}`,
        sub: `IQR [${focusPaired.diff_q25.toFixed(3)}, ${focusPaired.diff_q75.toFixed(3)}] · ${focusPaired.n_a_greater_b}/${focusPaired.n_pairs} ${state.condA} > ${state.condB}`,
      });
    }
    if (ratioA) {
      kpis.push({
        label: `Median ratio (${state.condA})`,
        value: ratioA.median !== null ? `${ratioA.median.toFixed(2)}×` : '-',
        sub: `${ratioA.last_site} / ${ratioA.first_site} · excluded: ${ratioA.n_excluded}`,
      });
    }
    if (outA) {
      if (outA.label_policy === 'labeled' && outA.n_clean_correct !== null) {
        const errPct = outA.error_rate_among_clean_correct !== null ? (outA.error_rate_among_clean_correct * 100).toFixed(1) + '%' : '-';
        kpis.push({
          label: `Clean-correct errors (${state.condA})`,
          value: `${outA.n_errors_among_clean_correct} / ${outA.n_clean_correct}`,
          sub: `${errPct} error rate · Flips (all): ${outA.n_flips}/${outA.n_pairs}`,
        });
      } else {
        const flipPct = outA.flip_rate !== null ? (outA.flip_rate * 100).toFixed(1) + '%' : '-';
        kpis.push({
          label: `Prediction flips (${state.condA})`,
          value: `${outA.n_flips} / ${outA.n_pairs}`,
          sub: `${flipPct} · unlabeled (flips only)`,
        });
      }
    }
    document.getElementById('cmpKpis').innerHTML = kpis
      .map(
        (k) =>
          `<div class="cmp-kpi"><div class="k">${escHtml(k.label)}</div><div class="v">${escHtml(k.value)}</div><div class="s">${escHtml(k.sub)}</div></div>`
      )
      .join('');

    // Aggregate layer plot
    const stratumLabel = document.getElementById('cmpStratum').selectedOptions[0]?.textContent || 'All';
    latestSvgs.layers = LayerScopeCharts.renderLayerPlot({
      kind: 'layers',
      width: 860,
      height: 420,
      metric: state.metric,
      scale: state.scale,
      title: `Layer-wise ${metricSym(state.metric)} distributions (${stats.hasPair ? `${state.condA} vs. ${state.condB}` : state.condA})`,
      subtitle: `${study.model.name} · ${stratumLabel}`,
      sites: study.sites,
      series: stats.series,
      paired_counts: stats.paired ? stats.paired.map((p) => `${p.n_a_greater_b}/${p.n_pairs}`) : null,
    });
    document.getElementById('cmpLayersPlot').innerHTML = latestSvgs.layers;

    // Paired difference plot
    const diffCard = document.getElementById('cmpDiffCard');
    if (stats.paired) {
      diffCard.hidden = false;
      latestSvgs.diff = LayerScopeCharts.renderPairedDiffPlot({
        kind: 'paired_diff',
        width: 860,
        height: 400,
        metric: state.metric,
        condition_a: state.condA,
        condition_b: state.condB,
        points: stats.paired,
      });
      document.getElementById('cmpDiffPlot').innerHTML = latestSvgs.diff;
    } else {
      diffCard.hidden = true;
      latestSvgs.diff = '';
    }

    // Outcome breakdown plot
    latestSvgs.outcomes = LayerScopeCharts.renderOutcomePlot({
      kind: 'outcomes',
      width: 860,
      outcomes: stats.outcomes,
    });
    document.getElementById('cmpOutcomesPlot').innerHTML = latestSvgs.outcomes;

    // Paired summary table
    const tableHost = document.getElementById('cmpSummaryTable');
    if (stats.paired) {
      tableHost.innerHTML =
        `<table><thead><tr><th>Site</th><th>Median ${escHtml(state.condA)} ${metricSym(state.metric)} (IQR)</th>` +
        `<th>Median ${escHtml(state.condB)} ${metricSym(state.metric)} (IQR)</th>` +
        `<th>${escHtml(state.condA)} &gt; ${escHtml(state.condB)}</th><th>Median paired diff</th></tr></thead><tbody>` +
        stats.paired
          .map(
            (p, idx) =>
              `<tr class="${idx === state.focusSiteIdx ? 'focus-row' : ''}" data-focus-site="${idx}">` +
              `<td>${escHtml(p.label)}</td>` +
              `<td class="mono">${p.median_a.toFixed(3)} <span class="muted">(${p.q25_a.toFixed(3)}–${p.q75_a.toFixed(3)})</span></td>` +
              `<td class="mono">${p.median_b.toFixed(3)} <span class="muted">(${p.q25_b.toFixed(3)}–${p.q75_b.toFixed(3)})</span></td>` +
              `<td class="mono">${p.n_a_greater_b} / ${p.n_pairs}</td>` +
              `<td class="mono">${p.diff_median.toFixed(3)}</td></tr>`
          )
          .join('') +
        `</tbody></table>`;
    } else {
      tableHost.innerHTML = `<p class="cmp-muted">Select two distinct conditions to compare paired within-image differences.</p>`;
    }

    // Individual examples table
    const limit = 120;
    const shown = ranked.slice(0, limit);
    document.getElementById('cmpExamplesMeta').textContent =
      `Showing ${shown.length} of ${ranked.length} filtered examples ranked at ${focusSite.label} (${metricSym(state.metric)}). Select any row to inspect without losing aggregate context.`;

    const exHead =
      `<thead><tr><th>Sample</th><th>True / Clean</th><th>${escHtml(state.condA)}</th>` +
      (stats.hasPair ? `<th>${escHtml(state.condB)}</th>` : '') +
      `<th>${escHtml(state.condA)} ${metricSym(state.metric)}</th>` +
      (stats.hasPair ? `<th>${escHtml(state.condB)} ${metricSym(state.metric)}</th><th>Δ (${escHtml(state.condA)} − ${escHtml(state.condB)})</th>` : '') +
      `<th>Outcome (${escHtml(state.condA)})</th></tr></thead>`;

    const exRows = shown
      .map(({ sample: s, aVal, bVal, diff }) => {
        const cA = s.conditions[state.condA];
        const cB = stats.hasPair ? s.conditions[state.condB] : null;
        const selected = String(s.id) === String(state.selectedSampleId);
        const ord = '#' + String(s.ordinal + 1).padStart(3, '0');
        return (
          `<tr tabindex="0" role="button" data-sample-id="${escHtml(s.id)}" aria-selected="${selected}" class="${selected ? 'selected' : ''}">` +
          `<td class="mono"><strong>${ord}</strong> <span class="muted">ID ${escHtml(s.id)}</span></td>` +
          `<td class="mono">${s.truth !== null ? escHtml(s.truth) : '-'} / ${s.clean_label !== null ? escHtml(s.clean_label) : '-'}</td>` +
          `<td class="mono">${cA.label !== null ? escHtml(cA.label) : '-'}</td>` +
          (cB ? `<td class="mono">${cB.label !== null ? escHtml(cB.label) : '-'}</td>` : '') +
          `<td class="mono">${aVal.toFixed(3)}</td>` +
          (cB ? `<td class="mono">${bVal.toFixed(3)}</td><td class="mono ${diff > 0 ? 'pos' : diff < 0 ? 'neg' : ''}">${diff >= 0 ? '+' : ''}${diff.toFixed(3)}</td>` : '') +
          `<td><span class="cmp-pill ${escHtml(cA.stratum)}">${escHtml(STRATUM_LABELS[cA.stratum] || cA.stratum)}</span></td>` +
          `</tr>`
        );
      })
      .join('');

    document.getElementById('cmpExamplesTable').innerHTML = `<table>${exHead}<tbody>${exRows}</tbody></table>`;

    // Auto-select first sample if none selected yet so user sees drill-down readiness on click
    renderSampleDrawer(study, ranked, stats);
  }

  function openInLiveView(targetPath) {
    const study = getActiveStudy();
    const liveActions = document.getElementById('cmpLiveLinks');
    if (!study || !study.model.builtin_digits || !liveActions) return;
    const ord = Number(liveActions.dataset.ordinal);
    const sid = liveActions.dataset.sampleId;
    if (!Number.isInteger(ord)) return;

    const s = study.samples.find((x) => x.ordinal === ord);
    const budget = s?.conditions[state.condA]?.budget ?? 0.125;
    const validKinds = new Set(['pgd', 'fgsm', 'random']);
    const liveKind = validKinds.has(state.condA) ? state.condA : 'pgd';

    state.returnContext = {
      sampleId: sid,
      ordinal: ord,
      stratum: state.stratum,
      condA: state.condA,
      condB: state.condB,
      metric: state.metric,
    };

    if (typeof $('#kind') !== 'undefined' && $('#kind')) $('#kind').value = liveKind;
    if (typeof $('#eps') !== 'undefined' && $('#eps')) $('#eps').value = String(budget);
    if (typeof inf !== 'undefined') inf = state.metric === 'linf';
    if (typeof choose === 'function') choose(ord);
    updateReturnBanner(targetPath);
    if (typeof navigate === 'function') navigate(targetPath);
  }

  function updateReturnBanner(currentPage) {
    const bar = document.getElementById('compareReturn');
    if (!bar) return;
    const show = Boolean(state.returnContext) && ['visualizer', 'neurons', 'trace', '/', '/neurons/', '/trace/'].includes(currentPage);
    bar.hidden = !show;
    if (show) {
      const ctx = state.returnContext;
      const ord = '#' + String(ctx.ordinal + 1).padStart(3, '0');
      document.getElementById('compareReturnText').textContent =
        `Inspecting Sample ${ord} (ID ${ctx.sampleId}) from Study comparison · ${ctx.condA} vs. ${ctx.condB} · filter: ${STRATUM_LABELS[ctx.stratum] || ctx.stratum}`;
    }
  }

  async function importFiles(files) {
    if (!files || !files.length) return;
    const errEl = document.getElementById('cmpImportError');
    errEl.textContent = '';
    const file = files[0];
    try {
      ensure(file.size <= MAX_STUDY_BYTES, 'Study file exceeds 20 MiB limit.');
      const text = await file.text();
      let study;
      if (/\.csv$/i.test(file.name)) {
        study = parseStudyCsv(text, file.name);
      } else if (/\.json$/i.test(file.name)) {
        study = validateStudy(JSON.parse(text.replace(/^\uFEFF/, '')));
      } else {
        throw new Error('Choose a LayerScope study .json or measurements .csv file.');
      }
      const key = 'local:' + file.name + ':' + Date.now();
      studies.set(key, study);
      state.studyKey = key;
      syncConditionDefaults(study);
      render();
    } catch (e) {
      errEl.textContent = e instanceof SyntaxError ? 'File is not valid JSON.' : e.message;
    } finally {
      const input = document.getElementById('cmpFile');
      if (input) input.value = '';
    }
  }

  function bindEvents() {
    if (state.initialized) return;
    state.initialized = true;

    document.getElementById('cmpStudy').onchange = (e) => {
      state.studyKey = e.target.value;
      const st = getActiveStudy();
      if (st) syncConditionDefaults(st);
      render();
    };
    document.getElementById('cmpMetric').onclick = (e) => {
      if (!e.target.dataset.metric) return;
      state.metric = e.target.dataset.metric;
      render();
    };
    document.getElementById('cmpScale').onclick = (e) => {
      if (!e.target.dataset.scale) return;
      state.scale = e.target.dataset.scale;
      render();
    };
    document.getElementById('cmpCondA').onchange = (e) => {
      state.condA = e.target.value;
      render();
    };
    document.getElementById('cmpCondB').onchange = (e) => {
      state.condB = e.target.value;
      render();
    };
    document.getElementById('cmpStratum').onchange = (e) => {
      state.stratum = e.target.value;
      render();
    };
    document.getElementById('cmpClass').onchange = (e) => {
      state.classFilter = e.target.value;
      render();
    };
    document.getElementById('cmpFocusSite').onchange = (e) => {
      state.focusSiteIdx = Number(e.target.value);
      render();
    };
    document.getElementById('cmpSort').onchange = (e) => {
      state.sortBy = e.target.value;
      render();
    };
    document.getElementById('cmpSearch').oninput = (e) => {
      state.query = e.target.value;
      render();
    };
    document.getElementById('cmpResetFilters').onclick = () => {
      const st = getActiveStudy();
      if (st) syncConditionDefaults(st);
      state.metric = 'linf';
      state.scale = 'linear';
      render();
    };

    // Click site row in paired summary table to make it the focus site
    document.getElementById('cmpSummaryTable').onclick = (e) => {
      const tr = e.target.closest('tr[data-focus-site]');
      if (!tr) return;
      state.focusSiteIdx = Number(tr.dataset.focusSite);
      render();
    };

    // Click or press Enter on an individual example row to pin the sample drawer
    const pickExample = (target) => {
      const tr = target.closest('tr[data-sample-id]');
      if (!tr) return;
      state.selectedSampleId = tr.dataset.sampleId;
      render();
      document.getElementById('cmpDrawer').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    document.getElementById('cmpExamplesTable').onclick = (e) => pickExample(e.target);
    document.getElementById('cmpExamplesTable').onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        pickExample(e.target);
      }
    };

    document.getElementById('cmpCloseDrawer').onclick = () => {
      state.selectedSampleId = null;
      render();
    };
    const stepSample = (delta) => {
      const study = getActiveStudy();
      if (!study) return;
      const ranked = rankSamples(study, filterSamples(study, state), state);
      const pos = ranked.findIndex((r) => String(r.sample.id) === String(state.selectedSampleId));
      const next = pos + delta;
      if (next >= 0 && next < ranked.length) {
        state.selectedSampleId = ranked[next].sample.id;
        render();
      }
    };
    document.getElementById('cmpPrevSample').onclick = () => stepSample(-1);
    document.getElementById('cmpNextSample').onclick = () => stepSample(1);

    document.getElementById('cmpOpenLayers').onclick = () => openInLiveView('/');
    document.getElementById('cmpOpenNeurons').onclick = () => openInLiveView('/neurons/');
    document.getElementById('cmpOpenTrace').onclick = () => openInLiveView('/trace/');

    document.getElementById('cmpDlLayers').onclick = () =>
      triggerSvgDownload(`layerscope-compare-layers-${state.metric}.svg`, latestSvgs.layers);
    document.getElementById('cmpDlDiff').onclick = () =>
      triggerSvgDownload(`layerscope-compare-diff-${state.metric}.svg`, latestSvgs.diff);
    document.getElementById('cmpDlOutcomes').onclick = () =>
      triggerSvgDownload('layerscope-compare-outcomes.svg', latestSvgs.outcomes);
    document.getElementById('cmpDlSample').onclick = () =>
      triggerSvgDownload(`layerscope-sample-${state.selectedSampleId}-${state.metric}.svg`, latestSvgs.sample);

    document.getElementById('cmpImportBtn').onclick = () => document.getElementById('cmpFile').click();
    document.getElementById('cmpFile').onchange = (e) => importFiles(e.target.files);

    document.getElementById('compareReturnBack').onclick = (e) => {
      e.preventDefault();
      if (typeof navigate === 'function') navigate('/compare/');
    };
    document.getElementById('compareReturnDismiss').onclick = () => {
      state.returnContext = null;
      updateReturnBanner('');
    };
  }

  async function enter() {
    bindEvents();
    state.returnContext = null;
    updateReturnBanner('compare');
    if (studies.has(state.studyKey)) {
      render();
      return;
    }
    if (state.loading) return;
    state.loading = true;
    const notice = document.getElementById('notice');
    if (notice) notice.textContent = 'Loading paired Digits CNN study (360 held-out images)…';
    try {
      const res = await fetch('/examples/digits-study.json');
      if (!res.ok) throw new Error('Built-in study unavailable (' + res.status + ')');
      const study = validateStudy(await res.json());
      studies.set('builtin:digits', study);
      state.studyKey = 'builtin:digits';
      syncConditionDefaults(study);
      if (notice) notice.textContent = '';
      render();
    } catch (e) {
      if (notice) notice.textContent = 'Could not load built-in study: ' + e.message;
    } finally {
      state.loading = false;
    }
  }

  return {
    engine: {
      validateStudy,
      parseStudyCsv,
      filterSamples,
      computeCohortStats,
      rankSamples,
      STRATUM_LABELS,
    },
    page: {
      enter,
      updateReturnBanner,
      getState: () => ({ ...state }),
    },
  };
});
