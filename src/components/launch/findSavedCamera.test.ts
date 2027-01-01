import { describe, expect, it } from "vitest";
import { findSavedCamera } from "./findSavedCamera";

const builtIn = { deviceId: "a", label: "Integrated Camera" };
const usb = { deviceId: "b", label: "USB Camera" };

describe("findSavedCamera", () => {
	it("keeps the saved id", () => {
		expect(findSavedCamera([builtIn, usb], "b", "USB Camera")).toBe(usb);
	});

	it("finds the camera by label when its id changed", () => {
		expect(findSavedCamera([builtIn, usb], "old", "USB Camera")).toBe(usb);
	});

	it("returns to the picked camera after a fallback was stored", () => {
		expect(findSavedCamera([builtIn, usb], "a", "USB Camera")).toBe(usb);
	});

	it("falls back to the id while the picked camera is unplugged", () => {
		expect(findSavedCamera([builtIn], "a", "USB Camera")).toBe(builtIn);
	});

	it("returns nothing for an unknown id without a label", () => {
		expect(findSavedCamera([builtIn], "old", undefined)).toBeUndefined();
	});
});
