import { convertFileSrc } from "@tauri-apps/api/core";

const images = new Map<string, HTMLImageElement>();
const pending = new Map<string, Promise<HTMLImageElement>>();

export function getScreenshotBackgroundImage(src: string) {
	return images.get(src);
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
			pending.delete(src);
			images.set(src, image);
			resolve(image);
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
