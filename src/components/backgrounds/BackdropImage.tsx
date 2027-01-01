import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getWallpaperThumbnailPath } from "@/lib/wallpapers";
import { type BackdropFront, createBackdropLoader } from "./backdropLoader";

/** Long edge of the bitmaps shown while editing. Exports always use the original file. */
const PREVIEW_MAX_EDGE = 2560;
/** Long edge of the tiles made from files the user added. */
export const TILE_MAX_EDGE = 320;

/** Bundled wallpapers keep their `/wallpapers/` path when they are resolved to a URL. */
function thumbnailForUrl(url: string): string | null {
	if (url.startsWith("data:")) return null;
	return getWallpaperThumbnailPath(new URL(url, window.location.href).pathname);
}

/**
 * Covers its positioned parent with an image without blocking the editor: a downscaled copy is
 * decoded in a worker and only the current one is kept in memory.
 */
export function BackdropImage({
	url,
	maxEdge = PREVIEW_MAX_EDGE,
	onError,
}: {
	url: string;
	maxEdge?: number;
	onError?: () => void;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const [front, setFront] = useState<BackdropFront | null>(null);
	const [loader] = useState(() =>
		createBackdropLoader({
			maxEdge,
			onFront: setFront,
			paint: (bitmap) => {
				const canvas = canvasRef.current;
				const context = canvas?.getContext("2d");
				if (!canvas || !context) return false;
				canvas.width = bitmap.width;
				canvas.height = bitmap.height;
				context.drawImage(bitmap, 0, 0);
				return true;
			},
		}),
	);

	useLayoutEffect(() => {
		loader.show(url, thumbnailForUrl(url));
		return loader.cancel;
	}, [loader, url]);

	useEffect(() => {
		const canvas = canvasRef.current;
		return () => {
			// WebKit keeps the pixels of a detached canvas until the next garbage collection.
			if (canvas) canvas.width = canvas.height = 0;
		};
	}, []);

	const layer = "pointer-events-none absolute inset-0 h-full w-full select-none object-cover";
	return (
		<>
			{front?.kind === "image" && (
				<img
					src={front.url}
					alt=""
					draggable={false}
					className={layer}
					onError={front.url === url ? onError : undefined}
				/>
			)}
			<canvas
				ref={canvasRef}
				aria-hidden="true"
				className={layer}
				style={{ visibility: front?.kind === "canvas" ? "visible" : "hidden" }}
			/>
		</>
	);
}
