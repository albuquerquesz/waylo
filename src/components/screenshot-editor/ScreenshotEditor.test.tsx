// @vitest-environment happy-dom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { type ScreenshotAnnotation, type ScreenshotDocument, tauriApi } from "@/lib/tauriApi";
import { migrateRemovedWallpaper } from "@/lib/wallpapers";
import ScreenshotEditor from "./ScreenshotEditor";
import type { ScreenshotStylePanel } from "./ScreenshotStylePanel";

const REMOVED = "/wallpapers/wallpaper10.jpg";
const mocks = vi.hoisted(() => ({
	panel: undefined as unknown as ComponentProps<typeof ScreenshotStylePanel>,
	close: undefined as unknown as () => Promise<boolean>,
	drawExport: vi.fn(),
}));
vi.mock("@/lib/windowClose", () => ({
	onWindowCloseRequested: (mayClose: typeof mocks.close) => {
		mocks.close = mayClose;
		return () => undefined;
	},
}));
vi.mock("./screenshotCanvas", async (original) => ({
	...(await original<typeof import("./screenshotCanvas")>()),
	drawScreenshotPreview: () => undefined,
	drawScreenshotExport: mocks.drawExport,
}));
vi.mock("./screenshotBackgrounds", async (original) => ({
	...(await original<typeof import("./screenshotBackgrounds")>()),
	loadScreenshotBackgroundImage: async () => new Image(),
}));
vi.mock("@/lib/tauriApi", () => ({
	tauriApi: {
		loadScreenshotDocument: vi.fn(),
		getLocalMediaUrl: async () => ({ url: "http://localhost/a.png" }),
		saveScreenshotDocument: vi.fn(),
		exportScreenshotPng: vi.fn(),
		copyScreenshotPng: vi.fn(),
		replaceCopiedScreenshotPng: vi.fn(),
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
const exportPng = vi.mocked(tauriApi.exportScreenshotPng);
const copyPng = vi.mocked(tauriApi.copyScreenshotPng);
const replaceCopy = vi.mocked(tauriApi.replaceCopiedScreenshotPng);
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

const annotate = (annotations: ScreenshotAnnotation[]) =>
	act(() =>
		mocks.panel.dispatch({
			type: "commit",
			update: (current) => ({ ...current, annotations }),
		}),
	);
const area = (id: string, type: ScreenshotAnnotation["type"] = "blur"): ScreenshotAnnotation => ({
	id,
	type,
	x: 1,
	y: 1,
	width: 4,
	height: 4,
	color: "#000000",
});
const alert = () => host.querySelector("[role=alert]")?.textContent;
const press = (label: string) =>
	act(async () => {
		[...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)?.click();
		await vi.advanceTimersByTimeAsync(10);
	});
const diskFull = {
	code: "storage_failed",
	message: "The recording could not be saved safely.",
	retryable: true,
	details: { reason: "disk_full" },
};

beforeEach(async () => {
	vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(10);
	vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(10);
	vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) =>
		done(new Blob(["png"])),
	);
	mocks.drawExport.mockClear();
	exportPng.mockReset().mockResolvedValue("");
	copyPng.mockReset().mockResolvedValue(undefined);
	replaceCopy.mockReset().mockResolvedValue("replaced");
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
	vi.restoreAllMocks();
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

it.each([
	["disk_full", "backup_failed", "Free up disk space"],
	["disk_full", "storage_failed", "Free up disk space"],
	["permission_denied", "storage_failed", "not allowed to write"],
	["permission_denied", "backup_failed", "not allowed to write"],
])("warns about %s (%s) until a save works", async (reason, code, advice) => {
	save.mockRejectedValueOnce({ ...diskFull, code, details: { reason } });
	setPadding(60);
	await wait();
	expect(alert()).toContain("were not saved");
	expect(alert()).toContain(advice);
	if (reason !== "disk_full") expect(alert()).not.toContain("disk space");
	expect(host.textContent).not.toContain("recording");
	setPadding(61);
	await wait();
	expect(save).toHaveBeenCalledTimes(2);
	expect(alert()).toBeUndefined();
});

it("updates the edited file and the clipboard copy when something is covered", async () => {
	annotate([area("arrow", "arrow")]);
	await wait();
	expect(exportPng).not.toHaveBeenCalled();
	expect(replaceCopy).not.toHaveBeenCalled();
	expect(host.textContent).not.toContain("The original capture");

	annotate([area("arrow", "arrow"), area("a")]);
	expect(host.querySelector("footer")?.textContent).toContain("The original capture");
	await wait();
	expect(mocks.drawExport.mock.lastCall?.[2].annotations).toEqual([
		area("arrow", "arrow"),
		area("a"),
	]);
	expect(exportPng.mock.calls).toEqual([[expect.any(Uint8Array), "/captures/a-edited.png"]]);
	expect(replaceCopy.mock.calls).toEqual([[expect.any(Uint8Array), "/captures/a.png"]]);
	expect(copyPng).not.toHaveBeenCalled();

	// Other edits keep what is covered, so they wait for Save. Moving the cover does not.
	setPadding(60);
	await wait();
	expect(exportPng).toHaveBeenCalledTimes(1);
	annotate([{ ...area("a"), x: 3 }]);
	await wait();
	expect(exportPng).toHaveBeenCalledTimes(2);
	expect(replaceCopy).toHaveBeenCalledTimes(2);
});

it("covers the last edit when another arrives during the update", async () => {
	let finish = (_path: string) => {};
	exportPng.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			}),
	);
	annotate([area("a")]);
	await wait();
	annotate([area("a"), area("b")]);
	await wait();
	expect(exportPng).toHaveBeenCalledTimes(1);
	await act(async () => finish(""));
	await wait();
	expect(exportPng).toHaveBeenCalledTimes(2);
	expect(mocks.drawExport.mock.lastCall?.[2].annotations).toHaveLength(2);
});

it("warns while the edited file still shows what was covered", async () => {
	exportPng.mockRejectedValueOnce(diskFull);
	annotate([area("a")]);
	await wait();
	expect(alert()).toContain("may still show what you covered");
	expect(alert()).toContain("Free up disk space");
	// The clipboard does not wait for the file.
	expect(replaceCopy).toHaveBeenCalledTimes(1);
	setPadding(60);
	await wait();
	expect(exportPng).toHaveBeenCalledTimes(2);
	expect(alert()).toBeUndefined();
});

it.each(["failed", "rejects"])("warns when the clipboard copy %s, until Copy", async (how) => {
	if (how === "failed") replaceCopy.mockResolvedValueOnce("failed");
	else replaceCopy.mockRejectedValueOnce(new Error("gone"));
	annotate([area("a")]);
	await wait();
	expect(alert()).toContain("clipboard may still hold");
	await press("Copy");
	expect(copyPng.mock.calls).toEqual([[expect.any(Uint8Array), "/captures/a.png"]]);
	expect(alert()).toBeUndefined();
	expect(host.querySelector("footer")?.textContent).toContain("Copied");
});

it("says nothing when the person copied something else", async () => {
	replaceCopy.mockResolvedValueOnce("not_ours");
	annotate([area("a")]);
	await wait();
	expect(alert()).toBeUndefined();
});

it("covers both copies before the window closes, and stays open once if it cannot", async () => {
	expect(await mocks.close()).toBe(true);
	expect(exportPng).not.toHaveBeenCalled();

	annotate([area("a")]);
	await act(async () => expect(await mocks.close()).toBe(true));
	expect(save).toHaveBeenCalledTimes(1);
	expect(exportPng).toHaveBeenCalledTimes(1);
	expect(replaceCopy).toHaveBeenCalledTimes(1);

	exportPng.mockRejectedValue(diskFull);
	annotate([area("a"), area("b")]);
	await act(async () => expect(await mocks.close()).toBe(false));
	expect(alert()).toContain("may still show what you covered");
	// What is covered after the warning is tried again.
	annotate([area("a"), area("b"), area("c")]);
	await act(async () => expect(await mocks.close()).toBe(false));
	await act(async () => expect(await mocks.close()).toBe(true));
});

it("covers again on a later close after an earlier one failed and was solved", async () => {
	exportPng.mockRejectedValueOnce(diskFull);
	annotate([area("a")]);
	await act(async () => expect(await mocks.close()).toBe(false));
	await press("Save");
	expect(alert()).toBeUndefined();
	annotate([area("a"), area("b")]);
	const before = exportPng.mock.calls.length;
	await act(async () => expect(await mocks.close()).toBe(true));
	expect(exportPng).toHaveBeenCalledTimes(before + 1);
});

it("waits for the clipboard when the edited file is ready first", async () => {
	let finish = (_result: "failed") => {};
	replaceCopy.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			}),
	);
	annotate([area("a")]);
	await wait();
	expect(exportPng).toHaveBeenCalledTimes(1);
	let closed: boolean | undefined;
	await act(async () => {
		void mocks.close().then((value) => {
			closed = value;
		});
		await vi.advanceTimersByTimeAsync(10);
	});
	expect(closed).toBeUndefined();
	await act(async () => finish("failed"));
	expect(alert()).toContain("clipboard may still hold");
	expect(closed).toBe(false);
});

