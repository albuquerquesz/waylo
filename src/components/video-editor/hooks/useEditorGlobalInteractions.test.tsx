// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_SHORTCUTS } from "@/lib/shortcuts";
import { useEditorGlobalInteractions } from "./useEditorGlobalInteractions";

const startPlayback = vi.fn();
let root: Root;
let host: HTMLDivElement;

function Editor() {
	useEditorGlobalInteractions({
		timeline: {} as Parameters<typeof useEditorGlobalInteractions>[0]["timeline"],
		videoPlaybackRef: { current: { video: { paused: true } } } as Parameters<
			typeof useEditorGlobalInteractions
		>[0]["videoPlaybackRef"],
		shortcuts: DEFAULT_SHORTCUTS,
		isMac: false,
		handleUndo: () => undefined,
		handleRedo: () => undefined,
		startPlayback,
	});
	return (
		<>
			<button type="button" data-tile="">
				Tile
			</button>
			<button type="button">Other</button>
		</>
	);
}

/** Presses space on a button; the DOM of the tests does not know `:focus-visible`. */
function pressSpace(index: number, focusVisible: boolean) {
	const button = host.querySelectorAll("button")[index];
	const matches = button.matches.bind(button);
	button.matches = (selector: string) =>
		matches(selector.replace(":focus-visible", "")) &&
		(focusVisible || !selector.includes(":focus-visible"));
	const event = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
	button.dispatchEvent(event);
	return event.defaultPrevented;
}

beforeEach(() => {
	startPlayback.mockClear();
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	host = document.body.appendChild(document.createElement("div"));
	root = createRoot(host);
	act(() => root.render(<Editor />));
});
afterEach(() => {
	act(() => root.unmount());
	host.remove();
	vi.unstubAllGlobals();
});

it("leaves space to the background reached with the keyboard", () => {
	expect(pressSpace(0, true)).toBe(false);
	expect(startPlayback).not.toHaveBeenCalled();
});

it.each([
	["a background picked with the mouse", 0, false],
	["any other button", 1, true],
])("plays the video with space on %s", (_name, index, focusVisible) => {
	expect(pressSpace(index, focusVisible)).toBe(true);
	expect(startPlayback).toHaveBeenCalledOnce();
});
