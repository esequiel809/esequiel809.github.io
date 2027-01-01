// Portafolio: 13 criptos con UNA cuenta de papel compartida de $100 por temporalidad y cuenta.
// La simulación compartida vive en shared.js (RPShared.simulateShared).
(function () {
  "use strict";
  const I = window.__BB_INTERNALS__;
  const state = window.__BB_STATE__;
  const COINS = I.COINS;
  const COIN_NAMES = { BTC: "Bitcoin", ETH: "Ethereum", SOL: "Solana", BNB: "BNB", XRP: "XRP", DOGE: "Dogecoin",
    ADA: "Cardano", AVAX: "Avalanche", LINK: "Chainlink", DOT: "Polkadot", LTC: "Litecoin", TRX: "TRON", PROVE: "Succinct" };
  const COIN_COLORS = { BTC: "#F7931A", ETH: "#8C9EFF", SOL: "#14F195", BNB: "#F3BA2F", XRP: "#9AA5B1", DOGE: "#C2A633",
    ADA: "#3CC8C8", AVAX: "#E84142", LINK: "#2A5ADA", DOT: "#E6007A", LTC: "#BFBBBB", TRX: "#FF060A", PROVE: "#A855F7" };

  const pf = { data: {}, shared: {}, loading: false, loadedKey: null, errors: {}, eqChart: null, eqSeries: null, runId: 0, inflight: {} };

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
    return '<span class="coin-logo" style="--coin:' + COIN_COLORS[sym] + '">' + (sym === "PROVE" ? "PRO" : sym.slice(0, sym.length > 3 ? 4 : 3)) + "</span>";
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

  // Load all 13 coins for tf and run the shared-account simulation for tf x acc.
  // ---- Manual closes (saved on this device) ----
  const MANUAL_KEY = "bb_manual_closes_v1";
  function loadManual() {
    try { const a = JSON.parse(localStorage.getItem(MANUAL_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function saveManual(list) {
    try { localStorage.setItem(MANUAL_KEY, JSON.stringify(list)); } catch (e) { console.error(e); }
  }
  function manualFor(tf, acc) { return loadManual().filter(m => m.tf === tf && m.acc === acc); }
  function manualSig(tf, acc) { return manualFor(tf, acc).map(m => m.sym + ":" + m.entry_t + ":" + m.close_t + ":" + m.price).join(";") + "#" + JSON.stringify(ovFor(tf, acc)); }

  // Futuros Pro+: velas semanales de Binance desde antes del 1 oct 2026, para la tendencia semanal (promedio de 10 semanas).
  const PLUS = "Futures_ProPlus";
  pf.weekPrior = {};
  async function loadWeekPrior(tf) {
    if (tf !== "15m") return;
    await runPool(COINS.filter(s => !pf.weekPrior[s]), 4, async (sym) => {
      try {
        const j = await fetchWeekly(sym);
        if (Array.isArray(j) && j.length) pf.weekPrior[sym] = j.map(r => [Number(r[0]), parseFloat(r[4])]);
      } catch (e) { /* sin velas semanales: se usa solo el historial de 15m (suficiente desde el 7 dic 2026) */ }
    });
  }
  async function fetchWeekly(sym) {
    const q = "/api/v3/klines?symbol=" + sym + "USDT&interval=1w&startTime=" + Date.UTC(2025, 6, 1) + "&limit=200";
    let lastErr = null;
    for (const host of ["https://api.binance.com", "https://data-api.binance.vision"]) {
      try { const r = await fetch(host + q, { cache: "no-store" }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); } catch (e) { lastErr = e; }
    }
    throw lastErr;
  }

  function simulateInto(tf, acc) {
    const coins = COINS.filter(s => pf.data[s + "|" + tf]).map(s => ({ sym: s, ind: pf.data[s + "|" + tf].ind, weekPrior: acc === PLUS ? pf.weekPrior[s] : undefined }));
    if (!coins.length) throw new Error("No se pudo cargar ninguna moneda");
    const res = window.BBShared.simulateShared(coins, window.BB_STRATEGIES[tf][acc], I.BOT_START_MS, manualFor(tf, acc), I.TF_CFG[tf].ms, ovFor(tf, acc));
    res.tf = tf; res.acc = acc; res.loaded = coins.map(c => c.sym);
    res.msig = manualSig(tf, acc);
    res.stamp = coins.map(c => { const d = pf.data[c.sym + "|" + tf]; return c.sym + ":" + d.closedBars.length + ":" + (d.closedBars.length ? d.closedBars[d.closedBars.length - 1].time : 0); }).join(",");
    pf.shared[tf + "|" + acc] = res;
    return res;
  }

  async function ensureShared(tf, acc, force) {
    const key = tf + "|" + acc;
    if (pf.inflight[key] && !force) return pf.inflight[key];
    const p = (async () => {
      if (acc === PLUS) await loadWeekPrior(tf);
      const order = ["BTC"].concat(COINS.filter(c => c !== "BTC"));
      let done = 0;
      await runPool(order, 4, async (sym) => {
        try {
          const data = await I.loadTimeframeData(tf, !!force, sym);
          pf.data[sym + "|" + tf] = data;
          delete pf.errors[sym + "|" + tf];
        } catch (err) {
          pf.errors[sym + "|" + tf] = err && err.message ? err.message : String(err);
        }
        done++;
        if (state.view === "portfolio" && state.tf === tf) {
          const lt = el("pf-loading-text");
          if (lt) lt.textContent = "Cargando " + done + "/" + COINS.length + " monedas…";
        }
      });
      return simulateInto(tf, acc);
    })().finally(() => { delete pf.inflight[key]; });
    pf.inflight[key] = p;
    return p;
  }

  function getShared(tf, acc) {
    const r = pf.shared[tf + "|" + acc] || null;
    // manual closes changed since this simulation: replay with the saved closes
    if (r && r.msig !== manualSig(tf, acc)) { try { return simulateInto(tf, acc); } catch (e) { return r; } }
    return r;
  }

  function priceOf(sym, fallback) {
    const tk = state.tickers ? state.tickers[sym] : null;
    if (tk && tk.price > 0) return tk.price;
    if (state.symbol === sym && state.livePrice > 0) return state.livePrice;
    return fallback;
  }

  function confirmDialog(title, text, okLabel) {
    return new Promise(resolve => {
      const m = el("rp-confirm");
      el("rp-confirm-title").textContent = title;
      el("rp-confirm-text").textContent = text;
      el("rp-confirm-ok").textContent = okLabel || "Confirmar";
      m.classList.remove("hidden");
      const done = (v) => { m.classList.add("hidden"); ok.onclick = null; cancel.onclick = null; resolve(v); };
      const ok = el("rp-confirm-ok"), cancel = el("rp-confirm-cancel");
      ok.onclick = () => done(true);
      cancel.onclick = () => done(false);
    });
  }

  function fmtDur(ms) {
    const mins = Math.max(0, Math.floor(ms / 60000));
    const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
    if (d > 0) return d + "d " + h + "h";
    if (h > 0) return h + "h " + m + "m";
    return m + "m";
  }

  async function manualClose(sym) {
    const tf = state.tf, acc = state.acc;
    const v = view(tf, acc);
    const c = v && v.coins[sym];
    if (!c || !c.pos) return;
    const px = priceOf(sym, c.pos ? c.pc.lastClose : null);
    if (!(px > 0)) return;
    const side = c.pos.dir === 1 ? "LONG" : "SHORT";
    const size = c.pos.notional * (c.pos.units / c.pos.units0);
    const upnl = c.unreal + c.openPartial;
    const ok = await confirmDialog("Cerrar operación",
      "¿Cerrar la posición " + side + " de " + sym + " (" + I.formatUSD(size) + ") al precio actual " + fmtPrice(px) +
      "? P&L aproximado: " + I.formatSignedUSD(upnl) + ". Es una operación de papel. El bot esperará la próxima señal de " + sym + ".",
      "Cerrar operación");
    if (!ok) return;
    // re-check: still open after the dialog
    const v2 = view(tf, acc);
    const c2 = v2 && v2.coins[sym];
    if (!c2 || !c2.pos || c2.pos.t !== c.pos.t) { rerenderEverywhere(); return; }
    const px2 = priceOf(sym, c2.pc.lastClose);
    const list = loadManual();
    list.push({ sym, tf, acc, entry_t: c2.pos.t, close_t: Date.now(), price: px2 });
    saveManual(list);
    rerenderEverywhere();
  }

  function rerenderEverywhere() {
    if (state.view === "portfolio") renderAll();
    else if (window.__BB_REFRESH__) window.__BB_REFRESH__(false);
  }

  async function undoManual(index) {
    const list = loadManual();
    if (!list.length) return;
    const ok = await confirmDialog("Deshacer cierre manual", "¿Deshacer este cierre manual? La operación volverá a seguir las reglas del bot.", "Deshacer");
    if (!ok) return;
    if (index === undefined) list.pop(); else list.splice(index, 1);
    saveManual(list);
    rerenderEverywhere();
  }
  async function clearManual() {
    const list = loadManual();
    if (!list.length) return;
    const ok = await confirmDialog("Borrar cierres manuales", "¿Borrar los " + list.length + " cierres manuales guardados en este dispositivo? Todas las operaciones volverán a seguir las reglas del bot.", "Borrar todo");
    if (!ok) return;
    saveManual([]);
    rerenderEverywhere();
  }

  // Display view of the shared account. Open positions are marked at the latest ticker price when available,
  // otherwise at the last closed bar close. Account and coin figures always use the same marks.
  function view(tf, acc) {
    const r = getShared(tf, acc);
    if (!r) return null;
    const strat = I.computeViewModels(pf.data[r.loaded[0] + "|" + tf], tf, acc).strat;
    const fee = strat.fee_per_side;
    const coins = {};
    let equity = r.balance;
    for (const sym of COINS) {
      const pc = r.perCoin[sym];
      if (!pc) { coins[sym] = null; continue; }
      const d = pf.data[sym + "|" + tf];
      const tk = state.tickers ? state.tickers[sym] : null;
      const px = tk ? tk.price : pc.lastClose;
      let unreal = 0, openPartial = 0;
      const pos = pc.position;
      if (pos) {
        unreal = pos.units * (px - pos.entry) * pos.dir - pos.units * px * fee;
        openPartial = pos.realized;
      }
      const pnl = pc.realized + openPartial + unreal;
      equity += openPartial + unreal;
      // last signal of the strategy's timing
      const sig = d.ind.signals[strat.entry_timing];
      const n = d.closedBars.length;
      let lastSig = null;
      for (let i = n - 1; i >= Math.max(0, n - 400); i--) {
        if (sig[i] !== 0) { lastSig = { dir: sig[i], time: d.ind.t[i] }; break; }
      }
      coins[sym] = { sym, pc, data: d, strat, pos, px, unreal, openPartial, pnl, trades: pc.n, wins: pc.wins,
        winPct: pc.winPct, pending: pc.pending, lastSig, changePct: tk ? tk.changePct : null };
    }
    return { r, strat, equity, pnl: equity - 100, coins };
  }

  async function refreshPortfolio(force = false) {
    const tf = state.tf, acc = state.acc;
    const key = tf + "|" + acc;
    const run = ++pf.runId;
    pf.loading = true;
    el("pf-loading").classList.remove("hidden");
    renderGrid();
    try {
      await ensureShared(tf, acc, force);
    } catch (err) {
      console.error(err);
    }
    if (run !== pf.runId) return;
    pf.loading = false;
    pf.loadedKey = key;
    el("pf-loading").classList.add("hidden");
    const failed = COINS.filter(s => pf.errors[s + "|" + tf]);
    el("pf-error").classList.toggle("hidden", failed.length === 0);
    el("pf-error").textContent = failed.length ? "No se pudieron cargar: " + failed.join(", ") : "";
    renderAll();
  }

  function posHtml(c) {
    if (!c.pos) {
      if (c.data.ind.n < window.BBEngine.P.emaLen) {
        return '<span class="pf-flat">Esperando historial (' + c.data.ind.n + '/' + window.BBEngine.P.emaLen + ' velas)</span>';
      }
      let s = '<span class="pf-flat">Sin posición</span>';
      if (c.pending !== 0) s += ' <span class="pf-pending">· señal pendiente</span>';
      return s;
    }
    const p = c.pos;
    const side = p.dir === 1 ? "LONG" : "SHORT";
    const size = p.notional * (p.units / p.units0);
    return '<span class="pf-side ' + (p.dir === 1 ? "long" : "short") + '">' + side + "</span>" +
      '<span class="mono"> ' + I.formatUSD(size) + " @ " + fmtPrice(p.entry) + "</span>" +
      '<span class="pf-stop mono">Riesgo ' + I.formatUSD(p.riskUsd || 5) + (p.levAtEntry ? " · " + p.levAtEntry.toFixed(2) + "x papel" : "") + "</span>" +
      (function () { const x = lockInfo(p); return '<span class="pf-stop mono ' + (x.secured ? "pos-text" : "") + '">' + x.status + (x.locked !== null ? " · si toca stop " + I.formatSignedUSD(x.locked) : "") + "</span>"; })() +
      '<span class="pf-stop mono">' + (p.trail && p.stop_reason !== "sl_manual" ? "Trailing " : "Stop ") + (p.stop === null ? "--" : fmtPrice(p.stop)) + "</span>" +
      '<span class="pf-stop pf-tp mono">' + (has(p.tp) ? "TP " + fmtPrice(p.tp) + " · " + I.formatSignedUSD(window.BBShared.levelInfo(p, p.tp).usd) + " si toca" : (p.trail ? "Sin TP fijo · trailing" : "Sin TP fijo")) + "</span>" + badge(p) +
      '<span class="mono ' + I.pnlClass(c.unreal + c.openPartial) + '">' + I.formatSignedUSD(c.unreal + c.openPartial) + "</span>";
  }

  function renderGrid() {
    const v = view(state.tf, state.acc);
    const html = COINS.map((sym) => {
      const c = v ? v.coins[sym] : null;
      const tk = state.tickers ? state.tickers[sym] : null;
      const price = c ? c.px : (tk ? tk.price : null);
      const chg = tk ? tk.changePct : null;
      if (!c) {
        const err = pf.errors[sym + "|" + state.tf];
        return '<button class="coin-card loading" data-coin="' + sym + '" type="button">' +
          '<div class="coin-head">' + logo(sym) + '<div class="coin-id"><strong>' + sym + '</strong><small>' + COIN_NAMES[sym] + "</small></div>" +
          '<div class="coin-price mono">' + fmtPrice(price) + "</div></div>" +
          '<div class="coin-skel">' + (err ? "Error: " + err : "Cargando…") + "</div></button>";
      }
      const cls = c.pnl > 1e-9 ? "pos" : (c.pnl < -1e-9 ? "neg" : "flat");
      const sig = c.lastSig ? '<span class="' + (c.lastSig.dir === 1 ? "pos-text" : "neg-text") + '">' + (c.lastSig.dir === 1 ? "Compra" : "Short") +
        '</span> <small class="mono">' + I.fmtDateTimeAST.format(new Date(c.lastSig.time)) + "</small>" : "--";
      return '<button class="coin-card ' + cls + '" data-coin="' + sym + '" type="button">' +
        '<div class="coin-head">' + logo(sym) +
          '<div class="coin-id"><strong>' + sym + '</strong><small>' + COIN_NAMES[sym] + "</small></div>" +
          '<div class="coin-price-block"><div class="coin-price mono">' + fmtPrice(price) + "</div>" +
          '<div class="coin-chg mono ' + (chg === null ? "" : (chg >= 0 ? "pos-text" : "neg-text")) + '">' + (chg === null ? "" : I.formatSignedPct(chg)) + "</div></div>" +
        "</div>" +
        '<div class="coin-balance-row"><div><span class="coin-k">Aporte a la cuenta</span><div class="coin-balance mono ' + I.pnlClass(c.pnl) + '">' + I.formatSignedUSD(c.pnl) + "</div></div>" +
          '<div class="coin-pnl ' + cls + '"><div class="mono">' + (c.pos ? "En trade" : "Sin trade") + '</div><div class="mono coin-pnl-pct">' + (c.pos ? I.formatUSD(c.pos.notional * (c.pos.units / c.pos.units0)) : "") + "</div></div></div>" +
        '<div class="coin-pos">' + posHtml(c) + "</div>" +
        '<div class="coin-stats"><span><small>Trades</small><b class="mono">' + c.trades + '</b></span>' +
          '<span><small>Win rate</small><b class="mono">' + (c.trades ? c.winPct.toFixed(1) + "%" : "--") + "</b></span>" +
          '<span class="coin-lastsig"><small>Última señal</small><b>' + sig + "</b></span></div>" +
      "</button>";
    }).join("");
    el("pf-grid").innerHTML = html;
  }

  function renderPlus(v, total) {
    let box = el("pf-plus");
    if (!box) {
      box = document.createElement("div");
      box.id = "pf-plus";
      box.className = "pf-plus";
      const anchor = el("pf-total-balance").parentNode;
      anchor.parentNode.insertBefore(box, anchor.nextSibling);
    }
    const isPlus = state.acc === PLUS;
    box.style.display = isPlus ? "" : "none";
    if (!isPlus) return;
    const p = v && v.r ? v.r.plus : null;
    const rp = p ? p.riskPct : 0.05;
    const riskTxt = (rp * 100).toFixed(1).replace(".0", "") + "%";
    const usd = (Math.max(0, total) * rp).toFixed(2);
    let cool = "Sin pausa · puede abrir operaciones";
    if (p && p.cooling) {
      const left = p.coolUntil - Date.now();
      cool = "En pausa tras una pérdida" + (left > 0 ? " · faltan " + fmtDur(left) : " · termina en la próxima vela") +
        " (hasta " + I.fmtDateTimeAST.format(new Date(p.coolUntil)) + ")";
    }
    const dd = p ? (p.ddFromPeak * 100).toFixed(1) : "0.0";
    const tr = p ? p.trend : {};
    const up = COINS.filter(s => tr[s] === 1), dn = COINS.filter(s => tr[s] === -1);
    box.innerHTML =
      '<div class="pf-plus-head"><b>Futuros Pro+ · reglas de los libros</b><span>Cuenta aparte, sus propios $100 · prueba en vivo desde 1 ene 2027, 10:00 a. m.</span></div>' +
      '<ol class="pf-plus-rules">' +
        '<li><b>Pausa de 12 h</b> después de una operación perdedora (toda la cuenta).</li>' +
        '<li><b>Tendencia semanal:</b> solo compra si la última semana cerró arriba de su promedio de 10 semanas; solo vende en corto si cerró abajo.</li>' +
        '<li><b>Protección:</b> si la cuenta cae 20% desde su máximo, arriesga 2.5% en vez de 5% hasta recuperarse.</li>' +
      '</ol>' +
      '<div class="pf-plus-state">' +
        '<div><small>Riesgo ahora</small><b class="mono ' + (rp < 0.05 ? "warn" : "ok") + '">' + riskTxt + ' · $' + usd + '</b><em>' + (p && p.reduced ? "reducido: cayó " + dd + "% desde el máximo $" + p.peakEq.toFixed(2) : "normal · caída desde el máximo " + dd + "%") + '</em></div>' +
        '<div><small>Pausa</small><b class="' + (p && p.cooling ? "warn" : "ok") + '">' + cool + '</b></div>' +
        '<div><small>Tendencia semanal</small><b><span class="ok">↑ ' + up.length + ' suben</span> · <span class="dn">↓ ' + dn.length + ' bajan</span></b><em>' + (up.length ? "compras: " + up.join(" ") : "") + (up.length && dn.length ? " · " : "") + (dn.length ? "cortos: " + dn.join(" ") : "") + '</em></div>' +
      '</div>';
    const a1 = document.getElementById("pf-size-setting");
    if (a1) a1.textContent = "Riesgo por operación: " + riskTxt + " de la cuenta (ahora $" + usd + ")" + (p && p.reduced ? " · reducido por la regla de protección" : "");
  }

  function renderHeader(v) {
    const start = 100;
    const total = v ? v.equity : start;
    const pnl = total - start;
    const ok = v ? COINS.map(s => v.coins[s]).filter(Boolean) : [];
    const trades = v ? v.r.trades : 0;
    const wins = v ? v.r.wins : 0;
    el("pf-total-balance").textContent = I.formatUSD(total);
    {
      const txt = "Riesgo por operación: 5% de la cuenta (ahora $" + (Math.max(0, total) * 0.05).toFixed(2) + ")";
      const a1 = document.getElementById("pf-size-setting"); if (a1) a1.textContent = txt;
    }
    {
      let bn = document.getElementById("pf-burned");
      if (!bn) { bn = document.createElement("div"); bn.id = "pf-burned"; bn.style.cssText = "margin-top:8px;padding:10px 12px;border-radius:12px;background:rgba(239,68,68,.18);border:1px solid #EF4444;color:#FCA5A5;font-weight:800;text-align:center"; el("pf-total-balance").parentNode.appendChild(bn); }
      const burned = !!(v && v.r && (v.r.burned || v.equity <= 0));
      const low = !burned && v && v.equity < 5;
      bn.style.display = burned || low ? "" : "none";
      bn.textContent = burned ? "CUENTA QUEMADA · el bot dejó de abrir operaciones" : "Cuenta por debajo de $5 · no abre operaciones nuevas";
    }
    renderPlus(v, total);
    const pe = el("pf-total-pnl");
    pe.textContent = I.formatSignedUSD(pnl) + " (" + I.formatSignedPct(pnl / start * 100) + ")";
    pe.className = "pf-total-pnl mono " + I.pnlClass(pnl);
    el("pf-total-trades").textContent = String(trades);
    el("pf-total-win").textContent = trades ? (wins / trades * 100).toFixed(1) + "%" : "--%";
    el("pf-open-count").textContent = String(v ? v.r.open : 0);
    if (ok.length) {
      const sorted = ok.slice().sort((a, b) => b.pnl - a.pnl || COINS.indexOf(a.sym) - COINS.indexOf(b.sym));
      const best = sorted[0], worst = sorted[sorted.length - 1];
      el("pf-best").innerHTML = best.sym + ' <span class="mono ' + I.pnlClass(best.pnl) + '">' + I.formatSignedUSD(best.pnl) + "</span>";
      el("pf-worst").innerHTML = worst.sym + ' <span class="mono ' + I.pnlClass(worst.pnl) + '">' + I.formatSignedUSD(worst.pnl) + "</span>";
    } else {
      el("pf-best").textContent = "--"; el("pf-worst").textContent = "--";
    }
    el("pf-scope").textContent = state.tf + " · " + ({ "MEXC_0": "MEXC 0%", "Binance_0.1": "Binance 0.1%", "Futures_0.05": "Futuros 0.05%", "Futures_ProPlus": "Futuros Pro+" })[state.acc];
  }

  function renderEquity(v) {
    const box = el("pf-equity-chart");
    if (!v || typeof LightweightCharts === "undefined") return;
    if (!pf.eqChart) {
      pf.eqChart = LightweightCharts.createChart(box, {
        width: box.clientWidth, height: 180,
        layout: { background: { type: "solid", color: "transparent" }, textColor: "#767E96", fontSize: 10, attributionLogo: false },
        grid: { vertLines: { color: "rgba(255,255,255,0.04)" }, horzLines: { color: "rgba(255,255,255,0.04)" } },
        rightPriceScale: { borderColor: "rgba(34,211,238,0.18)" },
        timeScale: { borderColor: "rgba(34,211,238,0.18)", timeVisible: true, secondsVisible: false,
          tickMarkFormatter: (t) => new Intl.DateTimeFormat("es-DO", { timeZone: "America/Santo_Domingo", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(t * 1000)) },
        localization: { timeFormatter: (t) => I.fmtDateTimeAST.format(new Date(t * 1000)) },
        handleScroll: false, handleScale: false
      });
      pf.eqSeries = pf.eqChart.addAreaSeries({ lineColor: "#22D3EE", topColor: "rgba(34,211,238,0.35)", bottomColor: "rgba(34,211,238,0.02)", lineWidth: 2 });
      new ResizeObserver(() => { if (box.clientWidth > 0) pf.eqChart.applyOptions({ width: box.clientWidth }); }).observe(box);
    }
    const pts = [{ time: Math.floor(I.BOT_START_MS / 1000) - 1, value: 100 }];
    for (const p of v.r.curve) pts.push({ time: Math.floor(p.time / 1000), value: Number(p.equity.toFixed(4)) });
    if (pts.length === 1) pts.push({ time: Math.max(Math.floor(Date.now() / 1000), pts[0].time + 1), value: 100 });
    const dedup = [];
    for (const p of pts) { if (dedup.length && dedup[dedup.length - 1].time === p.time) dedup[dedup.length - 1] = p; else dedup.push(p); }
    pf.eqSeries.setData(dedup);
    pf.eqChart.applyOptions({ width: box.clientWidth });
    pf.eqChart.timeScale().fitContent();
  }

  function renderFeed(v) {
    const rows = v ? v.r.allTrades.slice() : [];
    rows.sort((a, b) => b.exit_t - a.exit_t || b.entry_t - a.entry_t || COINS.indexOf(a.sym) - COINS.indexOf(b.sym));
    const top = rows.slice(0, 15);
    el("pf-feed-count").textContent = rows.length + " cierres";
    if (!top.length) {
      el("pf-feed").innerHTML = '<div class="pf-empty">Todavía no hay trades cerrados desde el inicio de la prueba (1 ene 2027, 10:00 a. m.).</div>';
      return;
    }
    el("pf-feed").innerHTML = top.map((tr) =>
      '<div class="feed-row"><span class="feed-coin">' + logo(tr.sym) + "<b>" + tr.sym + "</b></span>" +
      '<span class="feed-side ' + (tr.dir === 1 ? "long" : "short") + '">' + (tr.dir === 1 ? "LONG" : "SHORT") + "</span>" +
      '<span class="feed-reason">' + (I.REASON_ES[tr.reason] || tr.reason) + ' · <span class="mono">' + I.formatUSD(tr.notional) + "</span></span>" +
      '<span class="feed-time mono">' + I.fmtDateTimeAST.format(new Date(tr.exit_t)) + "</span>" +
      '<span class="feed-pnl mono ' + I.pnlClass(tr.pnl) + '">' + I.formatSignedUSD(tr.pnl) + "</span></div>").join("");
  }

  const ACC_ES = { "MEXC_0": "MEXC 0%", "Binance_0.1": "Binance 0.1%", "Futures_0.05": "Futuros 0.05%", "Futures_ProPlus": "Futuros Pro+" };
  const TF_ES = { "15m": "15m", "1h": "1h", "1D": "1D" };

  function renderOpen(v) {
    const list = v ? COINS.map(s => v.coins[s]).filter(c => c && c.pos) : [];
    el("pf-tab-open-count").textContent = String(list.length);
    el("pf-open-total").textContent = list.length + (list.length === 1 ? " abierta" : " abiertas");
    if (!v) { el("pf-open-list").innerHTML = '<div class="pf-empty">Cargando…</div>'; return; }
    if (!list.length) {
      el("pf-open-list").innerHTML = '<div class="pf-empty">No hay posiciones abiertas ahora en ' + state.tf + " · " + ACC_ES[state.acc] + ".</div>";
      return;
    }
    const now = Date.now();
    el("pf-open-list").innerHTML = list.map(c => {
      const p = c.pos;
      const size = p.notional * (p.units / p.units0);
      const upnl = c.unreal + c.openPartial;
      const pct = size > 0 ? upnl / size * 100 : 0;
      const px = priceOf(c.sym, p ? c.pc.lastClose : null);
      return '<article class="op-card ' + (p.dir === 1 ? "long" : "short") + '" data-coin="' + c.sym + '">' +
        '<div class="op-top">' + logo(c.sym) + '<div class="op-name"><strong>' + c.sym + ' <span class="pf-side ' + (p.dir === 1 ? "long" : "short") + '">' + (p.dir === 1 ? "LONG" : "SHORT") + '</span>' + badge(p) + '</strong><small>' + COIN_NAMES[c.sym] + " · abierta " + I.fmtDateTimeAST.format(new Date(p.t)) + "</small></div>" +
        '<div class="op-pnl mono ' + I.pnlClass(upnl) + '">' + I.formatSignedUSD(upnl) + "<small>" + I.formatSignedPct(pct) + "</small></div></div>" +
        '<div class="op-grid">' +
          '<div><small>Tamaño</small><b class="mono">' + I.formatUSD(size) + "</b></div>" +
          '<div><small>Riesgo si toca el stop inicial</small><b class="mono neg-text">' + I.formatUSD(p.riskUsd || 0) + "</b></div>" +
          lockHtml(p) +
          '<div><small>Apalancamiento en papel</small><b class="mono">' + (p.levAtEntry ? p.levAtEntry.toFixed(2) + "x" : "--") + "</b></div>" +
          '<div><small>Entrada</small><b class="mono">' + fmtPrice(p.entry) + "</b></div>" +
          '<div><small>Precio actual</small><b class="mono">' + fmtPrice(px) + "</b></div>" +
          '<div><small>Stop</small><b class="mono">' + (p.stop === null ? "--" : fmtPrice(p.stop)) + "</b></div>" +
          '<div><small>Tiempo abierta</small><b class="mono">' + fmtDur(now - p.t) + "</b></div>" +
          '<div><small>P&amp;L no realizado</small><b class="mono ' + I.pnlClass(upnl) + '">' + I.formatSignedUSD(upnl) + "</b></div>" +
        "</div>" +
        levelsHtml(p, c.sym) +
        '<div class="op-actions"><button class="pf-btn pf-btn-danger close-op-btn" data-coin="' + c.sym + '" type="button">Cerrar operación</button></div>' +
      "</article>";
    }).join("");
  }

  const hist = { coin: "ALL", wl: "all" };
  function renderHistory(v) {
    const sel = el("pf-hist-coin");
    if (sel.options.length <= 1) sel.innerHTML = '<option value="ALL">Todas</option>' + COINS.map(s => '<option value="' + s + '">' + s + "</option>").join("");
    sel.value = hist.coin;
    const all = v ? v.r.allTrades.slice() : [];
    let rows = all.filter(t => hist.coin === "ALL" || t.sym === hist.coin)
      .filter(t => hist.wl === "all" || (hist.wl === "win" ? t.pnl > 0 : t.pnl <= 0));
    rows.sort((a, b) => b.exit_t - a.exit_t || b.entry_t - a.entry_t || COINS.indexOf(a.sym) - COINS.indexOf(b.sym));
    el("pf-hist-count").textContent = rows.length + (rows.length === 1 ? " trade" : " trades");
    const sum = rows.reduce((a, t) => a + t.pnl, 0);
    const wins = rows.filter(t => t.pnl > 0).length;
    el("pf-hist-summary").innerHTML = rows.length ? rows.length + " trades · " + wins + ' ganadas · P&L <span class="' + I.pnlClass(sum) + '">' + I.formatSignedUSD(sum) + "</span>" : "";
    if (!rows.length) {
      el("pf-hist-list").innerHTML = '<div class="pf-empty">' + (all.length ? "No hay trades con este filtro." : "Todavía no hay trades cerrados desde el inicio de la prueba (1 ene 2027, 10:00 a. m.).") + "</div>";
      return;
    }
    el("pf-hist-list").innerHTML = rows.map(t => {
      const pct = t.notional > 0 ? t.pnl / t.notional * 100 : 0;
      return '<article class="hist-card ' + (t.pnl > 0 ? "win" : "loss") + '">' +
        '<div class="hist-top">' + logo(t.sym) + "<b>" + t.sym + ' <span class="pf-side ' + (t.dir === 1 ? "long" : "short") + '">' + (t.dir === 1 ? "LONG" : "SHORT") + "</span></b>" +
        '<span class="mono ' + I.pnlClass(t.pnl) + '">' + I.formatSignedUSD(t.pnl) + " (" + I.formatSignedPct(pct) + ")</span></div>" +
        '<div class="hist-grid">' +
          '<span><small>Abierto</small> <span class="mono">' + I.fmtDateTimeAST.format(new Date(t.entry_t)) + '</span></span>' +
          '<span><small>Cerrado</small> <span class="mono">' + I.fmtDateTimeAST.format(new Date(t.exit_t)) + '</span></span>' +
          '<span><small>Tamaño</small> <span class="mono">' + I.formatUSD(t.notional) + '</span></span>' +
          "<span><small>Motivo</small> " + (I.REASON_ES[t.reason] || t.reason) + "</span>" +
          '<span><small>Entrada</small> <span class="mono">' + fmtPrice(t.entry) + '</span></span>' +
          '<span><small>Salida</small> <span class="mono">' + fmtPrice(t.exit) + '</span></span>' +
        "</div></article>";
    }).join("");
  }

  function renderSettings() {
    const list = loadManual();
    el("pf-manual-count").textContent = String(list.length);
    el("pf-undo-manual").disabled = !list.length;
    el("pf-clear-manual").disabled = !list.length;
    if (!list.length) { el("pf-manual-list").innerHTML = '<div class="pf-empty">No hay cierres manuales guardados.</div>'; return; }
    el("pf-manual-list").innerHTML = list.map((m, i) => ({ m, i })).reverse().map(({ m, i }) =>
      '<div class="manual-row"><span class="manual-info"><b>' + m.sym + " · " + TF_ES[m.tf] + " · " + (ACC_ES[m.acc] || m.acc) + '</b><small>Cerrada ' +
      I.fmtDateTimeAST.format(new Date(m.close_t)) + ' AST a <span class="mono">' + fmtPrice(m.price) + "</span></small></span>" +
      '<button class="pf-btn undo-one-btn" data-idx="' + i + '" type="button">Deshacer</button></div>').join("");
  }

  function setPfTab(tab) {
    pf.tab = tab;
    document.querySelectorAll(".pf-tab").forEach(b => {
      const on = b.dataset.pfTab === tab;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    el("pf-grid").classList.toggle("hidden", tab !== "coins");
    document.querySelector(".pf-feed-card").classList.toggle("hidden", tab !== "coins");
    el("pf-panel-open").classList.toggle("hidden", tab !== "open");
    el("pf-panel-history").classList.toggle("hidden", tab !== "history");
    el("pf-panel-settings").classList.toggle("hidden", tab !== "settings");
    renderAll();
  }

  function renderAll() {
    if (window.__BB_DEC_RENDER__) { try { window.__BB_DEC_RENDER__(); } catch (e) { console.error(e); } }
    const v = view(state.tf, state.acc);
    renderGrid();
    renderHeader(v);
    renderEquity(v);
    renderFeed(v);
    renderOpen(v);
    renderHistory(v);
    renderSettings();
    renderOvSettings();
    if (editCtx) updateEditPreview();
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
    if (window.__BB_RENDER_TICKER__) window.__BB_RENDER_TICKER__();
    window.scrollTo(0, 0);
    window.__BB_REFRESH__(false);
  }

  // ---- User SL / TP edits ----
  const SLTP_KEY = "bb_sltp_overrides_v1";
  function ovKey(sym, tf, acc, entryT) { return [sym, tf, acc, entryT].join("|"); }
  function loadOv() {
    try {
      const o = JSON.parse(localStorage.getItem(SLTP_KEY) || "{}");
      return o && typeof o === "object" && !Array.isArray(o) ? o : {};
    } catch (e) { return {}; }
  }
  function saveOv(o) {
    try { localStorage.setItem(SLTP_KEY, JSON.stringify(o)); return true; }
    catch (e) { console.error(e); return false; }
  }
  function ovFor(tf, acc) {
    const out = [];
    const o = loadOv();
    for (const k of Object.keys(o)) {
      if (!Array.isArray(o[k])) continue;
      for (const m of o[k]) if (m.tf === tf && m.acc === acc) out.push(m);
    }
    return out.sort((a, b) => a.set_t - b.set_t);
  }
  // Estado de "asegurar ganancias": breakeven / ganancia asegurada y ganancia si el stop se toca ahora.
  function lockInfo(p) {
    const li = p.stop !== null && p.stop !== undefined ? window.BBShared.levelInfo(p, p.stop) : null;
    const atStop = li ? li.net : null;
    const locked = atStop === null ? null : atStop + (p.partialPnl || 0);
    let status = "Stop inicial";
    if (p.armed) status = (locked !== null && locked > 0.005) ? "Ganancia asegurada" : "Breakeven (no puede perder)";
    if (p.lockPartial) status += " · mitad vendida en +2R";
    return { status, locked, secured: !!p.armed };
  }
  function lockHtml(p) {
    const x = lockInfo(p);
    return '<div><small>Asegurar ganancias</small><b class="' + (x.secured ? "pos-text" : "") + '">' + x.status + "</b></div>" +
      '<div><small>' + (x.locked !== null && x.locked >= 0 ? "Ganancia si toca el stop ahora" : "Resultado si toca el stop ahora") + '</small><b class="mono ' + (x.locked !== null && x.locked >= 0 ? "pos-text" : "neg-text") + '">' + (x.locked === null ? "--" : I.formatSignedUSD(x.locked)) + "</b></div>";
  }
  function has(v) { return v !== null && v !== undefined && isFinite(v); }
  function levelStats(p, price) {
    const i = window.BBShared.levelInfo(p, price);
    if (!i) return "";
    return I.formatSignedUSD(i.usd) + " / " + I.formatSignedPct(i.pct);
  }
  function badge(p) { return p && p.edited ? ' <span class="edited-badge">editado</span>' : ""; }
  function levelsHtml(p, sym, strategyStopText) {
    const sl = p.stop, tp = window.BBShared.targetPrice(p);
    let partial = "";
    if (has(p.tp1) && !p.partial && (!has(tp) || (tp - p.tp1) * p.dir > 0)) {
      partial = '<div class="level-note">La estrategia vende la mitad en ' + fmtPrice(p.tp1) + " y luego sigue el precio.</div>";
    }
    return '<div class="levels-box">' +
      '<div class="level-row sl"><span class="level-name">Stop Loss</span><div><b class="mono">' +
        (has(sl) ? fmtPrice(sl) : "Sin SL") + (p.userSl ? badge({ edited: true }) : "") + "</b>" +
        '<small class="mono">' + (has(sl) ? levelStats(p, sl) + " si se toca" + (strategyStopText ? " · " + strategyStopText : "") : "Sin stop fijo") + "</small></div></div>" +
      '<div class="level-row tp"><span class="level-name">Take Profit</span><div><b class="mono">' +
        (has(tp) ? "TP " + fmtPrice(tp) + " · " + I.formatSignedUSD(window.BBShared.levelInfo(p, tp).usd) + " si toca" : "Sin TP fijo") + (p.userTp ? badge({ edited: true }) : "") + "</b>" +
        '<small class="mono">' + (has(tp) ? "Movimiento: " + I.formatSignedPct(window.BBShared.levelInfo(p, tp).pct) + (p.userTp ? " · TP editado por ti" : " · TP automático") : (p.trail ? "La estrategia no usa TP fijo: el trailing stop 3 ATR va subiendo y asegura la ganancia" : "La estrategia no usa TP fijo: sale por señal contraria, stop o tiempo")) + "</small></div></div>" +
      partial +
      '<button class="pf-btn edit-sltp-btn" data-coin="' + sym + '" type="button">Editar SL / TP</button>' +
      "</div>";
  }

  function fmtInput(v) {
    if (!has(v)) return "";
    const d = v >= 1000 ? 2 : v >= 1 ? 4 : v >= 0.01 ? 6 : 8;
    return String(Number(Number(v).toFixed(d)));
  }
  function parseNum(s) {
    s = String(s === undefined || s === null ? "" : s).trim().replace(",", ".");
    if (s === "" || s === "-" || s === "+" || s === ".") return null;
    const n = Number(s);
    return isFinite(n) ? n : NaN;
  }

  let editCtx = null;
  function ensureEditModal() {
    if (el("sltp-modal")) return;
    const m = document.createElement("div");
    m.id = "sltp-modal";
    m.className = "rp-modal hidden";
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-modal", "true");
    m.setAttribute("aria-labelledby", "sltp-title");
    m.innerHTML =
      '<div class="rp-modal-box sltp-box">' +
        '<div class="sltp-head"><div><h3 id="sltp-title" class="card-title">Editar SL / TP</h3><p id="sltp-sub" class="card-sub"></p></div>' +
        '<button id="sltp-x" class="sltp-x" type="button" aria-label="Cerrar">×</button></div>' +
        '<div id="sltp-info" class="sltp-info"></div>' +
        '<div class="sltp-modes" role="group" aria-label="Modo de edición">' +
          '<button type="button" data-sltp-mode="price" class="active">Por precio</button>' +
          '<button type="button" data-sltp-mode="pct">Por % desde entrada</button>' +
        "</div>" +
        '<div class="sltp-section sl"><div class="sltp-label"><b>Stop Loss</b><span id="sltp-sl-preview" class="mono"></span></div>' +
          '<div class="sltp-fields sltp-price-field"><label>Precio (USDT)<input id="sltp-sl-price" type="text" inputmode="decimal" autocomplete="off"></label></div>' +
          '<div class="sltp-fields sltp-pct-field hidden"><label>% desde entrada<input id="sltp-sl-pct" type="text" inputmode="decimal" autocomplete="off"></label>' +
          '<div class="sltp-quick"><button type="button" data-quick="sl" data-val="-0.5">−0.5%</button><button type="button" data-quick="sl" data-val="-1">−1%</button><button type="button" data-quick="sl" data-val="-2">−2%</button></div></div></div>' +
        '<div class="sltp-section tp"><div class="sltp-label"><b>Take Profit</b><span id="sltp-tp-preview" class="mono"></span></div>' +
          '<div class="sltp-fields sltp-price-field"><label>Precio (USDT)<input id="sltp-tp-price" type="text" inputmode="decimal" autocomplete="off" placeholder="Sin TP"></label></div>' +
          '<div class="sltp-fields sltp-pct-field hidden"><label>% desde entrada<input id="sltp-tp-pct" type="text" inputmode="decimal" autocomplete="off" placeholder="Sin TP"></label>' +
          '<div class="sltp-quick"><button type="button" data-quick="tp" data-val="1">+1%</button><button type="button" data-quick="tp" data-val="2">+2%</button><button type="button" data-quick="tp" data-val="3">+3%</button></div></div></div>' +
        '<p id="sltp-hint" class="sltp-hint"></p>' +
        '<div id="sltp-error" class="sltp-error" role="alert"></div>' +
        '<div class="sltp-buttons"><button id="sltp-save" class="pf-btn sltp-save" type="button">Guardar</button>' +
          '<button id="sltp-restore" class="pf-btn" type="button">Restaurar a la estrategia</button></div>' +
        '<p class="pf-note">Solo cambia esta posición. Se guarda en este dispositivo y se aplica desde la vela actual.</p>' +
      "</div>";
    document.body.appendChild(m);

    const close = () => { m.classList.add("hidden"); editCtx = null; };
    el("sltp-x").addEventListener("click", close);
    m.addEventListener("click", (e) => { if (e.target === m) close(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && editCtx) close(); });

    m.querySelectorAll("[data-sltp-mode]").forEach(b => b.addEventListener("click", () => setEditMode(b.dataset.sltpMode)));
    for (const kind of ["sl", "tp"]) {
      el("sltp-" + kind + "-price").addEventListener("input", () => editInput(kind, "price"));
      el("sltp-" + kind + "-pct").addEventListener("input", () => editInput(kind, "pct"));
    }
    m.querySelectorAll("[data-quick]").forEach(b => b.addEventListener("click", () => {
      el("sltp-" + b.dataset.quick + "-pct").value = b.dataset.val;
      editInput(b.dataset.quick, "pct");
    }));
    el("sltp-save").addEventListener("click", saveEdit);
    el("sltp-restore").addEventListener("click", () => {
      if (!editCtx) return;
      const ctx = editCtx;
      const o = loadOv();
      const k = ovKey(ctx.sym, ctx.tf, ctx.acc, ctx.entryT);
      if (o[k] && o[k].length) {
        const last = o[k][o[k].length - 1];
        if (!last.restore) {
          o[k].push({ sym: ctx.sym, tf: ctx.tf, acc: ctx.acc, entry_t: ctx.entryT, set_t: Date.now(), restore: true });
          if (!saveOv(o)) { el("sltp-error").textContent = "No se pudo guardar en este dispositivo."; return; }
        }
      }
      close();
      rerenderEverywhere();
    });
  }

  function setEditMode(mode) {
    if (!editCtx) return;
    editCtx.mode = mode;
    const m = el("sltp-modal");
    m.querySelectorAll("[data-sltp-mode]").forEach(b => b.classList.toggle("active", b.dataset.sltpMode === mode));
    m.querySelectorAll(".sltp-price-field").forEach(x => x.classList.toggle("hidden", mode !== "price"));
    m.querySelectorAll(".sltp-pct-field").forEach(x => x.classList.toggle("hidden", mode !== "pct"));
    updateEditPreview();
  }

  function openEdit(sym) {
    const tf = state.tf, acc = state.acc;
    const v = view(tf, acc);
    const c = v && v.coins[sym];
    if (!c || !c.pos) return;
    ensureEditModal();
    const p = c.pos;
    editCtx = {
      sym, tf, acc, entryT: p.t, mode: "price",
      sl: has(p.stop) ? p.stop : null,
      tp: has(p.tp) ? p.tp : null,
      slEdited: !!p.userSl && p.stop_reason === "sl_manual",
      tpEdited: !!p.userTp
    };
    // Keep an existing user SL as user SL even if trailing later moved it; only a new change replaces it.
    editCtx.keepExistingSl = !!p.userSl;
    editCtx.existingSl = p.userStop !== undefined ? p.userStop : null;
    const stored = loadOv()[ovKey(sym, tf, acc, p.t)] || [];
    const last = stored.length ? stored[stored.length - 1] : null;
    editCtx.prev = last && !last.restore ? last : null;

    el("sltp-title").textContent = "Editar SL / TP · " + sym;
    el("sltp-sub").textContent = (p.dir === 1 ? "LONG" : "SHORT") + " · " + tf + " · " + (ACC_ES[acc] || acc);
    for (const kind of ["sl", "tp"]) {
      const val = editCtx[kind];
      el("sltp-" + kind + "-price").value = fmtInput(val);
      el("sltp-" + kind + "-pct").value = has(val) ? String(Number(((val - p.entry) / p.entry * p.dir * 100).toFixed(2))) : "";
    }
    el("sltp-restore").disabled = !p.edited;
    el("sltp-modal").classList.remove("hidden");
    setEditMode("price");
  }

  function editCurrent() {
    if (!editCtx) return null;
    const v = view(editCtx.tf, editCtx.acc);
    const c = v && v.coins[editCtx.sym];
    if (!c || !c.pos || c.pos.t !== editCtx.entryT) return null;
    return c;
  }

  function editInput(kind, from) {
    const c = editCurrent();
    if (!c) { updateEditPreview(); return; }
    const p = c.pos;
    const n = parseNum(el("sltp-" + kind + "-" + from).value);
    let price;
    if (n === null) price = null;
    else if (Number.isNaN(n)) price = NaN;
    else if (from === "price") price = n;
    else price = p.entry * (1 + p.dir * n / 100);
    editCtx[kind] = price;
    editCtx[kind + "Edited"] = true;
    editCtx[kind + "Changed"] = true;
    if (from === "price") {
      el("sltp-" + kind + "-pct").value = has(price) ? String(Number(((price - p.entry) / p.entry * p.dir * 100).toFixed(2))) : "";
    } else {
      el("sltp-" + kind + "-price").value = has(price) ? fmtInput(price) : "";
    }
    updateEditPreview();
  }

  function validateEdit(c) {
    if (!c) return "Esta posición ya no está abierta.";
    const p = c.pos, ctx = editCtx;
    const cur = priceOf(ctx.sym, c.px || c.pc.lastClose);
    const sl = ctx.sl, tp = ctx.tp;
    if (sl !== null && (!isFinite(sl) || sl <= 0)) return "Escribe un Stop Loss válido, mayor que 0.";
    if (tp !== null && (!isFinite(tp) || tp <= 0)) return "Escribe un Take Profit válido, mayor que 0.";
    if (sl === null && has(p.stop)) return "Escribe un Stop Loss válido.";
    if (tp === null && has(p.tp)) return "Escribe un Take Profit válido o restaura la estrategia.";
    if (p.dir === 1) {
      if (sl !== null && !(sl < cur)) return "En LONG, el Stop Loss debe estar por debajo del precio actual (" + fmtPrice(cur) + ").";
      if (tp !== null && !(tp > cur)) return "En LONG, el Take Profit debe estar por encima del precio actual (" + fmtPrice(cur) + ").";
    } else {
      if (sl !== null && !(sl > cur)) return "En SHORT, el Stop Loss debe estar por encima del precio actual (" + fmtPrice(cur) + ").";
      if (tp !== null && !(tp < cur)) return "En SHORT, el Take Profit debe estar por debajo del precio actual (" + fmtPrice(cur) + ").";
    }
    return "";
  }

  function updateEditPreview() {
    if (!editCtx) return;
    const c = editCurrent();
    const ctx = editCtx;
    if (c) {
      const p = c.pos;
      const cur = priceOf(ctx.sym, c.px || c.pc.lastClose);
      el("sltp-info").innerHTML =
        '<div><small>Entrada</small><b class="mono">' + fmtPrice(p.entry) + "</b></div>" +
        '<div><small>Precio actual</small><b class="mono">' + fmtPrice(cur) + "</b></div>" +
        '<div><small>Tamaño</small><b class="mono">' + I.formatUSD(p.notional * p.units / p.units0) + "</b></div>";
      for (const kind of ["sl", "tp"]) {
        const val = ctx[kind];
        const i = window.BBShared.levelInfo(p, has(val) && val > 0 ? val : NaN);
        const prev = el("sltp-" + kind + "-preview");
        if (i) {
          const word = kind === "sl" ? (i.usd < 0 ? "Riesgo " : "Si toca SL ") : (i.usd < 0 ? "Si toca TP " : "Ganancia ");
          prev.textContent = word + I.formatUSD(Math.abs(i.usd)) + " (" + I.formatSignedPct(i.pct) + ")" +
            (ctx.mode === "pct" ? " · " + fmtPrice(val) : "");
          prev.className = "mono " + I.pnlClass(i.usd);
        } else {
          prev.textContent = kind === "tp" && val === null ? "Sin TP" : (kind === "sl" && val === null ? "Sin SL" : "--");
          prev.className = "mono";
        }
      }
      const rule = p.dir === 1 ? "Orden requerido: Stop Loss < precio actual < Take Profit." : "Orden requerido: Take Profit < precio actual < Stop Loss.";
      el("sltp-hint").textContent = rule + (ctx.mode === "pct" ? " En porcentaje: − = pérdida, + = ganancia" + (p.dir === -1 ? " (en SHORT, ganar significa que el precio baja)." : ".") : "") + " Importes sin comisiones.";
    }
    const err = validateEdit(c);
    el("sltp-error").textContent = err;
    el("sltp-error").classList.toggle("hidden", !err);
    el("sltp-save").disabled = !!err;
  }

  function saveEdit() {
    if (!editCtx) return;
    const c = editCurrent();
    const err = validateEdit(c);
    if (err) { updateEditPreview(); return; }
    const ctx = editCtx, p = c.pos;
    const prev = ctx.prev;
    const ev = {
      sym: ctx.sym, tf: ctx.tf, acc: ctx.acc, entry_t: ctx.entryT, set_t: Date.now(),
      sl: null, tp: null, slEdited: false, tpEdited: false
    };
    if (ctx.slChanged) {
      if (ctx.sl !== null) { ev.slEdited = true; ev.sl = ctx.sl; }
    } else if (prev && prev.slEdited) {
      ev.slEdited = true;
      // preserve the stop currently in effect if trailing improved it
      ev.sl = p.stop_reason === "sl_manual" ? prev.sl : p.stop;
    }
    if (ctx.tpChanged) {
      if (ctx.tp !== null) { ev.tpEdited = true; ev.tp = ctx.tp; }
    } else if (prev && prev.tpEdited) {
      ev.tpEdited = true; ev.tp = prev.tp;
    }
    if (!ev.slEdited && !ev.tpEdited) {
      el("sltp-error").textContent = "Cambia el Stop Loss o el Take Profit antes de guardar.";
      el("sltp-error").classList.remove("hidden");
      return;
    }
    const o = loadOv();
    const k = ovKey(ctx.sym, ctx.tf, ctx.acc, ctx.entryT);
    if (!Array.isArray(o[k])) o[k] = [];
    o[k].push(ev);
    if (!saveOv(o)) {
      el("sltp-error").textContent = "No se pudo guardar en este dispositivo.";
      el("sltp-error").classList.remove("hidden");
      return;
    }
    el("sltp-modal").classList.add("hidden");
    editCtx = null;
    rerenderEverywhere();
  }

  function renderOvSettings() {
    const box = el("pf-sltp-list");
    if (!box) return;
    const o = loadOv();
    const keys = Object.keys(o).filter(k => Array.isArray(o[k]) && o[k].length);
    keys.sort((a, b) => o[b][o[b].length - 1].set_t - o[a][o[a].length - 1].set_t);
    el("pf-sltp-count").textContent = String(keys.length);
    el("pf-sltp-undo").disabled = !keys.length;
    el("pf-sltp-clear").disabled = !keys.length;
    if (!keys.length) { box.innerHTML = '<div class="pf-empty">No hay cambios de SL / TP guardados.</div>'; return; }
    box.innerHTML = keys.map(k => {
      const list = o[k], m = list[list.length - 1];
      const desc = m.restore ? "Restaurado a la estrategia" :
        "SL " + (m.slEdited ? fmtPrice(m.sl) : "de la estrategia") + " · TP " + (m.tpEdited ? fmtPrice(m.tp) : "de la estrategia");
      return '<div class="manual-row"><span class="manual-info"><b>' + m.sym + " · " + m.tf + " · " + (ACC_ES[m.acc] || m.acc) +
        '</b><small>Entrada ' + I.fmtDateTimeAST.format(new Date(m.entry_t)) + " · cambio " + I.fmtDateTimeAST.format(new Date(m.set_t)) +
        " AST</small><small>" + desc + '</small></span><button class="pf-btn sltp-remove-btn" data-key="' + k +
        '" type="button">Quitar</button></div>';
    }).join("");
  }

  async function changeOvSettings(action, key) {
    const o = loadOv();
    const keys = Object.keys(o).filter(k => Array.isArray(o[k]) && o[k].length);
    if (!keys.length) return;
    let title = "Deshacer cambio de SL / TP";
    let text = "¿Quitar todos los cambios de SL / TP de esta posición? Volverá a usar la estrategia.";
    let target = key;
    if (action === "undo") {
      target = keys.slice().sort((a, b) => o[b][o[b].length - 1].set_t - o[a][o[a].length - 1].set_t)[0];
      text = "¿Deshacer el último cambio de SL / TP guardado?";
    } else if (action === "clear") {
      title = "Borrar cambios de SL / TP";
      text = "¿Borrar todos los cambios de SL / TP guardados en este dispositivo?";
    }
    if (!(await confirmDialog(title, text, action === "clear" ? "Borrar todo" : "Deshacer"))) return;
    const fresh = loadOv();
    if (action === "clear") {
      saveOv({});
    } else if (fresh[target]) {
      if (action === "undo") {
        fresh[target].pop();
        if (!fresh[target].length) delete fresh[target];
      } else delete fresh[target];
      saveOv(fresh);
    }
    rerenderEverywhere();
  }

  function bind() {
    el("pf-grid").addEventListener("click", (e) => {
      const card = e.target.closest(".coin-card");
      if (card) openCoin(card.dataset.coin);
    });
    el("back-to-portfolio").addEventListener("click", showPortfolio);
    document.querySelector(".pf-tabs").addEventListener("click", (e) => {
      const b = e.target.closest(".pf-tab");
      if (b) setPfTab(b.dataset.pfTab);
    });
    el("pf-panel-open").addEventListener("click", (e) => {
      const b = e.target.closest(".close-op-btn");
      if (b) manualClose(b.dataset.coin);
    });
    el("pf-hist-coin").addEventListener("change", (e) => { hist.coin = e.target.value; renderHistory(view(state.tf, state.acc)); });
    document.querySelector(".pf-wl").addEventListener("click", (e) => {
      const b = e.target.closest("[data-wl]");
      if (!b) return;
      hist.wl = b.dataset.wl;
      document.querySelectorAll(".pf-wl [data-wl]").forEach(x => x.classList.toggle("active", x === b));
      renderHistory(view(state.tf, state.acc));
    });
    el("pf-undo-manual").addEventListener("click", () => undoManual());
    el("pf-clear-manual").addEventListener("click", clearManual);
    el("pf-manual-list").addEventListener("click", (e) => {
      const b = e.target.closest(".undo-one-btn");
      if (b) undoManual(Number(b.dataset.idx));
    });
    document.addEventListener("click", (e) => {
      const b = e.target.closest(".edit-sltp-btn");
      if (b) openEdit(b.dataset.coin);
    });
    el("pf-sltp-undo").addEventListener("click", () => changeOvSettings("undo"));
    el("pf-sltp-clear").addEventListener("click", () => changeOvSettings("clear"));
    el("pf-sltp-list").addEventListener("click", (e) => {
      const b = e.target.closest(".sltp-remove-btn");
      if (b) changeOvSettings("remove", b.dataset.key);
    });
    window.addEventListener("storage", (e) => {
      if (e.key === SLTP_KEY || e.key === MANUAL_KEY) { if (state.view === "portfolio") renderAll(); }
    });
    document.addEventListener("click", (e) => {
      const b = e.target.closest(".detail-close-btn");
      if (b) manualClose(b.dataset.coin);
    });
  }

  window.__BB_PORTFOLIO_REFRESH__ = refreshPortfolio;
  window.__BB_PORTFOLIO_TICK__ = () => { if (state.view === "portfolio" && !pf.loading) renderAll(); };
  window.__BB_PORTFOLIO__ = { pf, showPortfolio, openCoin, view, loadWeekPrior };
  window.__BB_SHARED_API__ = { ensureShared, getShared, view, manualClose, openEdit, levelsHtml, fmtPrice, levelStats, updateEditPreview: () => { if (editCtx) updateEditPreview(); } };

  document.addEventListener("DOMContentLoaded", () => {
    bind();
    showPortfolio();
    setInterval(() => { if (state.view === "portfolio") refreshPortfolio(true); }, 60000);
  });
})();

// ---- Prueba de diciembre 2026 (mismo modelo que la cuenta en vivo: $100 compartidos, tamaño por cuenta, máx. 4 abiertas) ----
(function () {
  const DEC_START = Date.UTC(2026, 11, 1), DEC_END = Date.UTC(2027, 0, 1);
  const MS = 15 * 60 * 1000;
  let done = false;
  let decWaited = false;
  function fmt(v) { return "$" + v.toFixed(2); }
  function signed(v) { return (v >= 0 ? "+" : "-") + "$" + Math.abs(v).toFixed(2); }
  function maxDd(curve) { let pk = -Infinity, dd = 0; for (const p of curve) { if (p.equity > pk) pk = p.equity; const d = pk > 0 ? (pk - p.equity) / pk * 100 : 0; if (d > dd) dd = d; } return dd; }
  function replay(list, strat) {
    const r = window.BBShared.simulateShared(list, strat, DEC_START, [], MS, [], { endMs: DEC_END });
    const coinsUp = Object.values(r.perCoin).filter(c => c.pnl > 1e-12).length;
    return { final: r.equity, trades: r.trades, winPct: r.winPct, maxDd: maxDd(r.curve), posCoins: coinsUp };
  }
  window.__BB_DEC_RENDER__ = function () {
    if (done) return;
    const grid = document.getElementById("dec-grid");
    if (!grid || !window.__BB_PORTFOLIO__) return;
    const data = window.__BB_PORTFOLIO__.pf.data;
    const coins = window.__BB_INTERNALS__.COINS.map(sy => data[sy + "|15m"]).filter(Boolean);
    if (coins.length < window.__BB_INTERNALS__.COINS.length) return;
    if (!window.__BB_INTERNALS__.COINS.every(sy => window.__BB_PORTFOLIO__.pf.weekPrior[sy])) { window.__BB_PORTFOLIO__.loadWeekPrior("15m").then(() => { if (window.__BB_INTERNALS__.COINS.some(sy => window.__BB_PORTFOLIO__.pf.weekPrior[sy])) window.__BB_DEC_RENDER__(); }); if (!decWaited) { decWaited = true; return; } }
    const list = window.__BB_INTERNALS__.COINS.map(sy => ({ sym: sy, ind: data[sy + "|15m"].ind }));
    const mexc = replay(list, window.BB_STRATEGIES["15m"].MEXC_0);
    const fut = replay(list, window.BB_STRATEGIES["15m"]["Futures_0.05"]);
    const plusList = window.__BB_INTERNALS__.COINS.map(sy => ({ sym: sy, ind: data[sy + "|15m"].ind, weekPrior: window.__BB_PORTFOLIO__.pf.weekPrior[sy] }));
    const plus = replay(plusList, window.BB_STRATEGIES["15m"].Futures_ProPlus);
    const cls = v => v >= 0 ? "pos-text" : "neg-text";
    grid.innerHTML =
      '<div class="dec-item"><span>MEXC 0% · riesgo 5% + asegurar ganancias</span><b class="mono ' + cls(mexc.final - 100) + '">' + fmt(mexc.final) + '</b><small>$100 → ' + fmt(mexc.final) + ' (' + signed(mexc.final - 100) + ')</small></div>' +
      '<div class="dec-item"><span>Operaciones</span><b class="mono">' + mexc.trades + '</b><small>Win rate ' + mexc.winPct.toFixed(1) + '%</small></div>' +
      '<div class="dec-item"><span>Caída máxima</span><b class="mono">' + mexc.maxDd.toFixed(2) + '%</b><small>' + mexc.posCoins + ' de ' + list.length + ' monedas en ganancia</small></div>' +
      '<div class="dec-item"><span>Futuros 0.05% · riesgo 5% + asegurar ganancias</span><b class="mono ' + cls(fut.final - 100) + '">' + fmt(fut.final) + '</b><small>' + fut.trades + ' ops · win ' + fut.winPct.toFixed(1) + '% · caída ' + fut.maxDd.toFixed(2) + '%</small></div>' +
      '<div class="dec-item"><span>Futuros Pro+ (libros) · riesgo 5% + asegurar ganancias</span><b class="mono ' + cls(plus.final - 100) + '">' + fmt(plus.final) + '</b><small>' + plus.trades + ' ops · win ' + plus.winPct.toFixed(1) + '% · caída ' + plus.maxDd.toFixed(2) + '%</small></div>';
    document.getElementById("dec-sub").textContent = "1 al 31 de diciembre de 2026 · cuenta compartida de $100, calculado por esta app";
    done = true;
    window.__BB_DEC_RESULT__ = { model: "shared", mexc: { final: mexc.final, trades: mexc.trades, winPct: mexc.winPct, maxDd: mexc.maxDd, posCoins: mexc.posCoins },
      fut: { final: fut.final, trades: fut.trades, winPct: fut.winPct, maxDd: fut.maxDd, posCoins: fut.posCoins } };
  };
})();
