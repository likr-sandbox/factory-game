// 3-tier 14-cluster resource distribution and guaranteed Hub reachability

import type { WorldState, ResourceDeposit, MaterialId } from "./types";

type Pos = { x: number; y: number };
type OreMaterial = Extract<MaterialId, "iron_ore" | "copper_ore" | "coal" | "silica_sand">;

interface ClusterSpec {
  id: number;
  tier: 1 | 2 | 3;
  material: OreMaterial;
  minDist: number;
  maxDist: number;
  minTiles: number;
  maxTiles: number;
  minAmount: number;
  maxAmount: number;
}

interface PlacedCluster {
  spec: ClusterSpec;
  seedTile: Pos;
  tiles: Pos[];
  centroid: Pos;
}

const MIN_CLUSTER_SPACING = 4;
const BFS_MAX_STEPS = 4096;

const CLUSTER_SPECS: readonly ClusterSpec[] = [
  // Tier 1 (5.5..10.0): 2 clusters
  { id: 0, tier: 1, material: "iron_ore", minDist: 5.5, maxDist: 10.0, minTiles: 6, maxTiles: 7, minAmount: 2000, maxAmount: 3000 },
  { id: 1, tier: 1, material: "copper_ore", minDist: 5.5, maxDist: 10.0, minTiles: 5, maxTiles: 6, minAmount: 2000, maxAmount: 3000 },
  // Tier 2 (11.0..18.5): 5 clusters
  { id: 2, tier: 2, material: "iron_ore", minDist: 11.0, maxDist: 18.5, minTiles: 6, maxTiles: 8, minAmount: 3500, maxAmount: 5500 },
  { id: 3, tier: 2, material: "iron_ore", minDist: 11.0, maxDist: 18.5, minTiles: 6, maxTiles: 8, minAmount: 3500, maxAmount: 5500 },
  { id: 4, tier: 2, material: "copper_ore", minDist: 11.0, maxDist: 18.5, minTiles: 6, maxTiles: 8, minAmount: 3000, maxAmount: 5000 },
  { id: 5, tier: 2, material: "coal", minDist: 11.0, maxDist: 18.5, minTiles: 6, maxTiles: 8, minAmount: 3000, maxAmount: 5000 },
  { id: 6, tier: 2, material: "silica_sand", minDist: 11.0, maxDist: 18.5, minTiles: 6, maxTiles: 8, minAmount: 3000, maxAmount: 5000 },
  // Tier 3 (19.5..29.0): 7 clusters
  { id: 7, tier: 3, material: "iron_ore", minDist: 19.5, maxDist: 29.0, minTiles: 8, maxTiles: 12, minAmount: 6000, maxAmount: 9500 },
  { id: 8, tier: 3, material: "iron_ore", minDist: 19.5, maxDist: 29.0, minTiles: 8, maxTiles: 12, minAmount: 6000, maxAmount: 9500 },
  { id: 9, tier: 3, material: "copper_ore", minDist: 19.5, maxDist: 29.0, minTiles: 8, maxTiles: 12, minAmount: 6000, maxAmount: 9500 },
  { id: 10, tier: 3, material: "copper_ore", minDist: 19.5, maxDist: 29.0, minTiles: 8, maxTiles: 12, minAmount: 6000, maxAmount: 9500 },
  { id: 11, tier: 3, material: "coal", minDist: 19.5, maxDist: 29.0, minTiles: 8, maxTiles: 12, minAmount: 6000, maxAmount: 9500 },
  { id: 12, tier: 3, material: "coal", minDist: 19.5, maxDist: 29.0, minTiles: 8, maxTiles: 12, minAmount: 6000, maxAmount: 9500 },
  { id: 13, tier: 3, material: "silica_sand", minDist: 19.5, maxDist: 29.0, minTiles: 8, maxTiles: 12, minAmount: 6000, maxAmount: 9500 },
];

function isHubCoord(world: WorldState, x: number, y: number): boolean {
  const ox = world.hubOrigin.x;
  const oy = world.hubOrigin.y;
  return x >= ox && x <= ox + 1 && y >= oy && y <= oy + 1;
}

