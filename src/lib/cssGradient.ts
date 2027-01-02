/** Color under transparent parts of a video background, in the preview and in every export. */
export const BACKGROUND_BASE_COLOR = "#ffffff";

function splitArguments(value: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let start = 0;
	for (let index = 0; index < value.length; index++) {
		if (value[index] === "(") depth++;
		else if (value[index] === ")") depth--;
		else if (value[index] === "," && depth === 0) {
			parts.push(value.slice(start, index).trim());
			start = index + 1;
		}
	}
	return [...parts, value.slice(start).trim()].filter(Boolean);
}

const SIDE_ANGLES: Record<string, number> = { top: 0, right: 90, bottom: 180, left: 270 };

export function isCssGradient(value: string): boolean {
	return value.startsWith("linear-gradient") || value.startsWith("radial-gradient");
}

/**
 * Builds the canvas equivalent of a CSS linear or circular gradient filling width × height,
 * so exports match the preview painted by the browser.
 */
export function createCssGradient(
	ctx: Pick<CanvasRenderingContext2D, "createLinearGradient" | "createRadialGradient">,
	css: string,
	width: number,
	height: number,
): CanvasGradient | null {
	const match = css.trim().match(/^(linear|radial)-gradient\((.+)\)$/s);
	if (!match) return null;
	const args = splitArguments(match[2]);
	const stopPattern = /^(#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([^)]+\)|[a-z]+)(?:\s+(-?[\d.]+)%)?$/i;
	const shape = args[0] && !stopPattern.test(args[0]) ? args.shift() : undefined;
	const stops = args.flatMap((arg) => {
		const stop = arg.match(stopPattern);
		if (!stop) return [];
		return [{ color: stop[1], offset: stop[2] ? Number(stop[2]) / 100 : undefined }];
	});
	if (stops.length === 0) return null;

	let gradient: CanvasGradient;
	if (match[1] === "linear") {
		const side = shape?.match(/^to (top|right|bottom|left)$/)?.[1];
		const degrees = side ? SIDE_ANGLES[side] : Number.parseFloat(shape ?? "180");
		const angle = ((Number.isFinite(degrees) ? degrees : 180) * Math.PI) / 180;
		const dx = Math.sin(angle);
		const dy = -Math.cos(angle);
		const half = (Math.abs(width * dx) + Math.abs(height * dy)) / 2;
		gradient = ctx.createLinearGradient(
			width / 2 - dx * half,
			height / 2 - dy * half,
			width / 2 + dx * half,
			height / 2 + dy * half,
		);
	} else {
		const at = shape?.match(/at\s+(-?[\d.]+)%\s+(-?[\d.]+)%/);
		const x = ((at ? Number(at[1]) : 50) / 100) * width;
		const y = ((at ? Number(at[2]) : 50) / 100) * height;
		const radius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
		gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
	}

	// CSS rules: open ends default to 0% and 100%, gaps are spread evenly, offsets never go back.
	stops[0].offset ??= 0;
	stops[stops.length - 1].offset ??= 1;
	let previous = 0;
	stops.forEach((stop, index) => {
		if (stop.offset === undefined) {
			const next = stops.findIndex((item, i) => i > index && item.offset !== undefined);
			stop.offset = previous + ((stops[next].offset ?? 1) - previous) / (next - index + 1);
		}
		stop.offset = Math.max(previous, stop.offset);
		previous = stop.offset;
		gradient.addColorStop(Math.min(1, stop.offset), stop.color);
	});
	return gradient;
}
