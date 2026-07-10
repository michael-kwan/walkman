export interface StreetSegment {
  id: string;
  walkId?: string;
  name: string;
  borough: number;
  communityDistrict?: string;
  electionDistrict?: string;
  geometry: [number, number][];
  lengthFt: number;
}

export function getStreetWalkId(street: StreetSegment): string {
  return street.walkId ?? street.id;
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
  history: HistoryEntry[];
  historyIndex: number;
  lastUpdated: string;
}

export type AppAction =
  | { type: 'TOGGLE_STREET'; streetId: string; streetName: string }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'LOAD'; walkedIds: string[] }
  | { type: 'MERGE'; walkedIds: string[] }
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
