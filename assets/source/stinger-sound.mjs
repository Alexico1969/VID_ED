/* global console */
// Sound for the 3D logo stinger. Run from an empty folder: node assets/source/stinger-sound.mjs
// (writes whoosh.wav plus two FFmpeg command files; needs ffmpeg on PATH).
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const DUR = 3.0; // the video is padded with transparent frames to match
const FPS = 30;
// Bandpass sweeps as asendcmd scripts: [start, end, f0, f1].
const sweep = (t0, t1, f0, f1, target) => {
  const lines = [];
  for (let t = t0; t <= t1 + 1e-9; t += 0.02) {
    const u = (t - t0) / (t1 - t0);
    const f = f0 * Math.pow(f1 / f0, u * u);
    lines.push(`${t.toFixed(3)} ${target} f ${f.toFixed(1)};`);
  }
  return lines.join('\n');
};
writeFileSync('sw1.txt', sweep(0, 0.9, 250, 2600, 'bandpass@w1'));
writeFileSync('sw2.txt', sweep(1.7, 2.4, 200, 4200, 'bandpass@w2'));
// Envelope: rises with u^2 to the peak, then falls fast.
const env = (t0, peak, t1, g) =>
  `${g}*if(between(t,${t0},${peak}),pow((t-${t0})/${peak - t0},2),if(between(t,${peak},${t1}),pow(1-(t-${peak})/${t1 - peak},3),0))`;
const boom = (at, f0, g, decay) =>
  `if(gte(t,${at}),${g}*sin(2*PI*(${f0}*(t-${at})+40/9*(1-exp(-9*(t-${at})))))*exp(-${decay}*(t-${at})),0)`;
const graph = [
  `anoisesrc=color=pink:sample_rate=48000:duration=${DUR}:seed=7,asendcmd=filename=sw1.txt,bandpass@w1=f=250:width_type=q:w=1.2,volume=eval=frame:volume='${env(0, 0.78, 0.92, 5)}'[w1]`,
  `anoisesrc=color=pink:sample_rate=48000:duration=${DUR}:seed=11,asendcmd=filename=sw2.txt,bandpass@w2=f=200:width_type=q:w=1.0,volume=eval=frame:volume='${env(1.7, 2.33, 2.53, 7)}'[w2]`,
  `aevalsrc='${boom(0.85, 48, 0.55, 6)}+${boom(2.36, 40, 0.9, 4)}':s=48000:d=${DUR}[hits]`,
  `anoisesrc=color=white:sample_rate=48000:duration=${DUR}:seed=3,highpass=f=2500,volume=eval=frame:volume='if(between(t,2.35,2.53),0.5*exp(-18*(t-2.35)),0)'[air]`,
  `[w1][w2][hits][air]amix=inputs=4:normalize=0,asetnsamples=n=256,volume=eval=frame:volume='if(gt(t,${DUR - 0.06}),(${DUR}-t)/0.06,1)',volume=0.7,pan=stereo|c0=c0|c1=c0,alimiter=limit=0.84:level=false:attack=1[out]`,
].join(';');
execFileSync('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-filter_complex', graph, '-map', '[out]', '-ar', '48000', '-c:a', 'pcm_s16le', 'whoosh.wav'], { stdio: 'inherit' });
console.log('ok', FPS);