function hubCenter(world: WorldState): Pos {
  return { x: world.hubOrigin.x + 0.5, y: world.hubOrigin.y + 0.5 };
}

function distFromHub(center: Pos, x: number, y: number): number {
  return Math.hypot(x - center.x, y - center.y);
}

function angleDiff(a: number, b: number): number {
  let diff = Math.abs(a - b);
  if (diff > Math.PI) diff = 2 * Math.PI - diff;
  return diff;
}

function computeCentroid(tiles: readonly Pos[]): Pos {
  let sumX = 0;
  let sumY = 0;
  for (const p of tiles) {
    sumX += p.x;
    sumY += p.y;
  }
  return { x: sumX / tiles.length, y: sumY / tiles.length };
}

function canAddTileToCluster(
  world: WorldState,
  clusterOwner: Int16Array,
  clusterId: number,
  x: number,
  y: number,
  minDist: number,
  maxDist: number,
  allowTerrainCarve: boolean
): boolean {
  if (x < 1 || x > world.width - 2 || y < 1 || y > world.height - 2) return false;
  if (isHubCoord(world, x, y)) return false;

  const tile = world.tiles[y]![x]!;
  if (tile.deposit !== null) return false;
  if (clusterOwner[y * world.width + x] !== -1) return false;
  if (!allowTerrainCarve && tile.terrain !== "grass") return false;

  const hc = hubCenter(world);
  const d = distFromHub(hc, x, y);
  if (d < minDist || d > maxDist) return false;

  // Enforce strict Euclidean distance >= 4.0 to every tile of any other cluster
  const minSpacingSq = MIN_CLUSTER_SPACING * MIN_CLUSTER_SPACING;
  const maxOffset = MIN_CLUSTER_SPACING - 1;
  for (let dy = -maxOffset; dy <= maxOffset; dy++) {
    const ny = y + dy;
    if (ny < 0 || ny >= world.height) continue;
    for (let dx = -maxOffset; dx <= maxOffset; dx++) {
      if (dx * dx + dy * dy >= minSpacingSq) continue;
      const nx = x + dx;
      if (nx < 0 || nx >= world.width) continue;
      const owner = clusterOwner[ny * world.width + nx]!;
      if (owner !== -1 && owner !== clusterId) {
        return false;
      }
    }
  }

  return true;
}

function tryGrowCluster(
  world: WorldState,
  clusterOwner: Int16Array,
  rng: () => number,
  spec: ClusterSpec,
  targetSize: number,
  seedX: number,
  seedY: number,
  allowTerrainCarve: boolean
): Pos[] | null {
  if (!canAddTileToCluster(world, clusterOwner, spec.id, seedX, seedY, spec.minDist, spec.maxDist, allowTerrainCarve)) {
    return null;
  }

  const chosen: Pos[] = [{ x: seedX, y: seedY }];
  const chosenSet = new Set<number>([seedY * world.width + seedX]);
  const frontier: Pos[] = [{ x: seedX, y: seedY }];
  const frontierSet = new Set<number>([seedY * world.width + seedX]);

  while (chosen.length < targetSize && frontier.length > 0) {
    // Expand from a random tile already in the cluster or frontier
    // Pick among the closest frontier tiles to seed with small jitter for compact organic shape
    const candidates: { pos: Pos; score: number }[] = [];

    for (const base of frontier) {
      const neighbors: Pos[] = [
        { x: base.x + 1, y: base.y },
        { x: base.x - 1, y: base.y },
        { x: base.x, y: base.y + 1 },
        { x: base.x, y: base.y - 1 },
      ];
      for (const n of neighbors) {
        const nIdx = n.y * world.width + n.x;
        if (chosenSet.has(nIdx) || frontierSet.has(nIdx)) continue;
        if (!canAddTileToCluster(world, clusterOwner, spec.id, n.x, n.y, spec.minDist, spec.maxDist, allowTerrainCarve)) {
          continue;
        }
        const tile = world.tiles[n.y]![n.x]!;
        const terrainPenalty = tile.terrain === "grass" ? 0 : 10;
        const distScore = Math.hypot(n.x - seedX, n.y - seedY) + rng() * 0.75 + terrainPenalty;
        candidates.push({ pos: n, score: distScore });
      }
    }

    if (candidates.length === 0) {
      break;
    }

    // Deduplicate and pick lowest score
    let best = candidates[0]!;
    for (let i = 1; i < candidates.length; i++) {
      if (candidates[i]!.score < best.score) {
        best = candidates[i]!;
      }
    }

    const nextIdx = best.pos.y * world.width + best.pos.x;
    chosen.push(best.pos);
    chosenSet.add(nextIdx);
    frontier.push(best.pos);
    frontierSet.add(nextIdx);
  }

  return chosen.length === targetSize ? chosen : null;
}

