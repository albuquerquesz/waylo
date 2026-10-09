const images = new Map<string, HTMLImageElement>();
const pending = new Map<string, Promise<HTMLImageElement>>();

export function getScreenshotBackgroundImage(src: string) {
	return images.get(src);
}

export function loadScreenshotBackgroundImage(src: string): Promise<HTMLImageElement> {
	const cached = images.get(src);
	if (cached) return Promise.resolve(cached);
	const loading = pending.get(src);
	if (loading) return loading;
	const promise = new Promise<HTMLImageElement>((resolve, reject) => {
		const image = new Image();
		image.onload = () => {
			pending.delete(src);
			images.set(src, image);
			resolve(image);
		};
		image.onerror = () => {
			pending.delete(src);
			reject(new Error("Failed to load screenshot background"));
		};
		image.src = src;
	});
	pending.set(src, promise);
	return promise;
}
