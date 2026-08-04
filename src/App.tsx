import { useState, useEffect } from 'react';
import { MapContainerComponent } from './components/Map/MapContainer';
import { StatsPanel } from './components/Stats/StatsPanel';
import { ExportButton } from './components/Storage/ExportButton';
import { ImportButton } from './components/Storage/ImportButton';
import { WalkedStreetsProvider } from './context/WalkedStreetsContext';
import { StreetDataProvider } from './context/StreetDataContext';
import { CitiBikeProvider } from './context/CitiBikeContext';
import { getTheme, saveTheme } from './utils/storage';

function AppContent() {
  const [darkMode, setDarkMode] = useState(() => getTheme() === 'dark');
  const [sidebarOpen, setSidebarOpen] = useState(true);

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    saveTheme(darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const toggleDarkMode = () => setDarkMode(prev => !prev);

  return (
    <div className="flex h-screen bg-gray-100 dark:bg-gray-900">
      {sidebarOpen && <aside className="w-80 flex-shrink-0 border-r border-gray-200 dark:border-gray-700 flex flex-col">
        <div className="flex-1 overflow-y-auto">
          <StatsPanel
            darkMode={darkMode}
            onToggleDarkMode={toggleDarkMode}
            onCollapse={() => setSidebarOpen(false)}
          />
        </div>
        <div className="p-4 border-t border-gray-200 dark:border-gray-700 space-y-2">
          <ExportButton />
          <ImportButton />
        </div>
      </aside>}

      <div className="relative flex-1">
        {!sidebarOpen && (
          <button
            onClick={() => setSidebarOpen(true)}
            className="absolute left-4 top-4 z-[1100] flex items-center gap-2 rounded-xl border border-gray-200 bg-white/95 px-3 py-2.5 text-sm font-semibold text-gray-700 shadow-lg backdrop-blur hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800/95 dark:text-gray-100 dark:hover:bg-gray-700"
            title="Open progress sidebar"
          >
            <ChevronRightIcon />
            Progress & layers
          </button>
        )}
        <MapContainerComponent
          darkMode={darkMode}
          onCitiBikeStationSelect={() => setSidebarOpen(true)}
        />
      </div>
    </div>
  );
}

function App() {
  return (
    <WalkedStreetsProvider>
      <StreetDataProvider>
        <CitiBikeProvider>
          <AppContent />
        </CitiBikeProvider>
      </StreetDataProvider>
    </WalkedStreetsProvider>
  );
}

export default App;

function ChevronRightIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="m7 4 6 6-6 6" />
    </svg>
  );
}
