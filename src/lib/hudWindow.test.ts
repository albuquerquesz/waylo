import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./tauriApi", () => ({ isTauriRuntime: () => true }));

let viewport: EventTarget & { innerHeight: number };

beforeEach(() => {
	vi.resetModules();
	vi.useFakeTimers();
	invoke.mockReset();
	viewport = Object.assign(new EventTarget(), {
		innerHeight: 160,
		setTimeout,
		clearTimeout,
	});
	vi.stubGlobal("window", viewport);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

it("waits for the native viewport before allowing a popover to render", async () => {
	invoke.mockResolvedValue(540);
	const { resizeHudPopover } = await import("./hudWindow");
	let ready = false;
	const opening = resizeHudPopover(true).then(() => {
		ready = true;
	});
	await vi.advanceTimersByTimeAsync(0);
	expect(ready).toBe(false);
	viewport.innerHeight = 540;
	viewport.dispatchEvent(new Event("resize"));
	await opening;
	expect(ready).toBe(true);
});

it("serializes rapid close requests behind the pending expansion", async () => {
	invoke.mockResolvedValueOnce(540).mockResolvedValueOnce(160);
	const { resizeHudPopover } = await import("./hudWindow");
	const opening = resizeHudPopover(true);
	const closing = resizeHudPopover(false);
	await vi.advanceTimersByTimeAsync(0);
	expect(invoke).toHaveBeenCalledTimes(1);
	viewport.innerHeight = 540;
	viewport.dispatchEvent(new Event("resize"));
	await opening;
	await vi.advanceTimersByTimeAsync(0);
	expect(invoke).toHaveBeenLastCalledWith("resize_hud_popover", { open: false });
	viewport.innerHeight = 160;
	viewport.dispatchEvent(new Event("resize"));
	await closing;
});
