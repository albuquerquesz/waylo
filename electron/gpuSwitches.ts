import { getLinuxWindowSystem } from "./linuxWindowSystem";

export interface GpuSwitches {
	useAngle?: string;
	useGl?: string;
	disableFeatures?: string[];
}

export function shouldForceLinuxEgl(_env: NodeJS.ProcessEnv): boolean {
	const windowSystem = getLinuxWindowSystem(_env, process.argv);
	if (windowSystem === "wayland") {
		return false;
	}
	if (windowSystem === "x11") {
		return true;
	}

	return true;
}

export function getGpuSwitches(
	platform: NodeJS.Platform,
	_env: NodeJS.ProcessEnv = process.env,
): GpuSwitches {
	if (platform === "darwin") {
		return {
			useAngle: "metal",
			disableFeatures: ["MacCatapLoopbackAudioForScreenShare"],
		};
	}

	if (platform === "win32") {
		return { useAngle: "d3d11" };
	}

	if (platform === "linux") {
		return {
			// Electron 43 on this Linux image does not expose Chromium's legacy
			// `egl-gles2` implementation. Passing `--use-gl=egl` makes the GPU
			// process crash before WebGL/WebGPU can initialize. Let Electron select
			// its supported implementation instead; the X11/Wayland choice is
			// handled independently by linuxWindowSystem.ts.
			useGl: undefined,
			disableFeatures: ["VaapiVideoDecoder", "VaapiVideoEncoder"],
		};
	}

	return {};
}
