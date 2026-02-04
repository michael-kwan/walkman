import { useMap } from 'react-leaflet';

export function Controls() {
  const map = useMap();

  const handleZoomIn = () => map.zoomIn();
  const handleZoomOut = () => map.zoomOut();

  return (
    <div className="leaflet-top leaflet-right z-[1000]">
      <div className="leaflet-control bg-white dark:bg-gray-800 rounded-lg shadow-lg overflow-hidden">
        <button
          onClick={handleZoomIn}
          className="block w-8 h-8 text-lg font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 border-b border-gray-200 dark:border-gray-600"
          title="Zoom in"
        >
          +
        </button>
        <button
          onClick={handleZoomOut}
          className="block w-8 h-8 text-lg font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
          title="Zoom out"
        >
          −
        </button>
      </div>
    </div>
  );
}
