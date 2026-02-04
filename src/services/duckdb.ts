import * as duckdb from '@duckdb/duckdb-wasm';
import duckdb_wasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import duckdb_worker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import { StreetSegment } from '../types';

let db: duckdb.AsyncDuckDB | null = null;
let conn: duckdb.AsyncDuckDBConnection | null = null;
let initPromise: Promise<void> | null = null;
let initError: Error | null = null;

// Encode geometry as compact string: "lat,lng;lat,lng;..."
// 5 decimal places = ~1.1m accuracy, good enough for streets
function encodeGeometry(geometry: [number, number][]): string {
  return geometry.map(([lat, lng]) =>
    `${lat.toFixed(5)},${lng.toFixed(5)}`
  ).join(';');
}

function decodeGeometry(encoded: string): [number, number][] {
  if (!encoded) return [];
  return encoded.split(';').map(pair => {
    const [lat, lng] = pair.split(',').map(Number);
    return [lat, lng] as [number, number];
  });
}

async function initDuckDB(): Promise<void> {
  if (db) return;
  if (initError) throw initError;

  try {
    const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
    const worker = new Worker(duckdb_worker);

    db = new duckdb.AsyncDuckDB(logger, worker);
    await db.instantiate(duckdb_wasm);

    await db.open({ path: ':memory:' });
    console.log('DuckDB: Initialized with in-memory storage');

    conn = await db.connect();

    // Optimized schema: merged tables, compact types
    await conn.query(`
      CREATE TABLE IF NOT EXISTS streets (
        id INTEGER PRIMARY KEY,
        name VARCHAR,
        borough TINYINT,
        geom VARCHAR,
        len REAL,
        min_lat REAL,
        max_lat REAL,
        min_lng REAL,
        max_lng REAL
      )
    `);

    // Create index on bounds for spatial queries
    await conn.query(`
      CREATE INDEX IF NOT EXISTS idx_bounds ON streets(min_lat, max_lat, min_lng, max_lng)
    `);

    await conn.query(`
      CREATE TABLE IF NOT EXISTS fetched_bounds (
        bounds_key VARCHAR PRIMARY KEY
      )
    `);

    console.log('DuckDB: Tables created successfully');
  } catch (e) {
    initError = e instanceof Error ? e : new Error(String(e));
    console.error('DuckDB initialization failed:', e);
    throw initError;
  }
}

export async function ensureInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = initDuckDB();
  }
  await initPromise;
}

export async function getConnection(): Promise<duckdb.AsyncDuckDBConnection> {
  await ensureInitialized();
  if (!conn) throw new Error('DuckDB connection not available');
  return conn;
}

export async function hasBeenFetched(boundsKey: string): Promise<boolean> {
  const connection = await getConnection();
  const result = await connection.query(`
    SELECT 1 FROM fetched_bounds WHERE bounds_key = '${boundsKey.replace(/'/g, "''")}' LIMIT 1
  `);
  return result.numRows > 0;
}

export async function markBoundsFetched(boundsKey: string): Promise<void> {
  const connection = await getConnection();
  await connection.query(`
    INSERT OR REPLACE INTO fetched_bounds (bounds_key) VALUES ('${boundsKey.replace(/'/g, "''")}')
  `);
}

export async function insertStreets(streets: StreetSegment[]): Promise<void> {
  if (streets.length === 0) return;

  const connection = await getConnection();
  const values: string[] = [];

  for (const street of streets) {
    const escapedName = street.name.replace(/'/g, "''");
    const encodedGeom = encodeGeometry(street.geometry);

    // Calculate bounding box
    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    for (const [lat, lng] of street.geometry) {
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
      minLng = Math.min(minLng, lng);
      maxLng = Math.max(maxLng, lng);
    }

    values.push(`(${parseInt(street.id) || 0}, '${escapedName}', ${street.borough}, '${encodedGeom}', ${street.lengthFt}, ${minLat}, ${maxLat}, ${minLng}, ${maxLng})`);
  }

  // Insert in batches
  const batchSize = 500;
  for (let i = 0; i < values.length; i += batchSize) {
    const batch = values.slice(i, i + batchSize);
    try {
      await connection.query(`
        INSERT OR IGNORE INTO streets (id, name, borough, geom, len, min_lat, max_lat, min_lng, max_lng)
        VALUES ${batch.join(', ')}
      `);
    } catch (e) {
      console.warn('Batch insert error:', e);
    }
  }
}

export async function getStreetsInBounds(
  north: number,
  south: number,
  east: number,
  west: number
): Promise<StreetSegment[]> {
  const connection = await getConnection();

  const result = await connection.query(`
    SELECT id, name, borough, geom, len
    FROM streets
    WHERE max_lat >= ${south}
      AND min_lat <= ${north}
      AND max_lng >= ${west}
      AND min_lng <= ${east}
  `);

  const streets: StreetSegment[] = [];
  for (let i = 0; i < result.numRows; i++) {
    const id = String(result.getChildAt(0)?.get(i));
    const name = result.getChildAt(1)?.get(i) as string;
    const borough = result.getChildAt(2)?.get(i) as number;
    const geomEncoded = result.getChildAt(3)?.get(i) as string;
    const lengthFt = result.getChildAt(4)?.get(i) as number;

    const geometry = decodeGeometry(geomEncoded);
    if (geometry.length >= 2) {
      streets.push({ id, name, borough, geometry, lengthFt });
    }
  }

  return streets;
}

export async function getAllStreets(): Promise<StreetSegment[]> {
  const connection = await getConnection();

  const result = await connection.query(`
    SELECT id, name, borough, geom, len FROM streets
  `);

  const streets: StreetSegment[] = [];
  for (let i = 0; i < result.numRows; i++) {
    const id = String(result.getChildAt(0)?.get(i));
    const name = result.getChildAt(1)?.get(i) as string;
    const borough = result.getChildAt(2)?.get(i) as number;
    const geomEncoded = result.getChildAt(3)?.get(i) as string;
    const lengthFt = result.getChildAt(4)?.get(i) as number;

    const geometry = decodeGeometry(geomEncoded);
    if (geometry.length >= 2) {
      streets.push({ id, name, borough, geometry, lengthFt });
    }
  }

  return streets;
}

export async function getStreetCount(): Promise<number> {
  const connection = await getConnection();
  const result = await connection.query('SELECT COUNT(*) FROM streets');
  return Number(result.getChildAt(0)?.get(0)) || 0;
}

export async function getStorageStats(): Promise<{ rows: number; estimatedMB: number }> {
  const connection = await getConnection();
  const countResult = await connection.query('SELECT COUNT(*) FROM streets');
  const rows = Number(countResult.getChildAt(0)?.get(0)) || 0;

  // Rough estimate: ~150 bytes per row
  const estimatedMB = (rows * 150) / (1024 * 1024);

  return { rows, estimatedMB };
}

export async function clearDatabase(): Promise<void> {
  const connection = await getConnection();
  await connection.query('DELETE FROM streets');
  await connection.query('DELETE FROM fetched_bounds');
}
