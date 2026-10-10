import type {
	ScreenshotDeviceModel,
	ScreenshotDocument,
	WebCaptureProfile,
	WebCaptureRequest,
} from "../../lib/tauriApi";

export const WEB_CAPTURE_PROFILES = {
	desktop: { width: 1280, height: 832, density: 2 },
	iphone: { width: 402, height: 874, density: 3 },
} as const;

export function getWebCaptureProfile(
	capture: ScreenshotDocument["capture"],
): WebCaptureProfile | null {
	if (!capture || capture.kind !== "web") return null;
	for (const profile of ["desktop", "iphone"] as const) {
		const expected = WEB_CAPTURE_PROFILES[profile];
		if (
			capture.viewport.width === expected.width &&
			capture.viewport.height === expected.height &&
			capture.density === expected.density &&
			(!capture.profile || capture.profile === profile)
		)
			return profile;
	}
	return null;
}

export function getWebRecaptureRequest(
	document: ScreenshotDocument,
	device: ScreenshotDeviceModel | "none",
): WebCaptureRequest | null {
	if (!document.capture || document.capture.kind !== "web" || device === "none") return null;
	const profile = device === "iphone" ? "iphone" : "desktop";
	if (getWebCaptureProfile(document.capture) === profile) return null;
	return {
		url: document.capture.url,
		profile,
		frame: structuredClone(document.frame),
		...(document.export ? { export: { ...document.export } } : {}),
	};
}
