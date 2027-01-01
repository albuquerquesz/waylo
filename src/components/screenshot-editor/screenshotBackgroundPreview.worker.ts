export type BackgroundPreviewRequest = { id: number; url: string; maxEdge: number };
export type BackgroundPreviewResponse = { id: number; bitmap?: ImageBitmap };

async function decodePreview(url: string, maxEdge: number): Promise<ImageBitmap> {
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

// One full-size image at a time keeps the memory peak low; the latest choice goes first.
const queue: BackgroundPreviewRequest[] = [];
let decoding = false;

self.onmessage = async ({ data }: MessageEvent<BackgroundPreviewRequest>) => {
	queue.push(data);
	if (decoding) return;
	decoding = true;
	for (let request = queue.pop(); request; request = queue.pop()) {
		const { id, url, maxEdge } = request;
		let response: BackgroundPreviewResponse = { id };
		try {
			response = { id, bitmap: await decodePreview(url, maxEdge) };
		} catch {
			// The editor falls back to loading the original on the main thread.
		}
		self.postMessage(response, { transfer: response.bitmap ? [response.bitmap] : [] });
	}
	decoding = false;
};
