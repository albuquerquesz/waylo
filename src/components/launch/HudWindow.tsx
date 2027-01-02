import type { CSSProperties } from "react";
import { Toaster } from "../ui/sonner";
import { LaunchWindow } from "./LaunchWindow";

// The window is barely taller than the bar, so messages use the free strip above it. They
// never take clicks: behind them are Record, Stop and Cancel.
const TOAST_STYLE = { "--width": "min(820px, calc(100vw - 16px))" } as CSSProperties;

export default function HudWindow() {
	return (
		<>
			<LaunchWindow />
			<Toaster
				className="pointer-events-none"
				position="top-center"
				offset={4}
				mobileOffset={4}
				visibleToasts={1}
				style={TOAST_STYLE}
				toastOptions={{
					classNames: {
						toast: "!pointer-events-none !px-3 !py-1.5 !text-[11px] !leading-[15px] !gap-1.5",
						content: "!gap-0 min-w-0",
						title: "line-clamp-1 [&:last-child]:line-clamp-2",
						description: "line-clamp-1",
					},
				}}
			/>
		</>
	);
}
