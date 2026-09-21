import { describe, expect, it } from "vitest";
import { requiresAnonymousMediaCors } from "./previewMediaSecurity";

describe("requiresAnonymousMediaCors", () => {
	it("marks loopback media as cross-origin for a Tauri webview", () => {
		expect(
			requiresAnonymousMediaCors(
				"http://127.0.0.1:38123/video?path=recording.mp4",
				"tauri://localhost",
			),
		).toBe(true);
	});

	it("does not add CORS mode to local paths or same-origin URLs", () => {
		expect(requiresAnonymousMediaCors("/tmp/recording.mp4", "tauri://localhost")).toBe(false);
		expect(
			requiresAnonymousMediaCors(
				"https://editor.example/video.mp4",
				"https://editor.example",
			),
		).toBe(false);
	});
});
