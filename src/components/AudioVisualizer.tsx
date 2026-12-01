import React, { useEffect, useRef } from 'react';
import { PlaybackStatus } from '../types/radio';

interface AudioVisualizerProps {
  analyser: AnalyserNode | null;
  status: PlaybackStatus;
  accentColor: string;
  isWebAudioActive: boolean;
  isDayMode: boolean;
  audioRef?: React.RefObject<HTMLAudioElement | null>;
}

export const AudioVisualizer: React.FC<AudioVisualizerProps> = ({
  analyser,
  status,
  isWebAudioActive,
  isDayMode,
  audioRef,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef<number>(0);
  const barsRef = useRef<number[]>([]);
  const peaksRef = useRef<number[]>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number;
    const barCount = 48;
    const frequencyData = new Uint8Array(
      analyser ? analyser.frequencyBinCount : 128
    );

    if (barsRef.current.length !== barCount) {
      barsRef.current = new Array(barCount).fill(2);
    }
    if (peaksRef.current.length !== barCount) {
      peaksRef.current = new Array(barCount).fill(2);
    }

    const render = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (
        canvas.width !== rect.width * dpr ||
        canvas.height !== rect.height * dpr
      ) {
        canvas.width = rect.width * dpr;
        canvas.height = rect.height * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      const width = rect.width;
      const height = rect.height;

      ctx.clearRect(0, 0, width, height);

      // Strict audible check: only move bars when status === 'playing' AND (!audio.paused && audio.readyState >= 3)
      const audioEl = audioRef?.current;
      const isAudible =
        status === 'playing' &&
        (audioEl ? !audioEl.paused && audioEl.readyState >= 3 : true);

      let hasLiveFFT = false;
      if (isAudible && analyser && isWebAudioActive) {
        analyser.fftSize = 256;
        analyser.getByteFrequencyData(frequencyData);
        let sum = 0;
        for (let i = 0; i < 32; i++) {
          sum += frequencyData[i];
        }
        hasLiveFFT = sum > 0;
      }

      if (isAudible) {
        phaseRef.current += 0.095;
      }

      const gap = 3;
      const totalGap = (barCount - 1) * gap;
      const barWidth = Math.max(2, (width - totalGap) / barCount);

      // MonoStream blue vertical gradient (#2563EB -> #38BDF8)
      const verticalGrad = ctx.createLinearGradient(0, height, 0, 0);
      verticalGrad.addColorStop(0, '#2563EB');
      verticalGrad.addColorStop(1, '#38BDF8');

      const maxBarH = Math.max(8, height - 4);

      for (let i = 0; i < barCount; i++) {
        let targetHeight = 2;

        if (isAudible) {
          let normalizedAmplitude = 0;
          if (hasLiveFFT) {
            const binIndex = Math.min(
              frequencyData.length - 1,
              Math.floor((i / barCount) * (frequencyData.length * 0.75))
            );
            normalizedAmplitude = frequencyData[binIndex] / 255;
          } else {
            // Realistic MonoStream rhythm envelope when external stream blocks CORS frequency reading
            const freqWeight = Math.sin((i / barCount) * Math.PI);
            const bassKick =
              i < 12 ? Math.abs(Math.sin(phaseRef.current * 2.8)) * 0.75 : 0;
            const wave1 = Math.sin(phaseRef.current * 1.65 + i * 0.28);
            const wave2 = Math.cos(phaseRef.current * 1.15 - i * 0.19);
            const combined = (wave1 * 0.5 + wave2 * 0.4 + 1) / 2;
            normalizedAmplitude = Math.max(
              0.08,
              Math.min(
                0.95,
                (combined * 0.68 + bassKick) * (0.38 + freqWeight * 0.62)
              )
            );
          }

          targetHeight = Math.max(2, normalizedAmplitude * maxBarH);
          // Smooth lerp movement while audible
          const prevBar = barsRef.current[i] ?? 2;
          barsRef.current[i] = prevBar + (targetHeight - prevBar) * 0.28;
        } else {
          // Strict lock in silence (!isAudible): completely still at 2px bottom
          barsRef.current[i] = 2;
          peaksRef.current[i] = 2;
        }

        const barHeight = Math.max(2, barsRef.current[i]);
        const x = i * (barWidth + gap);
        const y = height - barHeight;

        // Draw vertical blue bar anchored at bottom with rounded top corners
        ctx.fillStyle = verticalGrad;
        ctx.globalAlpha = isAudible ? 0.95 : 0.45;

        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(x, y, barWidth, barHeight, [3, 3, 0, 0]);
        } else {
          ctx.rect(x, y, barWidth, barHeight);
        }
        ctx.fill();

        // Floating 2px white peak hold segment
        if (isAudible) {
          const currentPeak = peaksRef.current[i] || 2;
          if (barHeight > currentPeak) {
            peaksRef.current[i] = barHeight;
          } else {
            peaksRef.current[i] = Math.max(2, currentPeak - 1.2);
          }
        }

        const peakY = Math.max(0, height - peaksRef.current[i]);
        ctx.fillStyle = isDayMode ? '#0284C7' : '#FFFFFF';
        ctx.globalAlpha = isAudible ? 0.9 : 0.35;
        ctx.fillRect(x, Math.max(0, peakY - 2), barWidth, 2);
      }

      ctx.restore();
      animationFrameId = requestAnimationFrame(render);
    };

    animationFrameId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(animationFrameId);
    };
  }, [analyser, status, isWebAudioActive, isDayMode, audioRef]);

  return (
    <div className="relative w-full h-16 lg:h-28 flex items-end justify-center px-2.5 sm:px-3 pt-1.5 pb-0 rounded-2xl bg-[#F4F6F9] dark:bg-[#121316] border border-[#E2E8F0] dark:border-[#2A2D34] overflow-hidden">
      <canvas
        ref={canvasRef}
        className="w-full h-full block"
        aria-label="Analizador de Espectro Vertical MonoStream de 48 barras en tiempo real"
      />
    </div>
  );
};
