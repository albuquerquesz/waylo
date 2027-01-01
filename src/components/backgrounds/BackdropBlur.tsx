import { useEffect, useLayoutEffect, useRef } from "react";
import { paintBlurredBackdrop } from "@/lib/blurredBackdrop";

export type BackdropSource = HTMLCanvasElement | HTMLImageElement;

/** Blurred copy of a backdrop, redrawn when the source, the blur or the size changes. */
export function BackdropBlur({
	getSource,
	revision,
	blur,
	className,
}: {
	getSource: () => BackdropSource | null;
	/** Changes whenever the source has new pixels. */
	revision: unknown;
	/** In CSS pixels. */
	blur: number;
	className: string;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const paint = () => {
		const canvas = canvasRef.current;
		const source = getSource();
		if (!canvas || !source) return;
		const size =
			source instanceof HTMLImageElement
				? { width: source.naturalWidth, height: source.naturalHeight }
				: { width: source.width, height: source.height };
		const ratio = window.devicePixelRatio || 1;
		const width = Math.round(canvas.clientWidth * ratio);
		const height = Math.round(canvas.clientHeight * ratio);
		// The previous backdrop stays until the source has something to show.
		if (!size.width || !size.height || !width || !height) return;
		canvas.width = width;
		canvas.height = height;
		paintBlurredBackdrop(canvas, source, size, blur * ratio);
	};
	const paintRef = useRef(paint);
	paintRef.current = paint;

	// biome-ignore lint/correctness/useExhaustiveDependencies: both mean there is something new to draw.
	useLayoutEffect(() => paintRef.current(), [revision, blur]);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const observer = new ResizeObserver(() => paintRef.current());
		observer.observe(canvas);
		return () => {
			observer.disconnect();
			canvas.width = canvas.height = 0;
		};
	}, []);

	return <canvas ref={canvasRef} aria-hidden="true" className={className} />;
}
