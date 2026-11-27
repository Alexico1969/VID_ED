import { spawn } from 'node:child_process';
import { basename } from 'node:path';

export interface RunOptions {
  onStdout?: (chunk: Buffer) => void;
  /**
   * Kills the process when aborted. The promise rejects ("… was cancelled") only once the
   * process has actually exited, so its output files are no longer locked.
   */
  signal?: AbortSignal;
}

/** Runs a command without a shell. Rejects with the tail of stderr on a non-zero exit. */
export function runProcess(cmd: string, args: string[], opts: RunOptions = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      signal: opts.signal,
    });
    let stderr = '';
    let spawned = false;
    child.on('spawn', () => (spawned = true));
    child.stdout.on('data', (chunk: Buffer) => opts.onStdout?.(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 16_000) stderr += chunk.toString();
    });
    child.on('error', (err) => {
      // Aborting a running process also raises 'error'; wait for 'close' instead.
      if (opts.signal?.aborted && spawned) return;
      reject(err);
    });
    child.on('close', (code) => {
      if (code === 0 && !opts.signal?.aborted) return resolve();
      if (opts.signal?.aborted) return reject(new Error(`${basename(cmd)} was cancelled`));
      const tail = stderr.trim().split(/\r?\n/).slice(-3).join(' ');
      reject(new Error(`${basename(cmd)} failed (exit ${code})${tail ? `: ${tail}` : ''}`));
    });
  });
}

/** Runs a command and returns its stdout as a string. */
export async function runCapture(cmd: string, args: string[]): Promise<string> {
  const chunks: Buffer[] = [];
  await runProcess(cmd, args, { onStdout: (c) => chunks.push(c) });
  return Buffer.concat(chunks).toString('utf8');
}
