import { convertFileSrc } from "@tauri-apps/api/core";
import type {
	BackgroundPreviewRequest,
	BackgroundPreviewResponse,
} from "./screenshotBackgroundPreview.worker";
import PreviewWorker from "./screenshotBackgroundPreview.worker?worker";

export type ScreenshotBackgroundSource = HTMLImageElement | ImageBitmap;

// Decoded wallpapers can weigh 100+ MB each; keep only the recently used ones.
const MAX_CACHED_IMAGES = 3;
/** Long edge of the bitmaps drawn while editing. Exports always use the original. */
const PREVIEW_MAX_EDGE = 2560;
const images = new Map<string, HTMLImageElement>();
const pending = new Map<string, Promise<HTMLImageElement>>();
const previews = new Map<string, ScreenshotBackgroundSource>();
const pendingPreviews = new Map<string, Promise<ScreenshotBackgroundSource>>();

function remember<T extends ScreenshotBackgroundSource>(
	cache: Map<string, T>,
	src: string,
	image: T,
) {
	cache.delete(src);
	cache.set(src, image);
	while (cache.size > MAX_CACHED_IMAGES) {
		const oldest = cache.keys().next().value as string;
		const evicted = cache.get(oldest);
		cache.delete(oldest);
		if (evicted && "close" in evicted) evicted.close();
	}
}

let worker: Worker | null = null;
let nextRequestId = 0;
const requests = new Map<number, (bitmap: ImageBitmap | null) => void>();

function stopPreviewWorker() {
	worker?.terminate();
	worker = null;
}

function previewWorker(): Worker {
	if (worker) return worker;
	worker = new PreviewWorker();
	worker.onmessage = ({ data }: MessageEvent<BackgroundPreviewResponse>) => {
		requests.get(data.id)?.(data.bitmap ?? null);
		requests.delete(data.id);
		// Ending an idle worker frees the full-size images it decoded right away.
		if (requests.size === 0) stopPreviewWorker();
	};
	worker.onerror = () => {
		for (const settle of requests.values()) settle(null);
		requests.clear();
		stopPreviewWorker();
	};
	return worker;
}

/** Decodes and downscales off the main thread. Resolves to null when that is not possible. */
function decodePreview(loadUrl: string): Promise<ImageBitmap | null> {
	return new Promise((resolve) => {
		try {
			const id = nextRequestId++;
			const request: BackgroundPreviewRequest = {
				id,
				url: new URL(loadUrl, globalThis.location?.href).href,
				maxEdge: PREVIEW_MAX_EDGE,
			};
			const target = previewWorker();
			requests.set(id, resolve);
			target.postMessage(request);
		} catch {
			resolve(null);
		}
	});
}

export function getScreenshotBackgroundPreview(
	src: string,
): ScreenshotBackgroundSource | undefined {
	const preview = previews.get(src);
	if (preview) remember(previews, src, preview);
	return preview;
}

export function loadScreenshotBackgroundPreview(
	src: string,
	loadUrl = src,
): Promise<ScreenshotBackgroundSource> {
	const cached = previews.get(src);
	if (cached) return Promise.resolve(cached);
	const loading = pendingPreviews.get(src);
	if (loading) return loading;
	const promise = decodePreview(loadUrl)
		.then<ScreenshotBackgroundSource>(
			(bitmap) => bitmap ?? loadScreenshotBackgroundImage(src, loadUrl),
		)
		.then((preview) => {
			remember(previews, src, preview);
			return preview;
		})
		.finally(() => pendingPreviews.delete(src));
	pendingPreviews.set(src, promise);
	return promise;
}

/** Originals are only needed while exporting; drop them so they do not pile up. */
export function releaseScreenshotBackgroundImages() {
	images.clear();
}

export function getScreenshotBackgroundImage(src: string) {
	const image = images.get(src);
	if (image) remember(images, src, image);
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
					remember(images, src, image);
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
