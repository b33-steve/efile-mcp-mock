/** Date helpers for extension due dates. Weekend rollover only; federal and DC holidays are NOT modeled. */
export const iso = (d: Date): string => d.toISOString().slice(0, 10);

/** Push a Saturday/Sunday to the following Monday. */
export function rollWeekend(d: Date): Date {
  const out = new Date(d);
  const dow = out.getUTCDay();
  if (dow === 6) out.setUTCDate(out.getUTCDate() + 2);
  if (dow === 0) out.setUTCDate(out.getUTCDate() + 1);
  return out;
}

/** The 15th of the month that is `months` after the month containing `base` (UTC). */
export function fifteenthAfter(base: Date, months: number): Date {
  return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + months, 15));
}

/** Last day of the month that is `months` after the month containing `base`. */
export function monthEndAfter(base: Date, months: number): Date {
  return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + months + 1, 0));
}
