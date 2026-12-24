export function logoBox(size: number, ratio: number, maxWidth = size): { width: number; height: number } {
  const r = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  const side = size * 0.7;
  let width = side * Math.sqrt(r), height = side / Math.sqrt(r);
  const fit = Math.min(1, Math.max(size, maxWidth) / width, size / height);
  width *= fit; height *= fit;
  return { width: Math.round(width), height: Math.round(height) };
}
