// Collects the license notices of the system libraries linuxdeploy copies into
// the AppImage (WebKitGTK, GTK and others). Runs on the Debian or Ubuntu machine
// that built the AppDir, so dpkg knows which package each file came from.
import { execFileSync } from "node:child_process";
import {
	closeSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	readSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appimageDir = path.join(root, "src-tauri/target/release/bundle/appimage");
const output = path.join(root, "src-tauri/target/SYSTEM_LIBRARY_NOTICES.txt");

// Built from this repository, so covered by LICENSE.md and THIRD_PARTY_NOTICES.txt.
const OWN = new Set(["waylo"]);
// linuxdeploy's own launcher, which no Ubuntu package provides.
const LAUNCHER = /^AppRun(\.wrapped)?$/;

function findAppDir() {
	const name = readdirSync(appimageDir).find((entry) => entry.endsWith(".AppDir"));
	if (!name) throw new Error(`No AppDir in ${appimageDir}. Build the AppImage first.`);
	return path.join(appimageDir, name);
}

function isElf(file) {
	const header = Buffer.alloc(4);
	const fd = openSync(file, "r");
	try {
		readSync(fd, header, 0, 4, 0);
	} finally {
		closeSync(fd);
	}
	return header.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]));
}

/** Names of the compiled files in the AppDir. Symlinks point at files listed anyway. */
function binaries(dir) {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const file = path.join(dir, entry.name);
		if (entry.isDirectory()) return binaries(file);
		return entry.isFile() && isElf(file) ? [entry.name] : [];
	});
}

function owningPackages(name) {
	let listing;
	try {
		listing = execFileSync("dpkg-query", ["--search", `*/${name}`], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		});
	} catch {
		return [];
	}
	// "libfoo:amd64, libbar:amd64: /usr/lib/x86_64-linux-gnu/libfoo.so.1"
	return listing
		.split("\n")
		.filter((line) => line.includes(": /"))
		.flatMap((line) => line.slice(0, line.indexOf(": /")).split(", "))
		.map((pkg) => pkg.split(":")[0]);
}

const names = [...new Set(binaries(findAppDir()))]
	.filter((name) => !OWN.has(name) && !LAUNCHER.test(name))
	.sort();

const used = new Set();
const unknown = [];
for (const name of names) {
	const owners = owningPackages(name);
	if (owners.length === 0) unknown.push(name);
	for (const owner of owners) used.add(owner);
}
if (unknown.length > 0) {
	throw new Error(`No package found for: ${unknown.join(", ")}`);
}
if (used.size === 0) throw new Error("No system libraries found in the AppDir.");

const packages = [...used].sort().map((name) => {
	const [source, version] = execFileSync(
		"dpkg-query",
		["--show", "--showformat=${source:Package}\t${source:Version}\n", name],
		{ encoding: "utf8" },
	)
		.split("\n")[0]
		.split("\t");
	return {
		name,
		source,
		version,
		copyright: readFileSync(`/usr/share/doc/${name}/copyright`, "utf8").trim(),
	};
});

// Identical copyright files are printed once, followed by every package using them.
const byText = new Map();
for (const pkg of packages) {
	if (!byText.has(pkg.copyright)) byText.set(pkg.copyright, []);
	byText.get(pkg.copyright).push(pkg.name);
}

// Debian copyright files point at these texts instead of repeating them.
const common = new Set();
for (const text of byText.keys()) {
	for (const [, license] of text.matchAll(/\/usr\/share\/common-licenses\/([\w.+-]*\w\+?)/g)) {
		common.add(license);
	}
}

const rule = `\n${"-".repeat(72)}\n`;
const lines = [
	"SYSTEM LIBRARY NOTICES",
	"",
	"The Waylo AppImage includes the unmodified libraries below, taken from Ubuntu.",
	"Each keeps its own license. The source code of each one is at the address shown.",
	"",
	...packages.map(
		(pkg) =>
			`${pkg.name} | ${pkg.source} ${pkg.version} | https://launchpad.net/ubuntu/+source/${pkg.source}/${pkg.version}`,
	),
	...[...byText].map(([text, users]) => `${rule}Used by: ${users.join(", ")}\n\n${text}`),
	...[...common].sort().map((license) => {
		const text = readFileSync(`/usr/share/common-licenses/${license}`, "utf8").trim();
		return `${rule}/usr/share/common-licenses/${license}\n\n${text}`;
	}),
];

mkdirSync(path.dirname(output), { recursive: true });
writeFileSync(output, `${lines.join("\n")}\n`);

console.log(`System library notices: ${names.length} files from ${packages.length} packages.`);
