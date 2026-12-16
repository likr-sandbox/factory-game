import type { WorldState } from "../src/sim/types";

/**
 * Grant generous construction stockpile materials to a test world
 * so placement-heavy tests that assumed free placement continue
 * exercising their core simulation/UI/WebMCP contracts cleanly.
 */
export function grantTestStockpile(world: WorldState, amount = 10000): WorldState {
  world.stockpile = {
    ...(world.stockpile ?? {}),
    iron_plate: amount,
    copper_plate: amount,
    iron_gear: amount,
    copper_wire: amount,
  };
  return world;
}