function commitCluster(
  world: WorldState,
  clusterOwner: Int16Array,
  rng: () => number,
  spec: ClusterSpec,
  clusterTiles: Pos[]
): PlacedCluster {
  const centroid = computeCentroid(clusterTiles);
  let minD = Infinity;
  let maxD = 0;
  const dists: number[] = [];

  for (const p of clusterTiles) {
    const d = Math.hypot(p.x - centroid.x, p.y - centroid.y);
    dists.push(d);
    if (d < minD) minD = d;
    if (d > maxD) maxD = d;
  }

  const mid = (spec.minAmount + spec.maxAmount) / 2;
  const variation = (spec.maxAmount - spec.minAmount) * 0.05;
  const base = mid + (rng() * 2 - 1) * variation;

  for (let i = 0; i < clusterTiles.length; i++) {
    const p = clusterTiles[i]!;
    const tile = world.tiles[p.y]![p.x]!;
    if (tile.terrain !== "grass") {
      tile.terrain = "grass";
    }
    clusterOwner[p.y * world.width + p.x] = spec.id;

    const d = dists[i]!;
    const r = maxD > minD ? (d - minD) / (maxD - minD) : 0;
    const factor = 1.25 - 0.5 * r;
    const amount = Math.max(
      spec.minAmount,
      Math.min(spec.maxAmount, Math.round(base * factor))
    );

    const deposit: ResourceDeposit = {
      material: spec.material,
      remaining: amount,
      initialAmount: amount,
    };
    tile.deposit = deposit;
  }

  return {
    spec,
    seedTile: clusterTiles[0]!,
    tiles: clusterTiles,
    centroid,
  };
}

function shuffleArray<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

function placeSingleCluster(
  world: WorldState,
  clusterOwner: Int16Array,
  rng: () => number,
  spec: ClusterSpec,
  preferredAngles: number[],
  extraPredicate?: (tiles: Pos[]) => boolean
): PlacedCluster | null {
  const hc = hubCenter(world);
  const targetSize = spec.minTiles + Math.floor(rng() * (spec.maxTiles - spec.minTiles + 1));
  const ringSpan = spec.maxDist - spec.minDist;
  const innerMargin = Math.min(1.0, ringSpan * 0.25);

  const tryCandidate = (x: number, y: number, allowTerrainCarve: boolean): PlacedCluster | null => {
    const grown = tryGrowCluster(world, clusterOwner, rng, spec, targetSize, x, y, allowTerrainCarve);
    if (!grown) return null;
    if (extraPredicate && !extraPredicate(grown)) return null;
    return commitCluster(world, clusterOwner, rng, spec, grown);
  };

  // Pass 1 & 2: Preferred sector angles (grass first, then allow terrain carve)
  for (const allowCarve of [false, true]) {
    for (const angle of preferredAngles) {
      for (let attempt = 0; attempt < 40; attempt++) {
        const jitterAngle = angle + (rng() * 2 - 1) * 0.35;
        const dist = spec.minDist + innerMargin + rng() * Math.max(0.5, ringSpan - 2 * innerMargin);
        const x = Math.round(hc.x + Math.cos(jitterAngle) * dist);
        const y = Math.round(hc.y + Math.sin(jitterAngle) * dist);
        const placed = tryCandidate(x, y, allowCarve);
        if (placed) return placed;
      }
    }

    // Random full-ring attempts
    for (let attempt = 0; attempt < 250; attempt++) {
      const angle = rng() * Math.PI * 2;
      const dist = spec.minDist + rng() * ringSpan;
      const x = Math.round(hc.x + Math.cos(angle) * dist);
      const y = Math.round(hc.y + Math.sin(angle) * dist);
      const placed = tryCandidate(x, y, allowCarve);
      if (placed) return placed;
    }
  }

  // Pass 3: Deterministic full-ring scan fallback (shuffled order for seed diversity)
  const ringCoords: Pos[] = [];
  for (let y = 1; y <= world.height - 2; y++) {
    for (let x = 1; x <= world.width - 2; x++) {
      const d = distFromHub(hc, x, y);
      if (d >= spec.minDist && d <= spec.maxDist) {
        ringCoords.push({ x, y });
      }
    }
  }
  shuffleArray(ringCoords, rng);

  for (const allowCarve of [false, true]) {
    for (const coord of ringCoords) {
      const placed = tryCandidate(coord.x, coord.y, allowCarve);
      if (placed) return placed;
    }
  }

  return null;
}

