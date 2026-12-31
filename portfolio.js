// Portafolio: 12 criptos, cada una con su propia cuenta de papel de $100 por temporalidad y cuenta.
(function () {
  "use strict";
  const I = window.__RP_INTERNALS__;
  const state = window.__RP_STATE__;
  const ENGINE = window.RPEngine;
  const COINS = I.COINS;
  const COIN_NAMES = { BTC: "Bitcoin", ETH: "Ethereum", SOL: "Solana", BNB: "BNB", XRP: "XRP", DOGE: "Dogecoin",
    ADA: "Cardano", AVAX: "Avalanche", LINK: "Chainlink", DOT: "Polkadot", LTC: "Litecoin", TRX: "TRON" };
  const COIN_COLORS = { BTC: "#F7931A", ETH: "#8C9EFF", SOL: "#14F195", BNB: "#F3BA2F", XRP: "#9AA5B1", DOGE: "#C2A633",
    ADA: "#3CC8C8", AVAX: "#E84142", LINK: "#2A5ADA", DOT: "#E6007A", LTC: "#BFBBBB", TRX: "#FF060A" };

  const pf = { results: {}, loading: false, loadedKey: null, errors: {}, eqChart: null, eqSeries: null, runId: 0 };

  function el(id) { return document.getElementById(id); }
  function priceDecimals(v) {
    if (v === null || v === undefined || Number.isNaN(v)) return 2;
    if (v >= 1000) return 2;
    if (v >= 1) return 3;
    return 5;
  }
  function fmtPrice(v) {
    if (v === null || v === undefined || Number.isNaN(v)) return "--";
    const d = priceDecimals(v);
    return "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function logo(sym) {
    return '<span class="coin-logo" style="--coin:' + COIN_COLORS[sym] + '">' + sym.slice(0, sym.length > 3 ? 4 : 3) + "</span>";
  }

  // Compute one coin's live paper account for tf/acc
  function computeCoin(sym, data, tf, acc) {
    const vm = I.computeViewModels(data, tf, acc);
    const { strat, liveRes, liveStats, liveStart } = vm;
    const n = data.closedBars.length;
    const tk = state.tickers ? state.tickers[sym] : null;
    const pxNow = tk ? tk.price : (data.formingBar ? data.formingBar.close : (n ? data.ind.c[n - 1] : null));
    let equity = liveRes.balance, unreal = 0;
    const pos = liveRes.position;
    if (pos && pxNow !== null) {
      unreal = pos.units * (pxNow - pos.entry) * pos.dir - pos.units * pxNow * strat.fee_per_side;
      equity = liveRes.balance + unreal;
    }
    // last signal of the strategy's timing
    const sig = data.ind.signals[strat.entry_timing];
    let lastSig = null;
    for (let i = n - 1; i >= Math.max(0, liveStart - 400); i--) {
      if (sig[i] !== 0) { lastSig = { dir: sig[i], time: data.ind.t[i] }; break; }
    }
    return { sym, data, vm, strat, equity, unreal, pos, pxNow, changePct: tk ? tk.changePct : null,
      trades: liveStats.trades, wins: liveStats.wins, winPct: liveStats.winPct, lastSig,
      pnl: equity - 100, pnlPct: equity - 100 };
  }

  async function runPool(items, limit, fn) {
    let idx = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (idx < items.length) {
        const it = items[idx++];
        await fn(it);
      }
    });
    await Promise.all(workers);
  }

  async function refreshPortfolio(force = false) {
    const tf = state.tf, acc = state.acc;
    const key = tf + "|" + acc;
    const run = ++pf.runId;
    pf.loading = true;
    el("pf-loading").classList.remove("hidden");
    renderGrid();
    const order = ["BTC"].concat(COINS.filter(c => c !== "BTC"));
    let done = 0;
    await runPool(order, 4, async (sym) => {
      try {
        const data = await I.loadTimeframeData(tf, force, sym);
        if (run !== pf.runId) return;
        pf.results[sym + "|" + key] = computeCoin(sym, data, tf, acc);
        delete pf.errors[sym];
      } catch (err) {
        pf.errors[sym] = err && err.message ? err.message : String(err);
      }
      done++;
      if (run !== pf.runId) return;
      el("pf-loading-text").textContent = "Cargando " + done + "/12 monedas…";
      renderGrid();
    });
    if (run !== pf.runId) return;
    pf.loading = false;
    pf.loadedKey = key;
    el("pf-loading").classList.add("hidden");
    const failed = COINS.filter(s => pf.errors[s]);
    el("pf-error").classList.toggle("hidden", failed.length === 0);
    el("pf-error").textContent = failed.length ? "No se pudieron cargar: " + failed.join(", ") : "";
    renderAll();
  }

  function currentResults() {
    const key = state.tf + "|" + state.acc;
    return COINS.map(sym => {
      const r = pf.results[sym + "|" + key];
      if (!r) return null;
      // recompute with latest ticker price
      return computeCoin(sym, r.data, state.tf, state.acc);
    });
  }

  function posHtml(r) {
    if (!r.pos) {
      let s = '<span class="pf-flat">Sin posición</span>';
      if (r.vm.liveRes.pending !== 0) s += ' <span class="pf-pending">· señal pendiente</span>';
      return s;
    }
    const p = r.pos;
    const side = p.dir === 1 ? "LONG" : "SHORT";
    return '<span class="pf-side ' + (p.dir === 1 ? "long" : "short") + '">' + side + "</span>" +
      '<span class="mono"> @ ' + fmtPrice(p.entry) + "</span>" +
      '<span class="pf-stop mono">Stop ' + (p.stop === null ? "--" : fmtPrice(p.stop)) + "</span>" +
      '<span class="mono ' + I.pnlClass(r.unreal) + '">' + I.formatSignedUSD(r.unreal) + "</span>";
  }

  function renderGrid() {
    const res = currentResults();
    const html = COINS.map((sym, i) => {
      const r = res[i];
      const tk = state.tickers ? state.tickers[sym] : null;
      const price = r ? r.pxNow : (tk ? tk.price : null);
      const chg = tk ? tk.changePct : null;
      if (!r) {
        return '<button class="coin-card loading" data-coin="' + sym + '" type="button">' +
          '<div class="coin-head">' + logo(sym) + '<div class="coin-id"><strong>' + sym + '</strong><small>' + COIN_NAMES[sym] + "</small></div>" +
          '<div class="coin-price mono">' + fmtPrice(price) + "</div></div>" +
          '<div class="coin-skel">' + (pf.errors[sym] ? "Error: " + pf.errors[sym] : "Cargando…") + "</div></button>";
      }
      const cls = r.pnl > 1e-9 ? "pos" : (r.pnl < -1e-9 ? "neg" : "flat");
      const sig = r.lastSig ? '<span class="' + (r.lastSig.dir === 1 ? "pos-text" : "neg-text") + '">' + (r.lastSig.dir === 1 ? "B alcista" : "B bajista") +
        '</span> <small class="mono">' + I.fmtDateTimeAST.format(new Date(r.lastSig.time)) + "</small>" : "--";
      return '<button class="coin-card ' + cls + '" data-coin="' + sym + '" type="button">' +
        '<div class="coin-head">' + logo(sym) +
          '<div class="coin-id"><strong>' + sym + '</strong><small>' + COIN_NAMES[sym] + "</small></div>" +
          '<div class="coin-price-block"><div class="coin-price mono">' + fmtPrice(price) + "</div>" +
          '<div class="coin-chg mono ' + (chg === null ? "" : (chg >= 0 ? "pos-text" : "neg-text")) + '">' + (chg === null ? "" : I.formatSignedPct(chg)) + "</div></div>" +
        "</div>" +
        '<div class="coin-balance-row"><div><span class="coin-k">Balance</span><div class="coin-balance mono">' + I.formatUSD(r.equity) + "</div></div>" +
          '<div class="coin-pnl ' + cls + '"><div class="mono">' + I.formatSignedUSD(r.pnl) + '</div><div class="mono coin-pnl-pct">' + I.formatSignedPct(r.pnlPct) + "</div></div></div>" +
        '<div class="coin-pos">' + posHtml(r) + "</div>" +
        '<div class="coin-stats"><span><small>Trades</small><b class="mono">' + r.trades + '</b></span>' +
          '<span><small>Win rate</small><b class="mono">' + (r.trades ? r.winPct.toFixed(1) + "%" : "--") + "</b></span>" +
          '<span class="coin-lastsig"><small>Última señal</small><b>' + sig + "</b></span></div>" +
      "</button>";
    }).join("");
    el("pf-grid").innerHTML = html;
  }

  function renderHeader(res) {
    const ok = res.filter(Boolean);
    const total = ok.reduce((a, r) => a + r.equity, 0) + (COINS.length - ok.length) * 100;
    const start = COINS.length * 100;
    const pnl = total - start;
    const trades = ok.reduce((a, r) => a + r.trades, 0);
    const wins = ok.reduce((a, r) => a + r.wins, 0);
    el("pf-total-balance").textContent = I.formatUSD(total);
    const pe = el("pf-total-pnl");
    pe.textContent = I.formatSignedUSD(pnl) + " (" + I.formatSignedPct(pnl / start * 100) + ")";
    pe.className = "pf-total-pnl mono " + I.pnlClass(pnl);
    el("pf-total-trades").textContent = String(trades);
    el("pf-total-win").textContent = trades ? (wins / trades * 100).toFixed(1) + "%" : "--%";
    el("pf-open-count").textContent = String(ok.filter(r => r.pos).length);
    if (ok.length) {
      const sorted = ok.slice().sort((a, b) => b.pnl - a.pnl);
      const best = sorted[0], worst = sorted[sorted.length - 1];
      el("pf-best").innerHTML = best.sym + ' <span class="mono ' + I.pnlClass(best.pnl) + '">' + I.formatSignedUSD(best.pnl) + "</span>";
      el("pf-worst").innerHTML = worst.sym + ' <span class="mono ' + I.pnlClass(worst.pnl) + '">' + I.formatSignedUSD(worst.pnl) + "</span>";
    } else {
      el("pf-best").textContent = "--"; el("pf-worst").textContent = "--";
    }
    el("pf-scope").textContent = state.tf + " · " + ({ "MEXC_0": "MEXC 0%", "Binance_0.1": "Binance 0.1%", "Futures_0.05": "Futuros 0.05%" })[state.acc];
  }

  function renderEquity(res) {
    const ok = res.filter(Boolean);
    const box = el("pf-equity-chart");
    if (!ok.length || typeof LightweightCharts === "undefined") return;
    if (!pf.eqChart) {
      pf.eqChart = LightweightCharts.createChart(box, {
        width: box.clientWidth, height: 180,
        layout: { background: { type: "solid", color: "transparent" }, textColor: "#767E96", fontSize: 10 },
        grid: { vertLines: { color: "rgba(255,255,255,0.04)" }, horzLines: { color: "rgba(255,255,255,0.04)" } },
        rightPriceScale: { borderColor: "rgba(212,175,55,0.16)" },
        timeScale: { borderColor: "rgba(212,175,55,0.16)", timeVisible: true, secondsVisible: false },
        localization: { timeFormatter: (t) => I.fmtDateTimeAST.format(new Date(t * 1000)) },
        handleScroll: false, handleScale: false
      });
      pf.eqSeries = pf.eqChart.addAreaSeries({ lineColor: "#D4AF37", topColor: "rgba(212,175,55,0.35)", bottomColor: "rgba(212,175,55,0.02)", lineWidth: 2 });
      new ResizeObserver(() => { if (box.clientWidth > 0) pf.eqChart.applyOptions({ width: box.clientWidth }); }).observe(box);
    }
    // sum of per-coin equity curves on the union of bar times (step-forward fill)
    const maps = ok.map(r => {
      const m = new Map();
      const ls = r.vm.liveStart;
      for (let k = 0; k < r.vm.liveRes.eq.length; k++) m.set(r.data.ind.t[ls + k], r.vm.liveRes.eq[k]);
      return m;
    });
    const times = Array.from(new Set([].concat(...maps.map(m => Array.from(m.keys()))))).sort((a, b) => a - b);
    const last = ok.map(() => 100);
    const pts = [{ time: Math.floor(I.BOT_START_MS / 1000) - 1, value: 100 * COINS.length }];
    for (const t of times) {
      let sum = (COINS.length - ok.length) * 100;
      maps.forEach((m, j) => { if (m.has(t)) last[j] = m.get(t); sum += last[j]; });
      pts.push({ time: Math.floor(t / 1000), value: sum });
    }
    // dedupe identical seconds
    const dedup = [];
    for (const p of pts) { if (dedup.length && dedup[dedup.length - 1].time === p.time) dedup[dedup.length - 1] = p; else dedup.push(p); }
    pf.eqSeries.setData(dedup);
    pf.eqChart.applyOptions({ width: box.clientWidth });
    pf.eqChart.timeScale().fitContent();
  }

  function renderFeed(res) {
    const ok = res.filter(Boolean);
    const rows = [];
    for (const r of ok) {
      const t = r.data.ind.t;
      for (const tr of r.vm.liveRes.trades) {
        rows.push({ sym: r.sym, tr, exitT: t[tr.exit_i], entryT: t[tr.entry_i] });
      }
    }
    rows.sort((a, b) => b.exitT - a.exitT || b.entryT - a.entryT);
    const top = rows.slice(0, 15);
    el("pf-feed-count").textContent = rows.length + " cierres";
    if (!top.length) {
      el("pf-feed").innerHTML = '<div class="pf-empty">Todavía no hay trades cerrados desde el inicio (2026-12-31 00:00 AST).</div>';
      return;
    }
    el("pf-feed").innerHTML = top.map(({ sym, tr, exitT }) =>
      '<div class="feed-row"><span class="feed-coin">' + logo(sym) + "<b>" + sym + "</b></span>" +
      '<span class="feed-side ' + (tr.dir === 1 ? "long" : "short") + '">' + (tr.dir === 1 ? "LONG" : "SHORT") + "</span>" +
      '<span class="feed-reason">' + (I.REASON_ES[tr.reason] || tr.reason) + "</span>" +
      '<span class="feed-time mono">' + I.fmtDateTimeAST.format(new Date(exitT)) + "</span>" +
      '<span class="feed-pnl mono ' + I.pnlClass(tr.pnl) + '">' + I.formatSignedUSD(tr.pnl) + "</span></div>").join("");
  }

  function renderAll() {
    const res = currentResults();
    renderGrid();
    renderHeader(res);
    renderEquity(res);
    renderFeed(res);
  }

  function showPortfolio() {
    state.view = "portfolio";
    el("portfolio-view").classList.remove("hidden");
    el("detail-view").classList.add("hidden");
    window.scrollTo(0, 0);
    refreshPortfolio(false);
  }
  function openCoin(sym) {
    state.symbol = sym;
    state.view = "detail";
    state.livePrice = null; state.liveChangePct = null;
    if (state.tickers && state.tickers[sym]) { state.livePrice = state.tickers[sym].price; state.liveChangePct = state.tickers[sym].changePct; }
    el("portfolio-view").classList.add("hidden");
    el("detail-view").classList.remove("hidden");
    el("detail-coin-name").textContent = sym + " / USDT";
    window.scrollTo(0, 0);
    window.__RP_REFRESH__(false);
    refreshTickerForDetail();
  }
  function refreshTickerForDetail() {
    // trigger ticker refresh by reusing the periodic one; labels updated by refreshCurrentView
  }

  function bind() {
    el("pf-grid").addEventListener("click", (e) => {
      const card = e.target.closest(".coin-card");
      if (card) openCoin(card.dataset.coin);
    });
    el("back-to-portfolio").addEventListener("click", showPortfolio);
  }

  window.__RP_PORTFOLIO_REFRESH__ = refreshPortfolio;
  window.__RP_PORTFOLIO_TICK__ = () => { if (state.view === "portfolio" && !pf.loading) renderAll(); };
  window.__RP_PORTFOLIO__ = { pf, showPortfolio, openCoin, currentResults };

  document.addEventListener("DOMContentLoaded", () => {
    bind();
    showPortfolio();
    // refresh portfolio periodically (incremental fetch keeps it light)
    setInterval(() => { if (state.view === "portfolio") refreshPortfolio(true); }, 60000);
  });
})();
