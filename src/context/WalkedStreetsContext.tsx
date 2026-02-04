import React, { createContext, useContext, useReducer, useEffect, useCallback } from 'react';
import { AppState, AppAction, HistoryEntry } from '../types';
import { saveToLocalStorage, loadFromLocalStorage } from '../utils/storage';

interface WalkedStreetsContextValue {
  walkedIds: Set<string>;
  toggleStreet: (streetId: string, streetName: string) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  loadData: (walkedIds: string[]) => void;
  mergeData: (walkedIds: string[]) => void;
  clearData: () => void;
  lastAction: HistoryEntry | null;
}

const WalkedStreetsContext = createContext<WalkedStreetsContextValue | null>(null);

const MAX_HISTORY = 100;

function reducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'TOGGLE_STREET': {
      const newWalkedIds = new Set(state.walkedIds);
      const wasWalked = newWalkedIds.has(action.streetId);

      if (wasWalked) {
        newWalkedIds.delete(action.streetId);
      } else {
        newWalkedIds.add(action.streetId);
      }

      const newHistory = state.history.slice(0, state.historyIndex + 1);
      newHistory.push({
        walkedIds: Array.from(newWalkedIds),
        action: wasWalked ? 'remove' : 'add',
        streetId: action.streetId,
        streetName: action.streetName,
      });

      if (newHistory.length > MAX_HISTORY) {
        newHistory.shift();
      }

      return {
        walkedIds: newWalkedIds,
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
        history: [{ walkedIds: action.walkedIds, action: 'add', streetId: '', streetName: 'Loaded data' }],
        historyIndex: 0,
        lastUpdated: new Date().toISOString(),
      };
    }

    case 'MERGE': {
      const merged = new Set([...state.walkedIds, ...action.walkedIds]);
      const newHistory = [...state.history];
      newHistory.push({
        walkedIds: Array.from(merged),
        action: 'add',
        streetId: '',
        streetName: `Merged ${action.walkedIds.length} streets`,
      });
      return {
        walkedIds: merged,
        history: newHistory,
        historyIndex: newHistory.length - 1,
        lastUpdated: new Date().toISOString(),
      };
    }

    case 'CLEAR': {
      return {
        walkedIds: new Set(),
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
  const walkedIds = loaded ? new Set(loaded) : new Set<string>();
  return {
    walkedIds,
    history: [{ walkedIds: loaded || [], action: 'add', streetId: '', streetName: 'Initial load' }],
    historyIndex: 0,
    lastUpdated: new Date().toISOString(),
  };
}

export function WalkedStreetsProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(reducer, null, getInitialState);

  useEffect(() => {
    saveToLocalStorage(state.walkedIds);
  }, [state.walkedIds]);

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

  const toggleStreet = useCallback((streetId: string, streetName: string) => {
    dispatch({ type: 'TOGGLE_STREET', streetId, streetName });
  }, []);

  const undo = useCallback(() => dispatch({ type: 'UNDO' }), []);
  const redo = useCallback(() => dispatch({ type: 'REDO' }), []);
  const loadData = useCallback((walkedIds: string[]) => dispatch({ type: 'LOAD', walkedIds }), []);
  const mergeData = useCallback((walkedIds: string[]) => dispatch({ type: 'MERGE', walkedIds }), []);
  const clearData = useCallback(() => dispatch({ type: 'CLEAR' }), []);

  const canUndo = state.historyIndex > 0;
  const canRedo = state.historyIndex < state.history.length - 1;
  const lastAction = state.historyIndex > 0 ? state.history[state.historyIndex] : null;

  return (
    <WalkedStreetsContext.Provider
      value={{
        walkedIds: state.walkedIds,
        toggleStreet,
        undo,
        redo,
        canUndo,
        canRedo,
        loadData,
        mergeData,
        clearData,
        lastAction,
      }}
    >
      {children}
    </WalkedStreetsContext.Provider>
  );
}

export function useWalkedStreets() {
  const context = useContext(WalkedStreetsContext);
  if (!context) {
    throw new Error('useWalkedStreets must be used within WalkedStreetsProvider');
  }
  return context;
}
