export type CitiBikeDirection = 'departures' | 'arrivals';

export interface CitiBikeFlow {
  stationId: string;
  rides: number;
  classic: number;
  electric: number;
  departureHours: number[];
  arrivalHours: number[];
}

export interface CitiBikePairHistogram {
  departures: number[];
  arrivals: number[];
}

export interface CitiBikeStation {
  id: string;
  name: string;
  lat: number;
  lng: number;
  departures: number;
  arrivals: number;
  departureClassic: number;
  departureElectric: number;
  arrivalClassic: number;
  arrivalElectric: number;
}

export interface CitiBikeStationRoutes {
  outbound: CitiBikeFlow[];
  inbound: CitiBikeFlow[];
}

export interface CitiBikeDataset {
  version: number;
  period: string;
  generatedAt: string;
  sourceUrl: string;
  totalTrips: number;
  stationCount: number;
  flowCount: number;
  stations: CitiBikeStation[];
}
