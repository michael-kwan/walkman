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
import { getDataTileZoom, getStreetTile, getTileKey, latLngToTile, TileCoord } from '../../services/streetTiles';
import { StreetTileLayer } from './StreetTileLayer';

interface StreetWebGLLayerCallbacks {
  getWalkedIds: () => Set<string>;
  onStreetClick: (street: StreetSegment) => void;
}

interface GLResources {
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  positionBuffer: WebGLBuffer;
  positionAttribute: number;
  resolutionUniform: WebGLUniformLocation;
  colorUniform: WebGLUniformLocation;
}

const CLICK_TOLERANCE_PX = 10;
const HOVER_TOLERANCE_PX = 8;
const TILE_BUFFER = 1;
const GREY_COLOR: [number, number, number, number] = [0.42, 0.45, 0.5, 0.72];
const WALKED_COLOR: [number, number, number, number] = [0.13, 0.77, 0.37, 1];
const HIGHLIGHT_CASING_COLOR: [number, number, number, number] = [1, 1, 1, 0.92];
const HIGHLIGHT_COLOR: [number, number, number, number] = [0.96, 0.62, 0.04, 1];

class StreetGPUOverlay extends L.Layer {
  private callbacks: StreetWebGLLayerCallbacks;
  private canvas: HTMLCanvasElement | null = null;
  private glResources: GLResources | null = null;
  private loadedTiles = new Map<string, StreetSegment[]>();
  private currentTileKeys = new Set<string>();
  private pendingTileKeys = new Set<string>();
  private renderFrame: number | null = null;
  private hoveredStreetId: string | null = null;
  private latestHoverLatLng: L.LatLng | null = null;
  private hoverLookupPending = false;
  private zooming = false;
  private active = false;
  private interactive = true;

  constructor(callbacks: StreetWebGLLayerCallbacks) {
    super();
    this.callbacks = callbacks;
  }

  repaint(): void {
    this.requestRender();
  }

  setInteractive(interactive: boolean): void {
    this.interactive = interactive;
    if (!interactive) {
      this.latestHoverLatLng = null;
      this.setHoveredStreet(null);
    }
  }

  override onAdd(map: L.Map): this {
    this.active = true;
    this.canvas = L.DomUtil.create('canvas', 'street-webgl-layer') as HTMLCanvasElement;
    map.getPanes().overlayPane.appendChild(this.canvas);
    this.glResources = createGLResources(this.canvas);

    map.on('click', this.handleClick, this);
    map.on('mousemove', this.handleMouseMove, this);
    map.on('mouseout', this.handleMouseOut, this);
    map.on('zoomstart', this.handleZoomStart, this);
    map.on('move zoom resize viewreset', this.handleMapViewChange, this);
    map.on('moveend zoomend', this.handleMapSettled, this);

    this.resetCanvas();
    this.updateVisibleTiles();
    this.requestRender();
    return this;
  }

  override onRemove(map: L.Map): this {
    this.active = false;
    map.off('click', this.handleClick, this);
    map.off('mousemove', this.handleMouseMove, this);
    map.off('mouseout', this.handleMouseOut, this);
    map.off('zoomstart', this.handleZoomStart, this);
    map.off('move zoom resize viewreset', this.handleMapViewChange, this);
    map.off('moveend zoomend', this.handleMapSettled, this);
    map.getContainer().style.cursor = '';

    if (this.renderFrame !== null) {
      window.cancelAnimationFrame(this.renderFrame);
      this.renderFrame = null;
    }

    this.canvas?.remove();
    this.canvas = null;
    this.glResources = null;
    this.loadedTiles.clear();
    this.currentTileKeys.clear();
    this.pendingTileKeys.clear();
    return this;
  }

  private handleZoomStart(): void {
    this.zooming = true;
    if (this.canvas) {
      this.canvas.style.opacity = '0';
    }
  }

  private handleMapViewChange(): void {
    this.resetCanvas();
    if (this.zooming) {
      return;
    }

    this.requestRender();
  }

  private handleMapSettled(): void {
    const wasZooming = this.zooming;
    this.zooming = false;
    this.resetCanvas();
    if (wasZooming) {
      this.renderNow();
      if (this.canvas) {
        this.canvas.style.opacity = '1';
      }
    }
    this.updateVisibleTiles();
    this.requestRender();
  }

  private resetCanvas(): void {
    if (!this.canvas || !this._map) return;

    const size = this._map.getSize();
    const topLeft = this._map.containerPointToLayerPoint([0, 0]);
    const pixelRatio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.ceil(size.x * pixelRatio));
    const height = Math.max(1, Math.ceil(size.y * pixelRatio));

