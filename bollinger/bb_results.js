// BOLLINGER PRO · resultados en node.
// 1) Cuenta compartida de $100 prueba en vivo desde 2027-01-01 10:00 AST (riesgo 5% de la cuenta por operación, asegurar ganancias, máx. 4 abiertas). --weeks agrega el resultado por semana desde ese inicio, velas de 15m cerradas de Binance.
// 2) Prueba de diciembre 2026 con la cuenta compartida de la app (y, como referencia, el modelo de la investigación ($100 repartidos en partes iguales entre las monedas de la app).
// Incluye la cuenta Futuros Pro+ (libros).
// Uso: node bb_results.js [--research-data]   (--research-data usa los datos guardados de la investigación en vez de Binance)
const E = require("./engine.js");
const SH = require("./shared.js");
const S = require("./strategies.js")["15m"];
const fs = require("fs");
// Las monedas se leen de la app para mantener la misma lista.
const APP_DIR = __dirname;
const COINS = JSON.parse(fs.readFileSync(APP_DIR + "/app.js", "utf8").match(/const COINS\s*=\s*(\[[^\]]*\]);/)[1]);
const START = Date.UTC(2027, 0, 1, 14, 0, 0); // prueba en vivo desde 1 ene 2027 10:00 AST
const HIST = Date.UTC(2026, 9, 1, 0, 0, 0); // igual que la app (1 oct 2026)
const MS = 15 * 60 * 1000;
const useResearch = process.argv.includes("--research-data");

async function get(path) {
  for (const host of ["https://api.binance.com", "https://data-api.binance.vision"]) {
    try { const r = await fetch(host + path); if (r.ok) return await r.json(); } catch (e) {}
  }
  throw new Error("fetch failed " + path);
}
async function kl(sym) {
  if (useResearch) {
    return fs.readFileSync("/workspace/bb-app-dev/" + sym + "USDT.csv", "utf8").trim().split("\n").map(l => {
      const r = l.split(",").map(Number); return { time: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] };
    }).filter(b => b.time >= HIST);
  }
  const out = [];
  let s = HIST;
  const now = Date.now();
  while (s < now) {
    const j = await get("/api/v3/klines?symbol=" + sym + "USDT&interval=15m&startTime=" + s + "&limit=1000");
    if (!j.length) break;
    for (const k of j) if (k[6] < now) out.push({ time: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] });
    s = j[j.length - 1][0] + MS;
    if (j.length < 1000) break;
  }
  return out;
}
const ast = ms => new Date(ms - 4 * 3600e3).toISOString().slice(0, 16).replace("T", " ") + " AST";

