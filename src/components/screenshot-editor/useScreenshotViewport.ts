import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
	screenshotDisplayScale,
	screenshotPixelOffset,
	SCREENSHOT_VIEWPORT_PADDING,
	type ScreenshotViewMode,
} from "./screenshotViewport";

export function useScreenshotViewport(width: number, height: number, cancelDrawing: () => void) {
	const viewportRef = useRef<HTMLElement>(null);
	const canvasContainerRef = useRef<HTMLDivElement>(null);
	const [viewMode, setViewMode] = useState<ScreenshotViewMode>("fit");
	const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
	const [pixelRatio, setPixelRatio] = useState(() => window.devicePixelRatio || 1);

	useEffect(() => {
		const viewport = viewportRef.current;
		if (!viewport) return;
		let resolution: MediaQueryList;
		const updateSize = () => {
			const width = viewport.clientWidth;
			const height = viewport.clientHeight;
			setViewportSize((previous) =>
				previous.width === width && previous.height === height
					? previous
					: { width, height },
			);
			setPixelRatio(window.devicePixelRatio || 1);
		};
		const watchResolution = () => {
			resolution?.removeEventListener("change", watchResolution);
			updateSize();
			resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
			resolution.addEventListener("change", watchResolution);
		};
		const observer = new ResizeObserver(updateSize);
		observer.observe(viewport);
		window.addEventListener("resize", updateSize);
		watchResolution();
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", updateSize);
			resolution.removeEventListener("change", watchResolution);
		};
	}, []);

	const displayScale = screenshotDisplayScale(
		viewMode,
		{ width, height },
		viewportSize,
		pixelRatio,
	);
	const contentWidth = Math.max(
		viewportSize.width,
		width * displayScale + SCREENSHOT_VIEWPORT_PADDING * 2,
	);
	const contentHeight = Math.max(
		viewportSize.height,
		height * displayScale + SCREENSHOT_VIEWPORT_PADDING * 2,
	);

	useLayoutEffect(() => {
		const viewport = viewportRef.current;
		if (!viewport) return;
		viewport.scrollLeft = viewMode === "native" ? (contentWidth - viewportSize.width) / 2 : 0;
		viewport.scrollTop = viewMode === "native" ? (contentHeight - viewportSize.height) / 2 : 0;
	}, [viewMode, contentWidth, contentHeight, viewportSize.width, viewportSize.height]);

	useLayoutEffect(() => {
		const viewport = viewportRef.current;
		const container = canvasContainerRef.current;
		if (!viewport || !container || viewMode !== "native") return;
		const alignPixels = () => {
			const origin = viewport.getBoundingClientRect();
			const x = origin.left + (contentWidth - width * displayScale) / 2 - viewport.scrollLeft;
			const y = origin.top + (contentHeight - height * displayScale) / 2 - viewport.scrollTop;
			container.style.left = `${screenshotPixelOffset(x, pixelRatio)}px`;
			container.style.top = `${screenshotPixelOffset(y, pixelRatio)}px`;
		};
		alignPixels();
		viewport.addEventListener("scroll", alignPixels, { passive: true });
		return () => {
			viewport.removeEventListener("scroll", alignPixels);
			container.style.left = "";
			container.style.top = "";
		};
	}, [viewMode, contentWidth, contentHeight, width, height, displayScale, pixelRatio]);

	const changeViewMode = useCallback(
		(next: ScreenshotViewMode) => {
			if (next === viewMode) return;
			cancelDrawing();
			setViewMode(next);
		},
		[viewMode, cancelDrawing],
	);

	return {
		viewportRef,
		canvasContainerRef,
		viewMode,
		changeViewMode,
		displayScale,
		contentWidth,
		contentHeight,
	};
}