    L.DomUtil.setPosition(this.canvas, topLeft);
    this.canvas.style.width = `${size.x}px`;
    this.canvas.style.height = `${size.y}px`;

    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
  }

  private updateVisibleTiles(): void {
    const dataZoom = getDataTileZoom(this._map.getZoom());
    const coords = getVisibleTileCoords(this._map, dataZoom);
    const nextTileKeys = new Set(coords.map(coord => getTileKey(coord)));
    this.currentTileKeys = nextTileKeys;

    for (const key of this.loadedTiles.keys()) {
      if (!nextTileKeys.has(key)) {
        this.loadedTiles.delete(key);
      }
    }

    for (const coord of coords) {
      const key = getTileKey(coord);
      if (this.loadedTiles.has(key) || this.pendingTileKeys.has(key)) continue;

      this.pendingTileKeys.add(key);
      getStreetTile(coord)
        .then(streets => {
          if (!this.active || !this.currentTileKeys.has(key)) return;
          this.loadedTiles.set(key, streets);
          this.requestRender();
        })
        .catch(error => {
          console.warn('Unable to load street tile', key, error);
        })
        .finally(() => {
          this.pendingTileKeys.delete(key);
        });
    }
  }

  private requestRender(): void {
    if (this.renderFrame !== null) return;

    this.renderFrame = window.requestAnimationFrame(() => {
      this.renderFrame = null;
      this.render();
    });
  }

  private renderNow(): void {
    if (this.renderFrame !== null) {
      window.cancelAnimationFrame(this.renderFrame);
      this.renderFrame = null;
    }

    this.render();
  }

  private render(): void {
    if (!this.canvas || !this.glResources || !this._map) return;

    const { gl } = this.glResources;
    const size = this._map.getSize();
    const topLeft = this._map.containerPointToLayerPoint([0, 0]);
    const walkedIds = expandWalkedIds(this.callbacks.getWalkedIds());
    const greyVertices: number[] = [];
    const walkedVertices: number[] = [];
    const highlightCasingVertices: number[] = [];
    const highlightVertices: number[] = [];
    const seenStreetIds = new Set<string>();
    const widths = getLineWidths(this._map.getZoom());

    for (const streets of this.loadedTiles.values()) {
      for (const street of streets) {
        if (seenStreetIds.has(street.id)) continue;
        seenStreetIds.add(street.id);

        const isWalked = streetMatchesWalkedIds(street, walkedIds);
        appendStreetVertices(
          street,
          isWalked ? walkedVertices : greyVertices,
          this._map,
          topLeft,
          isWalked ? widths.walked : widths.grey,
          size
        );

        if (this.hoveredStreetId && getStreetMatchIds(street).includes(this.hoveredStreetId)) {
          appendStreetVertices(street, highlightCasingVertices, this._map, topLeft, widths.highlightCasing, size);
          appendStreetVertices(street, highlightVertices, this._map, topLeft, widths.highlight, size);
        }
      }
    }

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    drawVertexBatch(this.glResources, greyVertices, GREY_COLOR, size);
    drawVertexBatch(this.glResources, walkedVertices, WALKED_COLOR, size);
    drawVertexBatch(this.glResources, highlightCasingVertices, HIGHLIGHT_CASING_COLOR, size);
    drawVertexBatch(this.glResources, highlightVertices, HIGHLIGHT_COLOR, size);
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

    this.hoveredStreetId = nextStreetId;
    this._map.getContainer().style.cursor = nextStreetId ? 'pointer' : '';
    this.requestRender();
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
}

function createGLResources(canvas: HTMLCanvasElement): GLResources | null {
  const gl = canvas.getContext('webgl', {
    alpha: true,
    antialias: true,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
  });

  if (!gl) {
    console.warn('WebGL is not available for street rendering.');
    return null;
  }

  const vertexShader = compileShader(
    gl,
    gl.VERTEX_SHADER,
    `
      attribute vec2 a_position;
      uniform vec2 u_resolution;

      void main() {
        vec2 zeroToOne = a_position / u_resolution;
        vec2 clipSpace = zeroToOne * 2.0 - 1.0;
        gl_Position = vec4(clipSpace.x, -clipSpace.y, 0.0, 1.0);
      }
    `
  );
  const fragmentShader = compileShader(
    gl,
    gl.FRAGMENT_SHADER,
    `
      precision mediump float;
      uniform vec4 u_color;

      void main() {
        gl_FragColor = u_color;
      }
    `
  );
  const program = gl.createProgram();
  const positionBuffer = gl.createBuffer();

  if (!program || !positionBuffer) {
    return null;
  }

  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) ?? 'Unable to link street WebGL shader program');
  }

  const resolutionUniform = gl.getUniformLocation(program, 'u_resolution');
  const colorUniform = gl.getUniformLocation(program, 'u_color');

  if (!resolutionUniform || !colorUniform) {
    throw new Error('Unable to initialize street WebGL uniforms');
  }

  return {
    gl,
    program,
    positionBuffer,
    positionAttribute: gl.getAttribLocation(program, 'a_position'),
    resolutionUniform,
    colorUniform,
  };
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('Unable to create street WebGL shader');
  }

  gl.shaderSource(shader, source);
  gl.compileShader(shader);

  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) ?? 'Unable to compile street WebGL shader');
  }

  return shader;
}

