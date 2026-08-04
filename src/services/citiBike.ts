import {
  CitiBikeDataset,
  CitiBikeFlow,
  CitiBikePairHistogram,
  CitiBikeStationRoutes,
} from '../types/citiBike';

let datasetPromise: Promise<CitiBikeDataset> | null = null;
const stationIndexes = new WeakMap<CitiBikeDataset, Map<string, number>>();
const routeBuckets = new Map<number, Promise<Map<number, RawStationRoutes>>>();
const ROUTE_BUCKET_COUNT = 64;

type SparseHours = number[];
type RawRoute = [
  otherStationIndex: number,
  rides: number,
  classic: number,
  electric: number,
  departureHours: SparseHours,
  arrivalHours: SparseHours,
];
type RawStationRoutes = [outbound: RawRoute[], inbound: RawRoute[]];
type RawBucketStation = [stationIndex: number, outbound: RawRoute[], inbound: RawRoute[]];

export function loadCitiBikeDataset(): Promise<CitiBikeDataset> {
  if (!datasetPromise) {
    datasetPromise = fetch(`${import.meta.env.BASE_URL}data/citibike-2026-04.json`)
      .then(response => {
        if (!response.ok) throw new Error(`Citi Bike data request failed (${response.status})`);
        return response.json() as Promise<CitiBikeDataset>;
      })
      .then(dataset => {
        if (dataset.version !== 3 || !Array.isArray(dataset.stations)) {
          throw new Error('Citi Bike data is in an unsupported format');
        }
        return dataset;
      })
      .catch(error => {
        datasetPromise = null;
        throw error;
      });
  }

  return datasetPromise;
}

export async function loadCitiBikeStationRoutes(
  dataset: CitiBikeDataset,
  stationId: string
): Promise<CitiBikeStationRoutes> {
  const stationIndex = getStationIndexes(dataset).get(stationId);
  if (stationIndex === undefined) throw new Error('Station routes are not available');

  const bucket = await loadRouteBucket(stationIndex % ROUTE_BUCKET_COUNT);
  const routes = bucket.get(stationIndex);
  if (!routes) return { outbound: [], inbound: [] };

  return {
    outbound: routes[0].map(route => toFlow(dataset, route)),
    inbound: routes[1].map(route => toFlow(dataset, route)),
  };
}

export function getCitiBikeFlowHistogram(flow: CitiBikeFlow): CitiBikePairHistogram {
  return {
    departures: expandSparseHours(flow.departureHours),
    arrivals: expandSparseHours(flow.arrivalHours),
  };
}

function toFlow(dataset: CitiBikeDataset, route: RawRoute): CitiBikeFlow {
  return {
    stationId: dataset.stations[route[0]].id,
    rides: route[1],
    classic: route[2],
    electric: route[3],
    departureHours: route[4],
    arrivalHours: route[5],
  };
}

function getStationIndexes(dataset: CitiBikeDataset): Map<string, number> {
  let indexes = stationIndexes.get(dataset);
  if (!indexes) {
    indexes = new Map(dataset.stations.map((station, index) => [station.id, index]));
    stationIndexes.set(dataset, indexes);
  }
  return indexes;
}

function loadRouteBucket(bucketIndex: number): Promise<Map<number, RawStationRoutes>> {
  const cached = routeBuckets.get(bucketIndex);
  if (cached) return cached;

  const promise = fetch(`${import.meta.env.BASE_URL}data/citibike-routes/${bucketIndex.toString().padStart(2, '0')}.json`)
    .then(response => {
      if (!response.ok) throw new Error(`Station route request failed (${response.status})`);
      return response.json() as Promise<{ version: number; stations: RawBucketStation[] }>;
    })
    .then(payload => {
      if (payload.version !== 2 || !Array.isArray(payload.stations)) {
        throw new Error('Station route data is in an unsupported format');
      }
      return new Map<number, RawStationRoutes>(payload.stations.map(station => [
        station[0],
        [station[1], station[2]],
      ]));
    })
    .catch(error => {
      routeBuckets.delete(bucketIndex);
      throw error;
    });
  routeBuckets.set(bucketIndex, promise);
  return promise;
}

function expandSparseHours(sparseHours: SparseHours): number[] {
  const hours = Array<number>(24).fill(0);
  for (let index = 0; index < sparseHours.length; index += 2) {
    hours[sparseHours[index]] = sparseHours[index + 1];
  }
  return hours;
}
