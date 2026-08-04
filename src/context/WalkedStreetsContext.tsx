import React, { createContext, useContext, useReducer, useEffect, useCallback, useRef } from 'react';
import {
  AppState,
  AppAction,
  HistoryEntry,
  StreetSegment,
  StreetSummary,
  expandWalkedId,
  expandWalkedIds,
  getStreetMatchIds,
  getStreetSummaries,
  getStreetWalkIds,
} from '../types';
import { saveToLocalStorage, loadFromLocalStorage } from '../utils/storage';
import { fetchStreetSummariesForWalkIds } from '../services/streetStats';

interface WalkedStreetsContextValue {
  walkedIds: Set<string>;
  walkedStreetSummaries: Map<string, StreetSummary>;
  toggleStreet: (street: StreetSegment) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  loadData: (walkedIds: string[], streetSummaries?: StreetSummary[]) => void;
  mergeData: (walkedIds: string[], streetSummaries?: StreetSummary[]) => void;
  registerStreetSummaries: (streetSummaries: StreetSummary[]) => void;
  clearData: () => void;
  lastAction: HistoryEntry | null;
}

const WalkedStreetsContext = createContext<WalkedStreetsContextValue | null>(null);

const MAX_HISTORY = 100;

function reducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'TOGGLE_STREET': {
      const newWalkedIds = new Set(state.walkedIds);
      const streetIds = getStreetWalkIds(action.street);
      const streetMatchIds = new Set(getStreetMatchIds(action.street));
      const wasWalked = getStreetMatchIds(action.street).some(id => expandWalkedIds(newWalkedIds).has(id));
      const walkedStreetSummaries = mergeStreetSummaries(
        state.walkedStreetSummaries,
        getStreetSummaries(action.street)
      );

      if (wasWalked) {
        for (const walkedId of Array.from(newWalkedIds)) {
          if (expandWalkedId(walkedId).some(id => streetMatchIds.has(id))) {
            newWalkedIds.delete(walkedId);
          }
        }
      } else {
        for (const streetId of streetIds) {
          newWalkedIds.add(streetId);
        }
      }

      const newHistory = state.history.slice(0, state.historyIndex + 1);
      newHistory.push({
        walkedIds: Array.from(newWalkedIds),
        action: wasWalked ? 'remove' : 'add',
        streetId: streetIds[0] ?? action.street.id,
        streetName: action.street.name,
      });

      if (newHistory.length > MAX_HISTORY) {
        newHistory.shift();
      }

      return {
        walkedIds: newWalkedIds,
        walkedStreetSummaries,
        history: newHistory,
        historyIndex: newHistory.length - 1,
        lastUpdated: new Date().toISOString(),
      };
    }

    case 'UNDO': {
      if (state.historyIndex <= 0) return state;
      const prevIndex = state.historyIndex - 1;
      const prevEntry = state.history[prevIndex];
      return {
        ...state,
        walkedIds: new Set(prevEntry.walkedIds),
        historyIndex: prevIndex,
        lastUpdated: new Date().toISOString(),
      };
    }

    case 'REDO': {
      if (state.historyIndex >= state.history.length - 1) return state;
      const nextIndex = state.historyIndex + 1;
      const nextEntry = state.history[nextIndex];
      return {
        ...state,
        walkedIds: new Set(nextEntry.walkedIds),
        historyIndex: nextIndex,
        lastUpdated: new Date().toISOString(),
      };
    }

    case 'LOAD': {
      const walkedIds = new Set(action.walkedIds);
      return {
        walkedIds,
        walkedStreetSummaries: mergeStreetSummaries(new Map(), action.streetSummaries || []),
        history: [{ walkedIds: action.walkedIds, action: 'add', streetId: '', streetName: 'Loaded data' }],
        historyIndex: 0,
        lastUpdated: new Date().toISOString(),
      };
    }

    case 'MERGE': {
      const merged = new Set([...state.walkedIds, ...action.walkedIds]);
      const newHistory = [...state.history];
      const walkedStreetSummaries = mergeStreetSummaries(
        state.walkedStreetSummaries,
        action.streetSummaries || []
      );
      newHistory.push({
        walkedIds: Array.from(merged),
        action: 'add',
        streetId: '',
        streetName: `Merged ${action.walkedIds.length} streets`,
      });
      return {
        walkedIds: merged,
        walkedStreetSummaries,
        history: newHistory,
        historyIndex: newHistory.length - 1,
        lastUpdated: new Date().toISOString(),
      };
    }

    case 'REGISTER_STREET_SUMMARIES': {
      if (action.streetSummaries.length === 0) return state;

      return {
        ...state,
        walkedStreetSummaries: mergeStreetSummaries(
          state.walkedStreetSummaries,
          action.streetSummaries
        ),
        lastUpdated: new Date().toISOString(),
      };
    }

    case 'CLEAR': {
      return {
        walkedIds: new Set(),
        walkedStreetSummaries: state.walkedStreetSummaries,
        history: [{ walkedIds: [], action: 'remove', streetId: '', streetName: 'Cleared all' }],
        historyIndex: 0,
        lastUpdated: new Date().toISOString(),
      };
    }

    default:
      return state;
  }
}

