import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { createTauriElectronCompat } from "./tauriElectronCompat";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => vi.clearAllMocks());

it("routes revealInFolder through the registered Tauri command", async () => {
	vi.mocked(invoke).mockResolvedValue({ success: true });
	const api = createTauriElectronCompat();
	const path = "/home/user/Videos/export with spaces.mp4";
	await expect(api.revealInFolder(path)).resolves.toEqual({ success: true });
	expect(invoke).toHaveBeenCalledWith("reveal_in_folder", { path });
});

it("propagates reveal failure to existing UI error handling", async () => {
	vi.mocked(invoke).mockRejectedValue(new Error("exported file does not exist"));
	await expect(createTauriElectronCompat().revealInFolder("/missing.mp4")).rejects.toThrow(
		"exported file does not exist",
	);
});
