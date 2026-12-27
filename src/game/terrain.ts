export const WORLD_SIZE = 720;
export const WORLD_HALF = WORLD_SIZE / 2;
export const HEIGHTFIELD_SUBDIVISIONS = 128; // 129x129 smooth vast city + hills heightfield

function hash2D(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function smoothNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x: number, z: number): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    value += amp * (smoothNoise(x * freq, z * freq) - 0.5);
    freq *= 2.02;
    amp *= 0.48;
  }
  return value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Modern asphalt road grid + outer ring highway + boulevard connectors.
 */
export function isOnRoad(x: number, z: number): boolean {
  const ax = Math.abs(x);
  const az = Math.abs(z);

  // Main North-South Boulevard running the entire city
  if (ax < 8.5 && az < 275) return true;
  // Main East-West Cross-Avenue
  if (az < 7.5 && ax < 275) return true;
  // Downtown secondary avenues (square ring at +/- 54)
  if ((Math.abs(ax - 54) < 5.5 && az < 185) || (Math.abs(az - 54) < 5.5 && ax < 185)) return true;
  // Outer Ring Highway loop around the whole metro area
  const ringDist = Math.max(ax, az);
  if (ringDist > 175 && ringDist < 188) return true;
  // Industrial Yard spur road (east)
  if (x > 54 && x < 175 && Math.abs(z + 26) < 5.5) return true;
  // North Skyline side avenue
  if (z < -54 && z > -180 && (Math.abs(ax - 112) < 5.2)) return true;
  // South Plaza side avenue
  if (z > 54 && z < 180 && (Math.abs(ax - 112) < 5.2)) return true;
  return false;
}

export function isRoadMarking(x: number, z: number): boolean {
  // Dashed yellow/white lane dividers along main boulevards
  if (Math.abs(x) < 0.35 && Math.abs(z) < 260 && Math.abs(Math.sin(z * 0.45)) > 0.35) return true;
  if (Math.abs(z) < 0.35 && Math.abs(x) < 260 && Math.abs(Math.sin(x * 0.45)) > 0.35) return true;
  return false;
}

export function isSidewalk(x: number, z: number): boolean {
  const ax = Math.abs(x);
  const az = Math.abs(z);
  if (ax < 44 && az < 46 && !isOnRoad(x, z)) return true;
  if (ax >= 8.5 && ax < 12.2 && az < 190) return true;
  if (az >= 7.5 && az < 11.2 && ax < 190) return true;
  return false;
}

/**
 * Deterministic terrain elevation shared identically by Three.js mesh and Rapier3D heightfield collider.
 * Vast flat metro basin spanning ~390m across surrounded by rolling hills & mountain ridge rim.
 */
export function groundHeightAt(x: number, z: number): number {
  const boxDist = Math.max(Math.abs(x), Math.abs(z));

  // Keep the entire vast city grid & ring highway crisp and flat (y = 0)
  const cityFlat = 1 - smoothstep(188, 228, boxDist);

  // Rolling hills & distant ridge beyond the city ring
  let h =
    fbm(x * 0.0065 + 3.1, z * 0.0065 - 1.7) * 26 +
    fbm(x * 0.016 - 5.4, z * 0.016 + 2.2) * 8.5;

  // North-East dramatic scenic overlook ridge
  const ridgeDist = Math.hypot((x - 245) * 0.75, (z + 235) * 0.85);
  if (ridgeDist < 120) {
    const hill = 1 - smoothstep(25, 115, ridgeDist);
    h += Math.min(hill * 36, 26);
  }

  // Smooth natural mountain perimeter rim so the vast world has no ugly invisible walls
  const rimStart = WORLD_HALF - 115;
  const rimFactor = smoothstep(rimStart, WORLD_HALF - 6, boxDist);
  if (rimFactor > 0) {
    const ridgeNoise = 0.7 + smoothNoise(x * 0.025, z * 0.025) * 0.65;
    h += rimFactor * 48 * ridgeNoise;
  }

  // Apply flat metro basin
  h *= 1 - cityFlat;

  // West Park Lake depression (inside the city park west of Downtown)
  const lakeDist = Math.hypot(x + 98, z - 86);
  const lakeCut = 1 - smoothstep(22, 42, lakeDist);
  if (lakeCut > 0) {
    h = h * (1 - lakeCut) - lakeCut * 2.2;
  }

  return h;
}

export function getRegionName(x: number, z: number): string {
  const r = Math.hypot(x, z);
  if (r < 48) return 'Red Mesa Downtown';
  if (Math.hypot(x + 98, z - 86) < 46) return 'Westside Park Lake';
  if (x > 60 && x < 195 && z > -75 && z < 45) return 'Industrial Freight Yard';
  if (z < -62 && Math.abs(x) < 175) return 'Financial Skyline District';
  if (z > 62 && x > -55 && x < 175) return 'Southside Plaza';
  if (Math.max(Math.abs(x), Math.abs(z)) > 195) return 'Outer Ring Hills';
  if (x < -62 && z < 40) return 'Westwood Avenue';
  return 'Red Mesa Metro';
}

export function isWaterAt(x: number, z: number): boolean {
  return Math.hypot(x + 98, z - 86) < 26 && groundHeightAt(x, z) < -0.55;
}
