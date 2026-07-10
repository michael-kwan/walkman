import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import { StreetSegment, getStreetWalkId } from '../../types';
import { useWalkedStreets } from '../../context/WalkedStreetsContext';
import { getDataTileZoom, getStreetTile, latLngToTile, TileCoord } from '../../services/streetTiles';

interface StreetCanvasLayerCallbacks {
  getWalkedIds: () => Set<string>;
  onStreetClick: (street: StreetSegment) => void;
}

interface RenderedTile {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  coords: L.Coords;
  streets: StreetSegment[];
}

const CLICK_TOLERANCE_PX = 10;
const TILE_BUFFER = 1;

class StreetCanvasLayer extends L.GridLayer {
  private callbacks: StreetCanvasLayerCallbacks;
  private renderedTiles = new Map<string, RenderedTile>();

  constructor(callbacks: StreetCanvasLayerCallbacks) {
    super({
      minNativeZoom: 12,
      maxNativeZoom: 20,
      minZoom: 10,
      maxZoom: 20,
      keepBuffer: TILE_BUFFER,
      updateWhenIdle: true,
      updateWhenZooming: false,
      className: 'street-canvas-layer',
      pane: 'overlayPane',
    });
    this.callbacks = callbacks;
  }

  repaint(): void {
    for (const tile of this.renderedTiles.values()) {
      this.drawTile(tile.context, tile.coords, tile.streets);
    }
  }

  override onAdd(map: L.Map): this {
    super.onAdd(map);
    map.on('click', this.handleClick, this);
    this.on('tileunload', this.handleTileUnload, this);
    return this;
  }

  override onRemove(map: L.Map): this {
    map.off('click', this.handleClick, this);
    this.off('tileunload', this.handleTileUnload, this);
    this.renderedTiles.clear();
    super.onRemove(map);
    return this;
  }

  protected override createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const canvas = L.DomUtil.create('canvas', 'street-canvas-tile') as HTMLCanvasElement;
    const size = this.getTileSize();
    const pixelRatio = window.devicePixelRatio || 1;

    canvas.width = size.x * pixelRatio;
    canvas.height = size.y * pixelRatio;
    canvas.style.width = `${size.x}px`;
    canvas.style.height = `${size.y}px`;

    const context = canvas.getContext('2d');
    if (!context) {
      done(undefined, canvas);
      return canvas;
    }

    context.scale(pixelRatio, pixelRatio);

    getStreetTile({ z: coords.z, x: coords.x, y: coords.y })
      .then(streets => {
        this.drawTile(context, coords, streets);
        this.renderedTiles.set(this.getRenderedTileKey(coords), {
          canvas,
          context,
          coords,
          streets,
        });
        done(undefined, canvas);
      })
      .catch(error => {
        done(error instanceof Error ? error : new Error(String(error)), canvas);
      });

