import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { paintBlurredBackdrop, paintBlurredPixels, readBackdrop } from "@/lib/blurredBackdrop";
import { createBackdropBlurrer } from "./backdropBlurrer";

export type BackdropSource = HTMLCanvasElement | HTMLImageElement;

/** Blurred copy of a backdrop, redrawn when the source, the blur or the size changes. */
export function BackdropBlur({
	getSource,
	revision,
	failed,
	blur,
	onReadyChange,
	className,
}: {
	/** Null while there is nothing worth blurring: the previous backdrop stays. */
	getSource: () => BackdropSource | null;
	/** Changes whenever the source has new pixels. */
	revision: unknown;
	/** The source will never have pixels: nothing is shown. */
	failed: boolean;
	/** In CSS pixels. */
	blur: number;
	/** Whether there is something blurred to show. */
	onReadyChange: (ready: boolean) => void;
	className: string;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const [blurrer] = useState(createBackdropBlurrer);
	const latest = useRef({ getSource, revision, failed, blur, onReadyChange });
	latest.current = { getSource, revision, failed, blur, onReadyChange };

	const [update] = useState(() => () => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		if (latest.current.failed) {
			canvas.width = canvas.height = 0;
			latest.current.onReadyChange(false);
			return;
		}
		blurrer.whenFree(() => {
			const { getSource, revision, failed, blur } = latest.current;
			const source = failed ? null : getSource();
			if (!source) return;
			const size =
				source instanceof HTMLImageElement
					? { width: source.naturalWidth, height: source.naturalHeight }
					: { width: source.width, height: source.height };
			const ratio = window.devicePixelRatio || 1;
			const width = Math.round(canvas.clientWidth * ratio);
			const height = Math.round(canvas.clientHeight * ratio);
			if (!size.width || !size.height || !width || !height) return;
			const resize = () => {
				canvas.width = width;
				canvas.height = height;
			};
			const scratch = document.createElement("canvas");
			const job = readBackdrop(scratch, source, size, { width, height }, blur * ratio);
			if (!job) {
				resize();
				paintBlurredPixels(canvas, scratch, null);
				latest.current.onReadyChange(true);
				return;
			}
			blurrer.blur(job, (pixels) => {
				// Another background was chosen in the meantime, or there is none anymore.
				if (latest.current.revision !== revision || latest.current.failed) return;
				resize();
				if (pixels) {
					paintBlurredPixels(canvas, scratch, { ...job, pixels });
				} else {
					paintBlurredBackdrop(canvas, source, size, blur * ratio, scratch);
				}
				latest.current.onReadyChange(true);
			});
		});
	});

	// biome-ignore lint/correctness/useExhaustiveDependencies: each one means there is something new to draw.
	useLayoutEffect(update, [revision, failed, blur]);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const observer = new ResizeObserver(update);
		observer.observe(canvas);
		return () => {
			observer.disconnect();
			blurrer.dispose();
			canvas.width = canvas.height = 0;
			latest.current.onReadyChange(false);
		};
	}, [blurrer, update]);

	return (
		<canvas
			ref={canvasRef}
			aria-hidden="true"
			className={className}
			// WebKitGTK keeps showing the last pixels of a canvas that was emptied.
			style={{ visibility: failed ? "hidden" : undefined }}
		/>
	);
}
