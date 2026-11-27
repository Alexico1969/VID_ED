import { spawn } from 'node:child_process';
import { basename } from 'node:path';

export interface RunOptions {
  onStdout?: (chunk: Buffer) => void;
}

/** Runs a command without a shell. Rejects with the tail of stderr on a non-zero exit. */
export function runProcess(cmd: string, args: string[], opts: RunOptions = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => opts.onStdout?.(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 16_000) stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) return resolve();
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
