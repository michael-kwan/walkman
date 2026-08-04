import { useCallback, useEffect, useRef } from 'react';
import { MapContainer as LeafletMap, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { StreetWebGLLayer } from './StreetWebGLLayer';
import { Controls } from './Controls';
import { CitiBikeLayer } from './CitiBikeLayer';
import { useStreetData } from '../../context/StreetDataContext';
import { useCitiBike } from '../../context/CitiBikeContext';

const NYC_CENTER: [number, number] = [40.7128, -73.9560];
const DEFAULT_ZOOM = 14;
const MIN_ZOOM = 10;
const MAX_ZOOM = 20;
const MAX_NATIVE_TILE_ZOOM = 20;

const LIGHT_TILES = 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
const DARK_TILES = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';

interface MapContainerProps {
  darkMode: boolean;
  onCitiBikeStationSelect: () => void;
}

function BoundsTracker() {
  const map = useMap();
  const { updateBounds } = useStreetData();
  const lastBoundsKey = useRef<string | null>(null);

  const handleBoundsChange = useCallback(() => {
    const b = map.getBounds();
    const bounds = {
      north: b.getNorth(),
      south: b.getSouth(),
      east: b.getEast(),
      west: b.getWest(),
    };
    const boundsKey = [
      map.getZoom().toFixed(2),
      bounds.north.toFixed(5),
      bounds.south.toFixed(5),
      bounds.east.toFixed(5),
      bounds.west.toFixed(5),
    ].join(',');

    if (boundsKey === lastBoundsKey.current) return;

    lastBoundsKey.current = boundsKey;
    updateBounds(bounds, map.getZoom());
  }, [map, updateBounds]);

  useMapEvents({
    moveend: handleBoundsChange,
    zoomend: handleBoundsChange,
  });

  useEffect(() => {
    handleBoundsChange();
  }, [handleBoundsChange]);

  return null;
}

function MapResizeTracker() {
  const map = useMap();

  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);

  return null;
}

export function MapContainerComponent({ darkMode, onCitiBikeStationSelect }: MapContainerProps) {
  const { loading, error } = useStreetData();
  const {
    visible,
    dataset,
    selectedStationId,
    direction,
    hoveredFlowStationId,
    selectedFlowStationId,
    flows,
    selectStation,
  } = useCitiBike();

  const selectCitiBikeStation = useCallback((stationId: string) => {
    selectStation(stationId);
    onCitiBikeStationSelect();
  }, [onCitiBikeStationSelect, selectStation]);

  return (
    <div className="relative w-full h-full">
      <LeafletMap
        center={NYC_CENTER}
        zoom={DEFAULT_ZOOM}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        className="w-full h-full z-0"
        preferCanvas={true}
        zoomControl={false}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
          url={darkMode ? DARK_TILES : LIGHT_TILES}
          maxNativeZoom={MAX_NATIVE_TILE_ZOOM}
          maxZoom={MAX_ZOOM}
        />
        <MapResizeTracker />
        <BoundsTracker />
        <StreetWebGLLayer interactive={!visible} />
        {visible && dataset && (
          <CitiBikeLayer
            dataset={dataset}
            selectedStationId={selectedStationId}
            direction={direction}
            highlightedFlowStationId={hoveredFlowStationId ?? selectedFlowStationId}
            flows={flows}
            onSelectStation={selectCitiBikeStation}
          />
        )}
        <Controls />
      </LeafletMap>

      {loading && (
        <div className="absolute top-4 left-1/2 transform -translate-x-1/2 bg-white dark:bg-gray-800 px-4 py-2 rounded-lg shadow-lg z-[1000]">
          <span className="text-gray-700 dark:text-gray-200">Loading streets...</span>
        </div>
      )}

      {error && (
        <div className="absolute top-4 left-1/2 transform -translate-x-1/2 bg-red-100 dark:bg-red-900 px-4 py-2 rounded-lg shadow-lg z-[1000]">
          <span className="text-red-700 dark:text-red-200">Error: {error}</span>
        </div>
      )}
    </div>
  );
}
