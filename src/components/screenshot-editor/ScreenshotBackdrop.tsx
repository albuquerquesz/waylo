import { useEffect, useMemo, useRef } from "react";
import type { ScreenshotDocument } from "../../lib/tauriApi";
import { BackdropImage } from "../backgrounds/BackdropImage";
import { screenshotBackgroundLoadUrl } from "./screenshotBackgrounds";
import { IMAGE_BACKGROUND_BASE } from "./screenshotCanvas";
import { gradientToCss } from "./screenshotGradients";

/** Background layer shown behind the capture while editing; exports paint their own. */
export function ScreenshotBackdrop({
	background,
	imagePath,
	onError,
}: {
	background: ScreenshotDocument["frame"]["background"];
	imagePath: string;
	onError: (error: unknown) => void;
}) {
	const src = background.kind === "image" ? background.src : null;
	const image = useMemo(() => {
		try {
			return { url: src && screenshotBackgroundLoadUrl(src, imagePath) };
		} catch (error) {
			return { url: null, error };
		}
	}, [src, imagePath]);
	useEffect(() => {
		if (image.error) onError(image.error);
	}, [image, onError]);

	// The last color stays underneath only until the image, which is opaque over its base, is ready.
	const color = useRef<string>();
	if (background.kind === "solid") color.current = background.color;
	if (background.kind === "gradient") color.current = gradientToCss(background);

	return (
		<div className="absolute inset-0 overflow-hidden rounded-xl">
			{/* Slightly smaller under an image, or its edge shows around the picture. */}
			<div
				className={`absolute rounded-xl ${image.url ? "inset-0.5" : "inset-0"}`}
				style={{ background: color.current ?? IMAGE_BACKGROUND_BASE }}
			/>
			{image.url && (
				<BackdropImage
					url={image.url}
					base={IMAGE_BACKGROUND_BASE}
					onError={() => onError(new Error("Failed to load screenshot background"))}
				/>
			)}
		</div>
	);
}
