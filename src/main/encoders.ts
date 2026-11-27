import { GPU_FAMILIES, gpuEncoderName, type EncoderId } from '@shared/export';
import { runProcess } from './process';

/**
 * Hardware encoders that actually work on this machine. FFmpeg builds list every encoder they
 * were compiled with; whether one runs depends on the GPU and driver, so each is tried with a
 * tiny real encode.
 */
export async function probeGpuEncoders(ffmpeg: string): Promise<string[]> {
  const names = GPU_FAMILIES.flatMap((f) =>
    (['h264', 'hevc'] as const).map((p) => gpuEncoderName(p, f)!),
  );
  const results = await Promise.all(
    names.map(async (name) => ((await tryEncoder(ffmpeg, name)) ? name : null)),
  );
  return results.filter((n): n is string => n !== null);
}

/** Encodes a few frames to nowhere; true if the encoder initialised and ran. */
export async function tryEncoder(ffmpeg: string, name: string): Promise<boolean> {
  try {
    await runProcess(ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=gray:s=256x256:r=30:d=0.2',
      '-frames:v',
      '5',
      '-c:v',
      name,
      '-f',
      'null',
      '-',
    ]);
    return true;
  } catch {
    return false;
  }
}

/** Encoder families usable for a preset, given the working encoder names; software first. */
export function familiesFor(
  presetId: 'h264' | 'hevc' | 'prores',
  working: readonly string[],
): EncoderId[] {
  const gpu = GPU_FAMILIES.filter((f) => {
    const name = gpuEncoderName(presetId, f);
    return name !== null && working.includes(name);
  });
  return ['software', ...gpu];
}
