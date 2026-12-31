// Estrategias walk-forward ganadoras por temporalidad y cuenta (de strategies.json)
(typeof window !== 'undefined' ? window : globalThis).RP_STRATEGIES = {
  "15m": {
    "MEXC_0": {
      id: "MEXC_0",
      name: "MEXC Spot 0%",
      shortName: "MEXC 0%",
      label: "tpsl noOppExit time32 sl2 tpNone",
      scenario: "Spot solo compra (long-only), MEXC 0% comisión",
      entry_timing: "realtime",
      allow_short: false,
      direction: "Solo Compra",
      fee_per_side: 0.0,
      position_size_pct: 100.0,
      engine_params: { kind: "tpsl", opp_exit: false, time_bars: 32, sl: 2, tp: null },
      rules_es: [
        "Señal en tiempo real (cruce de cierre sobre línea de tendencia)",
        "Solo compra (spot), cada operación usa 25% de la cuenta, máximo 4 operaciones abiertas a la vez, 0% comisión",
        "Stop Loss inicial: 2 × ATR(14) debajo de la entrada",
        "Cierre por tiempo: 32 velas (8 horas) si sigue abierta",
        "Ignora señales opuestas mientras hay posición abierta",
        "Take Profit automático: 1.5 × la distancia del Stop Loss inicial (3 × ATR(14) al entrar); se puede editar"
      ]
    },
    "Binance_0.1": {
      id: "Binance_0.1",
      name: "Binance Spot 0.1%",
      shortName: "Binance 0.1%",
      label: "meme",
      scenario: "Spot solo compra (long-only), Binance 0.1% por lado",
      entry_timing: "confirmed",
      allow_short: false,
      direction: "Solo Compra",
      fee_per_side: 0.001,
      position_size_pct: 10.0,
      engine_params: { kind: "meme", max_bars: 24, stale_bars: 2 },
      rules_es: [
        "Señal confirmada (etiqueta B confirmada 14 velas después)",
        "Solo compra (spot), cada operación usa 25% de la cuenta, máximo 4 operaciones abiertas a la vez, 0.1% comisión/lado",
        "Reglas Memecoin: Stop -8%, Breakeven en +10%",
        "Venta parcial de 50% en +15% y trailing stop del 8% desde el pico",
        "Cierre sin avance tras 2 velas (30 min) si no está en ganancia; máximo 24 velas (6 h)",
        "Cierra al siguiente open si aparece señal opuesta",
        "Take Profit automático final: +27% para cerrar el resto (se conserva la venta de 50% en +15% y el trailing stop); se puede editar"
      ]
    },
    "Futures_0.05": {
      id: "Futures_0.05",
      name: "Futuros 1x 0.05%",
      shortName: "Futuros 0.05%",
      label: "tpsl noOppExit time96 sl2 tpNone",
      scenario: "Futuros 1x largo + corto, 0.05% por lado (sin funding)",
      entry_timing: "realtime",
      allow_short: true,
      direction: "Long + Short",
      fee_per_side: 0.0005,
      position_size_pct: 100.0,
      engine_params: { kind: "tpsl", opp_exit: false, time_bars: 96, sl: 2, tp: null },
      rules_es: [
        "Señal en tiempo real (cruce de cierre vs línea de tendencia)",
        "Futuros 1x Long y Short, cada operación usa 25% de la cuenta, máximo 4 operaciones abiertas a la vez, 0.05% comisión/lado",
        "Stop Loss inicial: 2 × ATR(14) desde la entrada",
        "Cierre por tiempo: 96 velas (24 horas) si sigue abierta",
        "Ignora señales opuestas mientras hay posición abierta",
        "Take Profit automático: 1.5 × la distancia del Stop Loss inicial (3 × ATR(14) al entrar); se puede editar"
      ]
    }
  },
  "1h": {
    "MEXC_0": {
      id: "MEXC_0",
      name: "MEXC Spot 0%",
      shortName: "MEXC 0%",
      label: "tpsl time168 sl3 tpNone",
      scenario: "Spot solo compra (long-only), MEXC 0% comisión",
      entry_timing: "realtime",
      allow_short: false,
      direction: "Solo Compra",
      fee_per_side: 0.0,
      position_size_pct: 100.0,
      engine_params: { kind: "tpsl", opp_exit: true, time_bars: 168, sl: 3, tp: null },
      rules_es: [
        "Señal en tiempo real (cruce de cierre sobre línea de tendencia)",
        "Solo compra (spot), cada operación usa 25% de la cuenta, máximo 4 operaciones abiertas a la vez, 0% comisión",
        "Stop Loss inicial: 3 × ATR(14) debajo de la entrada",
        "Cierra en señal opuesta o por tiempo a las 168 velas (7 días)",
        "Take Profit automático: 1.5 × la distancia del Stop Loss inicial (4.5 × ATR(14) al entrar); se puede editar"
      ]
    },
    "Binance_0.1": {
      id: "Binance_0.1",
      name: "Binance Spot 0.1%",
      shortName: "Binance 0.1%",
      label: "opposite time168",
      scenario: "Spot solo compra (long-only), Binance 0.1% por lado",
      entry_timing: "confirmed",
      allow_short: false,
      direction: "Solo Compra",
      fee_per_side: 0.001,
      position_size_pct: 100.0,
      engine_params: { kind: "opposite", opp_exit: true, time_bars: 168 },
      rules_es: [
        "Señal confirmada (etiqueta B confirmada 14 velas después)",
        "Solo compra (spot), cada operación usa 25% de la cuenta, máximo 4 operaciones abiertas a la vez, 0.1% comisión/lado",
        "Sin stop fijo: sale en señal opuesta o por tiempo a las 168 velas (7 días)",
        "Take Profit automático: 2 × ATR(14) al entrar (no hay stop fijo); se puede editar"
      ]
    },
    "Futures_0.05": {
      id: "Futures_0.05",
      name: "Futuros 1x 0.05%",
      shortName: "Futuros 0.05%",
      label: "tpsl time168 sl3 tpNone",
      scenario: "Futuros 1x largo + corto, 0.05% por lado (sin funding)",
      entry_timing: "realtime",
      allow_short: true,
      direction: "Long + Short",
      fee_per_side: 0.0005,
      position_size_pct: 100.0,
      engine_params: { kind: "tpsl", opp_exit: true, time_bars: 168, sl: 3, tp: null },
      rules_es: [
        "Señal en tiempo real (cruce de cierre vs línea de tendencia)",
        "Futuros 1x Long y Short, cada operación usa 25% de la cuenta, máximo 4 operaciones abiertas a la vez, 0.05% comisión/lado",
        "Stop Loss inicial: 3 × ATR(14) desde la entrada",
        "Cierra y revierte en señal opuesta; cierre por tiempo a 168 velas (7 días)",
        "Take Profit automático: 1.5 × la distancia del Stop Loss inicial (4.5 × ATR(14) al entrar); se puede editar"
      ]
    }
  },
  "1D": {
    "MEXC_0": {
      id: "MEXC_0",
      name: "MEXC Spot 0%",
      shortName: "MEXC 0%",
      label: "be sl1 tpNone be0.5",
      scenario: "Spot solo compra (long-only), MEXC 0% comisión",
      entry_timing: "realtime",
      allow_short: false,
      direction: "Solo Compra",
      fee_per_side: 0.0,
      position_size_pct: 100.0,
      engine_params: { kind: "be", opp_exit: true, time_bars: null, sl: 1, be_trig: 0.5, tp: null },
      rules_es: [
        "Señal en tiempo real (cruce de cierre sobre línea de tendencia)",
        "Solo compra (spot), cada operación usa 25% de la cuenta, máximo 4 operaciones abiertas a la vez, 0% comisión",
        "Stop Loss inicial: 1 × ATR(14); sube a Breakeven al avanzar +0.5 × ATR",
        "Cierra en señal opuesta; sin límite de tiempo",
        "Take Profit automático: 1.5 × la distancia del Stop Loss inicial (1.5 × ATR(14) al entrar); se puede editar"
      ]
    },
    "Binance_0.1": {
      id: "Binance_0.1",
      name: "Binance Spot 0.1%",
      shortName: "Binance 0.1%",
      label: "be sl1 tpNone be0.5",
      scenario: "Spot solo compra (long-only), Binance 0.1% por lado",
      entry_timing: "realtime",
      allow_short: false,
      direction: "Solo Compra",
      fee_per_side: 0.001,
      position_size_pct: 100.0,
      engine_params: { kind: "be", opp_exit: true, time_bars: null, sl: 1, be_trig: 0.5, tp: null },
      rules_es: [
        "Señal en tiempo real (cruce de cierre sobre línea de tendencia)",
        "Solo compra (spot), cada operación usa 25% de la cuenta, máximo 4 operaciones abiertas a la vez, 0.1% comisión/lado",
        "Stop Loss inicial: 1 × ATR(14); sube a Breakeven al avanzar +0.5 × ATR",
        "Cierra en señal opuesta; sin límite de tiempo",
        "Take Profit automático: 1.5 × la distancia del Stop Loss inicial (1.5 × ATR(14) al entrar); se puede editar"
      ]
    },
    "Futures_0.05": {
      id: "Futures_0.05",
      name: "Futuros 1x 0.05%",
      shortName: "Futuros 0.05%",
      label: "tpsl sl1 tpNone",
      scenario: "Futuros 1x largo + corto, 0.05% por lado (sin funding)",
      entry_timing: "realtime",
      allow_short: true,
      direction: "Long + Short",
      fee_per_side: 0.0005,
      position_size_pct: 100.0,
      engine_params: { kind: "tpsl", opp_exit: true, time_bars: null, sl: 1, tp: null },
      rules_es: [
        "Señal en tiempo real (cruce de cierre vs línea de tendencia)",
        "Futuros 1x Long y Short, cada operación usa 25% de la cuenta, máximo 4 operaciones abiertas a la vez, 0.05% comisión/lado",
        "Stop Loss inicial: 1 × ATR(14) desde la entrada",
        "Cierra y revierte en señal opuesta; sin límite de tiempo",
        "Take Profit automático: 1.5 × la distancia del Stop Loss inicial (1.5 × ATR(14) al entrar); se puede editar"
      ]
    }
  }
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).RP_STRATEGIES;
}