    return canvas;
  }

  private handleTileUnload(event: L.TileEvent): void {
    this.renderedTiles.delete(this.getRenderedTileKey(event.coords));
  }

  private drawTile(context: CanvasRenderingContext2D, coords: L.Coords, streets: StreetSegment[]): void {
    const tileSize = this.getTileSize();
    const tileOrigin = L.point(coords.x * tileSize.x, coords.y * tileSize.y);
    const walkedIds = this.callbacks.getWalkedIds();

    context.clearRect(0, 0, tileSize.x, tileSize.y);
    context.lineCap = 'round';
    context.lineJoin = 'round';

    for (const street of streets) {
      if (street.geometry.length < 2) continue;

      const isWalked = walkedIds.has(getStreetWalkId(street));
      context.strokeStyle = isWalked ? '#22c55e' : '#6b7280';
      context.globalAlpha = isWalked ? 1 : 0.72;
      context.lineWidth = isWalked ? 4 : 2.5;
      context.beginPath();

      for (let i = 0; i < street.geometry.length; i++) {
        const [lat, lng] = street.geometry[i];
        const point = this._map.project(L.latLng(lat, lng), coords.z).subtract(tileOrigin);

        if (i === 0) {
          context.moveTo(point.x, point.y);
        } else {
          context.lineTo(point.x, point.y);
        }
      }

      context.stroke();
    }

    context.globalAlpha = 1;
  }

  private async handleClick(event: L.LeafletMouseEvent): Promise<void> {
    const nearest = await this.findNearestStreet(event.latlng);

    if (!nearest) return;

    this.callbacks.onStreetClick(nearest.street);
    this._map.openTooltip(nearest.street.name, event.latlng, {
      className: 'street-tooltip',
      direction: 'top',
      opacity: 0.95,
    });
    window.setTimeout(() => this._map.closeTooltip(), 900);
  }

  private async findNearestStreet(latlng: L.LatLng): Promise<{ street: StreetSegment; distance: number } | null> {
    const dataZoom = getDataTileZoom(this._map.getZoom());
    const centerTile = latLngToTile(latlng.lat, latlng.lng, dataZoom);
    const clickPoint = this._map.latLngToLayerPoint(latlng);
    let nearest: { street: StreetSegment; distance: number } | null = null;

    for (const coord of getNearbyTiles(centerTile)) {
      const streets = await getStreetTile(coord);

      for (const street of streets) {
        const distance = this.distanceToStreet(clickPoint, street);
        if (distance <= CLICK_TOLERANCE_PX && (!nearest || distance < nearest.distance)) {
          nearest = { street, distance };
        }
      }
    }

    return nearest;
  }

  private distanceToStreet(clickPoint: L.Point, street: StreetSegment): number {
    let bestDistance = Infinity;

    for (let i = 1; i < street.geometry.length; i++) {
      const start = this._map.latLngToLayerPoint(street.geometry[i - 1]);
      const end = this._map.latLngToLayerPoint(street.geometry[i]);
      bestDistance = Math.min(bestDistance, distanceToSegment(clickPoint, start, end));
    }

    return bestDistance;
  }

  private getRenderedTileKey(coords: L.Coords): string {
    return `${coords.x}:${coords.y}:${coords.z}`;
  }
}

function getNearbyTiles(center: TileCoord): TileCoord[] {
  const max = 2 ** center.z - 1;
  const coords: TileCoord[] = [];

  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      coords.push({
        z: center.z,
        x: Math.max(0, Math.min(max, center.x + dx)),
        y: Math.max(0, Math.min(max, center.y + dy)),
      });
    }
  }

  return coords;
}

function distanceToSegment(point: L.Point, start: L.Point, end: L.Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const segmentLengthSquared = dx * dx + dy * dy;

  if (segmentLengthSquared === 0) {
    return point.distanceTo(start);
  }

  const t = Math.max(
    0,
    Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / segmentLengthSquared)
  );
  const projection = L.point(start.x + t * dx, start.y + t * dy);

  return point.distanceTo(projection);
}

export function StreetTileLayer() {
  const map = useMap();
  const { walkedIds, toggleStreet } = useWalkedStreets();
  const walkedIdsRef = useRef(walkedIds);
  const toggleStreetRef = useRef(toggleStreet);
  const layerRef = useRef<StreetCanvasLayer | null>(null);

  useEffect(() => {
    walkedIdsRef.current = walkedIds;
    layerRef.current?.repaint();
  }, [walkedIds]);

  useEffect(() => {
    toggleStreetRef.current = toggleStreet;
  }, [toggleStreet]);

  useEffect(() => {
    const layer = new StreetCanvasLayer({
      getWalkedIds: () => walkedIdsRef.current,
      onStreetClick: street => toggleStreetRef.current(getStreetWalkId(street), street.name),
    });

    layer.addTo(map);
    layerRef.current = layer;

    return () => {
      layer.removeFrom(map);
      layerRef.current = null;
    };
  }, [map]);

  return null;
}
