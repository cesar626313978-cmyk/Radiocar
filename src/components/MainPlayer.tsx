import React from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Heart,
  Clock,
  Sliders,
  Radio,
  RotateCw,
} from 'lucide-react';
import { EQSettings, PlaybackStatus, Station } from '../types/radio';
import { StationLogo } from './StationLogo';
import { AudioVisualizer } from './AudioVisualizer';
import { formatListeningTime } from '../utils/storage';

interface MainPlayerProps {
  station: Station;
  status: PlaybackStatus;
  onTogglePlay: () => void;
  onPrevStation: () => void;
  onNextStation: () => void;
  volume: number;
  isMuted: boolean;
  onVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  listeningSeconds: number;
  analyser: AnalyserNode | null;
  isWebAudioActive: boolean;
  isDayMode: boolean;
  eqSettings: EQSettings;
  onOpenEQ: () => void;
  onRetryPlay: () => void;
  isLandscapeWide?: boolean;
  audioRef?: React.RefObject<HTMLAudioElement | null>;
}

export const MainPlayer: React.FC<MainPlayerProps> = ({
  station,
  status,
  onTogglePlay,
  onPrevStation,
  onNextStation,
  volume,
  isMuted,
  onVolumeChange,
  onToggleMute,
  isFavorite,
  onToggleFavorite,
  listeningSeconds,
  analyser,
  isWebAudioActive,
  isDayMode,
  eqSettings,
  onOpenEQ,
  onRetryPlay,
  isLandscapeWide = true,
  audioRef,
}) => {
  const isPlaying = status === 'playing';
  const isLoading = status === 'loading' || status === 'reconnecting';

  return (
    <section
      className={`w-full ${
        isLandscapeWide ? 'h-full p-5 lg:p-8' : 'p-3'
      } flex flex-col justify-between bg-[#FFFFFF] dark:bg-[#1C1E22] border border-[#E2E8F0] dark:border-[#2A2D34] rounded-2xl sm:rounded-3xl shadow-sm overflow-hidden`}
    >
      {/* Top bar of cabin player: metadata + favorite button */}
      <div className="flex items-center justify-between gap-2.5 sm:gap-4 shrink-0">
        <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
          <StationLogo
            station={station}
            size={isLandscapeWide ? 'xl' : 'md'}
            isPlaying={isPlaying}
          />

          <div className="min-w-0">
            {/* Unboxed clean metadata line with · separators + discreet live/reconnecting telemetry pill */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs lg:text-sm font-medium text-[#475569] dark:text-slate-400">
              {status === 'playing' && (
                <>
                  <span
                    role="status"
                    aria-live="polite"
                    className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 font-mono text-[10px] sm:text-xs font-extrabold tracking-wide shrink-0"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    <span>EN VIVO</span>
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}

              {(status === 'reconnecting' || status === 'loading') && (
                <>
                  <span
                    role="status"
                    aria-live="polite"
                    className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-400 font-mono text-[10px] sm:text-xs font-extrabold tracking-wide shrink-0"
                  >
                    <RotateCw className="w-2.5 h-2.5 sm:w-3 sm:h-3 animate-spin" />
                    <span>
                      {status === 'reconnecting'
                        ? 'RECONECTANDO...'
                        : 'SINTONIZANDO...'}
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}

              <span className="truncate max-w-[130px] sm:max-w-none">
                {station.genreLabel}
              </span>
              {isLandscapeWide && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">
                    {station.isHls ? 'HLS .M3U8' : 'DIRECT HTTPS'}
                  </span>
                </>
              )}
              {listeningSeconds > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className="inline-flex items-center gap-1 font-mono text-[#0284C7] dark:text-[#4DA8FF]"
                    title="Tiempo total reproducido en este dispositivo"
                  >
                    <Clock className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                    <span>{formatListeningTime(listeningSeconds)}</span>
                  </span>
                </>
              )}
            </div>

            <h1 className="mt-0.5 text-base sm:text-2xl lg:text-4xl font-extrabold tracking-tight text-[#0F172A] dark:text-white truncate">
              {station.name}
            </h1>

            {isLandscapeWide && (
              <p className="mt-1 lg:mt-1.5 text-xs lg:text-sm text-[#475569] dark:text-slate-400 line-clamp-1 lg:line-clamp-2 max-w-xl">
                {station.description}
              </p>
            )}
          </div>
        </div>

        {/* Favorite Heart Button */}
        <button
          type="button"
          onClick={onToggleFavorite}
          className={`${
            isLandscapeWide
              ? 'min-w-[46px] min-h-[46px] lg:min-w-[52px] lg:min-h-[52px] rounded-2xl'
              : 'w-10 h-10 rounded-xl'
          } border flex items-center justify-center transition-colors shrink-0 ${
            isFavorite
              ? 'bg-rose-500/15 border-rose-500/40 text-rose-500'
              : 'bg-[#F4F6F9] dark:bg-[#121316] border-[#E2E8F0] dark:border-[#2A2D34] text-[#475569] dark:text-slate-400 hover:text-rose-500'
          }`}
          aria-label={
            isFavorite ? 'Quitar de favoritas' : 'Añadir a favoritas'
          }
          title={isFavorite ? 'Emisora favorita' : 'Marcar como favorita'}
        >
          <Heart
            className="w-4 h-4 sm:w-5 sm:h-5 lg:w-6 lg:h-6 transition-transform active:scale-90"
            fill={isFavorite ? 'currentColor' : 'none'}
          />
        </button>
      </div>

      {/* Autoplay Blocked Prompt or Persistent Error Banner */}
      {status === 'autoplay_blocked' && (
        <div className="my-1.5 lg:my-3 p-2 sm:p-2.5 lg:p-4 rounded-xl sm:rounded-2xl bg-[#EFF6FF] dark:bg-[#4DA8FF]/15 border border-[#93C5FD] dark:border-[#4DA8FF] flex flex-row items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2 text-left min-w-0">
            <Radio className="w-4 h-4 lg:w-6 lg:h-6 text-[#0284C7] dark:text-[#4DA8FF] shrink-0" />
            <div className="min-w-0">
              <p className="text-xs lg:text-sm font-bold text-[#0F172A] dark:text-white truncate">
                Memoria de Cabina Lista
              </p>
              <p className="hidden sm:block text-[11px] lg:text-xs text-[#475569] dark:text-slate-300 truncate">
                Toca para reanudar la última sesión al subir al vehículo.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onTogglePlay}
            className="min-h-[34px] sm:min-h-[40px] lg:min-h-[48px] px-3 sm:px-4 lg:px-6 py-1 sm:py-1.5 rounded-lg sm:rounded-xl bg-[#4DA8FF] hover:bg-[#3b97f2] text-slate-950 font-extrabold text-xs lg:text-sm whitespace-nowrap shrink-0 transition-transform active:scale-95"
          >
            Sintonizar
          </button>
        </div>
      )}

      {status === 'error' && (
        <div className="my-1.5 lg:my-3 px-3 py-1.5 lg:px-4 lg:py-3 rounded-xl sm:rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 text-xs lg:text-sm font-semibold truncate">
            <RotateCw className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin shrink-0" />
            <span className="truncate">
              Señal interrumpida. Reintentando conexión...
            </span>
          </div>
          <button
            type="button"
            onClick={onRetryPlay}
            className="min-h-[32px] sm:min-h-[36px] lg:min-h-[40px] px-2.5 sm:px-3 py-1 rounded-lg sm:rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-800 dark:text-amber-200 text-[11px] sm:text-xs font-bold whitespace-nowrap shrink-0"
          >
            Reintentar
          </button>
        </div>
      )}

      {/* Real-time Audio Waveform Visualizer */}
      <div className={isLandscapeWide ? 'my-2 lg:my-5 shrink-0' : 'my-2 shrink-0'}>
        {isLandscapeWide && (
          <div className="flex items-center justify-between mb-1.5 lg:mb-2 px-1">
            <span className="text-xs font-medium text-[#475569] dark:text-slate-400">
              Espectro de Onda en Tiempo Real
            </span>
            <button
              type="button"
              onClick={onOpenEQ}
              className="text-xs font-mono text-[#0284C7] dark:text-[#4DA8FF] hover:underline flex items-center gap-1.5"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>
                EQ: {eqSettings.low >= 0 ? `+${eqSettings.low}` : eqSettings.low} /{' '}
                {eqSettings.mid >= 0 ? `+${eqSettings.mid}` : eqSettings.mid} /{' '}
                {eqSettings.high >= 0 ? `+${eqSettings.high}` : eqSettings.high} dB
              </span>
            </button>
          </div>
        )}

        <AudioVisualizer
          analyser={analyser}
          status={status}
          accentColor={station.accentColor}
          isWebAudioActive={isWebAudioActive}
          isDayMode={isDayMode}
          audioRef={audioRef}
        />
      </div>

      {/* Primary Transport Controls: Compact Row on Mobile / Full Controls on Panoramic */}
      <div className="flex flex-col gap-2.5 lg:gap-5 shrink-0">
        <div className="flex items-center justify-center gap-3 sm:gap-7 lg:gap-8">
          <button
            type="button"
            onClick={onPrevStation}
            className={`${
              isLandscapeWide
                ? 'min-w-[54px] min-h-[54px] sm:min-w-[60px] sm:min-h-[60px] lg:min-w-[68px] lg:min-h-[68px] rounded-2xl'
                : 'h-11 w-14 rounded-xl'
            } bg-[#F4F6F9] dark:bg-[#121316] border border-[#E2E8F0] dark:border-[#2A2D34] hover:border-[#93C5FD] dark:hover:border-[#4DA8FF] text-[#0F172A] dark:text-slate-100 flex items-center justify-center transition-transform active:scale-95`}
            aria-label="Emisora Anterior"
            title="Emisora Anterior (Volante ⏮)"
          >
            <SkipBack className="w-5 h-5 sm:w-6 sm:h-6 lg:w-7 lg:h-7" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            className={`${
              isLandscapeWide
                ? 'min-w-[84px] min-h-[84px] lg:min-w-[96px] lg:min-h-[96px] px-6 lg:px-8 rounded-3xl'
                : 'h-11 px-7 rounded-xl'
            } bg-[#4DA8FF] hover:bg-[#3b97f2] text-slate-950 font-extrabold flex items-center justify-center gap-2.5 shadow-md shadow-[#4DA8FF]/20 transition-transform active:scale-95`}
            aria-label={isPlaying ? 'Pausar emisora' : 'Reproducir emisora'}
          >
            {isPlaying || isLoading ? (
              <Pause
                className={`${
                  isLandscapeWide
                    ? 'w-9 h-9 lg:w-10 lg:h-10'
                    : 'w-5 h-5'
                } fill-current`}
              />
            ) : (
              <Play
                className={`${
                  isLandscapeWide
                    ? 'w-9 h-9 lg:w-10 lg:h-10 ml-1'
                    : 'w-5 h-5 ml-0.5'
                } fill-current`}
              />
            )}
          </button>

          <button
            type="button"
            onClick={onNextStation}
            className={`${
              isLandscapeWide
                ? 'min-w-[54px] min-h-[54px] sm:min-w-[60px] sm:min-h-[60px] lg:min-w-[68px] lg:min-h-[68px] rounded-2xl'
                : 'h-11 w-14 rounded-xl'
            } bg-[#F4F6F9] dark:bg-[#121316] border border-[#E2E8F0] dark:border-[#2A2D34] hover:border-[#93C5FD] dark:hover:border-[#4DA8FF] text-[#0F172A] dark:text-slate-100 flex items-center justify-center transition-transform active:scale-95`}
            aria-label="Emisora Siguiente"
            title="Emisora Siguiente (Volante ⏭)"
          >
            <SkipForward className="w-5 h-5 sm:w-6 sm:h-6 lg:w-7 lg:h-7" />
          </button>
        </div>

        {/* Bottom Volume Bar (shown in Panoramic mode) */}
        {isLandscapeWide && (
          <div className="flex items-center gap-3 lg:gap-4 pt-2.5 lg:pt-3 border-t border-[#E2E8F0] dark:border-[#2A2D34]">
            <button
              type="button"
              onClick={onToggleMute}
              className="min-w-[44px] min-h-[44px] lg:min-w-[48px] lg:min-h-[48px] rounded-xl bg-[#F4F6F9] dark:bg-[#121316] border border-[#E2E8F0] dark:border-[#2A2D34] flex items-center justify-center text-[#0F172A] dark:text-slate-200 hover:border-[#93C5FD] dark:hover:border-[#4DA8FF] transition-colors shrink-0"
              aria-label={isMuted ? 'Activar sonido' : 'Silenciar'}
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="w-5 h-5 text-rose-500" />
              ) : (
                <Volume2 className="w-5 h-5 text-[#0284C7] dark:text-[#4DA8FF]" />
              )}
            </button>

            <div className="flex-1 flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={isMuted ? 0 : volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                className="w-full h-3 rounded-lg bg-[#E2E8F0] dark:bg-[#2A2D34]"
                aria-label="Control de volumen"
              />
              <span className="w-11 lg:w-12 text-right font-mono text-xs font-bold text-[#475569] dark:text-slate-300">
                {Math.round((isMuted ? 0 : volume) * 100)}%
              </span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
