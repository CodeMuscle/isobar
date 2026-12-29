import { GOLD_SETUPS } from "./gold-setups";

/** The three gold playbook setups, in the order the user trades them. */
export const PLAYBOOK_NAMES = Object.values(GOLD_SETUPS).map((g) => g.name);

const ALL_TFS = "5M, 15M, 1H";
const INTRADAY = "5M, 15M";

/** What each scanner strategy looks for and the charts it runs on, shown under its name. */
export const SCANNER_PLANS: Record<string, string> = {
  "Candle Range Theory": `Sweep of a higher-timeframe candle's range · ${ALL_TFS}`,
  "Liquidity sweep + BOS": `Swing sweep, then a break of structure · ${ALL_TFS}`,
  "Fair value gap retest": `Retest of a fresh fair value gap · ${ALL_TFS}`,
  "Inverse FVG (IFVG)": `Broken gap retested from the other side · ${ALL_TFS}`,
  "Order block retest": `Retest of the candle before a break · ${ALL_TFS}`,
  "ICT Silver Bullet": `Fair value gap in the Silver Bullet hours · ${INTRADAY}`,
  "Judas swing": `False break of the Asian range at London open · ${INTRADAY}`,
  "Fibonacci OTE": `Pullback into the 62–79% zone · ${ALL_TFS}`,
  "London breakout": `Break of the Asian range at London open, with the daily trend (50-day EMA) · ${INTRADAY}`,
  "Opening range breakout": `Break of the New York 9:30–9:45 range · ${INTRADAY}`,
  "VWAP + EMA trend": `Pullback in an EMA 20/50 trend, with session VWAP · ${ALL_TFS}`,
  "Bollinger squeeze": `Bands squeezed tight, waiting for the break · alert only, never traded · ${ALL_TFS}`,
  "Bollinger squeeze breakout": `Close outside the bands after a squeeze · ${ALL_TFS}`,
  "RSI bullish divergence": `Lower low in price, higher low in RSI · alert only, never traded · ${ALL_TFS}`,
  "RSI bearish divergence": `Higher high in price, lower high in RSI · alert only, never traded · ${ALL_TFS}`,
};

/** The scanner's own strategies, in the order the scanner lists them. */
export const SCANNER_NAMES = Object.keys(SCANNER_PLANS);

/**
 * Scanner strategies that only raise a "watch" alert: no entry price, never active, so neither the runner nor a
 * backtest can trade them. The strategy review leaves them out rather than judging them on zero trades.
 */
export const ALERT_ONLY: ReadonlySet<string> = new Set([
  "Bollinger squeeze",
  "RSI bullish divergence",
  "RSI bearish divergence",
]);
