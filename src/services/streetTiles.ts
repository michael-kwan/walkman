import { StreetSegment, getStreetWalkIds } from '../types';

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
    NodeIDFrom?: string;
    NodeIDTo?: string;
    NodeLevelF?: string;
    NodeLevelT?: string;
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

export const ARCGIS_API = 'https://services5.arcgis.com/GfwWNkhOj9bNBqoJ/arcgis/rest/services/LION/FeatureServer/0/query';
const ARCGIS_PAGE_SIZE = 2000;
const DB_NAME = 'nyc-street-walker-tile-cache-v9';
const OLD_DB_NAMES = [
  'nyc-street-walker-tile-cache-v1',
  'nyc-street-walker-tile-cache-v2',
  'nyc-street-walker-tile-cache-v3',
  'nyc-street-walker-tile-cache-v4',
  'nyc-street-walker-tile-cache-v5',
  'nyc-street-walker-tile-cache-v6',
  'nyc-street-walker-tile-cache-v7',
  'nyc-street-walker-tile-cache-v8',
];
const DB_VERSION = 1;
const TILE_STORE = 'tiles';
const MIN_DATA_ZOOM = 12;
const MAX_DATA_ZOOM = 20;
const MEMORY_TILE_LIMIT = 450;
export const WALKABLE_STREET_WHERE = "FeatureTyp IN ('0', '6') AND SegmentTyp <> 'G'";

let dbPromise: Promise<IDBDatabase> | null = null;
const pendingTiles = new Map<string, Promise<StreetSegment[]>>();
const memoryTiles = new Map<string, StreetSegment[]>();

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

