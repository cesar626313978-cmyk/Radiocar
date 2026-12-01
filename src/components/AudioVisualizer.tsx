import React, { useEffect, useRef } from 'react';
import { PlaybackStatus } from '../types/radio';

interface AudioVisualizerProps {
  analyser: AnalyserNode | null;
  status: PlaybackStatus;
  accentColor: string;
  isWebAudioActive: boolean;
  isDayMode: boolean;
}

export const AudioVisualizer: React.FC<AudioVisualizerProps> = ({
  analyser,
  status,
  isWebAudioActive,
  isDayMode,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef<number>(0);
  const peaksRef = useRef<number[]>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number;
    const barCount = 52;
    const frequencyData = new Uint8Array(analyser ? analyser.frequencyBinCount : 128);

    if (peaksRef.current.length !== barCount) {
      peaksRef.current = new Array(barCount).fill(0);
    }

    const render = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (canvas.width !== rect.width * dpr || canvas.height !== rect.height * dpr) {
        canvas.width = rect.width * dpr;
        canvas.height = rect.height * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      const width = rect.width;
      const height = rect.height;

      ctx.clearRect(0, 0, width, height);

      let hasLiveFFT = false;
      if (status === 'playing' && analyser && isWebAudioActive) {
        analyser.fftSize = 256;
        analyser.getByteFrequencyData(frequencyData);
        let sum = 0;
        for (let i = 0; i < 32; i++) {
          sum += frequencyData[i];
        }
        hasLiveFFT = sum > 0;
      }

      phaseRef.current += status === 'playing' ? 0.09 : 0.015;

      const totalGap = (barCount - 1) * 3;
      const barWidth = Math.max(2, (width - totalGap) / barCount);

      // Create vertical color gradient mapped to total canvas height
      const verticalGrad = ctx.createLinearGradient(0, height, 0, 0);
      verticalGrad.addColorStop(0, '#38BDF8');    // Cyan base
      verticalGrad.addColorStop(0.40, '#3B82F6'); // Blue
      verticalGrad.addColorStop(0.65, '#10B981'); // Emerald
      verticalGrad.addColorStop(0.82, '#FACC15'); // Yellow
      verticalGrad.addColorStop(0.92, '#F97316'); // Orange
      verticalGrad.addColorStop(1, '#EF4444');    // Coral Red peaks

      for (let i = 0; i < barCount; i++) {
        let normalizedAmplitude = 0.05;

        if (status === 'playing') {
          if (hasLiveFFT) {
            const binIndex = Math.min(
              frequencyData.length - 1,
              Math.floor((i / barCount) * (frequencyData.length * 0.75))
            );
            normalizedAmplitude = Math.max(0.06, frequencyData[binIndex] / 255);
          } else {
            // Realistic Hi-Fi rhythm envelope simulation when CORS blocks raw frequency reading
            const freqWeight = Math.sin((i / barCount) * Math.PI);
            const bassKick = i < 12 ? Math.abs(Math.sin(phaseRef.current * 2.8)) * 0.8 : 0;
            const wave1 = Math.sin(phaseRef.current * 1.6 + i * 0.28);
            const wave2 = Math.cos(phaseRef.current * 1.1 - i * 0.18);
            const combined = (wave1 * 0.5 + wave2 * 0.4 + 1) / 2;
            normalizedAmplitude = Math.max(0.08, Math.min(0.95, (combined * 0.7 + bassKick) * (0.4 + freqWeight * 0.6)));
          }
        } else if (status === 'loading' || status === 'reconnecting') {
          // Scanning pulse wave during buffering
          const pulse = (Math.sin(phaseRef.current * 2.5 - i * 0.18) + 1) / 2;
          normalizedAmplitude = 0.1 + pulse * 0.35;
        } else {
          // Paused / idle subtle flat baseline
          normalizedAmplitude = 0.04;
        }

        const maxBarH = height * 0.92;
        const barHeight = Math.max(4, normalizedAmplitude * maxBarH);
        const x = i * (barWidth + 3);
        const y = height - barHeight;

        // Draw main upward bar with top rounded corners
        ctx.fillStyle = verticalGrad;
        ctx.globalAlpha = status === 'playing' ? 0.95 : 0.4;

        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(x, y, barWidth, barHeight, [3, 3, 0, 0]);
        } else {
          ctx.rect(x, y, barWidth, barHeight);
        }
        ctx.fill();

        // Peak hold indicator (floating 2px marker)
        if (status === 'playing') {
          const currentPeak = peaksRef.current[i] || 0;
          const targetPeak = barHeight;
          if (targetPeak > currentPeak) {
            peaksRef.current[i] = targetPeak;
          } else {
            peaksRef.current[i] = Math.max(4, currentPeak - 1.4); // Gravity fall speed
          }

          const peakY = height - peaksRef.current[i];
          ctx.fillStyle = '#FFFFFF';
          ctx.globalAlpha = 0.85;
          ctx.fillRect(x, peakY - 2, barWidth, 2);
        } else {
          peaksRef.current[i] = 4;
        }
      }

      ctx.restore();
      animationFrameId = requestAnimationFrame(render);
    };

    animationFrameId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(animationFrameId);
    };
  }, [analyser, status, isWebAudioActive, isDayMode]);

  return (
    <div className="relative w-full h-14 sm:h-16 lg:h-24 flex items-center justify-center px-3 py-1.5 lg:py-2 rounded-2xl bg-[#F4F6F9] dark:bg-[#121316] border border-[#E2E8F0] dark:border-[#2A2D34] overflow-hidden">
      <canvas
        ref={canvasRef}
        className="w-full h-full block"
        aria-label="Analizador de Espectro Vertical Hi-Fi en tiempo real"
      />
    </div>
  );
};
