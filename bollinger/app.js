// BOLLINGER PRO · bot de papel automático 15m (13 criptos)
(function () {
  "use strict";

  const STRATEGIES = window.BB_STRATEGIES;
  const ENGINE = window.BBEngine;

  // Fixed autonomous bot start: 2026-12-31 00:00 America/Santo_Domingo (UTC-4)
  const BOT_START_MS = Date.UTC(2027, 0, 1, 14, 0, 0); // prueba en vivo desde 1 ene 2027 10:00 AST
  const TZ = "America/Santo_Domingo";

  const HOSTS = [
    "https://api.binance.com",
    "https://data-api.binance.vision"
  ];
  let preferredHostIdx = 0;

  const TF_CFG = {
    "15m": { iv: "15m", ms: 15 * 60 * 1000, histStart: Date.UTC(2026, 9, 1, 0, 0, 0), minMonthStart: Date.UTC(2026, 10, 1, 0, 0, 0), visibleBars: 140 },
    "1h":  { iv: "1h",  ms: 60 * 60 * 1000, histStart: Date.UTC(2025, 9, 1, 0, 0, 0),  minMonthStart: Date.UTC(2025, 10, 1, 0, 0, 0), visibleBars: 150 },
    "1D":  { iv: "1d",  ms: 24 * 60 * 60 * 1000, histStart: Date.UTC(2022, 10, 1, 0, 0, 0), minMonthStart: Date.UTC(2023, 0, 1, 0, 0, 0), visibleBars: 120 }
  };

  const REASON_ES = {
    stop: "Stop Loss",
    breakeven: "Breakeven",
    trailing_stop: "Trailing Stop",
    take_profit: "Take profit",
    time_stop: "Tiempo límite",
    max_hold: "Máx. 6 horas",
    no_progress: "Sin avance",
    opposite_signal: "Señal opuesta",
    end_of_test: "Cierre período",
    manual: "Cerrada manualmente",
    sl_manual: "SL manual",
    tp_manual: "TP manual"
  };

  const COINS = ["BTC", "ETH", "SOL", "BNB", "XRP", "DOGE", "ADA", "AVAX", "LINK", "DOT", "LTC", "TRX", "PROVE"];

  const state = {
    symbol: "BTC",
    view: "portfolio",
    tf: "15m",
    acc: "Futures_0.05",
    tab: "live",
    showLines: true,
    showSignals: true,
    showTrades: true,
    livePrice: null,
    liveChangePct: null,
    cache: {}, // tf -> { closedBars, formingBar, ind, fetchedAt }
    loadingTf: null
  };

  // Chart handles
  let mainChart = null, candleSeries = null, upperSeries = null, lowerSeries = null, midSeries = null, emaSeries = null, trailSeries = null;
  let liveEqChart = null, liveEqSeries = null;
  let h30EqChart = null, h30EqSeries = null;

  // Formatters (America/Santo_Domingo)
  const fmtDateTimeAST = new Intl.DateTimeFormat("es-DO", {
    timeZone: TZ, month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false
  });
  const fmtTimeAST = new Intl.DateTimeFormat("es-DO", {
    timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
  });
  const fmtDayAST = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit"
  });
  const fmtShortDateAST = new Intl.DateTimeFormat("es-DO", {
    timeZone: TZ, month: "short", day: "2-digit"
  });

  function formatUSD(v, decimals = 2) {
    if (v === null || v === undefined || Number.isNaN(v)) return "--";
    return "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }

  function formatSignedUSD(v) {
    if (v === null || v === undefined || Number.isNaN(v)) return "--";
    const sign = v >= 0 ? "+" : "-";
    return sign + "$" + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function formatSignedPct(v, decimals = 2) {
    if (v === null || v === undefined || Number.isNaN(v)) return "--";
    const sign = v >= 0 ? "+" : "";
    return sign + v.toFixed(decimals) + "%";
  }

  function formatDuration(ms) {
    const mins = Math.max(0, Math.floor(ms / 60000));
    const d = Math.floor(mins / 1440);
    const h = Math.floor((mins % 1440) / 60);
    const m = mins % 60;
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  }

  function pnlClass(v) {
    if (v > 1e-9) return "pos-text";
    if (v < -1e-9) return "neg-text";
    return "muted-text";
  }

  function showError(msg) {
    const el = document.getElementById("status-banner");
    if (!msg) {
      el.classList.add("hidden");
      el.textContent = "";
    } else {
      el.textContent = msg;
      el.classList.remove("hidden");
    }
  }

  // HTTP helper with Binance host fallback
  async function fetchBinanceJson(pathWithQuery) {
    const order = [preferredHostIdx, 1 - preferredHostIdx];
    let lastErr = null;
    for (const idx of order) {
      const url = HOSTS[idx] + pathWithQuery;
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        preferredHostIdx = idx;
        return json;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error("No se pudo conectar con Binance");
  }

  // Fetch all klines from histStart to now in parallel batches of 4
  const inflight = {};
  function loadTimeframeData(tf, force = false, symbol = state.symbol) {
    const key = symbol + "|" + tf;
    if (inflight[key]) return inflight[key];
    const pr = loadTimeframeDataInner(tf, force, symbol).finally(() => { delete inflight[key]; });
    inflight[key] = pr;
    return pr;
  }

  // Persistent cache of closed bars (localStorage) so reloads on iPhone are fast.
  function readStoredBars(symbol, tf) {
    try {
      const raw = localStorage.getItem("bb_kl_v1_" + symbol + "_" + tf);
      if (!raw) return null;
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr) || arr.length < 50) return null;
      const cfg = TF_CFG[tf];
      if (symbol !== "PROVE" && arr[0][0] > cfg.histStart + cfg.ms) return null;
      return arr.map(r => ({ time: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] }));
    } catch (_) { return null; }
  }
  function writeStoredBars(symbol, tf, closedBars) {
    try {
      const rows = closedBars.map(b => [b.time, b.open, b.high, b.low, b.close, b.volume]);
      localStorage.setItem("bb_kl_v1_" + symbol + "_" + tf, JSON.stringify(rows));
    } catch (_) {
      try {
        Object.keys(localStorage).filter(k => k.startsWith("bb_kl_v1_")).forEach(k => localStorage.removeItem(k));
      } catch (_) {}
    }
  }

  async function loadTimeframeDataInner(tf, force, symbol) {
    const cfg = TF_CFG[tf];
    const key = symbol + "|" + tf;
    const cached = state.cache[key];
    if (!force && cached && Date.now() - cached.fetchedAt < 30000) {
      return cached;
    }

    const now = Date.now();
    const chunkMs = 1000 * cfg.ms;
    const pair = symbol + "USDT";
    let base = [];
    let fetchFrom = cfg.histStart;
    const prev = cached ? cached.closedBars : readStoredBars(symbol, tf);
    if (prev && prev.length) {
      base = prev.slice(0, -1);
      fetchFrom = prev[prev.length - 1].time;
    }
    const ranges = [];
    for (let s = fetchFrom; s < now; s += chunkMs) {
      ranges.push([s, Math.min(now, s + chunkMs - 1)]);
    }

    const allRows = [];
    const BATCH = 4;
    for (let i = 0; i < ranges.length; i += BATCH) {
      const batch = ranges.slice(i, i + BATCH);
      const chunks = await Promise.all(
        batch.map(([s, e]) =>
          fetchBinanceJson(`/api/v3/klines?symbol=${pair}&interval=${cfg.iv}&startTime=${s}&endTime=${e}&limit=1000`)
        )
      );
      for (const ch of chunks) {
        if (Array.isArray(ch)) allRows.push(...ch);
      }
    }

    const map = new Map();
    for (const b of base) map.set(b.time, b);
    for (const r of allRows) {
      const t = Number(r[0]);
      map.set(t, {
        time: t,
        open: parseFloat(r[1]),
        high: parseFloat(r[2]),
        low: parseFloat(r[3]),
        close: parseFloat(r[4]),
        volume: parseFloat(r[5])
      });
    }

    const sorted = Array.from(map.values()).sort((a, b) => a.time - b.time);
    const nowClose = Date.now();
    const closedBars = [];
    let formingBar = null;
    for (const b of sorted) {
      if (b.time + cfg.ms <= nowClose) {
        closedBars.push(b);
      } else {
        formingBar = b;
      }
    }

    const ind = ENGINE.computeIndicators(closedBars);
    const entry = { closedBars, formingBar, ind, fetchedAt: Date.now(), symbol };
    state.cache[key] = entry;
    writeStoredBars(symbol, tf, closedBars);
    return entry;
  }

  async function refreshTicker() {
    try {
      const syms = encodeURIComponent(JSON.stringify(COINS.map(c => c + "USDT")));
      const arr = await fetchBinanceJson("/api/v3/ticker/24hr?symbols=" + syms);
      state.tickers = {};
      for (const d of arr) state.tickers[d.symbol.replace(/USDT$/, "")] = { price: parseFloat(d.lastPrice), changePct: parseFloat(d.priceChangePercent) };
      const cur = state.tickers[state.symbol];
      state.livePrice = cur ? cur.price : null;
      state.liveChangePct = cur ? cur.changePct : null;
      renderTicker();
      updateLivePriceDependentUI();
      if (window.__BB_PORTFOLIO_TICK__) window.__BB_PORTFOLIO_TICK__();
    } catch (_) {
      // keep last known price quietly
    }
  }

  function renderTicker() {
    const priceEl = document.getElementById("live-price");
    const chgEl = document.getElementById("live-change");
    const syncEl = document.getElementById("last-sync");

    if (state.livePrice !== null && state.livePrice !== undefined) {
      const lp = state.livePrice;
      priceEl.textContent = formatUSD(lp, lp >= 100 ? 2 : lp >= 1 ? 4 : lp >= 0.01 ? 5 : 7);
    } else {
      priceEl.textContent = "$--";
    }
    if (state.liveChangePct === null || state.liveChangePct === undefined) {
      chgEl.textContent = "--%"; chgEl.className = "ticker-change mono";
    } else {
      chgEl.textContent = formatSignedPct(state.liveChangePct, 2);
      chgEl.className = "ticker-change mono " + (state.liveChangePct >= 0 ? "pos" : "neg");
    }
    syncEl.textContent = fmtTimeAST.format(new Date());
  }

  function updateCountdown() {
    const cfg = TF_CFG[state.tf];
    const now = Date.now();
    const rem = cfg.ms - (now % cfg.ms);
    const totalSec = Math.max(0, Math.floor(rem / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const text = h > 0
      ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
      : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    document.getElementById("next-bar-countdown").textContent = text;
    const bsc = document.getElementById("bot-status-count");
    if (bsc) bsc.textContent = text;

    // Auto-refresh right after bar close (with 2s buffer for Binance settlement)
    const cached = state.cache[state.symbol + "|" + state.tf];
    if (cached && cached.closedBars.length > 0 && state.loadingTf === null) {
      const lastClosedOpen = cached.closedBars[cached.closedBars.length - 1].time;
      const nextCloseAt = lastClosedOpen + 2 * cfg.ms + 2500;
      if (now >= nextCloseAt) {
        refreshCurrentView(true);
      }
    }
  }

  // Initialize lightweight-charts instances
  function createChartCommonOpts(el, height) {
    return {
      width: el.clientWidth,
      height: height || el.clientHeight || 330,
      layout: {
        background: { type: "solid", color: "#0A0C12" },
        textColor: "#8E96AC",
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
        attributionLogo: false
      },
      grid: {
        vertLines: { color: "rgba(255, 255, 255, 0.035)" },
        horzLines: { color: "rgba(255, 255, 255, 0.035)" }
      },
      crosshair: {
        mode: LightweightCharts.CrosshairMode.Normal,
        vertLine: { color: "rgba(34, 211, 238, 0.45)", labelBackgroundColor: "#1D2233" },
        horzLine: { color: "rgba(34, 211, 238, 0.45)", labelBackgroundColor: "#1D2233" }
      },
      rightPriceScale: {
        borderColor: "rgba(255, 255, 255, 0.08)"
      },
      timeScale: {
        borderColor: "rgba(255, 255, 255, 0.08)",
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: (time) => {
          const d = new Date(time * 1000);
          if (state.tf === "1D") return fmtShortDateAST.format(d);
          const parts = new Intl.DateTimeFormat("en-GB", {
            timeZone: TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false
          }).formatToParts(d);
          const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
          return `${p.day}/${p.month} ${p.hour}:${p.minute}`;
        }
      },
      localization: {
        locale: "es-DO",
        timeFormatter: (time) => fmtDateTimeAST.format(new Date(time * 1000)) + " AST"
      }
    };
  }

  function ensureMainChart() {
    if (mainChart) return;
    const el = document.getElementById("main-chart");
    mainChart = LightweightCharts.createChart(el, createChartCommonOpts(el, el.clientHeight));

    candleSeries = mainChart.addCandlestickSeries({
      upColor: "#10B981",
      downColor: "#EF4444",
      borderUpColor: "#10B981",
      borderDownColor: "#EF4444",
      wickUpColor: "#10B981",
      wickDownColor: "#EF4444"
    });

    upperSeries = mainChart.addLineSeries({
      color: "rgba(34, 211, 238, 0.85)",
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false
    });

    lowerSeries = mainChart.addLineSeries({
      color: "rgba(34, 211, 238, 0.85)",
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false
    });

    midSeries = mainChart.addLineSeries({ color: "rgba(167, 139, 250, 0.45)", lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    emaSeries = mainChart.addLineSeries({ color: "#F0ABFC", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    trailSeries = mainChart.addLineSeries({ color: "#FB7185", lineWidth: 2, lineStyle: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });

    new ResizeObserver(() => {
      if (mainChart && el.clientWidth > 0) {
        mainChart.applyOptions({ width: el.clientWidth, height: el.clientHeight });
      }
    }).observe(el);
  }

  function ensureEquityChart(which) {
    if (which === "live") {
      if (liveEqChart) return;
      const el = document.getElementById("live-equity-chart");
      liveEqChart = LightweightCharts.createChart(el, createChartCommonOpts(el, 170));
      liveEqSeries = liveEqChart.addAreaSeries({
        lineColor: "#22D3EE",
        topColor: "rgba(34, 211, 238, 0.32)",
        bottomColor: "rgba(34, 211, 238, 0.01)",
        lineWidth: 2,
        priceFormat: { type: "price", precision: 2, minMove: 0.01 }
      });
      new ResizeObserver(() => {
        if (liveEqChart && el.clientWidth > 0) liveEqChart.applyOptions({ width: el.clientWidth });
      }).observe(el);
    } else {
      if (h30EqChart) return;
      const el = document.getElementById("h30-equity-chart");
      h30EqChart = LightweightCharts.createChart(el, createChartCommonOpts(el, 170));
      h30EqSeries = h30EqChart.addAreaSeries({
        lineColor: "#A78BFA",
        topColor: "rgba(167, 139, 250, 0.28)",
        bottomColor: "rgba(167, 139, 250, 0.01)",
        lineWidth: 2,
        priceFormat: { type: "price", precision: 2, minMove: 0.01 }
      });
      new ResizeObserver(() => {
        if (h30EqChart && el.clientWidth > 0) h30EqChart.applyOptions({ width: el.clientWidth });
      }).observe(el);
    }
  }

  // Compute live replay + 30d + monthly for active tf & acc
  function computeViewModels(data, tf, acc) {
    const strat = STRATEGIES[tf][acc];
    const { ind, closedBars } = data;
    const n = closedBars.length;

    // 1) Live autonomous paper bot from BOT_START_MS (closed bars only, closeAtEnd=false)
    const liveStart = ENGINE.lowerBound(ind.t, BOT_START_MS);
    const liveRes = liveStart < n
      ? ENGINE.simulate(ind, strat, liveStart, n, { closeAtEnd: false })
      : { trades: [], eq: new Float64Array(0), balance: 100.0, position: null, pending: 0 };
    const liveStats = ENGINE.computeStats(liveRes.trades, liveRes.eq);

    // 2) Last 30 days backtest (from $100)
    const ms30 = (n > 0 ? ind.t[n - 1] : Date.now()) - 30 * 86400 * 1000;
    const start30 = Math.max(30, ENGINE.lowerBound(ind.t, ms30));
    const res30 = start30 < n
      ? ENGINE.simulate(ind, strat, start30, n, { closeAtEnd: true })
      : { trades: [], eq: new Float64Array(0), balance: 100.0, position: null, pending: 0 };
    const stats30 = ENGINE.computeStats(res30.trades, res30.eq);
    const bh30 = start30 < n ? 100.0 * (ind.c[n - 1] / ind.o[start30]) : 100.0;

    // 3) Monthly backtest (from $100 fresh each UTC month)
    const monthly = ENGINE.monthlyBacktest(ind, strat, TF_CFG[tf].minMonthStart);

    return { strat, liveStart, liveRes, liveStats, start30, res30, stats30, bh30, monthly };
  }

  // ---- Open position lines: entry, stop loss, take profit ----
  let positionLines = [];
  let positionLineSig = "";
  let positionLineData = null;

  function levelPrice(v) {
    if (v === null || v === undefined || !isFinite(v)) return "--";
    const d = v >= 1000 ? 2 : v >= 1 ? 3 : 5;
    return "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function placeLevelOverlay() {
    if (!candleSeries) return;
    const box = document.getElementById("chart-level-overlay");
    if (!box) return;
    for (const child of box.children) {
      const y = candleSeries.priceToCoordinate(Number(child.dataset.price));
      const h = document.getElementById("main-chart").clientHeight;
      if (y === null || y < 0 || y > h - 18) { child.style.display = "none"; continue; }
      child.style.display = "";
      child.style.top = (y < 24 ? y + 2 : y - 20) + "px";
    }
    const items = [...box.children].filter(c => c.style.display !== "none").sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top));
    for (let i = 1; i < items.length; i++) {
      const prev = parseFloat(items[i - 1].style.top), cur = parseFloat(items[i].style.top);
      if (cur - prev < 19) items[i].style.top = (prev + 19) + "px";
    }
  }

  function renderPositionLines(data, vm) {
    if (!candleSeries) return;
    const sh = sharedFor(state.tf, state.acc, state.symbol);
    const p = sh ? sh.c.pos : (vm && vm.liveRes ? vm.liveRes.position : null);
    const items = [];
    if (p) {
      items.push({ kind: "entry", price: p.entry, color: "#C4B5FD", text: "Entrada " + levelPrice(p.entry) });
      if (p.stop !== null && p.stop !== undefined && isFinite(p.stop)) {
        const i = window.BBShared.levelInfo(p, p.stop);
        items.push({ kind: "sl", price: p.stop, color: "#EF4444",
          text: "SL " + levelPrice(p.stop) + " · " + formatSignedUSD(i.usd) + " / " + formatSignedPct(i.pct) + (p.userSl && p.stop_reason === "sl_manual" ? " · editado" : (p.armed ? " · ganancia asegurada" : "")) });
        if (p.armed && p.be) items.push({ kind: "be", price: p.be, color: "#F59E0B", text: "Breakeven " + levelPrice(p.be) });
      }
      if (p.tp !== null && p.tp !== undefined && isFinite(p.tp)) {
        const i = window.BBShared.levelInfo(p, p.tp);
        items.push({ kind: "tp", price: p.tp, color: "#10B981",
          text: "TP " + levelPrice(p.tp) + " · " + formatSignedUSD(i.usd) + " / " + formatSignedPct(i.pct) + (p.userTp ? " · editado" : "") });
      }
    }
    const ref = data && data.closedBars.length ? data.closedBars[data.closedBars.length - 1].close : null;
    const precision = ref === null ? 2 : ref >= 1000 ? 2 : ref >= 1 ? 3 : ref >= 0.01 ? 5 : 8;
    const sig = JSON.stringify([state.symbol, state.tf, state.acc, precision, items]);
    if (sig === positionLineSig) { placeLevelOverlay(); return; }
    positionLineSig = sig;
    for (const line of positionLines) { try { candleSeries.removePriceLine(line); } catch (_) {} }
    positionLines = [];
    positionLineData = items;

    let overlay = document.getElementById("chart-level-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "chart-level-overlay";
      document.getElementById("main-chart").appendChild(overlay);
      mainChart.timeScale().subscribeVisibleLogicalRangeChange(() => requestAnimationFrame(placeLevelOverlay));
      setInterval(() => { if (state.view === "detail" && positionLines.length) placeLevelOverlay(); }, 250);
    }
    candleSeries.applyOptions({
      priceFormat: { type: "price", precision, minMove: Math.pow(10, -precision) },
      autoscaleInfoProvider: original => {
        const res = original();
        if (!positionLineData || !positionLineData.length) return res;
        const prices = positionLineData.map(x => x.price);
        if (!res || !res.priceRange) return { priceRange: { minValue: Math.min(...prices), maxValue: Math.max(...prices) } };
        return Object.assign({}, res, { priceRange: {
          minValue: Math.min(res.priceRange.minValue, ...prices),
          maxValue: Math.max(res.priceRange.maxValue, ...prices)
        } });
      }
    });
    overlay.innerHTML = "";
    for (const it of items) {
      positionLines.push(candleSeries.createPriceLine({
        price: it.price, color: it.color, lineWidth: 2,
        lineStyle: it.kind === "entry" ? 0 : 2,
        axisLabelVisible: true, title: ""
      }));
      const label = document.createElement("div");
      label.className = "chart-level-label " + it.kind;
      label.dataset.price = String(it.price);
      label.textContent = it.text;
      overlay.appendChild(label);
    }
    const summary = document.getElementById("chart-level-summary");
    if (summary) {
      summary.classList.toggle("hidden", !p);
      if (p) {
        summary.innerHTML = items.map(it => '<span class="chart-level-chip ' + it.kind + '">' + it.text + "</span>").join("") +
          ((p.tp === null || p.tp === undefined) ? '<span class="chart-level-chip none">' + (p.trail ? 'Sin TP fijo · sale por trailing stop' : 'Sin TP fijo · sale por señal contraria') + '</span>' : '');
      } else summary.innerHTML = "";
    }
    requestAnimationFrame(placeLevelOverlay);
  }


  function renderChart(data, vm) {
    ensureMainChart();
    const { closedBars, formingBar, ind } = data;
    const n = closedBars.length;
    const maxPlot = 700;
    const from = Math.max(0, n - maxPlot);
    const candles = [];
    const up = [], mid = [], lo = [], em = [];
    for (let i = from; i < n; i++) {
      const sec = Math.floor(closedBars[i].time / 1000);
      candles.push({ time: sec, open: closedBars[i].open, high: closedBars[i].high, low: closedBars[i].low, close: closedBars[i].close });
      if (!Number.isNaN(ind.bbUpper[i])) {
        up.push({ time: sec, value: ind.bbUpper[i] });
        mid.push({ time: sec, value: ind.bbMid[i] });
        lo.push({ time: sec, value: ind.bbLower[i] });
      }
      if (!Number.isNaN(ind.ema800[i])) em.push({ time: sec, value: ind.ema800[i] });
    }
    if (formingBar) {
      candles.push({ time: Math.floor(formingBar.time / 1000), open: formingBar.open,
        high: Math.max(formingBar.high, state.livePrice !== null ? state.livePrice : formingBar.high),
        low: Math.min(formingBar.low, state.livePrice !== null ? state.livePrice : formingBar.low),
        close: state.livePrice !== null ? state.livePrice : formingBar.close });
    }
    candleSeries.setData(candles);
    upperSeries.setData(state.showLines ? up : []);
    midSeries.setData(state.showLines ? mid : []);
    lowerSeries.setData(state.showLines ? lo : []);
    emaSeries.setData(state.showLines ? em : []);

    // Trailing stop / stop path of this coin's trades in the shared account
    const sh = sharedFor(state.tf, state.acc, state.symbol);
    const trailPts = [];
    const firstT = from < n ? closedBars[from].time : 0;
    const barMs = TF_CFG[state.tf].ms;
    if (sh && state.showTrades) {
      const pc = sh.c.pc;
      const paths = (pc.paths || []).slice();
      if (pc.position) paths.push({ dir: pc.position.dir, entry_t: pc.position.t, path: pc.position.path, open: true });
      for (const tr of paths) {
        if (tr.path[tr.path.length - 1].t < firstT) continue;
        if (trailPts.length) trailPts.push({ time: Math.floor(tr.path[0].t / 1000) - 1 });
        let lastSec = -1;
        for (const q of tr.path) {
          let sec = Math.floor(q.t / 1000);
          // time-stop exits happen at bar close: place on that bar
          if (q.exit && (q.t % barMs) !== 0) sec = Math.floor((q.t - barMs) / 1000);
          if (sec <= lastSec) continue;
          if (q.stop !== null && isFinite(q.stop)) trailPts.push({ time: sec, value: q.stop });
          lastSec = sec;
        }
      }
    }
    trailSeries.setData(trailPts);

    const markers = [];
    const fut = (state.acc === "Futures_0.05" || state.acc === "Futures_ProPlus");
    if (state.showSignals) {
      for (let i = from; i < n; i++) {
        const sec = Math.floor(closedBars[i].time / 1000);
        if (ind.longSig[i]) markers.push({ time: sec, position: "belowBar", color: "#22D3EE", shape: "arrowUp", text: "Señal" });
        if (fut && ind.shortSig[i]) markers.push({ time: sec, position: "aboveBar", color: "#FB7185", shape: "arrowDown", text: "Short" });
      }
    }
    if (state.showTrades && sh) {
      const tradesToPlot = sh.c.pc.trades;
      for (const tr of tradesToPlot) {
        if (tr.entry_i >= from && tr.entry_i < n) {
          markers.push({ time: Math.floor(closedBars[tr.entry_i].time / 1000), position: tr.dir === 1 ? "belowBar" : "aboveBar",
            color: "#A78BFA", shape: tr.dir === 1 ? "arrowUp" : "arrowDown", text: tr.dir === 1 ? "COMPRA" : "SHORT" });
        }
        if (tr.exit_i >= from && tr.exit_i < n) {
          markers.push({ time: Math.floor(closedBars[tr.exit_i].time / 1000), position: tr.dir === 1 ? "aboveBar" : "belowBar",
            color: tr.pnl >= 0 ? "#34D399" : "#FBBF24", shape: "circle", text: (tr.pnl >= 0 ? "+" : "") + tr.pnl.toFixed(2) });
        }
      }
      const p = sh.c.pos;
      if (p && p.i >= from && p.i < n) {
        markers.push({ time: Math.floor(closedBars[p.i].time / 1000), position: p.dir === 1 ? "belowBar" : "aboveBar",
          color: "#C4B5FD", shape: p.dir === 1 ? "arrowUp" : "arrowDown", text: p.dir === 1 ? "COMPRA · abierta" : "SHORT · abierta" });
      }
    }
    markers.sort((a, b) => a.time - b.time);
    candleSeries.setMarkers(markers);

    const vis = TF_CFG[state.tf].visibleBars;
    const total = candles.length;
    if (total > vis) mainChart.timeScale().setVisibleLogicalRange({ from: total - vis, to: total + 4 });
    else mainChart.timeScale().fitContent();
    document.getElementById("chart-tf-label").textContent = state.tf;
    renderPositionLines(data, vm);
    renderChecklist(data);
  }

  // Checklist de la última vela cerrada: qué condiciones de compra se cumplen
  function renderChecklist(data) {
    const box = document.getElementById("bb-checklist");
    if (!box) return;
    const { ind } = data;
    const i = ind.n - 1;
    if (i < 1) { box.innerHTML = ""; return; }
    if (ind.n < ENGINE.P.emaLen) {
      box.innerHTML = '<span class="bb-check-title">' + state.symbol + ': historial insuficiente (' + ind.n + '/' + ENGINE.P.emaLen + ' velas). Sin señales hasta que los indicadores estén listos.</span>';
      return;
    }
    const f = (v, d) => Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
    const dec = ind.c[i] >= 1000 ? 2 : ind.c[i] >= 1 ? 3 : 5;
    const items = [
      [ind.c[i] > ind.bbUpper[i], "Cierre " + f(ind.c[i], dec) + " > banda superior " + f(ind.bbUpper[i], dec)],
      [ind.v[i] > 1.3 * ind.volMa[i], "Volumen " + (ind.volMa[i] > 0 ? (ind.v[i] / ind.volMa[i]).toFixed(2) : "--") + "× (mín. 1.3×)"],
      [ind.c[i] > ind.ema800[i], "Precio > EMA 800 (" + f(ind.ema800[i], dec) + ")"],
      [ind.adx[i] > 25, "ADX " + f(ind.adx[i], 1) + " (mín. 25)"],
      [ind.atrPct[i] >= 0.0035, "ATR " + (ind.atrPct[i] * 100).toFixed(2) + "% (mín. 0.35%)"]
    ];
    const okCount = items.filter(x => x[0]).length;
    box.innerHTML = '<span class="bb-check-title">Última vela cerrada de ' + state.symbol + ' · ' + fmtDateTimeAST.format(new Date(ind.t[i])) +
      ' AST · condiciones de compra: ' + okCount + '/5' + (ind.longSig[i] ? ' · ¡SEÑAL DE COMPRA!' : '') + '</span>' +
      items.map(x => '<span class="bb-check ' + (x[0] ? "ok" : "no") + '">' + (x[0] ? "✓ " : "✗ ") + x[1] + "</span>").join("");
    document.querySelectorAll(".lg-short-item").forEach(e => { e.style.display = (state.acc === "Futures_0.05" || state.acc === "Futures_ProPlus") ? "" : "none"; });
  }

  // Shared $100 account (all 13 coins) for the current tf x account, provided by portfolio.js.
  function sharedFor(tf, acc, sym) {
    const api = window.__BB_SHARED_API__;
    if (!api) return null;
    const v = api.view(tf, acc);
    if (!v || !v.coins[sym]) return null;
    return { v, c: v.coins[sym] };
  }

  // Replace the standalone live replay in vm with this coin's trades/position from the shared account (chart markers).
  function applySharedToChart(vm) {
    const sh = sharedFor(state.tf, state.acc, state.symbol);
    if (!sh) return;
    vm.liveRes = Object.assign({}, vm.liveRes, { trades: sh.c.pc.trades, position: sh.c.pos, pending: sh.c.pending });
  }

  function renderLiveTab(data, vm) {
    const { ind, closedBars } = data;
    const { strat, liveStart, liveRes, liveStats } = vm;
    const n = closedBars.length;
    const closedCount = Math.max(0, n - liveStart);

    // Compute live equity using livePrice if position is open
    let equity = liveRes.balance;
    let unrealized = 0;
    const pxNow = state.livePrice !== null ? state.livePrice : (n > 0 ? ind.c[n - 1] : null);
    if (liveRes.position && pxNow !== null) {
      const p = liveRes.position;
      unrealized = p.units * (pxNow - p.entry) * p.dir - p.units * pxNow * strat.fee_per_side;
      equity = liveRes.balance + unrealized;
    }

    let totalPnl = equity - 100.0;
    const sh = sharedFor(state.tf, state.acc, state.symbol);
    if (sh) {
      totalPnl = sh.c.pnl;
      equity = totalPnl;
    }
    document.getElementById("live-balance").textContent = sh ? formatSignedUSD(totalPnl) : formatUSD(equity);
    const pnlEl = document.getElementById("live-pnl");
    pnlEl.textContent = `${formatSignedUSD(totalPnl)} (${formatSignedPct(totalPnl)})`;
    pnlEl.className = "kpi-sub mono " + pnlClass(totalPnl);

    const coinTrades = sh ? sh.c.pc.trades : liveRes.trades;
    const nTr = sh ? sh.c.trades : liveStats.trades;
    const nWin = sh ? sh.c.wins : liveStats.wins;
    document.getElementById("live-winrate").textContent = nTr > 0 ? (nWin / nTr * 100).toFixed(1) + "%" : "--%";
    document.getElementById("live-trades-count").textContent = `${nTr} cerradas (${nWin} ganadas)`;
    if (sh) {
      // worst drop of this coin's contribution (in $ of the shared account)
      const ci = sh.v.r.syms.indexOf(state.symbol);
      let peak = 0, dd = 0;
      for (const row of sh.v.r.contrib) { const x = row[ci]; if (x > peak) peak = x; if (peak - x > dd) dd = peak - x; }
      if (sh.c.pnl < peak && peak - sh.c.pnl > dd) dd = peak - sh.c.pnl;
      document.getElementById("live-dd").textContent = formatUSD(dd);
    } else {
      document.getElementById("live-dd").textContent = liveStats.maxDd.toFixed(1) + "%";
    }
    document.getElementById("live-bars-count").textContent = String(closedCount);
    document.getElementById("live-strategy-tag").textContent = `${strat.name} · ${strat.label}`;

    // Open position card
    const pill = document.getElementById("pos-status-pill");
    const posBody = document.getElementById("open-position-body");
    const livePos = sh ? sh.c.pos : liveRes.position;
    const livePending = sh ? sh.c.pending : liveRes.pending;
    if (!livePos) {
      pill.textContent = "EN ESPERA";
      pill.className = "status-pill pill-flat";
      const timingText = "señal Bollinger Pro confirmada al cierre";
      let html = `
        <div class="pos-flat-box">
          Sin posición abierta · esperando próxima ${timingText}
          <small>El bot evalúa cada vela cerrada de ${state.tf} y ejecuta automáticamente al siguiente open.</small>
        </div>`;
      if (livePending !== 0) {
        const dirTxt = livePending === 1 ? "COMPRA (LONG)" : (strat.allow_short ? "VENTA (SHORT)" : "SEÑAL BAJISTA (ignorada en spot)");
        html += `<div class="pending-note">⚡ Señal pendiente al próximo open: ${dirTxt}</div>`;
      }
      posBody.innerHTML = html;
    } else {
      const p = livePos;
      const isLong = p.dir === 1;
      if (sh) unrealized = sh.c.unreal + sh.c.openPartial;
      pill.textContent = (isLong ? "LONG ACTIVO" : "SHORT ACTIVO") + (p.edited ? " · editado" : "");
      pill.className = "status-pill " + (isLong ? "pill-long" : "pill-short");

      const entryTimeMs = closedBars[p.i].time;
      const heldMs = Date.now() - entryTimeMs;
      const barsHeld = n - p.i;
      const unrlPct = (unrealized / p.notional) * 100;
      const stopTxt = p.stop !== null ? `${levelPrice(p.stop)} (${REASON_ES[p.stop_reason] || p.stop_reason})` : "Sin stop fijo";

      posBody.innerHTML = `
        <div class="pos-grid">
          <div class="mini-kpi">
            <span>Entrada</span>
            <strong class="mono">${levelPrice(p.entry)}</strong>
          </div>
          <div class="mini-kpi">
            <span>Stop Actual</span>
            <strong class="mono">${stopTxt}</strong>
          </div>
          <div class="mini-kpi">
            <span>P&amp;L No Realizado</span>
            <strong class="mono ${pnlClass(unrealized)}">${formatSignedUSD(unrealized)} (${formatSignedPct(unrlPct)})</strong>
          </div>
          <div class="mini-kpi">
            <span>Tiempo en Trade</span>
            <strong class="mono">${formatDuration(heldMs)} (${barsHeld} velas)</strong>
          </div>
          <div class="mini-kpi">
            <span>Tamaño</span>
            <strong class="mono">${formatUSD(p.notional * (p.units / p.units0))} (${sh ? "riesgo 5% de la cuenta si toca el stop · máx. 4 a la vez" : strat.position_size_pct + "%"})</strong>
          </div>
          <div class="mini-kpi">
            <span>Apertura (AST)</span>
            <strong class="mono">${fmtDateTimeAST.format(new Date(entryTimeMs))}</strong>
          </div>
        </div>` + (sh ? window.__BB_SHARED_API__.levelsHtml(p, state.symbol) : "") +
      (sh ? `<button class="pf-btn pf-btn-danger detail-close-btn" data-coin="${state.symbol}" type="button">Cerrar operación</button>
        <p class="pf-note">Cierra esta posición de papel al precio actual. Los cierres manuales se guardan en este dispositivo.</p>` : "");
    }

    // Live Equity Curve
    ensureEquityChart("live");
    const eqPts = [];
    const startSec = Math.floor(BOT_START_MS / 1000);
    eqPts.push({ time: startSec - Math.floor(TF_CFG[state.tf].ms / 1000), value: sh ? 0 : 100.0 });
    if (sh) {
      const ci = sh.v.r.syms.indexOf(state.symbol);
      for (let k = 0; k < sh.v.r.curve.length; k++) {
        eqPts.push({ time: Math.floor(sh.v.r.curve[k].time / 1000), value: Number(sh.v.r.contrib[k][ci].toFixed(4)) });
      }
    } else {
      for (let k = 0; k < liveRes.eq.length; k++) {
        eqPts.push({ time: Math.floor(ind.t[liveStart + k] / 1000), value: Number(liveRes.eq[k].toFixed(4)) });
      }
    }
    if (eqPts.length === 1) {
      eqPts.push({ time: Math.floor(Date.now() / 1000), value: sh ? 0 : 100.0 });
    }
    const dedupEq = [];
    for (const q of eqPts) { if (dedupEq.length && dedupEq[dedupEq.length - 1].time === q.time) dedupEq[dedupEq.length - 1] = q; else dedupEq.push(q); }
    eqPts.length = 0; eqPts.push(...dedupEq);
    liveEqSeries.setData(eqPts);
    liveEqChart.timeScale().fitContent();

    // Daily / Weekly P&L summary
    renderPeriodSummary(coinTrades, closedBars);

    // Live Trades table
    document.getElementById("live-trades-badge").textContent = `${coinTrades.length} ops`;
    const tbody = document.getElementById("live-trades-tbody");
    if (coinTrades.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">Aún no hay operaciones cerradas desde el 1 ene 2027 10:00 AST.</td></tr>`;
    } else {
      const rows = [...coinTrades].reverse().map(tr => `
        <tr>
          <td class="mono">
            <div>${fmtDateTimeAST.format(new Date(closedBars[tr.entry_i].time))}</div>
            <div class="muted-text">${fmtDateTimeAST.format(new Date(closedBars[tr.exit_i].time))}</div>
          </td>
          <td><span class="side-tag ${tr.dir === 1 ? "side-long" : "side-short"}">${tr.dir === 1 ? "LONG" : "SHORT"}</span></td>
          <td class="num mono">
            <div>${formatUSD(tr.entry)}</div>
            <div class="muted-text">${formatUSD(tr.exit)}</div>
          </td>
          <td>${REASON_ES[tr.reason] || tr.reason}</td>
          <td class="num mono ${pnlClass(tr.pnl)}">
            <div>${formatSignedUSD(tr.pnl)}</div>
            <div>${formatSignedPct(tr.ret * 100)}</div>
            ${tr.notional !== undefined && sh ? `<div class="muted-text">Tam. ${formatUSD(tr.notional)}</div>` : ""}
          </td>
        </tr>`).join("");
      tbody.innerHTML = rows;
    }

    // Recent Red Pill signals
    renderRecentSignals(data);
    if (candleSeries) renderPositionLines(data, vm);
    if (window.__BB_SHARED_API__ && window.__BB_SHARED_API__.updateEditPreview) window.__BB_SHARED_API__.updateEditPreview();
  }

  function renderPeriodSummary(trades, closedBars) {
    const el = document.getElementById("pnl-period-summary");
    if (!trades.length) {
      el.innerHTML = `
        <div class="period-box">
          <h4>Por Día (AST)</h4>
          <div class="period-row"><span class="muted-text">Sin cierres todavía</span><span class="mono">$0.00</span></div>
        </div>
        <div class="period-box">
          <h4>Por Semana</h4>
          <div class="period-row"><span class="muted-text">Sin cierres todavía</span><span class="mono">$0.00</span></div>
        </div>`;
      return;
    }

    const byDay = new Map();
    const byWeek = new Map();
    for (const tr of trades) {
      const ms = closedBars[tr.exit_i].time;
      const dayKey = fmtDayAST.format(new Date(ms));
      const d = new Date(ms - 4 * 3600 * 1000);
      const jan1 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
      const weekNum = Math.ceil((((d - jan1) / 86400000) + jan1.getUTCDay() + 1) / 7);
      const weekKey = `${d.getUTCFullYear()}-S${String(weekNum).padStart(2, "0")}`;

      byDay.set(dayKey, (byDay.get(dayKey) || 0) + tr.pnl);
      byWeek.set(weekKey, (byWeek.get(weekKey) || 0) + tr.pnl);
    }

    const dayRows = Array.from(byDay.entries()).reverse().slice(0, 7).map(([k, v]) =>
      `<div class="period-row"><span class="mono">${k}</span><span class="mono ${pnlClass(v)}">${formatSignedUSD(v)}</span></div>`
    ).join("");
    const weekRows = Array.from(byWeek.entries()).reverse().slice(0, 6).map(([k, v]) =>
      `<div class="period-row"><span class="mono">${k}</span><span class="mono ${pnlClass(v)}">${formatSignedUSD(v)}</span></div>`
    ).join("");

    el.innerHTML = `
      <div class="period-box"><h4>Por Día (AST)</h4>${dayRows}</div>
      <div class="period-box"><h4>Por Semana</h4>${weekRows}</div>`;
  }


  function renderRecentSignals(data) {
    const { ind, closedBars } = data;
    const list = [];
    const fut = (state.acc === "Futures_0.05" || state.acc === "Futures_ProPlus");
    for (let i = closedBars.length - 1; i >= 0 && list.length < 8; i--) {
      if (ind.longSig[i]) list.push({ time: closedBars[i].time, dir: 1, kind: "Ruptura Bollinger + filtros", price: closedBars[i].close });
      else if (fut && ind.shortSig[i]) list.push({ time: closedBars[i].time, dir: -1, kind: "Ruptura bajista + filtros", price: closedBars[i].close });
    }
    const el = document.getElementById("recent-signals-list");
    el.innerHTML = list.slice(0, 6).map(sg =>
      '<div class="sig-row"><div class="sig-left">' +
      '<span class="side-tag ' + (sg.dir === 1 ? "side-long" : "side-short") + '">' + (sg.dir === 1 ? "COMPRA" : "SHORT") + '</span>' +
      '<span class="sig-type">' + sg.kind + '</span></div>' +
      '<div class="mono" style="text-align:right"><div>' + formatUSD(sg.price) + '</div>' +
      '<div class="muted-text" style="font-size:10px">' + fmtDateTimeAST.format(new Date(sg.time)) + ' AST</div></div></div>'
    ).join("") || '<div class="muted-text">Sin señales recientes.</div>';
  }

  function renderHistoryTab(data, vm) {
    const { ind } = data;
    const { start30, res30, stats30, bh30, monthly } = vm;

    document.getElementById("h30-final").textContent = formatUSD(stats30.final);
    const pnl30El = document.getElementById("h30-pnl");
    pnl30El.textContent = `${formatSignedUSD(stats30.pnl)} (${formatSignedPct(stats30.pnl)})`;
    pnl30El.className = "mono " + pnlClass(stats30.pnl);
    document.getElementById("h30-win").textContent = stats30.trades > 0 ? `${stats30.winPct.toFixed(1)}% (${stats30.trades})` : "0 ops";
    document.getElementById("h30-dd").textContent = stats30.maxDd.toFixed(1) + "%";
    document.getElementById("h30-bh-pill").textContent = `${state.symbol} B&H: ${formatUSD(bh30)}`;

    // 30d equity chart
    ensureEquityChart("h30");
    const pts = [];
    for (let k = 0; k < res30.eq.length; k++) {
      pts.push({ time: Math.floor(ind.t[start30 + k] / 1000), value: Number(res30.eq[k].toFixed(4)) });
    }
    h30EqSeries.setData(pts);
    h30EqChart.timeScale().fitContent();

    // Monthly table
    const avg = monthly.length ? monthly.reduce((a, r) => a + r.pnl, 0) / monthly.length : 0;
    const posPct = monthly.length ? (monthly.filter(r => r.pnl > 1e-9).length / monthly.length) * 100 : 0;
    document.getElementById("monthly-avg-pill").textContent = `Prom: ${formatSignedUSD(avg)} · ${posPct.toFixed(0)}% pos`;

    const tbody = document.getElementById("monthly-tbody");
    tbody.innerHTML = [...monthly].reverse().map(r => `
      <tr>
        <td class="mono">${r.month}</td>
        <td class="num mono">${r.trades}</td>
        <td class="num mono">${r.trades > 0 ? r.winPct.toFixed(1) + "%" : "--"}</td>
        <td class="num mono">${formatUSD(r.final)}</td>
        <td class="num mono ${pnlClass(r.pnl)}">${formatSignedUSD(r.pnl)}</td>
        <td class="num mono">${r.maxDd.toFixed(1)}%</td>
        <td class="num mono ${pnlClass(r.bhPnl)}">${formatUSD(r.buyHold)}</td>
      </tr>`).join("") || `<tr><td colspan="7" class="empty-cell">Sin datos mensuales suficientes.</td></tr>`;
  }

  function renderStrategyTab(data, vm) {
    const { strat } = vm;
    document.getElementById("strat-title-sub").textContent = `${state.tf} · ${strat.scenario}`;
    document.getElementById("strat-timing-pill").textContent = "Cierre de vela 15m";
    document.getElementById("strat-dir").textContent = strat.direction;
    document.getElementById("strat-fee").textContent = (strat.fee_per_side * 100).toFixed(2) + "% + 0.02% desliz.";
    {
      document.getElementById("strat-size").textContent = "Riesgo 5%";
      const sEl = document.getElementById("strat-size-setting");
      if (sEl) {
        let eq = null;
        try { const pf = window.__BB_PORTFOLIO__ && window.__BB_PORTFOLIO__.pf.shared[state.tf + "|" + state.acc]; if (pf) eq = pf.equity; } catch (e) {}
        sEl.textContent = "Riesgo por operación: 5% de la cuenta" + (eq !== null ? " (ahora $" + (eq * 0.05).toFixed(2) + ")" : "");
      }
    }
    document.getElementById("strat-rules-list").innerHTML = strat.rules_es.map(r => `<li>${r}</li>`).join("");
    const rl = document.getElementById("strat-rules-list");
    if (!document.getElementById("binance-warning")) {
      const w = document.createElement("div");
      w.id = "binance-warning";
      w.className = "warn-note";
      w.textContent = "Binance Spot 0.1% no está en este bot: en la investigación esta estrategia perdió pagando 0.1% por lado (diciembre: $100 → $99.61). Por eso solo hay MEXC 0%, Futuros 0.05% y Futuros Pro+.";
      rl.parentNode.insertBefore(w, rl.nextSibling);
    }

    // Comparison of all 3 accounts on current timeframe
    document.getElementById("comp-tf-label").textContent = state.tf;
    const rows = ["MEXC_0", "Futures_0.05"].map(accId => {
      const m = computeViewModels(data, state.tf, accId);
      const liveFinal = m.liveRes.balance;
      const isCur = accId === state.acc;
      return `
        <tr style="${isCur ? "background:rgba(139,92,246,0.14);" : ""}">
          <td><strong>${m.strat.shortName}</strong> <span class="muted-text" style="font-size:10px">${m.strat.direction}</span></td>
          <td class="num mono ${pnlClass(liveFinal - 100)}">${formatUSD(liveFinal)}</td>
          <td class="num mono ${pnlClass(m.stats30.pnl)}">${formatUSD(m.stats30.final)}</td>
          <td class="num mono">${m.stats30.trades}</td>
        </tr>`;
    }).join("");
    document.getElementById("comp-tbody").innerHTML = rows;
  }

  function updateLivePriceDependentUI() {
    const data = state.cache[state.symbol + "|" + state.tf];
    if (!data) return;
    const vm = computeViewModels(data, state.tf, state.acc);
    applySharedToChart(vm);
    if (data.formingBar && candleSeries && state.livePrice !== null) {
      candleSeries.update({
        time: Math.floor(data.formingBar.time / 1000),
        open: data.formingBar.open,
        high: Math.max(data.formingBar.high, state.livePrice),
        low: Math.min(data.formingBar.low, state.livePrice),
        close: state.livePrice
      });
    }
    renderLiveTab(data, vm);
  }

  function updateSymbolLabels() {
    const sym = state.symbol;
    const tl = document.querySelector(".ticker-label");
    if (tl) tl.textContent = sym + "USDT";
    const bs = document.querySelector(".brand-sub");
    if (bs) bs.textContent = "Bot Autónomo 15m · " + sym + " / USDT";
  }

  async function refreshCurrentView(force = false) {
    if (state.view === "portfolio") {
      if (window.__BB_PORTFOLIO_REFRESH__) window.__BB_PORTFOLIO_REFRESH__(force);
      return;
    }
    const tf = state.tf;
    const sym = state.symbol;
    state.loadingTf = tf;
    const loader = document.getElementById("chart-loader");
    if (!state.cache[sym + "|" + tf]) loader.classList.remove("hidden");
    showError("");
    updateSymbolLabels();

    try {
      const data = await loadTimeframeData(tf, force, sym);
      if (state.tf !== tf || state.symbol !== sym) return; // user switched mid-flight
      if (window.__BB_SHARED_API__) {
        try { await window.__BB_SHARED_API__.ensureShared(tf, state.acc, force); } catch (e) { console.error(e); }
        if (state.tf !== tf || state.symbol !== sym || state.view === "portfolio") return;
      }
      const vm = computeViewModels(data, tf, state.acc);
      applySharedToChart(vm);
      renderChart(data, vm);
      renderLiveTab(data, vm);
      renderHistoryTab(data, vm);
      renderStrategyTab(data, vm);
    } catch (err) {
      showError("Error cargando datos de Binance: " + (err && err.message ? err.message : String(err)));
    } finally {
      loader.classList.add("hidden");
      state.loadingTf = null;
    }
  }

  function bindEvents() {
    document.querySelectorAll("#tf-selector .seg-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const tf = btn.dataset.tf;
        if (tf === state.tf) return;
        state.tf = tf;
        document.querySelectorAll("#tf-selector .seg-btn").forEach(b => {
          b.classList.toggle("active", b === btn);
          b.setAttribute("aria-selected", String(b === btn));
        });
        refreshCurrentView(false);
      });
    });

    document.querySelectorAll("#acc-selector .seg-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const acc = btn.dataset.acc;
        if (acc === state.acc) return;
        state.acc = acc;
        document.querySelectorAll("#acc-selector .seg-btn").forEach(b => {
          b.classList.toggle("active", b === btn);
          b.setAttribute("aria-selected", String(b === btn));
        });
        refreshCurrentView(false);
      });
    });

    document.querySelectorAll(".main-tabs .tab-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.tab;
        state.tab = tab;
        document.querySelectorAll(".main-tabs .tab-btn").forEach(b => {
          b.classList.toggle("active", b === btn);
          b.setAttribute("aria-selected", String(b === btn));
        });
        document.querySelectorAll(".tab-panel").forEach(p => {
          p.classList.toggle("active", p.id === "tab-" + tab);
        });
        // Re-render chart markers & resize equity charts when switching tabs
        const data = state.cache[state.symbol + "|" + state.tf];
        if (data) {
          const vm = computeViewModels(data, state.tf, state.acc);
          applySharedToChart(vm);
          renderChart(data, vm);
          if (tab === "history" && h30EqChart) {
            const el = document.getElementById("h30-equity-chart");
            h30EqChart.applyOptions({ width: el.clientWidth });
            h30EqChart.timeScale().fitContent();
          }
          if (tab === "live" && liveEqChart) {
            const el = document.getElementById("live-equity-chart");
            liveEqChart.applyOptions({ width: el.clientWidth });
            liveEqChart.timeScale().fitContent();
          }
        }
      });
    });

    const toggleMap = [
      ["toggle-lines", "showLines"],
      ["toggle-signals", "showSignals"],
      ["toggle-trades", "showTrades"]
    ];
    for (const [id, key] of toggleMap) {
      document.getElementById(id).addEventListener("click", (e) => {
        state[key] = !state[key];
        e.currentTarget.classList.toggle("active", state[key]);
        const data = state.cache[state.symbol + "|" + state.tf];
        if (data) { const vmT = computeViewModels(data, state.tf, state.acc); applySharedToChart(vmT); renderChart(data, vmT); }
      });
    }
  }

  // Expose debug/verification hook
  window.__BB_STATE__ = state;
  window.__BB_INTERNALS__ = { loadTimeframeData, computeViewModels, COINS, BOT_START_MS, TF_CFG, formatUSD, formatSignedUSD, formatSignedPct, pnlClass, fmtDateTimeAST, REASON_ES };
  window.__BB_REFRESH__ = refreshCurrentView;
  window.__BB_RENDER_TICKER__ = function () { try { updateSymbolLabels(); renderTicker(); } catch (_) {} };
  Object.defineProperty(window, "__BB_CHART_LINES__", { get: () => ({
    lines: positionLines.map(l => Object.assign({}, l.options())),
    overlay: [...document.querySelectorAll("#chart-level-overlay .chart-level-label")].map(e => ({ text: e.textContent, top: e.style.top, display: e.style.display }))
  }) });

  document.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    refreshTicker();
    refreshCurrentView(false);
    setInterval(refreshTicker, 8000);
    setInterval(updateCountdown, 1000);
    updateCountdown();
  });
})();