function drawVertexBatch(
  resources: GLResources,
  vertices: number[],
  color: [number, number, number, number],
  size: L.Point
): void {
  if (vertices.length === 0) return;

  const { gl } = resources;
  gl.useProgram(resources.program);
  gl.bindBuffer(gl.ARRAY_BUFFER, resources.positionBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STREAM_DRAW);
  gl.enableVertexAttribArray(resources.positionAttribute);
  gl.vertexAttribPointer(resources.positionAttribute, 2, gl.FLOAT, false, 0, 0);
  gl.uniform2f(resources.resolutionUniform, size.x, size.y);
  gl.uniform4f(resources.colorUniform, color[0], color[1], color[2], color[3]);
  gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 2);
}

function appendStreetVertices(
  street: StreetSegment,
  vertices: number[],
  map: L.Map,
  topLeft: L.Point,
  width: number,
  viewportSize: L.Point
): void {
  if (street.geometry.length < 2) return;

  let previous = projectStreetPoint(street.geometry[0], map, topLeft);

  for (let i = 1; i < street.geometry.length; i++) {
    const current = projectStreetPoint(street.geometry[i], map, topLeft);
    appendSegmentVertices(previous, current, vertices, width, viewportSize);
    previous = current;
  }
}

function projectStreetPoint(point: [number, number], map: L.Map, topLeft: L.Point): L.Point {
  return map.latLngToLayerPoint(point).subtract(topLeft);
}

function appendSegmentVertices(
  start: L.Point,
  end: L.Point,
  vertices: number[],
  width: number,
  viewportSize: L.Point
): void {
  if (!segmentIntersectsViewport(start, end, viewportSize, width + 24)) return;

  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length < 0.25) return;

  const halfWidth = width / 2;
  const unitX = dx / length;
  const unitY = dy / length;
  const normalX = -unitY * halfWidth;
  const normalY = unitX * halfWidth;
  const capX = unitX * halfWidth;
  const capY = unitY * halfWidth;
  const startX = start.x - capX;
  const startY = start.y - capY;
  const endX = end.x + capX;
  const endY = end.y + capY;

  vertices.push(
    startX + normalX,
    startY + normalY,
    startX - normalX,
    startY - normalY,
    endX + normalX,
    endY + normalY,
    startX - normalX,
    startY - normalY,
    endX + normalX,
    endY + normalY,
    endX - normalX,
    endY - normalY
  );
}

function segmentIntersectsViewport(start: L.Point, end: L.Point, size: L.Point, buffer: number): boolean {
  const minX = Math.min(start.x, end.x);
  const maxX = Math.max(start.x, end.x);
  const minY = Math.min(start.y, end.y);
  const maxY = Math.max(start.y, end.y);

  return maxX >= -buffer && minX <= size.x + buffer && maxY >= -buffer && minY <= size.y + buffer;
}

function getLineWidths(zoom: number): {
  grey: number;
  walked: number;
  highlightCasing: number;
  highlight: number;
} {
  if (zoom <= 12) {
    return { grey: 2, walked: 3.25, highlightCasing: 7, highlight: 4.5 };
  }

  if (zoom <= 15) {
    return { grey: 2.5, walked: 4, highlightCasing: 8, highlight: 5 };
  }

  return { grey: 3, walked: 4.75, highlightCasing: 9, highlight: 5.75 };
}

function getVisibleTileCoords(map: L.Map, dataZoom: number): TileCoord[] {
  const bounds = map.getBounds();
  const northWest = latLngToTile(bounds.getNorth(), bounds.getWest(), dataZoom);
  const southEast = latLngToTile(bounds.getSouth(), bounds.getEast(), dataZoom);
  const maxTile = 2 ** dataZoom - 1;
  const minX = Math.max(0, Math.min(northWest.x, southEast.x) - TILE_BUFFER);
  const maxX = Math.min(maxTile, Math.max(northWest.x, southEast.x) + TILE_BUFFER);
  const minY = Math.max(0, Math.min(northWest.y, southEast.y) - TILE_BUFFER);
  const maxY = Math.min(maxTile, Math.max(northWest.y, southEast.y) + TILE_BUFFER);
  const coords: TileCoord[] = [];

  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      coords.push({ z: dataZoom, x, y });
    }
  }

  return coords;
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

function canUseWebGL(): boolean {
  const canvas = document.createElement('canvas');
  return Boolean(canvas.getContext('webgl'));
}

export function StreetWebGLLayer({ interactive = true }: { interactive?: boolean }) {
  const map = useMap();
  const { walkedIds, toggleStreet } = useWalkedStreets();
  const supportsWebGLRef = useRef<boolean | null>(null);
  const walkedIdsRef = useRef(walkedIds);
  const toggleStreetRef = useRef(toggleStreet);
  const layerRef = useRef<StreetGPUOverlay | null>(null);

  if (supportsWebGLRef.current === null) {
    supportsWebGLRef.current = canUseWebGL();
  }

  useEffect(() => {
    if (!supportsWebGLRef.current) return;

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
    if (!supportsWebGLRef.current) return;

    const layer = new StreetGPUOverlay({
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

  if (!supportsWebGLRef.current) {
    return <StreetTileLayer interactive={interactive} />;
  }

  return null;
}
