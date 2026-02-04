const STORAGE_KEY = 'nyc-street-walker-data';
const THEME_KEY = 'nyc-street-walker-theme';

export interface StoredData {
  walkedIds: string[];
  lastUpdated: string;
  version: number;
}

export function saveToLocalStorage(walkedIds: Set<string>): void {
  const data: StoredData = {
    walkedIds: Array.from(walkedIds),
    lastUpdated: new Date().toISOString(),
    version: 1,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

export function loadFromLocalStorage(): string[] | null {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (!stored) return null;

  try {
    const data: StoredData = JSON.parse(stored);
    return data.walkedIds;
  } catch {
    return null;
  }
}

export function exportToFile(walkedIds: Set<string>): void {
  const data: StoredData = {
    walkedIds: Array.from(walkedIds),
    lastUpdated: new Date().toISOString(),
    version: 1,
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

export function parseImportFile(content: string): string[] | null {
  try {
    const data: StoredData = JSON.parse(content);
    if (Array.isArray(data.walkedIds)) {
      return data.walkedIds;
    }
    return null;
  } catch {
    return null;
  }
}

export function getTheme(): 'dark' | 'light' {
  const stored = localStorage.getItem(THEME_KEY);
  if (stored === 'dark' || stored === 'light') return stored;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function saveTheme(theme: 'dark' | 'light'): void {
  localStorage.setItem(THEME_KEY, theme);
}
