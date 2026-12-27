// Collects the license notices of everything compiled into the Waylo bundle,
// so the AppImage and deb ship them (MIT, BSD, ISC, Apache and MPL require it).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(root, "src-tauri/target/THIRD_PARTY_NOTICES.txt");

// Build and test tools: they are not part of what users download.
const TOOLS = /^(@biomejs\/|@tauri-apps\/cli$|@types\/|@vitejs\/)/;
const TOOL_NAMES = new Set([
	"autoprefixer",
	"fast-check",
	"pngjs",
	"postcss",
	"tailwindcss",
	"tailwindcss-animate",
	"terser",
	"typescript",
	"vite",
	"vitest",
]);
const NOTICE_FILE = /^(licen[sc]e|copying|notice|unlicense)/i;

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

function noticeTexts(dir) {
	return readdirSync(dir)
		.filter((name) => NOTICE_FILE.test(name) && statSync(path.join(dir, name)).isFile())
		.sort()
		.map((name) => readFileSync(path.join(dir, name), "utf8").replace(/\r\n/g, "\n").trim());
}

/** Resolves a dependency the way Node does: nearest node_modules first. */
function findPackage(name, from) {
	for (let dir = from; ; dir = path.dirname(dir)) {
		const candidate = path.join(dir, "node_modules", name);
		if (existsSync(path.join(candidate, "package.json"))) return candidate;
		if (dir === root) return null;
	}
}

function npmPackages() {
	const manifest = readJson(path.join(root, "package.json"));
	const queue = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
		.filter((name) => !TOOLS.test(name) && !TOOL_NAMES.has(name))
		.map((name) => ({ name, from: root, required: true }));
	const found = new Map();

	while (queue.length > 0) {
		const { name, from, required } = queue.pop();
		const dir = findPackage(name, from);
		if (!dir) {
			if (required) throw new Error(`Missing npm package ${name}. Run npm ci first.`);
			continue;
		}
		if (found.has(dir)) continue;

		const pkg = readJson(path.join(dir, "package.json"));
		found.set(dir, {
			id: `${pkg.name} ${pkg.version} (npm)`,
			license: pkg.license ?? "see notice",
			author: typeof pkg.author === "string" ? pkg.author : (pkg.author?.name ?? ""),
			texts: noticeTexts(dir),
		});
		for (const dep of Object.keys(pkg.dependencies ?? {})) {
			if (!dep.startsWith("@types/")) queue.push({ name: dep, from: dir, required: true });
		}
		for (const dep of Object.keys(pkg.optionalDependencies ?? {})) {
			queue.push({ name: dep, from: dir, required: false });
		}
	}
	return [...found.values()];
}

function cargoPackages() {
	const metadata = JSON.parse(
		execFileSync(
			"cargo",
			[
				"metadata",
				"--locked",
				"--format-version=1",
				"--filter-platform=x86_64-unknown-linux-gnu",
				`--manifest-path=${path.join(root, "src-tauri/Cargo.toml")}`,
			],
			{ encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
		),
	);
	const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
	const used = new Set();
	const queue = [metadata.resolve.root];

	while (queue.length > 0) {
		const id = queue.pop();
		if (used.has(id)) continue;
		used.add(id);
		for (const dep of nodes.get(id).deps) {
			// kind null is a normal dependency; "dev" and "build" do not ship.
			if (dep.dep_kinds.some((entry) => entry.kind === null)) queue.push(dep.pkg);
		}
	}

	return metadata.packages
		.filter((pkg) => used.has(pkg.id) && pkg.id !== metadata.resolve.root)
		.map((pkg) => ({
			id: `${pkg.name} ${pkg.version} (crates.io)`,
			license: pkg.license ?? "see notice",
			author: pkg.authors.join(", "),
			texts: noticeTexts(path.dirname(pkg.manifest_path)),
		}));
}

const packages = [...npmPackages(), ...cargoPackages()].sort((a, b) => a.id.localeCompare(b.id));

// Identical texts are printed once, followed by every package that uses them.
const byText = new Map();
for (const pkg of packages) {
	for (const text of pkg.texts) {
		if (!byText.has(text)) byText.set(text, new Set());
		byText.get(text).add(pkg.id);
	}
}

const rule = `\n${"-".repeat(72)}\n`;
const lines = [
	"THIRD PARTY NOTICES",
	"",
	"Waylo includes the libraries below. Each keeps its own license.",
	"Source code of every library is available from npm or crates.io at the listed version.",
	"",
	...packages.map((pkg) =>
		[pkg.id, pkg.license, pkg.author]
			.filter((part) => typeof part === "string" && part)
			.join(" | "),
	),
	...[...byText].map(([text, ids]) => `${rule}Used by: ${[...ids].join(", ")}\n\n${text}`),
];

mkdirSync(path.dirname(output), { recursive: true });
writeFileSync(output, `${lines.join("\n")}\n`);

const bare = packages.filter((pkg) => pkg.texts.length === 0);
console.log(
	`Third party notices: ${packages.length} libraries, ${bare.length} without a license file (listed by name).`,
);
