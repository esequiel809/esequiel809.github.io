// BOLLINGER PRO · cuentas y reglas (investigación scalp15, estrategia ganadora 15m).
(function (root) {
  const S = {
    "15m": {
      "MEXC_0": {
        id: "MEXC_0", size_fraction: 0.48, entry_timing: "confirmed",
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
          "No tiene take profit fijo: la ganancia se asegura con el trailing stop que va subiendo.",
          "Conservador: en cada vela primero se revisa si tocó el stop (con el mínimo de la vela).",
          "Modo agresivo: cada operación usa 48% de la cuenta compartida, máximo 4 abiertas a la vez (hasta 192% de la cuenta: apalancamiento 1.92x en papel).",
          "Ojo: en MEXC Spot real no se puede usar apalancamiento; el 1.92x solo existe en esta prueba de papel."
        ]
      },
      "Futures_0.05": {
        id: "Futures_0.05", size_fraction: 0.25, entry_timing: "confirmed",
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
          "Stop Loss fijo: 3 × ATR(14) desde la entrada (no es trailing).",
          "Cierra (y da la vuelta) cuando aparece la señal contraria, en la apertura siguiente.",
          "Si pasan 40 horas (160 velas), cierra sola al cierre de esa vela.",
          "Cada operación usa 25% de la cuenta compartida, máximo 4 abiertas a la vez (sin apalancamiento, 1x). Se queda en 25% porque con más tamaño su caída máxima pasa del 20% permitido."
        ]
      }
    }
  };
  root.BB_STRATEGIES = S;
  if (typeof module !== "undefined" && module.exports) module.exports = S;
})(typeof window !== "undefined" ? window : globalThis);
