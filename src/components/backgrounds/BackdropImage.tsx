import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getWallpaperThumbnailPath } from "@/lib/wallpapers";
import { BackdropBlur } from "./BackdropBlur";
import { type BackdropFront, createBackdropLoader } from "./backdropLoader";
import { paintBackdrop } from "./backdropPainting";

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
	base,
	blur = 0,
	onError,
}: {
	url: string;
	maxEdge?: number;
	/** Color under images with transparent parts. */
	base?: string;
	/** In CSS pixels. */
	blur?: number;
	onError?: () => void;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const imageRef = useRef<HTMLImageElement>(null);
	const [front, setFront] = useState<BackdropFront | null>(null);
	const [image, setImage] = useState<{ url: string; loaded: boolean } | null>(null);
	const [blurReady, setBlurReady] = useState(false);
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
				paintBackdrop(context, bitmap, base);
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
	const blurred = blur > 0;
	// The full image comes right after its thumbnail, which is not worth blurring.
	const plainImage = front?.kind === "image" && front.url === url && image?.url === url;
	const failed = plainImage && !image.loaded;
	// The sharp picture stays until the blurred one can take its place.
	const sharpHidden = blurred && (blurReady || failed);
	return (
		<>
			{front?.kind === "image" && (
				<img
					ref={imageRef}
					src={front.url}
					alt=""
					draggable={false}
					className={layer}
					style={{ background: base, visibility: sharpHidden ? "hidden" : undefined }}
					onLoad={() => setImage({ url: front.url, loaded: true })}
					onError={() => {
						setImage({ url: front.url, loaded: false });
						if (front.url === url) onError?.();
					}}
				/>
			)}
			<canvas
				ref={canvasRef}
				aria-hidden="true"
				className={layer}
				style={{
					visibility: front?.kind === "canvas" && !sharpHidden ? "visible" : "hidden",
				}}
			/>
			{blurred && (
				<BackdropBlur
					getSource={() => {
						if (front?.kind === "canvas") return canvasRef.current;
						return plainImage ? imageRef.current : null;
					}}
					revision={plainImage ? image : front}
					failed={failed}
					blur={blur}
					onReadyChange={setBlurReady}
					className={layer}
				/>
			)}
		</>
	);
}
