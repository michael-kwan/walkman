import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { StreetSegment } from '../types';
import {
  MapBounds,
  clearTileCache,
  getCachedTileCount,
  getStreetsForBounds,
} from '../services/streetTiles';

interface PendingRequest {
  bounds: MapBounds;
  zoom: number;
}

interface StreetDataContextValue {
  streets: StreetSegment[];
  loading: boolean;
  error: string | null;
  dbReady: boolean;
  storageMode: 'indexeddb';
  cachedCount: number;
  updateBounds: (bounds: MapBounds, zoom: number) => void;
  clearCache: () => Promise<void>;
}

const StreetDataContext = createContext<StreetDataContextValue | null>(null);

export function StreetDataProvider({ children }: { children: React.ReactNode }) {
  const [streets, setStreets] = useState<StreetSegment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dbReady, setDbReady] = useState(false);
  const [cachedCount, setCachedCount] = useState(0);
  const isFetching = useRef(false);
  const pendingRequest = useRef<PendingRequest | null>(null);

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

  const loadStreets = useCallback(async () => {
    if (!dbReady || isFetching.current) return;

    isFetching.current = true;
    setLoading(true);
    setError(null);

    try {
      while (pendingRequest.current) {
        const request = pendingRequest.current;
        pendingRequest.current = null;
        const visibleStreets = await getStreetsForBounds(request.bounds, request.zoom);

        if (!pendingRequest.current) {
          setStreets(visibleStreets);
          setCachedCount(await getCachedTileCount());
        }
      }
    } catch (e) {
      console.error('Failed to load street tiles:', e);
      setError(e instanceof Error ? e.message : 'Failed to load street tiles');
    } finally {
      setLoading(false);
      isFetching.current = false;

      if (pendingRequest.current) {
        loadStreets();
      }
    }
  }, [dbReady]);

  useEffect(() => {
    if (dbReady && pendingRequest.current) {
      loadStreets();
    }
  }, [dbReady, loadStreets]);

  const updateBounds = useCallback((bounds: MapBounds, zoom: number) => {
    pendingRequest.current = { bounds, zoom };
    loadStreets();
  }, [loadStreets]);

  const clearCache = useCallback(async () => {
    await clearTileCache();
    setStreets([]);
    setCachedCount(0);
  }, []);

  return (
    <StreetDataContext.Provider
      value={{
        streets,
        loading,
        error,
        dbReady,
        storageMode: 'indexeddb',
        cachedCount,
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
