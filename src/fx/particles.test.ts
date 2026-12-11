import { describe, expect, it } from "vitest";
import { particleCount, resolveStyle } from "./particles";

describe("particles", () => {
  it("matches the theme when set to auto", () => {
    expect(resolveStyle("auto", "nether")).toBe("embers");
    expect(resolveStyle("auto", "arctic")).toBe("snow");
    expect(resolveStyle("auto", "my-custom-theme")).toBe("stars");
    expect(resolveStyle("none", "nether")).toBeNull();
    expect(resolveStyle("petals", "nether")).toBe("petals");
  });
  it("scales with the window and stays capped", () => {
    const low = particleCount(1320, 840, "low");
    const med = particleCount(1320, 840, "medium");
    const high = particleCount(1320, 840, "high");
    expect(low).toBeLessThan(med);
    expect(med).toBeLessThan(high);
    expect(particleCount(7680, 4320, "high")).toBe(220);
    expect(particleCount(0, 0, "high")).toBe(0);
  });
});
