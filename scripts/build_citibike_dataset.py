#!/usr/bin/env python3
"""Build the browser-friendly Citi Bike station-flow snapshot.

The official monthly files contain several million individual rides. This script
keeps station totals and every unique station-to-station connection in a compact
indexed array format suitable for the browser.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import zipfile
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path


NYC_BOUNDS = (40.45, 41.0, -74.35, -73.65)
HISTOGRAM_BUCKET_COUNT = 64
HOUR_BIT_WIDTH = 16


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True, type=Path, help="Official monthly Citi Bike ZIP")
    parser.add_argument("--output", required=True, type=Path, help="Output JSON path")
    parser.add_argument("--period", required=True, help="Human-readable period, e.g. April 2026")
    return parser.parse_args()


def bike_bucket(rideable_type: str) -> int:
    if rideable_type == "classic_bike":
        return 1
    if rideable_type == "electric_bike":
        return 2
    return 0


def valid_coordinate(lat: float, lng: float) -> bool:
    south, north, west, east = NYC_BOUNDS
    return south <= lat <= north and west <= lng <= east


def parse_hour(value: str) -> int | None:
    try:
        hour = int(value[11:13])
    except (TypeError, ValueError):
        return None
    return hour if 0 <= hour <= 23 else None


def sparse_hours(packed_hours: int) -> list[int]:
    values: list[int] = []
    mask = (1 << HOUR_BIT_WIDTH) - 1
    for hour in range(24):
        count = (packed_hours >> (hour * HOUR_BIT_WIDTH)) & mask
        if count:
            values.extend((hour, count))
    return values


def main() -> None:
    args = parse_args()
    stations: dict[str, dict[str, object]] = {}
    # value: rides, classic, electric, packed start hours, packed end hours
    pairs: dict[tuple[str, str], list[int]] = defaultdict(lambda: [0, 0, 0, 0, 0])
    total_trips = 0

    with zipfile.ZipFile(args.input) as archive:
        csv_names = sorted(name for name in archive.namelist() if name.lower().endswith(".csv"))
        for csv_name in csv_names:
            with archive.open(csv_name) as raw:
                text_stream = io.TextIOWrapper(raw, encoding="utf-8-sig", newline="")
                for row in csv.DictReader(text_stream):
                    start_id = (row.get("start_station_id") or "").strip()
                    end_id = (row.get("end_station_id") or "").strip()
                    start_name = (row.get("start_station_name") or "").strip()
                    end_name = (row.get("end_station_name") or "").strip()
                    if not start_id or not end_id or not start_name or not end_name:
                        continue

                    try:
                        start_lat = float(row["start_lat"])
                        start_lng = float(row["start_lng"])
                        end_lat = float(row["end_lat"])
                        end_lng = float(row["end_lng"])
                    except (KeyError, TypeError, ValueError):
                        continue

                    if not valid_coordinate(start_lat, start_lng) or not valid_coordinate(end_lat, end_lng):
                        continue

                    bucket = bike_bucket((row.get("rideable_type") or "").strip())
                    start = stations.setdefault(start_id, new_station(start_name))
                    end = stations.setdefault(end_id, new_station(end_name))
                    update_station_coordinate(start, start_name, start_lat, start_lng)
                    update_station_coordinate(end, end_name, end_lat, end_lng)

                    start["departures"] += 1
                    end["arrivals"] += 1
                    if bucket == 1:
                        start["departureClassic"] += 1
                        end["arrivalClassic"] += 1
                    elif bucket == 2:
                        start["departureElectric"] += 1
                        end["arrivalElectric"] += 1

                    if start_id != end_id:
                        flow = pairs[(start_id, end_id)]
                        flow[0] += 1
                        if bucket:
                            flow[bucket] += 1
                        start_hour = parse_hour(row.get("started_at") or "")
                        end_hour = parse_hour(row.get("ended_at") or "")
                        if start_hour is not None:
                            flow[3] += 1 << (start_hour * HOUR_BIT_WIDTH)
                        if end_hour is not None:
                            flow[4] += 1 << (end_hour * HOUR_BIT_WIDTH)
                    total_trips += 1

    output_stations = []
    for station_id, station in stations.items():
        coordinate_count = station.pop("coordinateCount")
        lat = station.pop("latSum") / coordinate_count
        lng = station.pop("lngSum") / coordinate_count
        output_stations.append({
            "id": station_id,
            "name": station["name"],
            "lat": round(lat, 6),
            "lng": round(lng, 6),
            "departures": station["departures"],
            "arrivals": station["arrivals"],
            "departureClassic": station["departureClassic"],
            "departureElectric": station["departureElectric"],
            "arrivalClassic": station["arrivalClassic"],
            "arrivalElectric": station["arrivalElectric"],
        })

    output_stations.sort(key=lambda station: station["departures"] + station["arrivals"], reverse=True)
    station_indexes = {station["id"]: index for index, station in enumerate(output_stations)}
    payload = {
        "version": 3,
        "period": args.period,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "sourceUrl": "https://s3.amazonaws.com/tripdata/index.html",
        "totalTrips": total_trips,
        "stationCount": len(output_stations),
        "flowCount": len(pairs),
        "stations": output_stations,
    }

    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", encoding="utf-8") as output_file:
        json.dump(payload, output_file, ensure_ascii=False, separators=(",", ":"))
        output_file.write("\n")

    route_directory = args.output.parent / "citibike-routes"
    route_directory.mkdir(parents=True, exist_ok=True)
    route_buckets: list[dict[int, list[list[list[object]]]]] = [dict() for _ in range(HISTOGRAM_BUCKET_COUNT)]
    for (start_id, end_id), (rides, classic, electric, start_hours, end_hours) in pairs.items():
        start_index = station_indexes[start_id]
        end_index = station_indexes[end_id]
        departure_hours = sparse_hours(start_hours)
        arrival_hours = sparse_hours(end_hours)
        start_routes = route_buckets[start_index % HISTOGRAM_BUCKET_COUNT].setdefault(start_index, [[], []])
        end_routes = route_buckets[end_index % HISTOGRAM_BUCKET_COUNT].setdefault(end_index, [[], []])
        start_routes[0].append([end_index, rides, classic, electric, departure_hours, arrival_hours])
        end_routes[1].append([start_index, rides, classic, electric, departure_hours, arrival_hours])

    for bucket_index, bucket_stations in enumerate(route_buckets):
        station_routes = []
        for station_index, (outbound, inbound) in sorted(bucket_stations.items()):
            outbound.sort(key=lambda route: route[1], reverse=True)
            inbound.sort(key=lambda route: route[1], reverse=True)
            station_routes.append([station_index, outbound, inbound])
        route_path = route_directory / f"{bucket_index:02d}.json"
        with route_path.open("w", encoding="utf-8") as route_file:
            json.dump({"version": 2, "stations": station_routes}, route_file, separators=(",", ":"))
            route_file.write("\n")

    print(
        f"Wrote {len(output_stations):,} stations, {len(pairs):,} connections, "
        f"and {total_trips:,} trips to {args.output} plus {HISTOGRAM_BUCKET_COUNT} route buckets"
    )


def new_station(name: str) -> dict[str, object]:
    return {
        "name": name,
        "latSum": 0.0,
        "lngSum": 0.0,
        "coordinateCount": 0,
        "departures": 0,
        "arrivals": 0,
        "departureClassic": 0,
        "departureElectric": 0,
        "arrivalClassic": 0,
        "arrivalElectric": 0,
    }


def update_station_coordinate(
    station: dict[str, object], name: str, lat: float, lng: float
) -> None:
    station["name"] = name
    station["latSum"] += lat
    station["lngSum"] += lng
    station["coordinateCount"] += 1


if __name__ == "__main__":
    main()
