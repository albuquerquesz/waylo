import { describe, expect, it } from "vitest";

import {
	getHudCaptureExcludedProcessIds,
	supportsHudCaptureProtection,
} from "../src/lib/hudCaptureProtection";

describe("HUD capture protection lifecycle", () => {
	it("does not expose native capture protection on Hyprland", () => {
		expect(supportsHudCaptureProtection("linux")).toBe(false);
	});

	it("does not build native process exclusions", () => {
		expect(getHudCaptureExcludedProcessIds("linux", true, 734)).toEqual([]);
	});
});
