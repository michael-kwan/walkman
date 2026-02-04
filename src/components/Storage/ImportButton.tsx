import { useRef, useState } from 'react';
import { useWalkedStreets } from '../../context/WalkedStreetsContext';
import { parseImportFile } from '../../utils/storage';

export function ImportButton() {
  const { loadData, mergeData } = useWalkedStreets();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showMergeOption, setShowMergeOption] = useState(false);
  const [pendingData, setPendingData] = useState<string[] | null>(null);

  const handleClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      const walkedIds = parseImportFile(content);

      if (walkedIds) {
        setPendingData(walkedIds);
        setShowMergeOption(true);
      } else {
        alert('Invalid file format');
      }
    };
    reader.readAsText(file);

    // Reset input
    e.target.value = '';
  };

  const handleReplace = () => {
    if (pendingData) {
      loadData(pendingData);
      setPendingData(null);
      setShowMergeOption(false);
    }
  };

  const handleMerge = () => {
    if (pendingData) {
      mergeData(pendingData);
      setPendingData(null);
      setShowMergeOption(false);
    }
  };

  const handleCancel = () => {
    setPendingData(null);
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
        className="w-full px-4 py-2 bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-lg hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors text-sm font-medium"
      >
        Import Data
      </button>

      {showMergeOption && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[2000]">
          <div className="bg-white dark:bg-gray-800 rounded-lg p-6 max-w-sm w-full mx-4 shadow-xl">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">
              Import Data
            </h3>
            <p className="text-gray-600 dark:text-gray-300 mb-4">
              Found {pendingData?.length.toLocaleString()} walked streets. How would you like to import?
            </p>
            <div className="space-y-2">
              <button
                onClick={handleMerge}
                className="w-full px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700"
              >
                Merge with existing
              </button>
              <button
                onClick={handleReplace}
                className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
              >
                Replace all
              </button>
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