function getHubPerimeterWalkableTiles(world: WorldState): Pos[] {
  const perimeter: Pos[] = [];
  const ox = world.hubOrigin.x;
  const oy = world.hubOrigin.y;

  for (let dy = -1; dy <= 2; dy++) {
    for (let dx = -1; dx <= 2; dx++) {
      const x = ox + dx;
      const y = oy + dy;
      if (x < 0 || x >= world.width || y < 0 || y >= world.height) continue;
      if (dx >= 0 && dx <= 1 && dy >= 0 && dy <= 1) continue;

      const tile = world.tiles[y]![x]!;
      if (tile.terrain === "grass" && tile.deposit === null) {
        perimeter.push({ x, y });
      }
    }
  }

  return perimeter;
}

function bfsFindPath(
  world: WorldState,
  startPositions: Pos[],
  targetSet: Set<string>,
  maxSteps: number = BFS_MAX_STEPS,
  allowRockWater: boolean = false
): Pos[] | null {
  if (startPositions.length === 0 || targetSet.size === 0) return null;

  const width = world.width;
  const height = world.height;
  const total = width * height;
  const visited = new Uint8Array(total);
  const parent = new Int32Array(total).fill(-1);
  const queue = new Int32Array(total);

  let head = 0;
  let tail = 0;

  for (const pos of startPositions) {
    if (pos.x < 0 || pos.x >= width || pos.y < 0 || pos.y >= height) continue;
    const idx = pos.y * width + pos.x;
    if (!visited[idx]) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  }

  let expanded = 0;
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const;

  while (head < tail && expanded < maxSteps) {
    const curr = queue[head++]!;
    expanded++;

    const cx = curr % width;
    const cy = (curr - cx) / width;

    if (targetSet.has(`${cx},${cy}`)) {
      const path: Pos[] = [];
      let trace = curr;
      while (trace !== -1) {
        const tx = trace % width;
        const ty = (trace - tx) / width;
        path.push({ x: tx, y: ty });
        trace = parent[trace]!;
      }
      path.reverse();
      return path;
    }

    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;

      const nIdx = ny * width + nx;
      if (visited[nIdx]) continue;

      const nKey = `${nx},${ny}`;
      if (targetSet.has(nKey)) {
        visited[nIdx] = 1;
        parent[nIdx] = curr;
        queue[tail++] = nIdx;
        continue;
      }

      if (isHubCoord(world, nx, ny)) continue;

      const tile = world.tiles[ny]![nx]!;
      if (tile.deposit !== null) continue;
      if (!allowRockWater && tile.terrain !== "grass") continue;

      visited[nIdx] = 1;
      parent[nIdx] = curr;
      queue[tail++] = nIdx;
    }
  }

  return null;
}

function carveGrassPath(world: WorldState, path: Pos[]): void {
  for (const pos of path) {
    if (isHubCoord(world, pos.x, pos.y)) continue;
    const tile = world.tiles[pos.y]![pos.x]!;
    if (tile.deposit === null && (tile.terrain === "rock" || tile.terrain === "water")) {
      tile.terrain = "grass";
    }
  }
}

