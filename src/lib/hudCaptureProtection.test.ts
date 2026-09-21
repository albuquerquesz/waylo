import { describe, expect, it } from "vitest";

import {
	getHudCaptureExcludedProcessIds,
	supportsHudCaptureProtection,
} from "./hudCaptureProtection";

describe("supportsHudCaptureProtection", () => {
	it.each([
		["linux", false],
		["freebsd", false],
	])("reports support for %s as %s", (platform, expected) => {
		expect(supportsHudCaptureProtection(platform)).toBe(expected);
	});
});

describe("getHudCaptureExcludedProcessIds", () => {
	it.each([
		["linux", true, 4512],
		["freebsd", true, 4512],
	])("returns no native exclusions for %s, enabled=%s, pid=%s", (platform, enabled, pid) => {
		expect(getHudCaptureExcludedProcessIds(platform, enabled, pid as number)).toEqual([]);
	});
});
