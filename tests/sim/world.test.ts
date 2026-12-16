import { describe, it, expect } from "vitest";
import { WORLD_SIZE, HUB_ORIGIN, nextRandom, createRng, inBounds, getTile, directionDelta, oppositeDirection, isHubTile, createWorld } from "../../src/sim/world";

describe("World Generator", () => {
  it("WORLD_SIZE should be 64", () => expect(WORLD_SIZE).toBe(64));
  it("HUB_ORIGIN should be {x: 31, y: 31}", () => expect(HUB_ORIGIN).toEqual({ x: 31, y: 31 }));

  describe("PRNG Helpers", () => {
    it("nextRandom should produce deterministic values", () => {
      const { value: v1 } = nextRandom(42);
      expect(typeof v1).toBe("number");
      expect(v1).toBeGreaterThanOrEqual(0);
      expect(v1).toBeLessThan(1);
    });
    it("createRng should produce deterministic sequence", () => {
      const rng1 = createRng(42), rng2 = createRng(42);
      expect([rng1(), rng1(), rng1()]).toEqual([rng2(), rng2(), rng2()]);
    });
    it("Different seeds should produce different sequences", () => {
      expect(createRng(42)()).not.toBe(createRng(99)());
    });
  });

  describe("Coordinate Helpers", () => {
    it("inBounds should check valid coordinates", () => {
      const world = createWorld(42);
      expect(inBounds(world, 0, 0)).toBe(true);
      expect(inBounds(world, 63, 63)).toBe(true);
      expect(inBounds(world, -1, 0)).toBe(false);
      expect(inBounds(world, 64, 0)).toBe(false);
    });
    it("getTile should return tile or null", () => {
      const world = createWorld(42);
      expect(getTile(world, 31, 31)).not.toBeNull();
      expect(getTile(world, 100, 100)).toBeNull();
    });
    it("directionDelta should return correct offsets", () => {
      expect(directionDelta("N")).toEqual({ dx: 0, dy: -1 });
      expect(directionDelta("E")).toEqual({ dx: 1, dy: 0 });
      expect(directionDelta("S")).toEqual({ dx: 0, dy: 1 });
      expect(directionDelta("W")).toEqual({ dx: -1, dy: 0 });
    });
    it("oppositeDirection should return correct opposites", () => {
      expect(oppositeDirection("N")).toBe("S");
      expect(oppositeDirection("E")).toBe("W");
      expect(oppositeDirection("S")).toBe("N");
      expect(oppositeDirection("W")).toBe("E");
    });
    it("isHubTile should identify hub tiles", () => {
      const world = createWorld(42);
      expect(isHubTile(world, 31, 31)).toBe(true);
      expect(isHubTile(world, 32, 31)).toBe(true);
      expect(isHubTile(world, 31, 32)).toBe(true);
      expect(isHubTile(world, 32, 32)).toBe(true);
      expect(isHubTile(world, 30, 31)).toBe(false);
    });
    it("isHubTile should respect custom world.hubOrigin", () => {
      const world = createWorld(42);
      world.hubOrigin = { x: 10, y: 20 };
      expect(isHubTile(world, 10, 20)).toBe(true);
      expect(isHubTile(world, 11, 20)).toBe(true);
      expect(isHubTile(world, 10, 21)).toBe(true);
      expect(isHubTile(world, 11, 21)).toBe(true);
      expect(isHubTile(world, 31, 31)).toBe(false);
    });
  });

  describe("World Creation", () => {
    it("should create 64x64 grid", () => {
      const world = createWorld(42);
      expect(world.width).toBe(64);
      expect(world.height).toBe(64);
      expect(world.tiles.length).toBe(64);
      for (let y = 0; y < 64; y++) expect(world.tiles[y]!.length).toBe(64);
    });
    it("should have hub building at center", () => {
      const world = createWorld(42);
      const hub = world.buildings["hub"]!;
      expect(hub.id).toBe("hub");
      expect(hub.type).toBe("hub");
      for (const coord of [{ x: 31, y: 31 }, { x: 32, y: 31 }, { x: 31, y: 32 }, { x: 32, y: 32 }]) {
        const tile = world.tiles[coord.y]![coord.x]!;
        expect(tile.terrain).toBe("grass");
        expect(tile.buildingId).toBe("hub");
      }
    });
    it("should be deterministic with same seed", () => {
      const w1 = createWorld(42), w2 = createWorld(42);
      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 64; x++) {
          const t1 = w1.tiles[y]![x]!, t2 = w2.tiles[y]![x]!;
          expect(t1.terrain).toBe(t2.terrain);
          if (t1.deposit) { expect(t2.deposit!.material).toBe(t1.deposit.material); expect(t2.deposit!.remaining).toBe(t1.deposit.remaining); }
          else expect(t2.deposit).toBeNull();
          expect(t1.buildingId).toBe(t2.buildingId);
        }
      }
    });
    it("should produce different worlds with different seeds", () => {
      const w1 = createWorld(42), w2 = createWorld(99);
      let diff = 0;
      for (let y = 0; y < 64 && diff < 10; y++) {
        for (let x = 0; x < 64 && diff < 10; x++) {
          const t1 = w1.tiles[y]![x]!, t2 = w2.tiles[y]![x]!;
          if (t1.terrain !== t2.terrain || t1.buildingId !== t2.buildingId) diff++;
        }
      }
      expect(diff).toBeGreaterThan(0);
    });
  });

  describe("Resource Deposits", () => {
    it("should have all 4 resource types with positive amounts", () => {
      const world = createWorld(42), resources = new Set<string>();
      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 64; x++) {
          const d = world.tiles[y]![x]!.deposit;
          if (d && d.remaining > 0) resources.add(d.material);
        }
      }
      expect(resources.has("iron_ore")).toBe(true);
      expect(resources.has("copper_ore")).toBe(true);
      expect(resources.has("coal")).toBe(true);
      expect(resources.has("silica_sand")).toBe(true);
    });
    it("should have at least one cluster of each ore near hub", () => {
      const world = createWorld(42), maxDist = 25, nearHub = new Set<string>();
      for (let dy = -maxDist; dy <= maxDist; dy++) {
        for (let dx = -maxDist; dx <= maxDist; dx++) {
          const x = HUB_ORIGIN.x + dx, y = HUB_ORIGIN.y + dy;
          if (x < 0 || x >= 64 || y < 0 || y >= 64) continue;
          const d = world.tiles[y]![x]!.deposit;
          if (d && d.remaining > 0) nearHub.add(d.material);
        }
      }
      expect(nearHub.has("iron_ore")).toBe(true);
      expect(nearHub.has("copper_ore")).toBe(true);
      expect(nearHub.has("coal")).toBe(true);
      expect(nearHub.has("silica_sand")).toBe(true);
    });
  });

  describe("Terrain Generation", () => {
    it("should have rock terrain", () => {
      const world = createWorld(42);
      let hasRock = false;
      outer1: for (let y = 0; y < 64; y++) { for (let x = 0; x < 64; x++) { if (world.tiles[y]![x]!.terrain === "rock") { hasRock = true; break outer1; } } }
      expect(hasRock).toBe(true);
    });
    it("should have water terrain", () => {
      const world = createWorld(42);
      let hasWater = false;
      outer2: for (let y = 0; y < 64; y++) { for (let x = 0; x < 64; x++) { if (world.tiles[y]![x]!.terrain === "water") { hasWater = true; break outer2; } } }
      expect(hasWater).toBe(true);
    });
    it("should not have rock or water overlapping hub", () => {
      const world = createWorld(42);
      for (const coord of [{ x: 31, y: 31 }, { x: 32, y: 31 }, { x: 31, y: 32 }, { x: 32, y: 32 }]) {
        const tile = world.tiles[coord.y]![coord.x]!;
        expect(tile.terrain).not.toBe("rock");
        expect(tile.terrain).not.toBe("water");
      }
    });
    it("should have mostly grass terrain", () => {
      const world = createWorld(42);
      let grass = 0, total = 0;
      for (let y = 0; y < 64; y++) { for (let x = 0; x < 64; x++) { total++; if (world.tiles[y]![x]!.terrain === "grass") grass++; } }
      expect(grass / total).toBeGreaterThan(0.5);
    });
  });

  describe("Progression and Tutorial State", () => {
    it("should initialize with zero research points", () => { expect(createWorld(42).researchPoints).toBe(0); });
    it("should initialize tutorial phase at 1", () => { expect(createWorld(42).tutorialPhase).toBe(1); });
    it("should initialize empty completed tutorial steps", () => { expect(createWorld(42).completedTutorialSteps).toEqual([]); });
    it("should initialize empty active quests", () => { expect(createWorld(42).activeQuests).toEqual([]); });
    it("should initialize nextQuestId at 0", () => { expect(createWorld(42).nextQuestId).toBe(0); });
    it("should initialize empty SPM tracking", () => { expect(createWorld(42).spm).toEqual({}); });
    it("should be deterministic with same seed for all new fields", () => {
      const w1 = createWorld(42), w2 = createWorld(42);
      expect(w1.researchPoints).toBe(w2.researchPoints);
      expect(w1.tutorialPhase).toBe(w2.tutorialPhase);
      expect(w1.completedTutorialSteps).toEqual(w2.completedTutorialSteps);
      expect(w1.activeQuests).toEqual(w2.activeQuests);
      expect(w1.nextQuestId).toBe(w2.nextQuestId);
      expect(w1.spm).toEqual(w2.spm);
    });
  });

  describe("3-Tier 14-Cluster Resource Distribution (50 seeds)", () => {
    const seeds = Array.from({ length: 50 }, (_, i) => i * 137 + 1);

    interface ClusterInfo {
      material: string;
      tier: 1 | 2 | 3;
      tiles: Array<{ x: number; y: number; remaining: number }>;
      centroid: { x: number; y: number };
    }

    function distFromHubCenter(x: number, y: number): number {
      return Math.hypot(x - 31.5, y - 31.5);
    }

    function angleDiff(a: number, b: number): number {
      let diff = Math.abs(a - b);
      if (diff > Math.PI) diff = 2 * Math.PI - diff;
      return diff;
    }

    function extractClusters(world: ReturnType<typeof createWorld>): ClusterInfo[] {
      const visited = new Set<string>();
      const clusters: ClusterInfo[] = [];

      for (let y = 0; y < world.height; y++) {
        for (let x = 0; x < world.width; x++) {
          const tile = world.tiles[y]![x]!;
          if (!tile.deposit || visited.has(`${x},${y}`)) continue;

          const material = tile.deposit.material;
          const queue: Array<{ x: number; y: number }> = [{ x, y }];
          const tiles: Array<{ x: number; y: number; remaining: number }> = [];
          visited.add(`${x},${y}`);

          while (queue.length > 0) {
            const cur = queue.shift()!;
            const curTile = world.tiles[cur.y]![cur.x]!;
            tiles.push({ x: cur.x, y: cur.y, remaining: curTile.deposit!.remaining });

            for (const n of [
              { x: cur.x + 1, y: cur.y },
              { x: cur.x - 1, y: cur.y },
              { x: cur.x, y: cur.y + 1 },
              { x: cur.x, y: cur.y - 1 },
            ]) {
              const key = `${n.x},${n.y}`;
              if (n.x < 0 || n.x >= world.width || n.y < 0 || n.y >= world.height || visited.has(key)) continue;
              const nTile = world.tiles[n.y]![n.x]!;
              if (nTile.deposit?.material === material) {
                visited.add(key);
                queue.push(n);
              }
            }
          }

          const cx = tiles.reduce((s, t) => s + t.x, 0) / tiles.length;
          const cy = tiles.reduce((s, t) => s + t.y, 0) / tiles.length;
          const d0 = distFromHubCenter(tiles[0]!.x, tiles[0]!.y);
          const tier: 1 | 2 | 3 = d0 <= 10.0 ? 1 : d0 <= 18.5 ? 2 : 3;

          clusters.push({ material, tier, tiles, centroid: { x: cx, y: cy } });
        }
      }

      return clusters;
    }

    function bfsGrassReachable(
      world: ReturnType<typeof createWorld>,
      starts: Array<{ x: number; y: number }>,
      targetTiles: Array<{ x: number; y: number }>
    ): boolean {
      const targetSet = new Set(targetTiles.map((p) => `${p.x},${p.y}`));
      const visited = new Set<string>();
      const queue = [...starts];
      for (const s of starts) visited.add(`${s.x},${s.y}`);

      let head = 0;
      while (head < queue.length) {
        const pos = queue[head++]!;
        if (targetSet.has(`${pos.x},${pos.y}`)) return true;

        for (const n of [
          { x: pos.x + 1, y: pos.y },
          { x: pos.x - 1, y: pos.y },
          { x: pos.x, y: pos.y + 1 },
          { x: pos.x, y: pos.y - 1 },
        ]) {
          const key = `${n.x},${n.y}`;
          if (n.x < 0 || n.x >= world.width || n.y < 0 || n.y >= world.height || visited.has(key)) continue;
          const tile = world.tiles[n.y]![n.x]!;
          if (targetSet.has(key)) {
            return true;
          }
          if (tile.terrain === "grass" && tile.deposit === null && !isHubTile(world, n.x, n.y)) {
            visited.add(key);
            queue.push(n);
          }
        }
      }
      return false;
    }

    it.each(seeds)("seed %i satisfies all 14-cluster, angle, spacing, gradient, and BFS reachability invariants", (seed) => {
      const world = createWorld(seed);

      // 1) Hub 2x2 tiles remain grass with buildingId === "hub" and deposit === null
      for (const coord of [
        { x: 31, y: 31 },
        { x: 32, y: 31 },
        { x: 31, y: 32 },
        { x: 32, y: 32 },
      ]) {
        const tile = world.tiles[coord.y]![coord.x]!;
        expect(tile.terrain).toBe("grass");
        expect(tile.buildingId).toBe("hub");
        expect(tile.deposit).toBeNull();
      }

      // 2) Exact 14 clusters (2 Tier 1 + 5 Tier 2 + 7 Tier 3)
      const clusters = extractClusters(world);
      expect(clusters).toHaveLength(14);

      const t1 = clusters.filter((c) => c.tier === 1);
      const t2 = clusters.filter((c) => c.tier === 2);
      const t3 = clusters.filter((c) => c.tier === 3);
      expect(t1).toHaveLength(2);
      expect(t2).toHaveLength(5);
      expect(t3).toHaveLength(7);

      const countMats = (list: ClusterInfo[]) =>
        list.reduce<Record<string, number>>((acc, c) => {
          acc[c.material] = (acc[c.material] ?? 0) + 1;
          return acc;
        }, {});

      expect(countMats(t1)).toEqual({ iron_ore: 1, copper_ore: 1 });
      expect(countMats(t2)).toEqual({ iron_ore: 2, copper_ore: 1, coal: 1, silica_sand: 1 });
      expect(countMats(t3)).toEqual({ iron_ore: 2, copper_ore: 2, coal: 2, silica_sand: 1 });

      // 3) Per-tier distance bands, grass terrain, tile counts, deposit ranges, and richness gradient
      for (const c of clusters) {
        for (const t of c.tiles) {
          const tile = world.tiles[t.y]![t.x]!;
          expect(tile.terrain).toBe("grass");
          expect(isHubTile(world, t.x, t.y)).toBe(false);
          const d = distFromHubCenter(t.x, t.y);
          if (c.tier === 1) {
            expect(d).toBeGreaterThanOrEqual(5.5);
            expect(d).toBeLessThanOrEqual(10.0);
            expect(t.remaining).toBeGreaterThanOrEqual(450);
            expect(t.remaining).toBeLessThanOrEqual(750);
          } else if (c.tier === 2) {
            expect(d).toBeGreaterThanOrEqual(11.0);
            expect(d).toBeLessThanOrEqual(18.5);
            if (c.material === "iron_ore") {
              expect(t.remaining).toBeGreaterThanOrEqual(1000);
              expect(t.remaining).toBeLessThanOrEqual(1500);
            } else if (c.material === "coal") {
              expect(t.remaining).toBeGreaterThanOrEqual(900);
              expect(t.remaining).toBeLessThanOrEqual(1400);
            } else {
              expect(t.remaining).toBeGreaterThanOrEqual(800);
              expect(t.remaining).toBeLessThanOrEqual(1300);
            }
          } else {
            expect(d).toBeGreaterThanOrEqual(19.5);
            expect(d).toBeLessThanOrEqual(29.0);
            expect(t.remaining).toBeGreaterThanOrEqual(2000);
            expect(t.remaining).toBeLessThanOrEqual(3500);
          }
        }

        if (c.tier === 1) {
          if (c.material === "iron_ore") {
            expect(c.tiles.length).toBeGreaterThanOrEqual(6);
            expect(c.tiles.length).toBeLessThanOrEqual(7);
          } else {
            expect(c.tiles.length).toBeGreaterThanOrEqual(5);
            expect(c.tiles.length).toBeLessThanOrEqual(6);
          }
        } else if (c.tier === 2) {
          expect(c.tiles.length).toBeGreaterThanOrEqual(6);
          expect(c.tiles.length).toBeLessThanOrEqual(8);
        } else {
          expect(c.tiles.length).toBeGreaterThanOrEqual(8);
          expect(c.tiles.length).toBeLessThanOrEqual(12);
        }

        // Richness gradient: center/richest tile > edge tile
        const sortedByCentroidDist = [...c.tiles].sort(
          (a, b) =>
            Math.hypot(a.x - c.centroid.x, a.y - c.centroid.y) -
            Math.hypot(b.x - c.centroid.x, b.y - c.centroid.y)
        );
        const centerTile = sortedByCentroidDist[0]!;
        const edgeTile = sortedByCentroidDist[sortedByCentroidDist.length - 1]!;
        expect(centerTile.remaining).toBeGreaterThan(edgeTile.remaining);
      }

      // 4) Tier 1 iron_ore and copper_ore angular separation >= 90° (Math.PI / 2)
      const t1Iron = t1.find((c) => c.material === "iron_ore")!;
      const t1Copper = t1.find((c) => c.material === "copper_ore")!;
      const ironAngle = Math.atan2(t1Iron.centroid.y - 31.5, t1Iron.centroid.x - 31.5);
      const copperAngle = Math.atan2(t1Copper.centroid.y - 31.5, t1Copper.centroid.x - 31.5);
      expect(angleDiff(ironAngle, copperAngle)).toBeGreaterThanOrEqual(Math.PI / 2);

      // 5) Minimum Euclidean spacing >= 4 between any two distinct clusters
      for (let i = 0; i < clusters.length; i++) {
        for (let j = i + 1; j < clusters.length; j++) {
          for (const a of clusters[i]!.tiles) {
            for (const b of clusters[j]!.tiles) {
              expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(4);
            }
          }
        }
      }

      // 6) 100% Hub-perimeter grass BFS reachability to all 14 clusters
      const hubPerimeter: Array<{ x: number; y: number }> = [];
      for (let dy = -1; dy <= 2; dy++) {
        for (let dx = -1; dx <= 2; dx++) {
          const x = 31 + dx;
          const y = 31 + dy;
          if (dx >= 0 && dx <= 1 && dy >= 0 && dy <= 1) continue;
          const tile = world.tiles[y]![x]!;
          if (tile.terrain === "grass" && tile.deposit === null) {
            hubPerimeter.push({ x, y });
          }
        }
      }
      expect(hubPerimeter.length).toBeGreaterThan(0);

      for (const c of clusters) {
        expect(bfsGrassReachable(world, hubPerimeter, c.tiles)).toBe(true);
      }
    });
  });
});
