// BOLLINGER PRO · cuentas y reglas (investigación scalp15, estrategia ganadora 15m).
(function (root) {
  const S = {
    "15m": {
      "MEXC_0": {
        id: "MEXC_0", lock: "partial", size_fraction: 0.48, entry_timing: "confirmed",
        name: "MEXC Spot 0%", label: "Bollinger breakout · trailing 3 ATR",
        shortName: "MEXC 0%",
        scenario: "Spot solo compra (long) · comisión 0% + 0.02% deslizamiento por lado",
        allow_short: false,
        direction: "Solo compra (long)",
        fee_per_side: 0.0,
        slippage_per_side: 0.0002,
        cost: 0.0002,
        exit: "trail",
        rules_es: [
          "Compra cuando la vela de 15m cierra cruzando por encima de la banda superior de Bollinger (20, 2.0).",
          "Además el volumen debe ser mayor a 1.3 veces su promedio de 20 velas.",
          "Además el cierre debe estar por encima de la EMA 800 (tendencia grande).",
          "Además el ADX(14) debe estar arriba de 25 (tendencia con fuerza).",
          "Además el ATR(14) debe ser al menos 0.35% del precio (movimiento suficiente).",
          "La compra se hace sola en la apertura de la vela siguiente.",
          "Stop inicial: 3 × ATR(14) debajo de la entrada. Luego es un trailing stop: sigue al precio 3 × ATR por debajo del máximo y solo sube, nunca baja.",
          "Si pasan 48 horas (192 velas) sin tocar el stop, cierra sola al cierre de esa vela.",
          "Asegurar ganancias: cuando el precio llega a +1R (R = distancia al stop inicial), el stop sube a breakeven (entrada + costos), así la operación ya no puede perder.",
          "Cuando llega a +2R, vende la mitad y asegura esa ganancia; la otra mitad sigue con el trailing 3 × ATR, con el stop nunca por debajo de breakeven.",
          "Conservador: en cada vela primero se revisa si tocó el stop (con el mínimo de la vela).",
          "Riesgo por operación: 5% de la cuenta actual. El tamaño = 5% de la cuenta ÷ distancia al stop inicial (3 × ATR), así que si toca el stop inicial se pierde cerca del 5%.",
          "Máximo 4 operaciones abiertas a la vez. El tamaño puede ser mayor que la cuenta (apalancamiento en papel); en MEXC Spot real no se puede.",
          "Si la cuenta baja de $5 no abre operaciones nuevas; si llega a $0 o menos, la cuenta queda quemada."
        ]
      },
      "Futures_0.05": {
        id: "Futures_0.05", lock: "trail", size_fraction: 0.25, entry_timing: "confirmed",
        name: "Futuros 1x 0.05%", label: "Bollinger breakout · señal contraria / SL 3 ATR",
        shortName: "Futuros 0.05%",
        scenario: "Futuros 1x largo + corto · comisión 0.05% + 0.02% deslizamiento por lado (sin funding)",
        allow_short: true,
        direction: "Long + Short",
        fee_per_side: 0.0005,
        slippage_per_side: 0.0002,
        cost: 0.0007,
        exit: "opp",
        rules_es: [
          "Variante #2 de la investigación: mismos filtros de entrada, pero en futuros largo y corto.",
          "Long: cierre cruza por encima de la banda superior de Bollinger, volumen > 1.3× promedio, cierre > EMA 800, ADX > 25 y ATR ≥ 0.35%.",
          "Short: cierre cruza por debajo de la banda inferior de Bollinger, volumen > 1.3× promedio, cierre < EMA 800, ADX > 25 y ATR ≥ 0.35%.",
          "Entra sola en la apertura de la vela siguiente.",
          "Stop Loss inicial: 3 × ATR(14) desde la entrada.",
          "Asegurar ganancias: cuando el precio llega a +1R a favor (R = distancia al stop inicial), el stop pasa a breakeven (entrada + costos) y desde ahí sigue al precio a 2 × ATR, sin retroceder. Así la operación ya no puede perder y la ganancia se va asegurando.",
          "Cierra (y da la vuelta) cuando aparece la señal contraria, en la apertura siguiente.",
          "Si pasan 40 horas (160 velas), cierra sola al cierre de esa vela.",
          "Riesgo por operación: 5% de la cuenta actual. El tamaño = 5% de la cuenta ÷ distancia al stop inicial (3 × ATR), así que si toca el stop inicial se pierde cerca del 5%.",
          "Máximo 4 operaciones abiertas a la vez. El tamaño puede ser mayor que la cuenta (apalancamiento en papel).",
          "Si la cuenta baja de $5 no abre operaciones nuevas; si llega a $0 o menos, la cuenta queda quemada."
        ]
      },
      "Futures_ProPlus": {
        id: "Futures_ProPlus", proPlus: true, coolHours: 12, ddCut: 0.2, ddRisk: 0.025, lock: "trail", size_fraction: 0.25, entry_timing: "confirmed",
        name: "Futuros Pro+ (libros)", label: "Bollinger breakout · señal contraria / SL 3 ATR",
        shortName: "Futuros Pro+",
        scenario: "Futuros 1x largo + corto · comisión 0.05% + 0.02% deslizamiento por lado (sin funding) · 3 reglas de los libros",
        allow_short: true,
        direction: "Long + Short",
        fee_per_side: 0.0005,
        slippage_per_side: 0.0002,
        cost: 0.0007,
        exit: "opp",
        rules_es: [
          "Igual que Futuros 0.05%, con 3 reglas de los libros para perder menos.",
          "Regla extra 1 (disciplina): después de una operación perdedora, la cuenta entera espera 12 horas antes de abrir otra.",
          "Regla extra 2 (tendencia semanal): solo compra (long) si la última semana terminada cerró por encima de su promedio de 10 semanas; solo vende en corto si cerró por debajo.",
          "Regla extra 3 (proteger la cuenta): si la cuenta cae 20% desde su máximo, las operaciones nuevas arriesgan 2.5% en vez de 5%, hasta que se recupere (vuelva a menos de 20% del máximo).",

          "Long: cierre cruza por encima de la banda superior de Bollinger, volumen > 1.3× promedio, cierre > EMA 800, ADX > 25 y ATR ≥ 0.35%.",
          "Short: cierre cruza por debajo de la banda inferior de Bollinger, volumen > 1.3× promedio, cierre < EMA 800, ADX > 25 y ATR ≥ 0.35%.",
          "Entra sola en la apertura de la vela siguiente.",
          "Stop Loss inicial: 3 × ATR(14) desde la entrada.",
          "Asegurar ganancias: cuando el precio llega a +1R a favor (R = distancia al stop inicial), el stop pasa a breakeven (entrada + costos) y desde ahí sigue al precio a 2 × ATR, sin retroceder. Así la operación ya no puede perder y la ganancia se va asegurando.",
          "Cierra (y da la vuelta) cuando aparece la señal contraria, en la apertura siguiente.",
          "Si pasan 40 horas (160 velas), cierra sola al cierre de esa vela.",
          "Riesgo por operación: 5% de la cuenta actual. El tamaño = 5% de la cuenta ÷ distancia al stop inicial (3 × ATR), así que si toca el stop inicial se pierde cerca del 5%.",
          "Máximo 4 operaciones abiertas a la vez. El tamaño puede ser mayor que la cuenta (apalancamiento en papel).",
          "Si la cuenta baja de $5 no abre operaciones nuevas; si llega a $0 o menos, la cuenta queda quemada."
        ]
      }
    }
  };
  root.BB_STRATEGIES = S;
  if (typeof module !== "undefined" && module.exports) module.exports = S;
})(typeof window !== "undefined" ? window : globalThis);
