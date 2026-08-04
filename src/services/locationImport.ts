import { StreetSegment, StreetSummary, getStreetSummaries, getStreetWalkIds } from '../types';
import { fetchStreetSummariesForWalkIds } from './streetStats';
import { TileCoord, getStreetTile, getTileKey, latLngToTile } from './streetTiles';

export interface LocationPoint {
  lat: number;
  lng: number;
  timestampMs?: number;
  segmentId?: string;
  sequence?: number;
  headingDeg?: number;
}

export interface MatchProgress {
  matchedCount: number;
  processedPoints: number;
  totalPoints: number;
}

export interface ParsedLocationImport {
  points: LocationPoint[];
  sourceLabel: string;
}

export interface LocationMatchResult {
  walkedIds: string[];
  streetSummaries: StreetSummary[];
}

const NYC_BOUNDS = {
  north: 40.95,
  south: 40.45,
  east: -73.65,
  west: -74.35,
};

const IMPORT_TILE_ZOOM = 18;
const MATCH_THRESHOLD_METERS = 28;
const MIN_POINT_SPACING_METERS = 12;
const INTERPOLATION_STEP_METERS = 22;
const MAX_INTERPOLATION_DISTANCE_METERS = 220;
const MAX_INTERPOLATION_GAP_MS = 8 * 60 * 1000;
const MAX_MATCH_POINTS = 25000;
const MAX_HEADING_DIFFERENCE_DEGREES = 80;
const HEADING_SCORE_PENALTY_METERS = 16;

export function parseLocationImportFile(content: string, fileName = ''): ParsedLocationImport | null {
  const lowerName = fileName.toLowerCase();

  if (lowerName.endsWith('.gpx') || lowerName.endsWith('.xml') || content.trimStart().startsWith('<')) {
    const points = parseGpxLocationPoints(content);
    return points ? { points, sourceLabel: 'GPX' } : null;
  }

  const points = parseGoogleLocationPoints(content);
  return points ? { points, sourceLabel: 'Google location JSON' } : null;
}

export function parseGoogleLocationPoints(content: string): LocationPoint[] | null {
  let data: unknown;

  try {
    data = JSON.parse(content);
  } catch {
    return null;
  }

  const points: LocationPoint[] = [];
  const stack: unknown[] = [data];

  while (stack.length > 0) {
    const value = stack.pop();

    if (Array.isArray(value)) {
      for (const item of value) {
        stack.push(item);
      }
      continue;
    }

    if (!value || typeof value !== 'object') continue;

    const record = value as Record<string, unknown>;
    const e7Point = parseE7Point(record);
    if (e7Point) {
      points.push(e7Point);
    }

    const decimalPoint = parseDecimalPoint(record);
    if (decimalPoint) {
      points.push(decimalPoint);
    }

    for (const item of Object.values(record)) {
      if (typeof item === 'string') {
        const geoPoint = parseGeoString(item, record);
        if (geoPoint) {
          points.push(geoPoint);
        }
      } else if (item && typeof item === 'object') {
        stack.push(item);
      }
    }
  }

  const normalized = normalizeLocationPoints(points);
  return normalized.length > 0 ? normalized : null;
}

export function parseGpxLocationPoints(content: string): LocationPoint[] | null {
  const doc = new DOMParser().parseFromString(content, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) return null;

  const points: LocationPoint[] = [];
  let sequence = 0;

  Array.from(doc.getElementsByTagName('trk')).forEach((track, trackIndex) => {
    const segments = Array.from(track.getElementsByTagName('trkseg'));

    for (const [segmentIndex, segment] of segments.entries()) {
      const segmentId = `track-${trackIndex}-segment-${segmentIndex}`;
      for (const point of Array.from(segment.getElementsByTagName('trkpt'))) {
        const parsed = parseGpxPoint(point, segmentId, sequence);
        sequence++;
        if (parsed) points.push(parsed);
      }
    }
  });

  Array.from(doc.getElementsByTagName('rte')).forEach((route, routeIndex) => {
    const segmentId = `route-${routeIndex}`;
    for (const point of Array.from(route.getElementsByTagName('rtept'))) {
      const parsed = parseGpxPoint(point, segmentId, sequence);
      sequence++;
      if (parsed) points.push(parsed);
    }
  });

  const normalized = normalizeLocationPoints(points);
  return normalized.length > 0 ? normalized : null;
}

