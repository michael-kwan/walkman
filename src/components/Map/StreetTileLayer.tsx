import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import {
  StreetSegment,
  expandWalkedIds,
  getStreetMatchIds,
  getStreetWalkId,
  streetMatchesWalkedIds,
} from '../../types';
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
  paintVersion: number;
  greyPainted: boolean;
}

const CLICK_TOLERANCE_PX = 10;
const TILE_BUFFER = 1;
const PROGRESSIVE_PAINT_MAX_ZOOM = 13;
const GREY_PAINT_DELAY_MS = 180;
const GREY_PAINT_BUDGET_MS = 8;
const HOVER_TOLERANCE_PX = 8;

interface GreyPaintTask {
  key: string;
  paintVersion: number;
}

class StreetCanvasLayer extends L.GridLayer {
  private callbacks: StreetCanvasLayerCallbacks;
  private renderedTiles = new Map<string, RenderedTile>();
  private greyPaintQueue: GreyPaintTask[] = [];
  private greyPaintTimer: number | null = null;
  private pendingTileLoads = 0;
  private hoveredStreetId: string | null = null;
  private latestHoverLatLng: L.LatLng | null = null;
  private hoverLookupPending = false;
  private active = false;
  private interactive = true;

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
      this.paintTile(tile);
    }
  }

  setInteractive(interactive: boolean): void {
    this.interactive = interactive;
    if (!interactive) {
      this.latestHoverLatLng = null;
      this.setHoveredStreet(null);
    }
  }

  override onAdd(map: L.Map): this {
    super.onAdd(map);
    this.active = true;
    map.on('click', this.handleClick, this);
    map.on('mousemove', this.handleMouseMove, this);
    map.on('mouseout', this.handleMouseOut, this);
    this.on('tileunload', this.handleTileUnload, this);
    return this;
  }

  override onRemove(map: L.Map): this {
    this.active = false;
    map.off('click', this.handleClick, this);
    map.off('mousemove', this.handleMouseMove, this);
    map.off('mouseout', this.handleMouseOut, this);
    this.off('tileunload', this.handleTileUnload, this);
    map.getContainer().style.cursor = '';
    this.renderedTiles.clear();
    this.greyPaintQueue = [];
    if (this.greyPaintTimer !== null) {
      window.clearTimeout(this.greyPaintTimer);
      this.greyPaintTimer = null;
    }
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

    this.pendingTileLoads++;
    getStreetTile({ z: coords.z, x: coords.x, y: coords.y })
      .then(streets => {
        const tile = {
          canvas,
          context,
          coords,
          streets,
          paintVersion: 0,
          greyPainted: false,
        };
        this.renderedTiles.set(this.getRenderedTileKey(coords), tile);
        this.paintTile(tile);
        done(undefined, canvas);
      })
      .catch(error => {
        done(error instanceof Error ? error : new Error(String(error)), canvas);
      })
      .finally(() => {
        this.pendingTileLoads = Math.max(0, this.pendingTileLoads - 1);
        if (this.pendingTileLoads === 0) {
          this.scheduleGreyPaintFlush();
        }
      });

    return canvas;
  }

  private handleTileUnload(event: L.TileEvent): void {
    this.renderedTiles.delete(this.getRenderedTileKey(event.coords));
  }

  private paintTile(tile: RenderedTile, forceComplete = false): void {
    tile.paintVersion++;
    tile.greyPainted = false;
    this.clearTile(tile);

    if (this.shouldPaintProgressively() && !forceComplete) {
      this.drawStreetGroup(tile, true);
      this.drawHoveredStreet(tile);
      this.scheduleGreyPaint(tile);
      return;
    }

    this.drawStreetGroup(tile, false);
    this.drawStreetGroup(tile, true);
    this.drawHoveredStreet(tile);
    tile.greyPainted = true;
  }

  private clearTile(tile: RenderedTile): void {
    const tileSize = this.getTileSize();
    tile.context.clearRect(0, 0, tileSize.x, tileSize.y);
  }

  private drawStreetGroup(tile: RenderedTile, walkedOnly: boolean): void {
    const tileSize = this.getTileSize();
    const tileOrigin = L.point(tile.coords.x * tileSize.x, tile.coords.y * tileSize.y);
    const walkedIds = expandWalkedIds(this.callbacks.getWalkedIds());

    tile.context.lineCap = 'round';
    tile.context.lineJoin = 'round';

    for (const street of tile.streets) {
      const isWalked = streetMatchesWalkedIds(street, walkedIds);
      if (isWalked !== walkedOnly) continue;
      this.drawStreet(street, tile, tileOrigin, isWalked);
    }

    tile.context.globalAlpha = 1;
  }

  private drawStreet(
    street: StreetSegment,
    tile: RenderedTile,
    tileOrigin: L.Point,
    isWalked: boolean
  ): void {
    if (street.geometry.length < 2) return;

    tile.context.strokeStyle = isWalked ? '#22c55e' : '#6b7280';
    tile.context.globalAlpha = isWalked ? 1 : 0.72;
    tile.context.lineWidth = isWalked ? 4 : 2.5;
    tile.context.beginPath();

    for (let i = 0; i < street.geometry.length; i++) {
      const [lat, lng] = street.geometry[i];
      const point = this._map.project(L.latLng(lat, lng), tile.coords.z).subtract(tileOrigin);

      if (i === 0) {
        tile.context.moveTo(point.x, point.y);
      } else {
        tile.context.lineTo(point.x, point.y);
      }
    }

    tile.context.stroke();
  }

  private drawHoveredStreet(tile: RenderedTile): void {
    if (!this.hoveredStreetId) return;

    const tileSize = this.getTileSize();
    const tileOrigin = L.point(tile.coords.x * tileSize.x, tile.coords.y * tileSize.y);

    tile.context.lineCap = 'round';
    tile.context.lineJoin = 'round';

    for (const street of tile.streets) {
      if (!this.hoveredStreetId || !getStreetMatchIds(street).includes(this.hoveredStreetId)) continue;
      this.drawStreetHighlight(street, tile, tileOrigin);
    }

    tile.context.globalAlpha = 1;
  }

  private drawStreetHighlight(street: StreetSegment, tile: RenderedTile, tileOrigin: L.Point): void {
    if (street.geometry.length < 2) return;

    this.traceStreetPath(street, tile, tileOrigin);
    tile.context.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    tile.context.globalAlpha = 1;
    tile.context.lineWidth = 8;
    tile.context.stroke();

    this.traceStreetPath(street, tile, tileOrigin);
    tile.context.strokeStyle = '#f59e0b';
    tile.context.globalAlpha = 1;
    tile.context.lineWidth = 5;
    tile.context.stroke();
  }

  private traceStreetPath(street: StreetSegment, tile: RenderedTile, tileOrigin: L.Point): void {
    tile.context.beginPath();

    for (let i = 0; i < street.geometry.length; i++) {
      const [lat, lng] = street.geometry[i];
      const point = this._map.project(L.latLng(lat, lng), tile.coords.z).subtract(tileOrigin);

      if (i === 0) {
        tile.context.moveTo(point.x, point.y);
      } else {
        tile.context.lineTo(point.x, point.y);
      }
    }
  }

  private shouldPaintProgressively(): boolean {
    return this._map.getZoom() <= PROGRESSIVE_PAINT_MAX_ZOOM;
  }

  private scheduleGreyPaint(tile: RenderedTile): void {
    this.greyPaintQueue.push({
      key: this.getRenderedTileKey(tile.coords),
      paintVersion: tile.paintVersion,
    });

    if (this.pendingTileLoads === 0) {
      this.scheduleGreyPaintFlush();
    }
  }

  private scheduleGreyPaintFlush(): void {
    if (this.greyPaintTimer !== null || this.greyPaintQueue.length === 0) return;

    this.greyPaintTimer = window.setTimeout(() => {
      this.greyPaintTimer = null;
      this.flushGreyPaintQueue();
    }, GREY_PAINT_DELAY_MS);
  }

  private flushGreyPaintQueue(): void {
    if (this.pendingTileLoads > 0) {
      this.scheduleGreyPaintFlush();
      return;
    }

    const startedAt = performance.now();

    while (
      this.greyPaintQueue.length > 0 &&
      performance.now() - startedAt < GREY_PAINT_BUDGET_MS
    ) {
      const task = this.greyPaintQueue.shift();
      if (!task) break;

      const tile = this.renderedTiles.get(task.key);
      if (!tile || tile.paintVersion !== task.paintVersion || tile.greyPainted) continue;

      tile.context.save();
      tile.context.globalCompositeOperation = 'destination-over';
      this.drawStreetGroup(tile, false);
      tile.context.restore();
      tile.greyPainted = true;
    }

    if (this.greyPaintQueue.length > 0) {
      this.scheduleGreyPaintFlush();
    }
  }

  private async handleClick(event: L.LeafletMouseEvent): Promise<void> {
    if (!this.interactive) return;
    const nearest = await this.findNearestStreet(event.latlng);

    if (!this.interactive || !nearest) return;

    this.callbacks.onStreetClick(nearest.street);
    this._map.openTooltip(nearest.street.name, event.latlng, {
      className: 'street-tooltip',
      direction: 'top',
      opacity: 0.95,
    });
    window.setTimeout(() => this._map.closeTooltip(), 900);
  }

  private handleMouseMove(event: L.LeafletMouseEvent): void {
    if (!this.interactive) return;
    this.latestHoverLatLng = event.latlng;
    if (!this.hoverLookupPending) {
      this.processHoverLookup();
    }
  }

  private handleMouseOut(): void {
    this.latestHoverLatLng = null;
    this.setHoveredStreet(null);
  }

  private async processHoverLookup(): Promise<void> {
    this.hoverLookupPending = true;

    while (this.active && this.interactive && this.latestHoverLatLng) {
      const latlng = this.latestHoverLatLng;
      this.latestHoverLatLng = null;
      const nearest = await this.findNearestStreet(latlng, HOVER_TOLERANCE_PX);

      if (!this.active || !this.interactive) break;
      if (this.latestHoverLatLng) continue;

      this.setHoveredStreet(nearest ? getStreetWalkId(nearest.street) : null);
    }

    this.hoverLookupPending = false;
  }

  private setHoveredStreet(nextStreetId: string | null): void {
    if (this.hoveredStreetId === nextStreetId) return;

    const previousStreetId = this.hoveredStreetId;
    this.hoveredStreetId = nextStreetId;
    this._map.getContainer().style.cursor = nextStreetId ? 'pointer' : '';
    this.repaintHighlightedTiles(previousStreetId, nextStreetId);
  }

  private repaintHighlightedTiles(previousStreetId: string | null, nextStreetId: string | null): void {
    for (const tile of this.renderedTiles.values()) {
      if (!this.tileHasStreet(tile, previousStreetId) && !this.tileHasStreet(tile, nextStreetId)) continue;
      this.paintTile(tile, tile.greyPainted);
    }
  }

  private tileHasStreet(tile: RenderedTile, streetId: string | null): boolean {
    return Boolean(streetId && tile.streets.some(street => getStreetMatchIds(street).includes(streetId)));
  }

  private async findNearestStreet(
    latlng: L.LatLng,
    tolerancePx = CLICK_TOLERANCE_PX
  ): Promise<{ street: StreetSegment; distance: number } | null> {
    const dataZoom = getDataTileZoom(this._map.getZoom());
    const centerTile = latLngToTile(latlng.lat, latlng.lng, dataZoom);
    const clickPoint = this._map.latLngToLayerPoint(latlng);
    let nearest: { street: StreetSegment; distance: number } | null = null;

    for (const coord of getNearbyTiles(centerTile)) {
      const streets = await getStreetTile(coord);

      for (const street of streets) {
        const distance = this.distanceToStreet(clickPoint, street);
        if (distance <= tolerancePx && (!nearest || distance < nearest.distance)) {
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

export function StreetTileLayer({ interactive = true }: { interactive?: boolean }) {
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
    layerRef.current?.setInteractive(interactive);
  }, [interactive]);

  useEffect(() => {
    const layer = new StreetCanvasLayer({
      getWalkedIds: () => walkedIdsRef.current,
      onStreetClick: street => toggleStreetRef.current(street),
    });

    layer.addTo(map);
    layer.setInteractive(interactive);
    layerRef.current = layer;

    return () => {
      layer.removeFrom(map);
      layerRef.current = null;
    };
  }, [map]);

  return null;
}
