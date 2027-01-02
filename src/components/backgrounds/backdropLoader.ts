import { decodeBackdrop } from "./backdropDecoder";

/** What is in front: the canvas with the decoded image, or a plain image. */
export type BackdropFront = { kind: "canvas" } | { kind: "image"; url: string };

/**
 * Shows one background at a time. The thumbnail appears right away; without one, the previous
 * background stays until the new one is ready. Only the last one requested is ever shown.
 */
export function createBackdropLoader({
	maxEdge,
	paint,
	onFront,
}: {
	maxEdge: number;
	/** Copies the bitmap; returns false when it cannot. */
	paint: (bitmap: ImageBitmap) => boolean;
	onFront: (front: BackdropFront) => void;
}) {
	let current: AbortController | null = null;
	const cancel = () => current?.abort();
	return {
		show(url: string, thumbnail: string | null) {
			cancel();
			current = new AbortController();
			if (thumbnail) onFront({ kind: "image", url: thumbnail });
			decodeBackdrop(url, maxEdge, current.signal, (bitmap) => {
				onFront(bitmap && paint(bitmap) ? { kind: "canvas" } : { kind: "image", url });
			});
		},
		cancel,
	};
}
