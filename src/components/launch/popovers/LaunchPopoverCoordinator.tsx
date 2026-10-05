import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import { toast } from "sonner";
import { resizeHudPopover } from "@/lib/hudWindow";

interface LaunchPopoverCoordinatorValue {
	openId: string | null;
	requestOpen: (id: string) => void;
	requestClose: (id: string) => void;
	isOpen: (id: string) => boolean;
}

const LaunchPopoverCoordinatorContext = createContext<LaunchPopoverCoordinatorValue | null>(null);

export function LaunchPopoverCoordinatorProvider({ children }: { children: ReactNode }) {
	const [openId, setOpenId] = useState<string | null>(null);

	const requestedId = useRef<string | null>(null);
	const epoch = useRef(0);
	const collapseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	const requestOpen = useCallback((id: string) => {
		if (collapseTimer.current) clearTimeout(collapseTimer.current);
		const current = ++epoch.current;
		requestedId.current = id;
		void resizeHudPopover(true)
			.then(() => {
				if (current === epoch.current) setOpenId(id);
			})
			.catch((error) => {
				if (current === epoch.current) {
					requestedId.current = null;
					setOpenId(null);
					toast.error(String(error));
					void resizeHudPopover(false).catch(console.warn);
				}
			});
	}, []);

	const requestClose = useCallback((id: string) => {
		if (requestedId.current !== id) return;
		requestedId.current = null;
		epoch.current++;
		setOpenId(null);
		// Keep the native surface until the popover's exit animation finishes.
		collapseTimer.current = setTimeout(() => {
			void resizeHudPopover(false).catch(console.warn);
		}, 200);
	}, []);

	const isOpen = useCallback((id: string) => openId === id, [openId]);

	useEffect(() => {
		const handleBlur = () => {
			if (requestedId.current) requestClose(requestedId.current);
		};
		window.addEventListener("blur", handleBlur);
		return () => {
			window.removeEventListener("blur", handleBlur);
			epoch.current++;
			if (collapseTimer.current) clearTimeout(collapseTimer.current);
			void resizeHudPopover(false).catch(console.warn);
		};
	}, [requestClose]);

	const value = useMemo(
		() => ({
			openId,
			requestOpen,
			requestClose,
			isOpen,
		}),
		[isOpen, openId, requestClose, requestOpen],
	);

	return (
		<LaunchPopoverCoordinatorContext.Provider value={value}>
			{children}
		</LaunchPopoverCoordinatorContext.Provider>
	);
}

export function useLaunchPopoverCoordinator() {
	const context = useContext(LaunchPopoverCoordinatorContext);
	if (!context) {
		throw new Error(
			"useLaunchPopoverCoordinator must be used within LaunchPopoverCoordinatorProvider",
		);
	}
	return context;
}