(async () => {
  const data = [];
  for (const c of COINS) { const bars = await kl(c); data.push({ sym: c, ind: E.computeIndicators(bars), bars }); }
  // Futuros Pro+: velas semanales de Binance (desde jul 2025) para la tendencia semanal, igual que la app.
  for (const d of data) {
    try { const j = await get("/api/v3/klines?symbol=" + d.sym + "USDT&interval=1w&startTime=" + Date.UTC(2025, 6, 1) + "&limit=200"); d.weekPrior = j.map(r => [Number(r[0]), parseFloat(r[4])]); } catch (e) { d.weekPrior = undefined; }
  }
  const ACCS = ["MEXC_0", "Futures_0.05", "Futures_ProPlus"];
  const last = data[0].bars[data[0].bars.length - 1];
  console.log("Datos: " + (useResearch ? "investigación (hasta 31 dic)" : "Binance en vivo") + " · " + data[0].bars.length + " velas por moneda · " + COINS.length + " monedas · última vela cerrada abre " + ast(last.time));
  console.log("\n== Cuenta compartida $100 desde " + ast(START) + " · prueba en vivo desde 1 ene 2027 10:00 AST · $100 · riesgo 5% de la cuenta · asegurar ganancias · máx. 4 abiertas ==");
  for (const acc of ACCS) {
    const r = SH.simulateShared(data, S[acc], START, [], MS, []);
    console.log("\n" + acc + (r.burned ? " · CUENTA QUEMADA" : "") + ": balance $" + r.equity.toFixed(2) + " (" + (r.equity - 100 >= 0 ? "+" : "-") + "$" + Math.abs(r.equity - 100).toFixed(2) + ")" +
      " · trades cerrados " + r.trades + " · ganados " + r.wins + " · abiertas " + r.open + " · realizado $" + r.balance.toFixed(2));
    for (const t of r.allTrades.slice().sort((a, b) => a.exit_t - b.exit_t)) {
      console.log("   cerrada " + t.sym + " " + (t.dir === 1 ? "LONG" : "SHORT") + " $" + t.notional.toFixed(2) + " " + ast(t.entry_t) + " -> " + ast(t.exit_t) +
        " entrada " + t.entry + " salida " + t.exit + " P&L " + (t.pnl >= 0 ? "+" : "-") + "$" + Math.abs(t.pnl).toFixed(2) + " (" + t.reason + ")");
    }
    for (const c of COINS) {
      const p = r.perCoin[c].position;
      if (p) console.log("   abierta " + c + " " + (p.dir === 1 ? "LONG" : "SHORT") + " $" + p.notional.toFixed(2) + " riesgo $" + (p.riskUsd || 0).toFixed(2) + " apalancamiento " + (p.levAtEntry || 0).toFixed(2) + "x desde " + ast(p.t) + " entrada " + p.entry +
        " stop " + Number(p.stop.toPrecision(6)) + " último cierre " + r.perCoin[c].lastClose + (p.armed ? " · ganancia asegurada" + (p.lockPartial ? " (mitad vendida)" : "") : " · stop inicial"));
      if (r.perCoin[c].pending) console.log("   pendiente " + c + " señal " + r.perCoin[c].pending + " para la próxima apertura");
    }
    console.log("   por moneda: " + COINS.map(c => c + " " + r.perCoin[c].pnl.toFixed(2) + "/" + r.perCoin[c].n).join(" | "));
    if (r.plus) console.log("   Pro+: riesgo ahora " + (r.plus.riskPct * 100) + "% · máximo $" + r.plus.peakEq.toFixed(2) + " · caída desde máximo " + (r.plus.ddFromPeak * 100).toFixed(1) + "% · " + (r.plus.cooling ? "EN PAUSA hasta " + ast(r.plus.coolUntil) : "sin pausa") +
      " · tendencia semanal: " + COINS.map(c => c + (r.plus.trend[c] === 1 ? "↑" : r.plus.trend[c] === -1 ? "↓" : "?")).join(" "));
  }
  console.log("\n== Resultado por semana desde " + ast(START) + " (semanas de 7 días, cuenta continua desde $100) ==");
  {
    const WEEK = 7 * 864e5;
    const lastT = Math.max(...data.map(d => d.bars[d.bars.length - 1].time)) + MS;
    for (const acc of ["Futures_0.05", "MEXC_0", "Futures_ProPlus"]) {
      const full = SH.simulateShared(data, S[acc], START, [], MS, []);
      console.log("\n" + acc + ": balance actual $" + full.equity.toFixed(2) + (full.burned ? " · CUENTA QUEMADA" : ""));
      console.log("   semana | desde -> hasta | inicio | fin | cambio | % | trades cerrados | ganados | caída máx. semana | semana nueva desde $100");
      let prev = 100;
      for (let w = 0; START + w * WEEK < lastT; w++) {
        const a = START + w * WEEK, b = a + WEEK;
        const pts = full.curve.filter(p => p.time >= a && p.time < b);
        if (!pts.length) continue;
        const end = pts[pts.length - 1].equity;
        let pk = prev, dd = 0;
        for (const p of [{ equity: prev }, ...pts]) { if (p.equity > pk) pk = p.equity; const d = (pk - p.equity) / pk * 100; if (d > dd) dd = d; }
        const closed = full.allTrades.filter(t => t.exit_t >= a && t.exit_t < b);
        const fr = SH.simulateShared(data, S[acc], a, [], MS, [], { endMs: b });
        const partial = b > lastT ? " (en curso)" : "";
        console.log("   " + (w + 1) + partial + " | " + ast(a) + " -> " + ast(b) + " | $" + prev.toFixed(2) + " | $" + end.toFixed(2) + " | " + (end - prev >= 0 ? "+" : "-") + "$" + Math.abs(end - prev).toFixed(2) +
          " | " + ((end / prev - 1) * 100).toFixed(2) + "% | " + closed.length + " | " + closed.filter(t => t.pnl > 0).length + " | " + dd.toFixed(2) + "% | $" + fr.equity.toFixed(2));
        prev = end;
      }
    }
  }
  console.log("\n== Prueba de diciembre 2026 (cuenta compartida de la app, $100, máx. 4 abiertas) ==");
  for (const acc of ACCS) {
    const r = SH.simulateShared(data, S[acc], Date.UTC(2026, 11, 1), [], MS, [], { endMs: Date.UTC(2027, 0, 1) });
    let pk = -Infinity, dd = 0;
    for (const p of r.curve) { if (p.equity > pk) pk = p.equity; const d = (pk - p.equity) / pk * 100; if (d > dd) dd = d; }
    console.log(acc + " (riesgo 5% + asegurar ganancias)" + (r.burned ? " · CUENTA QUEMADA" : "") + ": $100 -> $" + r.equity.toFixed(2) + " · trades " + r.trades + " · win rate " + r.winPct.toFixed(1) + "% · caída máx. " + dd.toFixed(2) + "%");
  }
  console.log("\n== Prueba de diciembre 2026 (modelo investigación: $100 / " + COINS.length + " monedas) ==");
  for (const acc of ["MEXC_0", "Futures_0.05"]) {
    const r = E.researchPortfolio(data, S[acc], Date.UTC(2026, 11, 1), Date.UTC(2027, 0, 1));
    console.log(acc + ": $100 -> $" + r.final.toFixed(2) + " · trades " + r.trades + " · win rate " + r.winPct.toFixed(1) + "% · caída máx. " + r.maxDd.toFixed(2) + "% · monedas en ganancia " + r.posCoins + "/" + COINS.length);
    console.log("   " + r.per.map(p => p.sym + " $" + p.final.toFixed(3) + "/" + p.trades).join(" | "));
  }
  console.log("\n== Verificación histórica Futuros Pro+ (datos de la investigación desde 1 nov 2025, cuenta desde $100 al inicio de cada periodo) ==");
  {
    const A = (y, m, d) => Date.UTC(y, m, d, 4);
    const full = JSON.parse(fs.readFileSync("/workspace/strategy-lab/bb-improve/data_full.json", "utf8"));
    const fd = COINS.map(c => ({ sym: c, ind: E.computeIndicators(full[c]) }));
    for (const [name, s0, e0, ref] of [["Ene–oct 2026", A(2026, 0, 1), A(2026, 10, 1), 115.45], ["Nov–dic 2026 (hasta 31 dic 00:00 AST)", A(2026, 10, 1), A(2026, 11, 31), 262.21], ["Diciembre 2026 (hasta 31 dic 00:00 AST)", A(2026, 11, 1), A(2026, 11, 31), 278.47]]) {
      const r = SH.simulateShared(fd, S.Futures_ProPlus, s0, [], MS, [], { endMs: e0 });
      console.log("   " + name + ": Futuros Pro+ $100 -> $" + r.equity.toFixed(2) + " · trades " + r.trades + " · investigación $" + ref.toFixed(2));
    }
    for (const acc of ["Futures_0.05", "MEXC_0"]) {
      const r = SH.simulateShared(fd, S[acc], A(2026, 10, 1), [], MS, [], { endMs: A(2026, 11, 31) });
      console.log("   Nov–dic 2026: " + acc + " $100 -> $" + r.equity.toFixed(2));
    }
  }
  console.log("Investigación (referencia): MEXC $101.30, 101 trades, 44.6%, DD 1.70%, 8/12 · Futuros #2 $100.88, 179 trades, 29.6%, DD 14.26%");
})().catch(e => { console.error(e); process.exit(1); });
