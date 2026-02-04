import { GeoJSON } from 'react-leaflet';
import L, { LatLngExpression, PathOptions, LeafletMouseEvent } from 'leaflet';
import { useCallback, useMemo } from 'react';
import { StreetSegment } from '../../types';
import { useWalkedStreets } from '../../context/WalkedStreetsContext';

interface StreetLayerProps {
  streets: StreetSegment[];
}

export function StreetLayer({ streets }: StreetLayerProps) {
  const { walkedIds, toggleStreet } = useWalkedStreets();

  const geojsonData = useMemo(() => {
    return {
      type: 'FeatureCollection' as const,
      features: streets.map(street => ({
        type: 'Feature' as const,
        properties: {
          id: street.id,
          name: street.name,
          borough: street.borough,
          lengthFt: street.lengthFt,
        },
        geometry: {
          type: 'LineString' as const,
          coordinates: street.geometry.map(([lat, lng]) => [lng, lat]),
        },
      })),
    };
  }, [streets]);

  const getStyle = useCallback((feature: GeoJSON.Feature | undefined): PathOptions => {
    if (!feature?.properties) return { color: '#888888', weight: 3 };

    const isWalked = walkedIds.has(feature.properties.id);
    return {
      color: isWalked ? '#22c55e' : '#888888',
      weight: isWalked ? 4 : 3,
      opacity: isWalked ? 1 : 0.6,
    };
  }, [walkedIds]);

  const onEachFeature = useCallback((feature: GeoJSON.Feature, layer: L.Layer) => {
    if (feature.properties) {
      const { name, id } = feature.properties;

      layer.bindTooltip(name || 'Unnamed Street', {
        sticky: true,
        className: 'street-tooltip',
      });

      layer.on({
        click: () => {
          toggleStreet(id, name || 'Unnamed Street');
        },
        mouseover: (e: LeafletMouseEvent) => {
          const target = e.target;
          target.setStyle({
            weight: 5,
            opacity: 1,
          });
        },
        mouseout: (e: LeafletMouseEvent) => {
          const target = e.target;
          const isWalked = walkedIds.has(feature.properties?.id);
          target.setStyle({
            weight: isWalked ? 4 : 3,
            opacity: isWalked ? 1 : 0.6,
          });
        },
      });
    }
  }, [toggleStreet, walkedIds]);

  const pointToLayer = useCallback((_: GeoJSON.Feature, latlng: LatLngExpression) => {
    return L.circleMarker(latlng, { radius: 5 });
  }, []);

  if (streets.length === 0) return null;

  return (
    <GeoJSON
      key={`${streets.length}-${walkedIds.size}`}
      data={geojsonData}
      style={getStyle}
      onEachFeature={onEachFeature}
      pointToLayer={pointToLayer}
    />
  );
}
