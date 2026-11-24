import { Component, type ErrorInfo, type ReactNode, useState } from "react";
import { useI18n } from "@/contexts/I18nContext";
import { appErrorRing, describeError, formatErrorDetails } from "@/lib/errorRing";

type FallbackProps = {
	title: string;
	/** Provided for panel boundaries; the root boundary reloads instead. */
	onRestart?: () => void;
	onReload?: () => void;
	compact?: boolean;
};

function ErrorFallback({ title, onRestart, onReload, compact }: FallbackProps) {
	const { t } = useI18n();
	const [copied, setCopied] = useState(false);
	const copyDetails = async () => {
		try {
			await navigator.clipboard.writeText(formatErrorDetails(appErrorRing.list()));
			setCopied(true);
		} catch {
			setCopied(false);
		}
	};
	const buttonClass =
		"rounded-[5px] bg-neutral-800 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-neutral-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] dark:bg-white dark:text-black dark:hover:bg-white/90";
	return (
		<div
			role="alert"
			className={`flex h-full w-full flex-col items-center justify-center gap-3 p-4 text-center text-foreground ${compact ? "min-h-0" : "min-h-[8rem]"}`}
		>
			<div className="text-sm text-destructive">{title}</div>
			<div className="flex flex-wrap items-center justify-center gap-2">
				{onRestart && (
					<button type="button" className={buttonClass} onClick={onRestart}>
						{t("common.errorBoundary.restartPanel")}
					</button>
				)}
				{onReload && (
					<button type="button" className={buttonClass} onClick={onReload}>
						{t("common.errorBoundary.reloadEditor")}
					</button>
				)}
				<button type="button" className={buttonClass} onClick={copyDetails}>
					{copied
						? t("common.errorBoundary.copied")
						: t("common.errorBoundary.copyDetails")}
				</button>
			</div>
		</div>
	);
}

type BoundaryProps = {
	/** Stable id used in the error record, e.g. "preview". */
	name: string;
	children: ReactNode;
	/** Root boundary: offers a full reload instead of a panel restart. */
	root?: boolean;
	compact?: boolean;
};

type BoundaryState = { failed: boolean; generation: number };

/**
 * Keeps a render error inside one panel. "Restart panel" remounts only the
 * children, so the rest of the editor and its state stay alive.
 */
export class PanelErrorBoundary extends Component<BoundaryProps, BoundaryState> {
	state: BoundaryState = { failed: false, generation: 0 };

	static getDerivedStateFromError(): Partial<BoundaryState> {
		return { failed: true };
	}

	componentDidCatch(error: unknown, info: ErrorInfo) {
		const described = describeError(error);
		appErrorRing.push({
			source: `${this.props.root ? "root" : "panel"}:${this.props.name}`,
			message: described.message,
			stack: described.stack ?? info.componentStack ?? undefined,
		});
		console.error(`[waylo] ${this.props.name} crashed`, error, info.componentStack);
	}

	private restart = () => {
		this.setState((state) => ({ failed: false, generation: state.generation + 1 }));
	};

	private reload = () => window.location.reload();

	render() {
		if (this.state.failed) {
			return (
				<PanelFallbackTitle
					name={this.props.name}
					root={this.props.root}
					compact={this.props.compact}
					onRestart={this.restart}
					onReload={this.reload}
				/>
			);
		}
		return (
			<div style={{ display: "contents" }} key={this.state.generation}>
				{this.props.children}
			</div>
		);
	}
}

function PanelFallbackTitle({
	name,
	root,
	compact,
	onRestart,
	onReload,
}: {
	name: string;
	root?: boolean;
	compact?: boolean;
	onRestart: () => void;
	onReload: () => void;
}) {
	const { t } = useI18n();
	const title = root
		? t("common.errorBoundary.rootTitle")
		: t("common.errorBoundary.panelTitle", undefined, {
				panel: t(`common.errorBoundary.panels.${name}`),
			});
	return (
		<ErrorFallback
			title={title}
			compact={compact}
			onRestart={root ? undefined : onRestart}
			onReload={root ? onReload : undefined}
		/>
	);
}
