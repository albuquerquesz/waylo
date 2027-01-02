import { useEffect, useMemo, useRef } from "react";
import { BackdropImage } from "../backgrounds/BackdropImage";
import {
	backgroundToValue,
	type ScreenshotBackground,
	screenshotBackgroundLoadUrl,
} from "./screenshotBackgrounds";
import { IMAGE_BACKGROUND_BASE } from "./screenshotCanvas";

/** Background layer shown behind the capture while editing; exports paint their own. */
export function ScreenshotBackdrop({
	background,
	imagePath,
	onError,
}: {
	background: ScreenshotBackground;
	imagePath: string;
	onError: () => void;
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
		if (image.error) onError();
	}, [image, onError]);

	// The last color stays underneath only until the image, which is opaque over its base, is ready.
	const color = useRef<string>();
	if (background.kind !== "image") color.current = backgroundToValue(background);

	return (
		<div className="absolute inset-0 overflow-hidden rounded-xl">
			{/* Slightly smaller under an image, or its edge shows around the picture. */}
			<div
				className={`absolute rounded-xl ${image.url ? "inset-0.5" : "inset-0"}`}
				style={{ background: color.current ?? IMAGE_BACKGROUND_BASE }}
			/>
			{image.url && (
				<BackdropImage url={image.url} base={IMAGE_BACKGROUND_BASE} onError={onError} />
			)}
		</div>
	);
}
