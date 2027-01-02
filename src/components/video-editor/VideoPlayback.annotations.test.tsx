// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { COVER_COLOR } from "@/lib/obscureArea";
import { PLAYING_COVER_LEAD_MS } from "./AnnotationLayer";
import { type AnnotationRegion, DEFAULT_ANNOTATION_STYLE, type ZoomRegion } from "./types";
import VideoPlayback from "./VideoPlayback";

// The app's own preview does not use Pixi.
vi.mock("pixi.js", () => ({}));
vi.mock("pixi-filters/motion-blur", () => ({}));
vi.mock("pixi-filters/zoom-blur", () => ({}));
vi.mock("@/lib/pixiApplicationLifecycle", () => ({}));
vi.mock("./videoPlayback/cursorRenderer", () => ({
	DEFAULT_CURSOR_CONFIG: {},
	preloadCursorAssets: () => new Promise(() => undefined),
}));
vi.mock("./VideoBackdrop", () => ({ VideoBackdrop: () => null }));
vi.mock("react-rnd", () => ({
	Rnd: ({ children }: { children: ReactNode }) => <div data-annotation>{children}</div>,
}));

const cover: AnnotationRegion = {
	id: "cover",
	type: "blur",
	content: "",
	startMs: 1000,
	endMs: 3000,
	position: { x: 25, y: 50 },
	size: { width: 50, height: 10 },
	style: DEFAULT_ANNOTATION_STYLE,
	zIndex: 1,
};
const zoom: ZoomRegion = {
	id: "zoom",
	startMs: 1000,
	endMs: 3000,
	depth: 4,
	focus: { cx: 0.3, cy: 0.6 },
	mode: "manual",
};
let root: Root;
let host: HTMLDivElement;
let frames: FrameRequestCallback[];

const nextFrame = () =>
	act(() => {
		for (const callback of frames.splice(0)) callback(performance.now());
	});
const render = (props: Partial<Parameters<typeof VideoPlayback>[0]> = {}) =>
	act(() =>
		root.render(
			<VideoPlayback
				videoPath="recording.mp4"
				currentTime={2}
				isPlaying={false}
				aspectRatio="16:9"
				wallpaper="#000000"
				padding={10}
				zoomRegions={[]}
				selectedZoomId={null}
				annotationRegions={[cover]}
				onDurationChange={() => undefined}
				onTimeUpdate={() => undefined}
				onPlayStateChange={() => undefined}
				onError={() => undefined}
				onSelectZoom={() => undefined}
				onZoomFocusChange={() => undefined}
				{...props}
			/>,
		),
	);
const video = () => host.querySelector("video") as HTMLVideoElement;
const showVideo = () => {
	act(() => video().dispatchEvent(new Event("loadedmetadata")));
	nextFrame();
};
const annotation = () => host.querySelector<HTMLElement>("[data-annotation]");
const isCovered = () => annotation()?.innerHTML.includes(COVER_COLOR) ?? false;

beforeEach(() => {
	frames = [];
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
		frames.push(callback),
	);
	vi.stubGlobal("cancelAnimationFrame", () => undefined);
	vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
	vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(562.5);
	// happy-dom has neither of these.
	Object.assign(HTMLVideoElement.prototype, { videoWidth: 1280, videoHeight: 720 });
	Object.assign(HTMLMediaElement, { HAVE_CURRENT_DATA: 2 });
	vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4);
	host = document.createElement("div");
	root = createRoot(host);
});
afterEach(() => {
	act(() => root.unmount());
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it("covers hidden areas in the app's own preview, once there is a video", () => {
	render();
	expect(annotation()).toBeNull();
	showVideo();
	expect(isCovered()).toBe(true);
});

it("covers ahead of time only while playing, and sooner at higher speeds", () => {
	const at = (msBefore: number, isPlaying: boolean) => {
		render({ currentTime: (cover.startMs - msBefore) / 1000, isPlaying });
		return isCovered();
	};
	render();
	showVideo();
	expect(at(PLAYING_COVER_LEAD_MS - 50, false)).toBe(false);
	expect(at(PLAYING_COVER_LEAD_MS - 50, true)).toBe(true);
	expect(at(PLAYING_COVER_LEAD_MS + 50, true)).toBe(false);
	video().playbackRate = 2;
	expect(at(PLAYING_COVER_LEAD_MS + 51, true)).toBe(true);
});

it("moves the covers with the camera, in the same frame as the video", () => {
	/** How much the camera enlarges the video and the covers, and where it puts them. */
	const cameras = () => {
		const { style } = video();
		const frame = video().parentElement as HTMLElement;
		const layer = annotation()?.parentElement?.parentElement as HTMLElement;
		const scale = Number.parseFloat(style.width) / Number.parseFloat(frame.style.width);
		const left = Number.parseFloat(frame.style.left);
		const covers = layer.style.transform.match(/-?[\d.]+(e-\d+)?/g)?.map(Number) ?? [];
		return {
			video: [scale, Number.parseFloat(style.left) + left - left * scale],
			covers: [covers[0], covers[4]],
		};
	};
	const expectTogether = () => {
		const { video, covers } = cameras();
		expect(covers[0]).toBeCloseTo(video[0], 3);
		expect(covers[1]).toBeCloseTo(video[1], 1);
		return covers[0];
	};
	render({ zoomRegions: [zoom] });
	showVideo();
	expect(expectTogether()).toBeGreaterThan(1.5);

	render({ zoomRegions: [zoom], currentTime: 0 });
	render({ zoomRegions: [zoom], currentTime: 0, isPlaying: true });
	render({ zoomRegions: [zoom], currentTime: 1.5, isPlaying: true });
	const scales = Array.from({ length: 4 }, () => {
		nextFrame();
		return expectTogether();
	});
	expect(new Set(scales).size).toBeGreaterThan(1);
});
