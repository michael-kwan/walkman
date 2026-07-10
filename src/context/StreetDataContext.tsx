import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  MapBounds,
  clearTileCache,
  getCachedTileCount,
} from '../services/streetTiles';
import { GlobalStreetStats, getGlobalStreetStats } from '../services/streetStats';

interface StreetDataContextValue {
  loading: boolean;
  error: string | null;
  dbReady: boolean;
  storageMode: 'indexeddb';
  cachedCount: number;
  globalStats: GlobalStreetStats | null;
  loadingStats: boolean;
  updateBounds: (bounds: MapBounds, zoom: number) => void;
  clearCache: () => Promise<void>;
}

const StreetDataContext = createContext<StreetDataContextValue | null>(null);

export function StreetDataProvider({ children }: { children: React.ReactNode }) {
  const [error, setError] = useState<string | null>(null);
  const [dbReady, setDbReady] = useState(false);
  const [cachedCount, setCachedCount] = useState(0);
  const [globalStats, setGlobalStats] = useState<GlobalStreetStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const cachedCountTimer = useRef<number | null>(null);

  useEffect(() => {
    async function init() {
      try {
        setCachedCount(await getCachedTileCount());
        setDbReady(true);
      } catch (e) {
        console.error('Failed to initialize tile cache:', e);
        setError('Failed to initialize street tile cache');
      }
    }

    init();
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadGlobalStats() {
      setLoadingStats(true);
      try {
        const stats = await getGlobalStreetStats();
        if (!cancelled) {
          setGlobalStats(stats);
        }
      } catch (e) {
        console.error('Failed to load citywide street stats:', e);
        if (!cancelled) {
          setError(e instanceof Error ? e.message : 'Failed to load citywide street stats');
        }
      } finally {
        if (!cancelled) {
          setLoadingStats(false);
        }
      }
    }

    loadGlobalStats();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (cachedCountTimer.current !== null) {
        window.clearTimeout(cachedCountTimer.current);
      }
    };
  }, []);

  const updateBounds = useCallback((_bounds: MapBounds, _zoom: number) => {
    if (!dbReady) return;
    if (cachedCountTimer.current !== null) {
      window.clearTimeout(cachedCountTimer.current);
    }

    cachedCountTimer.current = window.setTimeout(async () => {
      try {
        setCachedCount(await getCachedTileCount());
      } catch (e) {
        console.warn('Failed to refresh cached tile count:', e);
      } finally {
        cachedCountTimer.current = null;
      }
    }, 700);
  }, [dbReady]);

  const clearCache = useCallback(async () => {
    await clearTileCache();
    setCachedCount(0);
  }, []);

  return (
    <StreetDataContext.Provider
      value={{
        loading: false,
        error,
        dbReady,
        storageMode: 'indexeddb',
        cachedCount,
        globalStats,
        loadingStats,
        updateBounds,
        clearCache,
      }}
    >
      {children}
    </StreetDataContext.Provider>
  );
}

export function useStreetData() {
  const context = useContext(StreetDataContext);
  if (!context) {
    throw new Error('useStreetData must be used within StreetDataProvider');
  }
  return context;
}
