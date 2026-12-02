/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import Hls from 'hls.js';
import { AlertCircle } from 'lucide-react';
import { INITIAL_STATIONS } from './data/stations';
import {
  BrokenStationEntry,
  CountryFilter,
  EQSettings,
  GenreFilter,
  PlaybackStatus,
  Station,
} from './types/radio';
import { storageService } from './utils/storage';
import { radioBrowserService } from './services/radioBrowserService';
import { HeaderBar } from './components/HeaderBar';
import { StationBrowser } from './components/StationBrowser';
import { MainPlayer } from './components/MainPlayer';
import { EqualizerModal } from './components/EqualizerModal';
import { AddStationModal } from './components/AddStationModal';

export default function App() {
  // 1. Persisted Catalog, Saved Global Stations, Blacklist & Theme State
  const [customStations, setCustomStations] = useState<Station[]>(() =>
    storageService.getCustomStations()
  );

  const [savedGlobalStations, setSavedGlobalStations] = useState<
    Record<string, Station>
  >(() => storageService.getSavedGlobalStations());

  const [brokenStations, setBrokenStations] = useState<
    Record<string, BrokenStationEntry>
  >(() => storageService.getBrokenStations());

  const [apiStations, setApiStations] = useState<Station[]>([]);
  const [isApiLoading, setIsApiLoading] = useState<boolean>(false);

  const [themeMode, setThemeMode] = useState<'night' | 'day' | 'auto'>(() =>
    storageService.getThemeMode()
  );

  // Build combined local + saved pool (excluding broken stations)
  const localAndSavedPool = useMemo(() => {
    const map = new Map<string, Station>();
    for (const s of INITIAL_STATIONS) {
      map.set(s.id, s);
    }
    for (const s of customStations) {
      map.set(s.id, s);
    }
    for (const s of Object.values(savedGlobalStations)) {
      if (!map.has(s.id)) {
        map.set(s.id, s);
      }
    }
    return Array.from(map.values());
  }, [customStations, savedGlobalStations]);

  const [currentStation, setCurrentStation] = useState<Station>(() => {
    const savedId = storageService.getLastStationId(INITIAL_STATIONS[0].id);
    const brokenMap = storageService.getBrokenStations();
    const savedGlobals = storageService.getSavedGlobalStations();
    const customs = storageService.getCustomStations();
    const combined = [
      ...INITIAL_STATIONS,
      ...customs,
      ...Object.values(savedGlobals),
    ];

    const found = combined.find((s) => s.id === savedId && !brokenMap[s.id]);
    if (found) return found;

    const firstHealthy = combined.find((s) => !brokenMap[s.id]);
    return firstHealthy || INITIAL_STATIONS[0];
  });

  const [favoriteIds, setFavoriteIds] = useState<string[]>(() =>
    storageService.getFavoriteIds()
  );

  const [playtimeMap, setPlaytimeMap] = useState<Record<string, number>>(() =>
    storageService.getPlaytimeMap()
  );

  const [volume, setVolume] = useState<number>(() => storageService.getVolume());
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [eqSettings, setEqSettings] = useState<EQSettings>(() =>
    storageService.getEQSettings()
  );

  // 2. UI Filter, Toast & Modal State
  const [selectedGenre, setSelectedGenre] = useState<GenreFilter>('Todas');
  const [selectedCountry, setSelectedCountry] = useState<CountryFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [isEQOpen, setIsEQOpen] = useState<boolean>(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Smart panoramic detection: >=1024px OR tablet in landscape (min-width: 740px and min-height: 480px)
  const LANDSCAPE_WIDE_QUERY =
    '(min-width: 1024px), ((orientation: landscape) and (min-width: 740px) and (min-height: 480px))';

  const [isLandscapeWide, setIsLandscapeWide] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return true;
    return window.matchMedia(LANDSCAPE_WIDE_QUERY).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia(LANDSCAPE_WIDE_QUERY);
    const handleChange = (e: MediaQueryListEvent | MediaQueryList) => {
      setIsLandscapeWide(e.matches);
    };
    handleChange(mql);
    mql.addEventListener('change', handleChange);
    window.addEventListener('resize', () => handleChange(mql));
    return () => {
      mql.removeEventListener('change', handleChange);
    };
  }, [LANDSCAPE_WIDE_QUERY]);

  // 3. Audio Engine Refs & State
  const [status, setStatus] = useState<PlaybackStatus>('idle');
  const [isWebAudioActive, setIsWebAudioActive] = useState<boolean>(false);
  const [analyserState, setAnalyserState] = useState<AnalyserNode | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const playRequestIdRef = useRef<number>(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const playbackTimeoutRef = useRef<number | null>(null);
  const directWatchdogRef = useRef<number | null>(null);
  const lastCurrentTimeRef = useRef<number>(0);
  const stuckSinceRef = useRef<number | null>(null);
  const quickRetryIndexRef = useRef<Record<string, number>>({});
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const userIntendedPlayingRef = useRef<boolean>(false);
  const consecutiveFailuresRef = useRef<Record<string, number>>({});
  const toastTimerRef = useRef<number | null>(null);
  const currentStationRef = useRef<Station>(currentStation);
  const eqSettingsRef = useRef<EQSettings>(eqSettings);

  useEffect(() => {
    currentStationRef.current = currentStation;
  }, [currentStation]);

  useEffect(() => {
    eqSettingsRef.current = eqSettings;
  }, [eqSettings]);

  // Web Audio API Graph Refs + Keep-Alive Oscillator Bridge
  const audioCtxRef = useRef<AudioContext | null>(null);
  const keepAliveOscRef = useRef<OscillatorNode | null>(null);
  const keepAliveGainRef = useRef<GainNode | null>(null);
  const lowFilterRef = useRef<BiquadFilterNode | null>(null);
  const midFilterRef = useRef<BiquadFilterNode | null>(null);
  const highFilterRef = useRef<BiquadFilterNode | null>(null);

  // Resume AudioContext if suspended and ensure the silent keep-alive oscillator bridge (gain = 0.0001) is active
  const ensureAudioContextResumed = useCallback(async () => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;

      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;

      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      if (!keepAliveOscRef.current) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1, ctx.currentTime); // Sub-audible 1 Hz keep-alive bridge
        gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        keepAliveOscRef.current = osc;
        keepAliveGainRef.current = gain;
      } else if (keepAliveGainRef.current) {
        keepAliveGainRef.current.gain.setValueAtTime(0.0001, ctx.currentTime);
      }
    } catch {
      // Ignore AudioContext resume errors before first user gesture
    }
  }, []);

  // Screen Wake Lock API: request wake lock while playing/buffering to prevent background tab throttling on long drives
  const requestWakeLock = useCallback(async () => {
    try {
      if (
        typeof navigator !== 'undefined' &&
        'wakeLock' in navigator &&
        userIntendedPlayingRef.current
      ) {
        const navWithWakeLock = navigator as Navigator & {
          wakeLock: {
            request: (
              type: 'screen'
            ) => Promise<{ release: () => Promise<void> }>;
          };
        };
        if (!wakeLockRef.current) {
          wakeLockRef.current = await navWithWakeLock.wakeLock.request('screen');
        }
      }
    } catch {
      // Ignore WakeLock errors on unsupported browsers or low battery modes
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    try {
      if (wakeLockRef.current) {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
      }
    } catch {
      wakeLockRef.current = null;
    }
  }, []);

  // Re-acquire Screen Wake Lock and resume AudioContext when returning to foreground
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (userIntendedPlayingRef.current) {
          ensureAudioContextResumed();
          requestWakeLock();
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [ensureAudioContextResumed, requestWakeLock]);

  // Helper to show a discreet toast notification
  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 4000);
  }, []);

  // Persist a station into audiocar_saved_stations_v1 whenever played or favorited
  const persistGlobalStation = useCallback((station: Station) => {
    setSavedGlobalStations((prev) => {
      if (prev[station.id]) return prev;
      const next = { ...prev, [station.id]: station };
      storageService.setSavedGlobalStations(next);
      return next;
    });
  }, []);

  // Debounce searchQuery by 350ms for Radio Browser API
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Fetch global stations from Radio Browser API whenever genre, country, or debounced search changes
  useEffect(() => {
    if (selectedGenre === 'Favoritas' && !debouncedQuery.trim()) {
      setIsApiLoading(false);
      return;
    }

    const abortController = new AbortController();
    setIsApiLoading(true);

    radioBrowserService
      .queryStations({
        genre: selectedGenre,
        country: selectedCountry,
        searchQuery: debouncedQuery,
        signal: abortController.signal,
      })
      .then((results) => {
        if (!abortController.signal.aborted) {
          setApiStations(results);
          setIsApiLoading(false);
        }
      })
      .catch(() => {
        if (!abortController.signal.aborted) {
          setIsApiLoading(false);
        }
      });

    return () => {
      abortController.abort();
    };
  }, [selectedGenre, selectedCountry, debouncedQuery]);

  // Sync themeMode with <html class="dark"> and body background (supporting Auto Tesla mode via prefers-color-scheme)
  useEffect(() => {
    const root = document.documentElement;

    const applyTheme = (isDark: boolean) => {
      if (isDark) {
        root.classList.add('dark');
        document.body.style.backgroundColor = '#121316';
      } else {
        root.classList.remove('dark');
        document.body.style.backgroundColor = '#F4F6F9';
      }
    };

    storageService.setThemeMode(themeMode);

    if (themeMode === 'night') {
      applyTheme(true);
      return;
    }
    if (themeMode === 'day') {
      applyTheme(false);
      return;
    }

    // 'auto' mode: listen to system / Tesla vehicle theme changes
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    applyTheme(mql.matches);

    const handleChange = (e: MediaQueryListEvent | MediaQueryList) => {
      if (themeMode === 'auto') {
        applyTheme(e.matches);
      }
    };

    mql.addEventListener('change', handleChange);
    return () => {
      mql.removeEventListener('change', handleChange);
    };
  }, [themeMode]);

  // Update BiquadFilter gains whenever eqSettings changes
  useEffect(() => {
    storageService.setEQSettings(eqSettings);
    if (lowFilterRef.current && midFilterRef.current && highFilterRef.current) {
      const lowGain = eqSettings.enabled ? eqSettings.low : 0;
      const midGain = eqSettings.enabled ? eqSettings.mid : 0;
      const highGain = eqSettings.enabled ? eqSettings.high : 0;

      lowFilterRef.current.gain.value = lowGain;
      midFilterRef.current.gain.value = midGain;
      highFilterRef.current.gain.value = highGain;
    }
  }, [eqSettings]);

  // Sync volume with active HTMLAudioElement
  useEffect(() => {
    storageService.setVolume(volume);
    if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : volume;
    }
  }, [volume, isMuted]);

  // Increment device listening time every 1 second while playing (100% local in localStorage)
  useEffect(() => {
    if (status !== 'playing') return;

    const intervalId = window.setInterval(() => {
      setPlaytimeMap((prev) => {
        const nextVal = (prev[currentStation.id] || 0) + 1;
        const nextMap = { ...prev, [currentStation.id]: nextVal };
        storageService.setPlaytimeMap(nextMap);
        return nextMap;
      });
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [status, currentStation.id]);

  // Filtered and Sorted Stations List (mutually exclusive hierarchical pipeline)
  const filteredStations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    // 0. Base pool: localAndSavedPool + apiStations (excluding broken stations)
    const allStationsMap = new Map<string, Station>();
    for (const s of localAndSavedPool) {
      if (!brokenStations[s.id]) {
        allStationsMap.set(s.id, s);
      }
    }
    for (const s of apiStations) {
      if (!brokenStations[s.id] && !allStationsMap.has(s.id)) {
        allStationsMap.set(s.id, s);
      }
    }
    const basePool = Array.from(allStationsMap.values());

    // 1. Primary Category Filtering (Mutually Exclusive)
    let categoryFiltered: Station[] = [];

    if (selectedGenre === 'Favoritas') {
      categoryFiltered = basePool.filter((s) => {
        const isFav = favoriteIds.includes(s.id);
        const hasTime = (playtimeMap[s.id] || 0) > 0;
        return isFav || hasTime;
      });
    } else if (selectedGenre === 'Todas' || selectedGenre === 'España') {
      categoryFiltered = basePool;
    } else {
      categoryFiltered = basePool.filter((s) => s.category === selectedGenre);
    }

    // 2. Secondary Geographic Filtering
    let geoFiltered = categoryFiltered;
    if (selectedCountry !== 'ALL') {
      geoFiltered = categoryFiltered.filter(
        (s) => (s.countryCode || 'ES') === selectedCountry
      );
    } else if (selectedGenre === 'España') {
      geoFiltered = categoryFiltered.filter(
        (s) => (s.countryCode || 'ES') === 'ES'
      );
    }

    // 3. Text Search Refinement (Lupa)
    let finalResults = geoFiltered;
    if (q) {
      finalResults = geoFiltered.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.genreLabel.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q)
      );
    }

    // 4. Sorting rules (e.g. Favoritas sorted by playtime)
    if (selectedGenre === 'Favoritas') {
      return [...finalResults].sort((a, b) => {
        const timeA = playtimeMap[a.id] || 0;
        const timeB = playtimeMap[b.id] || 0;
        if (timeB !== timeA) return timeB - timeA;
        const favA = favoriteIds.includes(a.id) ? 1 : 0;
        const favB = favoriteIds.includes(b.id) ? 1 : 0;
        return favB - favA;
      });
    }

    return finalResults;
  }, [
    apiStations,
    brokenStations,
    favoriteIds,
    localAndSavedPool,
    playtimeMap,
    searchQuery,
    selectedCountry,
    selectedGenre,
  ]);

  // Keep a ref to filteredStations so failure skip logic always accesses the latest active list
  const filteredStationsRef = useRef<Station[]>(filteredStations);
  useEffect(() => {
    filteredStationsRef.current = filteredStations;
  }, [filteredStations]);

  // Clear any pending anti-tunnel reconnect timer, 8s timeout, or 1500ms direct stream progress watchdog
  const clearTimers = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (playbackTimeoutRef.current !== null) {
      window.clearTimeout(playbackTimeoutRef.current);
      playbackTimeoutRef.current = null;
    }
    if (directWatchdogRef.current !== null) {
      window.clearInterval(directWatchdogRef.current);
      directWatchdogRef.current = null;
    }
    stuckSinceRef.current = null;
  }, []);

  // Destroy any existing HLS instance and pause previous Audio element
  const teardownCurrentAudio = useCallback(() => {
    clearTimers();
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {
        // Ignore hls destroy error
      }
      hlsRef.current = null;
    }
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      } catch {
        // Ignore audio reset errors
      }
      audioRef.current = null;
    }
  }, [clearTimers]);

  // Update Tesla MediaSession metadata & playback state
  const updateMediaSession = useCallback(
    (station: Station, playbackState: 'playing' | 'paused') => {
      try {
        if ('mediaSession' in navigator) {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: station.name,
            artist: `AudioCar Radio · ${station.genreLabel}`,
            album: station.description,
            artwork: station.logoUrl
              ? [
                  {
                    src: station.logoUrl,
                    sizes: '192x192',
                    type: 'image/png',
                  },
                ]
              : [],
          });
          navigator.mediaSession.playbackState = playbackState;
        }
      } catch {
        // Ignore MediaSession errors on older browsers
      }
    },
    []
  );

  // Connect HTMLAudioElement to Web Audio API 3-band EQ + Analyser if CORS mode is enabled
  const attachWebAudioGraph = useCallback(
    (audioEl: HTMLAudioElement) => {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) return false;

        if (!audioCtxRef.current) {
          audioCtxRef.current = new AudioCtx();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }

        const source = ctx.createMediaElementSource(audioEl);

        const low = ctx.createBiquadFilter();
        low.type = 'lowshelf';
        low.frequency.value = 100;
        low.gain.value = eqSettings.enabled ? eqSettings.low : 0;

        const mid = ctx.createBiquadFilter();
        mid.type = 'peaking';
        mid.frequency.value = 1000;
        mid.Q.value = 1.0;
        mid.gain.value = eqSettings.enabled ? eqSettings.mid : 0;

        const high = ctx.createBiquadFilter();
        high.type = 'highshelf';
        high.frequency.value = 8000;
        high.gain.value = eqSettings.enabled ? eqSettings.high : 0;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.78;

        source.connect(low);
        low.connect(mid);
        mid.connect(high);
        high.connect(analyser);
        analyser.connect(ctx.destination);

        lowFilterRef.current = low;
        midFilterRef.current = mid;
        highFilterRef.current = high;
        setAnalyserState(analyser);
        setIsWebAudioActive(true);
        return true;
      } catch {
        setIsWebAudioActive(false);
        return false;
      }
    },
    [eqSettings]
  );

  // Helper to append a fresh cache-buster query param (_t=Date.now()) to force CDN/Icecast to open a clean TCP stream
  const buildStreamUrlWithCacheBuster = useCallback(
    (rawUrl: string, bustCache: boolean) => {
      if (!bustCache) return rawUrl;
      const cleanUrl = rawUrl.replace(/([?&])_t=\d+(&?)/, (_match, p1, p2) =>
        p2 ? p1 : ''
      );
      const separator = cleanUrl.includes('?') ? '&' : '?';
      return `${cleanUrl}${separator}_t=${Date.now()}`;
    },
    []
  );

  // Core Atomic Stream Player with 4G/5G Highway HLS Buffering, 1500ms Direct Stream Watchdog, Cache-Busting, Fast Exponential Backoff & 3-Strike Auto-Hide
  const startPlayback = useCallback(
    (
      station: Station,
      options: {
        isAutoResume?: boolean;
        useCors?: boolean;
        bustCache?: boolean;
      } = {}
    ) => {
      const {
        isAutoResume = false,
        useCors = false,
        bustCache = false,
      } = options;

      // Increment atomic request token to immediately invalidate any previous in-flight requests
      playRequestIdRef.current += 1;
      const currentToken = playRequestIdRef.current;

      teardownCurrentAudio();

      userIntendedPlayingRef.current = true;
      storageService.setLastStationId(station.id);
      storageService.setWasPlaying(true);
      persistGlobalStation(station);
      requestWakeLock();

      // Immediately update MediaSession to 'playing' with full metadata so Tesla steering wheel & media widget stay active
      updateMediaSession(station, 'playing');

      setStatus((prev) =>
        prev === 'reconnecting' || bustCache ? 'reconnecting' : 'loading'
      );

      const audio = new Audio();
      audio.preload = 'auto';
      audio.volume = isMuted ? 0 : volume;

      if (useCors) {
        audio.crossOrigin = 'anonymous';
      } else {
        setIsWebAudioActive(false);
      }

      audioRef.current = audio;

      // Fast exponential backoff schedule (400ms -> 1000ms -> 2000ms) before counting 1 full cycle failure
      const FAST_BACKOFF_DELAYS = [400, 1000, 2000];

      // Handle stream failure, frozen direct stream (>2.5s), or 8s initial connection timeout
      const handleFailureAndRetry = () => {
        if (playRequestIdRef.current !== currentToken) return;
        if (!userIntendedPlayingRef.current) return;

        // If CORS mode failed first, retry immediately once without CORS without penalizing failure count
        if (useCors) {
          startPlayback(station, {
            isAutoResume: false,
            useCors: false,
            bustCache: true,
          });
          return;
        }

        const retryStep = quickRetryIndexRef.current[station.id] || 0;

        if (retryStep < FAST_BACKOFF_DELAYS.length) {
          // Fast micro-recovery with exponential backoff (400ms, 1000ms, 2000ms) + cache-busting
          const delayMs = FAST_BACKOFF_DELAYS[retryStep];
          quickRetryIndexRef.current[station.id] = retryStep + 1;

          setStatus('reconnecting');
          clearTimers();
          reconnectTimerRef.current = window.setTimeout(() => {
            if (
              playRequestIdRef.current === currentToken &&
              userIntendedPlayingRef.current
            ) {
              startPlayback(station, {
                isAutoResume: false,
                useCors: false,
                bustCache: true,
              });
            }
          }, delayMs);
          return;
        }

        // All 3 fast backoff retries in this cycle failed -> reset micro-step and evaluate full cycle strike
        quickRetryIndexRef.current[station.id] = 0;

        // Only count consecutive full-cycle failures toward the 3-strike blacklist when navigator.onLine === true
        // so driving through tunnels without coverage never blacklists good stations
        const isOnline =
          typeof navigator !== 'undefined' ? navigator.onLine !== false : true;

        if (isOnline) {
          const prevFails = consecutiveFailuresRef.current[station.id] || 0;
          const nextFails = prevFails + 1;
          consecutiveFailuresRef.current[station.id] = nextFails;

          if (nextFails >= 3) {
            // 1. Blacklist station in localStorage (audiocar_broken_stations_v1)
            setBrokenStations((prevBroken) => {
              const updated = {
                ...prevBroken,
                [station.id]: {
                  id: station.id,
                  name: station.name,
                  failedAt: Date.now(),
                },
              };
              storageService.setBrokenStations(updated);

              // 3. Automatically skip to the next healthy station in the list
              const activeList = filteredStationsRef.current.filter(
                (s) => !updated[s.id] && s.id !== station.id
              );
              const fallbackList = INITIAL_STATIONS.filter(
                (s) => !updated[s.id] && s.id !== station.id
              );
              const pool = activeList.length > 0 ? activeList : fallbackList;

              if (pool.length > 0) {
                const nextStation = pool[0];
                window.setTimeout(() => {
                  currentStationRef.current = nextStation;
                  setCurrentStation(nextStation);
                  storageService.setLastStationId(nextStation.id);
                  startPlayback(nextStation, {
                    isAutoResume: false,
                    useCors: false,
                  });
                }, 150);
              } else {
                setStatus('error');
              }

              return updated;
            });

            // 2. Show discreet toast message
            showToast('Emisora sin señal — ocultada de la lista');
            return;
          }
        }

        setStatus('reconnecting');
        clearTimers();
        reconnectTimerRef.current = window.setTimeout(() => {
          if (
            playRequestIdRef.current === currentToken &&
            userIntendedPlayingRef.current
          ) {
            startPlayback(station, {
              isAutoResume: false,
              useCors: false,
              bustCache: true,
            });
          }
        }, 2000);
      };

      // Start 8-second connection watchdog timer while initial loading
      playbackTimeoutRef.current = window.setTimeout(() => {
        if (playRequestIdRef.current !== currentToken) return;
        if (audio.paused || audio.readyState < 2) {
          handleFailureAndRetry();
        }
      }, 8000);

      const isHlsStream =
        station.isHls || station.streamUrl.toLowerCase().includes('.m3u8');

      // Start 1500ms progress watchdog for direct streams (Icecast/Shoutcast MP3/AAC)
      const startDirectStreamWatchdog = () => {
        if (isHlsStream) return;
        if (directWatchdogRef.current !== null) {
          window.clearInterval(directWatchdogRef.current);
        }
        lastCurrentTimeRef.current = audio.currentTime;
        stuckSinceRef.current = null;

        directWatchdogRef.current = window.setInterval(() => {
          if (playRequestIdRef.current !== currentToken) return;
          if (!userIntendedPlayingRef.current || audio.paused) return;

          const currentTime = audio.currentTime;
          const isAdvancing = currentTime > lastCurrentTimeRef.current + 0.05;
          const hasEnoughData = audio.readyState >= 3;

          if (isAdvancing && hasEnoughData) {
            lastCurrentTimeRef.current = currentTime;
            stuckSinceRef.current = null;
            setStatus((prev) => (prev !== 'playing' ? 'playing' : prev));
          } else {
            const now = Date.now();
            if (stuckSinceRef.current === null) {
              stuckSinceRef.current = now;
            } else if (now - stuckSinceRef.current >= 2500) {
              // Direct stream frozen or stuck in waiting/stalled for > 2.5 seconds -> trigger cache-busted fast reconnect
              stuckSinceRef.current = null;
              handleFailureAndRetry();
            }
          }
        }, 1500);
      };

      const handleSuccessPlaying = () => {
        if (playRequestIdRef.current !== currentToken) return;

        if (playbackTimeoutRef.current !== null) {
          window.clearTimeout(playbackTimeoutRef.current);
          playbackTimeoutRef.current = null;
        }
        if (reconnectTimerRef.current !== null) {
          window.clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = null;
        }

        ensureAudioContextResumed();
        requestWakeLock();

        // Reset fast backoff step and failure count to 0, and remove from broken stations if present
        quickRetryIndexRef.current[station.id] = 0;
        consecutiveFailuresRef.current[station.id] = 0;
        stuckSinceRef.current = null;
        lastCurrentTimeRef.current = audio.currentTime;

        setBrokenStations((prev) => {
          if (!prev[station.id]) return prev;
          const copy = { ...prev };
          delete copy[station.id];
          storageService.setBrokenStations(copy);
          return copy;
        });

        setStatus('playing');
        updateMediaSession(station, 'playing');
        startDirectStreamWatchdog();
      };

      const attemptPlay = () => {
        if (playRequestIdRef.current !== currentToken) return;

        if (useCors) {
          const attached = attachWebAudioGraph(audio);
          if (!attached) {
            // Automatic fallback to clean direct native <audio> if Web Audio graph fails
            setIsWebAudioActive(false);
          }
        }

        ensureAudioContextResumed();

        const playPromise = audio.play();
        if (playPromise !== undefined) {
          playPromise
            .then(() => {
              if (playRequestIdRef.current !== currentToken) {
                audio.pause();
                return;
              }
              handleSuccessPlaying();
            })
            .catch((err: Error) => {
              if (playRequestIdRef.current !== currentToken) return;
              // Detect Chromium autoplay block on vehicle startup
              if (
                err.name === 'NotAllowedError' ||
                (isAutoResume && err.message?.toLowerCase().includes('interact'))
              ) {
                clearTimers();
                setStatus('autoplay_blocked');
                updateMediaSession(station, 'paused');
                return;
              }
              handleFailureAndRetry();
            });
        }
      };

      // Attach resilient event listeners
      audio.addEventListener('canplay', () => {
        if (playRequestIdRef.current !== currentToken) return;
        ensureAudioContextResumed();
      });

      audio.addEventListener('playing', handleSuccessPlaying);

      audio.addEventListener('waiting', () => {
        if (playRequestIdRef.current !== currentToken) return;
        if (userIntendedPlayingRef.current) {
          if (stuckSinceRef.current === null) {
            stuckSinceRef.current = Date.now();
          }
          setStatus('reconnecting');
        }
      });

      audio.addEventListener('stalled', () => {
        if (playRequestIdRef.current !== currentToken) return;
        if (userIntendedPlayingRef.current) {
          if (stuckSinceRef.current === null) {
            stuckSinceRef.current = Date.now();
          }
          setStatus('reconnecting');
          if (audio.paused) {
            handleFailureAndRetry();
          }
        }
      });

      audio.addEventListener('ended', () => {
        if (playRequestIdRef.current !== currentToken) return;
        if (userIntendedPlayingRef.current) {
          handleFailureAndRetry();
        }
      });

      audio.addEventListener('error', () => {
        if (playRequestIdRef.current !== currentToken) return;
        handleFailureAndRetry();
      });

      const targetStreamUrl = buildStreamUrlWithCacheBuster(
        station.streamUrl,
        bustCache
      );

      if (isHlsStream) {
        if (Hls.isSupported()) {
          // Highway Anti-Handover 4G/5G HLS Buffer Configuration:
          // - lowLatencyMode: false (prevents buffer starvation during cell tower handovers)
          // - 30s-60s buffer cushion and 4 segments live sync safety margin
          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            maxBufferLength: 30,
            maxMaxBufferLength: 60,
            liveSyncDurationCount: 4,
            liveMaxLatencyDurationCount: 10,
            fragLoadingMaxRetry: 6,
            fragLoadingRetryDelay: 500,
            manifestLoadingMaxRetry: 6,
            manifestLoadingRetryDelay: 500,
            levelLoadingMaxRetry: 6,
            levelLoadingRetryDelay: 500,
          });
          hlsRef.current = hls;
          hls.loadSource(targetStreamUrl);
          hls.attachMedia(audio);

          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (playRequestIdRef.current !== currentToken) {
              hls.destroy();
              return;
            }
            attemptPlay();
          });

          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (playRequestIdRef.current !== currentToken) return;
            if (data.fatal) {
              switch (data.type) {
                case Hls.ErrorTypes.NETWORK_ERROR:
                  setStatus('reconnecting');
                  handleFailureAndRetry();
                  break;
                case Hls.ErrorTypes.MEDIA_ERROR:
                  hls.recoverMediaError();
                  break;
                default:
                  handleFailureAndRetry();
                  break;
              }
            }
          });
        } else if (audio.canPlayType('application/vnd.apple.mpegurl')) {
          audio.src = targetStreamUrl;
          attemptPlay();
        } else {
          handleFailureAndRetry();
        }
      } else {
        audio.src = targetStreamUrl;
        attemptPlay();
      }
    },
    [
      attachWebAudioGraph,
      buildStreamUrlWithCacheBuster,
      clearTimers,
      ensureAudioContextResumed,
      isMuted,
      persistGlobalStation,
      requestWakeLock,
      showToast,
      teardownCurrentAudio,
      updateMediaSession,
      volume,
    ]
  );

  // Stop / Pause active playback WITHOUT destroying the HTMLAudioElement or MediaSession
  // so Tesla OS retains the active media session (playbackState = 'paused', never 'none') and delivers the next steering wheel 'play' click
  const pausePlayback = useCallback(() => {
    playRequestIdRef.current += 1;
    userIntendedPlayingRef.current = false;
    storageService.setWasPlaying(false);
    clearTimers();
    releaseWakeLock();

    if (audioRef.current) {
      try {
        audioRef.current.pause();
      } catch {
        // Ignore audio pause error
      }
    }

    setStatus('paused');
    // Strictly preserve metadata and set playbackState = 'paused' (never 'none')
    updateMediaSession(currentStationRef.current, 'paused');
  }, [clearTimers, releaseWakeLock, updateMediaSession]);

  // Select a new station and play immediately (atomic switch)
  const handleSelectStation = useCallback(
    (station: Station) => {
      consecutiveFailuresRef.current[station.id] = 0;
      currentStationRef.current = station;
      setCurrentStation(station);
      storageService.setLastStationId(station.id);
      persistGlobalStation(station);

      const eq = eqSettingsRef.current;
      const tryCors =
        station.isHls || eq.low !== 0 || eq.mid !== 0 || eq.high !== 0;
      startPlayback(station, { isAutoResume: false, useCors: tryCors });
    },
    [persistGlobalStation, startPlayback]
  );

  // Resume or tune active station in currentStationRef:
  // 1) Immediately resume AudioContext & reactivate keep-alive oscillator (gain = 0.0001)
  // 2) If audioRef.current is already loaded for the active station, call audioRef.current.play() immediately
  //    (with automatic fallback to startPlayback if the live stream socket timed out while paused)
  const playCurrentStationFromRef = useCallback(async () => {
    const activeStation = currentStationRef.current;
    consecutiveFailuresRef.current[activeStation.id] = 0;
    userIntendedPlayingRef.current = true;
    storageService.setWasPlaying(true);

    // 1. Resume AudioContext and reactivate silent keep-alive bridge (gain = 0.0001)
    await ensureAudioContextResumed();
    requestWakeLock();

    // 2. Keep MediaSession active and set to 'playing'
    updateMediaSession(activeStation, 'playing');

    const existingAudio = audioRef.current;
    if (existingAudio && existingAudio.src) {
      try {
        if (hlsRef.current) {
          try {
            hlsRef.current.startLoad();
          } catch {
            // Ignore hls startLoad error
          }
        }
        await existingAudio.play();
        setStatus('playing');
        updateMediaSession(activeStation, 'playing');
        return;
      } catch {
        // Socket expired while paused -> seamlessly reload fresh live stream below
      }
    }

    const eq = eqSettingsRef.current;
    const tryCors =
      activeStation.isHls || eq.low !== 0 || eq.mid !== 0 || eq.high !== 0;
    startPlayback(activeStation, {
      isAutoResume: false,
      useCors: tryCors,
      bustCache: true,
    });
  }, [
    ensureAudioContextResumed,
    requestWakeLock,
    startPlayback,
    updateMediaSession,
  ]);

  const handleTogglePlay = useCallback(() => {
    if (
      status === 'playing' ||
      status === 'loading' ||
      status === 'reconnecting'
    ) {
      pausePlayback();
    } else {
      void playCurrentStationFromRef();
    }
  }, [pausePlayback, playCurrentStationFromRef, status]);

  // Navigate Previous / Next Station (also triggered by Tesla steering wheel buttons)
  const handlePrevStation = useCallback(() => {
    const healthyFallback = INITIAL_STATIONS.filter(
      (s) => !brokenStations[s.id]
    );
    const list =
      filteredStationsRef.current.length > 0
        ? filteredStationsRef.current
        : healthyFallback;
    if (list.length === 0) return;

    const activeId = currentStationRef.current.id;
    const idx = list.findIndex((s) => s.id === activeId);
    const prevIndex = idx <= 0 ? list.length - 1 : idx - 1;
    handleSelectStation(list[prevIndex]);
  }, [brokenStations, handleSelectStation]);

  const handleNextStation = useCallback(() => {
    const healthyFallback = INITIAL_STATIONS.filter(
      (s) => !brokenStations[s.id]
    );
    const list =
      filteredStationsRef.current.length > 0
        ? filteredStationsRef.current
        : healthyFallback;
    if (list.length === 0) return;

    const activeId = currentStationRef.current.id;
    const idx = list.findIndex((s) => s.id === activeId);
    const nextIndex = idx === -1 || idx >= list.length - 1 ? 0 : idx + 1;
    handleSelectStation(list[nextIndex]);
  }, [brokenStations, handleSelectStation]);

  // 1. Synchronized actionsRef updated on every render so MediaSession and hardware key listeners never hit stale closures
  const actionsRef = useRef({
    play: () => {
      void playCurrentStationFromRef();
    },
    pause: pausePlayback,
    togglePlay: handleTogglePlay,
    next: handleNextStation,
    prev: handlePrevStation,
  });

  actionsRef.current = {
    play: () => {
      void playCurrentStationFromRef();
    },
    pause: pausePlayback,
    togglePlay: handleTogglePlay,
    next: handleNextStation,
    prev: handlePrevStation,
  };

  // 2. Register Tesla Steering Wheel MediaSession Action Handlers & Hardware Media Keys Backup
  useEffect(() => {
    try {
      if ('mediaSession' in navigator) {
        // Initialize MediaSession metadata and keep playbackState = 'paused' (never 'none')
        updateMediaSession(currentStationRef.current, 'paused');

        navigator.mediaSession.setActionHandler('play', () => {
          actionsRef.current.play();
        });
        navigator.mediaSession.setActionHandler('pause', () => {
          actionsRef.current.pause();
        });
        navigator.mediaSession.setActionHandler('stop', () => {
          // Map 'stop' strictly to pause so the session is never closed or set to 'none'
          actionsRef.current.pause();
        });
        navigator.mediaSession.setActionHandler('previoustrack', () => {
          actionsRef.current.prev();
        });
        navigator.mediaSession.setActionHandler('nexttrack', () => {
          actionsRef.current.next();
        });
      }
    } catch {
      // Ignore unsupported mediaSession handlers
    }

    // Global Chromium / AVRCP hardware media key listener backup for Tesla steering wheel left scroll button
    const handleHardwareMediaKeys = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInputFocused =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'MediaPlayPause' || e.code === 'MediaPlayPause') {
        e.preventDefault();
        actionsRef.current.togglePlay();
      } else if (e.key === 'MediaPlay' || e.code === 'MediaPlay') {
        e.preventDefault();
        actionsRef.current.play();
      } else if (e.key === 'MediaPause' || e.code === 'MediaPause' || e.key === 'MediaStop') {
        e.preventDefault();
        actionsRef.current.pause();
      } else if (e.key === 'MediaTrackNext' || e.code === 'MediaTrackNext') {
        e.preventDefault();
        actionsRef.current.next();
      } else if (
        e.key === 'MediaTrackPrevious' ||
        e.code === 'MediaTrackPrevious'
      ) {
        e.preventDefault();
        actionsRef.current.prev();
      } else if (!isInputFocused && e.code === 'Space' && e.target === document.body) {
        e.preventDefault();
        actionsRef.current.togglePlay();
      }
    };

    window.addEventListener('keydown', handleHardwareMediaKeys);
    return () => {
      window.removeEventListener('keydown', handleHardwareMediaKeys);
    };
    // Registered strictly once on mount, reading from actionsRef.current
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Vehicle Entry Auto-Resume on Initial Mount
  useEffect(() => {
    const wasPlaying = storageService.getWasPlaying();
    if (wasPlaying) {
      startPlayback(currentStation, { isAutoResume: true });
    }
    return () => {
      teardownCurrentAudio();
    };
    // Only run on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Toggle favorite heart and save full station metadata into audiocar_saved_stations_v1
  const handleToggleFavorite = useCallback(
    (station: Station, e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      persistGlobalStation(station);
      setFavoriteIds((prev) => {
        const exists = prev.includes(station.id);
        const next = exists
          ? prev.filter((id) => id !== station.id)
          : [...prev, station.id];
        storageService.setFavoriteIds(next);
        return next;
      });
    },
    [persistGlobalStation]
  );

  // Add custom station by URL
  const handleAddCustomStation = useCallback(
    (newStation: Station) => {
      setCustomStations((prev) => {
        const next = [newStation, ...prev];
        storageService.setCustomStations(next);
        return next;
      });
      handleSelectStation(newStation);
    },
    [handleSelectStation]
  );

  // Delete custom station
  const handleDeleteCustomStation = useCallback(
    (stationId: string, e: React.MouseEvent) => {
      e.stopPropagation();
      setCustomStations((prev) => {
        const next = prev.filter((s) => s.id !== stationId);
        storageService.setCustomStations(next);
        return next;
      });
      if (currentStation.id === stationId) {
        const firstHealthy =
          INITIAL_STATIONS.find((s) => !brokenStations[s.id]) ||
          INITIAL_STATIONS[0];
        handleSelectStation(firstHealthy);
      }
    },
    [brokenStations, currentStation.id, handleSelectStation]
  );

  // Restore all hidden broken stations with a single tap
  const handleRestoreBrokenStations = useCallback(() => {
    consecutiveFailuresRef.current = {};
    setBrokenStations({});
    storageService.setBrokenStations({});
    showToast('Emisoras ocultas restauradas en la lista');
  }, [showToast]);

  const brokenCount = Object.keys(brokenStations).length;

  return (
    <div className="h-[100dvh] w-full max-w-full flex flex-col bg-[#F4F6F9] dark:bg-[#121316] text-[#0F172A] dark:text-slate-100 select-none overflow-hidden relative">
      {/* Compact Automotive Top Header Bar */}
      <HeaderBar
        status={status}
        themeMode={themeMode}
        onToggleTheme={() =>
          setThemeMode((prev) => {
            if (prev === 'auto') return 'day';
            if (prev === 'day') return 'night';
            return 'auto';
          })
        }
        onOpenEQ={() => setIsEQOpen(true)}
        eqSettings={eqSettings}
        onHome={() => {
          window.location.href = 'https://audio-car.es';
        }}
      />

      {/* Discreet Automotive Toast Alert for Auto-Hidden Broken Stations */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-2xl bg-[#0F172A] dark:bg-[#1C1E22] text-white border border-amber-500/40 shadow-xl flex items-center gap-2.5 text-xs sm:text-sm font-semibold"
        >
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Main Cabin Layout:
          - Narrow / Phone / Portrait (<768px or portrait <1024px): Both blocks visible simultaneously in vertical stack (Compact Player on top order-1 + Scrollable Station List below order-2 flex-1)
          - Panoramic 2-Column (isLandscapeWide: >=1024px OR Tablet Landscape >=740x480): Left Panel 50% (Stations order-1) / Right Panel 50% (Main Player order-2)
      */}
      <main
        className={`flex-1 min-h-0 w-full max-w-[1920px] mx-auto p-2 sm:p-4 lg:p-6 flex ${
          isLandscapeWide ? 'flex-row' : 'flex-col'
        } gap-2.5 sm:gap-4 lg:gap-6 overflow-hidden`}
      >
        {/* Top in Mobile (order-1, compact ~42% height) / Right Panel in Panoramic (50%, order-2) */}
        <div
          className={`flex flex-col overflow-hidden ${
            isLandscapeWide
              ? 'w-[50%] h-full order-2'
              : 'w-full shrink-0 order-1'
          }`}
        >
          <MainPlayer
            station={currentStation}
            status={status}
            onTogglePlay={handleTogglePlay}
            onPrevStation={handlePrevStation}
            onNextStation={handleNextStation}
            volume={volume}
            isMuted={isMuted}
            onVolumeChange={(v) => {
              setIsMuted(false);
              setVolume(v);
            }}
            onToggleMute={() => setIsMuted((m) => !m)}
            isFavorite={favoriteIds.includes(currentStation.id)}
            onToggleFavorite={() => handleToggleFavorite(currentStation)}
            listeningSeconds={playtimeMap[currentStation.id] || 0}
            analyser={analyserState}
            isWebAudioActive={isWebAudioActive}
            isDayMode={themeMode === 'day'}
            eqSettings={eqSettings}
            onOpenEQ={() => setIsEQOpen(true)}
            onRetryPlay={() => {
              consecutiveFailuresRef.current[currentStation.id] = 0;
              startPlayback(currentStation, { isAutoResume: false });
            }}
            isLandscapeWide={isLandscapeWide}
            audioRef={audioRef}
          />
        </div>

        {/* Bottom in Mobile (order-2, flex-1 scrollable) / Left Panel in Panoramic (50%, order-1) */}
        <div
          className={`flex flex-col overflow-hidden ${
            isLandscapeWide
              ? 'w-[50%] h-full order-1'
              : 'w-full flex-1 min-h-0 order-2'
          }`}
        >
          <StationBrowser
            stations={filteredStations}
            currentStation={currentStation}
            status={status}
            selectedGenre={selectedGenre}
            onSelectGenre={setSelectedGenre}
            selectedCountry={selectedCountry}
            onSelectCountry={setSelectedCountry}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onSelectStation={handleSelectStation}
            favoriteIds={favoriteIds}
            onToggleFavorite={handleToggleFavorite}
            playtimeMap={playtimeMap}
            onOpenAddModal={() => setIsAddModalOpen(true)}
            onDeleteCustomStation={handleDeleteCustomStation}
            isApiLoading={isApiLoading}
            brokenCount={brokenCount}
            onRestoreBrokenStations={handleRestoreBrokenStations}
          />
        </div>
      </main>

      {/* 3-Band Equalizer Modal */}
      <EqualizerModal
        isOpen={isEQOpen}
        onClose={() => setIsEQOpen(false)}
        eqSettings={eqSettings}
        onChangeEQ={setEqSettings}
        isWebAudioActive={isWebAudioActive}
      />

      {/* Add Custom Station by URL Modal */}
      <AddStationModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onAddStation={handleAddCustomStation}
      />
    </div>
  );
}
