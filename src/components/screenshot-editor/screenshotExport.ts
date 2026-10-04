export function screenshotExportSize(
	size: { width: number; height: number },
	width: 1920 | null | undefined,
) {
	if (width !== 1920 || size.width <= width) return size;
	return { width, height: Math.max(1, Math.round((size.height * width) / size.width)) };
}
