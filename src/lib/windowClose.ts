import { getCurrentWindow } from "@tauri-apps/api/window";

/** Runs `mayClose` when the person closes this window; `false` keeps it open. */
export function onWindowCloseRequested(mayClose: () => Promise<boolean>) {
	const listening = getCurrentWindow().onCloseRequested(async (event) => {
		if (!(await mayClose())) event.preventDefault();
	});
	return () => void listening.then((stop) => stop());
}
