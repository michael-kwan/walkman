import { useMemo, useState } from 'react';
import { CircleMarker, Pane, Polyline, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import type { LatLngBounds } from 'leaflet';
import { CitiBikeDataset, CitiBikeDirection, CitiBikeFlow } from '../../types/citiBike';

interface CitiBikeLayerProps {
  dataset: CitiBikeDataset;
  selectedStationId: string | null;
  direction: CitiBikeDirection;
  highlightedFlowStationId: string | null;
  flows: CitiBikeFlow[];
  onSelectStation: (stationId: string) => void;
}

interface MapViewport {
  bounds: LatLngBounds;
  zoom: number;
}

const DEPARTURE_COLOR = '#f97316';
const ARRIVAL_COLOR = '#0ea5e9';
const STATION_COLOR = '#2563eb';

export function CitiBikeLayer({
  dataset,
  selectedStationId,
  direction,
  highlightedFlowStationId,
  flows,
  onSelectStation,
}: CitiBikeLayerProps) {
  const map = useMap();
  const [viewport, setViewport] = useState<MapViewport>(() => ({
    bounds: map.getBounds(),
    zoom: map.getZoom(),
  }));

  const updateViewport = () => {
    setViewport({ bounds: map.getBounds(), zoom: map.getZoom() });
  };

  useMapEvents({
    moveend: updateViewport,
    zoomend: updateViewport,
  });

  const stationById = useMemo(
    () => new Map(dataset.stations.map(station => [station.id, station])),
    [dataset]
  );
  const selectedStation = selectedStationId ? stationById.get(selectedStationId) ?? null : null;
  const highlightedFlow = useMemo(
    () => selectedStation && highlightedFlowStationId
      ? flows.find(flow => flow.stationId === highlightedFlowStationId) ?? null
      : null,
    [flows, highlightedFlowStationId, selectedStation]
  );

  const visibleStations = useMemo(() => {
    const paddedBounds = viewport.bounds.pad(0.12);
    const stations = dataset.stations
      .filter(station => paddedBounds.contains([station.lat, station.lng]));

    if (selectedStation && !stations.some(station => station.id === selectedStation.id)) {
      stations.push(selectedStation);
    }
    return stations;
  }, [dataset.stations, selectedStation, viewport]);

  return (
    <>
      <Pane name="citibike-flows" style={{ zIndex: 445, pointerEvents: 'none' }}>
        {selectedStation && highlightedFlow && [highlightedFlow].map(flow => {
          const otherStation = stationById.get(flow.stationId);
          if (!otherStation) return null;
          const positions: [[number, number], [number, number]] = direction === 'departures'
            ? [[selectedStation.lat, selectedStation.lng], [otherStation.lat, otherStation.lng]]
            : [[otherStation.lat, otherStation.lng], [selectedStation.lat, selectedStation.lng]];

          return (
            <Polyline
              key={`${direction}-${flow.stationId}`}
              positions={positions}
              pathOptions={{
                color: direction === 'departures' ? DEPARTURE_COLOR : ARRIVAL_COLOR,
                weight: 4,
                opacity: 0.9,
                dashArray: '7 7',
                lineCap: 'round',
              }}
              interactive={false}
            />
          );
        })}
      </Pane>

      <Pane name="citibike-stations" style={{ zIndex: 455 }}>
        {visibleStations.map(station => {
          const isSelected = station.id === selectedStationId;
          const totalActivity = station.departures + station.arrivals;
          const radius = isSelected ? 9 : 2.5 + Math.min(5.5, Math.sqrt(totalActivity) / 38);

          return (
            <CircleMarker
              key={station.id}
              center={[station.lat, station.lng]}
              radius={radius}
              pathOptions={{
                color: isSelected ? '#ffffff' : '#dbeafe',
                weight: isSelected ? 3 : 1,
                fillColor: isSelected ? '#7c3aed' : STATION_COLOR,
                fillOpacity: isSelected ? 1 : 0.82,
              }}
              bubblingMouseEvents={false}
              eventHandlers={{
                click: () => onSelectStation(station.id),
              }}
            >
              <Tooltip className="citibike-tooltip" direction="top" offset={[0, -5]} opacity={1}>
                <strong>{station.name}</strong>
                <span>
                  {station.departures.toLocaleString()} departures · {station.arrivals.toLocaleString()} arrivals
                </span>
              </Tooltip>
            </CircleMarker>
          );
        })}
      </Pane>
    </>
  );
}
