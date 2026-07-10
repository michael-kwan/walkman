import { useRef, useState } from 'react';
import { useWalkedStreets } from '../../context/WalkedStreetsContext';
import { parseImportFile } from '../../utils/storage';
import {
  MatchProgress,
  matchLocationPointsToStreets,
  parseGoogleLocationPoints,
} from '../../services/locationImport';

interface PendingImport {
  walkedIds: string[];
  summary: string;
  allowReplace: boolean;
}

export function ImportButton() {
  const { loadData, mergeData } = useWalkedStreets();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showMergeOption, setShowMergeOption] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [processingStatus, setProcessingStatus] = useState<string | null>(null);

  const handleClick = () => {
    if (processingStatus) return;
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setProcessingStatus('Reading file...');
    const reader = new FileReader();
    reader.onload = async (event) => {
      const content = event.target?.result as string;
      const walkedIds = parseImportFile(content);

      if (walkedIds) {
        setPendingImport({
          walkedIds,
          summary: `Found ${walkedIds.length.toLocaleString()} walked streets.`,
          allowReplace: true,
        });
        setShowMergeOption(true);
        setProcessingStatus(null);
        return;
      }

      const locationPoints = parseGoogleLocationPoints(content);
      if (!locationPoints) {
        setProcessingStatus(null);
        alert('Invalid file format');
        return;
      }

      try {
        setProcessingStatus(`Found ${locationPoints.length.toLocaleString()} NYC location points. Matching streets...`);
        const matchedIds = await matchLocationPointsToStreets(locationPoints, (progress: MatchProgress) => {
          setProcessingStatus(
            `Matched ${progress.matchedCount.toLocaleString()} streets from ${progress.processedPoints.toLocaleString()} / ${progress.totalPoints.toLocaleString()} points...`
          );
        });

        setPendingImport({
          walkedIds: matchedIds,
          summary: `Matched ${matchedIds.length.toLocaleString()} street segments from ${locationPoints.length.toLocaleString()} NYC location points.`,
          allowReplace: false,
        });
        setShowMergeOption(true);
      } catch (error) {
        console.error('Failed to import Google location data:', error);
        alert(error instanceof Error ? error.message : 'Failed to import Google location data');
      } finally {
        setProcessingStatus(null);
      }
    };
    reader.onerror = () => {
      setProcessingStatus(null);
      alert('Could not read file');
    };
    reader.readAsText(file);

    // Reset input
    e.target.value = '';
  };

  const handleReplace = () => {
    if (pendingImport) {
      loadData(pendingImport.walkedIds);
      setPendingImport(null);
      setShowMergeOption(false);
    }
  };

  const handleMerge = () => {
    if (pendingImport) {
      mergeData(pendingImport.walkedIds);
      setPendingImport(null);
      setShowMergeOption(false);
    }
  };

  const handleCancel = () => {
    setPendingImport(null);
    setShowMergeOption(false);
  };

  return (
    <>
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileChange}
        accept=".json"
        className="hidden"
      />

      <button
        onClick={handleClick}
        disabled={processingStatus !== null}
        className="w-full px-4 py-2 bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-lg hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors text-sm font-medium"
      >
        {processingStatus ? 'Importing...' : 'Import Data'}
      </button>

      {processingStatus && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[2000]">
          <div className="bg-white dark:bg-gray-800 rounded-lg p-6 max-w-sm w-full mx-4 shadow-xl">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">
              Importing
            </h3>
            <p className="text-gray-600 dark:text-gray-300">
              {processingStatus}
            </p>
          </div>
        </div>
      )}

      {showMergeOption && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[2000]">
          <div className="bg-white dark:bg-gray-800 rounded-lg p-6 max-w-sm w-full mx-4 shadow-xl">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">
              Import Data
            </h3>
            <p className="text-gray-600 dark:text-gray-300 mb-4">
              {pendingImport?.summary} How would you like to import?
            </p>
            <div className="space-y-2">
              <button
                onClick={handleMerge}
                className="w-full px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700"
              >
                Merge with existing
              </button>
              {pendingImport?.allowReplace && (
                <button
                  onClick={handleReplace}
                  className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                >
                  Replace all
                </button>
              )}
              <button
                onClick={handleCancel}
                className="w-full px-4 py-2 bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-lg hover:bg-gray-300 dark:hover:bg-gray-600"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
