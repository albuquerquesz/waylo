import { describe, expect, it } from "vitest";

import {
	configureLinuxWindowSystem,
	getExplicitLinuxWindowSystem,
	getLinuxWindowSystem,
	resolveLinuxWindowSystem,
	shouldUseX11HudCompatibilityMode,
} from "./linuxWindowSystem";

describe("linux window system detection", () => {
	it("honors an explicit ozone command-line flag", () => {
		expect(
			getExplicitLinuxWindowSystem({ XDG_SESSION_TYPE: "wayland" }, ["--ozone-platform=x11"]),
		).toBe("x11");
	});

	it("does not treat Electron's auto hint as an explicit backend", () => {
		expect(
			resolveLinuxWindowSystem({
				ELECTRON_OZONE_PLATFORM_HINT: "auto",
				XDG_SESSION_TYPE: "wayland",
				WAYLAND_DISPLAY: "wayland-0",
			}),
		).toBe("wayland");
	});

	it("uses X11 compatibility mode when Wayland has XWayland available", () => {
		const env = {
			ELECTRON_OZONE_PLATFORM_HINT: "auto",
			XDG_SESSION_TYPE: "wayland",
			WAYLAND_DISPLAY: "wayland-0",
			DISPLAY: ":1",
		};

		expect(shouldUseX11HudCompatibilityMode(env)).toBe(true);
		const switches: Array<[string, string]> = [];
		expect(
			configureLinuxWindowSystem((name, value) => switches.push([name, value]), env, []),
		).toBe("x11");
		expect(switches).toEqual([["ozone-platform", "x11"]]);
	});

	it("allows native Wayland to be selected explicitly", () => {
		const env = {
			RECORDLY_NATIVE_WAYLAND: "1",
			XDG_SESSION_TYPE: "wayland",
			WAYLAND_DISPLAY: "wayland-0",
			DISPLAY: ":1",
		};

		expect(shouldUseX11HudCompatibilityMode(env)).toBe(false);
		expect(resolveLinuxWindowSystem(env)).toBe("wayland");
	});

	it("exposes the effective backend after compatibility mode is configured", () => {
		const env = {
			XDG_SESSION_TYPE: "wayland",
			WAYLAND_DISPLAY: "wayland-0",
			DISPLAY: ":1",
		};
		configureLinuxWindowSystem(() => undefined, env, []);

		// The pure resolver remains useful for isolated environments, while the
		// process-level accessor reports the backend Electron was configured to use.
		expect(getLinuxWindowSystem()).toBe("x11");
	});
});
