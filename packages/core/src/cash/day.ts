/** Business days (URS §12, FR-CSH-10, -12, NFR-09): a day ends only at the Z report. */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseIso(date: string): Date {
  const m = ISO_DATE.exec(date);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!d || d.toISOString().slice(0, 10) !== date) throw new RangeError(`Not a date: ${date}`);
  return d;
}

/** The calendar date (YYYY-MM-DD) at `now` in the outlet's time zone. */
export function localDate(now: Date, timeZone = "Asia/Colombo"): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * The date of a new business day: today, or the day after the last closed
 * day if that is later (a second day started after a Z on the same date).
 */
export function nextBusinessDate(today: string, lastClosed: string | null): string {
  const t = parseIso(today);
  if (lastClosed === null) return today;
  const after = parseIso(lastClosed);
  after.setUTCDate(after.getUTCDate() + 1);
  return (after > t ? after : t).toISOString().slice(0, 10);
}
