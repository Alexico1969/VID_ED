/** Downsamples peaks to `columns` values by taking the max of each column's range. */
export function bucketMax(peaks: readonly number[], columns: number): number[] {
  const out = new Array<number>(Math.max(0, columns)).fill(0);
  if (peaks.length === 0) return out;
  for (let x = 0; x < columns; x++) {
    const start = Math.floor((x * peaks.length) / columns);
    const end = Math.max(start + 1, Math.floor(((x + 1) * peaks.length) / columns));
    let max = 0;
    for (let i = start; i < end && i < peaks.length; i++) max = Math.max(max, peaks[i]!);
    out[x] = max;
  }
  return out;
}
