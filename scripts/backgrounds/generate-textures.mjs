#!/usr/bin/env node
// Renders the bundled background textures once. The app only loads the
// resulting files. Needs Chrome/Chromium (CHROME env var) and ImageMagick 7.
// usage: node scripts/backgrounds/generate-textures.mjs [--out DIR] [--only id,id] [--png]
import { execFile, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const option = (name) => {
	const index = process.argv.indexOf(`--${name}`);
	return index < 0 ? undefined : process.argv[index + 1];
};
const outDir = path.resolve(option("out") ?? path.join(here, "../../public/wallpapers"));
const only = option("only")?.split(",");
const keepPng = process.argv.includes("--png");
const WIDTH = Number(option("width") ?? 3840);
const HEIGHT = WIDTH / 1.6;
const ENCODE = ["-quality", "82"];

const shader = readFileSync(path.join(here, "textures.glsl"), "utf8");
const textures = JSON.parse(readFileSync(path.join(here, "textures.json"), "utf8")).filter(
	({ id }) => !only || only.includes(id),
);

/** Runs in the browser page. */
async function renderAll({ shader, textures, width, height }) {
	const FAMILIES =
		"liquid ascii glass chrome silk halftone halo ray crystal landscape flow cosmos".split(" ");
	const STRIP = 120;
	const canvas = new OffscreenCanvas(width, STRIP);
	const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
	const compile = (type, source) => {
		const result = gl.createShader(type);
		gl.shaderSource(result, source);
		gl.compileShader(result);
		if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) {
			throw new Error(gl.getShaderInfoLog(result));
		}
		return result;
	};
	const vertex = compile(
		gl.VERTEX_SHADER,
		"#version 300 es\nvoid main(){vec2 v=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(v*2.-1.,0.,1.);}",
	);
	const color = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
	for (const { id, family, seed, palette } of textures) {
		const kind = FAMILIES.indexOf(family);
		const program = gl.createProgram();
		gl.attachShader(program, vertex);
		gl.attachShader(
			program,
			compile(
				gl.FRAGMENT_SHADER,
				shader
					.replace("PAINT(p)", `${kind >= 10 ? "grainy" : family}(p)`)
					.replace("uniform int uKind;", `const int uKind=${kind};`),
			),
		);
		gl.linkProgram(program);
		// biome-ignore lint/correctness/useHookAtTopLevel: a WebGL call, not a React hook.
		gl.useProgram(program);
		const uniform = (name) => gl.getUniformLocation(program, name);
		gl.uniform2f(uniform("uSize"), width, height);
		gl.uniform1f(uniform("uSeed"), seed);
		gl.uniform4fv(
			uniform("uColors"),
			palette.flatMap((hex) => [...color(hex), 1]),
		);
		gl.viewport(0, 0, width, STRIP);
		const output = new OffscreenCanvas(width, height);
		const context = output.getContext("2d");
		for (let y = 0; y < height; y += STRIP) {
			gl.uniform2f(uniform("uOffset"), 0, height - y - STRIP);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			context.drawImage(canvas, 0, y);
		}
		gl.deleteProgram(program);
		await fetch(`/${id}`, { method: "POST", body: await output.convertToBlob() });
	}
	await fetch("/done", { method: "POST" });
}

const work = mkdtempSync(path.join(tmpdir(), "waylo-textures-"));
mkdirSync(path.join(outDir, "thumbs"), { recursive: true });
let browser;
const finished = new Promise((resolve, reject) => {
	const server = createServer((request, response) => {
		if (request.method === "GET") {
			const input = JSON.stringify({ shader, textures, width: WIDTH, height: HEIGHT });
			response.setHeader("content-type", "text/html");
			response.end(
				`<script>(${renderAll})(${input}).catch(e=>fetch("/error",{method:"POST",body:String(e)}))</script>`,
			);
			return;
		}
		const chunks = [];
		request.on("data", (chunk) => chunks.push(chunk));
		request.on("end", async () => {
			const id = request.url.slice(1);
			const body = Buffer.concat(chunks);
			if (id === "error") reject(new Error(body.toString()));
			else if (id === "done") resolve(server.close());
			else {
				const png = path.join(keepPng ? outDir : work, `${id}.png`);
				writeFileSync(png, body);
				const target = path.join(outDir, `texture-${id}.webp`);
				await run("magick", [png, "-strip", ...ENCODE, target]);
				console.log(`texture-${id}.webp`);
			}
			response.end();
		});
	});
	server.listen(0, "127.0.0.1", () => {
		browser = spawn(
			process.env.CHROME ?? "google-chrome-stable",
			[
				"--headless=new",
				`--user-data-dir=${path.join(work, "profile")}`,
				// Software rendering gives the same pixels on every machine.
				"--use-angle=swiftshader",
				"--enable-unsafe-swiftshader",
				`http://127.0.0.1:${server.address().port}/`,
			],
			{ stdio: "ignore" },
		);
		browser.on("error", reject);
	});
});
try {
	await finished;
} finally {
	browser?.kill();
	await new Promise((resolve) => setTimeout(resolve, 500));
	rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
