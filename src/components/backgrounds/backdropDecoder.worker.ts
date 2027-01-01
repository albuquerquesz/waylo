export type BackdropRequest = { url: string; maxEdge: number };
/** The downscaled bitmap, or null when the worker could not decode the image. */
export type BackdropResponse = ImageBitmap | null;

async function decode({ url, maxEdge }: BackdropRequest): Promise<ImageBitmap> {
	const response = await fetch(url);
	if (!response.ok) throw new Error(`Background request failed: ${response.status}`);
	const bitmap = await createImageBitmap(await response.blob());
	const scale = maxEdge / Math.max(bitmap.width, bitmap.height);
	if (scale >= 1) return bitmap;
	const canvas = new OffscreenCanvas(
		Math.round(bitmap.width * scale),
		Math.round(bitmap.height * scale),
	);
	const context = canvas.getContext("2d");
	if (!context) return bitmap;
	context.imageSmoothingQuality = "high";
	context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	bitmap.close();
	return canvas.transferToImageBitmap();
}

self.onmessage = async ({ data }: MessageEvent<BackdropRequest>) => {
	const bitmap: BackdropResponse = await decode(data).catch(() => null);
	self.postMessage(bitmap, { transfer: bitmap ? [bitmap] : [] });
};
