import { useEffect, useRef } from 'react';
import type { Waveform } from '@shared/media';
import { bucketMax } from '../lib/waveform';

/** Mirrored peak waveform drawn in the element's CSS `color`, redrawn on resize. */
export function WaveformCanvas({
  waveform,
  className,
}: {
  waveform: Waveform;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = Math.round(canvas.clientWidth * dpr);
      const height = Math.round(canvas.clientHeight * dpr);
      if (width === 0 || height === 0) return;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = getComputedStyle(canvas).color;
      const columns = bucketMax(waveform.peaks, width);
      const mid = height / 2;
      for (let x = 0; x < columns.length; x++) {
        const h = Math.max(1, (columns[x]! / 255) * height);
        ctx.fillRect(x, mid - h / 2, 1, h);
      }
    };

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [waveform]);

  return <canvas ref={ref} className={className} />;
}
