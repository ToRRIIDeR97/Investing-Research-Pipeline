const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
const signed = (v: number, text: string) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${text}`;

/** A fraction as a signed percentage: 0.031 → +3.1%. */
export const change = (v: number | null | undefined, digits = 1) => (finite(v) ? signed(v, `${Math.abs(v * 100).toFixed(digits)}%`) : "—");
/** A fraction as a plain percentage. */
export const percent = (v: number | null | undefined, digits = 1) => (finite(v) ? `${v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(digits)}%` : "—");
export const number = (v: number | null | undefined, digits = 2) => (finite(v) ? v.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 }) : "—");
export const ratio = (v: number | null | undefined) => (finite(v) ? v.toFixed(2) : "—");
export const toneOf = (v: number | null | undefined) => (!finite(v) || v === 0 ? undefined : v > 0 ? "good" : "bad");
export const dayText = (day: string | null | undefined) => (day ? new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