export async function matchLocationPointsToStreets(
  rawPoints: LocationPoint[],
  onProgress?: (progress: MatchProgress) => void
): Promise<LocationMatchResult> {
  const points = addPointHeadings(capPointCount(expandTrackPoints(normalizeLocationPoints(rawPoints))));
  const groups = groupPointsByTile(points);
  const matchedIds = new Set<string>();
  const matchedSummaries = new Map<string, StreetSummary>();
  let processedPoints = 0;

  for (const [tileKey, tilePoints] of groups) {
    const center = parseTileKey(tileKey);
    const candidates = await loadCandidateStreets(center);

    for (const point of tilePoints) {
      const nearest = findNearestStreet(point, candidates);
      if (nearest) {
        for (const walkId of getStreetWalkIds(nearest)) {
          matchedIds.add(walkId);
        }
        for (const summary of getStreetSummaries(nearest)) {
          mergeMatchedSummary(matchedSummaries, summary);
        }
      }
      processedPoints++;
    }

    onProgress?.({
      matchedCount: matchedIds.size,
      processedPoints,
      totalPoints: points.length,
    });

    await yieldToBrowser();
  }

  const walkedIds = Array.from(matchedIds);
  const fullSummaries = await fetchStreetSummariesForWalkIds(walkedIds);
  for (const summary of fullSummaries) {
    mergeMatchedSummary(matchedSummaries, summary);
  }

  return {
    walkedIds,
    streetSummaries: Array.from(matchedSummaries.values()),
  };
}

function parseE7Point(record: Record<string, unknown>): LocationPoint | null {
  const lat = toNumber(record.latitudeE7);
  const lng = toNumber(record.longitudeE7);
  if (lat === null || lng === null) return null;

  return toValidPoint(lat / 1e7, lng / 1e7, record);
}

function parseDecimalPoint(record: Record<string, unknown>): LocationPoint | null {
  const lat = toNumber(record.latitude ?? record.lat);
  const lng = toNumber(record.longitude ?? record.lng ?? record.lon);
  if (lat === null || lng === null) return null;

  return toValidPoint(lat, lng, record);
}

function parseGeoString(value: string, record: Record<string, unknown>): LocationPoint | null {
  const match = value.match(/^geo:([-+]?\d+(?:\.\d+)?),([-+]?\d+(?:\.\d+)?)/i);
  if (!match) return null;

  return toValidPoint(Number(match[1]), Number(match[2]), record);
}

function parseGpxPoint(point: Element, segmentId: string, sequence: number): LocationPoint | null {
  const lat = toNumber(point.getAttribute('lat'));
  const lng = toNumber(point.getAttribute('lon') ?? point.getAttribute('lng'));
  if (lat === null || lng === null || !isInNYC(lat, lng)) return null;

  const time = point.getElementsByTagName('time')[0]?.textContent?.trim();
  const timestampMs = time ? Date.parse(time) : undefined;

  return {
    lat,
    lng,
    timestampMs: timestampMs !== undefined && Number.isFinite(timestampMs) ? timestampMs : undefined,
    segmentId,
    sequence,
  };
}

function toValidPoint(lat: number, lng: number, record: Record<string, unknown>): LocationPoint | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (!isInNYC(lat, lng)) return null;

  return {
    lat,
    lng,
    timestampMs: parseTimestamp(record),
  };
}

