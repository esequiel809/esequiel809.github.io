// Red Pill (LuxAlgo Trendlines with Breaks, L=14, ATR, mult=1.0, confirmed=true)
// Exact JS port of redpill.py + engine.py + evaluate.py — no lookahead.
(function (root) {
  function rma(x, n) {
    const len = x.length;
    const out = new Float64Array(len);
    out.fill(NaN);
    if (len < n) return out;
    let sum = 0;
    let cnt = 0;
    for (let i = 0; i < n; i++) {
      if (!Number.isNaN(x[i])) { sum += x[i]; cnt++; }
    }
    out[n - 1] = cnt > 0 ? sum / cnt : NaN;
    const a = 1.0 / n;
    for (let i = n; i < len; i++) {
      out[i] = a * x[i] + (1.0 - a) * out[i - 1];
    }
    return out;
  }

  function atr(h, l, c, n) {
    const len = c.length;
    const tr = new Float64Array(len);
    if (len === 0) return tr;
    tr[0] = h[0] - l[0];
    for (let i = 1; i < len; i++) {
      const hl = h[i] - l[i];
      const hc = Math.abs(h[i] - c[i - 1]);
      const lc = Math.abs(l[i] - c[i - 1]);
      tr[i] = Math.max(hl, hc, lc);
    }
    return rma(tr, n);
  }

  function pivotHigh(h, L, R) {
    const n = h.length;
    const out = new Float64Array(n);
    out.fill(NaN);
    for (let i = L + R; i < n; i++) {
      const p = i - R;
      const v = h[p];
      let ok = true;
      for (let j = p - L; j < p; j++) {
        if (!(h[j] < v)) { ok = false; break; }
      }
      if (ok) {
        for (let j = p + 1; j <= p + R; j++) {
          if (!(h[j] <= v)) { ok = false; break; }
        }
      }
      if (ok) out[i] = v;
    }
    return out;
  }

  function pivotLow(l, L, R) {
    const n = l.length;
    const out = new Float64Array(n);
    out.fill(NaN);
    for (let i = L + R; i < n; i++) {
      const p = i - R;
      const v = l[p];
      let ok = true;
      for (let j = p - L; j < p; j++) {
        if (!(l[j] > v)) { ok = false; break; }
      }
      if (ok) {
        for (let j = p + 1; j <= p + R; j++) {
          if (!(l[j] >= v)) { ok = false; break; }
        }
      }
      if (ok) out[i] = v;
    }
    return out;
  }

  function computeIndicators(bars, length = 14, mult = 1.0, showConfirmed = true) {
    const n = bars.length;
    const t = new Float64Array(n);
    const o = new Float64Array(n);
    const h = new Float64Array(n);
    const l = new Float64Array(n);
    const c = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      t[i] = bars[i].time; // ms UTC open time
      o[i] = bars[i].open;
      h[i] = bars[i].high;
      l[i] = bars[i].low;
      c[i] = bars[i].close;
    }

    const L = length;
    const atrArr = atr(h, l, c, L);
    const ph = pivotHigh(h, L, L);
    const pl = pivotLow(l, L, L);

    const upper = new Float64Array(n);
    const lower = new Float64Array(n);
    const sph = new Float64Array(n);
    const spl = new Float64Array(n);
    const upNow = new Float64Array(n);
    const loNow = new Float64Array(n);

    const su = new Int8Array(n);
    const slState = new Int8Array(n);
    const ub = new Uint8Array(n); // bull_confirm at bar i
    const lb = new Uint8Array(n); // bear_confirm at bar i

    const rtSig = new Int8Array(n);
    const cfSig = new Int8Array(n);

    const isPhArr = new Uint8Array(n);
    const isPlArr = new Uint8Array(n);

    for (let i = 0; i < n; i++) {
      const s = Number.isNaN(atrArr[i]) ? 0.0 : (atrArr[i] / L) * mult;
      const isPh = !Number.isNaN(ph[i]);
      const isPl = !Number.isNaN(pl[i]);
      isPhArr[i] = isPh ? 1 : 0;
      isPlArr[i] = isPl ? 1 : 0;

      sph[i] = isPh ? s : (i > 0 ? sph[i - 1] : 0.0);
      spl[i] = isPl ? s : (i > 0 ? spl[i - 1] : 0.0);
      upper[i] = isPh ? ph[i] : (i > 0 ? upper[i - 1] : 0.0) - sph[i];
      lower[i] = isPl ? pl[i] : (i > 0 ? lower[i - 1] : 0.0) + spl[i];

      upNow[i] = upper[i] - sph[i] * L;
      loNow[i] = lower[i] + spl[i] * L;

      if (i > 0) {
        const bullRt = c[i] > upNow[i] && c[i - 1] <= upNow[i - 1];
        const bearRt = c[i] < loNow[i] && c[i - 1] >= loNow[i - 1];
        rtSig[i] = bullRt ? 1 : (bearRt ? -1 : 0);

        const cl = i - L >= 0 ? c[i - L] : NaN;
        su[i] = cl > upper[i] ? 0 : (isPh ? 1 : su[i - 1]);
        slState[i] = cl < lower[i] ? 0 : (isPl ? 1 : slState[i - 1]);
        const upCond = Boolean(su[i - 1]) && cl > upper[i] && (showConfirmed ? c[i] > cl : true);
        const loCond = Boolean(slState[i - 1]) && cl < lower[i] && (showConfirmed ? c[i] < cl : true);
        ub[i] = upCond ? 1 : 0;
        lb[i] = loCond ? 1 : 0;
        cfSig[i] = upCond ? 1 : (loCond ? -1 : 0);
      }
    }

    // Backpainted markers & trendlines drawn at bar i - L (matching Pine offset=-length)
    const bullMarker = new Uint8Array(n);
    const bearMarker = new Uint8Array(n);
    const upperBp = new Float64Array(n);
    const lowerBp = new Float64Array(n);
    const upperBpBreak = new Uint8Array(n);
    const lowerBpBreak = new Uint8Array(n);
    upperBp.fill(NaN);
    lowerBp.fill(NaN);

    for (let i = L; i < n; i++) {
      const mIdx = i - L;
      bullMarker[mIdx] = ub[i];
      bearMarker[mIdx] = lb[i];
      upperBp[mIdx] = upper[i];
      lowerBp[mIdx] = lower[i];
      upperBpBreak[mIdx] = isPhArr[i];
      lowerBpBreak[mIdx] = isPlArr[i];
    }

    return {
      t, o, h, l, c,
      atr: atrArr,
      upper, lower, sph, spl, upNow, loNow,
      upperBp, lowerBp, upperBpBreak, lowerBpBreak,
      bullMarker, bearMarker,
      bullConfirm: ub, bearConfirm: lb,
      signals: { realtime: rtSig, confirmed: cfSig }
    };
  }

  function openPos(s, px, a, bal, size, fee, p, i) {
    const notional = bal * size;
    const units = notional / px;
    const kind = p.kind || "opposite";
    const pos = {
      dir: s,
      entry: px,
      units: units,
      units0: units,
      notional: notional,
      i: i,
      fee_in: notional * fee,
      stop: null,
      stop_reason: "stop",
      tp: null,
      tp1: null,
      partial: false,
      trail_on: false,
      peak: px,
      be: false,
      be_level: null,
      trail: null,
      trail_pct: false,
      realized: 0.0,
      exits: []
    };
    if (kind === "meme") {
      pos.stop = px * (1 - s * 0.08);
      pos.be_level = px * (1 + s * 0.10);
      pos.tp1 = px * (1 + s * 0.15);
      pos.trail = 0.08;
      pos.trail_pct = true;
    } else {
      if (p.sl !== null && p.sl !== undefined) pos.stop = px - s * p.sl * a;
      if (p.tp !== null && p.tp !== undefined) pos.tp = px + s * p.tp * a;
      if (kind === "be" && p.be_trig !== null && p.be_trig !== undefined) {
        pos.be_level = px + s * p.be_trig * a;
      }
      if (kind === "partial") {
        pos.tp1 = px + s * p.tp1 * a;
        pos.trail = p.trail;
        pos.trail_pct = p.trail_kind === "pct";
      } else if (p.trail !== null && p.trail !== undefined) {
        pos.trail = p.trail;
        pos.trail_pct = p.trail_kind === "pct";
        pos.trail_on = true;
      }
    }
    pos.tp = autoTakeProfit(pos, a);
    return pos;
  }

  // Take Profit automático, común a la app y a la cuenta compartida.
  // Se fija al abrir la operación y no cambia cuando el stop sube (breakeven o trailing).
  // - Con stop: entrada ± 1.5 × distancia al Stop Loss inicial.
  // - Sin stop: entrada ± 2 × ATR(14) conocido al entrar.
  // - Un TP explícito de la estrategia se conserva.
  // - Binance 15m (memecoin): un TP a +12% cerraría todo antes de vender la mitad en +15%.
  //   Se conservan sus reglas y se añade un TP final para el resto en +15% + 12% = +27%,
  //   de modo que la venta parcial, el breakeven y el trailing siguen funcionando.
  function autoTakeProfit(pos, a) {
    if (pos.tp !== null && pos.tp !== undefined) return pos.tp;
    const s = pos.dir, px = pos.entry;
    const hasStop = pos.stop !== null && pos.stop !== undefined && isFinite(pos.stop) && pos.stop !== px;
    const dist = hasStop ? 1.5 * Math.abs(px - pos.stop) : 2 * a;
    let tp = px + s * dist;
    if (pos.tp1 !== null && pos.tp1 !== undefined && (tp - pos.tp1) * s <= 0) {
      tp = pos.tp1 + s * dist;
    }
    // Un precio de venta en corto no puede ser cero ni negativo.
    if (s === -1 && tp <= 0) tp = px * 0.0001;
    return tp;
  }

  function partialClose(pos, px, fee, bal) {
    const u = pos.units * 0.5;
    const gross = u * (px - pos.entry) * pos.dir;
    const feeOut = u * px * fee;
    const feeIn = pos.fee_in * (u / pos.units0);
    const pnl = gross - feeOut - feeIn;
    pos.units -= u;
    pos.realized += pnl;
    pos.exits.push({ px, frac: 0.5, reason: "partial_tp" });
    return bal + pnl;
  }

  function closePos(pos, px, fee, bal, trades, i, reason, record) {
    const u = pos.units;
    const gross = u * (px - pos.entry) * pos.dir;
    const feeOut = u * px * fee;
    const feeIn = pos.fee_in * (u / pos.units0);
    const pnl = gross - feeOut - feeIn;
    const total = pos.realized + pnl;
    const bal2 = bal + pnl;
    if (record) {
      trades.push({
        dir: pos.dir,
        entry_i: pos.i,
        exit_i: i,
        entry: pos.entry,
        exit: px,
        pnl: total,
        ret: total / pos.notional,
        reason: reason,
        partial: pos.partial,
        balance: bal2,
        notional: pos.notional
      });
    }
    return bal2;
  }

  function simulate(ind, strategy, start, end, opts = {}) {
    const { o, h, l, c, atr: atrArr, signals } = ind;
    const sig = signals[strategy.entry_timing];
    const fee = strategy.fee_per_side;
    const allowShort = strategy.allow_short;
    const size = strategy.position_size_pct / 100.0;
    const p = strategy.engine_params;
    const record = opts.record !== undefined ? opts.record : true;
    const closeAtEnd = opts.closeAtEnd !== undefined ? opts.closeAtEnd : true;

    let bal = 100.0;
    let pos = null;
    const trades = [];
    const len = Math.max(0, end - start);
    const eq = new Float64Array(len);
    let pending = 0;

    const kind = p.kind || "opposite";
    const oppExit = p.opp_exit !== undefined ? p.opp_exit : true;
    const meme = kind === "meme";

    for (let k = 0; k < len; k++) {
      const i = start + k;
      // 1) act on pending signal at this bar's open
      if (pending !== 0) {
        const s = pending;
        pending = 0;
        if (pos !== null && pos.dir !== s && (oppExit || meme)) {
          bal = closePos(pos, o[i], fee, bal, trades, i, "opposite_signal", record);
          pos = null;
        }
        if (pos === null && (s === 1 || allowShort)) {
          pos = openPos(s, o[i], atrArr[i - 1], bal, size, fee, p, i);
        }
      }
      // 2) manage open position within the bar
      if (pos !== null) {
        const dr = pos.dir;
        const op = o[i], hi = h[i], lo = l[i], cl = c[i];
        const adverse = dr === 1 ? lo : hi;
        const favor = dr === 1 ? hi : lo;
        let exited = false;

        if (pos.stop !== null && (adverse - pos.stop) * dr <= 0) {
          const px = (op - pos.stop) * dr <= 0 ? op : pos.stop;
          bal = closePos(pos, px, fee, bal, trades, i, pos.stop_reason, record);
          pos = null;
          exited = true;
        }
        if (!exited && pos.tp !== null && (favor - pos.tp) * dr >= 0 &&
            pos.tp1 !== null && !pos.partial && (pos.tp - pos.tp1) * dr > 0) {
          const ppx = (op - pos.tp1) * dr >= 0 ? op : pos.tp1;
          bal = partialClose(pos, ppx, fee, bal);
          pos.partial = true;
        }
        if (!exited) {
          if (pos.tp !== null && (favor - pos.tp) * dr >= 0) {
            const px = (op - pos.tp) * dr >= 0 ? op : pos.tp;
            bal = closePos(pos, px, fee, bal, trades, i, "take_profit", record);
            pos = null;
            exited = true;
          } else if (pos.tp1 !== null && !pos.partial && (favor - pos.tp1) * dr >= 0) {
            const px = (op - pos.tp1) * dr >= 0 ? op : pos.tp1;
            bal = partialClose(pos, px, fee, bal);
            pos.partial = true;
            if (p.be_after_partial !== false) {
              if (pos.stop === null || (pos.entry - pos.stop) * dr > 0) {
                pos.stop = pos.entry;
                pos.stop_reason = "breakeven";
              }
            }
            pos.trail_on = true;
          }
        }
        if (!exited && pos !== null) {
          let raised = false;
          if ((favor - pos.peak) * dr > 0) pos.peak = favor;
          if (pos.be_level !== null && !pos.be && (pos.peak - pos.be_level) * dr >= 0) {
            pos.be = true;
            if (pos.stop === null || (pos.entry - pos.stop) * dr > 0) {
              pos.stop = pos.entry;
              pos.stop_reason = "breakeven";
              raised = true;
            }
          }
          if (meme && !pos.trail_on && (pos.peak - pos.tp1) * dr >= 0) {
            bal = partialClose(pos, pos.tp1, fee, bal);
            pos.partial = true;
            pos.trail_on = true;
          }
          if (pos.trail_on && pos.trail !== null) {
            const tr = pos.trail_pct ? pos.peak * (1 - dr * pos.trail) : pos.peak - dr * pos.trail;
            if (pos.stop === null || (tr - pos.stop) * dr > 0) {
              pos.stop = tr;
              pos.stop_reason = "trailing_stop";
              raised = true;
            }
          }
          if (raised && pos.stop !== null && (cl - pos.stop) * dr <= 0) {
            bal = closePos(pos, cl, fee, bal, trades, i, pos.stop_reason, record);
            pos = null;
          }
        }
        if (pos !== null) {
          const age = i - pos.i + 1;
          if (meme) {
            if (age >= p.max_bars) {
              bal = closePos(pos, cl, fee, bal, trades, i, "max_hold", record);
              pos = null;
            } else if (age >= p.stale_bars && !pos.trail_on && (cl - pos.entry) * dr <= 0) {
              bal = closePos(pos, cl, fee, bal, trades, i, "no_progress", record);
              pos = null;
            }
          } else if (p.time_bars && age >= p.time_bars) {
            bal = closePos(pos, cl, fee, bal, trades, i, "time_stop", record);
            pos = null;
          }
        }
      }
      // 3) signal at close
      if (sig[i] !== 0) pending = sig[i];

      // mark to market
      let mtm = bal;
      if (pos !== null) {
        mtm = bal + pos.units * (c[i] - pos.entry) * pos.dir - pos.units * c[i] * fee;
      }
      eq[k] = mtm;
    }

    if (pos !== null && closeAtEnd && len > 0) {
      bal = closePos(pos, c[end - 1], fee, bal, trades, end - 1, "end_of_test", record);
      eq[len - 1] = bal;
      pos = null;
    }

    return { trades, eq, balance: bal, position: pos, pending };
  }

  function computeStats(trades, eq) {
    const n = trades.length;
    const wins = trades.filter(t => t.pnl > 0).length;
    const winPct = n > 0 ? (wins / n) * 100 : 0;
    const finalBal = eq.length > 0 ? eq[eq.length - 1] : 100.0;
    let peak = 100.0;
    let maxDd = 0.0;
    for (let i = 0; i < eq.length; i++) {
      if (eq[i] > peak) peak = eq[i];
      const dd = ((peak - eq[i]) / peak) * 100.0;
      if (dd > maxDd) maxDd = dd;
    }
    return {
      trades: n,
      wins,
      winPct,
      final: finalBal,
      pnl: finalBal - 100.0,
      maxDd
    };
  }

  function lowerBound(arr, target) {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (arr[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function monthlyBacktest(ind, strategy, minStartMs) {
    const { t, o, c } = ind;
    const n = t.length;
    if (n < 30) return [];
    const startIdx = Math.max(30, lowerBound(t, minStartMs));
    if (startIdx >= n - 1) return [];

    // Group by UTC YYYY-MM
    const firstDate = new Date(t[startIdx]);
    const lastDate = new Date(t[n - 1]);
    let y = firstDate.getUTCFullYear();
    let m = firstDate.getUTCMonth();
    const endY = lastDate.getUTCFullYear();
    const endM = lastDate.getUTCMonth();

    const rows = [];
    while (y < endY || (y === endY && m <= endM)) {
      const mStart = Date.UTC(y, m, 1, 0, 0, 0, 0);
      const nextY = m === 11 ? y + 1 : y;
      const nextM = m === 11 ? 0 : m + 1;
      const mEnd = Date.UTC(nextY, nextM, 1, 0, 0, 0, 0);
      const a = Math.max(startIdx, lowerBound(t, mStart));
      const b = Math.min(n, lowerBound(t, mEnd));
      if (b - a >= 2) {
        const res = simulate(ind, strategy, a, b, { closeAtEnd: true });
        const st = computeStats(res.trades, res.eq);
        const bh = 100.0 * (c[b - 1] / o[a]);
        rows.push({
          month: `${y}-${String(m + 1).padStart(2, "0")}`,
          trades: st.trades,
          wins: st.wins,
          winPct: st.winPct,
          final: st.final,
          pnl: st.pnl,
          maxDd: st.maxDd,
          buyHold: bh,
          bhPnl: bh - 100.0
        });
      }
      y = nextY;
      m = nextM;
    }
    return rows;
  }

  const api = { computeIndicators, simulate, computeStats, lowerBound, monthlyBacktest, autoTakeProfit };
  root.RPEngine = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
