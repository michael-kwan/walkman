import { useMemo } from 'react';
import { useWalkedStreets } from '../../context/WalkedStreetsContext';
import { useStreetData } from '../../context/StreetDataContext';
import {
  calculateStableBoroughStats,
  calculateStableOverallStats,
} from '../../services/streetStats';
import { formatDistance } from '../../utils/stats';
import { BoroughStats } from './BoroughStats';

interface StatsPanelProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

export function StatsPanel({ darkMode, onToggleDarkMode }: StatsPanelProps) {
  const { walkedIds, walkedStreetSummaries, undo, redo, canUndo, canRedo, lastAction } = useWalkedStreets();
  const { dbReady, storageMode, cachedCount, clearCache, globalStats, loadingStats } = useStreetData();

  const overallStats = useMemo(
    () => calculateStableOverallStats(walkedIds, walkedStreetSummaries, globalStats),
    [walkedIds, walkedStreetSummaries, globalStats]
  );

  const boroughStats = useMemo(
    () => calculateStableBoroughStats(walkedIds, walkedStreetSummaries, globalStats),
    [walkedIds, walkedStreetSummaries, globalStats]
  );

  return (
    <div className="bg-white dark:bg-gray-900 h-full overflow-y-auto p-4">
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-xl font-bold text-gray-900 dark:text-white">NYC Street Walker</h1>
        <button
          onClick={onToggleDarkMode}
          className="p-2 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-700"
          title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {darkMode ? '☀️' : '🌙'}
        </button>
      </div>

      {/* Undo/Redo */}
      <div className="flex gap-2 mb-4">
        <button
          onClick={undo}
          disabled={!canUndo}
          className="flex-1 px-3 py-2 text-sm bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed"
          title="Undo (Ctrl+Z)"
        >
          ↶ Undo
        </button>
        <button
          onClick={redo}
          disabled={!canRedo}
          className="flex-1 px-3 py-2 text-sm bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed"
          title="Redo (Ctrl+Shift+Z)"
        >
          ↷ Redo
        </button>
      </div>

      {lastAction && lastAction.streetName && (
        <div className="mb-4 text-sm text-gray-600 dark:text-gray-400">
          Last: {lastAction.action === 'add' ? 'Marked' : 'Unmarked'} {lastAction.streetName}
        </div>
      )}

      {/* Overall Progress */}
      <div className="mb-6">
        <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-2">Overall Progress</h2>
        <div className="bg-gray-100 dark:bg-gray-800 rounded-lg p-4">
          <div className="text-3xl font-bold text-green-600 dark:text-green-400 mb-1">
            {overallStats.percentage.toFixed(1)}%
          </div>
          <div className="text-sm text-gray-600 dark:text-gray-400">
            {formatDistance(overallStats.walkedLength)} / {formatDistance(overallStats.totalLength)}
          </div>
          <div className="text-sm text-gray-600 dark:text-gray-400">
            {overallStats.walkedCount.toLocaleString()} / {overallStats.totalCount.toLocaleString()} segments
          </div>
          <div className="mt-2 h-2 bg-gray-300 dark:bg-gray-600 rounded-full overflow-hidden">
            <div
              className="h-full bg-green-500 transition-all duration-300"
              style={{ width: `${Math.min(overallStats.percentage, 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Borough Stats */}
      <div className="mb-6">
        <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-2">By Borough</h2>
        <div className="space-y-2">
          {boroughStats.map(stats => (
            <BoroughStats key={stats.borough} stats={stats} />
          ))}
        </div>
      </div>

      {/* Instructions */}
      <div className="text-sm text-gray-500 dark:text-gray-400 space-y-1">
        <p>Click on streets to mark them as walked</p>
        <p>Pan and zoom to load more streets</p>
        <p>Use Ctrl+Z to undo, Ctrl+Shift+Z to redo</p>
      </div>

      {/* Database Status */}
      <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700">
        <div className="text-xs text-gray-400 dark:text-gray-500 space-y-1">
          <p>Database: {dbReady ? 'Ready' : 'Initializing...'}</p>
          <p>City totals: {loadingStats ? 'Loading...' : globalStats ? 'Ready' : 'Unavailable'}</p>
          <p>Cache: {storageMode === 'indexeddb' ? 'Street tiles' : 'Session memory'}</p>
          <p>Cached: {cachedCount.toLocaleString()} tiles</p>
        </div>
        {cachedCount > 0 && (
          <button
            onClick={clearCache}
            className="mt-2 text-xs text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
          >
            Clear cache
          </button>
        )}
      </div>
    </div>
  );
}