function normalizeLocationPoints(points: LocationPoint[]): LocationPoint[] {
  const hasSequence = points.some(point => point.sequence !== undefined);
  const sorted = [...points]
    .filter(point => isInNYC(point.lat, point.lng))
    .sort((a, b) => {
      if (hasSequence) {
        return (a.sequence ?? Number.MAX_SAFE_INTEGER) - (b.sequence ?? Number.MAX_SAFE_INTEGER);
      }

      return (a.timestampMs ?? 0) - (b.timestampMs ?? 0);
    });
  const normalized: LocationPoint[] = [];
  const seen = new Set<string>();

  for (const point of sorted) {
    const key = `${point.segmentId ?? ''},${point.lat.toFixed(6)},${point.lng.toFixed(6)},${point.timestampMs ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const previous = normalized[normalized.length - 1];
    if (
      previous &&
      isSameTrackSegment(previous, point) &&
      distanceMeters(previous, point) < MIN_POINT_SPACING_METERS
    ) {
      continue;
    }

    normalized.push(point);
  }

  return normalized;
}

function expandTrackPoints(points: LocationPoint[]): LocationPoint[] {
  const expanded: LocationPoint[] = [];

  for (let i = 0; i < points.length; i++) {
    const current = points[i];
    expanded.push(current);

    const next = points[i + 1];
    if (!next || !isSameTrackSegment(current, next)) continue;

    const distance = distanceMeters(current, next);
    const timeGap = getTimeGap(current, next);
    const canInterpolate =
      distance >= INTERPOLATION_STEP_METERS * 1.5 &&
      distance <= MAX_INTERPOLATION_DISTANCE_METERS &&
      (timeGap === null || timeGap <= MAX_INTERPOLATION_GAP_MS);

    if (!canInterpolate) continue;

    const steps = Math.floor(distance / INTERPOLATION_STEP_METERS);
    for (let step = 1; step < steps; step++) {
      const amount = step / steps;
      expanded.push({
        lat: interpolate(current.lat, next.lat, amount),
        lng: interpolate(current.lng, next.lng, amount),
        segmentId: current.segmentId,
        sequence: current.sequence !== undefined && next.sequence !== undefined
          ? interpolate(current.sequence, next.sequence, amount)
          : undefined,
      });
    }
  }

  return expanded;
}

function capPointCount(points: LocationPoint[]): LocationPoint[] {
  if (points.length <= MAX_MATCH_POINTS) return points;

  const stride = Math.ceil(points.length / MAX_MATCH_POINTS);
  return points.filter((_, index) => index % stride === 0);
}

function groupPointsByTile(points: LocationPoint[]): Map<string, LocationPoint[]> {
  const groups = new Map<string, LocationPoint[]>();

  for (const point of points) {
    const tile = latLngToTile(point.lat, point.lng, IMPORT_TILE_ZOOM);
    const key = getTileKey(tile);
    const group = groups.get(key);

    if (group) {
      group.push(point);
    } else {
      groups.set(key, [point]);
    }
  }

  return groups;
}

async function loadCandidateStreets(center: TileCoord): Promise<StreetSegment[]> {
  const streets = new Map<string, StreetSegment>();

  for (const tile of getNearbyTiles(center)) {
    for (const street of await getStreetTile(tile)) {
      streets.set(street.id, street);
    }
  }

  return Array.from(streets.values());
}

function findNearestStreet(point: LocationPoint, streets: StreetSegment[]): StreetSegment | null {
  let bestStreet: StreetSegment | null = null;
  let bestScore = Infinity;
  let bestDistance = Infinity;

  for (const street of streets) {
    const match = distanceToStreetMeters(point, street);
    if (!isHeadingCompatible(point, match)) continue;

    const score = getMatchScore(point, match);
    if (score < bestScore) {
      bestScore = score;
      bestDistance = match.distance;
      bestStreet = street;
    }
  }

  return bestDistance <= MATCH_THRESHOLD_METERS ? bestStreet : null;
}

function distanceToStreetMeters(point: LocationPoint, street: StreetSegment): { distance: number; bearingDeg?: number } {
  let bestMatch: { distance: number; bearingDeg?: number } = { distance: Infinity };

  for (let i = 1; i < street.geometry.length; i++) {
    const start = toPointMeters(street.geometry[i - 1][0], street.geometry[i - 1][1], point.lat);
    const end = toPointMeters(street.geometry[i][0], street.geometry[i][1], point.lat);
    const target = toPointMeters(point.lat, point.lng, point.lat);
    const distance = distanceToSegmentMeters(target, start, end);

    if (distance < bestMatch.distance) {
      bestMatch = {
        distance,
        bearingDeg: bearingDegrees(street.geometry[i - 1], street.geometry[i]),
      };
    }
  }

  return bestMatch;
}

function addPointHeadings(points: LocationPoint[]): LocationPoint[] {
  return points.map((point, index) => {
    const previous = findNeighborPoint(points, index, -1);
    const next = findNeighborPoint(points, index, 1);
    const start = previous ?? point;
    const end = next ?? point;

    if (start === end || distanceMeters(start, end) < MIN_POINT_SPACING_METERS) {
      return point;
    }

    return {
      ...point,
      headingDeg: bearingDegrees([start.lat, start.lng], [end.lat, end.lng]),
    };
  });
}

function findNeighborPoint(points: LocationPoint[], index: number, direction: -1 | 1): LocationPoint | null {
  const point = points[index];

  for (let i = index + direction; i >= 0 && i < points.length; i += direction) {
    if (isSameTrackSegment(point, points[i])) {
      return points[i];
    }
  }

  return null;
}

function isHeadingCompatible(
  point: LocationPoint,
  match: { distance: number; bearingDeg?: number }
): boolean {
  if (point.headingDeg === undefined || match.bearingDeg === undefined) return true;
  return bearingDifferenceDegrees(point.headingDeg, match.bearingDeg) <= MAX_HEADING_DIFFERENCE_DEGREES;
}

function getMatchScore(point: LocationPoint, match: { distance: number; bearingDeg?: number }): number {
  if (point.headingDeg === undefined || match.bearingDeg === undefined) return match.distance;

  const difference = bearingDifferenceDegrees(point.headingDeg, match.bearingDeg);
  return match.distance + (difference / MAX_HEADING_DIFFERENCE_DEGREES) * HEADING_SCORE_PENALTY_METERS;
}

function distanceMeters(a: LocationPoint, b: LocationPoint): number {
  const dx = (b.lng - a.lng) * Math.cos(((a.lat + b.lat) / 2 * Math.PI) / 180) * 111320;
  const dy = (b.lat - a.lat) * 110540;
  return Math.hypot(dx, dy);
}

function distanceToSegmentMeters(
  point: [number, number],
  start: [number, number],
  end: [number, number]
): number {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const segmentLengthSquared = dx * dx + dy * dy;

  if (segmentLengthSquared === 0) {
    return Math.hypot(point[0] - start[0], point[1] - start[1]);
  }

  const amount = Math.max(
    0,
    Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / segmentLengthSquared)
  );

  return Math.hypot(point[0] - (start[0] + amount * dx), point[1] - (start[1] + amount * dy));
}

function toPointMeters(lat: number, lng: number, originLat: number): [number, number] {
  return [
    lng * Math.cos((originLat * Math.PI) / 180) * 111320,
    lat * 110540,
  ];
}

function bearingDegrees(start: [number, number], end: [number, number]): number {
  const [startLat, startLng] = start;
  const [endLat, endLng] = end;
  const dx = (endLng - startLng) * Math.cos(((startLat + endLat) / 2 * Math.PI) / 180);
  const dy = endLat - startLat;
  const degrees = (Math.atan2(dx, dy) * 180) / Math.PI;

  return (degrees + 360) % 360;
}

function bearingDifferenceDegrees(a: number, b: number): number {
  const difference = Math.abs(a - b) % 180;
  return difference > 90 ? 180 - difference : difference;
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

function parseTileKey(key: string): TileCoord {
  const [z, x, y] = key.split('/').map(Number);
  return { z, x, y };
}

function parseTimestamp(record: Record<string, unknown>): number | undefined {
  const raw = record.timestampMs ?? record.timestamp ?? record.time ?? record.startTime;
  if (typeof raw === 'number') return raw;
  if (typeof raw !== 'string') return undefined;

  const numeric = Number(raw);
  if (Number.isFinite(numeric)) return numeric;

  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function isSameTrackSegment(a: LocationPoint, b: LocationPoint): boolean {
  if (a.segmentId || b.segmentId) {
    return a.segmentId === b.segmentId;
  }

  return true;
}

function getTimeGap(a: LocationPoint, b: LocationPoint): number | null {
  if (a.timestampMs === undefined || b.timestampMs === undefined) return null;
  return Math.abs(b.timestampMs - a.timestampMs);
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isInNYC(lat: number, lng: number): boolean {
  return (
    lat >= NYC_BOUNDS.south &&
    lat <= NYC_BOUNDS.north &&
    lng >= NYC_BOUNDS.west &&
    lng <= NYC_BOUNDS.east
  );
}

function interpolate(start: number, end: number, amount: number): number {
  return start + (end - start) * amount;
}

function mergeMatchedSummary(summaries: Map<string, StreetSummary>, summary: StreetSummary): void {
  const existing = summaries.get(summary.id);
  if (!existing || summary.lengthFt > existing.lengthFt || (summary.hydrated && !existing.hydrated)) {
    summaries.set(summary.id, summary);
  }
}

function yieldToBrowser(): Promise<void> {
  return new Promise(resolve => window.setTimeout(resolve, 0));
}
