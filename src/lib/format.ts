export const formatNumber = (v: number, decimals = 2) =>
  v.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

export const signed = (v: number, decimals = 2, prefix = "") =>
  `${v >= 0 ? "+" : "−"}${prefix}${formatNumber(Math.abs(v), decimals)}`;
