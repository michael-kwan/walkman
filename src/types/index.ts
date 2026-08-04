export interface StreetSegment {
  id: string;
  walkId?: string;
  walkIds?: string[];
  renderIds?: string[];
  name: string;
  borough: number;
  communityDistrict?: string;
  electionDistrict?: string;
  fromNodeId?: string;
  toNodeId?: string;
  fromNodeLevel?: string;
  toNodeLevel?: string;
  geometry: [number, number][];
  lengthFt: number;
}

export interface StreetSummary {
  id: string;
  name: string;
  borough: number;
  lengthFt: number;
  segmentCount?: number;
  hydrated?: boolean;
}

export function getStreetWalkId(street: StreetSegment): string {
  return getStreetWalkIds(street)[0] ?? street.id;
}

export function getStreetWalkIds(street: StreetSegment): string[] {
  const explicitWalkIds = uniqueStrings(street.walkIds || []);
  if (explicitWalkIds.length > 0) return explicitWalkIds;

  if (street.walkId) return [street.walkId];

  const compositeIds = parseCompositeStreetId(street.id);
  if (compositeIds.length > 0) return compositeIds;

  return [street.id];
}

export function getStreetMatchIds(street: StreetSegment): string[] {
  return uniqueStrings([
    street.id,
    street.walkId,
    ...(street.walkIds || []),
    ...(street.renderIds || []),
    ...parseCompositeStreetId(street.id),
  ]);
}

export function expandWalkedId(id: string): string[] {
  return uniqueStrings([id, ...parseCompositeStreetId(id)]);
}

export function expandWalkedIds(walkedIds: Set<string>): Set<string> {
  const expanded = new Set<string>();

  for (const id of walkedIds) {
    for (const expandedId of expandWalkedId(id)) {
      expanded.add(expandedId);
    }
  }

  return expanded;
}

export function streetMatchesWalkedIds(
  street: StreetSegment,
  walkedIds: Set<string>
): boolean {
  return getStreetMatchIds(street).some(id => walkedIds.has(id));
}

export function getStreetSummary(street: StreetSegment): StreetSummary {
  return getStreetSummaries(street)[0];
}

export function getStreetSummaries(street: StreetSegment): StreetSummary[] {
  const ids = getStreetWalkIds(street);
  const lengthFt = street.lengthFt / Math.max(ids.length, 1);

  return ids.map(id => ({
    id,
    name: street.name,
    borough: street.borough,
    lengthFt,
    segmentCount: 1,
    hydrated: false,
  }));
}

function parseCompositeStreetId(id: string): string[] {
  if (!id.startsWith('m:')) return [];

  return id
    .slice(2)
    .split('.')
    .map(part => part.trim())
    .filter(Boolean);
}

function uniqueStrings(values: Array<string | undefined>): string[] {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value))));
}

export interface WalkedState {
  walkedIds: Set<string>;
  lastUpdated: string;
}

export interface HistoryEntry {
  walkedIds: string[];
  action: 'add' | 'remove';
  streetId: string;
  streetName: string;
}

export interface AppState {
  walkedIds: Set<string>;
  walkedStreetSummaries: Map<string, StreetSummary>;
  history: HistoryEntry[];
  historyIndex: number;
  lastUpdated: string;
}

export type AppAction =
  | { type: 'TOGGLE_STREET'; street: StreetSegment }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'LOAD'; walkedIds: string[]; streetSummaries?: StreetSummary[] }
  | { type: 'MERGE'; walkedIds: string[]; streetSummaries?: StreetSummary[] }
  | { type: 'REGISTER_STREET_SUMMARIES'; streetSummaries: StreetSummary[] }
  | { type: 'CLEAR' };

export const BOROUGH_NAMES: Record<number, string> = {
  1: 'Manhattan',
  2: 'Bronx',
  3: 'Brooklyn',
  4: 'Queens',
  5: 'Staten Island',
};

export interface BoroughStats {
  borough: number;
  name: string;
  walkedCount: number;
  totalCount: number;
  walkedLength: number;
  totalLength: number;
  percentage: number;
}

export interface OverallStats {
  walkedCount: number;
  totalCount: number;
  walkedLength: number;
  totalLength: number;
  percentage: number;
}

export interface DistrictStats {
  district: string;
  walkedCount: number;
  totalCount: number;
  walkedLength: number;
  totalLength: number;
  percentage: number;
}
