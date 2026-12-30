import type { Step } from "./common"
import type { DemoKind } from "./state"

export async function demoSteps(kind: DemoKind): Promise<Step[]> {
  return kind === "restaurant" ? (await import("./restaurant-fill")).restaurantSteps : (await import("./supermarket-fill")).supermarketSteps
}
