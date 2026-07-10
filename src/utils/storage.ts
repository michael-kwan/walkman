import { StreetSummary } from '../types';

const STORAGE_KEY = 'nyc-street-walker-data';
const THEME_KEY = 'nyc-street-walker-theme';

export interface StoredData {
  walkedIds: string[];
  walkedStreetSummaries?: StreetSummary[];
  lastUpdated: string;
  version: number;
}

export interface ParsedImportData {
  walkedIds: string[];
  streetSummaries: StreetSummary[];
}

export function saveToLocalStorage(
  walkedIds: Set<string>,
  walkedStreetSummaries: Map<string, StreetSummary>
): void {
  const data: StoredData = {
    walkedIds: Array.from(walkedIds),
    walkedStreetSummaries: getStoredSummaries(walkedIds, walkedStreetSummaries),
    lastUpdated: new Date().toISOString(),
    version: 2,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

export function loadFromLocalStorage(): ParsedImportData | null {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (!stored) return null;

  try {
    const data: StoredData = JSON.parse(stored);
    if (!Array.isArray(data.walkedIds)) return null;

    return {
      walkedIds: data.walkedIds,
      streetSummaries: parseStreetSummaries(data.walkedStreetSummaries),
    };
  } catch {
    return null;
  }
}

export function exportToFile(
  walkedIds: Set<string>,
  walkedStreetSummaries: Map<string, StreetSummary>
): void {
  const data: StoredData = {
    walkedIds: Array.from(walkedIds),
    walkedStreetSummaries: getStoredSummaries(walkedIds, walkedStreetSummaries),
    lastUpdated: new Date().toISOString(),
    version: 2,
  };

  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `nyc-streets-walked-${new Date().toISOString().split('T')[0]}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function parseImportFile(content: string): ParsedImportData | null {
  try {
    const data: StoredData = JSON.parse(content);
    if (Array.isArray(data.walkedIds)) {
      return {
        walkedIds: data.walkedIds,
        streetSummaries: parseStreetSummaries(data.walkedStreetSummaries),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function getStoredSummaries(
  walkedIds: Set<string>,
  walkedStreetSummaries: Map<string, StreetSummary>
): StreetSummary[] {
  return Array.from(walkedIds)
    .map(id => walkedStreetSummaries.get(id))
    .filter((summary): summary is StreetSummary => Boolean(summary));
}

function parseStreetSummaries(value: unknown): StreetSummary[] {
  if (!Array.isArray(value)) return [];

  return value.filter((item): item is StreetSummary => {
    if (!item || typeof item !== 'object') return false;

    const summary = item as StreetSummary;
    return (
      typeof summary.id === 'string' &&
      typeof summary.name === 'string' &&
      typeof summary.borough === 'number' &&
      typeof summary.lengthFt === 'number'
    );
  });
}

export function getTheme(): 'dark' | 'light' {
  const stored = localStorage.getItem(THEME_KEY);
  if (stored === 'dark' || stored === 'light') return stored;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function saveTheme(theme: 'dark' | 'light'): void {
  localStorage.setItem(THEME_KEY, theme);
}
