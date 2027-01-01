import { type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";

type ButtonProps = ComponentProps<"button">;
const buttons = vi.hoisted(() => [] as ButtonProps[]);

// Tests run without a DOM: the props of every button are recorded while React renders to text.
async function recordButtons<T extends object>(importRuntime: () => Promise<T>) {
	const runtime = await importRuntime();
	const record =
		(create: (type: unknown, props: ButtonProps, ...rest: unknown[]) => unknown) =>
		(type: unknown, props: ButtonProps, ...rest: unknown[]) => {
			if (type === "button" || props?.role === "button") buttons.push(props);
			return create(type, props, ...rest);
		};
	return Object.fromEntries(
		Object.entries(runtime).map(([name, value]) => [
			name,
			name.startsWith("jsx") ? record(value) : value,
		]),
	);
}
vi.mock("react/jsx-runtime", recordButtons);
vi.mock("react/jsx-dev-runtime", recordButtons);

/** Renders an element and returns its HTML and the props of its buttons, in order. */
export function renderButtons(element: ReactElement) {
	buttons.length = 0;
	const html = renderToStaticMarkup(element);
	return { html, buttons: [...buttons] };
}
