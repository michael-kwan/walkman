export interface StreetSegment {
  id: string;
  walkId?: string;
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
  return street.walkId ?? street.id;
}

export function getStreetSummary(street: StreetSegment): StreetSummary {
  const id = getStreetWalkId(street);

  return {
    id,
    name: street.name,
    borough: street.borough,
    lengthFt: street.lengthFt,
    segmentCount: 1,
    hydrated: id.startsWith('m:'),
  };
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
