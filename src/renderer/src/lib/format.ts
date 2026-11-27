import type { Rational } from '@shared/media';

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** "0:05", "12:34", "1:02:03"; with `precise`, adds milliseconds ("0:05.033"). */
export function formatDuration(us: number | null, precise = false): string {
  if (us === null || !Number.isFinite(us) || us < 0) return '—';
  const totalMs = precise ? Math.round(us / 1000) : Math.floor(us / 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  const base = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  return precise ? `${base}.${pad(ms, 3)}` : base;
}

/** "30", "29.97", "23.976". */
export function formatFps(fps: Rational | null): string {
  if (!fps) return '—';
  const value = fps.num / fps.den;
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

export function formatBitRate(bps: number | null): string {
  if (!bps) return '—';
  return bps >= 1_000_000
    ? `${(bps / 1_000_000).toFixed(1)} Mb/s`
    : `${Math.round(bps / 1000)} kb/s`;
}

export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** Strips Electron's "Error invoking remote method 'x': Error: " prefix from IPC errors. */
export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '');
}
