import { convertFileSrc } from "@tauri-apps/api/core";

// Decoded wallpapers can weigh 100+ MB each; keep only the recently used ones.
const MAX_CACHED_IMAGES = 3;
const images = new Map<string, HTMLImageElement>();
const pending = new Map<string, Promise<HTMLImageElement>>();

function remember(src: string, image: HTMLImageElement) {
	images.delete(src);
	images.set(src, image);
	while (images.size > MAX_CACHED_IMAGES) {
		const oldest = images.keys().next().value as string;
		images.delete(oldest);
	}
}

export function getScreenshotBackgroundImage(src: string) {
	const image = images.get(src);
	if (image) remember(src, image);
	return image;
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

export function loadScreenshotBackgroundImage(
	src: string,
	loadUrl = src,
): Promise<HTMLImageElement> {
	const cached = images.get(src);
	if (cached) return Promise.resolve(cached);
	const loading = pending.get(src);
	if (loading) return loading;
	const promise = new Promise<HTMLImageElement>((resolve, reject) => {
		const image = new Image();
		image.onload = () => {
			// Decode off the main thread so the first drawImage does not stall the editor.
			const decoded = typeof image.decode === "function" ? image.decode() : Promise.resolve();
			void decoded
				.catch(() => undefined)
				.then(() => {
					pending.delete(src);
					remember(src, image);
					resolve(image);
				});
		};
		image.onerror = () => {
			pending.delete(src);
			reject(new Error("Failed to load screenshot background"));
		};
		image.src = loadUrl;
	});
	pending.set(src, promise);
	return promise;
}
