// Shared paper account for 12 coins (one $100 account per timeframe x account combo).
// Replays all coins' closed bars together in chronological order. Same per-coin rules as engine.js
// (signals on closed bars, fills at next open, stop before target, etc.).
// Sizing: every new trade uses 25% of shared equity at that open, for every strategy (Futuros stays 1x).
// Maximum 4 open positions per account. If free cash (realized balance minus notionals locked in open
// positions) is less than the trade size, use the free cash when it is at least $5; otherwise skip.
(function (root) {
  const SIZE_FRACTION = 0.25;
  const MAX_OPEN = 4;
  const MIN_REMAINING_CASH = 5;
  const autoTakeProfit = (root.RPEngine || (typeof require === "function" && typeof module !== "undefined" ? require("./engine.js") : null)).autoTakeProfit;

  function openPos(sym, s, px, a, notional, fee, p, i, t) {
    const units = notional / px;
    const kind = p.kind || "opposite";
    const pos = {
      sym, dir: s, entry: px, units, units0: units, notional, i, t,
      fee_in: notional * fee,
      stop: null, stop_reason: "stop", tp: null, tp1: null,
      partial: false, trail_on: false, peak: px, be: false, be_level: null,
      trail: null, trail_pct: false, realized: 0, exits: []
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
      if (kind === "be" && p.be_trig !== null && p.be_trig !== undefined) pos.be_level = px + s * p.be_trig * a;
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
    // Mismo cálculo que engine.js. El usuario puede cambiarlo desde "Editar SL / TP".
    pos.tp = autoTakeProfit(pos, a);
    pos.baseStop = pos.stop;
    pos.baseStopReason = pos.stop_reason;
    pos.baseTp = pos.tp;
    pos.userSl = false;
    pos.userTp = false;
    pos.edited = false;
    return pos;
  }

  function partialClose(pos, px, fee) {
    const u = pos.units * 0.5;
    const gross = u * (px - pos.entry) * pos.dir;
    const feeOut = u * px * fee;
    const feeIn = pos.fee_in * (u / pos.units0);
    const pnl = gross - feeOut - feeIn;
    pos.units -= u;
    pos.realized += pnl;
    pos.exits.push({ px, frac: 0.5, reason: "partial_tp" });
    return pnl;
  }

  function closePnl(pos, px, fee) {
    const u = pos.units;
    const gross = u * (px - pos.entry) * pos.dir;
    const feeOut = u * px * fee;
    const feeIn = pos.fee_in * (u / pos.units0);
    return pos.realized + gross - feeOut - feeIn;
  }

  /**
   * coins: array of { sym, ind } (ind from computeIndicators on closed bars), in fixed coin order.
   * strategy: entry from strategies.js
   * startMs: first bar open time that belongs to the replay (bot start)
   */
  // manualCloses: [{ sym, entry_t, close_t, price }] for this tf x account (saved on this device).
  // barMs: bar duration, needed to place manual closes inside a bar.
  // overrides: [{ sym, entry_t, set_t, sl, tp, slEdited, tpEdited, restore }] for this tf x account.
  // Each override applies from the bar in which it was set, until changed or restored.
  function simulateShared(coins, strategy, startMs, manualCloses, barMs, overrides) {
    const p = strategy.engine_params;
    const fee = strategy.fee_per_side;
    const allowShort = strategy.allow_short;
    const kind = p.kind || "opposite";
    const oppExit = p.opp_exit !== undefined ? p.opp_exit : true;
    const meme = kind === "meme";

    const C = coins.map(cn => {
      const ind = cn.ind;
      const start = lowerBound(ind.t, startMs);
      const map = new Map();
      for (let i = start; i < ind.t.length; i++) map.set(ind.t[i], i);
      return { sym: cn.sym, ind, sig: ind.signals[strategy.entry_timing], start, map, pos: null, pending: 0,
               lastClose: null, realized: 0, trades: [], skipped: 0 };
    });

    const timesSet = new Set();
    for (const c of C) for (const t of c.map.keys()) timesSet.add(t);
    const bySym = {};
    for (const c of C) bySym[c.sym] = c;
    const mc = (manualCloses || []).filter(m => bySym[m.sym] && m.close_t >= startMs && m.price > 0)
      .slice().sort((a, b) => a.close_t - b.close_t || coins.findIndex(x => x.sym === a.sym) - coins.findIndex(x => x.sym === b.sym));
    const ov = (overrides || []).filter(m => bySym[m.sym] && m.set_t >= startMs)
      .slice().sort((a, b) => a.set_t - b.set_t);
    const split = (mc.length > 0 || ov.length > 0) && barMs > 0;
    // events: [time, priority, type, payload]; priority 0 = bar close (manage), 1 = bar open (pending), 2 = manual close
    const events = [];
    for (const t of timesSet) {
      if (split) { events.push([t, 1, "open", t]); events.push([t + barMs, 0, "close", t]); }
      else events.push([t, 0, "bar", t]);
    }
    if (split) for (const m of mc) events.push([m.close_t, 2, "manual", m]);
    if (split) for (const m of ov) events.push([m.set_t, 2, "override", m]);
    // same-time events of the same kind keep insertion order (stable sort)
    events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

    let bal = 100; // realized balance
    const curve = [];
    const contrib = []; // per timestamp: each coin's P&L contribution (realized + partial + unrealized)

    const locked = () => C.reduce((a, c) => a + (c.pos ? c.pos.notional * (c.pos.units / c.pos.units0) : 0), 0);
    const posValue = (pos, px) => pos.notional * (pos.units / pos.units0) + pos.units * (px - pos.entry) * pos.dir - pos.units * px * fee;
    function equityAtOpen(T) {
      let eq = bal;
      for (const c of C) {
        if (!c.pos) continue;
        const i = c.map.get(T);
        const px = i !== undefined ? c.ind.o[i] : c.lastClose;
        eq += posValue(c.pos, px) - c.pos.notional * (c.pos.units / c.pos.units0);
      }
      return eq;
    }
    function record(c, pos, px, i, T, reason) {
      const pnl = closePnl(pos, px, fee);
      bal += pnl - pos.realized; // partial pnl was already added to bal
      c.realized += pnl;
      c.trades.push({ sym: c.sym, dir: pos.dir, entry_i: pos.i, exit_i: i, entry_t: pos.t, exit_t: T,
        entry: pos.entry, exit: px, pnl, ret: pnl / pos.notional, reason, partial: pos.partial,
        notional: pos.notional, balance: bal });
    }

    function phaseOpen(T) {
      // Phase 1: act on pending signals at this time's open (fixed coin order)
      for (const c of C) {
        const i = c.map.get(T);
        if (i === undefined || c.pending === 0) continue;
        const s = c.pending; c.pending = 0;
        const { o, atr } = c.ind;
        if (c.pos !== null && c.pos.dir !== s && (oppExit || meme)) {
          record(c, c.pos, o[i], i, T, "opposite_signal");
          c.pos = null;
        }
        if (c.pos === null && (s === 1 || allowShort)) {
          const eq = equityAtOpen(T);
          let notional = eq * SIZE_FRACTION;
          const avail = bal - locked();
          const openCount = C.reduce((n, x) => n + (x.pos ? 1 : 0), 0);
          if (openCount >= MAX_OPEN) continue;
          if (avail < notional) notional = avail >= MIN_REMAINING_CASH ? avail : 0;
          if (notional > 1e-9) c.pos = openPos(c.sym, s, o[i], atr[i - 1], notional, fee, p, i, T);
        }
      }
    }
    function phaseManage(T) {
      // Phase 2: manage each open position within its bar
      for (const c of C) {
        const i = c.map.get(T);
        if (i === undefined) continue;
        const { o, h, l, c: cl_, atr } = c.ind;
        if (c.pos !== null) {
          const pos = c.pos;
          const dr = pos.dir;
          const op = o[i], hi = h[i], lo = l[i], cl = cl_[i];
          const adverse = dr === 1 ? lo : hi;
          const favor = dr === 1 ? hi : lo;
          let exited = false;
          if (pos.stop !== null && (adverse - pos.stop) * dr <= 0) {
            const stopOpen = (pos.userSl && pos.editBar === T && pos.editTime > T) ? pos.stop : op;
            const px = (stopOpen - pos.stop) * dr <= 0 ? stopOpen : pos.stop;
            record(c, pos, px, i, T, pos.stop_reason);
            c.pos = null; exited = true;
          }
          if (!exited && pos.userTp && pos.tp !== null) {
            const tpHit = (favor - pos.tp) * dr >= 0;
            const partialFirst = pos.tp1 !== null && !pos.partial && (pos.tp - pos.tp1) * dr > 0 && (favor - pos.tp1) * dr >= 0;
            if (partialFirst) {
              const ppx = (op - pos.tp1) * dr >= 0 ? op : pos.tp1;
              bal += partialClose(pos, ppx, fee);
              pos.partial = true;
              pos.baseTp1Hit = true;
              if (p.be_after_partial !== false) {
                if (pos.stop === null || (pos.entry - pos.stop) * dr > 0) { pos.stop = pos.entry; pos.stop_reason = "breakeven"; }
              }
              pos.trail_on = true;
            }
            if (tpHit) {
              const tpOpen = (pos.editBar === T && pos.editTime > T) ? pos.tp : op;
              const px = (tpOpen - pos.tp) * dr >= 0 ? tpOpen : pos.tp;
              record(c, pos, px, i, T, "tp_manual");
              c.pos = null; exited = true;
            }
          } else if (!exited) {
            if (pos.tp !== null && (favor - pos.tp) * dr >= 0 &&
                pos.tp1 !== null && !pos.partial && (pos.tp - pos.tp1) * dr > 0) {
              const ppx = (op - pos.tp1) * dr >= 0 ? op : pos.tp1;
              bal += partialClose(pos, ppx, fee);
              pos.partial = true;
            }
            if (pos.tp !== null && (favor - pos.tp) * dr >= 0) {
              const px = (op - pos.tp) * dr >= 0 ? op : pos.tp;
              record(c, pos, px, i, T, "take_profit");
              c.pos = null; exited = true;
            } else if (pos.tp1 !== null && !pos.partial && (favor - pos.tp1) * dr >= 0) {
              pos.baseTp1Hit = true;
              const px = (op - pos.tp1) * dr >= 0 ? op : pos.tp1;
              bal += partialClose(pos, px, fee);
              pos.partial = true;
              if (p.be_after_partial !== false) {
                if (pos.stop === null || (pos.entry - pos.stop) * dr > 0) { pos.stop = pos.entry; pos.stop_reason = "breakeven"; }
              }
              pos.trail_on = true;
            }
          }
          if (!exited && c.pos !== null) {
            let raised = false;
            if ((favor - pos.peak) * dr > 0) pos.peak = favor;
            if (pos.be_level !== null && !pos.be && (pos.peak - pos.be_level) * dr >= 0) {
              pos.be = true;
              if (pos.stop === null || (pos.entry - pos.stop) * dr > 0) { pos.stop = pos.entry; pos.stop_reason = "breakeven"; raised = true; }
            }
            if (meme && !pos.trail_on && (pos.peak - pos.tp1) * dr >= 0) {
              bal += partialClose(pos, pos.tp1, fee);
              pos.partial = true; pos.trail_on = true;
            }
            if (pos.trail_on && pos.trail !== null) {
              const tr = pos.trail_pct ? pos.peak * (1 - dr * pos.trail) : pos.peak - dr * pos.trail;
              if (pos.stop === null || (tr - pos.stop) * dr > 0) { pos.stop = tr; pos.stop_reason = "trailing_stop"; raised = true; }
            }
            if (raised && pos.stop !== null && (cl - pos.stop) * dr <= 0) {
              record(c, pos, cl, i, T, pos.stop_reason);
              c.pos = null;
            }
          }
          if (c.pos !== null) updateBase(pos, hi, lo);
          if (c.pos !== null) {
            const age = i - pos.i + 1;
            if (meme) {
              if (p.max_bars && age >= p.max_bars) { record(c, pos, cl, i, T, "max_hold"); c.pos = null; }
              else if (age >= p.stale_bars && !pos.trail_on && (cl - pos.entry) * dr <= 0) { record(c, pos, cl, i, T, "no_progress"); c.pos = null; }
            } else if (p.time_bars && age >= p.time_bars) {
              record(c, pos, cl, i, T, "time_stop"); c.pos = null;
            }
          }
        }
        // Phase 3: signal at close
        if (c.sig[i] !== 0) c.pending = c.sig[i];
        c.lastClose = cl_[i];
      }
    }
    function markCurve(T) {
      // mark to market at close
      let eq = bal;
      for (const c of C) {
        if (!c.pos) continue;
        const pos = c.pos;
        eq += posValue(pos, c.lastClose) - pos.notional * (pos.units / pos.units0);
      }
      curve.push({ time: T, equity: eq });
      contrib.push(C.map(c => {
        if (!c.pos) return c.realized;
        const pos = c.pos;
        return c.realized + pos.realized + pos.units * (c.lastClose - pos.entry) * pos.dir - pos.units * c.lastClose * fee;
      }));
    }

    function applyManual(m) {
      const c = bySym[m.sym];
      if (!c.pos || c.pos.t !== m.entry_t) return; // position already closed by the strategy, or a different trade
      // exit index: the bar of this coin that contains close_t (or its last closed bar)
      let i = c.pos.i;
      for (let k = c.start; k < c.ind.t.length; k++) { if (c.ind.t[k] <= m.close_t) i = k; else break; }
      record(c, c.pos, m.price, i, m.close_t, "manual");
      c.pos = null;
      c.pending = 0; // waits for the next signal
    }

    function tighter(pos, stop, level) {
      return stop === null || (level - stop) * pos.dir > 0;
    }

    function applyOverride(m) {
      const c = bySym[m.sym];
      const pos = c.pos;
      if (!pos || pos.t !== m.entry_t) return;
      pos.userSl = false;
      pos.userTp = false;
      pos.stop = pos.baseStop;
      pos.stop_reason = pos.baseStopReason;
      pos.tp = pos.baseTp;
      pos.edited = !m.restore;
      if (m.restore) return;
      if (m.slEdited && m.sl > 0) {
        pos.userSl = true;
        pos.stop = m.sl;
        pos.stop_reason = "sl_manual";
      }
      if (m.tpEdited && m.tp > 0) {
        pos.userTp = true;
        pos.tp = m.tp;
      }
      pos.edited = pos.userSl || pos.userTp;
      const anchor = c.ind.t.length ? c.ind.t[c.ind.t.length - 1] : startMs;
      pos.editBar = anchor + Math.floor((m.set_t - anchor) / barMs) * barMs;
      pos.editTime = m.set_t;
    }

    function updateBase(pos, hi, lo) {
      // Track where the unmodified strategy's stop would be, so "Restaurar a la estrategia" can return to it.
      const favor = pos.dir === 1 ? hi : lo;
      if (pos.baseTp1Hit) {
        if (tighter(pos, pos.baseStop, pos.entry) && p.be_after_partial !== false) { pos.baseStop = pos.entry; pos.baseStopReason = "breakeven"; }
        pos.baseTp1Hit = false;
      }
      if (pos.be) {
        if (!pos.baseBe) {
          pos.baseBe = true;
          if (tighter(pos, pos.baseStop, pos.entry)) { pos.baseStop = pos.entry; pos.baseStopReason = "breakeven"; }
        }
      }
      if (pos.trail_on && pos.trail !== null) {
        const tr = pos.trail_pct ? pos.peak * (1 - pos.dir * pos.trail) : pos.peak - pos.dir * pos.trail;
        if (tighter(pos, pos.baseStop, tr)) { pos.baseStop = tr; pos.baseStopReason = "trailing_stop"; }
      }
    }

    for (const ev of events) {
      const T = ev[3];
      if (ev[2] === "bar") { phaseOpen(T); phaseManage(T); markCurve(T); }
      else if (ev[2] === "open") phaseOpen(T);
      else if (ev[2] === "close") { phaseManage(T); markCurve(T); }
      else if (ev[2] === "manual") applyManual(ev[3]);
      else if (ev[2] === "override") applyOverride(ev[3]);
    }

    const perCoin = {};
    let trades = 0, wins = 0, open = 0;
    for (const c of C) {
      let unreal = 0, openPartial = 0;
      if (c.pos) {
        const pos = c.pos;
        unreal = pos.units * (c.lastClose - pos.entry) * pos.dir - pos.units * c.lastClose * fee;
        openPartial = pos.realized;
        open++;
      }
      const w = c.trades.filter(t => t.pnl > 0).length;
      trades += c.trades.length; wins += w;
      perCoin[c.sym] = {
        sym: c.sym, trades: c.trades, n: c.trades.length, wins: w,
        winPct: c.trades.length ? w / c.trades.length * 100 : 0,
        realized: c.realized, unrealized: unreal, openPartial,
        pnl: c.realized + openPartial + unreal,
        position: c.pos, pending: c.pending, skipped: c.skipped, lastClose: c.lastClose, start: c.start
      };
    }
    // Manual closes after the last closed bar (during the forming bar) are not on the curve yet: add a final point.
    const lastCurveT = curve.length ? curve[curve.length - 1].time : startMs;
    const lateManual = split && mc.some(m => m.close_t >= lastCurveT + (barMs || 0) || (curve.length === 0));
    if (lateManual && mc.some(m => m.close_t > (curve.length ? lastCurveT : startMs - 1))) {
      let eq = bal;
      for (const c of C) {
        if (!c.pos) continue;
        const pos = c.pos;
        eq += posValue(pos, c.lastClose) - pos.notional * (pos.units / pos.units0);
      }
      const tEnd = Math.max(...mc.map(m => m.close_t));
      curve.push({ time: tEnd, equity: eq });
      contrib.push(C.map(c => {
        if (!c.pos) return c.realized;
        const pos = c.pos;
        return c.realized + pos.realized + pos.units * (c.lastClose - pos.entry) * pos.dir - pos.units * c.lastClose * fee;
      }));
    }
    const equity = curve.length ? curve[curve.length - 1].equity : 100;
    return { balance: bal, equity, curve, contrib, syms: C.map(c => c.sym), trades, wins, winPct: trades ? wins / trades * 100 : 0, open, perCoin,
             allTrades: C.flatMap(c => c.trades) };
  }

  function lowerBound(arr, target) {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (arr[mid] < target) lo = mid + 1; else hi = mid; }
    return lo;
  }


  function levelInfo(pos, price) {
    if (price === null || price === undefined || !isFinite(price)) return null;
    const pct = (price - pos.entry) / pos.entry * pos.dir * 100;
    const usd = pos.units * (price - pos.entry) * pos.dir;
    return { usd, pct };
  }
  function targetPrice(pos) {
    return pos && pos.tp !== null && pos.tp !== undefined ? pos.tp : null;
  }
  const api = { simulateShared, levelInfo, targetPrice };
  root.RPShared = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