export async function getStreetTile(coord: TileCoord): Promise<StreetSegment[]> {
  const key = getTileKey(coord);
  const memoryTile = readMemoryTile(key);
  if (memoryTile) return memoryTile;

  const pending = pendingTiles.get(key);
  if (pending) return pending;

  const promise = loadStreetTile(coord)
    .then(streets => {
      rememberMemoryTile(key, streets);
      return streets;
    })
    .finally(() => {
      pendingTiles.delete(key);
    });
  pendingTiles.set(key, promise);
  return promise;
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

  pendingTiles.clear();
  memoryTiles.clear();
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

  return mergeGradeSeparatedStreetSegments(Array.from(streets.values()));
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
    outFields: 'OBJECTID,PhysicalID,SegmentID,Street,SAFStreetName,SegmentTyp,NonPed,LBoro,RBoro,NodeIDFrom,NodeIDTo,NodeLevelF,NodeLevelT,FeatureTyp,Shape__Length',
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

  const street: StreetSegment = {
    id: renderId,
    name: attrs.Street?.trim() || attrs.SAFStreetName?.trim() || 'Unnamed Street',
    borough: attrs.LBoro || attrs.RBoro || 0,
    geometry,
    lengthFt: attrs.Shape__Length || 0,
  };

  if (walkId !== renderId) street.walkId = walkId;
  setOptionalString(street, 'fromNodeId', attrs.NodeIDFrom);
  setOptionalString(street, 'toNodeId', attrs.NodeIDTo);
  setOptionalNodeLevel(street, 'fromNodeLevel', attrs.NodeLevelF);
  setOptionalNodeLevel(street, 'toNodeLevel', attrs.NodeLevelT);

  return street;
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

interface EndpointRef {
  streetIndex: number;
  side: 'from' | 'to';
  nodeKey: string;
}

function mergeGradeSeparatedStreetSegments(streets: StreetSegment[]): StreetSegment[] {
  const endpointRefs = new Map<string, EndpointRef[]>();

  streets.forEach((street, streetIndex) => {
    addEndpointRef(endpointRefs, street, streetIndex, 'from');
    addEndpointRef(endpointRefs, street, streetIndex, 'to');
  });

  const adjacency = new Map<number, Set<number>>();

  for (const refs of endpointRefs.values()) {
    if (refs.length !== 2) continue;

    const [first, second] = refs;
    if (first.streetIndex === second.streetIndex) continue;

    const firstStreet = streets[first.streetIndex];
    const secondStreet = streets[second.streetIndex];
    if (normalizeStreetName(firstStreet.name) !== normalizeStreetName(secondStreet.name)) continue;

    addAdjacentStreet(adjacency, first.streetIndex, second.streetIndex);
  }

  if (adjacency.size === 0) return streets;

  const merged: StreetSegment[] = [];
  const visited = new Set<number>();

  for (let i = 0; i < streets.length; i++) {
    if (visited.has(i)) continue;

    const component = collectStreetComponent(i, adjacency, visited);
    if (component.length === 1) {
      merged.push(streets[i]);
    } else {
      merged.push(mergeStreetComponent(component, streets));
    }
  }

  return merged;
}

function addEndpointRef(
  endpointRefs: Map<string, EndpointRef[]>,
  street: StreetSegment,
  streetIndex: number,
  side: 'from' | 'to'
): void {
  const nodeKey = getStreetEndpointNodeKey(street, side);
  if (!nodeKey) return;

  const refs = endpointRefs.get(nodeKey);
  const ref = { streetIndex, side, nodeKey };
  if (refs) {
    refs.push(ref);
  } else {
    endpointRefs.set(nodeKey, [ref]);
  }
}

function addAdjacentStreet(adjacency: Map<number, Set<number>>, first: number, second: number): void {
  const firstSet = adjacency.get(first) ?? new Set<number>();
  const secondSet = adjacency.get(second) ?? new Set<number>();

  firstSet.add(second);
  secondSet.add(first);
  adjacency.set(first, firstSet);
  adjacency.set(second, secondSet);
}

function collectStreetComponent(
  start: number,
  adjacency: Map<number, Set<number>>,
  visited: Set<number>
): number[] {
  const component: number[] = [];
  const stack = [start];

  while (stack.length > 0) {
    const streetIndex = stack.pop();
    if (streetIndex === undefined || visited.has(streetIndex)) continue;

    visited.add(streetIndex);
    component.push(streetIndex);

    for (const next of adjacency.get(streetIndex) ?? []) {
      if (!visited.has(next)) {
        stack.push(next);
      }
    }
  }

  return component;
}

function mergeStreetComponent(component: number[], streets: StreetSegment[]): StreetSegment {
  const componentSet = new Set(component);
  const nodeEdges = new Map<string, number[]>();

  for (const streetIndex of component) {
    for (const side of ['from', 'to'] as const) {
      const nodeKey = getStreetEndpointNodeKey(streets[streetIndex], side);
      if (!nodeKey) continue;

      const edges = nodeEdges.get(nodeKey);
      if (edges) {
        edges.push(streetIndex);
      } else {
        nodeEdges.set(nodeKey, [streetIndex]);
      }
    }
  }

  const firstStreet = streets[component[0]];
  const startNode = getComponentStartNode(component, streets, nodeEdges);
  const orderedGeometry = orderStreetComponentGeometry(componentSet, streets, nodeEdges, startNode);
  const endpoints = getMergedEndpoints(startNode, orderedGeometry.endNode);
  const sortedIds = component.map(index => streets[index].id).sort();
  const walkIds = uniqueStrings(component.flatMap(index => getStreetWalkIds(streets[index])));

  return {
    id: `m:${sortedIds.join('.')}`,
    walkIds,
    renderIds: sortedIds,
    name: firstStreet.name,
    borough: firstStreet.borough,
    fromNodeId: endpoints.fromNodeId,
    toNodeId: endpoints.toNodeId,
    fromNodeLevel: endpoints.fromNodeLevel,
    toNodeLevel: endpoints.toNodeLevel,
    geometry: orderedGeometry.geometry,
    lengthFt: component.reduce((total, index) => total + streets[index].lengthFt, 0),
  };
}

function getComponentStartNode(
  component: number[],
  streets: StreetSegment[],
  nodeEdges: Map<string, number[]>
): string {
  for (const [nodeKey, edges] of nodeEdges) {
    if (edges.length === 1) return nodeKey;
  }

  return getStreetEndpointNodeKey(streets[component[0]], 'from') ?? '';
}

function orderStreetComponentGeometry(
  component: Set<number>,
  streets: StreetSegment[],
  nodeEdges: Map<string, number[]>,
  startNode: string
): { geometry: [number, number][]; endNode: string } {
  const visited = new Set<number>();
  const geometry: [number, number][] = [];
  let currentNode = startNode;

  while (visited.size < component.size) {
    const nextStreetIndex = (nodeEdges.get(currentNode) ?? []).find(index => {
      return component.has(index) && !visited.has(index);
    });

    if (nextStreetIndex === undefined) {
      const fallbackIndex = Array.from(component).find(index => !visited.has(index));
      if (fallbackIndex === undefined) break;

      appendGeometry(geometry, streets[fallbackIndex].geometry);
      visited.add(fallbackIndex);
      currentNode = getStreetEndpointNodeKey(streets[fallbackIndex], 'to') ?? currentNode;
      continue;
    }

    const street = streets[nextStreetIndex];
    const fromNode = getStreetEndpointNodeKey(street, 'from');
    const toNode = getStreetEndpointNodeKey(street, 'to');
    const shouldReverse = toNode === currentNode;
    const nextGeometry = shouldReverse ? [...street.geometry].reverse() : street.geometry;

    appendGeometry(geometry, nextGeometry);
    visited.add(nextStreetIndex);
    currentNode = shouldReverse ? fromNode ?? currentNode : toNode ?? currentNode;
  }

  return { geometry, endNode: currentNode };
}

function appendGeometry(target: [number, number][], source: [number, number][]): void {
  for (const point of source) {
    const previous = target[target.length - 1];
    if (previous && previous[0] === point[0] && previous[1] === point[1]) continue;
    target.push(point);
  }
}

function getMergedEndpoints(
  fromNodeKey: string,
  toNodeKey: string
): Pick<StreetSegment, 'fromNodeId' | 'toNodeId' | 'fromNodeLevel' | 'toNodeLevel'> {
  const fromNode = parseEndpointNodeKey(fromNodeKey);
  const toNode = parseEndpointNodeKey(toNodeKey);
  const endpoints: Pick<StreetSegment, 'fromNodeId' | 'toNodeId' | 'fromNodeLevel' | 'toNodeLevel'> = {};

  if (fromNode) {
    endpoints.fromNodeId = fromNode.id;
    if (fromNode.level !== 'M') endpoints.fromNodeLevel = fromNode.level;
  }

  if (toNode) {
    endpoints.toNodeId = toNode.id;
    if (toNode.level !== 'M') endpoints.toNodeLevel = toNode.level;
  }

  return endpoints;
}

function getStreetEndpointNodeKey(street: StreetSegment, side: 'from' | 'to'): string | null {
  const id = side === 'from' ? street.fromNodeId : street.toNodeId;
  if (!id) return null;

  return `${id}:${getStreetEndpointLevel(street, side)}`;
}

function getStreetEndpointLevel(street: StreetSegment, side: 'from' | 'to'): string {
  return side === 'from'
    ? street.fromNodeLevel ?? 'M'
    : street.toNodeLevel ?? 'M';
}

function parseEndpointNodeKey(nodeKey: string): { id: string; level: string } | null {
  const [id, level] = nodeKey.split(':');
  if (!id || !level) return null;

  return { id, level };
}

function normalizeStreetName(name: string): string {
  return name.trim().toUpperCase().replace(/\s+/g, ' ');
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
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

function readMemoryTile(key: string): StreetSegment[] | null {
  const streets = memoryTiles.get(key);
  if (!streets) return null;

  memoryTiles.delete(key);
  memoryTiles.set(key, streets);
  return streets;
}

function rememberMemoryTile(key: string, streets: StreetSegment[]): void {
  memoryTiles.set(key, streets);

  while (memoryTiles.size > MEMORY_TILE_LIMIT) {
    const oldestKey = memoryTiles.keys().next().value;
    if (!oldestKey) break;
    memoryTiles.delete(oldestKey);
  }
}

function setOptionalString(
  street: StreetSegment,
  key: 'fromNodeId' | 'toNodeId',
  value: string | undefined
): void {
  const trimmed = value?.trim();
  if (trimmed) {
    street[key] = trimmed;
  }
}

function setOptionalNodeLevel(
  street: StreetSegment,
  key: 'fromNodeLevel' | 'toNodeLevel',
  value: string | undefined
): void {
  const trimmed = value?.trim();
  if (trimmed && trimmed !== 'M') {
    street[key] = trimmed;
  }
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
