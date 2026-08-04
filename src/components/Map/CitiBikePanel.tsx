import { useMemo } from 'react';
import { useCitiBike } from '../../context/CitiBikeContext';
import { getCitiBikeFlowHistogram } from '../../services/citiBike';
import {
  CitiBikeDataset,
  CitiBikeDirection,
  CitiBikeFlow,
  CitiBikePairHistogram,
  CitiBikeStation,
} from '../../types/citiBike';

interface CitiBikePanelProps {
  dataset: CitiBikeDataset;
  station: CitiBikeStation | null;
  flows: CitiBikeFlow[];
  routesLoading: boolean;
  routesError: string | null;
  direction: CitiBikeDirection;
  onChangeDirection: (direction: CitiBikeDirection) => void;
  onClearStation: () => void;
}

export function CitiBikePanel({
  dataset,
  station,
  flows,
  routesLoading,
  routesError,
  direction,
  onChangeDirection,
  onClearStation,
}: CitiBikePanelProps) {
  const {
    hoveredFlowStationId,
    selectedFlowStationId,
    hoverFlowStation,
    selectFlowStation,
  } = useCitiBike();
  const stationById = useMemo(
    () => new Map(dataset.stations.map(candidate => [candidate.id, candidate])),
    [dataset.stations]
  );
  const pairedStation = selectedFlowStationId
    ? stationById.get(selectedFlowStationId) ?? null
    : null;
  const selectedFlow = selectedFlowStationId
    ? flows.find(flow => flow.stationId === selectedFlowStationId) ?? null
    : null;
  const histogram = useMemo(
    () => selectedFlow ? getCitiBikeFlowHistogram(selectedFlow) : null,
    [selectedFlow]
  );

  if (!station) {
    return (
      <div className="mt-3 rounded-xl border border-blue-100 bg-blue-50/70 p-3 dark:border-blue-900 dark:bg-blue-950/30">
        <div className="mb-2 flex items-center gap-2">
          <BikeIcon />
          <h2 className="font-semibold text-gray-900 dark:text-white">Citi Bike trips</h2>
        </div>
        <p className="text-sm leading-5 text-gray-600 dark:text-gray-300">
          Select a blue station to explore every trip origin and destination.
        </p>
        <div className="mt-3 flex gap-4 border-t border-gray-100 pt-3 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
          <span><strong className="block text-sm text-gray-800 dark:text-gray-200">{compactNumber(dataset.totalTrips)}</strong> rides</span>
          <span><strong className="block text-sm text-gray-800 dark:text-gray-200">{dataset.stationCount.toLocaleString()}</strong> stations</span>
          <span><strong className="block text-sm text-gray-800 dark:text-gray-200">{dataset.period}</strong> period</span>
        </div>
        <p className="mt-3 text-[11px] leading-4 text-gray-400 dark:text-gray-500">
          All {dataset.flowCount.toLocaleString()} station pairs included. Source:{' '}
          <a className="underline hover:text-blue-500" href={dataset.sourceUrl} target="_blank" rel="noreferrer">
            official Citi Bike trip history
          </a>.
        </p>
      </div>
    );
  }

  const isDepartures = direction === 'departures';
  const trips = isDepartures ? station.departures : station.arrivals;
  const classic = isDepartures ? station.departureClassic : station.arrivalClassic;
  const electric = isDepartures ? station.departureElectric : station.arrivalElectric;
  const typedTrips = classic + electric;
  const classicShare = typedTrips ? (classic / typedTrips) * 100 : 0;
  const electricShare = typedTrips ? (electric / typedTrips) * 100 : 0;

  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900">
      <div className="p-4 pb-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="mb-1 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-blue-600 dark:text-blue-400">
              <BikeIcon /> Citi Bike station
            </div>
            <h2 className="text-lg font-bold leading-tight text-gray-900 dark:text-white">{station.name}</h2>
          </div>
          <button
            onClick={onClearStation}
            className="-mr-1 -mt-1 rounded-full p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-800 dark:hover:text-gray-200"
            aria-label="Close station details"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 rounded-xl bg-gray-100 p-1 dark:bg-gray-800">
          <DirectionButton
            active={direction === 'departures'}
            onClick={() => onChangeDirection('departures')}
            label="Departures"
          />
          <DirectionButton
            active={direction === 'arrivals'}
            onClick={() => onChangeDirection('arrivals')}
            label="Arrivals"
          />
        </div>

        <div className="mt-4">
          <div className="flex items-end justify-between">
            <div>
              <div className="text-2xl font-bold text-gray-900 dark:text-white">{trips.toLocaleString()}</div>
              <div className="text-xs text-gray-500 dark:text-gray-400">{isDepartures ? 'trips starting here' : 'trips ending here'}</div>
            </div>
            <div className="text-right text-[11px] text-gray-400 dark:text-gray-500">{dataset.period}</div>
          </div>

          <div className="mt-4">
            <div className="mb-2 flex justify-between text-xs">
              <span className="font-medium text-blue-700 dark:text-blue-300">Regular {classicShare.toFixed(0)}%</span>
              <span className="font-medium text-violet-700 dark:text-violet-300">E-bike {electricShare.toFixed(0)}%</span>
            </div>
            <div className="flex h-2.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700" aria-label={`Regular bikes ${classicShare.toFixed(1)} percent, e-bikes ${electricShare.toFixed(1)} percent`}>
              <div className="bg-blue-500" style={{ width: `${classicShare}%` }} />
              <div className="bg-violet-500" style={{ width: `${electricShare}%` }} />
            </div>
            <div className="mt-1.5 flex justify-between text-[11px] text-gray-400 dark:text-gray-500">
              <span>{classic.toLocaleString()} rides</span>
              <span>{electric.toLocaleString()} rides</span>
            </div>
          </div>
          <p className="mt-2 text-[11px] text-gray-400 dark:text-gray-500">
            Hover a route below to preview it. Click to pin it and see hourly activity.
          </p>
        </div>
      </div>

      <div className="border-t border-gray-100 px-4 py-3 dark:border-gray-800">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          All {isDepartures ? 'destinations' : 'origins'} · {flows.length.toLocaleString()}
        </h3>
        <div className="max-h-80 space-y-1 overflow-y-auto pr-1">
          {routesLoading && <RouteListLoading />}
          {routesError && <p className="px-2 py-3 text-xs text-red-600 dark:text-red-300">{routesError}</p>}
          {flows.map((flow, index) => {
            const otherStation = stationById.get(flow.stationId);
            if (!otherStation) return null;
            const isPinned = selectedFlowStationId === flow.stationId;
            const isHovered = hoveredFlowStationId === flow.stationId;
            return (
              <button
                key={flow.stationId}
                onMouseEnter={() => hoverFlowStation(flow.stationId)}
                onMouseLeave={() => hoverFlowStation(null)}
                onFocus={() => hoverFlowStation(flow.stationId)}
                onBlur={() => hoverFlowStation(null)}
                onClick={() => selectFlowStation(flow.stationId)}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm transition-colors ${
                  isPinned
                    ? 'bg-blue-100 text-blue-950 dark:bg-blue-950 dark:text-blue-100'
                    : isHovered
                      ? 'bg-gray-100 dark:bg-gray-800'
                      : 'hover:bg-gray-50 dark:hover:bg-gray-800/60'
                }`}
              >
                <span className="w-4 shrink-0 text-xs tabular-nums text-gray-400">{index + 1}</span>
                <span className="min-w-0 flex-1 truncate text-gray-700 dark:text-gray-200" title={otherStation.name}>{otherStation.name}</span>
                <span className="shrink-0 font-medium tabular-nums text-gray-900 dark:text-white">{flow.rides.toLocaleString()}</span>
                {isPinned && <PinIcon />}
              </button>
            );
          })}
        </div>
      </div>

      {pairedStation && (
        <div className="border-t border-gray-100 px-4 py-3 dark:border-gray-800">
          <div className="mb-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              Hourly activity
            </h3>
            <p className="mt-1 truncate text-xs text-gray-600 dark:text-gray-300" title={`${direction === 'departures' ? station.name : pairedStation.name} to ${direction === 'departures' ? pairedStation.name : station.name}`}>
              {direction === 'departures' ? station.name : pairedStation.name} → {direction === 'departures' ? pairedStation.name : station.name}
            </p>
          </div>
          {histogram && <HourlyHistogram histogram={histogram} />}
        </div>
      )}
    </div>
  );
}

function DirectionButton({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${active
        ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-700 dark:text-white'
        : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
      }`}
    >
      {label}
    </button>
  );
}

function compactNumber(value: number): string {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

function BikeIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <circle cx="5.5" cy="17" r="3.5" />
      <circle cx="18.5" cy="17" r="3.5" />
      <path d="M9 6h3l2.1 4M8.5 9.5 5.5 17m0 0h6l3-7h2.5M9 9.5l4 7.5h5.5M15 6h3" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="m5 5 10 10M15 5 5 15" />
    </svg>
  );
}

function PinIcon() {
  return (
    <svg className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-300" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path d="M6.5 2.5h7l-1.2 4.1 2.2 2.2v1.4h-3.7V17L10 18l-.8-1v-6.8H5.5V8.8l2.2-2.2-1.2-4.1Z" />
    </svg>
  );
}

function RouteListLoading() {
  return (
    <div className="flex h-20 items-center justify-center rounded-lg bg-gray-50 text-xs text-gray-400 dark:bg-gray-800/60">
      Loading station routes…
    </div>
  );
}

function HourlyHistogram({ histogram }: { histogram: CitiBikePairHistogram }) {
  const maximum = Math.max(1, ...histogram.departures, ...histogram.arrivals);

  return (
    <div>
      <div className="mb-2 flex items-center gap-4 text-[10px] text-gray-500 dark:text-gray-400">
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-orange-500" /> Depart</span>
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-sky-500" /> Arrive</span>
      </div>
      <div className="flex h-24 items-end gap-[2px]" aria-label="Hourly trip departures and arrivals">
        {histogram.departures.map((departures, hour) => {
          const arrivals = histogram.arrivals[hour];
          return (
            <div
              key={hour}
              className="flex h-full min-w-0 flex-1 items-end gap-px"
              title={`${formatHour(hour)}: ${departures.toLocaleString()} departures, ${arrivals.toLocaleString()} arrivals`}
            >
              <span className="flex-1 rounded-t-sm bg-orange-500" style={{ height: `${(departures / maximum) * 100}%` }} />
              <span className="flex-1 rounded-t-sm bg-sky-500" style={{ height: `${(arrivals / maximum) * 100}%` }} />
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-[9px] text-gray-400 dark:text-gray-500">
        <span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>12a</span>
      </div>
    </div>
  );
}

function formatHour(hour: number): string {
  if (hour === 0) return '12am';
  if (hour === 12) return '12pm';
  return hour < 12 ? `${hour}am` : `${hour - 12}pm`;
}
