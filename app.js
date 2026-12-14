(() => {
  "use strict";

  const API_BASE = "https://forever-ah.com";
  const FALLBACK_ICON =
    "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 40 40%22%3E%3Crect width=%2240%22 height=%2240%22 rx=%228%22 fill=%22%231c222b%22/%3E%3Ccircle cx=%2220%22 cy=%2220%22 r=%2211%22 fill=%22%23f0b429%22/%3E%3C/svg%3E";

  const STORAGE_WATCHLIST = "fah_eu_watchlist_v1";
  const STORAGE_HOUSE = "fah_eu_house_v3";
  const STORAGE_CACHE = "fah_eu_cache_v4";
  const STORAGE_SNAPSHOTS = "fah_eu_snapshots_v4";
  const STORAGE_BUDGET = "fah_eu_budget_v1";

  const CACHE_TTL_MS = 55 * 60 * 1000; // 55 min cache (API refreshes ~hourly)
  const MIN_REQUEST_GAP_MS = 1050;     // Polite ~1 request/sec spacing

  const DEFAULT_WATCHLIST = [
    { id: 13468, name: "Black Lotus", note: "Flask reagent" },
    { id: 12360, name: "Arcanite Bar", note: "Transmute CD" },
    { id: 14344, name: "Large Brilliant Shard", note: "Endgame enchanting" },
    { id: 13463, name: "Dreamfoil", note: "Raid elixirs" },
    { id: 13466, name: "Plaguebloom", note: "Mongoose / Titans" },
    { id: 13510, name: "Flask of the Titans", note: "Tank raid flask" }
  ];

  // --- App State ---
  const state = {
    activeTab: "watchlist",
    houseKey: localStorage.getItem(STORAGE_HOUSE) || "",
    houses: [],
    watchlist: loadWatchlist(),
    pricesById: {},
    selectedItemId: null,
    selectedItemMeta: null,
    selectedDays: 180,
    lastRefreshAt: null,
    chartInstance: null,
    searchTimer: null,
    heatmapCellsByKey: {},

    // Deal Finder State
    budgetGold: loadSavedBudget(),
    budgetCapFraction: 0.35,
    dealMode: "market",
    minDiscountPct: 20,
    dealSort: "profit",
    dealSearch: "",
    dealsRawByMode: { market: null, vendor: null },

    // Crafting Profit State
    craftProfession: "171", // Alchemy
    craftFitBudget: true,
    craftProfitOnly: true,
    craftSort: "profit",
    craftSearch: "",
    craftRawByProf: {}
  };

  // --- DOM Elements ---
  const el = {
    app: document.getElementById("app"),
    statusText: document.getElementById("statusText"),
    houseSelect: document.getElementById("houseSelect"),
    refreshBtn: document.getElementById("refreshBtn"),
    syncBtn: document.getElementById("syncBtn"),
    addItemBtn: document.getElementById("addItemBtn"),
    emptyAddBtn: document.getElementById("emptyAddBtn"),
    errorBanner: document.getElementById("errorBanner"),

    // Tabs
    tabWatchlist: document.getElementById("tabWatchlist"),
    tabDeals: document.getElementById("tabDeals"),
    tabCrafting: document.getElementById("tabCrafting"),

    // Watchlist & Detail
    watchlistCount: document.getElementById("watchlistCount"),
    watchlistEl: document.getElementById("watchlistEl"),
    emptyWatchlist: document.getElementById("emptyWatchlist"),
    mobileBackBtn: document.getElementById("mobileBackBtn"),
    detailPlaceholder: document.getElementById("detailPlaceholder"),
    detailContent: document.getElementById("detailContent"),
    detailIcon: document.getElementById("detailIcon"),
    detailName: document.getElementById("detailName"),
    detailMeta: document.getElementById("detailMeta"),
    detailCurrentPrice: document.getElementById("detailCurrentPrice"),
    detailTrend: document.getElementById("detailTrend"),
    detailWatchBtn: document.getElementById("detailWatchBtn"),
    rangeSubtitle: document.getElementById("rangeSubtitle"),
    chartCanvas: document.getElementById("priceChart"),
    chartOverlay: document.getElementById("chartOverlay"),
    periodLow: document.getElementById("periodLow"),
    periodAvg: document.getElementById("periodAvg"),
    periodHigh: document.getElementById("periodHigh"),
    metricLowest: document.getElementById("metricLowest"),
    metricMarket: document.getElementById("metricMarket"),
    metric60d: document.getElementById("metric60d"),
    metricMedian: document.getElementById("metricMedian"),
    metricSold: document.getElementById("metricSold"),
    metricVendor: document.getElementById("metricVendor"),

    // Deal Finder
    budgetInput: document.getElementById("budgetInput"),
    budgetCapSelect: document.getElementById("budgetCapSelect"),
    dealModeMarketBtn: document.getElementById("dealModeMarketBtn"),
    dealModeVendorBtn: document.getElementById("dealModeVendorBtn"),
    dealDiscountSelect: document.getElementById("dealDiscountSelect"),
    dealSortSelect: document.getElementById("dealSortSelect"),
    dealSearchInput: document.getElementById("dealSearchInput"),
    dealRefreshBtn: document.getElementById("dealRefreshBtn"),
    dealSummaryText: document.getElementById("dealSummaryText"),
    dealsList: document.getElementById("dealsList"),
    dealsEmpty: document.getElementById("dealsEmpty"),

    // Crafting Profit
    craftProfSelect: document.getElementById("craftProfSelect"),
    craftBudgetToggle: document.getElementById("craftBudgetToggle"),
    craftBudgetLabel: document.getElementById("craftBudgetLabel"),
    craftProfitOnlyToggle: document.getElementById("craftProfitOnlyToggle"),
    craftSortSelect: document.getElementById("craftSortSelect"),
    craftSearchInput: document.getElementById("craftSearchInput"),
    craftRefreshBtn: document.getElementById("craftRefreshBtn"),
    craftSummaryText: document.getElementById("craftSummaryText"),
    craftList: document.getElementById("craftList"),
    craftEmpty: document.getElementById("craftEmpty"),

    // Modals
    searchModal: document.getElementById("searchModal"),
    closeSearchBtn: document.getElementById("closeSearchBtn"),
    searchInput: document.getElementById("searchInput"),
    searchStatus: document.getElementById("searchStatus"),
    searchResults: document.getElementById("searchResults"),
    syncModal: document.getElementById("syncModal"),
    closeSyncBtn: document.getElementById("closeSyncBtn"),
    syncCodeBox: document.getElementById("syncCodeBox"),
    copySyncBtn: document.getElementById("copySyncBtn"),
    importSyncBtn: document.getElementById("importSyncBtn"),
    syncFeedback: document.getElementById("syncFeedback")
  };

  // --- Non-Null Merge Helper ---
  function mergeStats(prev, next) {
    const out = { ...(prev || {}) };
    if (!next || typeof next !== "object") return out;
    for (const [k, v] of Object.entries(next)) {
      if (v !== null && v !== undefined) {
        out[k] = v;
      }
    }
    return out;
  }

  // --- Inject "My 7d Market Value" Tile Next to 14d Market Value ---
  function ensureCustomMarketTile() {
    let valEl = document.getElementById("metricMy7d");
    let subEl = document.getElementById("metricMy7dSub");
    if (valEl && subEl) return { valEl, subEl };

    const marketTile = el.metricMarket?.closest(".metric-tile");
    if (!marketTile || !marketTile.parentElement) return { valEl: null, subEl: null };

    const tile = document.createElement("div");
    tile.className = "metric-tile";
    tile.style.borderColor = "rgba(63, 185, 80, 0.5)";
    tile.innerHTML = `
      <span class="muted" style="color:#3fb950;font-weight:600;">My 7d Market Value</span>
      <strong id="metricMy7d">—</strong>
      <span id="metricMy7dSub" class="muted" style="font-size:0.72rem;">Median of p10/min</span>
    `;
    marketTile.insertAdjacentElement("afterend", tile);

    return {
      valEl: document.getElementById("metricMy7d"),
      subEl: document.getElementById("metricMy7dSub")
    };
  }

  // --- Inject 7-Day × 24-Hour Price Heat Map Card & Styles (No HTML/CSS Edit Needed) ---
  function ensureHeatmapUI() {
    if (!document.getElementById("fahHeatmapStyles")) {
      const style = document.createElement("style");
      style.id = "fahHeatmapStyles";
      style.textContent = `
        .hm-head {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          margin-bottom: 10px;
        }
        .hm-head h3 {
          margin: 0 0 2px;
          font-size: 0.98rem;
        }
        .hm-legend {
          display: flex;
          align-items: center;
          gap: 7px;
          font-size: 0.74rem;
          color: var(--muted);
          font-variant-numeric: tabular-nums;
        }
        .hm-legend-bar {
          width: 96px;
          height: 10px;
          border-radius: 999px;
          border: 1px solid rgba(255, 255, 255, 0.14);
          background: linear-gradient(
            90deg,
            hsl(46, 95%, 88%) 0%,
            hsl(40, 92%, 72%) 25%,
            hsl(34, 88%, 56%) 50%,
            hsl(28, 85%, 40%) 75%,
            hsl(22, 82%, 24%) 100%
          );
        }
        .hm-scroll {
          overflow-x: auto;
          padding-bottom: 4px;
        }
        .hm-grid {
          display: grid;
          grid-template-columns: 58px repeat(24, minmax(18px, 1fr));
          gap: 3px;
          min-width: 530px;
          align-items: center;
        }
        .hm-hour-label {
          text-align: center;
          font-size: 0.67rem;
          color: var(--muted);
          font-variant-numeric: tabular-nums;
          padding-bottom: 2px;
        }
        .hm-day-label {
          font-size: 0.73rem;
          color: var(--muted);
          font-variant-numeric: tabular-nums;
          white-space: nowrap;
          padding-right: 4px;
        }
        .hm-cell {
          aspect-ratio: 1 / 1;
          min-height: 18px;
          border-radius: 4px;
          border: 1px solid rgba(255, 255, 255, 0.08);
          cursor: pointer;
          padding: 0;
          transition: transform 0.08s ease, box-shadow 0.08s ease;
        }
        .hm-cell:hover,
        .hm-cell.hm-active {
          transform: scale(1.16);
          box-shadow: 0 0 0 2px #ffffff;
          position: relative;
          z-index: 2;
        }
        .hm-cell.hm-empty {
          background: #141920;
          border: 1px dashed #262c36;
          cursor: default;
        }
        .hm-cell.hm-empty:hover {
          transform: none;
          box-shadow: none;
        }
        .hm-readout {
          margin-top: 10px;
          padding: 8px 10px;
          background: var(--bg);
          border: 1px solid var(--border);
          border-radius: 8px;
          font-size: 0.8rem;
          color: var(--text);
          display: flex;
          flex-wrap: wrap;
          justify-content: space-between;
          gap: 8px;
          font-variant-numeric: tabular-nums;
        }
        .hm-insights {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
          gap: 8px;
          margin-top: 10px;
        }
        .hm-insight-tile {
          background: var(--bg);
          border: 1px solid var(--border);
          border-radius: 8px;
          padding: 8px 10px;
          display: flex;
          flex-direction: column;
          gap: 2px;
          font-size: 0.82rem;
        }
      `;
      document.head.appendChild(style);
    }

    let card = document.getElementById("heatmapCard");
    if (!card && el.chartCanvas) {
      const chartCard = el.chartCanvas.closest(".card");
      if (chartCard) {
        card = document.createElement("div");
        card.id = "heatmapCard";
        card.className = "card";
        card.innerHTML = `
          <div class="hm-head">
            <div>
              <h3>7-Day × 24h Price Heat Map</h3>
              <p id="hmSubtitle" class="muted">Last 7 days (local time) • Lightest = Min, Darkest = Max</p>
            </div>
            <div class="hm-legend">
              <span id="hmMinLabel">Min</span>
              <span class="hm-legend-bar" aria-hidden="true"></span>
              <span id="hmMaxLabel">Max</span>
            </div>
          </div>
          <div id="hmBody" class="hm-scroll"></div>
          <div id="hmReadout" class="hm-readout">
            <span class="muted">Hover or tap any hour square to inspect its exact price.</span>
          </div>
          <div id="hmInsights" class="hm-insights hidden"></div>
        `;
        chartCard.insertAdjacentElement("afterend", card);

        const bodyEl = card.querySelector("#hmBody");
        const readoutEl = card.querySelector("#hmReadout");
        const showCellInfo = (cellBtn) => {
          if (!cellBtn || cellBtn.classList.contains("hm-empty")) return;
          const info = state.heatmapCellsByKey[cellBtn.dataset.key];
          if (!info) return;
          bodyEl.querySelectorAll(".hm-active").forEach((c) => c.classList.remove("hm-active"));
          cellBtn.classList.add("hm-active");
          const extra = [];
          if (Number.isFinite(info.minUnit)) extra.push(`Min: ${formatGoldPlain(info.minUnit)}`);
          if (Number.isFinite(info.qty)) extra.push(`Qty: ${Math.round(info.qty).toLocaleString()}`);
          readoutEl.innerHTML = `
            <span><strong>${escapeHTML(info.dayLabel)} ${String(info.hour).padStart(2, "0")}:00–${String(info.hour).padStart(2, "0")}:59</strong></span>
            <span>Buy (p10): <strong>${formatGoldHTML(info.price)}</strong>${extra.length ? ` <span class="muted">(${escapeHTML(extra.join(" • "))})</span>` : ""}</span>
          `;
        };

        bodyEl.addEventListener("mouseover", (e) => {
          const cell = e.target.closest(".hm-cell");
          if (cell) showCellInfo(cell);
        });
        bodyEl.addEventListener("click", (e) => {
          const cell = e.target.closest(".hm-cell");
          if (cell) showCellInfo(cell);
        });
      }
    }

    return {
      card,
      subtitleEl: document.getElementById("hmSubtitle"),
      minLabelEl: document.getElementById("hmMinLabel"),
      maxLabelEl: document.getElementById("hmMaxLabel"),
      bodyEl: document.getElementById("hmBody"),
      readoutEl: document.getElementById("hmReadout"),
      insightsEl: document.getElementById("hmInsights")
    };
  }

  // Lightest shade (t=0, min price) -> Darkest shade (t=1, max price)
  function heatmapShade(t) {
    const clamped = Math.max(0, Math.min(1, t));
    const hue = 46 - clamped * 24;        // 46 (pale gold) -> 22 (deep amber)
    const sat = 95 - clamped * 13;        // 95% -> 82%
    const light = 88 - clamped * 64;      // 88% (lightest) -> 24% (darkest)
    return `hsl(${hue.toFixed(0)}, ${sat.toFixed(0)}%, ${light.toFixed(0)}%)`;
  }

  function localDayKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function setHeatmapLoading(message) {
    const ui = ensureHeatmapUI();
    if (!ui.bodyEl) return;
    ui.bodyEl.innerHTML = `<p class="muted" style="padding:14px 4px;">${escapeHTML(message)}</p>`;
    ui.insightsEl.classList.add("hidden");
    ui.minLabelEl.textContent = "Min";
    ui.maxLabelEl.textContent = "Max";
  }

  function renderHeatmap(hourlyPoints) {
    const ui = ensureHeatmapUI();
    if (!ui.bodyEl) return;

    // Build the 7 calendar days ending today (oldest top -> today bottom)
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = [];
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(today.getTime() - offset * 24 * 60 * 60 * 1000);
      const shortLabel =
        offset === 0
          ? "Today"
          : d.toLocaleDateString([], { weekday: "short", day: "2-digit" });
      const fullLabel = d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
      days.push({ key: localDayKey(d), shortLabel, fullLabel });
    }
    const daySet = new Set(days.map((d) => d.key));

    // Bucket hourly snapshots into (dayKey, hour 0..23)
    const buckets = new Map();
    for (const pt of hourlyPoints || []) {
      if (!pt.date) continue;
      const dKey = localDayKey(pt.date);
      if (!daySet.has(dKey)) continue;
      const price = pointBuyPrice(pt);
      if (!Number.isFinite(price)) continue;
      const hr = pt.date.getHours();
      const cellKey = `${dKey}_${hr}`;
      let b = buckets.get(cellKey);
      if (!b) {
        b = { sum: 0, count: 0, minSum: 0, minCount: 0, qtySum: 0, qtyCount: 0 };
        buckets.set(cellKey, b);
      }
      b.sum += price;
      b.count += 1;
      if (Number.isFinite(pt.minUnit)) {
        b.minSum += pt.minUnit;
        b.minCount += 1;
      }
      if (Number.isFinite(pt.quantity)) {
        b.qtySum += pt.quantity;
        b.qtyCount += 1;
      }
    }

    if (buckets.size === 0) {
      setHeatmapLoading("No hourly data available for the last 7 days.");
      return;
    }

    // Compute per-cell price and global min/max across all 7×24 hours
    let globalMin = Infinity;
    let globalMax = -Infinity;
    const cellValues = new Map();
    const hourSums = Array.from({ length: 24 }, () => ({ sum: 0, count: 0 }));

    for (const [cellKey, b] of buckets.entries()) {
      const avgPrice = Math.round(b.sum / b.count);
      const avgMin = b.minCount > 0 ? Math.round(b.minSum / b.minCount) : null;
      const avgQty = b.qtyCount > 0 ? b.qtySum / b.qtyCount : null;
      cellValues.set(cellKey, { price: avgPrice, minUnit: avgMin, qty: avgQty });

      if (avgPrice < globalMin) globalMin = avgPrice;
      if (avgPrice > globalMax) globalMax = avgPrice;

      const hr = Number(cellKey.split("_")[1]);
      if (Number.isInteger(hr) && hr >= 0 && hr < 24) {
        hourSums[hr].sum += avgPrice;
        hourSums[hr].count += 1;
      }
    }

    ui.minLabelEl.textContent = formatGoldPlain(globalMin);
    ui.maxLabelEl.textContent = formatGoldPlain(globalMax);

    state.heatmapCellsByKey = {};
    const span = globalMax - globalMin;

    // Build HTML grid: header row + 7 day rows × 24 hours
    const parts = [`<div class="hm-grid">`, `<div class="hm-day-label"></div>`];
    for (let h = 0; h < 24; h++) {
      parts.push(`<div class="hm-hour-label">${String(h).padStart(2, "0")}</div>`);
    }

    for (const day of days) {
      parts.push(`<div class="hm-day-label">${escapeHTML(day.shortLabel)}</div>`);
      for (let h = 0; h < 24; h++) {
        const cellKey = `${day.key}_${h}`;
        const data = cellValues.get(cellKey);
        if (!data) {
          parts.push(
            `<button type="button" class="hm-cell hm-empty" tabindex="-1" title="${escapeHTML(day.fullLabel)} ${String(h).padStart(2, "0")}:00 — No data" aria-label="No data"></button>`
          );
          continue;
        }
        const t = span > 0 ? (data.price - globalMin) / span : 0.5;
        const bg = heatmapShade(t);
        state.heatmapCellsByKey[cellKey] = {
          dayLabel: day.fullLabel,
          hour: h,
          price: data.price,
          minUnit: data.minUnit,
          qty: data.qty
        };
        const title = `${day.fullLabel} ${String(h).padStart(2, "0")}:00 — ${formatGoldPlain(data.price)}`;
        parts.push(
          `<button type="button" class="hm-cell" data-key="${escapeHTML(cellKey)}" style="background:${bg};" title="${escapeHTML(title)}" aria-label="${escapeHTML(title)}"></button>`
        );
      }
    }
    parts.push(`</div>`);

    ui.bodyEl.innerHTML = parts.join("");
    ui.readoutEl.innerHTML = `<span class="muted">Hover or tap any hour square to inspect its exact price (${buckets.size}/168 hours loaded).</span>`;

    // Find cheapest and most expensive average hours of day
    let bestBuy = null;
    let bestSell = null;
    for (let h = 0; h < 24; h++) {
      if (hourSums[h].count === 0) continue;
      const avg = Math.round(hourSums[h].sum / hourSums[h].count);
      if (!bestBuy || avg < bestBuy.avg) bestBuy = { hour: h, avg };
      if (!bestSell || avg > bestSell.avg) bestSell = { hour: h, avg };
    }

    if (bestBuy && bestSell) {
      ui.insightsEl.innerHTML = `
        <div class="hm-insight-tile">
          <span class="muted">Cheapest Hour (7d Avg)</span>
          <strong>${String(bestBuy.hour).padStart(2, "0")}:00 • ${formatGoldHTML(bestBuy.avg)}</strong>
        </div>
        <div class="hm-insight-tile">
          <span class="muted">Highest Hour (7d Avg)</span>
          <strong>${String(bestSell.hour).padStart(2, "0")}:00 • ${formatGoldHTML(bestSell.avg)}</strong>
        </div>
      `;
      ui.insightsEl.classList.remove("hidden");
    } else {
      ui.insightsEl.classList.add("hidden");
    }
  }

  // --- Conservative 7-Day Market Value Math ---
  function medianOf(nums) {
    if (!nums || nums.length === 0) return null;
    const sorted = nums.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1
      ? Math.round(sorted[mid])
      : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  }

  function computeConservative7dMV(points) {
    if (!Array.isArray(points) || points.length === 0) {
      return { value: null, count: 0, source: "" };
    }

    const cutoffMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const recent = points.filter((p) => p.date && p.date.getTime() >= cutoffMs);
    if (recent.length === 0) {
      return { value: null, count: 0, source: "" };
    }

    const values = [];
    let usedP10 = 0;
    for (const p of recent) {
      if (p.p10Unit !== null && p.p10Unit > 0) {
        values.push(p.p10Unit);
        usedP10++;
      } else if (p.minUnit !== null && p.minUnit > 0) {
        values.push(p.minUnit);
      } else if (p.price !== null && p.price > 0) {
        values.push(p.price);
      }
    }

    const value = medianOf(values);
    const source = usedP10 > 0 ? "p10" : "min";
    return { value, count: values.length, source };
  }

  // --- Rolling 3-Hour Average of p10_unit (Shared by Graph & Watchlist) ---
  function pointBuyPrice(pt) {
    return pt.p10Unit ?? pt.minUnit ?? pt.price;
  }

  function compute3hAvgP10(points, isHourly) {
    const WINDOW_MS = 3.5 * 60 * 60 * 1000; // Covers 3 hourly snapshots even with minor timestamp jitter
    return points.map((pt, idx) => {
      const baseVal = pointBuyPrice(pt);
      if (!isHourly) return baseVal;
      let sum = 0;
      let count = 0;
      for (let j = idx; j >= 0 && count < 3; j--) {
        const diffMs = pt.date.getTime() - points[j].date.getTime();
        if (diffMs > WINDOW_MS) break;
        const val = pointBuyPrice(points[j]);
        if (val !== null && val !== undefined) {
          sum += val;
          count++;
        }
      }
      return count > 0 ? Math.round(sum / count) : baseVal;
    });
  }

  function parseHistoryPoints(rawHistory) {
    const rows = unwrapArray(rawHistory, ["history", "points", "series", "items", "data", "rows"]);
    const points = [];
    for (const row of rows) {
      const date = parseTimestamp(row, ["ts", "timestamp", "bucket", "date", "time", "recorded_at", "t"]);
      const minUnit = pickNum(row, ["min_unit", "lowest_buyout", "min_buyout", "price"]);
      const p10Unit = pickNum(row, ["p10_unit", "p10"]);
      const medianVal = pickNum(row, ["median_unit", "median", "market_value"]);
      const quantity = pickNum(row, ["quantity", "qty"]);
      const price = p10Unit ?? minUnit ?? medianVal;
      if (date && price !== null) {
        points.push({ date, price, minUnit, p10Unit, medianVal, quantity });
      }
    }
    points.sort((a, b) => a.date - b.date);
    return points;
  }

  function isAvg3hFresh(stats) {
    return Boolean(
      stats &&
      stats.avg3h !== null &&
      stats.avg3h !== undefined &&
      stats.avg3hUpdatedAt &&
      Date.now() - stats.avg3hUpdatedAt < CACHE_TTL_MS
    );
  }

  // --- Rate-Limited Queue, Deduplication & Caching ---
  let requestQueue = Promise.resolve();
  let lastRequestTs = 0;
  const inFlight = new Map();

  function loadCacheStore() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_CACHE) || "{}");
    } catch {
      return {};
    }
  }

  function saveCacheEntry(key, data) {
    try {
      const store = loadCacheStore();
      store[key] = { ts: Date.now(), data };
      const keys = Object.keys(store);
      if (keys.length > 80) {
        keys.sort((a, b) => (store[a].ts || 0) - (store[b].ts || 0));
        for (const oldKey of keys.slice(0, keys.length - 80)) {
          delete store[oldKey];
        }
      }
      localStorage.setItem(STORAGE_CACHE, JSON.stringify(store));
    } catch {
      // Ignore storage quota limits
    }
  }

  function getCachedEntry(key, ttlMs = CACHE_TTL_MS) {
    const store = loadCacheStore();
    const entry = store[key];
    if (!entry) return null;
    if (Date.now() - entry.ts > ttlMs) return null;
    return entry.data;
  }

  function saveHouseSnapshot(houseKey, pricesById, ts) {
    if (!houseKey) return;
    try {
      const all = JSON.parse(localStorage.getItem(STORAGE_SNAPSHOTS) || "{}");
      all[houseKey] = { ts, pricesById };
      localStorage.setItem(STORAGE_SNAPSHOTS, JSON.stringify(all));
    } catch {
      // Ignore storage quota limits
    }
  }

  function loadHouseSnapshot(houseKey) {
    if (!houseKey) return null;
    try {
      const all = JSON.parse(localStorage.getItem(STORAGE_SNAPSHOTS) || "{}");
      return all[houseKey] || null;
    } catch {
      return null;
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function apiGet(path, { force = false, ttlMs = CACHE_TTL_MS } = {}) {
    if (!force) {
      const cached = getCachedEntry(path, ttlMs);
      if (cached !== null) return Promise.resolve(cached);
    }

    if (inFlight.has(path)) {
      return inFlight.get(path);
    }

    const run = async () => {
      const maxAttempts = 3;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const waitMs = MIN_REQUEST_GAP_MS - (Date.now() - lastRequestTs);
        if (waitMs > 0) await sleep(waitMs);
        lastRequestTs = Date.now();

        let resp;
        try {
          resp = await fetch(`${API_BASE}${path}`);
        } catch (networkErr) {
          if (attempt < maxAttempts) {
            setStatus(`Connection hiccup, retrying (${attempt}/${maxAttempts - 1})…`);
            await sleep(2000 * attempt);
            continue;
          }
          throw networkErr;
        }

        const isTransient =
          resp.status === 429 ||
          resp.status === 502 ||
          resp.status === 503 ||
          resp.status === 504;

        if (isTransient && attempt < maxAttempts) {
          const retryHeader = Number(resp.headers.get("Retry-After"));
          const backoffMs =
            Number.isFinite(retryHeader) && retryHeader > 0
              ? Math.min(retryHeader * 1000, 12000)
              : 2200 * attempt;
          setStatus(`Forever AH busy — retrying in ${Math.round(backoffMs / 1000)}s…`);
          await sleep(backoffMs);
          continue;
        }

        if (!resp.ok) {
          let detail = `HTTP ${resp.status}`;
          try {
            const text = await resp.text();
            try {
              const parsed = JSON.parse(text);
              if (parsed && parsed.error) detail = parsed.error;
            } catch {
              if (text) detail = text.slice(0, 180);
            }
          } catch {
            // keep default
          }
          const err = new Error(detail);
          err.status = resp.status;
          throw err;
        }

        const json = await resp.json();
        saveCacheEntry(path, json);
        return json;
      }

      throw new Error("Server stayed busy after retries — try again in a moment.");
    };

    const scheduled = requestQueue.then(run, run);
    requestQueue = scheduled.catch(() => {});
    inFlight.set(path, scheduled);
    scheduled.finally(() => inFlight.delete(path));
    return scheduled;
  }

  // --- Resilient JSON Field Helpers ---
  function unwrapArray(payload, keys) {
    if (Array.isArray(payload)) return payload;
    if (payload && typeof payload === "object") {
      for (const k of keys) {
        if (Array.isArray(payload[k])) return payload[k];
      }
    }
    return [];
  }

  function pickNum(obj, keys) {
    if (!obj || typeof obj !== "object") return null;
    for (const k of keys) {
      const v = obj[k];
      if (typeof v === "number" && Number.isFinite(v)) return v;
      if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) {
        return Number(v);
      }
    }
    return null;
  }

  function pickInt(obj, keys) {
    const n = pickNum(obj, keys);
    return n !== null && Number.isInteger(n) ? n : null;
  }

  function pickStr(obj, keys) {
    if (!obj || typeof obj !== "object") return null;
    for (const k of keys) {
      const v = obj[k];
      if (typeof v === "string" && v.trim() !== "") return v.trim();
      if (typeof v === "number") return String(v);
    }
    return null;
  }

  function parseTimestamp(obj, keys) {
    if (!obj || typeof obj !== "object") return null;
    for (const k of keys) {
      const v = obj[k];
      if (typeof v === "number" && Number.isFinite(v)) {
        const ms = v > 10_000_000_000 ? v : v * 1000;
        const d = new Date(ms);
        if (!Number.isNaN(d.getTime())) return d;
      }
      if (typeof v === "string" && v.trim() !== "") {
        const trimmed = v.trim();
        if (/^\d+$/.test(trimmed)) {
          const num = Number(trimmed);
          const ms = num > 10_000_000_000 ? num : num * 1000;
          const d = new Date(ms);
          if (!Number.isNaN(d.getTime())) return d;
        }
        const normalized =
          trimmed.includes(" ") && !trimmed.includes("T")
            ? trimmed.replace(" ", "T") + (trimmed.endsWith("Z") ? "" : "Z")
            : trimmed;
        const d = new Date(normalized);
        if (!Number.isNaN(d.getTime())) return d;
      }
    }
    return null;
  }

  function normalizeStats(raw, fallbackId) {
    const src = (raw && (raw.stats || raw.data)) || raw || {};
    return {
      itemId: pickNum(src, ["item_id", "itemId", "id"]) ?? fallbackId,
      lowest: pickNum(src, [
        "lowest_buyout",
        "min_unit",
        "min_buyout",
        "min_price",
        "lowest_unit",
        "lowest",
        "buyout",
        "current_price",
        "price"
      ]),
      market: pickNum(src, ["market_value", "marketValue", "market", "dbmarket"]),
      value60d: pickNum(src, ["value_60d", "sixty_day_value", "market_value_60d", "historical"]),
      median: pickNum(src, ["median", "median_unit", "median_price", "median_buyout", "p50_unit", "p50"]),
      vendor: pickNum(src, ["vendor_sell", "vendor_price", "sell_price"]),
      trend: pickNum(src, ["trend", "trend_pct", "change_pct", "change_24h"]),
      soldPerDay: pickNum(src, ["sold_per_day", "soldPerDay", "daily_sold"])
    };
  }

  function normalizeDeal(row, mode) {
    const itemObj =
      (row.item && typeof row.item === "object" ? row.item : null) ||
      (row.item_info && typeof row.item_info === "object" ? row.item_info : null) ||
      (row.auction && typeof row.auction === "object" ? row.auction : null);

    const itemId =
      pickNum(row, ["item_id", "itemId", "id", "blizzard_item_id", "entry", "item"]) ??
      pickNum(itemObj, ["id", "item_id", "itemId", "blizzard_item_id", "entry"]);

    const foundName =
      pickStr(row, ["item_name", "name", "itemName", "title", "label", "display_name"]) ??
      pickStr(itemObj, ["name", "item_name", "itemName", "title", "label", "display_name"]) ??
      (typeof row.item === "string" && Number.isNaN(Number(row.item)) ? row.item.trim() : null);

    const name =
      foundName ||
      (itemId !== null
        ? `Item #${itemId}`
        : `Unknown (${Object.keys(row).slice(0, 6).join(", ")})`);

    const qty = Math.max(1, Math.round(pickNum(row, ["quantity", "qty", "stack_size", "stack", "count"]) || 1));

    const unitPrice = pickNum(row, [
      "unit_price",
      "unit_buyout",
      "buyout_unit",
      "price_unit",
      "min_unit",
      "lowest_buyout",
      "min_buyout",
      "buyout",
      "price"
    ]);
    const totalFromApi = pickNum(row, ["total_buyout", "total_price", "total_cost"]);
    const effectiveUnit = unitPrice !== null ? unitPrice : totalFromApi !== null ? totalFromApi / qty : null;
    const totalCost = totalFromApi !== null ? totalFromApi : effectiveUnit !== null ? effectiveUnit * qty : null;

    const refUnit =
      mode === "vendor"
        ? pickNum(row, ["vendor_sell", "vendor_price", "vendor_unit", "sell_price", "reference_price", "ref_price", "market_value", "value"])
        : pickNum(row, ["market_value", "marketValue", "market_unit", "median_unit", "reference_price", "ref_price", "median", "value"]);

    let discountPct = null;
    if (effectiveUnit !== null && refUnit !== null && refUnit > 0) {
      discountPct = (1 - effectiveUnit / refUnit) * 100;
    } else {
      const apiDisc = pickNum(row, ["discount_pct", "discount_percent", "discount", "pct_below", "savings_pct"]);
      if (apiDisc !== null) {
        discountPct = apiDisc > 0 && apiDisc <= 1 ? apiDisc * 100 : apiDisc;
      }
    }

    let netProfitUnit = null;
    if (effectiveUnit !== null && refUnit !== null) {
      const netSaleUnit = mode === "vendor" ? refUnit : refUnit * 0.95;
      netProfitUnit = netSaleUnit - effectiveUnit;
    } else {
      netProfitUnit = pickNum(row, ["profit_unit", "net_profit", "profit", "savings", "margin"]);
    }

    const totalProfit =
      netProfitUnit !== null
        ? netProfitUnit * qty
        : pickNum(row, ["total_profit", "profit"]);

    const soldPerDay = pickNum(row, ["sold_per_day", "soldPerDay", "daily_sold"]);

    return {
      itemId,
      name,
      qty,
      unitPrice: effectiveUnit,
      totalCost,
      refUnit,
      discountPct,
      totalProfit,
      soldPerDay
    };
  }

  function normalizeCraft(row) {
    const itemId = pickNum(row, [
      "item_id",
      "crafted_item_id",
      "output_item_id",
      "product_item_id",
      "product_id",
      "id"
    ]);
    const name =
      pickStr(row, ["item_name", "recipe_name", "name", "crafted_item_name", "output_name"]) ||
      (itemId ? `Recipe #${itemId}` : "Unknown Recipe");

    const craftCost = pickNum(row, [
      "craft_cost",
      "crafting_cost",
      "reagent_cost",
      "material_cost",
      "mats_cost",
      "mat_cost",
      "cost"
    ]);
    const salePrice = pickNum(row, [
      "sale_price",
      "sell_price",
      "output_value",
      "market_value",
      "min_unit",
      "lowest_buyout",
      "median_unit",
      "revenue",
      "price",
      "value"
    ]);
    const apiProfit = pickNum(row, ["profit", "net_profit", "profit_copper", "margin_copper"]);
    const profit =
      apiProfit !== null
        ? apiProfit
        : craftCost !== null && salePrice !== null
          ? salePrice * 0.95 - craftCost
          : null;

    let marginPct = pickNum(row, ["margin_pct", "profit_pct", "roi_pct", "roi"]);
    if (marginPct === null && craftCost !== null && craftCost > 0 && profit !== null) {
      marginPct = (profit / craftCost) * 100;
    }

    const soldPerDay = pickNum(row, ["sold_per_day", "soldPerDay", "daily_sold"]);
    const skillLevel = pickNum(row, ["skill_level", "min_skill", "required_skill", "skill"]);
    const outputQty = Math.max(1, Math.round(pickNum(row, ["output_qty", "crafted_qty", "yield", "produces", "quantity"]) || 1));

    let reagentSummary = "";
    const rawReagents = row.reagents || row.materials || row.ingredients;
    if (Array.isArray(rawReagents) && rawReagents.length > 0) {
      reagentSummary = rawReagents
        .slice(0, 4)
        .map((r) => {
          const rName = pickStr(r, ["name", "item_name"]) || `#${r.item_id || r.id || "?"}`;
          const rQty = pickNum(r, ["quantity", "qty", "count"]) || 1;
          return `${rQty}× ${rName}`;
        })
        .join(", ");
    }

    return {
      itemId,
      name,
      craftCost,
      salePrice,
      profit,
      marginPct,
      soldPerDay,
      skillLevel,
      outputQty,
      reagentSummary
    };
  }

  // --- Formatting Helpers ---
  function escapeHTML(str) {
    return String(str ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function formatGoldPlain(copper) {
    if (copper === null || copper === undefined || !Number.isFinite(copper)) return "—";
    const sign = copper < 0 ? "-" : "";
    const abs = Math.round(Math.abs(copper));
    const g = Math.floor(abs / 10000);
    const s = Math.floor((abs % 10000) / 100);
    const c = abs % 100;
    if (g > 0) return `${sign}${g}g ${String(s).padStart(2, "0")}s ${String(c).padStart(2, "0")}c`;
    if (s > 0) return `${sign}${s}s ${String(c).padStart(2, "0")}c`;
    return `${sign}${c}c`;
  }

  function formatGoldHTML(copper) {
    if (copper === null || copper === undefined || !Number.isFinite(copper)) return "—";
    const sign = copper < 0 ? "-" : "";
    const abs = Math.round(Math.abs(copper));
    const g = Math.floor(abs / 10000);
    const s = Math.floor((abs % 10000) / 100);
    const c = abs % 100;
    const parts = [];
    if (g > 0) parts.push(`<span class="c-gold">${sign}${g}g</span>`);
    if (g > 0 || s > 0) {
      parts.push(`<span class="c-silver">${g > 0 ? String(s).padStart(2, "0") : sign + s}s</span>`);
    }
    parts.push(`<span class="c-copper">${g > 0 || s > 0 ? String(c).padStart(2, "0") : sign + c}c</span>`);
    return parts.join(" ");
  }

  function formatAxisGold(goldVal) {
    if (goldVal >= 100) return `${Math.round(goldVal)}g`;
    if (goldVal >= 1) return `${goldVal.toFixed(1)}g`;
    return `${Math.round(goldVal * 100)}s`;
  }

  function formatTrendHTML(trend) {
    if (trend === null || trend === undefined || !Number.isFinite(trend)) {
      return `<span class="trend-flat"></span>`;
    }
    const cls = trend >= 0 ? "trend-up" : "trend-down";
    const arrow = trend >= 0 ? "▲" : "▼";
    return `<span class="${cls}">${arrow} ${Math.abs(trend).toFixed(1)}%</span>`;
  }

  function itemIconURL(itemId) {
    return itemId ? `${API_BASE}/v1/items/${itemId}/icon` : FALLBACK_ICON;
  }

  function currentHouseObj() {
    return state.houses.find((h) => h.houseKey === state.houseKey) || null;
  }

  // --- Persistence ---
  function loadWatchlist() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_WATCHLIST) || "null");
      if (Array.isArray(saved) && saved.length > 0) return saved;
    } catch {
      // fall through
    }
    return DEFAULT_WATCHLIST.slice();
  }

  function saveWatchlist() {
    localStorage.setItem(STORAGE_WATCHLIST, JSON.stringify(state.watchlist));
  }

  function loadSavedBudget() {
    const raw = localStorage.getItem(STORAGE_BUDGET);
    if (raw === null) return 200;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 200;
  }

  function setBudgetGold(goldVal) {
    const clean = Number.isFinite(goldVal) && goldVal >= 0 ? Math.round(goldVal) : 0;
    state.budgetGold = clean;
    localStorage.setItem(STORAGE_BUDGET, String(clean));
    if (document.activeElement !== el.budgetInput) {
      el.budgetInput.value = clean > 0 ? String(clean) : "0";
    }
    el.craftBudgetLabel.textContent = clean > 0 ? `${clean}g` : "No Limit";

    document.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.budget) === clean);
    });

    if (state.dealsRawByMode[state.dealMode]) {
      renderDeals();
    }
    if (state.craftRawByProf[state.craftProfession]) {
      renderCrafting();
    }
  }

  // --- UI Helpers ---
  function setStatus(text) {
    el.statusText.textContent = text;
  }

  function showError(message) {
    if (!message) {
      el.errorBanner.classList.add("hidden");
      el.errorBanner.textContent = "";
      return;
    }
    el.errorBanner.textContent = `Warning: ${message}`;
    el.errorBanner.classList.remove("hidden");
  }

  function updateReadyStatus(fromCache = false) {
    const houseName = currentHouseObj()?.name || `House ${state.houseKey}`;
    if (!state.lastRefreshAt) {
      setStatus(houseName);
      return;
    }
    const timeStr = new Date(state.lastRefreshAt).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit"
    });
    setStatus(`${fromCache ? "Cached" : "Updated"} ${timeStr} • ${houseName}`);
  }

  // --- Tab Switching ---
  function switchTab(tabName) {
    state.activeTab = tabName;
    showError("");

    document.querySelectorAll(".nav-tab").forEach((btn) => {
      const isMatch = btn.dataset.tab === tabName;
      btn.classList.toggle("active", isMatch);
      btn.setAttribute("aria-selected", String(isMatch));
    });

    el.tabWatchlist.classList.toggle("hidden", tabName !== "watchlist");
    el.tabDeals.classList.toggle("hidden", tabName !== "deals");
    el.tabCrafting.classList.toggle("hidden", tabName !== "crafting");

    if (tabName === "deals") {
      loadDeals(false);
    } else if (tabName === "crafting") {
      loadCrafting(false);
    }
  }

  // --- Load EU Auction Houses ---
  async function loadEUHouses() {
    try {
      const payload = await apiGet("/v1/houses", { ttlMs: 24 * 60 * 60 * 1000 });
      const rows = unwrapArray(payload, ["houses", "data", "results"]);

      const euList = rows
        .filter((row) => String(row.region || "").toLowerCase() === "eu")
        .map((row) => {
          const hk = pickInt(row, ["house_key", "houseKey", "id"]);
          if (hk === null) return null;
          const hid = pickInt(row, ["house_id", "houseId"]);
          const name = (pickStr(row, ["name"]) || `House ${hk}`).replace(/\s+/g, " ");
          const isUnified = row.house_type === "unified" || hid === 0;
          const label = isUnified
            ? `EU — ${name} (Unified)`
            : `EU — ${name} (AH #${hid ?? hk})`;

          return {
            houseKey: String(hk),
            houseId: hid,
            name,
            label,
            isUnified
          };
        })
        .filter(Boolean);

      euList.sort((a, b) => {
        if (a.isUnified !== b.isUnified) return a.isUnified ? -1 : 1;
        if (a.name !== b.name) return a.name.localeCompare(b.name);
        return (a.houseId ?? 0) - (b.houseId ?? 0);
      });

      state.houses = euList;
    } catch (err) {
      showError(`Could not load EU auction houses: ${err.message}`);
    }

    if (state.houses.length === 0) {
      el.houseSelect.innerHTML = `<option value="">No EU houses loaded</option>`;
      state.houseKey = "";
      return;
    }

    el.houseSelect.innerHTML = state.houses
      .map((h) => `<option value="${escapeHTML(h.houseKey)}">${escapeHTML(h.label)}</option>`)
      .join("");

    if (!state.houses.some((h) => h.houseKey === state.houseKey)) {
      state.houseKey = state.houses[0].houseKey;
      localStorage.setItem(STORAGE_HOUSE, state.houseKey);
    }
    el.houseSelect.value = state.houseKey;
  }

  // --- Shared History Fetcher ---
  async function fetchItemHistory(itemId, days, resolution, { force = false } = {}) {
    const hourNowMs = Math.floor(Date.now() / (60 * 60 * 1000)) * (60 * 60 * 1000);
    const toDate = new Date(hourNowMs + 60 * 60 * 1000);
    const fromDate = new Date(hourNowMs - days * 24 * 60 * 60 * 1000);
    const qs = new URLSearchParams({
      from: fromDate.toISOString(),
      to: toDate.toISOString(),
      resolution
    });
    const basePath = `/v1/houses/${encodeURIComponent(state.houseKey)}/items/${itemId}/history`;

    let rawHistory;
    try {
      rawHistory = await apiGet(`${basePath}?${qs.toString()}`, { force });
    } catch (err) {
      if (err.status === 400) {
        rawHistory = await apiGet(`${basePath}?resolution=${resolution}`, { force });
      } else {
        throw err;
      }
    }
    return parseHistoryPoints(rawHistory);
  }

  // --- Fetch Lightweight 24h Hourly History to Compute Latest 3h Avg p10 ---
  async function fetchItem3hAvg(itemId, { force = false } = {}) {
    const targetHouse = state.houseKey;
    if (!targetHouse || !itemId) return null;
    if (!force && isAvg3hFresh(state.pricesById[itemId])) {
      return state.pricesById[itemId].avg3h;
    }

    try {
      const points = await fetchItemHistory(itemId, 1, "hour", { force });
      if (state.houseKey !== targetHouse || points.length === 0) return null;

      const plotted = compute3hAvgP10(points, true);
      const latest3h = plotted[plotted.length - 1];
      const latestPt = points[points.length - 1];

      const prev = state.pricesById[itemId] || { itemId };
      const updates = {
        itemId,
        avg3h: latest3h,
        avg3hUpdatedAt: Date.now()
      };
      if ((prev.lowest === null || prev.lowest === undefined) && latestPt) {
        const fallbackLow = latestPt.minUnit ?? latestPt.price;
        if (fallbackLow !== null) updates.lowest = fallbackLow;
      }
      if ((prev.median === null || prev.median === undefined) && latestPt && latestPt.medianVal !== null) {
        updates.median = latestPt.medianVal;
      }

      state.pricesById[itemId] = mergeStats(prev, updates);
      saveHouseSnapshot(targetHouse, state.pricesById, state.lastRefreshAt || Date.now());
      renderWatchlist();
      if (state.selectedItemId === itemId) {
        renderMetrics(state.pricesById[itemId]);
      }
      return latest3h;
    } catch {
      return null;
    }
  }

  async function refreshWatchlist3hAverages(force = false) {
    const targetHouse = state.houseKey;
    if (!targetHouse || state.watchlist.length === 0) return;

    const pending = state.watchlist.filter((item) => force || !isAvg3hFresh(state.pricesById[item.id]));
    if (pending.length === 0) return;

    for (let i = 0; i < pending.length; i++) {
      if (state.houseKey !== targetHouse) return;
      setStatus(`Calculating 3h p10 prices (${i + 1}/${pending.length})…`);
      await fetchItem3hAvg(pending[i].id, { force });
    }

    if (state.houseKey === targetHouse) {
      updateReadyStatus(false);
    }
  }

  // --- TAB 1: Watchlist & Chart ---
  async function refreshWatchlistPrices(force = false) {
    showError("");
    if (!state.houseKey) {
      setStatus("Select an EU auction house");
      return;
    }
    if (state.watchlist.length === 0) {
      renderWatchlist();
      setStatus("Watchlist is empty");
      return;
    }

    const saved = loadHouseSnapshot(state.houseKey);
    if (saved && saved.pricesById) {
      for (const [idKey, savedStats] of Object.entries(saved.pricesById)) {
        state.pricesById[idKey] = mergeStats(savedStats, state.pricesById[idKey]);
      }
      state.lastRefreshAt = saved.ts || state.lastRefreshAt;
      renderWatchlist();

      const allHaveMarket = state.watchlist.every((item) => Boolean(state.pricesById[item.id]?.lowest));
      const allHave3h = state.watchlist.every((item) => isAvg3hFresh(state.pricesById[item.id]));
      const isFresh = saved.ts && Date.now() - saved.ts < CACHE_TTL_MS;
      if (!force && isFresh && allHaveMarket && allHave3h) {
        updateReadyStatus(true);
        return;
      }
    }

    el.refreshBtn.disabled = true;
    setStatus("Fetching latest hourly EU prices…");

    try {
      const ids = state.watchlist.map((i) => i.id).join(",");
      const marketPayload = await apiGet(
        `/v1/houses/${encodeURIComponent(state.houseKey)}/market?ids=${encodeURIComponent(ids)}`,
        { force }
      );
      const rows = unwrapArray(marketPayload, ["rows", "items", "market", "entries", "data", "results"]);

      for (const row of rows) {
        const stats = normalizeStats(row, null);
        if (stats.itemId !== null) {
          state.pricesById[stats.itemId] = mergeStats(state.pricesById[stats.itemId], stats);
        }
      }

      state.lastRefreshAt = Date.now();
      saveHouseSnapshot(state.houseKey, state.pricesById, state.lastRefreshAt);
      updateReadyStatus(false);
    } catch (err) {
      showError(err.message || "Could not load Forever AH prices.");
      setStatus("Server busy — showing cached prices");
    } finally {
      el.refreshBtn.disabled = false;
      renderWatchlist();
      if (state.selectedItemId !== null && force && state.activeTab === "watchlist") {
        loadItemDetail(state.selectedItemId, state.selectedItemMeta, { force: true });
      }
    }

    refreshWatchlist3hAverages(force);
  }

  function renderWatchlist() {
    el.watchlistCount.textContent = String(state.watchlist.length);

    if (state.watchlist.length === 0) {
      el.watchlistEl.innerHTML = "";
      el.emptyWatchlist.classList.remove("hidden");
      return;
    }

    el.emptyWatchlist.classList.add("hidden");

    el.watchlistEl.innerHTML = state.watchlist
      .map((item) => {
        const s = state.pricesById[item.id];
        const hasAvg3h = s && s.avg3h !== null && s.avg3h !== undefined;
        const primaryPrice = s ? (s.avg3h ?? s.lowest ?? s.market ?? s.median) : null;
        const isActive = item.id === state.selectedItemId ? "active" : "";
        const subParts = [];
        if (item.note) subParts.push(escapeHTML(item.note));
        if (s && Number.isFinite(s.soldPerDay)) subParts.push(`${s.soldPerDay.toFixed(1)} sold/day`);
        if (subParts.length === 0) subParts.push(`ID ${item.id}`);

        let secondaryHTML = `<span class="trend-flat"></span>`;
        if (s && Number.isFinite(s.mv7d)) {
          secondaryHTML = `<span class="trend-flat" style="color:#3fb950;">7d MV ${formatGoldPlain(s.mv7d)}</span>`;
        } else if (hasAvg3h) {
          secondaryHTML = `<span class="trend-flat">3h p10</span>`;
        } else if (s && Number.isFinite(s.trend)) {
          secondaryHTML = formatTrendHTML(s.trend);
        } else if (s && Number.isFinite(s.market) && Number.isFinite(s.lowest)) {
          secondaryHTML = `<span class="trend-flat">14d MV ${formatGoldPlain(s.market)}</span>`;
        }

        return `
          <li class="watch-item ${isActive}" data-id="${item.id}">
            <img class="item-icon" crossorigin="anonymous" src="${itemIconURL(item.id)}" onerror="this.onerror=null;this.src='${FALLBACK_ICON}'" alt="" loading="lazy" />
            <div class="watch-info">
              <div class="watch-name">${escapeHTML(item.name)}</div>
              <div class="watch-sub">${subParts.join(" • ")}</div>
            </div>
            <div class="watch-price-col">
              <div class="price-text" title="${hasAvg3h ? "3-hour average p10 buy price" : "Loading 3-hour p10 average…"}">${primaryPrice !== null ? formatGoldHTML(primaryPrice) : "—"}</div>
              <div>${secondaryHTML}</div>
            </div>
            <button class="remove-btn" type="button" data-remove="${item.id}" title="Remove item" aria-label="Remove ${escapeHTML(item.name)}">✕</button>
          </li>
        `;
      })
      .join("");
  }

  function openItemChart(itemId, itemName, openMobileView = true) {
    if (!itemId) return;
    const existing = state.watchlist.find((i) => i.id === itemId);
    state.selectedItemId = itemId;
    state.selectedItemMeta = existing || { id: itemId, name: itemName || `Item #${itemId}`, note: "" };

    if (state.activeTab !== "watchlist") {
      switchTab("watchlist");
    }
    if (openMobileView) {
      el.app.classList.add("mobile-detail-open");
    }
    renderWatchlist();
    loadItemDetail(itemId, state.selectedItemMeta, { force: false });
  }

  function applyHourlyStatsFromPoints(itemId, hourlyPoints, force) {
    if (!hourlyPoints || hourlyPoints.length === 0) return;
    const calc7d = computeConservative7dMV(hourlyPoints);
    const plotted3h = compute3hAvgP10(hourlyPoints, true);
    const latest3h = plotted3h[plotted3h.length - 1];
    const latestPt = hourlyPoints[hourlyPoints.length - 1];
    const prev = state.pricesById[itemId] || { itemId };
    const updates = { itemId };

    if (Number.isFinite(latest3h)) {
      updates.avg3h = latest3h;
      updates.avg3hUpdatedAt = Date.now();
    }
    if ((prev.lowest === null || prev.lowest === undefined) && latestPt) {
      const fallbackLow = latestPt.minUnit ?? latestPt.price;
      if (fallbackLow !== null) updates.lowest = fallbackLow;
    }
    if ((prev.median === null || prev.median === undefined) && latestPt && latestPt.medianVal !== null) {
      updates.median = latestPt.medianVal;
    }

    const prevFresh = prev.mv7dUpdatedAt && Date.now() - prev.mv7dUpdatedAt < CACHE_TTL_MS;
    const shouldUpdate7d =
      calc7d.value !== null &&
      (force || !prevFresh || !prev.mv7d || calc7d.count >= (prev.mv7dCount || 0));

    if (shouldUpdate7d) {
      updates.mv7d = calc7d.value;
      updates.mv7dCount = calc7d.count;
      updates.mv7dSource = calc7d.source;
      updates.mv7dUpdatedAt = Date.now();
    }

    if (Object.keys(updates).length > 1) {
      state.pricesById[itemId] = mergeStats(prev, updates);
      saveHouseSnapshot(state.houseKey, state.pricesById, state.lastRefreshAt || Date.now());
      renderMetrics(state.pricesById[itemId]);
      renderWatchlist();
    }
  }

  async function loadItemDetail(itemId, metaObj, { force = false } = {}) {
    const item = state.watchlist.find((i) => i.id === itemId) || metaObj;
    if (!item || !state.houseKey) return;

    ensureCustomMarketTile();
    ensureHeatmapUI();

    el.detailPlaceholder.classList.add("hidden");
    el.detailContent.classList.remove("hidden");

    const isWatched = state.watchlist.some((w) => w.id === item.id);
    el.detailWatchBtn.classList.toggle("hidden", isWatched);

    el.detailIcon.crossOrigin = "anonymous";
    el.detailIcon.onerror = () => {
      el.detailIcon.onerror = null;
      el.detailIcon.src = FALLBACK_ICON;
    };
    el.detailIcon.src = itemIconURL(item.id);
    el.detailName.textContent = item.name;
    el.detailMeta.textContent = `Item ID: ${item.id} • ${currentHouseObj()?.label || `House ${state.houseKey}`}`;

    renderMetrics(state.pricesById[item.id]);

    el.chartOverlay.textContent = "Loading price history…";
    el.chartOverlay.classList.remove("hidden");
    setHeatmapLoading("Loading 7-day × 24h heat map…");

    const days = state.selectedDays;
    const isHourly = days <= 60;
    const resolution = isHourly ? "hour" : "day";
    el.rangeSubtitle.textContent = isHourly
      ? `Last ${days} days (3-hour avg p10 buy price)`
      : "Up to 6 months (daily p10 buy price — switch to 7D/30D/60D for 3h avg)";

    try {
      const points = await fetchItemHistory(item.id, days, resolution, { force });
      if (state.selectedItemId !== item.id) return;

      if (isHourly) {
        applyHourlyStatsFromPoints(item.id, points, force);
        renderHeatmap(points);
      } else {
        const calc7d = computeConservative7dMV(points);
        const latestPt = points.length > 0 ? points[points.length - 1] : null;
        const prev = state.pricesById[item.id] || { itemId: item.id };
        const updates = { itemId: item.id };

        if ((prev.lowest === null || prev.lowest === undefined) && latestPt) {
          const fallbackLow = latestPt.minUnit ?? latestPt.price;
          if (fallbackLow !== null) updates.lowest = fallbackLow;
        }
        if ((prev.median === null || prev.median === undefined) && latestPt && latestPt.medianVal !== null) {
          updates.median = latestPt.medianVal;
        }
        if (calc7d.value !== null && (!prev.mv7d || calc7d.count >= (prev.mv7dCount || 0))) {
          updates.mv7d = calc7d.value;
          updates.mv7dCount = calc7d.count;
          updates.mv7dSource = calc7d.source;
          updates.mv7dUpdatedAt = Date.now();
        }
        if (Object.keys(updates).length > 1) {
          state.pricesById[item.id] = mergeStats(prev, updates);
          saveHouseSnapshot(state.houseKey, state.pricesById, state.lastRefreshAt || Date.now());
          renderMetrics(state.pricesById[item.id]);
          renderWatchlist();
        }
      }

      const active7d = state.pricesById[item.id]?.mv7d ?? null;

      if (points.length === 0) {
        clearChart("No historical points returned for this timeframe.");
      } else {
        el.chartOverlay.classList.add("hidden");
        renderChart(points, days, active7d);
      }

      // On 6M (daily) view, fetch the 7-day hourly slice so the Heat Map, 7d MV & 3h avg all populate
      if (!isHourly) {
        try {
          const hourly7d = await fetchItemHistory(item.id, 7, "hour", { force });
          if (state.selectedItemId !== item.id) return;
          applyHourlyStatsFromPoints(item.id, hourly7d, force);
          renderHeatmap(hourly7d);
          // Refresh chart green 7d MV line with higher-resolution hourly 7d MV
          if (points.length > 0) {
            renderChart(points, days, state.pricesById[item.id]?.mv7d ?? null);
          }
        } catch (hmErr) {
          if (state.selectedItemId === item.id) {
            setHeatmapLoading(`Could not load 7-day hourly data: ${hmErr.message}`);
          }
        }
      }
    } catch (err) {
      if (state.selectedItemId !== item.id) return;
      clearChart(`Could not load history: ${err.message}`);
      setHeatmapLoading(`Could not load heat map: ${err.message}`);
    }

    // Fetch /stats for 14d Market Value, 60d Value, Trend, and Sold/Day
    try {
      const rawStats = await apiGet(
        `/v1/houses/${encodeURIComponent(state.houseKey)}/items/${item.id}/stats`,
        { force }
      );
      if (state.selectedItemId !== item.id) return;
      const merged = mergeStats(state.pricesById[item.id], normalizeStats(rawStats, item.id));
      state.pricesById[item.id] = merged;
      saveHouseSnapshot(state.houseKey, state.pricesById, state.lastRefreshAt || Date.now());
      renderMetrics(merged);
      renderWatchlist();
      updateReadyStatus(false);
    } catch {
      // Keep any stats already displayed
    }
  }

  function renderMetrics(stats) {
    const primary = stats ? (stats.avg3h ?? stats.lowest ?? stats.mv7d ?? stats.market ?? stats.median) : null;
    el.detailCurrentPrice.innerHTML = formatGoldHTML(primary);
    el.detailTrend.innerHTML = stats ? formatTrendHTML(stats.trend) : "";

    el.metricLowest.innerHTML = formatGoldHTML(stats?.lowest ?? null);
    el.metricMarket.innerHTML = formatGoldHTML(stats?.market ?? null);
    el.metric60d.innerHTML = formatGoldHTML(stats?.value60d ?? null);
    el.metricMedian.innerHTML = formatGoldHTML(stats?.median ?? null);
    el.metricSold.textContent =
      stats && Number.isFinite(stats.soldPerDay) ? stats.soldPerDay.toFixed(1) : "—";
    el.metricVendor.innerHTML = formatGoldHTML(stats?.vendor ?? null);

    const { valEl, subEl } = ensureCustomMarketTile();
    if (valEl && subEl) {
      const mv7d = stats?.mv7d ?? null;
      valEl.innerHTML = formatGoldHTML(mv7d);

      if (Number.isFinite(mv7d)) {
        const ptsText = stats?.mv7dCount ? `${stats.mv7dCount} pts (${stats.mv7dSource || "p10"})` : "7d median";
        if (Number.isFinite(stats?.market) && stats.market > 0) {
          const diffPct = ((mv7d - stats.market) / stats.market) * 100;
          if (diffPct <= -1) {
            subEl.textContent = `${Math.abs(diffPct).toFixed(0)}% below 14d MV • ${ptsText}`;
          } else if (diffPct >= 1) {
            subEl.textContent = `+${diffPct.toFixed(0)}% above 14d MV • ${ptsText}`;
          } else {
            subEl.textContent = `Matches 14d MV • ${ptsText}`;
          }
        } else {
          subEl.textContent = `Median of ${ptsText}`;
        }
      } else {
        subEl.textContent = "Median of p10/min (last 7d)";
      }
    }
  }

  function clearChart(message) {
    if (state.chartInstance) {
      state.chartInstance.destroy();
      state.chartInstance = null;
    }
    el.periodLow.textContent = "—";
    el.periodAvg.textContent = "—";
    el.periodHigh.textContent = "—";
    el.chartOverlay.textContent = message;
    el.chartOverlay.classList.remove("hidden");
  }

  function renderChart(points, days, my7dCopper = null) {
    const isHourly = days <= 60;
    const plottedCopper = compute3hAvgP10(points, isHourly);

    const minCopper = Math.min(...plottedCopper);
    const maxCopper = Math.max(...plottedCopper);
    const avgCopper = Math.round(plottedCopper.reduce((a, b) => a + b, 0) / plottedCopper.length);

    el.periodLow.innerHTML = formatGoldHTML(minCopper);
    el.periodAvg.innerHTML = formatGoldHTML(avgCopper);
    el.periodHigh.innerHTML = formatGoldHTML(maxCopper);

    const labels = points.map((p) =>
      days <= 7
        ? p.date.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
        : p.date.toLocaleDateString([], { month: "short", day: "numeric" })
    );

    const goldSeries = plottedCopper.map((c) => c / 10000);
    const avgSeries = plottedCopper.map(() => avgCopper / 10000);

    if (state.chartInstance) {
      state.chartInstance.destroy();
    }

    const ctx = el.chartCanvas.getContext("2d");
    const gradient = ctx.createLinearGradient(0, 0, 0, 260);
    gradient.addColorStop(0, "rgba(240, 180, 41, 0.35)");
    gradient.addColorStop(1, "rgba(240, 180, 41, 0.01)");

    const mainSeriesLabel = isHourly ? "3h Avg p10" : "Daily p10";

    const datasets = [
      {
        label: mainSeriesLabel,
        data: goldSeries,
        borderColor: "#f0b429",
        backgroundColor: gradient,
        borderWidth: 2,
        fill: true,
        tension: 0.25,
        pointRadius: points.length > 45 ? 0 : 2.5,
        pointHoverRadius: 5,
        pointHoverBackgroundColor: "#f0b429"
      },
      {
        label: "Period Avg",
        data: avgSeries,
        borderColor: "rgba(139, 148, 158, 0.55)",
        borderWidth: 1,
        borderDash: [5, 5],
        fill: false,
        pointRadius: 0,
        pointHoverRadius: 0
      }
    ];

    if (my7dCopper !== null && Number.isFinite(my7dCopper)) {
      datasets.push({
        label: "My 7d MV",
        data: points.map(() => my7dCopper / 10000),
        borderColor: "#3fb950",
        borderWidth: 1.5,
        borderDash: [6, 4],
        fill: false,
        pointRadius: 0,
        pointHoverRadius: 0
      });
    }

    state.chartInstance = new Chart(ctx, {
      type: "line",
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: "index",
          intersect: false
        },
        plugins: {
          legend: {
            display: true,
            position: "top",
            align: "end",
            labels: {
              color: "#8b949e",
              boxWidth: 14,
              boxHeight: 2,
              font: { size: 11 }
            }
          },
          tooltip: {
            backgroundColor: "#0d1117",
            borderColor: "#30363d",
            borderWidth: 1,
            titleColor: "#e6edf3",
            bodyColor: "#e6edf3",
            padding: 10,
            callbacks: {
              title: (items) => {
                const idx = items[0]?.dataIndex ?? 0;
                const d = points[idx]?.date;
                return d
                  ? d.toLocaleString([], {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit"
                    })
                  : "";
              },
              label: (ctxItem) => {
                if (ctxItem.datasetIndex === 1) {
                  return `Period Avg: ${formatGoldPlain(avgCopper)}`;
                }
                if (ctxItem.datasetIndex === 2) {
                  return `My 7d MV: ${formatGoldPlain(my7dCopper)}`;
                }
                const idx = ctxItem.dataIndex;
                const pt = points[idx];
                const lines = isHourly
                  ? [`3h Avg p10: ${formatGoldPlain(plottedCopper[idx])}`]
                  : [`Daily p10: ${formatGoldPlain(plottedCopper[idx])}`];

                if (isHourly && pt.p10Unit !== null) {
                  lines.push(`Snapshot p10: ${formatGoldPlain(pt.p10Unit)}`);
                }
                if (pt.minUnit !== null) {
                  lines.push(`Exact Min Buyout: ${formatGoldPlain(pt.minUnit)}`);
                }
                if (pt.medianVal !== null) {
                  lines.push(`Median: ${formatGoldPlain(pt.medianVal)}`);
                }
                if (pt.quantity !== null) {
                  lines.push(`Qty Available: ${pt.quantity.toLocaleString()}`);
                }
                return lines;
              }
            }
          }
        },
        scales: {
          x: {
            grid: { color: "rgba(48, 54, 61, 0.35)" },
            ticks: {
              color: "#8b949e",
              maxTicksLimit: 6,
              maxRotation: 0
            }
          },
          y: {
            grid: { color: "rgba(48, 54, 61, 0.35)" },
            ticks: {
              color: "#8b949e",
              callback: (val) => formatAxisGold(Number(val))
            }
          }
        }
      }
    });
  }

  // --- TAB 2: Flexible Budget Deal Finder ---
  async function loadDeals(force = false) {
    if (!state.houseKey) return;
    const mode = state.dealMode;

    if (!force && state.dealsRawByMode[mode]) {
      renderDeals();
      return;
    }

    el.dealRefreshBtn.disabled = true;
    el.dealSummaryText.textContent = `Scanning ${mode === "vendor" ? "below-vendor" : "below-market"} deals…`;
    el.dealsEmpty.classList.add("hidden");

    try {
      const payload = await apiGet(
        `/v1/houses/${encodeURIComponent(state.houseKey)}/deals?mode=${encodeURIComponent(mode)}`,
        { force }
      );
      const rows = unwrapArray(payload, ["deals", "items", "rows", "data", "results"]);
      state.dealsRawByMode[mode] = rows;
      renderDeals();
    } catch (err) {
      el.dealSummaryText.textContent = `Could not load deals: ${err.message}`;
      el.dealsList.innerHTML = "";
      el.dealsEmpty.textContent = `Error: ${err.message}`;
      el.dealsEmpty.classList.remove("hidden");
    } finally {
      el.dealRefreshBtn.disabled = false;
    }
  }

  function renderDeals() {
    const mode = state.dealMode;
    const rawRows = state.dealsRawByMode[mode];
    if (!rawRows) return;

    const parsed = rawRows.map((row) => normalizeDeal(row, mode));
    const maxFlipCopper =
      state.budgetGold > 0
        ? Math.round(state.budgetGold * state.budgetCapFraction * 10000)
        : Infinity;

    const searchQ = state.dealSearch.trim().toLowerCase();

    const filtered = parsed.filter((d) => {
      if (d.totalCost === null || d.totalCost <= 0) return false;
      if (d.totalCost > maxFlipCopper) return false;
      if (mode === "market" && state.minDiscountPct > 0) {
        if (!Number.isFinite(d.discountPct) || d.discountPct < state.minDiscountPct) return false;
      }
      if (searchQ && !d.name.toLowerCase().includes(searchQ)) return false;
      return true;
    });

    filtered.sort((a, b) => {
      if (state.dealSort === "discount") return (b.discountPct ?? -999) - (a.discountPct ?? -999);
      if (state.dealSort === "cost") return (a.totalCost ?? Infinity) - (b.totalCost ?? Infinity);
      if (state.dealSort === "sold") return (b.soldPerDay ?? -1) - (a.soldPerDay ?? -1);
      return (b.totalProfit ?? -Infinity) - (a.totalProfit ?? -Infinity);
    });

    const budgetText =
      state.budgetGold > 0
        ? `Max ${Math.round(state.budgetGold * state.budgetCapFraction)}g per flip (${Math.round(state.budgetCapFraction * 100)}% of ${state.budgetGold}g budget)`
        : "No budget cap";

    el.dealSummaryText.textContent = `Showing ${Math.min(filtered.length, 60)} of ${filtered.length} matching deals (${rawRows.length} scanned) • ${budgetText}`;

    if (filtered.length === 0) {
      el.dealsList.innerHTML = "";
      if (rawRows.length > 0 && parsed.every((d) => d.totalCost === null)) {
        el.dealsEmpty.textContent = `Loaded ${rawRows.length} deals, unexpected fields: ${Object.keys(rawRows[0]).join(", ")}`;
      } else {
        el.dealsEmpty.textContent =
          "No deals match your current budget and filters. Try raising your budget, setting Max / Flip to 100%, or lowering Min Discount.";
      }
      el.dealsEmpty.classList.remove("hidden");
      return;
    }

    el.dealsEmpty.classList.add("hidden");

    const refLabel = mode === "vendor" ? "Vendor" : "14d Market";

    el.dealsList.innerHTML = filtered
      .slice(0, 60)
      .map((d) => {
        const isWatched = d.itemId !== null && state.watchlist.some((w) => w.id === d.itemId);
        const profitClass = (d.totalProfit ?? 0) >= 0 ? "profit-pos" : "profit-neg";
        const discBadge = Number.isFinite(d.discountPct)
          ? `<span class="pill-tag pill-green">-${d.discountPct.toFixed(0)}%</span>`
          : "";
        const qtyBadge = d.qty > 1 ? `<span class="pill-tag">Stack ×${d.qty}</span>` : "";
        const soldBadge = Number.isFinite(d.soldPerDay)
          ? `<span class="pill-tag">${d.soldPerDay.toFixed(1)} sold/day</span>`
          : "";

        return `
          <li class="deal-card" data-open-id="${d.itemId ?? ""}" data-open-name="${escapeHTML(d.name)}">
            <div class="deal-left">
              <img class="item-icon" crossorigin="anonymous" src="${itemIconURL(d.itemId)}" onerror="this.onerror=null;this.src='${FALLBACK_ICON}'" alt="" loading="lazy" />
              <div class="watch-info">
                <div class="watch-name">${escapeHTML(d.name)}</div>
                <div class="deal-tags">${discBadge}${qtyBadge}${soldBadge}</div>
              </div>
            </div>

            <div class="deal-numbers">
              <div class="num-col">
                <span class="num-label">Buy Cost</span>
                <span class="price-text">${formatGoldHTML(d.totalCost)}</span>
              </div>
              <div class="num-col">
                <span class="num-label">${refLabel}</span>
                <span class="price-text">${formatGoldHTML(d.refUnit !== null ? d.refUnit * d.qty : null)}</span>
              </div>
              <div class="num-col">
                <span class="num-label">Est. Profit</span>
                <span class="${profitClass}">${d.totalProfit !== null ? (d.totalProfit >= 0 ? "+" : "") + formatGoldPlain(d.totalProfit) : "—"}</span>
              </div>
            </div>

            <div class="deal-actions">
              <button
                class="btn btn-secondary btn-sm"
                type="button"
                data-watch-id="${d.itemId ?? ""}"
                data-watch-name="${escapeHTML(d.name)}"
                ${isWatched || !d.itemId ? "disabled" : ""}
              >
                ${isWatched ? "✓ Watched" : "+ Watch"}
              </button>
              <button
                class="btn btn-primary btn-sm"
                type="button"
                data-chart-id="${d.itemId ?? ""}"
                data-chart-name="${escapeHTML(d.name)}"
                ${!d.itemId ? "disabled" : ""}
              >
                Chart
              </button>
            </div>
          </li>
        `;
      })
      .join("");
  }

  // --- TAB 3: Alchemy Crafting Profit ---
  async function loadCrafting(force = false) {
    if (!state.houseKey) return;
    const prof = state.craftProfession;

    if (!force && state.craftRawByProf[prof]) {
      renderCrafting();
      return;
    }

    el.craftRefreshBtn.disabled = true;
    el.craftSummaryText.textContent = "Loading crafting profit recipes…";
    el.craftEmpty.classList.add("hidden");

    try {
      const payload = await apiGet(
        `/v1/houses/${encodeURIComponent(state.houseKey)}/crafting?profession=${encodeURIComponent(prof)}`,
        { force }
      );
      const rows = unwrapArray(payload, ["recipes", "crafting", "items", "rows", "data", "results"]);
      state.craftRawByProf[prof] = rows;
      renderCrafting();
    } catch (err) {
      el.craftSummaryText.textContent = `Could not load crafting profit: ${err.message}`;
      el.craftList.innerHTML = "";
      el.craftEmpty.textContent = `Error: ${err.message}`;
      el.craftEmpty.classList.remove("hidden");
    } finally {
      el.craftRefreshBtn.disabled = false;
    }
  }

  function renderCrafting() {
    const prof = state.craftProfession;
    const rawRows = state.craftRawByProf[prof];
    if (!rawRows) return;

    const parsed = rawRows.map(normalizeCraft);
    const budgetCopper = state.budgetGold > 0 ? state.budgetGold * 10000 : Infinity;
    const searchQ = state.craftSearch.trim().toLowerCase();

    const filtered = parsed.filter((c) => {
      if (state.craftProfitOnly && (c.profit === null || c.profit <= 0)) return false;
      if (state.craftFitBudget && state.budgetGold > 0 && c.craftCost !== null && c.craftCost > budgetCopper) {
        return false;
      }
      if (searchQ && !c.name.toLowerCase().includes(searchQ) && !c.reagentSummary.toLowerCase().includes(searchQ)) {
        return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (state.craftSort === "margin") return (b.marginPct ?? -999) - (a.marginPct ?? -999);
      if (state.craftSort === "cost") return (a.craftCost ?? Infinity) - (b.craftCost ?? Infinity);
      if (state.craftSort === "sold") return (b.soldPerDay ?? -1) - (a.soldPerDay ?? -1);
      return (b.profit ?? -Infinity) - (a.profit ?? -Infinity);
    });

    const profLabel = el.craftProfSelect.options[el.craftProfSelect.selectedIndex]?.text || "Crafting";
    el.craftSummaryText.textContent = `Showing ${Math.min(filtered.length, 60)} of ${filtered.length} recipes (${rawRows.length} loaded) • ${profLabel}`;

    if (filtered.length === 0) {
      el.craftList.innerHTML = "";
      if (rawRows.length > 0 && parsed.every((c) => c.craftCost === null && c.profit === null)) {
        el.craftEmpty.textContent = `Loaded ${rawRows.length} recipes, unexpected fields: ${Object.keys(rawRows[0]).join(", ")}`;
      } else {
        el.craftEmpty.textContent =
          "No recipes match your current filters. Try unchecking 'Profitable only' or adjusting your budget.";
      }
      el.craftEmpty.classList.remove("hidden");
      return;
    }

    el.craftEmpty.classList.add("hidden");

    el.craftList.innerHTML = filtered
      .slice(0, 60)
      .map((c) => {
        const isWatched = c.itemId !== null && state.watchlist.some((w) => w.id === c.itemId);
        const profitClass = (c.profit ?? 0) >= 0 ? "profit-pos" : "profit-neg";

        const marginBadge = Number.isFinite(c.marginPct)
          ? `<span class="pill-tag ${c.marginPct >= 0 ? "pill-green" : ""}">${c.marginPct >= 0 ? "+" : ""}${c.marginPct.toFixed(0)}% ROI</span>`
          : "";

        let maxCraftBadge = "";
        if (state.budgetGold > 0 && c.craftCost !== null && c.craftCost > 0) {
          const maxCrafts = Math.floor((state.budgetGold * 10000) / c.craftCost);
          if (maxCrafts > 0) {
            maxCraftBadge = `<span class="pill-tag pill-gold">Can craft ${maxCrafts}×</span>`;
          }
        }

        const soldBadge = Number.isFinite(c.soldPerDay)
          ? `<span class="pill-tag">${c.soldPerDay.toFixed(1)} sold/day</span>`
          : "";
        const skillBadge =
          c.skillLevel !== null ? `<span class="pill-tag">Skill ${c.skillLevel}</span>` : "";

        const reagentLine = c.reagentSummary
          ? `<div class="watch-sub">Mats: ${escapeHTML(c.reagentSummary)}</div>`
          : "";

        return `
          <li class="deal-card" data-open-id="${c.itemId ?? ""}" data-open-name="${escapeHTML(c.name)}">
            <div class="deal-left">
              <img class="item-icon" crossorigin="anonymous" src="${itemIconURL(c.itemId)}" onerror="this.onerror=null;this.src='${FALLBACK_ICON}'" alt="" loading="lazy" />
              <div class="watch-info">
                <div class="watch-name">${escapeHTML(c.name)}${c.outputQty > 1 ? ` (×${c.outputQty})` : ""}</div>
                ${reagentLine}
                <div class="deal-tags">${marginBadge}${maxCraftBadge}${soldBadge}${skillBadge}</div>
              </div>
            </div>

            <div class="deal-numbers">
              <div class="num-col">
                <span class="num-label">Craft Cost</span>
                <span class="price-text">${formatGoldHTML(c.craftCost)}</span>
              </div>
              <div class="num-col">
                <span class="num-label">Sale Value</span>
                <span class="price-text">${formatGoldHTML(c.salePrice)}</span>
              </div>
              <div class="num-col">
                <span class="num-label">Net Profit</span>
                <span class="${profitClass}">${c.profit !== null ? (c.profit >= 0 ? "+" : "") + formatGoldPlain(c.profit) : "—"}</span>
              </div>
            </div>

            <div class="deal-actions">
              <button
                class="btn btn-secondary btn-sm"
                type="button"
                data-watch-id="${c.itemId ?? ""}"
                data-watch-name="${escapeHTML(c.name)}"
                ${isWatched || !c.itemId ? "disabled" : ""}
              >
                ${isWatched ? "✓ Watched" : "+ Watch"}
              </button>
              <button
                class="btn btn-primary btn-sm"
                type="button"
                data-chart-id="${c.itemId ?? ""}"
                data-chart-name="${escapeHTML(c.name)}"
                ${!c.itemId ? "disabled" : ""}
              >
                Chart
              </button>
            </div>
          </li>
        `;
      })
      .join("");
  }

  // --- Watchlist Add / Remove ---
  function addWatchlistItem(id, name, openChartAfter = false) {
    if (!id || !name) return;
    if (!state.watchlist.some((w) => w.id === id)) {
      state.watchlist.unshift({ id, name, note: "" });
      saveWatchlist();
      renderWatchlist();
    }
    if (state.selectedItemId === id) {
      el.detailWatchBtn.classList.add("hidden");
    }
    if (state.activeTab === "deals") renderDeals();
    if (state.activeTab === "crafting") renderCrafting();

    if (openChartAfter) {
      closeSearchModal();
      openItemChart(id, name, true);
    } else {
      fetchItem3hAvg(id, { force: false });
    }
  }

  function removeWatchlistItem(id) {
    state.watchlist = state.watchlist.filter((w) => w.id !== id);
    saveWatchlist();
    if (state.selectedItemId === id) {
      state.selectedItemId = null;
      state.selectedItemMeta = null;
      el.app.classList.remove("mobile-detail-open");
      el.detailContent.classList.add("hidden");
      el.detailPlaceholder.classList.remove("hidden");
    }
    renderWatchlist();
  }

  // --- Search Modal ---
  function openSearchModal() {
    el.searchModal.classList.remove("hidden");
    el.searchInput.value = "";
    el.searchResults.innerHTML = "";
    el.searchStatus.textContent = "Type at least 2 characters to search Forever AH.";
    setTimeout(() => el.searchInput.focus(), 50);
  }

  function closeSearchModal() {
    el.searchModal.classList.add("hidden");
  }

  async function runSearch(query) {
    const q = query.trim();
    if (q.length < 2) {
      el.searchResults.innerHTML = "";
      el.searchStatus.textContent = "Type at least 2 characters to search Forever AH.";
      return;
    }

    el.searchStatus.textContent = "Searching Forever AH…";
    try {
      const payload = await apiGet(`/v1/items/search?q=${encodeURIComponent(q)}`, {
        ttlMs: 15 * 60 * 1000
      });
      const rows = unwrapArray(payload, ["items", "results", "data"]);
      const items = rows
        .map((r) => ({
          id: pickNum(r, ["id", "item_id", "itemId"]),
          name: pickStr(r, ["name", "item_name"])
        }))
        .filter((x) => x.id !== null && x.name);

      if (items.length === 0) {
        el.searchResults.innerHTML = "";
        el.searchStatus.textContent = `No items found matching "${q}".`;
        return;
      }

      el.searchStatus.textContent = `Found ${items.length} items — tap to add:`;
      el.searchResults.innerHTML = items
        .slice(0, 25)
        .map((it) => {
          const exists = state.watchlist.some((w) => w.id === it.id);
          return `
            <li class="search-row ${exists ? "added" : ""}" data-add-id="${it.id}" data-add-name="${escapeHTML(it.name)}">
              <img class="item-icon" crossorigin="anonymous" src="${itemIconURL(it.id)}" onerror="this.onerror=null;this.src='${FALLBACK_ICON}'" alt="" loading="lazy" />
              <div class="watch-info">
                <div class="watch-name">${escapeHTML(it.name)}</div>
                <div class="watch-sub">Item ID: ${it.id}</div>
              </div>
              <span class="badge">${exists ? "Added" : "+ Add"}</span>
            </li>
          `;
        })
        .join("");
    } catch (err) {
      el.searchStatus.textContent = `Search error: ${err.message}`;
    }
  }

  // --- Copy / Paste Sync Modal ---
  function openSyncModal() {
    const payload = {
      houseKey: state.houseKey,
      budgetGold: state.budgetGold,
      watchlist: state.watchlist
    };
    el.syncCodeBox.value = JSON.stringify(payload);
    el.syncFeedback.textContent = "";
    el.syncModal.classList.remove("hidden");
  }

  function closeSyncModal() {
    el.syncModal.classList.add("hidden");
  }

  async function copySyncCode() {
    try {
      await navigator.clipboard.writeText(el.syncCodeBox.value);
      el.syncFeedback.textContent = "Copied! Paste this into the Sync box on your other device.";
    } catch {
      el.syncCodeBox.select();
      document.execCommand("copy");
      el.syncFeedback.textContent = "Copied to clipboard.";
    }
  }

  function importSyncCode() {
    try {
      const parsed = JSON.parse(el.syncCodeBox.value.trim());
      if (!parsed || !Array.isArray(parsed.watchlist)) {
        throw new Error("Invalid format");
      }
      const cleaned = parsed.watchlist
        .filter((x) => x && typeof x.id === "number" && typeof x.name === "string")
        .map((x) => ({ id: x.id, name: x.name, note: x.note || "" }));

      if (cleaned.length === 0) {
        throw new Error("Watchlist is empty");
      }

      state.watchlist = cleaned;
      saveWatchlist();

      if (typeof parsed.budgetGold === "number" && parsed.budgetGold >= 0) {
        setBudgetGold(parsed.budgetGold);
      }

      const importedHouse = parsed.houseKey || parsed.houseId;
      if (importedHouse && state.houses.some((h) => h.houseKey === String(importedHouse))) {
        state.houseKey = String(importedHouse);
        localStorage.setItem(STORAGE_HOUSE, state.houseKey);
        el.houseSelect.value = state.houseKey;
      }

      state.pricesById = {};
      state.dealsRawByMode = { market: null, vendor: null };
      state.craftRawByProf = {};
      closeSyncModal();
      refreshCurrentTab(true);
    } catch {
      el.syncFeedback.textContent = "Could not import — make sure you pasted the full code.";
    }
  }

  function refreshCurrentTab(force = true) {
    if (state.activeTab === "deals") {
      loadDeals(force);
    } else if (state.activeTab === "crafting") {
      loadCrafting(force);
    } else {
      refreshWatchlistPrices(force);
    }
  }

  // --- Shared Click Handler for Deal & Craft Lists ---
  function handleCardListClick(event) {
    const watchBtn = event.target.closest("[data-watch-id]");
    if (watchBtn) {
      event.stopPropagation();
      const id = Number(watchBtn.dataset.watchId);
      if (id) addWatchlistItem(id, watchBtn.dataset.watchName, false);
      return;
    }

    const chartBtn = event.target.closest("[data-chart-id]");
    if (chartBtn) {
      event.stopPropagation();
      const id = Number(chartBtn.dataset.chartId);
      if (id) openItemChart(id, chartBtn.dataset.chartName, true);
      return;
    }

    const card = event.target.closest("[data-open-id]");
    if (card) {
      const id = Number(card.dataset.openId);
      if (id) openItemChart(id, card.dataset.openName, true);
    }
  }

  // --- Event Listeners ---
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  el.houseSelect.addEventListener("change", () => {
    state.houseKey = el.houseSelect.value;
    localStorage.setItem(STORAGE_HOUSE, state.houseKey);
    state.pricesById = {};
    state.dealsRawByMode = { market: null, vendor: null };
    state.craftRawByProf = {};
    state.lastRefreshAt = null;
    refreshCurrentTab(false);
    if (state.activeTab === "watchlist" && state.selectedItemId !== null) {
      loadItemDetail(state.selectedItemId, state.selectedItemMeta, { force: false });
    }
  });

  el.refreshBtn.addEventListener("click", () => refreshCurrentTab(true));
  el.addItemBtn.addEventListener("click", openSearchModal);
  el.emptyAddBtn.addEventListener("click", openSearchModal);
  el.closeSearchBtn.addEventListener("click", closeSearchModal);
  el.syncBtn.addEventListener("click", openSyncModal);
  el.closeSyncBtn.addEventListener("click", closeSyncModal);
  el.copySyncBtn.addEventListener("click", copySyncCode);
  el.importSyncBtn.addEventListener("click", importSyncCode);

  el.mobileBackBtn.addEventListener("click", () => {
    el.app.classList.remove("mobile-detail-open");
  });

  el.detailWatchBtn.addEventListener("click", () => {
    if (state.selectedItemMeta) {
      addWatchlistItem(state.selectedItemMeta.id, state.selectedItemMeta.name, false);
    }
  });

  el.watchlistEl.addEventListener("click", (event) => {
    const removeBtn = event.target.closest("[data-remove]");
    if (removeBtn) {
      event.stopPropagation();
      removeWatchlistItem(Number(removeBtn.dataset.remove));
      return;
    }
    const row = event.target.closest("[data-id]");
    if (row) {
      const id = Number(row.dataset.id);
      const found = state.watchlist.find((i) => i.id === id);
      openItemChart(id, found?.name, true);
    }
  });

  document.querySelectorAll(".range-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".range-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.selectedDays = Number(btn.dataset.range);
      if (state.selectedItemId !== null) {
        loadItemDetail(state.selectedItemId, state.selectedItemMeta, { force: false });
      }
    });
  });

  // Deal Finder Events
  el.budgetInput.addEventListener("input", () => {
    const val = Number(el.budgetInput.value);
    setBudgetGold(Number.isFinite(val) && val >= 0 ? val : 0);
  });

  document.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => setBudgetGold(Number(btn.dataset.budget)));
  });

  el.budgetCapSelect.addEventListener("change", () => {
    state.budgetCapFraction = Number(el.budgetCapSelect.value) || 1;
    renderDeals();
  });

  el.dealModeMarketBtn.addEventListener("click", () => {
    state.dealMode = "market";
    el.dealModeMarketBtn.classList.add("active");
    el.dealModeVendorBtn.classList.remove("active");
    loadDeals(false);
  });

  el.dealModeVendorBtn.addEventListener("click", () => {
    state.dealMode = "vendor";
    el.dealModeVendorBtn.classList.add("active");
    el.dealModeMarketBtn.classList.remove("active");
    loadDeals(false);
  });

  el.dealDiscountSelect.addEventListener("change", () => {
    state.minDiscountPct = Number(el.dealDiscountSelect.value) || 0;
    renderDeals();
  });

  el.dealSortSelect.addEventListener("change", () => {
    state.dealSort = el.dealSortSelect.value;
    renderDeals();
  });

  el.dealSearchInput.addEventListener("input", () => {
    state.dealSearch = el.dealSearchInput.value;
    renderDeals();
  });

  el.dealRefreshBtn.addEventListener("click", () => loadDeals(true));
  el.dealsList.addEventListener("click", handleCardListClick);

  // Crafting Profit Events
  el.craftProfSelect.addEventListener("change", () => {
    state.craftProfession = el.craftProfSelect.value;
    loadCrafting(false);
  });

  el.craftBudgetToggle.addEventListener("change", () => {
    state.craftFitBudget = el.craftBudgetToggle.checked;
    renderCrafting();
  });

  el.craftProfitOnlyToggle.addEventListener("change", () => {
    state.craftProfitOnly = el.craftProfitOnlyToggle.checked;
    renderCrafting();
  });

  el.craftSortSelect.addEventListener("change", () => {
    state.craftSort = el.craftSortSelect.value;
    renderCrafting();
  });

  el.craftSearchInput.addEventListener("input", () => {
    state.craftSearch = el.craftSearchInput.value;
    renderCrafting();
  });

  el.craftRefreshBtn.addEventListener("click", () => loadCrafting(true));
  el.craftList.addEventListener("click", handleCardListClick);

  // Search Modal Events
  el.searchInput.addEventListener("input", () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => runSearch(el.searchInput.value), 400);
  });

  el.searchResults.addEventListener("click", (event) => {
    const row = event.target.closest("[data-add-id]");
    if (!row || row.classList.contains("added")) return;
    addWatchlistItem(Number(row.dataset.addId), row.dataset.addName, true);
  });

  [el.searchModal, el.syncModal].forEach((backdrop) => {
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) backdrop.classList.add("hidden");
    });
  });

  document.addEventListener("visibilitychange", () => {
    if (
      document.visibilityState === "visible" &&
      state.lastRefreshAt &&
      Date.now() - state.lastRefreshAt > CACHE_TTL_MS
    ) {
      refreshCurrentTab(true);
    }
  });

  // --- Boot ---
  async function init() {
    ensureCustomMarketTile();
    ensureHeatmapUI();
    setBudgetGold(state.budgetGold);

    const saved = loadHouseSnapshot(state.houseKey);
    if (saved && saved.pricesById) {
      state.pricesById = saved.pricesById;
      state.lastRefreshAt = saved.ts || null;
    }
    renderWatchlist();

    await loadEUHouses();
    await refreshWatchlistPrices(false);

    if (window.innerWidth >= 900 && state.watchlist.length > 0 && state.selectedItemId === null) {
      openItemChart(state.watchlist[0].id, state.watchlist[0].name, false);
    }
  }

  init();
})();