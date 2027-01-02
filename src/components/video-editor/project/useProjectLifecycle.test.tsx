import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createProjectData } from "../projectPersistence";
import type { AnnotationRegion, ClipRegion } from "../types";
import { useProjectLifecycle } from "./useProjectLifecycle";

const fast: ClipRegion[] = [{ id: "a", startMs: 0, endMs: 2000, speed: 2 }];
const annotation = (type: AnnotationRegion["type"]) =>
	({ id: type, type, startMs: 1000, endMs: 1500, zIndex: 1 }) as AnnotationRegion;
const project = createProjectData("/videos/demo.mp4", {
	clipRegions: fast,
	annotationRegions: [annotation("blur"), annotation("text")],
});

/** Accepts any setter or ref the hook asks for. */
const anything = (known: object) =>
	new Proxy(known, {
		get: (target, key) =>
			key in target
				? target[key as keyof typeof target]
				: Object.assign(vi.fn(), { current: 0 }),
	});

async function open(candidate: unknown) {
	const setAnnotationRegions = vi.fn<(annotations: AnnotationRegion[]) => void>();
	const input = anything({
		project: anything({}),
		appearance: anything({}),
		timeline: anything({ setAnnotationRegions }),
		exportSettings: anything({}),
		refs: anything({}),
		videoPlaybackRef: { current: null },
		currentSourcePath: null,
		buildPersistedEditorState: (editor: unknown) => editor,
	}) as Parameters<typeof useProjectLifecycle>[0];
	let lifecycle: ReturnType<typeof useProjectLifecycle> | undefined;
	const Probe = () => {
		lifecycle = useProjectLifecycle(input);
		return null;
	};
	renderToStaticMarkup(<Probe />);
	expect(await lifecycle?.applyLoadedProject(candidate)).toBe(true);
	return setAnnotationRegions.mock.calls[0][0].map(({ type, startMs, endMs }) => [
		type,
		startMs,
		endMs,
	]);
}

beforeEach(() => {
	vi.stubGlobal("window", {
		wayloAPI: {
			setCurrentVideoPath: vi.fn(),
			getLocalMediaUrl: async () => ({ success: true, url: "http://localhost/demo.mp4" }),
		},
	});
});
afterEach(() => vi.unstubAllGlobals());

it("adjusts the annotations of projects saved by older versions", async () => {
	expect(await open({ ...project, version: 2 })).toEqual([
		["blur", 500, 1500],
		["text", 500, 750],
	]);
});

it("leaves the annotations of current projects alone", async () => {
	expect(await open(project)).toEqual([
		["blur", 1000, 1500],
		["text", 1000, 1500],
	]);
});
