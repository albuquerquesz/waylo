// @vitest-environment happy-dom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { type ScreenshotDocument, tauriApi } from "@/lib/tauriApi";
import { migrateRemovedWallpaper } from "@/lib/wallpapers";
import ScreenshotEditor from "./ScreenshotEditor";
import type { ScreenshotStylePanel } from "./ScreenshotStylePanel";

const REMOVED = "/wallpapers/wallpaper10.jpg";
const mocks = vi.hoisted(() => ({
	panel: undefined as unknown as ComponentProps<typeof ScreenshotStylePanel>,
}));
vi.mock("@/lib/tauriApi", () => ({
	tauriApi: {
		loadScreenshotDocument: vi.fn(),
		getLocalMediaUrl: async () => ({ url: "http://localhost/a.png" }),
		saveScreenshotDocument: vi.fn(),
	},
}));
vi.mock("./ScreenshotBackdrop", () => ({ ScreenshotBackdrop: () => null }));
vi.mock("./ScreenshotStylePanel", () => ({
	ScreenshotStylePanel: (props: typeof mocks.panel) => {
		mocks.panel = props;
		return null;
	},
}));

const saved: ScreenshotDocument = {
	version: 1,
	source: { path: "/captures/a.png", width: 10, height: 10 },
	frame: { padding: 48, radius: 18, shadow: 24, background: { kind: "image", src: REMOVED } },
	annotations: [],
};
const save = vi.mocked(tauriApi.saveScreenshotDocument);
let root: Root;
let host: HTMLDivElement;

/** Longer than the autosave delay. */
const wait = () => act(() => vi.advanceTimersByTimeAsync(2000));
const setPadding = (padding: number) =>
	act(() =>
		mocks.panel.dispatch({
			type: "commit",
			update: (current) => ({ ...current, frame: { ...current.frame, padding } }),
		}),
	);

beforeEach(async () => {
	vi.useFakeTimers();
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	window.history.replaceState(null, "", "?imagePath=/captures/a.png");
	vi.mocked(tauriApi.loadScreenshotDocument).mockResolvedValue(saved);
	save.mockReset().mockResolvedValue(undefined);
	host = document.body.appendChild(document.createElement("div"));
	root = createRoot(host);
	await act(async () =>
		root.render(
			<I18nProvider>
				<ScreenshotEditor />
			</I18nProvider>,
		),
	);
	act(() => {
		host.querySelector("img")?.dispatchEvent(new Event("load"));
	});
});
afterEach(() => {
	act(() => root.unmount());
	host.remove();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it("opens a capture with a removed wallpaper on its replacement, without saving it", async () => {
	const background = { kind: "image", src: migrateRemovedWallpaper(REMOVED) };
	expect(background.src).not.toBe(REMOVED);
	expect(mocks.panel.frame.background).toEqual(background);
	await wait();
	expect(save).not.toHaveBeenCalled();

	setPadding(60);
	await wait();
	expect(save.mock.calls).toEqual([
		[
			"/captures/a.waylo.json",
			{ ...saved, frame: { ...saved.frame, padding: 60, background } },
		],
	]);
});

it("warns while the original cannot be backed up, until a save works", async () => {
	const alert = () => host.querySelector("[role=alert]")?.textContent;
	save.mockRejectedValueOnce({ code: "backup_failed", message: "No copy.", retryable: true });
	setPadding(60);
	await wait();
	expect(alert()).toContain("were not saved");
	setPadding(61);
	await wait();
	expect(save).toHaveBeenCalledTimes(2);
	expect(alert()).toBeUndefined();
});

it("describes other save errors in words", async () => {
	save.mockRejectedValueOnce({ code: "storage_failed", message: "Disk error.", retryable: true });
	setPadding(60);
	await wait();
	expect(host.querySelector("footer")?.textContent).toContain("Disk error.");
});
