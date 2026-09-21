/**
 * Local media is exposed through a loopback HTTP server on Linux because
 * WebKitGTK needs byte-range responses. That makes it cross-origin from the
 * Tauri webview, so the video element must opt in before its source loads if
 * Pixi/WebGL is going to upload its frames as a texture.
 */
export function requiresAnonymousMediaCors(source: string, origin?: string): boolean {
	if (!/^https?:\/\//i.test(source)) return false;

	try {
		const mediaOrigin = new URL(source).origin;
		const documentOrigin = origin ?? globalThis.location?.origin;
		return !documentOrigin || mediaOrigin !== documentOrigin;
	} catch {
		return false;
	}
}

/**
 * WebGL reports a tainted video texture inconsistently across WebKitGTK
 * versions. Canvas readback gives us a deterministic capability check before
 * hiding the native video in favour of the Pixi texture.
 */
export function canReadVideoFrame(video: HTMLVideoElement): boolean {
	try {
		const canvas = document.createElement("canvas");
		canvas.width = 1;
		canvas.height = 1;
		const context = canvas.getContext("2d", { willReadFrequently: true });
		if (!context) return false;
		context.drawImage(video, 0, 0, 1, 1);
		context.getImageData(0, 0, 1, 1);
		return true;
	} catch {
		return false;
	}
}
