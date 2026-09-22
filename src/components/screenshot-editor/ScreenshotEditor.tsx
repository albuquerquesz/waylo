import { useCallback, useEffect, useRef, useState } from "react";
import { ScreenshotAnnotation, ScreenshotDocument, tauriApi } from "../../lib/tauriApi";

type Tool = "select" | "rectangle" | "ellipse" | "arrow" | "pen" | "highlighter" | "blur" | "text";

const defaultDocument = (imagePath: string): ScreenshotDocument => ({
	version: 1,
	source: { path: imagePath, width: 1, height: 1 },
	frame: { padding: 48, radius: 18, shadow: 24, background: { kind: "solid", color: "#202124" } },
	annotations: [],
});

export default function ScreenshotEditor() {
	const imagePath = new URLSearchParams(window.location.search).get("imagePath") || "";
	const sidecarPath = imagePath.replace(/\.png$/i, ".screen-recorder.json");
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const imageRef = useRef<HTMLImageElement | null>(null);
	const drawingRef = useRef<{ x: number; y: number; points: Array<{ x: number; y: number }> } | null>(null);
	const [document, setDocument] = useState<ScreenshotDocument>(() => defaultDocument(imagePath));
	const [tool, setTool] = useState<Tool>("select");
	const [imageUrl, setImageUrl] = useState("");
	const [message, setMessage] = useState("");

	useEffect(() => {
		let active = true;
		Promise.all([
			tauriApi.loadScreenshotDocument(sidecarPath),
			tauriApi.getLocalMediaUrl(imagePath),
		]).then(([loaded, media]) => {
			if (!active) return;
			setDocument(loaded);
			setImageUrl(media.url);
		}).catch((error) => setMessage(String(error)));
		return () => { active = false; };
	}, [imagePath, sidecarPath]);

	const draw = useCallback(() => {
		const canvas = canvasRef.current;
		const image = imageRef.current;
		if (!canvas || !image || !image.complete) return;
		const { padding } = document.frame;
		canvas.width = image.naturalWidth + padding * 2;
		canvas.height = image.naturalHeight + padding * 2;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		const background = document.frame.background;
		if (background.kind === "gradient") {
			const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
			gradient.addColorStop(0, background.from); gradient.addColorStop(1, background.to); ctx.fillStyle = gradient;
		} else ctx.fillStyle = background.color;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.save();
		ctx.shadowColor = "rgba(0,0,0,.38)"; ctx.shadowBlur = document.frame.shadow; ctx.shadowOffsetY = 8;
		ctx.beginPath();
		ctx.roundRect(padding, padding, image.naturalWidth, image.naturalHeight, document.frame.radius);
		ctx.clip(); ctx.drawImage(image, padding, padding);
		ctx.restore();
		ctx.lineWidth = 5; ctx.lineCap = "round"; ctx.lineJoin = "round";
		for (const annotation of document.annotations) {
			ctx.strokeStyle = annotation.color || "#ff3b30"; ctx.fillStyle = annotation.color || "#ff3b30";
			if (annotation.type === "rectangle") ctx.strokeRect(padding + annotation.x, padding + annotation.y, annotation.width, annotation.height);
			if (annotation.type === "ellipse") { ctx.beginPath(); ctx.ellipse(padding + annotation.x + annotation.width / 2, padding + annotation.y + annotation.height / 2, Math.abs(annotation.width / 2), Math.abs(annotation.height / 2), 0, 0, Math.PI * 2); ctx.stroke(); }
			if (annotation.type === "arrow") { ctx.beginPath(); ctx.moveTo(padding + annotation.x, padding + annotation.y); ctx.lineTo(padding + annotation.x + annotation.width, padding + annotation.y + annotation.height); ctx.stroke(); }
			if ((annotation.type === "pen" || annotation.type === "highlighter") && annotation.points) { ctx.save(); if (annotation.type === "highlighter") { ctx.globalAlpha = .36; ctx.lineWidth = 18; } ctx.beginPath(); annotation.points.forEach((point, index) => index ? ctx.lineTo(padding + point.x, padding + point.y) : ctx.moveTo(padding + point.x, padding + point.y)); ctx.stroke(); ctx.restore(); }
			if (annotation.type === "blur") { ctx.save(); ctx.beginPath(); ctx.rect(padding + annotation.x, padding + annotation.y, annotation.width, annotation.height); ctx.clip(); ctx.filter = "blur(14px)"; ctx.drawImage(image, padding - 8, padding - 8, image.naturalWidth + 16, image.naturalHeight + 16); ctx.restore(); }
			if (annotation.type === "text" && annotation.text) { ctx.font = "bold 32px sans-serif"; ctx.fillText(annotation.text, padding + annotation.x, padding + annotation.y); }
		}
	}, [document]);

	useEffect(() => { draw(); }, [draw, imageUrl]);

	const pointFromEvent = (event: React.PointerEvent) => {
		const rect = canvasRef.current!.getBoundingClientRect();
		const scale = canvasRef.current!.width / rect.width;
		return { x: (event.clientX - rect.left) * scale - document.frame.padding, y: (event.clientY - rect.top) * scale - document.frame.padding };
	};
	const pointerDown = (event: React.PointerEvent) => {
		if (tool === "select") return;
		const point = pointFromEvent(event);
		if (tool === "text") {
			const text = window.prompt("Texto da anotação");
			if (text) setDocument((current) => ({ ...current, annotations: [...current.annotations, { id: crypto.randomUUID(), type: "text", x: point.x, y: point.y, width: 0, height: 0, text, color: "#ff3b30" }] }));
			return;
		}
		drawingRef.current = { x: point.x, y: point.y, points: [point] };
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	};
	const pointerMove = (event: React.PointerEvent) => { if (drawingRef.current && tool === "pen") drawingRef.current.points.push(pointFromEvent(event)); };
	const pointerUp = (event: React.PointerEvent) => {
		const start = drawingRef.current; drawingRef.current = null;
		if (!start || tool === "select") return;
		const end = pointFromEvent(event);
		const annotation: ScreenshotAnnotation = { id: crypto.randomUUID(), type: tool, x: start.x, y: start.y, width: end.x - start.x, height: end.y - start.y, points: tool === "pen" || tool === "highlighter" ? start.points : undefined, color: tool === "pen" || tool === "highlighter" ? "#ffcc00" : "#ff3b30" };
		setDocument((current) => ({ ...current, annotations: [...current.annotations, annotation] }));
	};

	const save = async () => { await tauriApi.saveScreenshotDocument(sidecarPath, document); setMessage("Salvo"); };
	const renderBytes = async () => new Promise<Uint8Array>((resolve, reject) => canvasRef.current?.toBlob(async (blob) => blob ? resolve(new Uint8Array(await blob.arrayBuffer())) : reject(new Error("export failed")), "image/png"));
	const copy = async () => { await tauriApi.copyScreenshotPng(await renderBytes()); setMessage("Copiado"); };
	const exportImage = async () => { const path = imagePath.replace(/\.png$/i, "-edited.png"); await tauriApi.exportScreenshotPng(await renderBytes(), path); setMessage("Exportado"); };

	return <main className="flex h-full flex-col bg-[hsl(var(--editor-bg))] text-foreground">
		<header className="flex h-14 items-center gap-2 border-b border-white/10 bg-[hsl(var(--editor-header))] px-4">
			<div className="mr-3 text-sm font-semibold">Screenshot Editor</div>
			{(["select", "rectangle", "ellipse", "arrow", "pen", "highlighter", "blur", "text"] as Tool[]).map((value) => <button key={value} onClick={() => setTool(value)} className={`rounded-md px-3 py-1.5 text-xs capitalize ${tool === value ? "bg-blue-500 text-white" : "bg-white/5 text-white/70 hover:bg-white/10"}`}>{value}</button>)}
			<div className="ml-auto flex gap-2"><button onClick={save} className="rounded-md bg-white/10 px-3 py-1.5 text-xs">Salvar</button><button onClick={copy} className="rounded-md bg-blue-500 px-3 py-1.5 text-xs font-medium text-white">Copiar</button><button onClick={exportImage} className="rounded-md bg-white/10 px-3 py-1.5 text-xs">Exportar</button></div>
		</header>
		<section className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-8"><canvas ref={canvasRef} className="max-h-full max-w-full rounded-xl" onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} /></section>
		<div className="flex items-center gap-3 border-t border-white/10 bg-[hsl(var(--editor-panel))] px-4 py-2 text-xs text-white/65"><span>Fundo</span><input aria-label="Cor do fundo" type="color" value={document.frame.background.kind === "solid" ? document.frame.background.color : document.frame.background.from} onChange={(event) => setDocument((current) => ({ ...current, frame: { ...current.frame, background: { kind: "solid", color: event.target.value } } }))} /><button onClick={() => setDocument((current) => ({ ...current, frame: { ...current.frame, background: { kind: "gradient", from: "#2563eb", to: "#9333ea", angle: 45 } } }))} className="rounded bg-white/10 px-2 py-1">Gradiente</button><label className="ml-2">Padding <input className="ml-1 w-20 align-middle" type="range" min="0" max="160" value={document.frame.padding} onChange={(event) => setDocument((current) => ({ ...current, frame: { ...current.frame, padding: Number(event.target.value) } }))} /></label></div>
		<footer className="h-8 border-t border-white/10 px-4 text-xs text-white/50">{message || `Ferramenta: ${tool}`}</footer>
		{imageUrl && <img ref={imageRef} src={imageUrl} onLoad={draw} alt="" className="hidden" />}
	</main>;
}
