import { type BlurJob, blurPixels } from "@/lib/gaussianBlur";

self.onmessage = ({ data }: MessageEvent<BlurJob>) => {
	blurPixels(data.pixels, data.width, data.height, data.sigma);
	self.postMessage(data.pixels, { transfer: [data.pixels.buffer] });
};
