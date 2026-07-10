import { useWalkedStreets } from '../../context/WalkedStreetsContext';
import { exportToFile } from '../../utils/storage';

export function ExportButton() {
  const { walkedIds, walkedStreetSummaries } = useWalkedStreets();

  const handleExport = () => {
    exportToFile(walkedIds, walkedStreetSummaries);
  };

  return (
    <button
      onClick={handleExport}
      className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors text-sm font-medium"
    >
      Export Data
    </button>
  );
}
