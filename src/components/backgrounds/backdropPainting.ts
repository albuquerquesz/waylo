type Context = Pick<CanvasRenderingContext2D, "drawImage" | "fillRect" | "fillStyle">;

/** Copies the image, over `base` when it may have transparent parts. */
export function paintBackdrop(context: Context, image: ImageBitmap, base?: string) {
	if (base) {
		context.fillStyle = base;
		context.fillRect(0, 0, image.width, image.height);
	}
	context.drawImage(image, 0, 0);
}
