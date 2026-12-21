export const formatNumber = (v: number, decimals = 2) =>
  v.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

/** A number with its sign; one that rounds to zero gets none. */
export const signed = (v: number, decimals = 2, prefix = "") => {
  const body = formatNumber(Math.abs(v), decimals);
  return `${/[1-9]/.test(body) ? (v > 0 ? "+" : "−") : ""}${prefix}${body}`;
};
