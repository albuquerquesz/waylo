// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { PHOTO_WALLPAPERS, photoPath, texturePath } from "@/lib/wallpapers";
import { BackgroundGallery } from "./BackgroundGallery";

const NASA_CREDIT = "NASA, ESA, CSA, and STScI · CC BY 4.0";
const GRADIENT = "linear-gradient(90deg, #000000, #ffffff)";
const onPreview = vi.fn();
const onPreviewEnd = vi.fn();
let root: Root;
let host: HTMLDivElement;

function Gallery({ initial }: { initial: string }) {
	const [value, setValue] = useState(initial);
	return (
		<BackgroundGallery
			value={value}
			onSelect={setValue}
			onPreview={onPreview}
			onPreviewEnd={onPreviewEnd}
			gradients={[]}
			images={{ values: [], onAdd: () => undefined }}
		/>
	);
}
const open = (value: string) =>
	act(() =>
		root.render(
			<I18nProvider>
				<Gallery initial={value} />
			</I18nProvider>,
		),
	);

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	// Frames never run, so a change can only arrive when the interaction ends.
	vi.stubGlobal("requestAnimationFrame", () => 1);
	vi.stubGlobal("cancelAnimationFrame", () => undefined);
	host = document.body.appendChild(document.createElement("div"));
	root = createRoot(host);
});
afterEach(() => {
	act(() => root.unmount());
	host.remove();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

it("shows the credit below the photo that requires it, and only there", () => {
	open(photoPath("dunes"));
	const tile = host.querySelector(`[data-tile][title*="${NASA_CREDIT}"]`);
	expect(tile?.parentElement?.parentElement?.textContent).toContain(NASA_CREDIT);
	expect(host.textContent?.match(/CC/g)).toHaveLength(1);
});

it("keeps in view every credit required by a license", () => {
	for (const { credit, showCredit } of PHOTO_WALLPAPERS) {
		expect(showCredit).toBe(!credit.endsWith("CC0"));
	}
});

it("moves the focus between tiles with the arrow keys", () => {
	open(texturePath("abyss"));
	const tiles = Array.from(host.querySelectorAll<HTMLElement>("[data-tile]"));
	// Four tiles per row, 50 px apart.
	for (const [index, tile] of tiles.entries()) {
		const [left, top] = [(index % 4) * 50, Math.floor(index / 4) * 50];
		vi.spyOn(tile, "getBoundingClientRect").mockReturnValue(new DOMRect(left, top, 40, 40));
	}
	const press = (key: string) => {
		act(() => {
			document.activeElement?.dispatchEvent(
				new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
			);
		});
		return tiles.indexOf(document.activeElement as HTMLElement);
	};
	act(() => tiles[1].focus());
	expect(["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "End", "Home"].map(press)).toEqual([
		2,
		6,
		5,
		1,
		tiles.length - 1,
		0,
	]);
});

it("delivers the last gradient angle when the slider is released", () => {
	open(GRADIENT);
	const slider = host.querySelector<HTMLInputElement>("input[type=range]");
	if (!slider) throw new Error("the gradient editor should be open");
	act(() => {
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
			slider,
			"135",
		);
		slider.dispatchEvent(new Event("input", { bubbles: true }));
	});
	expect(onPreview).not.toHaveBeenCalled();
	act(() => {
		slider.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
	});
	expect(onPreview.mock.calls).toEqual([[expect.stringContaining("135deg")]]);
	expect(onPreviewEnd.mock.invocationCallOrder[0]).toBeGreaterThan(
		onPreview.mock.invocationCallOrder[0],
	);
});
