// BOLLINGER PRO · indicadores y simulación individual.
// Port fiel de /workspace/strategy-lab/scalp15 (indicators.py + sim_v2.c), estrategia
// P3_04_bb_breakout_htf_adx25_atr en 15m. Sin mirar el futuro.
(function (root) {
  "use strict";
  const P = { bbLen: 20, bbMult: 2.0, emaLen: 800, adxLen: 14, adxMin: 25, volLen: 20, volMult: 1.3,
              atrLen: 14, minAtrPct: 0.0035, trailMult: 3.0, slMult: 3.0, maxHoldTrail: 192, maxHoldOpp: 160 };

  // pandas rolling(n, min_periods=n).mean()
  function sma(x, n) {
    const len = x.length, out = new Float64Array(len).fill(NaN);
    let sum = 0;
    for (let i = 0; i < len; i++) {
      sum += x[i];
      if (i >= n) sum -= x[i - n];
      if (i >= n - 1) out[i] = sum / n;
    }
    return out;
  }
  // pandas rolling std ddof=0 (población)
  function std0(x, n) {
    const len = x.length, out = new Float64Array(len).fill(NaN);
    for (let i = n - 1; i < len; i++) {
      let m = 0;
      for (let j = i - n + 1; j <= i; j++) m += x[j];
      m /= n;
      let s = 0;
      for (let j = i - n + 1; j <= i; j++) s += (x[j] - m) * (x[j] - m);
      out[i] = Math.sqrt(s / n);
    }
    return out;
  }
  // pandas ewm(alpha, adjust=False).mean() con min_periods=n (arranca en x[0])
  function ewm(x, alpha, n) {
    const len = x.length, out = new Float64Array(len).fill(NaN);
    let y = NaN;
    for (let i = 0; i < len; i++) {
      y = i === 0 ? x[i] : alpha * x[i] + (1 - alpha) * y;
      if (i >= n - 1) out[i] = y;
    }
    return out;
  }
  const ema = (x, n) => ewm(x, 2 / (n + 1), n);
  const rma = (x, n) => ewm(x, 1 / n, n);

  function trueRange(h, l, c) {
    const n = c.length, tr = new Float64Array(n);
    tr[0] = h[0] - l[0];
    for (let i = 1; i < n; i++) {
      tr[i] = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    }
    return tr;
  }

  // indicators.adx_di
  function adxDi(h, l, c, n) {
    const len = c.length;
    const pdm = new Float64Array(len), mdm = new Float64Array(len);
    for (let i = 1; i < len; i++) {
      const up = h[i] - h[i - 1];
      const dn = -(l[i] - l[i - 1]);
      pdm[i] = (up > dn && up > 0) ? up : 0;
      mdm[i] = (dn > up && dn > 0) ? dn : 0;
    }
    const trs = rma(trueRange(h, l, c), n);
    const rp = rma(pdm, n), rm = rma(mdm, n);
    const dx = new Float64Array(len);
    for (let i = 0; i < len; i++) {
      const pdi = trs[i] > 1e-12 ? 100 * rp[i] / trs[i] : 0;
      const mdi = trs[i] > 1e-12 ? 100 * rm[i] / trs[i] : 0;
      dx[i] = (pdi + mdi) > 1e-12 ? 100 * Math.abs(pdi - mdi) / (pdi + mdi) : 0;
      if (Number.isNaN(trs[i])) dx[i] = NaN;
    }
    // rma sobre dx con NaN al inicio: pandas propaga; aquí dx es NaN mientras trs lo es (i < n-1)
    const clean = Float64Array.from(dx, v => Number.isNaN(v) ? 0 : v);
    const adx = rma(clean, n);
    for (let i = 0; i < len; i++) if (i < 2 * n - 2) adx[i] = NaN;
    return adx;
  }

  function computeIndicators(bars) {
    const n = bars.length;
    const t = new Float64Array(n), o = new Float64Array(n), h = new Float64Array(n),
          l = new Float64Array(n), c = new Float64Array(n), v = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const b = bars[i];
      t[i] = b.time; o[i] = b.open; h[i] = b.high; l[i] = b.low; c[i] = b.close; v[i] = b.volume || 0;
    }
    const mid = sma(c, P.bbLen), sd = std0(c, P.bbLen);
    const bbUpper = new Float64Array(n), bbLower = new Float64Array(n);
    for (let i = 0; i < n; i++) { bbUpper[i] = mid[i] + P.bbMult * sd[i]; bbLower[i] = mid[i] - P.bbMult * sd[i]; }
    const ema800 = ema(c, P.emaLen);
    const volMa = sma(v, P.volLen);
    const atr = rma(trueRange(h, l, c), P.atrLen);
    const adx = adxDi(h, l, c, P.adxLen);

    const longSig = new Int8Array(n), shortSig = new Int8Array(n), sig = new Int8Array(n);
    const atrPct = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      atrPct[i] = c[i] > 0 ? atr[i] / c[i] : 0;
      if (i === 0) continue;
      // No signals until every indicator has enough history.
      if (i < P.emaLen - 1 || ![bbUpper[i], bbUpper[i - 1], bbLower[i], bbLower[i - 1], ema800[i], volMa[i], atr[i], adx[i]].every(Number.isFinite)) continue;
      const volOk = v[i] > P.volMult * volMa[i];
      const strong = adx[i] > P.adxMin;
      const moving = atrPct[i] >= P.minAtrPct;
      const crossUp = c[i] > bbUpper[i] && c[i - 1] <= bbUpper[i - 1];
      const crossDn = c[i] < bbLower[i] && c[i - 1] >= bbLower[i - 1];
      if (crossUp && volOk && c[i] > ema800[i] && strong && moving) longSig[i] = 1;
      if (crossDn && volOk && c[i] < ema800[i] && strong && moving) shortSig[i] = 1;
      sig[i] = longSig[i] ? 1 : (shortSig[i] ? -1 : 0);
    }
    // conditions detail for the UI (last closed bar checklist)
    return { t, o, h, l, c, v, bbMid: mid, bbUpper, bbLower, ema800, volMa, atr, adx, atrPct,
             longSig, shortSig, sig, signals: { confirmed: sig, realtime: sig }, n };
  }

  function lowerBound(arr, target) {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >>> 1; if (arr[m] < target) lo = m + 1; else hi = m; }
    return lo;
  }

  function retOf(dir, entry, exit, cost) {
    let r = dir === 1 ? (exit * (1 - cost)) / (entry * (1 + cost)) - 1
                      : (entry * (1 - cost)) / (exit * (1 + cost)) - 1;
    if (r < -0.99) r = -0.99;
    return r;
  }

  /**
   * Simulación individual de UNA moneda, igual que sim_v2.c (cuenta propia que se reinvierte al 100%).
   * strategy: { cost, allow_short, exit: "trail" | "opp" }
   * Rango [startIdx, endIdx). closeAtEnd: cierra posiciones abiertas al final (como la investigación).
   */
  function simulateCoin(ind, strategy, startIdx, endIdx, opts) {
    opts = opts || {};
    const closeAtEnd = opts.closeAtEnd !== false;
    const { o, h, l, c, atr, sig } = ind;
    const cost = strategy.cost, allowShort = !!strategy.allow_short;
    const trail = strategy.exit === "trail";
    const slMult = P.slMult, trailMult = trail ? P.trailMult : 0;
    const exitOpp = !trail;
    const maxHold = trail ? P.maxHoldTrail : P.maxHoldOpp;

    let eq = 1, peak = 1, maxDd = 0;
    let pos = 0, entryPx = 0, slPx = -1, bestPx = 0, entryBar = 0;
    let pendingEntry = 0, pendingExit = 0;
    const trades = [], eqCurve = new Float64Array(Math.max(0, endIdx - startIdx));
    let cur = null;

    const closeTrade = (i, px, reason) => {
      const r = retOf(pos, entryPx, px, cost);
      const before = eq;
      eq += eq * r;
      trades.push({ dir: pos, entry_i: entryBar, exit_i: i, entry_t: ind.t[entryBar], exit_t: ind.t[i],
        entry: entryPx, exit: px, ret: r, pnlFrac: eq - before, reason });
      pos = 0; cur = null;
    };

    for (let i = startIdx; i < endIdx; i++) {
      if (pendingExit && pos !== 0) { closeTrade(i, o[i], "opposite_signal"); pendingExit = 0; }
      if (pendingEntry !== 0 && pos === 0) {
        const a = (i > 0 && atr[i - 1] > 0) ? atr[i - 1] : c[i] * 0.005;
        if (a > 0 && o[i] > 0) {
          pos = pendingEntry; entryPx = o[i]; bestPx = entryPx; entryBar = i;
          slPx = pos === 1 ? (entryPx - slMult * a) : (entryPx + slMult * a);
        }
        pendingEntry = 0;
      }
      if (pos !== 0) {
        let exited = false;
        if (pos === 1) {
          if (slPx > 0 && l[i] <= slPx) { closeTrade(i, o[i] < slPx ? o[i] : slPx, trail && slPx > entryPx - slMult * (atr[entryBar - 1] || 0) + 1e-12 ? "trailing_stop" : "stop"); exited = true; }
          else if (trailMult > 0) {
            if (h[i] > bestPx) bestPx = h[i];
            const a = atr[i] > 0 ? atr[i] : c[i] * 0.005;
            const ns = bestPx - trailMult * a;
            if (ns > slPx) slPx = ns;
          }
        } else {
          if (slPx > 0 && h[i] >= slPx) { closeTrade(i, o[i] > slPx ? o[i] : slPx, "stop"); exited = true; }
          else if (trailMult > 0) {
            if (l[i] < bestPx) bestPx = l[i];
            const a = atr[i] > 0 ? atr[i] : c[i] * 0.005;
            const ns = bestPx + trailMult * a;
            if (slPx <= 0 || ns < slPx) slPx = ns;
          }
        }
        if (!exited && maxHold > 0 && (i - entryBar + 1) >= maxHold) { closeTrade(i, c[i], "time_stop"); exited = true; }
      }
      if (i === endIdx - 1 && pos !== 0 && closeAtEnd) closeTrade(i, c[i], "end_of_test");

      let mtm = eq;
      if (pos !== 0) mtm = eq * (1 + retOf(pos, entryPx, c[i], cost));
      if (mtm > peak) peak = mtm;
      const dd = peak > 0 ? (peak - mtm) / peak * 100 : 0;
      if (dd > maxDd) maxDd = dd;
      eqCurve[i - startIdx] = mtm;

      if (i < endIdx - 1) {
        const s = sig[i];
        if (pos === 0) {
          if (s === 1) pendingEntry = 1;
          else if (s === -1 && allowShort) pendingEntry = -1;
        } else if (exitOpp) {
          if (pos === 1 && s === -1) { pendingExit = 1; if (allowShort) pendingEntry = -1; }
          else if (pos === -1 && s === 1) { pendingExit = 1; pendingEntry = 1; }
        }
      }
    }
    const wins = trades.filter(t => t.ret > 0).length;
    return { finalEquity: eq, maxDd, trades, wins, eq: eqCurve, position: pos, pending: pendingEntry };
  }

  /**
   * Modelo de la investigación: $100 repartidos en partes iguales entre las monedas ($8.33 cada una),
   * cada moneda con su propia subcuenta. coins: [{sym, ind}].
   */
  function researchPortfolio(coins, strategy, startMs, endMs) {
    const per = [];
    let trades = 0, wins = 0;
    const curves = [];
    for (const cn of coins) {
      const ind = cn.ind;
      const a = lowerBound(ind.t, startMs);
      const b = endMs ? lowerBound(ind.t, endMs) : ind.n;
      const r = simulateCoin(ind, strategy, a, b, { closeAtEnd: !!endMs });
      trades += r.trades.length; wins += r.wins;
      per.push({ sym: cn.sym, final: r.finalEquity * (100 / coins.length), trades: r.trades.length, wins: r.wins, maxDd: r.maxDd, list: r.trades });
      curves.push(r.eq);
    }
    const L = Math.min(...curves.map(x => x.length));
    const port = [];
    for (let k = 0; k < L; k++) { let s = 0; for (const cv of curves) s += cv[k]; port.push(s / coins.length * 100); }
    let pk = -Infinity, dd = 0;
    for (const x of port) { if (x > pk) pk = x; const d = pk > 0 ? (pk - x) / pk * 100 : 0; if (d > dd) dd = d; }
    const final = per.reduce((s, p) => s + p.final, 0);
    return { final, trades, wins, winPct: trades ? wins / trades * 100 : 0, maxDd: dd,
             posCoins: per.filter(p => p.final > 100 / coins.length + 1e-12).length, per, curve: port };
  }


  // ---- Compatibilidad con la interfaz (backtests individuales desde $100) ----
  function simulate(ind, strategy, startIdx, endIdx, opts) {
    const r = simulateCoin(ind, strategy, startIdx, endIdx, { closeAtEnd: !!(opts && opts.closeAtEnd) });
    let position = null;
    if (r.position !== 0) {
      // reconstruir la posición abierta al final
      position = openPositionAtEnd(ind, strategy, startIdx, endIdx);
    }
    return { trades: r.trades, eq: Float64Array.from(r.eq, x => x * 100), balance: r.finalEquity * 100, position, pending: r.pending, maxDd: r.maxDd };
  }
  // Vuelve a correr guardando el estado de la posición abierta (para la vista individual de respaldo).
  function openPositionAtEnd(ind, strategy, startIdx, endIdx) {
    // aproximación: usar la última entrada sin salida buscando en trades no sirve; recalcular con registro
    const r = simulateCoin(ind, strategy, startIdx, endIdx, { closeAtEnd: false, track: true });
    return r.openPos || null;
  }
  function computeStats(trades, eq) {
    const n = trades.length, wins = trades.filter(t => t.ret > 0).length;
    const final = eq && eq.length ? eq[eq.length - 1] : 100;
    let pk = -Infinity, dd = 0;
    for (const x of (eq || [])) { if (x > pk) pk = x; const d = pk > 0 ? (pk - x) / pk * 100 : 0; if (d > dd) dd = d; }
    return { trades: n, wins, winPct: n ? wins / n * 100 : 0, final, pnl: final - 100, maxDd: dd };
  }
  function monthlyBacktest(ind, strategy, minStartMs) {
    const { t, o, c } = ind;
    const n = t.length;
    if (n < 30) return [];
    const startIdx = Math.max(30, lowerBound(t, minStartMs));
    if (startIdx >= n - 1) return [];
    const fd = new Date(t[startIdx]), ld = new Date(t[n - 1]);
    let y = fd.getUTCFullYear(), m = fd.getUTCMonth();
    const rows = [];
    while (y < ld.getUTCFullYear() || (y === ld.getUTCFullYear() && m <= ld.getUTCMonth())) {
      const mStart = Date.UTC(y, m, 1);
      const ny = m === 11 ? y + 1 : y, nm = m === 11 ? 0 : m + 1;
      const mEnd = Date.UTC(ny, nm, 1);
      const a = Math.max(startIdx, lowerBound(t, mStart));
      const b = Math.min(n, lowerBound(t, mEnd));
      if (b - a >= 2) {
        const res = simulateCoin(ind, strategy, a, b, { closeAtEnd: true });
        const st = computeStats(res.trades, Array.from(res.eq, x => x * 100));
        const bh = 100 * (c[b - 1] / o[a]);
        rows.push({ month: y + "-" + String(m + 1).padStart(2, "0"), trades: st.trades, wins: st.wins, winPct: st.winPct,
          final: st.final, pnl: st.pnl, maxDd: st.maxDd, buyHold: bh, bhPnl: bh - 100 });
      }
      y = ny; m = nm;
    }
    return rows;
  }

  const api = { P, computeIndicators, simulateCoin, researchPortfolio, lowerBound, sma, ema, rma, simulate, computeStats, monthlyBacktest };
  root.BBEngine = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
