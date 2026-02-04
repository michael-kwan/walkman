import { DistrictStats as DistrictStatsType } from '../../types';
import { formatDistance } from '../../utils/stats';

interface DistrictStatsProps {
  stats: DistrictStatsType[];
}

export function DistrictStats({ stats }: DistrictStatsProps) {
  if (stats.length === 0) return null;

  return (
    <div className="space-y-2">
      {stats.map(district => (
        <div key={district.district} className="bg-gray-50 dark:bg-gray-800 rounded-lg p-2">
          <div className="flex justify-between items-center">
            <span className="text-sm text-gray-700 dark:text-gray-300">District {district.district}</span>
            <span className="text-sm text-green-600 dark:text-green-400 font-medium">
              {district.percentage.toFixed(1)}%
            </span>
          </div>
          <div className="text-xs text-gray-500 dark:text-gray-400">
            {formatDistance(district.walkedLength)} / {formatDistance(district.totalLength)}
          </div>
        </div>
      ))}
    </div>
  );
}
