import { describe, expect, it } from "vitest";
import { shouldRemountAfterSave } from "./shouldRemountAfterSave";

describe("shouldRemountAfterSave", () => {
	it("does not remount a plain manual save of the same media", () => {
		expect(
			shouldRemountAfterSave({ previewSourcePath: "/a.mp4", savedSourcePath: "/a.mp4" }),
		).toBe(false);
	});

	it("remounts when the saved project points at a different media file", () => {
		expect(
			shouldRemountAfterSave({ previewSourcePath: "/a.mp4", savedSourcePath: "/b.mp4" }),
		).toBe(true);
		expect(shouldRemountAfterSave({ previewSourcePath: null, savedSourcePath: "/b.mp4" })).toBe(
			true,
		);
	});

	it("never remounts when the caller opted out, even if the path changed", () => {
		expect(
			shouldRemountAfterSave({
				requested: false,
				previewSourcePath: "/a.mp4",
				savedSourcePath: "/b.mp4",
			}),
		).toBe(false);
	});
});
