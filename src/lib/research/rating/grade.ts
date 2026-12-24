export type Grade = "A+" | "A" | "A-" | "B+" | "B" | "B-" | "C+" | "C" | "C-" | "D" | "F";

export const GRADE_BANDS: ReadonlyArray<{ grade: Grade; below: number | null; label: string }> = [
  { grade: "A+", below: -0.4, label: "Deep discount" },
  { grade: "A", below: -0.25, label: "Significant discount" },
  { grade: "A-", below: -0.15, label: "Moderate discount" },
  { grade: "B+", below: -0.08, label: "Slight discount" },
  { grade: "B", below: -0.03, label: "Marginal discount" },
  { grade: "B-", below: 0.03, label: "Fair value" },
  { grade: "C+", below: 0.08, label: "Marginal premium" },
  { grade: "C", below: 0.15, label: "Moderate premium" },
  { grade: "C-", below: 0.25, label: "Elevated premium" },
  { grade: "D", below: 0.4, label: "Significant premium" },
  { grade: "F", below: null, label: "Deep premium" },
];

const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value));

export function gradeForDeviation(deviation: number): Grade {
  return GRADE_BANDS.find((band) => band.below !== null && deviation < band.below)?.grade ?? "F";
}

export function gradeLabel(grade: Grade): string {
  return GRADE_BANDS.find((band) => band.grade === grade)!.label;
}

export function adjustedDeviation(price: number, baseValue: number, confidence: number): number {
  if (!price || !baseValue) return 0;
  return (price / baseValue - 1) * Math.sqrt(confidence / 100);
}

export function compositeDeviation(input: { adjustedDeviation: number; price: number; bear: number; bull: number; creditZ: number | null }): number {
  const { price } = input;
  const bearReturn = price > 0 ? input.bear / price - 1 : 0;
  const bullReturn = price > 0 ? input.bull / price - 1 : 0;
  const ratio = bearReturn !== 0 ? clamp(bullReturn / Math.abs(bearReturn), 0, 5) : 1;
  const asymmetry = ratio >= 1 ? -Math.min((ratio - 1) * 0.2, 0.3) : Math.min((1 - ratio) * 0.3, 0.3);
  const macro = input.creditZ === null || !Number.isFinite(input.creditZ) ? 0 : -clamp(input.creditZ, -2, 2) * 0.1;
  return input.adjustedDeviation * 0.55 + asymmetry * 0.25 + macro * 0.2;
}
