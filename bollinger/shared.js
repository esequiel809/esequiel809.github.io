// BOLLINGER PRO · cuenta de papel compartida de $100 para las 12 monedas (15m).
// Reglas por moneda iguales a la investigación (sim_v2.c):
//  - señal al cierre de la vela, entrada en la apertura de la siguiente;
//  - MEXC: long, stop inicial 3 ATR (ATR de la vela de señal), trailing 3 ATR desde el máximo (solo sube),
//    cierre por tiempo a las 192 velas (48h) al cierre;
//  - Futuros (#2): long + short, SL fijo 3 ATR, salida por señal contraria en la apertura siguiente, 160 velas máx.;
//  - en cada vela el stop se revisa primero, con el mínimo (long) o máximo (short); si abre más allá del stop, sale al open.
// Costos: retorno = salida·(1-costo) / entrada·(1+costo) - 1 (MEXC 0.02%, Futuros 0.07% por lado).
// Tamaño: cada operación nueva usa 25% del balance total actual, máximo 4 abiertas. Si queda menos libre,
// usa lo libre si es al menos $5; si no, ignora la señal.
(function (root) {
  "use strict";
  const DEFAULT_SIZE = 0.25;
  const MAX_OPEN = 4;
  const MIN_REMAINING_CASH = 5;
  const RISK_PCT = 0.05; // riesgo por operación: 5% de la equity actual; pérdida ≈ 5% si toca el stop inicial (antes de costos)
  const MIN_EQUITY_NEW = 5; // si la equity baja de $5 no abre operaciones nuevas
  const P = (root.BBEngine || require("./engine.js")).P;

  function retOf(dir, entry, exit, cost) {
    let r = dir === 1 ? (exit * (1 - cost)) / (entry * (1 + cost)) - 1
                      : (entry * (1 - cost)) / (exit * (1 + cost)) - 1;
    if (r < -0.99) r = -0.99;
    return r;
  }

  function openPos(sym, s, px, aPrev, notional, cost, strat, i, t) {
    const a = aPrev > 0 ? aPrev : px * 0.005;
    const stop = px - s * P.slMult * a;
    return {
      sym, dir: s, entry: px, units: notional / px, units0: notional / px, notional, i, t,
      stop, initStop: stop, stop_reason: "stop", tp: null, tp1: null, partial: false, realized: 0,
      peak: px, atrEntry: a, trail: strat.exit === "trail",
      baseStop: stop, baseStopReason: "stop", baseTp: null,
      userSl: false, userTp: false, edited: false, path: [{ t, stop }],
      riskUsd: notional * Math.abs(px - stop) / px, eqAtEntry: null, levAtEntry: null,
      riskDist: Math.abs(px - stop), be: bePrice(s, px, cost), armed: false, lockPartial: false, partialPnl: 0, partialExit: null
    };
  }

  // precio de salida donde el resultado neto (con costos de entrada y salida) es 0
  function bePrice(dir, entry, cost) {
    return dir === 1 ? entry * (1 + cost) / (1 - cost) : entry * (1 - cost) / (1 + cost);
  }

  function closePnl(pos, px, cost) {
    return pos.notional * retOf(pos.dir, pos.entry, px, cost);
  }

  // ---- Futuros Pro+ (reglas de los libros), igual que /workspace/strategy-lab/bb-improve (filters.js + sim_ext.js) ----
  // Tendencia semanal: semanas lunes 00:00 UTC; para cada vela de 15m se usa la última semana COMPLETA (sin mirar el futuro):
  // cierre semanal > promedio de 10 semanas => +1 (solo long); < => -1 (solo short); sin historia suficiente => 0 (no entra).
  // priorWeeks (opcional): velas semanales de Binance [openTime, close] anteriores a la primera vela de 15m cargada,
  // para tener las 10 semanas cuando la app solo carga desde el 1 oct 2026.
  function weeklyTrend(ind, priorWeeks) {
    const D = 86400e3;
    const wk = [];
    const firstB = ind.n ? Math.floor((ind.t[0] - 4 * D) / (7 * D)) : Infinity;
    if (priorWeeks && priorWeeks.length && ind.n) {
      const startsMidWeek = ind.t[0] !== firstB * 7 * D + 4 * D;
      for (const w of priorWeeks) {
        const b = Math.floor((w[0] - 4 * D) / (7 * D));
        // semanas completas antes de la primera semana con datos de 15m; si los 15m empiezan a mitad de semana,
        // esa primera semana también se toma de la vela semanal (su cierre es el mismo)
        if (b < firstB || (b === firstB && startsMidWeek)) wk.push({ b, c: w[1], prior: true });
      }
    }
    let cur = null;
    for (let i = 0; i < ind.n; i++) {
      const b = Math.floor((ind.t[i] - 4 * D) / (7 * D));
      if (wk.length && wk[wk.length - 1].prior && wk[wk.length - 1].b === b) continue; // ya cubierta por la vela semanal
      if (!cur || cur.b !== b) { if (cur) wk.push(cur); cur = { b, c: ind.c[i] }; } else cur.c = ind.c[i];
    }
    if (cur) wk.push(cur);
    const closes = wk.map(x => x.c);
    const s10 = new Array(closes.length).fill(NaN);
    let sum = 0;
    for (let i = 0; i < closes.length; i++) { sum += closes[i]; if (i >= 10) sum -= closes[i - 10]; if (i >= 9) s10[i] = sum / 10; }
    const tr = wk.map((x, k) => !isFinite(s10[k]) ? 0 : (x.c > s10[k] ? 1 : -1));
    const out = new Int8Array(ind.n);
    for (let i = 0; i < ind.n; i++) {
      const b = Math.floor((ind.t[i] + 900000 - 4 * D) / (7 * D));
      const k = b - 1 - (wk.length ? wk[0].b : 0);
      out[i] = wk.length && k >= 0 && k < tr.length ? tr[k] : 0;
    }
    return { trend: out, weeks: wk, sma: s10, tr };
  }

  function lowerBound(arr, target) {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (arr[mid] < target) lo = mid + 1; else hi = mid; }
    return lo;
  }

  function simulateShared(coins, strategy, startMs, manualCloses, barMs, overrides, opts) {
    opts = opts || {};
    const SIZE_FRACTION = strategy && strategy.size_fraction > 0 ? strategy.size_fraction : DEFAULT_SIZE;
    const LOCK = opts.lock || (strategy && strategy.lock) || "none"; // none | be | partial | trail
    const lockBE = LOCK !== "none";
    const lockPartial = LOCK === "partial";
    const lockTrail = LOCK === "trail";
    const LEV = Math.max(1, SIZE_FRACTION * MAX_OPEN); // exposición bruta máxima (1 = sin apalancamiento)
    if (opts.endMs) coins = coins.map(cn => { const ind = cn.ind; const n = lowerBound(ind.t, opts.endMs); if (n >= ind.n) return cn; const cut = {}; for (const k in ind) cut[k] = (ind[k] && ind[k].subarray && k !== "signals") ? ind[k].subarray(0, n) : ind[k]; cut.n = n; return { sym: cn.sym, ind: cut, weekPrior: cn.weekPrior }; });
    const PLUS = !!(strategy && strategy.proPlus);
    const COOL_MS = PLUS ? (strategy.coolHours ?? 0) * 3600e3 : 0;
    const DD_CUT = PLUS ? (strategy.ddCut || 0.2) : 0;
    const DD_RISK = PLUS ? (strategy.ddRisk || 0.025) : RISK_PCT;
    let coolUntil = -1, peakEq = 100;
    if (PLUS) coins = coins.map(cn => ({ sym: cn.sym, weekPrior: cn.weekPrior, ind: Object.assign({}, cn.ind, { wtrend: weeklyTrend(cn.ind, cn.weekPrior).trend }) }));
    const cost = strategy.cost;
    const allowShort = !!strategy.allow_short;
    const trail = strategy.exit === "trail";
    const exitOpp = !trail;
    const maxHold = trail ? P.maxHoldTrail : P.maxHoldOpp;

    const C = coins.map(cn => {
      const ind = cn.ind;
      const start = lowerBound(ind.t, startMs);
      const map = new Map();
      for (let i = start; i < ind.t.length; i++) map.set(ind.t[i], i);
      return { sym: cn.sym, ind, start, map, pos: null, pending: 0, pendingExit: false,
               lastClose: null, realized: 0, trades: [], skipped: 0, paths: [] };
    });
    const bySym = {};
    for (const c of C) bySym[c.sym] = c;
    const timesSet = new Set();
    for (const c of C) for (const t of c.map.keys()) timesSet.add(t);

    const mc = (manualCloses || []).filter(m => bySym[m.sym] && m.close_t >= startMs && m.price > 0)
      .slice().sort((a, b) => a.close_t - b.close_t || coins.findIndex(x => x.sym === a.sym) - coins.findIndex(x => x.sym === b.sym));
    const ov = (overrides || []).filter(m => bySym[m.sym] && m.set_t >= startMs).slice().sort((a, b) => a.set_t - b.set_t);
    const split = (mc.length > 0 || ov.length > 0) && barMs > 0;
    const events = [];
    for (const t of timesSet) {
      if (split) { events.push([t, 1, "open", t]); events.push([t + barMs, 0, "close", t]); }
      else events.push([t, 0, "bar", t]);
    }
    if (split) for (const m of mc) events.push([m.close_t, 2, "manual", m]);
    if (split) for (const m of ov) events.push([m.set_t, 2, "override", m]);
    events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

    let bal = 100;
    let burned = false;
    const curve = [];
    const contrib = [];
    const locked = () => C.reduce((a, c) => a + (c.pos ? c.pos.notional : 0), 0);
    const unreal = (pos, px) => closePnl(pos, px, cost);
    function equityAtOpen(T) {
      let eq = bal;
      for (const c of C) {
        if (!c.pos) continue;
        const i = c.map.get(T);
        const px = i !== undefined ? c.ind.o[i] : c.lastClose;
        eq += unreal(c.pos, px);
      }
      return eq;
    }
    function record(c, pos, px, i, T, reason) {
      const pnlPart = closePnl(pos, px, cost);
      bal += pnlPart;
      c.realized += pnlPart;
      const pnl = pnlPart + (pos.partialPnl || 0);
      pos.path.push({ t: T, stop: pos.stop, exit: true });
      c.paths.push({ dir: pos.dir, entry_t: pos.t, exit_t: T, entry: pos.entry, exit: px, path: pos.path, reason });
      if (PLUS && COOL_MS > 0 && !(pnl > 0)) coolUntil = Math.max(coolUntil, T + COOL_MS); // enfriamiento de toda la cuenta tras una pérdida
      c.trades.push({ sym: c.sym, dir: pos.dir, entry_i: pos.i, exit_i: i, entry_t: pos.t, exit_t: T,
        entry: pos.entry, exit: px, pnl, ret: pnl / pos.notional, reason, partial: false,
        notional: pos.notional, notional0: pos.units0 * pos.entry, balance: bal, riskUsd: pos.riskUsd,
        partial: !!pos.lockPartial, partialExit: pos.partialExit, partialPnl: pos.partialPnl || 0, lev: pos.levAtEntry, eqAtEntry: pos.eqAtEntry });
    }

    function phaseOpen(T) {
      for (const c of C) {
        const i = c.map.get(T);
        if (i === undefined) continue;
        const { o, atr } = c.ind;
        if (c.pendingExit && c.pos) {
          record(c, c.pos, o[i], i, T, "opposite_signal");
          c.pos = null;
        }
        c.pendingExit = false;
        const s = c.pending; c.pending = 0;
        if (s !== 0 && c.pos === null && (s === 1 || allowShort)) {
          const eq = equityAtOpen(T);
          const openCount = C.reduce((n, x) => n + (x.pos ? 1 : 0), 0);
          if (burned || eq <= 0) { burned = true; c.skipped++; continue; }
          if (openCount >= MAX_OPEN) { c.skipped++; continue; }
          if (eq < MIN_EQUITY_NEW) { c.skipped++; continue; }
          if (PLUS) {
            if (T < coolUntil) { c.skipped++; c.skipCool = (c.skipCool || 0) + 1; continue; }
            const wt = c.ind.wtrend[i > 0 ? i - 1 : 0];
            if ((s === 1 && wt !== 1) || (s === -1 && wt !== -1)) { c.skipped++; c.skipTrend = (c.skipTrend || 0) + 1; continue; }
          }
          const aPrev = i > 0 ? atr[i - 1] : 0;
          const a = aPrev > 0 ? aPrev : o[i] * 0.005;
          const stopDist = P.slMult * a / o[i]; // distancia al stop inicial, en fracción del precio
          let rp = RISK_PCT;
          if (PLUS && eq < peakEq * (1 - DD_CUT)) rp = DD_RISK;
          const notional = stopDist > 0 ? (rp * eq) / stopDist : 0;
          if (notional > 1e-9 && o[i] > 0) {
            c.pos = openPos(c.sym, s, o[i], aPrev, notional, cost, strategy, i, T);
            c.pos.eqAtEntry = eq; c.pos.levAtEntry = notional / eq;
            if (PLUS) c.pos.riskPctEntry = rp;
          } else c.skipped++;
        }
      }
    }

    function phaseManage(T) {
      for (const c of C) {
        const i = c.map.get(T);
        if (i === undefined) continue;
        const { o, h, l, c: cl, atr, sig } = c.ind;
        if (c.pos) {
          const pos = c.pos;
          const dr = pos.dir;
          const op = o[i], hi = h[i], lo = l[i];
          const adverse = dr === 1 ? lo : hi;
          const favor = dr === 1 ? hi : lo;
          let exited = false;
          pos.path.push({ t: T, stop: pos.stop });
          // 1) Stop primero (mínimo de la vela para long, máximo para short)
          if (pos.stop !== null && isFinite(pos.stop) && (adverse - pos.stop) * dr <= 0) {
            const stopOpen = (pos.userSl && pos.editBar === T && pos.editTime > T) ? pos.stop : op;
            const px = (stopOpen - pos.stop) * dr <= 0 ? stopOpen : pos.stop;
            const reason = pos.userSl && pos.stop_reason === "sl_manual" ? "sl_manual"
              : (pos.stop_reason === "breakeven" || pos.stop_reason === "lock_trail") ? pos.stop_reason
              : (trail && (pos.stop - pos.initStop) * dr > 1e-12 ? "trailing_stop" : "stop");
            record(c, pos, px, i, T, reason);
            c.pos = null; exited = true;
          }
          // 2) TP puesto por el usuario (la estrategia no tiene TP fijo)
          if (!exited && pos.userTp && pos.tp !== null && (favor - pos.tp) * dr >= 0) {
            const tpOpen = (pos.editBar === T && pos.editTime > T) ? pos.tp : op;
            const px = (tpOpen - pos.tp) * dr >= 0 ? tpOpen : pos.tp;
            record(c, pos, px, i, T, "tp_manual");
            c.pos = null; exited = true;
          }
          // 2b) Asegurar ganancias (b): al llegar a +2R vende la mitad al precio +2R (o a la apertura si abrió más allá)
          if (!exited && lockPartial && !pos.lockPartial) {
            const tgt = pos.entry + dr * 2 * pos.riskDist;
            if ((favor - tgt) * dr >= 0) {
              const px = (op - tgt) * dr >= 0 ? op : tgt;
              const half = pos.notional / 2;
              const pp = half * retOf(dr, pos.entry, px, cost);
              bal += pp; c.realized += pp;
              pos.partialPnl = (pos.partialPnl || 0) + pp;
              pos.notional = half; pos.units = pos.units / 2;
              pos.lockPartial = true; pos.partial = true; pos.partialExit = px;
            }
          }
          // 3) Trailing: se actualiza después de revisar el stop, con el máximo de esta vela
          if (!exited && trail) {
            if ((favor - pos.peak) * dr > 0) pos.peak = favor;
            const a = atr[i] > 0 ? atr[i] : cl[i] * 0.005;
            const ns = pos.peak - dr * P.trailMult * a;
            if (pos.baseStop === null || (ns - pos.baseStop) * dr > 0) { pos.baseStop = ns; pos.baseStopReason = "trailing_stop"; }
            if (!pos.userSl && (ns - pos.stop) * dr > 0) { pos.stop = ns; pos.stop_reason = "trailing_stop"; }
            else if (pos.userSl && pos.stop !== null && (ns - pos.stop) * dr > 0 && (pos.baseStop - pos.stop) * dr >= 0) {
              // el trailing de la estrategia ya superó el SL manual: lo sigue
              pos.stop = ns; pos.stop_reason = "trailing_stop"; pos.userSl = false;
            }
          }
          // 3b) Asegurar ganancias: al llegar a +1R (con el máximo/mínimo de esta vela) el stop pasa a breakeven;
          //     variante (c) en Futuros: además trailing 2 × ATR desde el mejor precio, nunca peor que breakeven.
          if (!exited && c.pos && lockBE) {
            if (lockTrail && !trail) {
              if ((favor - pos.peak) * dr > 0) pos.peak = favor;
            }
            if (!pos.armed && (favor - (pos.entry + dr * pos.riskDist)) * dr >= 0) pos.armed = true;
            if (pos.armed) {
              let ns = pos.be, why = "breakeven";
              if (lockTrail && !trail) {
                const a = atr[i] > 0 ? atr[i] : cl[i] * 0.005;
                const t2 = pos.peak - dr * 2 * a;
                if ((t2 - ns) * dr > 0) { ns = t2; why = "lock_trail"; }
              }
              if (pos.baseStop === null || (ns - pos.baseStop) * dr > 0) { pos.baseStop = ns; pos.baseStopReason = why; }
              if (!pos.userSl && (pos.stop === null || (ns - pos.stop) * dr > 0)) { pos.stop = ns; pos.stop_reason = why; }
            }
          }
          // 4) Tiempo máximo
          if (!exited && c.pos && maxHold > 0 && (i - pos.i + 1) >= maxHold) {
            record(c, pos, cl[i], i, T + (barMs || 0), "time_stop");
            c.pos = null;
          }
        }
        // Señal al cierre
        const s = sig[i];
        if (c.pos === null) {
          if (s === 1) c.pending = 1;
          else if (s === -1 && allowShort) c.pending = -1;
        } else if (exitOpp) {
          if (c.pos.dir === 1 && s === -1) { c.pendingExit = true; if (allowShort) c.pending = -1; }
          else if (c.pos.dir === -1 && s === 1) { c.pendingExit = true; c.pending = 1; }
        }
        c.lastClose = cl[i];
      }
    }

    function markCurve(T) {
      let eq = bal;
      const row = [];
      for (const c of C) {
        let x = c.realized;
        if (c.pos) { const u = unreal(c.pos, c.lastClose); eq += u; x += u; }
        row.push(x);
      }
      if (eq <= 0) burned = true;
      if (PLUS && eq > peakEq) peakEq = eq;
      curve.push({ time: T, equity: eq });
      contrib.push(row);
    }

    function applyManual(m) {
      const c = bySym[m.sym];
      if (!c.pos || c.pos.t !== m.entry_t) return;
      let i = c.pos.i;
      for (let k = c.start; k < c.ind.t.length; k++) { if (c.ind.t[k] <= m.close_t) i = k; else break; }
      record(c, c.pos, m.price, i, m.close_t, "manual");
      c.pos = null;
      c.pending = 0; c.pendingExit = false;
    }

    function applyOverride(m) {
      const c = bySym[m.sym];
      const pos = c.pos;
      if (!pos || pos.t !== m.entry_t) return;
      pos.userSl = false; pos.userTp = false;
      pos.stop = pos.baseStop; pos.stop_reason = pos.baseStopReason; pos.tp = null;
      if (!m.restore) {
        if (m.slEdited && m.sl > 0) { pos.userSl = true; pos.stop = m.sl; pos.stop_reason = "sl_manual"; }
        if (m.tpEdited && m.tp > 0) { pos.userTp = true; pos.tp = m.tp; }
      }
      pos.edited = pos.userSl || pos.userTp;
      const anchor = c.ind.t.length ? c.ind.t[c.ind.t.length - 1] : startMs;
      pos.editBar = anchor + Math.floor((m.set_t - anchor) / barMs) * barMs;
      pos.editTime = m.set_t;
    }

    for (const ev of events) {
      const T = ev[3];
      if (ev[2] === "bar") { phaseOpen(T); phaseManage(T); markCurve(T); }
      else if (ev[2] === "open") phaseOpen(T);
      else if (ev[2] === "close") { phaseManage(T); markCurve(T); }
      else if (ev[2] === "manual") applyManual(ev[3]);
      else if (ev[2] === "override") applyOverride(ev[3]);
    }

    const lastCurveT = curve.length ? curve[curve.length - 1].time : startMs;
    if (split && mc.some(m => m.close_t > lastCurveT)) {
      let eq = bal;
      const row = [];
      for (const c of C) {
        let x = c.realized;
        if (c.pos) { const u = unreal(c.pos, c.lastClose); eq += u; x += u; }
        row.push(x);
      }
      curve.push({ time: Math.max(...mc.map(m => m.close_t)), equity: eq });
      contrib.push(row);
    }

    let trades = 0, wins = 0, open = 0;
    const perCoin = {};
    for (const c of C) {
      const w = c.trades.filter(t => t.pnl > 0).length;
      trades += c.trades.length; wins += w;
      if (c.pos) open++;
      perCoin[c.sym] = { sym: c.sym, trades: c.trades, n: c.trades.length, wins: w,
        winPct: c.trades.length ? w / c.trades.length * 100 : 0,
        realized: c.realized, pnl: c.realized + (c.pos ? unreal(c.pos, c.lastClose) : 0),
        position: c.pos, pending: c.pending || (c.pendingExit ? 0 : 0), pendingExit: c.pendingExit,
        skipped: c.skipped, lastClose: c.lastClose, start: c.start, paths: c.paths };
    }
    const equity = curve.length ? curve[curve.length - 1].equity : 100;
    let plus = null;
    if (PLUS) {
      const reduced = equity < peakEq * (1 - DD_CUT);
      const lastT = C.reduce((m, c) => Math.max(m, c.ind.n ? c.ind.t[c.ind.n - 1] : m), startMs);
      const nextOpen = lastT + (barMs || 900000);
      const trend = {};
      for (const c of C) trend[c.sym] = c.ind.n ? c.ind.wtrend[c.ind.n - 1] : 0;
      plus = { riskPct: reduced ? DD_RISK : RISK_PCT, reduced, peakEq, ddFromPeak: peakEq > 0 ? (peakEq - equity) / peakEq : 0,
               coolUntil, cooling: nextOpen < coolUntil, nextOpen, trend,
               skippedCool: C.reduce((a, c) => a + (c.skipCool || 0), 0), skippedTrend: C.reduce((a, c) => a + (c.skipTrend || 0), 0) };
    }
    return { plus, burned: burned || equity <= 0, riskPct: RISK_PCT, lock: LOCK, balance: bal, equity, curve, contrib, syms: C.map(c => c.sym), trades, wins,
             winPct: trades ? wins / trades * 100 : 0, open, perCoin, allTrades: C.flatMap(c => c.trades) };
  }

  function levelInfo(pos, price) {
    if (price === null || price === undefined || !isFinite(price)) return null;
    const pct = (price - pos.entry) / pos.entry * pos.dir * 100;
    const usd = pos.notional * retOf(pos.dir, pos.entry, price, pos.cost || 0);
    // sin costos para mostrar el movimiento bruto en dólares
    const gross = pos.units * (price - pos.entry) * pos.dir;
    return { usd: gross, pct, net: usd };
  }
  function targetPrice(pos) { return pos && pos.tp !== null && pos.tp !== undefined ? pos.tp : null; }

  const api = { RISK_PCT, DEFAULT_SIZE, simulateShared, levelInfo, targetPrice, MAX_OPEN, weeklyTrend };
  root.BBShared = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