it("covers what comes back with undo after an earlier close failed and was solved", async () => {
	exportPng.mockRejectedValueOnce(diskFull);
	annotate([area("a")]);
	await act(async () => expect(await mocks.close()).toBe(false));
	annotate([]);
	await press("Save");
	act(() => mocks.panel.dispatch({ type: "undo" }));
	const before = exportPng.mock.calls.length;
	await act(async () => expect(await mocks.close()).toBe(true));
	expect(exportPng).toHaveBeenCalledTimes(before + 1);
});

/** Starts closing and returns where the answer shows up. */
const startClosing = async () => {
	const answer: { closed?: boolean } = {};
	await act(async () => {
		void mocks.close().then((value) => {
			answer.closed = value;
		});
		await vi.advanceTimersByTimeAsync(10);
	});
	return answer;
};

it("says it is finishing, and covers what was added meanwhile, before closing", async () => {
	let finish = (_path: string) => {};
	exportPng.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			}),
	);
	annotate([area("a")]);
	const answer = await startClosing();
	expect(host.querySelector("[role=status]")?.textContent).toContain("before closing");
	annotate([area("a"), area("b")]);
	await act(async () => finish(""));
	expect(answer.closed).toBe(true);
	expect(mocks.drawExport.mock.lastCall?.[2].annotations).toHaveLength(2);
	expect(save.mock.lastCall?.[1].annotations).toHaveLength(2);
	expect(host.querySelector("[role=status]")).toBeNull();
});

