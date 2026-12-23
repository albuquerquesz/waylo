import { describe, expect, it } from "vitest";
import { migrateCursorStyle } from "../types";
import { cursorSetAssets } from "./uploadedCursorAssets";

describe("Waylo cursor assets", () => {
	it("keeps every hotspot inside its drawing", () => {
		for (const { url, fallbackAnchor } of Object.values(cursorSetAssets.waylo)) {
			expect(url).toBeTruthy();
			expect(fallbackAnchor.x).toBeGreaterThan(0);
			expect(fallbackAnchor.x).toBeLessThan(1);
			expect(fallbackAnchor.y).toBeGreaterThan(0);
			expect(fallbackAnchor.y).toBeLessThan(1);
		}
	});

	it("migrates removed styles and keeps the others", () => {
		expect(migrateCursorStyle("tahoe")).toBe("waylo");
		expect(migrateCursorStyle("windows11")).toBe("waylo");
		expect(migrateCursorStyle("tahoe-inverted")).toBe("waylo-inverted");
		expect(migrateCursorStyle("dot")).toBe("dot");
	});
});
