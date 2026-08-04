import {
  StreetSegment,
  BoroughStats,
  OverallStats,
  BOROUGH_NAMES,
  expandWalkedIds,
  streetMatchesWalkedIds,
} from '../types';

export function calculateOverallStats(
  streets: StreetSegment[],
  walkedIds: Set<string>
): OverallStats {
  let walkedCount = 0;
  let walkedLength = 0;
  let totalLength = 0;
  const expandedWalkedIds = expandWalkedIds(walkedIds);

  for (const street of streets) {
    totalLength += street.lengthFt;
    if (streetMatchesWalkedIds(street, expandedWalkedIds)) {
      walkedCount++;
      walkedLength += street.lengthFt;
    }
  }

  return {
    walkedCount,
    totalCount: streets.length,
    walkedLength,
    totalLength,
    percentage: totalLength > 0 ? (walkedLength / totalLength) * 100 : 0,
  };
}

export function calculateBoroughStats(
  streets: StreetSegment[],
  walkedIds: Set<string>
): BoroughStats[] {
  const boroughData: Record<number, { walked: number; total: number; walkedLen: number; totalLen: number }> = {};
  const expandedWalkedIds = expandWalkedIds(walkedIds);

  for (let i = 1; i <= 5; i++) {
    boroughData[i] = { walked: 0, total: 0, walkedLen: 0, totalLen: 0 };
  }

  for (const street of streets) {
    const b = street.borough;
    if (b >= 1 && b <= 5) {
      boroughData[b].total++;
      boroughData[b].totalLen += street.lengthFt;
      if (streetMatchesWalkedIds(street, expandedWalkedIds)) {
        boroughData[b].walked++;
        boroughData[b].walkedLen += street.lengthFt;
      }
    }
  }

  return Object.entries(boroughData).map(([borough, data]) => ({
    borough: Number(borough),
    name: BOROUGH_NAMES[Number(borough)],
    walkedCount: data.walked,
    totalCount: data.total,
    walkedLength: data.walkedLen,
    totalLength: data.totalLen,
    percentage: data.totalLen > 0 ? (data.walkedLen / data.totalLen) * 100 : 0,
  }));
}

export function formatDistance(feet: number): string {
  const miles = feet / 5280;
  if (miles >= 1) {
    return `${miles.toFixed(1)} mi`;
  }
  return `${feet.toFixed(0)} ft`;
}