function getInitialState(): AppState {
  const loaded = loadFromLocalStorage();
  const walkedIds = loaded ? new Set(loaded.walkedIds) : new Set<string>();
  return {
    walkedIds,
    walkedStreetSummaries: mergeStreetSummaries(new Map(), loaded?.streetSummaries || []),
    history: [{ walkedIds: loaded?.walkedIds || [], action: 'add', streetId: '', streetName: 'Initial load' }],
    historyIndex: 0,
    lastUpdated: new Date().toISOString(),
  };
}

export function WalkedStreetsProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(reducer, null, getInitialState);
  const summaryHydrationInFlight = useRef(new Set<string>());

  useEffect(() => {
    saveToLocalStorage(state.walkedIds, state.walkedStreetSummaries);
  }, [state.walkedIds, state.walkedStreetSummaries]);

  useEffect(() => {
    const missingIds = Array.from(state.walkedIds).filter(id => {
      const summary = state.walkedStreetSummaries.get(id);
      return (!summary || !summary.hydrated) && !summaryHydrationInFlight.current.has(id);
    });

    if (missingIds.length === 0) return;

    for (const id of missingIds) {
      summaryHydrationInFlight.current.add(id);
    }

    let cancelled = false;
    fetchStreetSummariesForWalkIds(missingIds)
      .then(streetSummaries => {
        if (!cancelled && streetSummaries.length > 0) {
          dispatch({ type: 'REGISTER_STREET_SUMMARIES', streetSummaries });
        }
      })
      .catch(error => {
        console.warn('Failed to hydrate walked street summaries:', error);
      })
      .finally(() => {
        for (const id of missingIds) {
          summaryHydrationInFlight.current.delete(id);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [state.walkedIds, state.walkedStreetSummaries]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'z') {
        if (e.shiftKey) {
          e.preventDefault();
          dispatch({ type: 'REDO' });
        } else {
          e.preventDefault();
          dispatch({ type: 'UNDO' });
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const toggleStreet = useCallback((street: StreetSegment) => {
    dispatch({ type: 'TOGGLE_STREET', street });
  }, []);

  const undo = useCallback(() => dispatch({ type: 'UNDO' }), []);
  const redo = useCallback(() => dispatch({ type: 'REDO' }), []);
  const loadData = useCallback(
    (walkedIds: string[], streetSummaries?: StreetSummary[]) => {
      dispatch({ type: 'LOAD', walkedIds, streetSummaries });
    },
    []
  );
  const mergeData = useCallback(
    (walkedIds: string[], streetSummaries?: StreetSummary[]) => {
      dispatch({ type: 'MERGE', walkedIds, streetSummaries });
    },
    []
  );
  const registerStreetSummaries = useCallback((streetSummaries: StreetSummary[]) => {
    dispatch({ type: 'REGISTER_STREET_SUMMARIES', streetSummaries });
  }, []);
  const clearData = useCallback(() => dispatch({ type: 'CLEAR' }), []);

  const canUndo = state.historyIndex > 0;
  const canRedo = state.historyIndex < state.history.length - 1;
  const lastAction = state.historyIndex > 0 ? state.history[state.historyIndex] : null;

  return (
    <WalkedStreetsContext.Provider
      value={{
        walkedIds: state.walkedIds,
        walkedStreetSummaries: state.walkedStreetSummaries,
        toggleStreet,
        undo,
        redo,
        canUndo,
        canRedo,
        loadData,
        mergeData,
        registerStreetSummaries,
        clearData,
        lastAction,
      }}
    >
      {children}
    </WalkedStreetsContext.Provider>
  );
}

function mergeStreetSummaries(
  current: Map<string, StreetSummary>,
  streetSummaries: StreetSummary[]
): Map<string, StreetSummary> {
  if (streetSummaries.length === 0) return current;

  const merged = new Map(current);

  for (const summary of streetSummaries) {
    const existing = merged.get(summary.id);
    if (!existing || summary.lengthFt > existing.lengthFt || (summary.hydrated && !existing.hydrated)) {
      merged.set(summary.id, summary);
    } else if (existing.lengthFt === summary.lengthFt) {
      merged.set(summary.id, {
        ...existing,
        name: existing.name || summary.name,
        borough: existing.borough || summary.borough,
        segmentCount: Math.max(existing.segmentCount || 1, summary.segmentCount || 1),
        hydrated: existing.hydrated || summary.hydrated,
      });
    }
  }

  return merged;
}

export function useWalkedStreets() {
  const context = useContext(WalkedStreetsContext);
  if (!context) {
    throw new Error('useWalkedStreets must be used within WalkedStreetsProvider');
  }
  return context;
}
