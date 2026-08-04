import { useCitiBike } from '../../context/CitiBikeContext';
import { CitiBikePanel } from '../Map/CitiBikePanel';

export function CitiBikeStats() {
  const {
    visible,
    loading,
    error,
    dataset,
    selectedStation,
    direction,
    flows,
    routesLoading,
    routesError,
    toggleVisible,
    clearStation,
    setDirection,
  } = useCitiBike();

  return (
    <section className="mb-6 border-b border-gray-200 pb-6 dark:border-gray-700">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="rounded-lg bg-blue-100 p-2 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
            <BikeIcon />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-gray-900 dark:text-white">Citi Bike trips</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">Station flows & bike types</p>
          </div>
        </div>
        <button
          onClick={toggleVisible}
          role="switch"
          aria-checked={visible}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${visible ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600'}`}
          title={visible ? 'Hide Citi Bike trips' : 'Show Citi Bike trips'}
        >
          <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${visible ? 'translate-x-5' : 'translate-x-0'}`} />
        </button>
      </div>

      {!visible && (
        <p className="mt-3 text-xs leading-5 text-gray-500 dark:text-gray-400">
          Turn on the layer to explore every recorded station-to-station connection.
        </p>
      )}

      {visible && loading && (
        <div className="mt-3 flex items-center gap-2 rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
          <span className="h-3 w-3 animate-spin rounded-full border-2 border-blue-300 border-t-blue-700" />
          Loading Citi Bike stations…
        </div>
      )}

      {visible && error && (
        <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/50 dark:text-red-300">
          {error}. Toggle the layer off and on to retry.
        </div>
      )}

      {visible && dataset && (
        <CitiBikePanel
          dataset={dataset}
          station={selectedStation}
          flows={flows}
          routesLoading={routesLoading}
          routesError={routesError}
          direction={direction}
          onChangeDirection={setDirection}
          onClearStation={clearStation}
        />
      )}
    </section>
  );
}

function BikeIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <circle cx="5.5" cy="17" r="3.5" />
      <circle cx="18.5" cy="17" r="3.5" />
      <path d="M9 6h3l2.1 4M8.5 9.5 5.5 17m0 0h6l3-7h2.5M9 9.5l4 7.5h5.5M15 6h3" />
    </svg>
  );
}
