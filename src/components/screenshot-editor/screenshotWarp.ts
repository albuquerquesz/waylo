import type { ScreenshotPoint } from "./screenshotCanvas";
import {
	applyHomography,
	type Homography,
	homographyFromRect,
	invertHomography,
	type Quad,
} from "./screenshotPerspective";

const VERTEX_SHADER = `#version 300 es
in vec2 position;
void main() {
	gl_Position = vec4(position, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D source;
uniform mat3 inverseHomography;
uniform vec2 sourceSize;
uniform float outputHeight;
out vec4 color;
void main() {
	vec2 target = vec2(gl_FragCoord.x, outputHeight - gl_FragCoord.y);
	vec3 mapped = inverseHomography * vec3(target, 1.0);
	vec2 uv = mapped.xy / mapped.z / sourceSize;
	if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) {
		color = vec4(0.0);
		return;
	}
	color = texture(source, uv);
}`;

type GlWarper = {
	canvas: HTMLCanvasElement;
	gl: WebGL2RenderingContext;
	texture: WebGLTexture;
	uniforms: {
		inverseHomography: WebGLUniformLocation | null;
		sourceSize: WebGLUniformLocation | null;
		outputHeight: WebGLUniformLocation | null;
	};
};

let glWarper: GlWarper | null | undefined;
let fallbackCanvas: HTMLCanvasElement | null = null;

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
	const shader = gl.createShader(type);
	if (!shader) return null;
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
}

function createGlWarper(): GlWarper | null {
	const canvas = globalThis.document?.createElement("canvas");
	const gl = canvas?.getContext("webgl2", {
		premultipliedAlpha: true,
		preserveDrawingBuffer: true,
	});
	if (!canvas || !gl) return null;
	const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
	const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
	const program = gl.createProgram();
	const texture = gl.createTexture();
	if (!vertex || !fragment || !program || !texture) return null;
	gl.attachShader(program, vertex);
	gl.attachShader(program, fragment);
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
	// biome-ignore lint/correctness/useHookAtTopLevel: WebGL API, not a React hook.
	gl.useProgram(program);

	const buffer = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
	const position = gl.getAttribLocation(program, "position");
	gl.enableVertexAttribArray(position);
	gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

	gl.bindTexture(gl.TEXTURE_2D, texture);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

	return {
		canvas,
		gl,
		texture,
		uniforms: {
			inverseHomography: gl.getUniformLocation(program, "inverseHomography"),
			sourceSize: gl.getUniformLocation(program, "sourceSize"),
			outputHeight: gl.getUniformLocation(program, "outputHeight"),
		},
	};
}

function warpWithGl(
	warper: GlWarper,
	source: HTMLCanvasElement,
	inverse: Homography,
	outWidth: number,
	outHeight: number,
): HTMLCanvasElement | null {
	const { gl, canvas, uniforms } = warper;
	const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
	if (Math.max(source.width, source.height, outWidth, outHeight) > maxSize) return null;
	if (canvas.width !== outWidth) canvas.width = outWidth;
	if (canvas.height !== outHeight) canvas.height = outHeight;
	gl.viewport(0, 0, outWidth, outHeight);
	gl.bindTexture(gl.TEXTURE_2D, warper.texture);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
	gl.generateMipmap(gl.TEXTURE_2D);
	// GLSL mat3 is column-major; the homography is row-major.
	gl.uniformMatrix3fv(uniforms.inverseHomography, true, inverse);
	gl.uniform2f(uniforms.sourceSize, source.width, source.height);
	gl.uniform1f(uniforms.outputHeight, outHeight);
	gl.clearColor(0, 0, 0, 0);
	gl.clear(gl.COLOR_BUFFER_BIT);
	gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	return canvas;
}

const MESH_STEPS = 16;
const SEAM_EXPANSION = 0.5;

