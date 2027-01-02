import { convertFileSrc } from "@tauri-apps/api/core";
import type { ScreenshotDocument } from "../../lib/tauriApi";
import { migrateRemovedWallpaper } from "../../lib/wallpapers";
import { gradientToCss, parseGradient } from "../backgrounds/gradients";

export type ScreenshotBackground = ScreenshotDocument["frame"]["background"];

/** The background as the single value used by the gallery. */
export function backgroundToValue(background: ScreenshotBackground): string {
	if (background.kind === "solid") return background.color;
	return background.kind === "gradient" ? gradientToCss(background) : background.src;
}

export function backgroundFromValue(value: string): ScreenshotBackground {
	if (value.startsWith("#")) return { kind: "solid", color: value };
	const gradient = parseGradient(value);
	return gradient ? { kind: "gradient", ...gradient } : { kind: "image", src: value };
}

export function withBackground(value: string) {
	return (document: ScreenshotDocument): ScreenshotDocument => ({
		...document,
		frame: { ...document.frame, background: backgroundFromValue(value) },
	});
}

/** Points captures saved with a wallpaper that is no longer bundled to its replacement. */
export function migrateScreenshotBackground(document: ScreenshotDocument): ScreenshotDocument {
	const { background } = document.frame;
	if (background.kind !== "image") return document;
	const src = migrateRemovedWallpaper(background.src);
	return src === background.src ? document : withBackground(src)(document);
}

export function screenshotBackgroundLoadUrl(src: string, imagePath: string): string {
	if (!src.startsWith("local:")) return src;
	const relative = src.slice("local:".length);
	const separator = imagePath.lastIndexOf("/");
	if (separator < 0 || relative.startsWith("/") || relative.split("/").includes("..")) {
		throw new Error("Invalid local screenshot background path");
	}
	return convertFileSrc(`${imagePath.slice(0, separator + 1)}${relative}`, "asset");
}

/** Loads the original for an export; nothing keeps it in memory afterwards. */
export async function loadScreenshotBackgroundImage(url: string): Promise<HTMLImageElement> {
	const image = new Image();
	// The pixels are read back from the export canvas.
	image.crossOrigin = "anonymous";
	await new Promise<void>((resolve, reject) => {
		image.onload = () => resolve();
		image.onerror = () => reject(new Error("Failed to load screenshot background"));
		image.src = url;
	});
	// Decode off the main thread so drawImage does not stall the editor.
	await image.decode?.().catch(() => undefined);
	return image;
}
