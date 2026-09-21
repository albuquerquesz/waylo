import { describe, expect, it } from "vitest";
import { getRuntimeErrorMessage, toRuntimeError } from "./runtimeErrors";

describe("Wayland runtime errors", () => {
	it("preserves structured errors returned by Rust", () => {
		const error = toRuntimeError({
			code: "portal_denied",
			message: "Permission was denied.",
			userAction: "Allow screen sharing.",
			retryable: true,
		});

		expect(error.code).toBe("portal_denied");
		expect(error.userAction).toBe("Allow screen sharing.");
		expect(getRuntimeErrorMessage(error)).toBe("Permission was denied. Allow screen sharing.");
	});

	it("does not collapse an old string error into [object Object]", () => {
		const error = toRuntimeError("PipeWire is unavailable", "pipewire_unavailable");

		expect(error.code).toBe("pipewire_unavailable");
		expect(getRuntimeErrorMessage(error)).toBe("PipeWire is unavailable");
	});
});
