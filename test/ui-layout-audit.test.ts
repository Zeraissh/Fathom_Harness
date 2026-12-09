import { describe, expect, it } from "vitest";
import {
  AUDIT_THEMES,
  AUDIT_VIEWPORTS,
  cssColorLuminance,
  isDarkTheme,
} from "../eval/ui-layout-audit.js";

describe("Phase 4 UI layout & theme audit helpers", () => {
  it("computes relative luminance accurately for rgb/rgba strings", () => {
    expect(cssColorLuminance("rgb(0, 0, 0)")).toBe(0);
    expect(cssColorLuminance("rgb(255, 255, 255)")).toBeCloseTo(1, 4);
    expect(cssColorLuminance("rgba(24, 24, 27, 1)")).toBeLessThan(0.05);
    expect(cssColorLuminance("rgb(250, 248, 244)")).toBeGreaterThan(0.9);
    expect(cssColorLuminance("transparent")).toBeNull();
  });

  it("classifies themes and exposes 3 viewports × 4 themes matrix", () => {
    expect(AUDIT_VIEWPORTS.map((v) => v.width)).toEqual([1440, 900, 640]);
    expect(AUDIT_THEMES).toEqual(["light", "dark", "graphite", "contrast"]);
    expect(isDarkTheme("light")).toBe(false);
    expect(isDarkTheme("dark")).toBe(true);
    expect(isDarkTheme("graphite")).toBe(true);
    expect(isDarkTheme("contrast")).toBe(true);
  });
});
