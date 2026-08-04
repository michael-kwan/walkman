import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { loadCitiBikeDataset, loadCitiBikeStationRoutes } from '../services/citiBike';
import {
  CitiBikeDataset,
  CitiBikeDirection,
  CitiBikeFlow,
  CitiBikeStation,
  CitiBikeStationRoutes,
} from '../types/citiBike';

interface CitiBikeContextValue {
  visible: boolean;
  loading: boolean;
  error: string | null;
  dataset: CitiBikeDataset | null;
  selectedStationId: string | null;
  selectedStation: CitiBikeStation | null;
  direction: CitiBikeDirection;
  hoveredFlowStationId: string | null;
  selectedFlowStationId: string | null;
  flows: CitiBikeFlow[];
  routesLoading: boolean;
  routesError: string | null;
  toggleVisible: () => void;
  selectStation: (stationId: string) => void;
  clearStation: () => void;
  setDirection: (direction: CitiBikeDirection) => void;
  hoverFlowStation: (stationId: string | null) => void;
  selectFlowStation: (stationId: string) => void;
}

const CitiBikeContext = createContext<CitiBikeContextValue | null>(null);

export function CitiBikeProvider({ children }: { children: React.ReactNode }) {
  const [visible, setVisible] = useState(false);
  const [dataset, setDataset] = useState<CitiBikeDataset | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedStationId, setSelectedStationId] = useState<string | null>(null);
  const [direction, setDirection] = useState<CitiBikeDirection>('departures');
  const [hoveredFlowStationId, setHoveredFlowStationId] = useState<string | null>(null);
  const [selectedFlowStationId, setSelectedFlowStationId] = useState<string | null>(null);
  const [stationRoutes, setStationRoutes] = useState<CitiBikeStationRoutes | null>(null);
  const [routesLoading, setRoutesLoading] = useState(false);
  const [routesError, setRoutesError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || dataset) return;

    let cancelled = false;
    setLoading(true);
    setError(null);
    loadCitiBikeDataset()
      .then(nextDataset => {
        if (!cancelled) setDataset(nextDataset);
      })
      .catch(cause => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : 'Unable to load Citi Bike data');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [dataset, visible]);

  const selectedStation = useMemo(
    () => dataset?.stations.find(station => station.id === selectedStationId) ?? null,
    [dataset, selectedStationId]
  );

  useEffect(() => {
    if (!dataset || !selectedStationId) {
      setStationRoutes(null);
      setRoutesLoading(false);
      setRoutesError(null);
      return;
    }

    let cancelled = false;
    setRoutesLoading(true);
    setRoutesError(null);
    loadCitiBikeStationRoutes(dataset, selectedStationId)
      .then(routes => {
        if (!cancelled) setStationRoutes(routes);
      })
      .catch(cause => {
        if (!cancelled) {
          setRoutesError(cause instanceof Error ? cause.message : 'Unable to load station routes');
        }
      })
      .finally(() => {
        if (!cancelled) setRoutesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [dataset, selectedStationId]);

  const flows = useMemo(
    () => direction === 'departures' ? stationRoutes?.outbound ?? [] : stationRoutes?.inbound ?? [],
    [direction, stationRoutes]
  );

  const toggleVisible = useCallback(() => {
    setVisible(current => {
      if (current) {
        setSelectedStationId(null);
        setHoveredFlowStationId(null);
        setSelectedFlowStationId(null);
        setStationRoutes(null);
      }
      return !current;
    });
  }, []);

  const selectStation = useCallback((stationId: string) => {
    setSelectedStationId(current => current === stationId ? null : stationId);
    setDirection('departures');
    setHoveredFlowStationId(null);
    setSelectedFlowStationId(null);
    setStationRoutes(null);
  }, []);

  const clearStation = useCallback(() => {
    setSelectedStationId(null);
    setHoveredFlowStationId(null);
    setSelectedFlowStationId(null);
    setStationRoutes(null);
  }, []);

  const changeDirection = useCallback((nextDirection: CitiBikeDirection) => {
    setDirection(nextDirection);
    setHoveredFlowStationId(null);
    setSelectedFlowStationId(null);
  }, []);

  const hoverFlowStation = useCallback((stationId: string | null) => {
    setHoveredFlowStationId(stationId);
  }, []);

  const selectFlowStation = useCallback((stationId: string) => {
    setSelectedFlowStationId(current => current === stationId ? null : stationId);
  }, []);

  return (
    <CitiBikeContext.Provider value={{
      visible,
      loading,
      error,
      dataset,
      selectedStationId,
      selectedStation,
      direction,
      hoveredFlowStationId,
      selectedFlowStationId,
      flows,
      routesLoading,
      routesError,
      toggleVisible,
      selectStation,
      clearStation,
      setDirection: changeDirection,
      hoverFlowStation,
      selectFlowStation,
    }}>
      {children}
    </CitiBikeContext.Provider>
  );
}

export function useCitiBike() {
  const context = useContext(CitiBikeContext);
  if (!context) {
    throw new Error('useCitiBike must be used within CitiBikeProvider');
  }
  return context;
}
