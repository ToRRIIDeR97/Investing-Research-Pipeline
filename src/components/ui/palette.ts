export const C = {
  ink: "#0D1B2A", ink2: "#44403C", ink3: "#78716C", ink4: "#A8A29E",
  line: "#E7E5DF", lineSoft: "#EEEDE7", lineStrong: "#D6D3CC", soft: "#F5F4EF", hover: "#F3F2EC", tile: "#FFFFFF",
  navy: "#0A2642", navy2: "#B4C0CC", navy3: "#3D5A78", navySoft: "#EEF1F5", sage: "#75937D",
  positive: "#2D7D46", positiveMid: "#5E9C70", positiveBg: "#F5F4EF",
  critical: "#C9302C", criticalMid: "#D9645F", criticalBg: "#F5F4EF",
  caution: "#B8860B", cautionInk: "#7A5300", cautionMid: "#CDA349", cautionBg: "#F5F4EF",
  bear: "#C9302C", base: "#3D5A78", bull: "#2D7D46", bearSoft: "#F9E2E1", bullSoft: "#E5F1E8",
} as const;

export const SERIES = [C.navy, C.navy3, C.ink3, C.navy2, C.ink4] as const;
/** Lines on one chart: navy, mid blue, grey and light navy stay apart at 2px. */
export const LINES = [C.navy, "#5B8FBF", C.ink4, C.navy2, C.ink3] as const;

export const COMPARE = ["#2B5C94", "#E08A2E", "#1F9A86", "#8C6BD1", "#C0507A"] as const;
export const STACK = [C.navy, C.navy3, "#6B87A3", "#9DB1C4", "#CBD5DF"] as const;
