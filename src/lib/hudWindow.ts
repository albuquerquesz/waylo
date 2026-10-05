import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./tauriApi";

let pending: Promise<void> = Promise.resolve();

function waitForHeight(height: number): Promise<void> {
	if (Math.abs(window.innerHeight - height) <= 1) return Promise.resolve();
	return new Promise((resolve, reject) => {
		const finish = () => {
			window.removeEventListener("resize", resized);
			window.clearTimeout(timeout);
		};
		const resized = () => {
			if (Math.abs(window.innerHeight - height) > 1) return;
			finish();
			resolve();
		};
		const timeout = window.setTimeout(() => {
			finish();
			reject(new Error("Recorder window did not resize for its controls"));
		}, 2000);
		window.addEventListener("resize", resized);
		resized();
	});
}

export function resizeHudPopover(open: boolean): Promise<void> {
	if (!isTauriRuntime()) return Promise.resolve();
	const next = pending.then(async () => {
		const height = await invoke<number>("resize_hud_popover", { open });
		await waitForHeight(height);
	});
	pending = next.catch(() => undefined);
	return next;
}
