import React, { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react';
import { StreetSegment } from '../types';
import * as duckdbService from '../services/duckdb';

interface Bounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

interface StreetDataContextValue {
  streets: StreetSegment[];
  loading: boolean;
  error: string | null;
  dbReady: boolean;
  cachedCount: number;
  updateBounds: (bounds: Bounds) => void;
  clearCache: () => Promise<void>;
}

const StreetDataContext = createContext<StreetDataContextValue | null>(null);

// NYC ArcGIS Feature Service - LION (Street Centerlines)
const ARCGIS_API = 'https://services5.arcgis.com/GfwWNkhOj9bNBqoJ/arcgis/rest/services/LION/FeatureServer/0/query';

interface ArcGISFeature {
  attributes: {
    PhysicalID?: number;
    Street?: string;
    SAFStreetName?: string;
    LBoro?: number;
    RBoro?: number;
    SegmentID?: string;
    Shape__Length?: number;
    FeatureTyp?: string;
  };
  geometry?: {
    paths: number[][][];
  };
}

interface ArcGISResponse {
  features: ArcGISFeature[];
  exceededTransferLimit?: boolean;
}

function parseGeometry(geometry: { paths: number[][][] } | undefined): [number, number][] {
  if (!geometry || !geometry.paths || geometry.paths.length === 0) return [];
  const allPoints: [number, number][] = [];
  for (const path of geometry.paths) {
    for (const point of path) {
      allPoints.push([point[1], point[0]]);
    }
  }
  return allPoints;
}

function getBoundsKey(b: Bounds): string {
  // Use coarser grid (0.01 degree ≈ 1km) to reduce fetch granularity
  return `${(Math.floor(b.south * 100) / 100).toFixed(2)},${(Math.floor(b.west * 100) / 100).toFixed(2)},${(Math.ceil(b.north * 100) / 100).toFixed(2)},${(Math.ceil(b.east * 100) / 100).toFixed(2)}`;
}

export function StreetDataProvider({ children }: { children: React.ReactNode }) {
  const [streets, setStreets] = useState<StreetSegment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dbReady, setDbReady] = useState(false);
  const [cachedCount, setCachedCount] = useState(0);
  const isFetching = useRef(false);
  const currentBounds = useRef<Bounds | null>(null);

  useEffect(() => {
    async function init() {
      try {
        await duckdbService.ensureInitialized();
        const count = await duckdbService.getStreetCount();
        setCachedCount(count);
        setDbReady(true);
        console.log(`DuckDB ready with ${count} cached streets`);
      } catch (e) {
        console.error('Failed to initialize DuckDB:', e);
        setError('Failed to initialize local database');
      }
    }
    init();
  }, []);

  // Load streets from DuckDB for current viewport only
  const loadStreetsForBounds = useCallback(async (b: Bounds) => {
    if (!dbReady) return;

    const cached = await duckdbService.getStreetsInBounds(b.north, b.south, b.east, b.west);
    setStreets(cached);
  }, [dbReady]);

  const fetchStreets = useCallback(async (b: Bounds) => {
    if (!dbReady) return;

    currentBounds.current = b;
    const boundsKey = getBoundsKey(b);

    // Check if we already fetched this area
    const alreadyFetched = await duckdbService.hasBeenFetched(boundsKey);

    if (alreadyFetched) {
      // Just load from DuckDB for current viewport
      await loadStreetsForBounds(b);
      return;
    }

    if (isFetching.current) {
      return; // Don't queue, just skip - user will pan again
    }

    isFetching.current = true;
    setLoading(true);
    setError(null);

    const geometryEnvelope = JSON.stringify({
      xmin: b.west,
      ymin: b.south,
      xmax: b.east,
      ymax: b.north,
      spatialReference: { wkid: 4326 }
    });

    const params = new URLSearchParams({
      where: '1=1',
      geometry: geometryEnvelope,
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      outFields: 'PhysicalID,Street,LBoro,RBoro,FeatureTyp,Shape__Length',
      returnGeometry: 'true',
      outSR: '4326',
      f: 'json',
      resultRecordCount: '5000',
    });

    try {
      const response = await fetch(`${ARCGIS_API}?${params.toString()}`);

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const data: ArcGISResponse = await response.json();

      if (data.features === undefined) {
        console.error('Full response:', data);
        throw new Error('Unexpected response format from ArcGIS');
      }

      const newStreets: StreetSegment[] = [];

      for (const feature of data.features) {
        const attrs = feature.attributes;
        if (!attrs.PhysicalID || !feature.geometry) continue;
        if (attrs.FeatureTyp && attrs.FeatureTyp !== '0') continue;

        const geometry = parseGeometry(feature.geometry);
        if (geometry.length < 2) continue;

        newStreets.push({
          id: String(attrs.PhysicalID),
          name: attrs.Street?.trim() || 'Unnamed Street',
          borough: attrs.LBoro || attrs.RBoro || 0,
          geometry,
          lengthFt: attrs.Shape__Length || 0,
        });
      }

      // Store in DuckDB
      await duckdbService.insertStreets(newStreets);
      await duckdbService.markBoundsFetched(boundsKey);

      const count = await duckdbService.getStreetCount();
      setCachedCount(count);

      // Load only current viewport from DuckDB
      await loadStreetsForBounds(b);

      console.log(`Fetched ${newStreets.length} streets, total in DB: ${count}`);

      if (data.exceededTransferLimit) {
        console.warn('ArcGIS transfer limit exceeded - zoom in for more detail');
      }
    } catch (err) {
      console.error('Failed to fetch streets:', err);
      setError(err instanceof Error ? err.message : 'Failed to fetch streets');
    } finally {
      setLoading(false);
      isFetching.current = false;
    }
  }, [dbReady, loadStreetsForBounds]);

  const updateBounds = useCallback((bounds: Bounds) => {
    fetchStreets(bounds);
  }, [fetchStreets]);

  const clearCache = useCallback(async () => {
    await duckdbService.clearDatabase();
    setStreets([]);
    setCachedCount(0);
    console.log('Cache cleared');
  }, []);

  return (
    <StreetDataContext.Provider value={{ streets, loading, error, dbReady, cachedCount, updateBounds, clearCache }}>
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
