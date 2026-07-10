import { StreetSegment } from '../types';

export interface MapBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

interface ArcGISFeature {
  attributes: {
    OBJECTID?: number;
    PhysicalID?: number;
    SegmentID?: string;
    Street?: string;
    SAFStreetName?: string;
    SegmentTyp?: string;
    NonPed?: string;
    LBoro?: number;
    RBoro?: number;
    Shape__Length?: number;
    FeatureTyp?: string;
  };
  geometry?: {
    paths: number[][][];
  };
}

interface ArcGISResponse {
  features: ArcGISFeature[];
}

interface TileRecord {
  key: string;
  fetchedAt: string;
  streets: StreetSegment[];
}

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

const ARCGIS_API = 'https://services5.arcgis.com/GfwWNkhOj9bNBqoJ/arcgis/rest/services/LION/FeatureServer/0/query';
const ARCGIS_PAGE_SIZE = 2000;
const DB_NAME = 'nyc-street-walker-tile-cache-v6';
const OLD_DB_NAMES = [
  'nyc-street-walker-tile-cache-v1',
  'nyc-street-walker-tile-cache-v2',
  'nyc-street-walker-tile-cache-v3',
  'nyc-street-walker-tile-cache-v4',
  'nyc-street-walker-tile-cache-v5',
];
const DB_VERSION = 1;
const TILE_STORE = 'tiles';
const MIN_DATA_ZOOM = 12;
const MAX_DATA_ZOOM = 20;
const WALKABLE_STREET_WHERE = "FeatureTyp IN ('0', '6') AND SegmentTyp <> 'G'";

let dbPromise: Promise<IDBDatabase> | null = null;
const pendingTiles = new Map<string, Promise<StreetSegment[]>>();

export function getDataTileZoom(mapZoom: number): number {
  return Math.max(MIN_DATA_ZOOM, Math.min(MAX_DATA_ZOOM, Math.round(mapZoom)));
}

export function getTileKey({ z, x, y }: TileCoord): string {
  return `${z}/${x}/${y}`;
}

export function latLngToTile(lat: number, lng: number, z: number): TileCoord {
  const scale = 2 ** z;
  const latRad = (lat * Math.PI) / 180;
  const x = Math.floor(((lng + 180) / 360) * scale);
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * scale
  );

  return {
    z,
    x: clampTileCoord(x, scale),
    y: clampTileCoord(y, scale),
  };
}

export function getTileBounds({ z, x, y }: TileCoord): MapBounds {
  return {
    north: tileYToLat(y, z),
    south: tileYToLat(y + 1, z),
    west: tileXToLng(x, z),
    east: tileXToLng(x + 1, z),
  };
}

export function getTileCoordsForBounds(bounds: MapBounds, mapZoom: number): TileCoord[] {
  const z = getDataTileZoom(mapZoom);
  const scale = 2 ** z;
  const northwest = latLngToTile(bounds.north, bounds.west, z);
  const southeast = latLngToTile(bounds.south, bounds.east, z);
  const minX = clampTileCoord(Math.min(northwest.x, southeast.x), scale);
  const maxX = clampTileCoord(Math.max(northwest.x, southeast.x), scale);
  const minY = clampTileCoord(Math.min(northwest.y, southeast.y), scale);
  const maxY = clampTileCoord(Math.max(northwest.y, southeast.y), scale);
  const coords: TileCoord[] = [];

  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      coords.push({ z, x, y });
    }
  }

  return coords;
}

export async function getStreetTile(coord: TileCoord): Promise<StreetSegment[]> {
  const key = getTileKey(coord);
  const pending = pendingTiles.get(key);
  if (pending) return pending;

  const promise = loadStreetTile(coord).finally(() => {
    pendingTiles.delete(key);
  });
  pendingTiles.set(key, promise);
  return promise;
}

export async function getStreetsForBounds(
  bounds: MapBounds,
  mapZoom: number
): Promise<StreetSegment[]> {
  const tiles = await Promise.all(
    getTileCoordsForBounds(bounds, mapZoom).map(coord => getStreetTile(coord))
  );
  const deduped = new Map<string, StreetSegment>();

  for (const tile of tiles) {
    for (const street of tile) {
      deduped.set(street.id, street);
    }
  }

  return Array.from(deduped.values());
}

