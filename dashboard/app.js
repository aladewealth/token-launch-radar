(function () {
  'use strict';

  const radar = window.RADAR;
  const $ = (id) => document.getElementById(id);

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtUsd(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    const abs = Math.abs(n);
    const sign = n < 0 ? '-' : '';
    if (abs >= 1e12) return sign + '$' + (abs / 1e12).toFixed(2) + 'T';
    if (abs >= 1e9) return sign + '$' + (abs / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return sign + '$' + (abs / 1e6).toFixed(2) + 'M';
    if (abs >= 1e3) return sign + '$' + (abs / 1e3).toFixed(1) + 'K';
    return sign + '$' + Math.round(abs).toLocaleString('en-US');
  }

  function fmtExactUsd(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function fmtMult(n) {
    return Number.isFinite(n) ? n.toFixed(4) + '×' : '—';
  }

  function fmtPct(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }

  function fmtAge(days, fallbackDays) {
    if (days === null || days === undefined) return 'Unlisted (' + fallbackDays + 'd eff.)';
    if (days >= 730) return (days / 365).toFixed(1) + 'y (' + days + 'd)';
    return days + 'd';
  }

  function pctClass(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return 'chg-flat';
    if (n > 0.05) return 'chg-pos';
    if (n < -0.05) return 'chg-neg';
    return 'chg-flat';
  }

  function median(nums) {
    if (!nums.length) return null;
    const s = nums.slice().sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  if (!radar || !Array.isArray(radar.rows)) {
    $('snapshot-meta').textContent = 'Missing window.RADAR data. Run main.ts to generate data.js.';
    return;
  }

  const rows = radar.rows;
  const live = (radar.live || []).map((item, i) => ({
    index: i + 1,
    slug: item.slug,
    name: item.name,
    category: item.category,
    chains: item.chains || [],
    tvl_usd: item.tvl_usd,
    mcap_usd: item.mcap_usd,
    mc_tvl: item.mcap_usd !== null && item.tvl_usd > 0 ? item.mcap_usd / item.tvl_usd : null,
    change_7d: item.change_7d,
  }));

  const model = radar.model || {};
  const maxTvl = Math.max(1, ...rows.map((r) => r.tvl_usd));
  const minSliderTvl = Math.max(1e6, Math.min(...rows.map((r) => r.tvl_usd)));

  const state = {
    tab: 'board',
    search: '',
    category: '',
    chain: '',
    minTvl: 0,
    watchlistOnly: false,
    sortKey: 'rank',
    sortDir: 'asc',
    selectedSlug: null,
    liveSearch: '',
    liveCategory: '',
    liveSortKey: 'index',
    liveSortDir: 'asc',
  };

  function sliderToTvl(val) {
    const v = Number(val);
    if (!v) return 0;
    const t = v / 100;
    const raw = minSliderTvl * Math.pow(maxTvl / minSliderTvl, t);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)) - 1);
    return Math.round(raw / mag) * mag;
  }

  function renderHeader() {
    $('model-badge').textContent = radar.model_version || 'peer-anchor-v2';
    $('snapshot-meta').textContent =
      'As of ' + radar.as_of + ' · Floor ' + fmtUsd(radar.floor_usd) + ' · Source: ' + radar.source;
    $('count-board').textContent = String(radar.board_size ?? rows.length);
    $('count-live').textContent = String(radar.live_size ?? live.length);
    if (model.watchlist_boost) {
      $('watchlist-boost-note').textContent = model.watchlist_boost + '×';
    }

    const kpis = [
      ['Board Rows', radar.board_size ?? rows.length],
      ['Watchlist', radar.watchlist_size ?? rows.filter((r) => r.watchlisted).length],
      ['Early (<Floor)', radar.early_size ?? rows.filter((r) => !r.watchlisted).length],
      ['Live Peers', radar.live_size ?? live.length],
    ];
    $('header-kpis').innerHTML = kpis
      .map(
        ([label, val]) =>
          '<div class="kpi-pill"><span class="kpi-label">' +
          esc(label) +
          '</span><span class="kpi-val">' +
          esc(val) +
          '</span></div>'
      )
      .join('');

    const chips = [
      ['Peer TVL >=', fmtUsd(model.peer_min_tvl_usd)],
      ['Min peers', model.peer_min_count],
      ['Trim', ((model.peer_trim_pct ?? 0.1) * 100).toFixed(0) + '% tails'],
      ['Peer clamp', '[' + model.peer_floor + ', ' + model.peer_cap + ']'],
      ['Growth', '1 + ' + model.growth_weight + '·tanh(Δ/' + model.growth_scale + ') [' + model.growth_floor + ', ' + model.growth_cap + ']'],
      ['Maturity', model.maturity_floor + ' + ' + model.maturity_range + '·min(age,' + model.maturity_days + 'd)/' + model.maturity_days],
      ['Unknown age', model.unknown_age_days + 'd'],
      ['Watchlist boost', model.watchlist_boost + '× (uniform curation)'],
      ['Implied cap', fmtUsd(model.implied_cap)],
    ];
    $('constants-bar').innerHTML =
      '<span class="const-title">Model Constants</span>' +
      chips
        .map(([k, v]) => '<span class="const-chip">' + esc(k) + ': <strong>' + esc(v) + '</strong></span>')
        .join('');
  }

  function populateFilters() {
    const catCounts = new Map();
    const chainCounts = new Map();
    for (const r of rows) {
      const cat = r.category || 'Uncategorized';
      catCounts.set(cat, (catCounts.get(cat) || 0) + 1);
      for (const ch of r.chains || []) {
        chainCounts.set(ch, (chainCounts.get(ch) || 0) + 1);
      }
    }
    const catSel = $('filter-category');
    [...catCounts.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .forEach(([cat, count]) => {
        const opt = document.createElement('option');
        opt.value = cat;
        opt.textContent = cat + ' (' + count + ')';
        catSel.appendChild(opt);
      });

    const chainSel = $('filter-chain');
    [...chainCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .forEach(([chain, count]) => {
        const opt = document.createElement('option');
        opt.value = chain;
        opt.textContent = chain + ' (' + count + ')';
        chainSel.appendChild(opt);
      });

    const liveCats = new Set(live.map((x) => x.category || 'Uncategorized'));
    const liveCatSel = $('live-category');
    [...liveCats]
      .sort((a, b) => a.localeCompare(b))
      .forEach((cat) => {
        const opt = document.createElement('option');
        opt.value = cat;
        opt.textContent = cat;
        liveCatSel.appendChild(opt);
      });
  }

  function compareValues(a, b, key, dir) {
    const factor = dir === 'asc' ? 1 : -1;
    let va = a[key];
    let vb = b[key];

    if (key === 'chains') {
      va = (a.chains || []).join(', ');
      vb = (b.chains || []).join(', ');
    }
    if (key === 'category') {
      va = a.category || 'Uncategorized';
      vb = b.category || 'Uncategorized';
    }

    const aNull = va === null || va === undefined;
    const bNull = vb === null || vb === undefined;
    if (aNull && bNull) return a.rank - b.rank;
    if (aNull) return 1;
    if (bNull) return -1;

    if (typeof va === 'number' && typeof vb === 'number') {
      return (va - vb) * factor || a.rank - b.rank;
    }
    return String(va).localeCompare(String(vb)) * factor || a.rank - b.rank;
  }

  function getFilteredRows() {
    const q = state.search.trim().toLowerCase();
    return rows
      .filter((r) => {
        if (state.watchlistOnly && !r.watchlisted) return false;
        if (r.tvl_usd < state.minTvl) return false;
        const cat = r.category || 'Uncategorized';
        if (state.category && cat !== state.category) return false;
        if (state.chain && !(r.chains || []).includes(state.chain)) return false;
        if (q) {
          const hay = [r.name, r.slug, cat, ...(r.chains || [])].join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => compareValues(a, b, state.sortKey, state.sortDir));
  }

  function renderChainsCell(chains) {
    if (!chains || !chains.length) return '<span class="chain-more">—</span>';
    const shown = chains.slice(0, 2);
    const extra = chains.length - shown.length;
    return (
      '<div class="chain-list" title="' +
      esc(chains.join(', ')) +
      '">' +
      shown.map((c) => '<span class="chain-pill">' + esc(c) + '</span>').join('') +
      (extra > 0 ? '<span class="chain-more">+' + extra + '</span>' : '') +
      '</div>'
    );
  }

  function renderBoard() {
    const list = getFilteredRows();
    $('filter-summary').textContent = list.length + ' of ' + rows.length + ' shown';
    const tbody = $('board-tbody');
    const empty = $('board-empty');

    if (!list.length) {
      tbody.innerHTML = '';
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    const unknownDays = model.unknown_age_days ?? 365;
    tbody.innerHTML = list
      .map((r) => {
        const selected = r.slug === state.selectedSlug ? ' is-selected' : '';
        const wl = r.watchlisted ? '<span class="wl-badge">Watchlist</span>' : '';
        return (
          '<tr data-slug="' +
          esc(r.slug) +
          '" class="' +
          selected +
          '" tabindex="0">' +
          '<td class="num rank-num">#' +
          r.rank +
          '</td>' +
          '<td><div class="proto-cell"><div class="proto-head"><span class="proto-name">' +
          esc(r.name) +
          '</span>' +
          wl +
          '</div><span class="proto-slug">' +
          esc(r.slug) +
          '</span></div></td>' +
          '<td><span class="cat-pill">' +
          esc(r.category || 'Uncategorized') +
          '</span></td>' +
          '<td>' +
          renderChainsCell(r.chains) +
          '</td>' +
          '<td class="num mono">' +
          fmtUsd(r.tvl_usd) +
          '</td>' +
          '<td class="num"><span class="chg-pill ' +
          pctClass(r.change_7d) +
          '">' +
          fmtPct(r.change_7d) +
          '</span></td>' +
          '<td class="num mono">' +
          esc(fmtAge(r.age_days, unknownDays)) +
          '</td>' +
          '<td class="num val-strong">' +
          fmtUsd(r.implied_value_usd) +
          '</td>' +
          '</tr>'
        );
      })
      .join('');
  }

  function parseFarmStep(raw) {
    const m = raw.match(/^(.*?)\s*Cost:\s*(.*?)\.\s*Time:\s*(.*?)\.?\s*$/);
    if (!m) return { body: raw, cost: null, time: null };
    return { body: m[1].trim(), cost: m[2].trim(), time: m[3].trim() };
  }

  function buildWhyRank(r) {
    const total = rows.length;
    const topPct = Math.max(1, Math.round((r.rank / total) * 100));
    const totalMult = r.peer_multiplier * r.growth_multiplier * r.maturity_multiplier * r.watchlist_multiplier;
    const drivers = [];
    if (r.tvl_usd >= 250e6) drivers.push('large TVL base (' + fmtUsd(r.tvl_usd) + ')');
    else if (r.tvl_usd >= 50e6) drivers.push('mid-scale TVL (' + fmtUsd(r.tvl_usd) + ')');
    else drivers.push('early-stage TVL (' + fmtUsd(r.tvl_usd) + ')');

    if (r.peer_multiplier >= 1.1) drivers.push('strong ' + r.peer_scope + ' peer anchor (' + fmtMult(r.peer_multiplier) + ')');
    else if (r.peer_multiplier < 0.7) drivers.push('conservative ' + r.peer_scope + ' peer discount (' + fmtMult(r.peer_multiplier) + ')');

    if (r.growth_multiplier >= 1.05) drivers.push('positive 7d momentum (' + fmtPct(r.change_7d) + ')');
    else if (r.growth_multiplier <= 0.95) drivers.push('7d TVL contraction (' + fmtPct(r.change_7d) + ')');

    if (r.watchlisted) drivers.push('uniform ' + fmtMult(r.watchlist_multiplier) + ' watchlist curation signal');

    return (
      'Ranks #' +
      r.rank +
      ' of ' +
      total +
      ' (top ' +
      topPct +
      '%) with a ' +
      totalMult.toFixed(3) +
      '× combined multiplier on ' +
      drivers.join(', ') +
      '.'
    );
  }

  function renderDetail(slug) {
    const layout = $('board-layout');
    const drawer = $('detail-drawer');
    const content = $('detail-content');

    if (!slug) {
      layout.classList.remove('has-detail');
      drawer.classList.add('hidden');
      content.innerHTML = '';
      return;
    }

    const r = rows.find((x) => x.slug === slug);
    if (!r) return;

    layout.classList.add('has-detail');
    drawer.classList.remove('hidden');

    const unknownDays = model.unknown_age_days ?? 365;
    const effAge = r.age_days === null ? unknownDays : r.age_days;
    const peerDesc =
      r.peer_scope === 'category'
        ? 'Category peers (' + r.peer_count + ' live ' + (r.category || '') + ' protocols >= ' + fmtUsd(model.peer_min_tvl_usd) + ' TVL): trimmed median ' + fmtMult(r.peer_raw_median) + ' -> ' + fmtMult(r.peer_multiplier) + '.'
        : r.peer_scope === 'global'
          ? 'Fewer than ' + (model.peer_min_count ?? 3) + ' qualifying category peers; used global trimmed median (' + fmtMult(r.peer_raw_median) + ' across ' + r.peer_count + ' live peers) shrunk halfway toward 1.0 -> ' + fmtMult(r.peer_multiplier) + '.'
          : 'Default fallback peer multiple of 1.0000×.';

    const stepsHtml = (r.farm_steps || [])
      .map((raw, idx) => {
        const s = parseFarmStep(raw);
        return (
          '<li class="farm-step">' +
          '<div class="step-num">' +
          (idx + 1) +
          '</div>' +
          '<div class="step-body">' +
          '<div>' +
          esc(s.body) +
          '</div>' +
          (s.cost || s.time
            ? '<div class="step-chips">' +
              (s.cost ? '<span class="chip-cost">Cost: ' + esc(s.cost) + '</span>' : '') +
              (s.time ? '<span class="chip-time">Time: ' + esc(s.time) + '</span>' : '') +
              '</div>'
            : '') +
          '</div>' +
          '</li>'
        );
      })
      .join('');

    const peerChips = (r.peer_names || []).length
      ? r.peer_names.map((name) => '<span class="peer-chip">' + esc(name) + '</span>').join('')
      : '<span class="chain-more">No live peer names listed</span>';

    content.innerHTML =
      '<div class="detail-top">' +
      '<div>' +
      '<span class="detail-rank">Rank #' +
      r.rank +
      '</span> ' +
      (r.watchlisted ? '<span class="wl-badge">Watchlisted</span>' : '') +
      '<h2 class="detail-title">' +
      esc(r.name) +
      '</h2>' +
      '<div class="detail-sub">' +
      '<span class="cat-pill">' +
      esc(r.category || 'Uncategorized') +
      '</span>' +
      '<span class="mono">' +
      esc(r.slug) +
      '</span>' +
      '<span>Listed: ' +
      esc(r.listed_at || 'Unlisted') +
      ' (' +
      esc(fmtAge(r.age_days, unknownDays)) +
      ')</span>' +
      '</div>' +
      '<div class="chain-list" style="margin-top:8px;max-width:none;">' +
      (r.chains || []).map((c) => '<span class="chain-pill">' + esc(c) + '</span>').join('') +
      '</div>' +
      '</div>' +
      '<button type="button" class="detail-close" id="detail-close" aria-label="Close detail panel">×</button>' +
      '</div>' +
      '<div class="detail-section">' +
      '<h3 class="section-label">Why This Rank</h3>' +
      '<div class="why-box">' +
      esc(buildWhyRank(r)) +
      '</div>' +
      '</div>' +
      '<div class="detail-section">' +
      '<h3 class="section-label">Model Arithmetic (' +
      esc(radar.model_version || 'peer-anchor-v2') +
      ')</h3>' +
      '<div class="eq-card">' +
      '<div class="eq-row">' +
      '<div class="eq-term"><span class="eq-k">TVL</span><span class="eq-v">' +
      fmtUsd(r.tvl_usd) +
      '</span></div>' +
      '<span class="eq-op">×</span>' +
      '<div class="eq-term"><span class="eq-k">Peer</span><span class="eq-v">' +
      fmtMult(r.peer_multiplier) +
      '</span></div>' +
      '<span class="eq-op">×</span>' +
      '<div class="eq-term"><span class="eq-k">Growth</span><span class="eq-v">' +
      fmtMult(r.growth_multiplier) +
      '</span></div>' +
      '<span class="eq-op">×</span>' +
      '<div class="eq-term"><span class="eq-k">Maturity</span><span class="eq-v">' +
      fmtMult(r.maturity_multiplier) +
      '</span></div>' +
      '<span class="eq-op">×</span>' +
      '<div class="eq-term"><span class="eq-k">Watchlist</span><span class="eq-v">' +
      fmtMult(r.watchlist_multiplier) +
      '</span></div>' +
      '<span class="eq-op">=</span>' +
      '<div class="eq-term is-result"><span class="eq-k">Implied</span><span class="eq-v">' +
      fmtUsd(r.implied_value_usd) +
      '</span></div>' +
      '</div>' +
      '<div class="eq-notes">' +
      '<div>Exact: <span class="mono">' +
      fmtExactUsd(r.tvl_usd) +
      ' × ' +
      r.peer_multiplier.toFixed(4) +
      ' × ' +
      r.growth_multiplier.toFixed(4) +
      ' × ' +
      r.maturity_multiplier.toFixed(4) +
      ' × ' +
      r.watchlist_multiplier.toFixed(2) +
      ' ≈ ' +
      fmtExactUsd(r.implied_value_usd) +
      '</span></div>' +
      '<div>Inputs: 7d Δ ' +
      esc(fmtPct(r.change_7d)) +
      (r.change_7d === null ? ' (treated as 0%)' : '') +
      ' · effective age ' +
      effAge +
      'd' +
      (r.age_days === null ? ' (unknown age fallback)' : '') +
      ' · ' +
      (r.watchlisted ? 'watchlisted (' + r.watchlist_multiplier + '× structural curation signal)' : 'not watchlisted (1.00×)') +
      '</div>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="detail-section">' +
      '<h3 class="section-label">Peer Anchor Set</h3>' +
      '<div class="peer-card">' +
      '<div class="peer-meta">' +
      esc(peerDesc) +
      '</div>' +
      '<div class="peer-chips">' +
      peerChips +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="detail-section">' +
      '<h3 class="section-label">Farm Plan (' +
      (r.farm_steps || []).length +
      ' Steps)</h3>' +
      '<ol class="farm-list">' +
      stepsHtml +
      '</ol>' +
      '</div>';

    $('detail-close').addEventListener('click', () => {
      state.selectedSlug = null;
      renderBoard();
      renderDetail(null);
    });
  }

  function renderLive() {
    const q = state.liveSearch.trim().toLowerCase();
    const filtered = live
      .filter((item) => {
        const cat = item.category || 'Uncategorized';
        if (state.liveCategory && cat !== state.liveCategory) return false;
        if (q) {
          const hay = [item.name, item.slug, cat, ...(item.chains || [])].join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => compareValues(a, b, state.liveSortKey, state.liveSortDir));

    const totalMcap = live.reduce((s, x) => s + (x.mcap_usd || 0), 0);
    const totalTvl = live.reduce((s, x) => s + (x.tvl_usd || 0), 0);
    const medRatio = median(live.map((x) => x.mc_tvl).filter((x) => x !== null));

    $('live-summary').innerHTML = [
      ['Live Benchmarks', live.length + ' protocols'],
      ['Combined Market Cap', fmtUsd(totalMcap)],
      ['Combined TVL', fmtUsd(totalTvl)],
      ['Median MC / TVL', medRatio !== null ? medRatio.toFixed(2) + '×' : '—'],
    ]
      .map(
        ([k, v]) =>
          '<div class="summary-card"><span class="kpi-label">' +
          esc(k) +
          '</span><span class="kpi-val">' +
          esc(v) +
          '</span></div>'
      )
      .join('');

    $('live-summary-count').textContent = filtered.length + ' of ' + live.length + ' live tokens';

    $('live-tbody').innerHTML = filtered
      .map((item) => {
        const ratio = item.mc_tvl !== null ? item.mc_tvl.toFixed(2) + '×' : '—';
        return (
          '<tr>' +
          '<td class="num rank-num">' +
          item.index +
          '</td>' +
          '<td><div class="proto-cell"><span class="proto-name">' +
          esc(item.name) +
          '</span><span class="proto-slug">' +
          esc(item.slug) +
          '</span></div></td>' +
          '<td><span class="cat-pill">' +
          esc(item.category || 'Uncategorized') +
          '</span></td>' +
          '<td>' +
          renderChainsCell(item.chains) +
          '</td>' +
          '<td class="num mono">' +
          fmtUsd(item.tvl_usd) +
          '</td>' +
          '<td class="num val-strong">' +
          fmtUsd(item.mcap_usd) +
          '</td>' +
          '<td class="num"><span class="ratio-pill">' +
          esc(ratio) +
          '</span></td>' +
          '<td class="num"><span class="chg-pill ' +
          pctClass(item.change_7d) +
          '">' +
          fmtPct(item.change_7d) +
          '</span></td>' +
          '</tr>'
        );
      })
      .join('');
  }

  function updateSortHeaders(tableId, attr, activeKey, activeDir) {
    document.querySelectorAll('#' + tableId + ' th[' + attr + ']').forEach((th) => {
      th.classList.remove('is-sorted', 'asc', 'desc');
      if (th.getAttribute(attr) === activeKey) {
        th.classList.add('is-sorted', activeDir);
      }
    });
  }

  function selectRow(slug) {
    state.selectedSlug = state.selectedSlug === slug ? null : slug;
    renderBoard();
    renderDetail(state.selectedSlug);
  }

  function safeDecode(s) {
    try { return decodeURIComponent(s); } catch { return s; }
  }

  function setSelectFilter(id, key, raw) {
    const sel = $(id);
    const opts = Array.from((sel && (sel.options || sel.children)) || []);
    const low = raw.toLowerCase();
    const hit = opts.find((o) => o.value === raw) || opts.find((o) => String(o.value || '').toLowerCase() === low);
    const val = hit ? hit.value : raw;
    state[key] = val;
    sel.value = val;
  }

  function setTab(tab) {
    state.tab = tab === 'live' ? 'live' : 'board';
    document.querySelectorAll('.tab-btn').forEach((b) => {
      const active = b.getAttribute('data-tab') === state.tab;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    $('view-board').classList.toggle('hidden', state.tab !== 'board');
    $('view-live').classList.toggle('hidden', state.tab !== 'live');
  }

  function setWatchlistOnly(on) {
    state.watchlistOnly = Boolean(on);
    const btn = $('filter-watchlist');
    btn.classList.toggle('is-active', state.watchlistOnly);
    btn.setAttribute('aria-pressed', String(state.watchlistOnly));
  }

  function applyHash(rawHash, resetFirst) {
    if (resetFirst) {
      setTab('board');
      setSelectFilter('filter-category', 'category', '');
      setSelectFilter('filter-chain', 'chain', '');
      setWatchlistOnly(false);
      state.selectedSlug = null;
    }
    const clean = String(rawHash || '').replace(/^#\/?/, '').trim();
    if (!clean) return;
    for (const part of clean.split(',')) {
      const tok = part.trim().replace(/^\/+/, '');
      if (!tok) continue;
      if (tok === 'live' || tok === 'board') setTab(tok);
      else if (tok === 'filter/watchlist') setWatchlistOnly(true);
      else if (tok.startsWith('filter/category/')) setSelectFilter('filter-category', 'category', safeDecode(tok.slice(16)));
      else if (tok.startsWith('filter/chain/')) setSelectFilter('filter-chain', 'chain', safeDecode(tok.slice(13)));
      else if (tok.startsWith('detail/')) {
        const slug = safeDecode(tok.slice(7));
        const hit = rows.find((r) => r.slug === slug);
        if (hit) state.selectedSlug = hit.slug;
      }
    }
  }

  function bindEvents() {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-tab');
        if (tab !== state.tab) setTab(tab);
      });
    });

    $('filter-search').addEventListener('input', (e) => {
      state.search = e.target.value;
      renderBoard();
    });
    $('filter-category').addEventListener('change', (e) => {
      state.category = e.target.value;
      renderBoard();
    });
    $('filter-chain').addEventListener('change', (e) => {
      state.chain = e.target.value;
      renderBoard();
    });
    $('filter-tvl').addEventListener('input', (e) => {
      state.minTvl = sliderToTvl(e.target.value);
      $('tvl-readout').textContent = state.minTvl ? fmtUsd(state.minTvl) : '$0';
      renderBoard();
    });
    $('filter-watchlist').addEventListener('click', () => {
      setWatchlistOnly(!state.watchlistOnly);
      renderBoard();
    });
    $('btn-reset').addEventListener('click', () => {
      state.search = '';
      state.category = '';
      state.chain = '';
      state.minTvl = 0;
      $('filter-search').value = '';
      $('filter-category').value = '';
      $('filter-chain').value = '';
      $('filter-tvl').value = '0';
      $('tvl-readout').textContent = '$0';
      setWatchlistOnly(false);
      renderBoard();
    });

    document.querySelectorAll('#board-table th[data-sort]').forEach((th) => {
      const handleSort = () => {
        const key = th.getAttribute('data-sort');
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sortKey = key;
          state.sortDir = key === 'rank' || key === 'name' || key === 'category' || key === 'chains' ? 'asc' : 'desc';
        }
        updateSortHeaders('board-table', 'data-sort', state.sortKey, state.sortDir);
        renderBoard();
      };
      th.addEventListener('click', handleSort);
      th.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleSort();
        }
      });
    });

    $('board-tbody').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-slug]');
      if (tr) selectRow(tr.getAttribute('data-slug'));
    });

    $('board-tbody').addEventListener('keydown', (e) => {
      const tr = e.target.closest('tr[data-slug]');
      if (!tr) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectRow(tr.getAttribute('data-slug'));
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.selectedSlug) {
        state.selectedSlug = null;
        renderBoard();
        renderDetail(null);
      }
    });

    $('live-search').addEventListener('input', (e) => {
      state.liveSearch = e.target.value;
      renderLive();
    });
    $('live-category').addEventListener('change', (e) => {
      state.liveCategory = e.target.value;
      renderLive();
    });

    document.querySelectorAll('#live-table th[data-live-sort]').forEach((th) => {
      const handleLiveSort = () => {
        const key = th.getAttribute('data-live-sort');
        if (state.liveSortKey === key) {
          state.liveSortDir = state.liveSortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.liveSortKey = key;
          state.liveSortDir = key === 'index' || key === 'name' || key === 'category' || key === 'chains' ? 'asc' : 'desc';
        }
        updateSortHeaders('live-table', 'data-live-sort', state.liveSortKey, state.liveSortDir);
        renderLive();
      };
      th.addEventListener('click', handleLiveSort);
      th.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleLiveSort();
        }
      });
    });
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('hashchange', () => {
        applyHash((window.location && window.location.hash) || '', true);
        renderBoard();
        renderDetail(state.selectedSlug);
      });
    }
  }

  renderHeader();
  populateFilters();
  bindEvents();
  applyHash((window.location && window.location.hash) || '', false);
  renderBoard();
  renderLive();
  if (state.selectedSlug) renderDetail(state.selectedSlug);
})();