function drawTriangle(
	ctx: CanvasRenderingContext2D,
	source: HTMLCanvasElement,
	src: [ScreenshotPoint, ScreenshotPoint, ScreenshotPoint],
	dst: [ScreenshotPoint, ScreenshotPoint, ScreenshotPoint],
) {
	const [s0, s1, s2] = src;
	const [d0, d1, d2] = dst;
	const e1x = s1.x - s0.x;
	const e1y = s1.y - s0.y;
	const e2x = s2.x - s0.x;
	const e2y = s2.y - s0.y;
	const det = e1x * e2y - e2x * e1y;
	if (Math.abs(det) < 1e-9) return;
	const f1x = d1.x - d0.x;
	const f1y = d1.y - d0.y;
	const f2x = d2.x - d0.x;
	const f2y = d2.y - d0.y;
	const a = (f1x * e2y - f2x * e1y) / det;
	const b = (f1y * e2y - f2y * e1y) / det;
	const c = (f2x * e1x - f1x * e2x) / det;
	const d = (f2y * e1x - f1y * e2x) / det;
	const e = d0.x - (a * s0.x + c * s0.y);
	const f = d0.y - (b * s0.x + d * s0.y);

	const cx = (d0.x + d1.x + d2.x) / 3;
	const cy = (d0.y + d1.y + d2.y) / 3;
	ctx.save();
	ctx.beginPath();
	dst.forEach((point, index) => {
		const length = Math.hypot(point.x - cx, point.y - cy) || 1;
		const x = point.x + ((point.x - cx) / length) * SEAM_EXPANSION;
		const y = point.y + ((point.y - cy) / length) * SEAM_EXPANSION;
		if (index === 0) ctx.moveTo(x, y);
		else ctx.lineTo(x, y);
	});
	ctx.closePath();
	ctx.clip();
	ctx.setTransform(a, b, c, d, e, f);
	ctx.drawImage(source, 0, 0);
	ctx.restore();
}

function warpWithMesh(
	source: HTMLCanvasElement,
	forward: Homography,
	outWidth: number,
	outHeight: number,
): HTMLCanvasElement | null {
	fallbackCanvas ??= globalThis.document?.createElement("canvas") ?? null;
	if (!fallbackCanvas) return null;
	fallbackCanvas.width = outWidth;
	fallbackCanvas.height = outHeight;
	const ctx = fallbackCanvas.getContext("2d");
	if (!ctx) return null;
	const stepX = source.width / MESH_STEPS;
	const stepY = source.height / MESH_STEPS;
	for (let row = 0; row < MESH_STEPS; row++) {
		for (let column = 0; column < MESH_STEPS; column++) {
			const s00 = { x: column * stepX, y: row * stepY };
			const s10 = { x: (column + 1) * stepX, y: row * stepY };
			const s11 = { x: (column + 1) * stepX, y: (row + 1) * stepY };
			const s01 = { x: column * stepX, y: (row + 1) * stepY };
			const [d00, d10, d11, d01] = [s00, s10, s11, s01].map((point) =>
				applyHomography(forward, point),
			);
			drawTriangle(ctx, source, [s00, s10, s11], [d00, d10, d11]);
			drawTriangle(ctx, source, [s00, s11, s01], [d00, d11, d01]);
		}
	}
	return fallbackCanvas;
}

/**
 * Warps `source` onto `quad` inside an `outWidth x outHeight` canvas.
 * The returned canvas is shared and only valid until the next call.
 */
export function warpCanvas(
	source: HTMLCanvasElement,
	quad: Quad,
	outWidth: number,
	outHeight: number,
): HTMLCanvasElement | null {
	const forward = homographyFromRect(source.width, source.height, quad);
	if (glWarper === undefined) glWarper = createGlWarper();
	if (glWarper) {
		const result = warpWithGl(glWarper, source, invertHomography(forward), outWidth, outHeight);
		if (result) return result;
	}
	return warpWithMesh(source, forward, outWidth, outHeight);
}