export async function getCachedTileCount(): Promise<number> {
  const db = await openTileDB();

  return new Promise((resolve, reject) => {
    const request = db.transaction(TILE_STORE, 'readonly').objectStore(TILE_STORE).count();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function clearTileCache(): Promise<void> {
  const db = await openTileDB();

  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(TILE_STORE, 'readwrite').objectStore(TILE_STORE).clear();
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function loadStreetTile(coord: TileCoord): Promise<StreetSegment[]> {
  const cached = await readTile(coord);
  if (cached) return cached.streets;

  const streets = await fetchTileFromArcGIS(coord);
  await writeTile({
    key: getTileKey(coord),
    fetchedAt: new Date().toISOString(),
    streets,
  });

  return streets;
}

async function openTileDB(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      cleanupOldTileDatabases();
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(TILE_STORE)) {
          db.createObjectStore(TILE_STORE, { keyPath: 'key' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  return dbPromise;
}

function cleanupOldTileDatabases(): void {
  for (const name of OLD_DB_NAMES) {
    indexedDB.deleteDatabase(name);
  }
}

async function readTile(coord: TileCoord): Promise<TileRecord | null> {
  const db = await openTileDB();
  const key = getTileKey(coord);

  return new Promise((resolve, reject) => {
    const request = db.transaction(TILE_STORE, 'readonly').objectStore(TILE_STORE).get(key);
    request.onsuccess = () => resolve((request.result as TileRecord | undefined) ?? null);
    request.onerror = () => reject(request.error);
  });
}

async function writeTile(record: TileRecord): Promise<void> {
  const db = await openTileDB();

  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(TILE_STORE, 'readwrite').objectStore(TILE_STORE).put(record);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function fetchTileFromArcGIS(coord: TileCoord): Promise<StreetSegment[]> {
  const streets = new Map<string, StreetSegment>();
  const bounds = getTileBounds(coord);
  let offset = 0;

  while (true) {
    const response = await fetch(`${ARCGIS_API}?${createArcGISParams(bounds, coord.z, offset).toString()}`);

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const data: ArcGISResponse = await response.json();

    if (!data.features) {
      throw new Error('Unexpected response format from ArcGIS');
    }

    for (const feature of data.features) {
      const street = parseStreetFeature(feature);
      if (street) {
        streets.set(street.id, street);
      }
    }

    if (data.features.length < ARCGIS_PAGE_SIZE) {
      break;
    }

    offset += ARCGIS_PAGE_SIZE;
  }

  return Array.from(streets.values());
}

function createArcGISParams(bounds: MapBounds, zoom: number, resultOffset: number): URLSearchParams {
  const geometryEnvelope = JSON.stringify({
    xmin: bounds.west,
    ymin: bounds.south,
    xmax: bounds.east,
    ymax: bounds.north,
    spatialReference: { wkid: 4326 }
  });

  return new URLSearchParams({
    where: WALKABLE_STREET_WHERE,
    geometry: geometryEnvelope,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'OBJECTID,PhysicalID,SegmentID,Street,SAFStreetName,SegmentTyp,NonPed,LBoro,RBoro,FeatureTyp,Shape__Length',
    returnGeometry: 'true',
    outSR: '4326',
    f: 'json',
    orderByFields: 'OBJECTID',
    resultOffset: String(resultOffset),
    resultRecordCount: String(ARCGIS_PAGE_SIZE),
    geometryPrecision: getGeometryPrecision(zoom),
    maxAllowableOffset: getMaxAllowableOffset(zoom),
  });
}

function parseStreetFeature(feature: ArcGISFeature): StreetSegment | null {
  const attrs = feature.attributes;
  const renderId = attrs.SegmentID?.trim() || String(attrs.OBJECTID ?? '');
  const walkId = attrs.PhysicalID ? String(attrs.PhysicalID) : renderId;
  if (!renderId || !feature.geometry) return null;
  if (attrs.FeatureTyp && attrs.FeatureTyp !== '0' && attrs.FeatureTyp !== '6') return null;
  if (attrs.SegmentTyp === 'G') return null;

  const geometry = parseGeometry(feature.geometry);
  if (geometry.length < 2) return null;

  return {
    id: renderId,
    walkId,
    name: attrs.Street?.trim() || attrs.SAFStreetName?.trim() || 'Unnamed Street',
    borough: attrs.LBoro || attrs.RBoro || 0,
    geometry,
    lengthFt: attrs.Shape__Length || 0,
  };
}

function parseGeometry(geometry: { paths: number[][][] }): [number, number][] {
  const points: [number, number][] = [];

  for (const path of geometry.paths) {
    for (const point of path) {
      points.push([point[1], point[0]]);
    }
  }

  return points;
}

function getMaxAllowableOffset(zoom: number): string {
  if (zoom <= 12) return '0.00006';
  if (zoom <= 13) return '0.00004';
  if (zoom <= 14) return '0.00002';
  if (zoom <= 15) return '0.00001';
  if (zoom <= 17) return '0.000004';
  return '0.000002';
}

function getGeometryPrecision(zoom: number): string {
  return zoom >= 16 ? '6' : '5';
}

function clampTileCoord(value: number, scale: number): number {
  return Math.max(0, Math.min(scale - 1, value));
}

function tileXToLng(x: number, z: number): number {
  return (x / 2 ** z) * 360 - 180;
}

function tileYToLat(y: number, z: number): number {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** z;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}
