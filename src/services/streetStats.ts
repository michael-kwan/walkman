import { BOROUGH_NAMES, BoroughStats, OverallStats, StreetSummary } from '../types';
import { ARCGIS_API, WALKABLE_STREET_WHERE } from './streetTiles';

interface ArcGISStatsFeature {
  attributes: Record<string, number | null>;
}

interface ArcGISStatsResponse {
  features?: ArcGISStatsFeature[];
  error?: {
    message?: string;
    details?: string[];
  };
}

interface ArcGISSummaryFeature {
  attributes: {
    OBJECTID?: number;
    PhysicalID?: number;
    SegmentID?: string;
    Street?: string;
    SAFStreetName?: string;
    LBoro?: number;
    RBoro?: number;
    Shape__Length?: number;
  };
}

interface ArcGISSummaryResponse {
  features?: ArcGISSummaryFeature[];
  error?: {
    message?: string;
    details?: string[];
  };
}

export interface GlobalStreetStats {
  overall: Pick<OverallStats, 'totalCount' | 'totalLength'>;
  boroughs: Record<number, Pick<BoroughStats, 'totalCount' | 'totalLength'>>;
  fetchedAt: string;
}

const GLOBAL_STATS_CACHE_KEY = 'nyc-street-walker-global-stats-v1';
const GLOBAL_STATS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const SUMMARY_BATCH_SIZE = 75;
const ARCGIS_PAGE_SIZE = 2000;

export async function getGlobalStreetStats(): Promise<GlobalStreetStats> {
  const cached = readCachedGlobalStats();
  if (cached) return cached;

  const [overall, boroughRows] = await Promise.all([
    fetchStats(),
    fetchStats('LBoro,RBoro'),
  ]);

  const boroughs = createEmptyBoroughTotals();

  for (const row of boroughRows) {
    const borough = row.LBoro || row.RBoro || 0;
    if (borough < 1 || borough > 5) continue;

    boroughs[borough].totalCount += row.rows || 0;
    boroughs[borough].totalLength += row.length_sum || 0;
  }

  const stats: GlobalStreetStats = {
    overall: {
      totalCount: overall[0]?.rows || 0,
      totalLength: overall[0]?.length_sum || 0,
    },
    boroughs,
    fetchedAt: new Date().toISOString(),
  };

  localStorage.setItem(GLOBAL_STATS_CACHE_KEY, JSON.stringify(stats));
  return stats;
}

export async function fetchStreetSummariesForWalkIds(
  ids: string[],
  onProgress?: (loaded: number, total: number) => void
): Promise<StreetSummary[]> {
  const requestedIds = uniqueStrings(ids);
  const summaries = new Map<string, StreetSummary>();
  let loaded = 0;

  for (let i = 0; i < requestedIds.length; i += SUMMARY_BATCH_SIZE) {
    const batch = requestedIds.slice(i, i + SUMMARY_BATCH_SIZE);
    for (const summary of await fetchStreetSummaryBatch(batch)) {
      mergeSummary(summaries, summary);
    }

    loaded += batch.length;
    onProgress?.(Math.min(loaded, requestedIds.length), requestedIds.length);
  }

  return Array.from(summaries.values());
}

export function calculateStableOverallStats(
  walkedIds: Set<string>,
  summaries: Map<string, StreetSummary>,
  globalStats: GlobalStreetStats | null
): OverallStats {
  const walked = calculateWalkedTotals(walkedIds, summaries);
  const totalLength = globalStats?.overall.totalLength || 0;

  return {
    walkedCount: walkedIds.size,
    totalCount: globalStats?.overall.totalCount || 0,
    walkedLength: walked.lengthFt,
    totalLength,
    percentage: totalLength > 0 ? (walked.lengthFt / totalLength) * 100 : 0,
  };
}

export function calculateStableBoroughStats(
  walkedIds: Set<string>,
  summaries: Map<string, StreetSummary>,
  globalStats: GlobalStreetStats | null
): BoroughStats[] {
  const boroughData: Record<number, { walked: number; walkedLen: number }> = {};

  for (let borough = 1; borough <= 5; borough++) {
    boroughData[borough] = { walked: 0, walkedLen: 0 };
  }

  for (const id of walkedIds) {
    const summary = summaries.get(id);
    if (!summary || summary.borough < 1 || summary.borough > 5) continue;

    boroughData[summary.borough].walked++;
    boroughData[summary.borough].walkedLen += summary.lengthFt;
  }

  return Object.entries(boroughData).map(([boroughKey, walked]) => {
    const borough = Number(boroughKey);
    const totals = globalStats?.boroughs[borough];
    const totalLength = totals?.totalLength || 0;

    return {
      borough,
      name: BOROUGH_NAMES[borough],
      walkedCount: walked.walked,
      totalCount: totals?.totalCount || 0,
      walkedLength: walked.walkedLen,
      totalLength,
      percentage: totalLength > 0 ? (walked.walkedLen / totalLength) * 100 : 0,
    };
  });
}

