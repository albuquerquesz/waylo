import { beforeEach, expect, it, vi } from "vitest";
import { decodeBackdrop } from "./backdropDecoder";

const workers = vi.hoisted(
	() =>
		[] as {
			url: string;
			terminated: boolean;
			onmessage: (event: { data: unknown }) => void;
			onerror: () => void;
		}[],
);
vi.mock("./backdropDecoder.worker?worker", () => ({
	default: class {
		url = "";
		terminated = false;
		onmessage = () => undefined;
		onerror = () => undefined;
		constructor() {
			workers.push(this);
		}
		postMessage(request: { url: string }) {
			this.url = request.url.replace("tauri://localhost/", "");
		}
		terminate() {
			this.terminated = true;
		}
	},
}));

const bitmap = () => ({ close: vi.fn() });
const posted = () => workers.map(({ url }) => url);
const reply = (data: unknown) => workers.at(-1)?.onmessage({ data });

function request(name: string) {
	const controller = new AbortController();
	const onReady = vi.fn();
	decodeBackdrop(`tauri://localhost/${name}`, 2560, controller.signal, onReady);
	return { onReady, abort: () => controller.abort() };
}

beforeEach(() => {
	workers.length = 0;
});

it("decodes one image at a time, the latest request first", () => {
	const requests = ["a", "b", "c"].map(request);
	expect(posted()).toEqual(["a"]);
	reply(bitmap());
	expect(posted()).toEqual(["a", "c"]);
	reply(bitmap());
	reply(bitmap());
	expect(posted()).toEqual(["a", "c", "b"]);
	for (const { onReady } of requests) expect(onReady).toHaveBeenCalledTimes(1);
});

it("never decodes a second image in a worker that already sent a bitmap", () => {
	const first = request("a");
	request("b");
	const decoded = bitmap();
	first.onReady.mockImplementation(() => {
		// The pixels are only safe to copy while nothing else is being decoded.
		expect(workers).toHaveLength(1);
		expect(workers[0].terminated).toBe(false);
		expect(decoded.close).not.toHaveBeenCalled();
	});
	reply(decoded);

	expect(first.onReady).toHaveBeenCalledWith(decoded);
	expect(decoded.close).toHaveBeenCalledTimes(1);
	expect(workers.map(({ terminated }) => terminated)).toEqual([true, false]);
	reply(bitmap());
	expect(workers.every(({ terminated }) => terminated)).toBe(true);
});

it("skips abandoned requests and frees the one already being decoded", () => {
	const choices = ["a", "b", "c", "d"].map(request);
	for (const choice of choices.slice(0, -1)) choice.abort();
	const abandoned = bitmap();
	reply(abandoned);
	reply(bitmap());

	expect(posted()).toEqual(["a", "d"]);
	expect(abandoned.close).toHaveBeenCalledTimes(1);
	expect(choices.map(({ onReady }) => onReady.mock.calls.length)).toEqual([0, 0, 0, 1]);
});

it("reports images it cannot decode and keeps working after a crash", () => {
	const broken = request("broken");
	reply(null);
	expect(broken.onReady).toHaveBeenCalledWith(null);

	const crashed = request("crash");
	const next = request("next");
	workers.at(-1)?.onerror();
	expect(crashed.onReady).toHaveBeenCalledWith(null);
	reply(bitmap());
	expect(next.onReady).toHaveBeenCalledTimes(1);
});
