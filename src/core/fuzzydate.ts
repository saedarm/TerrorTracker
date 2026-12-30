/**
 * A date known only as precisely as its source states it: "2006", "2006-02", "2006-02-14".
 * The timeline places it at `earliest`; the display shows only what is actually known.
 */
export type Precision = "year" | "month" | "day";

export interface FuzzyDate {
  iso: string;
  precision: Precision;
  /** Milliseconds UTC of the first instant the date could mean. */
  earliest: number;
  /** Milliseconds UTC of the last instant it could mean. */
  latest: number;
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function parseFuzzyDate(iso: string): FuzzyDate | null {
  const text = iso.trim();
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(text);
  if (!m) return null;

  const year = Number(m[1]);
  const month = m[2] ? Number(m[2]) : 1;
  const day = m[3] ? Number(m[3]) : 1;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const earliest = Date.UTC(year, month - 1, day);
  const asDate = new Date(earliest);
  if (asDate.getUTCMonth() !== month - 1 || asDate.getUTCDate() !== day) return null;

  const precision: Precision = m[3] ? "day" : m[2] ? "month" : "year";
  const latest =
    precision === "day"
      ? earliest
      : precision === "month"
        ? Date.UTC(year, month, 1) - 1
        : Date.UTC(year + 1, 0, 1) - 1;

  return { iso: text, precision, earliest, latest };
}

export function fuzzy(iso: string): FuzzyDate {
  const parsed = parseFuzzyDate(iso);
  if (!parsed) throw new Error(`"${iso}" is not a date in the form yyyy, yyyy-MM or yyyy-MM-dd`);
  return parsed;
}

/** Shows the precision the source had: "2006", "February 2006", "14 February 2006". */
export function formatFuzzy(d: FuzzyDate): string {
  const date = new Date(d.earliest);
  if (d.precision === "year") return String(date.getUTCFullYear());
  const month = MONTHS[date.getUTCMonth()] ?? "";
  if (d.precision === "month") return `${month} ${date.getUTCFullYear()}`;
  return `${date.getUTCDate()} ${month} ${date.getUTCFullYear()}`;
}

export function formatDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export const DAY = 86_400_000;

export function toDayIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
