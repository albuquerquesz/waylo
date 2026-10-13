import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");
const manifest = JSON.parse(
	await readFile(path.join(root, "src-tauri/resources/browser-manifest.json"), "utf8"),
);
const destination = path.join(root, "src-tauri/resources/chromium");
const stamp = path.join(destination, ".revision");
const executable = path.join(destination, manifest.executable);

const verifyRuntime = async (browser) => {
	await exec(browser, ["--version"]);
	const { stdout } = await exec("ldd", [browser]);
	if (stdout.includes("not found")) {
		throw new Error(
			`Missing capture browser libraries: ${stdout
				.split("\n")
				.filter((line) => line.includes("not found"))
				.join(", ")}`,
		);
	}
};

if (process.platform !== "linux" || process.arch !== "x64") {
	throw new Error("Web capture packaging currently requires Linux x64");
}
try {
	if ((await readFile(stamp, "utf8")) === manifest.sha256) {
		await access(executable);
		await verifyRuntime(executable);
		process.exit(0);
	}
} catch {
	/* Prepare the version pinned by the manifest. */
}

const cache = path.join(process.env.XDG_CACHE_HOME || path.join(homedir(), ".cache"), "waylo-build");
await mkdir(cache, { recursive: true });
const archive = path.join(cache, `chromium-${manifest.revision}.zip`);
const checksum = async (file) => {
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(file)) hash.update(chunk);
	return hash.digest("hex");
};
let valid = false;
try {
	valid = (await checksum(archive)) === manifest.sha256;
} catch {
	/* Download below. */
}
if (!valid) {
	const temporary = `${archive}.download`;
	try {
		const response = await fetch(manifest.url, { signal: AbortSignal.timeout(300_000) });
		if (!response.ok || !response.body)
			throw new Error(`Chromium download failed: ${response.status}`);
		await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary));
		if ((await checksum(temporary)) !== manifest.sha256)
			throw new Error("Chromium archive checksum mismatch");
		await rename(temporary, archive);
	} finally {
		await rm(temporary, { force: true });
	}
}
// Archive checksum is pinned; unzip retains executable modes and bundled licenses.
const staged = `${destination}.staged`;
await rm(staged, { recursive: true, force: true });
await mkdir(staged, { recursive: true });
await exec("unzip", ["-q", archive, "-d", staged]);
await verifyRuntime(path.join(staged, manifest.executable));
await writeFile(path.join(staged, ".revision"), manifest.sha256);
await rm(destination, { recursive: true, force: true });
await rename(staged, destination);
console.log(`Prepared Chromium revision ${manifest.revision}`);
