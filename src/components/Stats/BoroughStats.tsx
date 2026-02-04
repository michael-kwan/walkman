import { BoroughStats as BoroughStatsType } from '../../types';
import { formatDistance } from '../../utils/stats';

interface BoroughStatsProps {
  stats: BoroughStatsType;
}

export function BoroughStats({ stats }: BoroughStatsProps) {
  return (
    <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-3">
      <div className="flex justify-between items-center mb-1">
        <span className="font-medium text-gray-800 dark:text-gray-100">{stats.name}</span>
        <span className="text-green-600 dark:text-green-400 font-semibold">
          {stats.percentage.toFixed(1)}%
        </span>
      </div>
      <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">
        {formatDistance(stats.walkedLength)} / {formatDistance(stats.totalLength)}
      </div>
      <div className="h-1.5 bg-gray-200 dark:bg-gray-600 rounded-full overflow-hidden">
        <div
          className="h-full bg-green-500 transition-all duration-300"
          style={{ width: `${Math.min(stats.percentage, 100)}%` }}
        />
      </div>
    </div>
  );
}