it("gives up waiting for a write that never ends, with a warning", async () => {
	exportPng.mockImplementationOnce(() => new Promise(() => undefined));
	annotate([area("a")]);
	const answer = await startClosing();
	await act(() => vi.advanceTimersByTimeAsync(14_000));
	expect(answer.closed).toBeUndefined();
	await act(() => vi.advanceTimersByTimeAsync(1_500));
	expect(answer.closed).toBe(false);
	expect(alert()).toContain("may still show what you covered");
	expect(alert()).toContain("clipboard may still hold");
	await act(async () => expect(await mocks.close()).toBe(true));
});

it("stays open once, with a warning, when the edits cannot be saved on closing", async () => {
	save.mockRejectedValueOnce(diskFull);
	annotate([area("a")]);
	await act(async () => expect(await mocks.close()).toBe(false));
	expect(alert()).toContain("were not saved");
	expect(exportPng).toHaveBeenCalledTimes(1);
});

it("copies only after the update in progress", async () => {
	let finish = (_path: string) => {};
	exportPng.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			}),
	);
	annotate([area("a")]);
	await wait();
	await press("Copy");
	expect(copyPng).not.toHaveBeenCalled();
	await act(async () => finish(""));
	expect(copyPng).toHaveBeenCalledTimes(1);
});

it("waits for the stroke being drawn before the heavy update", async () => {
	annotate([area("a")]);
	act(() => host.querySelector<HTMLButtonElement>("button[aria-label=Pen]")?.click());
	const canvas = host.querySelector<HTMLCanvasElement>("canvas[aria-label]");
	if (!canvas) throw new Error("no canvas");
	canvas.setPointerCapture = () => undefined;
	const pointer = (type: string) =>
		act(() => {
			canvas.dispatchEvent(
				new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1 }),
			);
		});
	pointer("pointerdown");
	await wait();
	expect(exportPng).not.toHaveBeenCalled();
	pointer("pointercancel");
	await wait();
	expect(exportPng).toHaveBeenCalledTimes(1);
});

it("describes a failed copy without mentioning a recording", async () => {
	copyPng.mockRejectedValueOnce({ ...diskFull, details: {} });
	await press("Copy");
	expect(host.querySelector("footer")?.textContent).toContain("Could not copy the image");
	expect(host.textContent).not.toContain("recording");
});