function readCachedGlobalStats(): GlobalStreetStats | null {
  const raw = localStorage.getItem(GLOBAL_STATS_CACHE_KEY);
  if (!raw) return null;

  try {
    const stats = JSON.parse(raw) as GlobalStreetStats;
    const fetchedAt = Date.parse(stats.fetchedAt);
    if (!Number.isFinite(fetchedAt)) return null;
    if (Date.now() - fetchedAt > GLOBAL_STATS_MAX_AGE_MS) return null;
    if (!stats.overall || !stats.boroughs) return null;

    return stats;
  } catch {
    return null;
  }
}

async function fetchStats(groupByFields?: string): Promise<Record<string, number | null>[]> {
  const params = new URLSearchParams({
    where: WALKABLE_STREET_WHERE,
    returnGeometry: 'false',
    f: 'json',
    outStatistics: JSON.stringify([
      { statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'rows' },
      { statisticType: 'sum', onStatisticField: 'Shape__Length', outStatisticFieldName: 'length_sum' },
    ]),
  });

  if (groupByFields) {
    params.set('groupByFieldsForStatistics', groupByFields);
    params.set('orderByFields', groupByFields);
  }

  const response = await fetch(`${ARCGIS_API}?${params.toString()}`);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }

  const data: ArcGISStatsResponse = await response.json();
  if (data.error) {
    throw new Error(data.error.details?.[0] || data.error.message || 'Failed to load street totals');
  }

  return (data.features || []).map(feature => feature.attributes);
}

async function fetchStreetSummaryBatch(ids: string[]): Promise<StreetSummary[]> {
  const requested = new Set(ids);
  const numericIds = ids.filter(id => /^\d+$/.test(id));
  const clauses: string[] = [];

  if (numericIds.length > 0) {
    clauses.push(`PhysicalID IN (${numericIds.join(',')})`);
  }

  clauses.push(`SegmentID IN (${ids.map(id => `'${escapeSqlString(id)}'`).join(',')})`);

  const where = `${WALKABLE_STREET_WHERE} AND (${clauses.join(' OR ')})`;
  const summaries = new Map<string, StreetSummary>();
  const seenSegments = new Set<string>();
  let offset = 0;

  while (true) {
    const params = new URLSearchParams({
      where,
      outFields: 'OBJECTID,PhysicalID,SegmentID,Street,SAFStreetName,LBoro,RBoro,Shape__Length',
      returnGeometry: 'false',
      f: 'json',
      orderByFields: 'OBJECTID',
      resultOffset: String(offset),
      resultRecordCount: String(ARCGIS_PAGE_SIZE),
    });

    const response = await fetch(`${ARCGIS_API}?${params.toString()}`);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const data: ArcGISSummaryResponse = await response.json();
    if (data.error) {
      throw new Error(data.error.details?.[0] || data.error.message || 'Failed to load street summaries');
    }

    const features = data.features || [];
    for (const feature of features) {
      const attrs = feature.attributes;
      const renderId = attrs.SegmentID?.trim() || String(attrs.OBJECTID ?? '');
      const physicalId = attrs.PhysicalID ? String(attrs.PhysicalID) : null;
      const walkId = physicalId || renderId;
      const summaryId = requested.has(walkId) ? walkId : renderId;
      const segmentKey = `${summaryId}:${renderId || attrs.OBJECTID}`;

      if (!requested.has(summaryId) || seenSegments.has(segmentKey)) continue;
      seenSegments.add(segmentKey);

      mergeSummary(summaries, {
        id: summaryId,
        name: attrs.Street?.trim() || attrs.SAFStreetName?.trim() || 'Unnamed Street',
        borough: attrs.LBoro || attrs.RBoro || 0,
        lengthFt: attrs.Shape__Length || 0,
        segmentCount: 1,
        hydrated: true,
      });
    }

    if (features.length < ARCGIS_PAGE_SIZE) break;
    offset += ARCGIS_PAGE_SIZE;
  }

  return Array.from(summaries.values());
}

function calculateWalkedTotals(
  walkedIds: Set<string>,
  summaries: Map<string, StreetSummary>
): { lengthFt: number } {
  let lengthFt = 0;

  for (const id of walkedIds) {
    lengthFt += summaries.get(id)?.lengthFt || 0;
  }

  return { lengthFt };
}

function mergeSummary(summaries: Map<string, StreetSummary>, next: StreetSummary): void {
  const existing = summaries.get(next.id);
  if (!existing) {
    summaries.set(next.id, next);
    return;
  }

  summaries.set(next.id, {
    id: next.id,
    name: existing.name || next.name,
    borough: existing.borough || next.borough,
    lengthFt: existing.lengthFt + next.lengthFt,
    segmentCount: (existing.segmentCount || 1) + (next.segmentCount || 1),
    hydrated: existing.hydrated || next.hydrated,
  });
}

function createEmptyBoroughTotals(): Record<number, Pick<BoroughStats, 'totalCount' | 'totalLength'>> {
  return Object.fromEntries(
    Object.keys(BOROUGH_NAMES).map(borough => [
      Number(borough),
      { totalCount: 0, totalLength: 0 },
    ])
  ) as Record<number, Pick<BoroughStats, 'totalCount' | 'totalLength'>>;
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.filter(value => value.length > 0)));
}

function escapeSqlString(value: string): string {
  return value.replace(/'/g, "''");
}
