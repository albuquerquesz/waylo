function createKernel(sigma: number) {
	const radius = Math.max(1, Math.ceil(sigma * 3));
	const kernel = Float32Array.from({ length: radius * 2 + 1 }, (_, index) =>
		Math.exp(-((index - radius) ** 2) / (2 * sigma * sigma)),
	);
	const total = kernel.reduce((sum, weight) => sum + weight, 0);
	return { radius, kernel: kernel.map((weight) => weight / total) };
}

/** One pass along `length` pixels that are `stride` apart; pixels past the ends repeat the edge. */
function blurLines(
	source: Float32Array,
	target: Float32Array,
	{
		length,
		stride,
		lines,
		lineStride,
	}: Record<"length" | "stride" | "lines" | "lineStride", number>,
	{ radius, kernel }: ReturnType<typeof createKernel>,
) {
	for (let line = 0; line < lines; line++) {
		const start = line * lineStride;
		for (let position = 0; position < length; position++) {
			let red = 0;
			let green = 0;
			let blue = 0;
			let alpha = 0;
			for (let offset = -radius; offset <= radius; offset++) {
				const sample = Math.min(length - 1, Math.max(0, position + offset));
				const index = start + sample * stride;
				const weight = kernel[offset + radius];
				red += source[index] * weight;
				green += source[index + 1] * weight;
				blue += source[index + 2] * weight;
				alpha += source[index + 3] * weight;
			}
			const index = start + position * stride;
			target[index] = red;
			target[index + 1] = green;
			target[index + 2] = blue;
			target[index + 3] = alpha;
		}
	}
}

export type BlurJob = {
	pixels: ImageData["data"];
	width: number;
	height: number;
	sigma: number;
};

/** Blurs RGBA pixels in place. */
export function blurPixels(
	pixels: Uint8ClampedArray,
	width: number,
	height: number,
	sigma: number,
) {
	if (sigma <= 0) return;
	const kernel = createKernel(sigma);
	const values = new Float32Array(pixels.length);
	// Weighted by alpha, or the hidden color of transparent pixels would bleed.
	for (let index = 0; index < pixels.length; index += 4) {
		const alpha = pixels[index + 3] / 255;
		values[index] = pixels[index] * alpha;
		values[index + 1] = pixels[index + 1] * alpha;
		values[index + 2] = pixels[index + 2] * alpha;
		values[index + 3] = pixels[index + 3];
	}
	const partial = new Float32Array(pixels.length);
	const row = width * 4;
	blurLines(
		values,
		partial,
		{ length: width, stride: 4, lines: height, lineStride: row },
		kernel,
	);
	blurLines(
		partial,
		values,
		{ length: height, stride: row, lines: width, lineStride: 4 },
		kernel,
	);
	for (let index = 0; index < pixels.length; index += 4) {
		const alpha = values[index + 3] / 255 || 1;
		pixels[index] = values[index] / alpha;
		pixels[index + 1] = values[index + 1] / alpha;
		pixels[index + 2] = values[index + 2] / alpha;
		pixels[index + 3] = values[index + 3];
	}
}
