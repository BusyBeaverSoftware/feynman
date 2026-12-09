// How Home and Settings show money, and when Home asks before spending it (DEC-11).
const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function formatUsd(usd: number): string {
  return USD.format(usd);
}

/** An estimate under a cent is not shown as free. */
export function formatEstimate(usd: number): string {
  return usd < 0.01 ? "< $0.01" : formatUsd(usd);
}

export function needsConfirm(estimate: number, threshold: number): boolean {
  return estimate > threshold;
}
