import { convertFileSrc } from "@tauri-apps/api/core";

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