function ensureClusterReachable(world: WorldState, cluster: PlacedCluster): void {
  const hubPerimeter = getHubPerimeterWalkableTiles(world);
  if (hubPerimeter.length === 0) return;

  const targetSet = new Set(cluster.tiles.map((p) => `${p.x},${p.y}`));
  const existingPath = bfsFindPath(world, hubPerimeter, targetSet, BFS_MAX_STEPS, false);
  if (existingPath) return;

  const carvePath = bfsFindPath(world, hubPerimeter, targetSet, BFS_MAX_STEPS, true);
  if (carvePath) {
    carveGrassPath(world, carvePath);
  }
}

export function generateTieredResources(world: WorldState, rng: () => number): void {
  const clusterOwner = new Int16Array(world.width * world.height).fill(-1);
  const placedClusters: PlacedCluster[] = [];
  const hc = hubCenter(world);

  // Tier 1: iron_ore and copper_ore with >= 90 deg angular separation
  const tier1IronSpec = CLUSTER_SPECS[0]!;
  const tier1CopperSpec = CLUSTER_SPECS[1]!;

  const ironAngle = rng() * Math.PI * 2;
  const placedIron = placeSingleCluster(world, clusterOwner, rng, tier1IronSpec, [ironAngle]);
  if (placedIron) {
    placedClusters.push(placedIron);
  }

  const ironCentroidAngle = placedIron
    ? Math.atan2(placedIron.centroid.y - hc.y, placedIron.centroid.x - hc.x)
    : ironAngle;
  const ironSeedAngle = placedIron
    ? Math.atan2(placedIron.seedTile.y - hc.y, placedIron.seedTile.x - hc.x)
    : ironAngle;

  const copperPreferred = [
    ironCentroidAngle + Math.PI,
    ironCentroidAngle + Math.PI * 0.75,
    ironCentroidAngle - Math.PI * 0.75,
  ];
  const placedCopper = placeSingleCluster(
    world,
    clusterOwner,
    rng,
    tier1CopperSpec,
    copperPreferred,
    (candidateTiles) => {
      const c = computeCentroid(candidateTiles);
      const cAngle = Math.atan2(c.y - hc.y, c.x - hc.x);
      const sAngle = Math.atan2(candidateTiles[0]!.y - hc.y, candidateTiles[0]!.x - hc.x);
      return (
        angleDiff(cAngle, ironCentroidAngle) >= Math.PI / 2 &&
        angleDiff(sAngle, ironSeedAngle) >= Math.PI / 2
      );
    }
  );
  if (placedCopper) {
    placedClusters.push(placedCopper);
  }

  // Tier 2: 5 clusters spread across 5 angular sectors
  const tier2Specs = CLUSTER_SPECS.slice(2, 7);
  const tier2BaseAngle = rng() * Math.PI * 2;
  const tier2SectorOrder = shuffleArray([0, 1, 2, 3, 4], rng);
  for (let i = 0; i < tier2Specs.length; i++) {
    const spec = tier2Specs[i]!;
    const sector = tier2SectorOrder[i]!;
    const angle = tier2BaseAngle + ((sector + 0.5) / tier2Specs.length) * Math.PI * 2;
    const placed = placeSingleCluster(world, clusterOwner, rng, spec, [angle]);
    if (placed) {
      placedClusters.push(placed);
    }
  }

  // Tier 3: 7 clusters spread across 7 angular sectors
  const tier3Specs = CLUSTER_SPECS.slice(7, 14);
  const tier3BaseAngle = rng() * Math.PI * 2;
  const tier3SectorOrder = shuffleArray([0, 1, 2, 3, 4, 5, 6], rng);
  for (let i = 0; i < tier3Specs.length; i++) {
    const spec = tier3Specs[i]!;
    const sector = tier3SectorOrder[i]!;
    const angle = tier3BaseAngle + ((sector + 0.5) / tier3Specs.length) * Math.PI * 2;
    const placed = placeSingleCluster(world, clusterOwner, rng, spec, [angle]);
    if (placed) {
      placedClusters.push(placed);
    }
  }

  // Guarantee Hub-perimeter grass reachability to all 14 clusters
  for (const cluster of placedClusters) {
    ensureClusterReachable(world, cluster);
  }
}
