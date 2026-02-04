import { useState, useEffect } from 'react';
import { MapContainerComponent } from './components/Map/MapContainer';
import { StatsPanel } from './components/Stats/StatsPanel';
import { ExportButton } from './components/Storage/ExportButton';
import { ImportButton } from './components/Storage/ImportButton';
import { WalkedStreetsProvider } from './context/WalkedStreetsContext';
import { StreetDataProvider } from './context/StreetDataContext';
import { getTheme, saveTheme } from './utils/storage';

function AppContent() {
  const [darkMode, setDarkMode] = useState(() => getTheme() === 'dark');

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
      {/* Stats Sidebar */}
      <div className="w-80 flex-shrink-0 border-r border-gray-200 dark:border-gray-700 flex flex-col">
        <div className="flex-1 overflow-y-auto">
          <StatsPanel
            darkMode={darkMode}
            onToggleDarkMode={toggleDarkMode}
          />
        </div>
        <div className="p-4 border-t border-gray-200 dark:border-gray-700 space-y-2">
          <ExportButton />
          <ImportButton />
        </div>
      </div>

      {/* Map */}
      <div className="flex-1">
        <MapContainerComponent darkMode={darkMode} />
      </div>
    </div>
  );
}

function App() {
  return (
    <WalkedStreetsProvider>
      <StreetDataProvider>
        <AppContent />
      </StreetDataProvider>
    </WalkedStreetsProvider>
  );
}

export default App;
