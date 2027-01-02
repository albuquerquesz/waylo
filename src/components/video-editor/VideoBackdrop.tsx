import type { RefObject } from "react";
import { BackdropImage } from "@/components/backgrounds/BackdropImage";
import { BACKGROUND_BASE_COLOR, isCssGradient } from "@/lib/cssGradient";

/** The preview is never much wider than this, and smaller copies switch faster. */
const BACKDROP_MAX_EDGE = 1920;

/** Background layer of the video preview; exports paint their own. */
export function VideoBackdrop({
	kind,
	value,
	blur,
	videoRef,
}: {
	kind: "image" | "video" | "style";
	/** URL of the image or video, or a CSS background. */
	value: string | null;
	blur: number;
	videoRef: RefObject<HTMLVideoElement>;
}) {
	if (kind === "image") {
		return (
			<div className="absolute inset-0">
				{value && (
					<BackdropImage
						url={value}
						maxEdge={BACKDROP_MAX_EDGE}
						base={BACKGROUND_BASE_COLOR}
						blur={blur}
					/>
				)}
			</div>
		);
	}
	// Overscan blurred layers so the browser never samples transparent pixels beyond the
	// preview bounds, which otherwise looks like a vignette.
	const overscan = blur > 0 ? Math.ceil(blur * 2) : 0;
	const filter = blur > 0 ? `blur(${blur}px)` : "none";
	if (kind === "video" && value) {
		return (
			<video
				key={value}
				ref={videoRef}
				className="absolute object-cover"
				src={value}
				muted
				loop
				playsInline
				style={{
					filter,
					inset: -overscan,
					width: `calc(100% + ${overscan * 2}px)`,
					height: `calc(100% + ${overscan * 2}px)`,
				}}
			/>
		);
	}
	const background =
		value && isCssGradient(value) ? `${value}, ${BACKGROUND_BASE_COLOR}` : (value ?? "");
	return <div className="absolute" style={{ background, filter, inset: -overscan }} />;
}
