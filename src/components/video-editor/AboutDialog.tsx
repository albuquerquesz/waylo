import { ArrowSquareOut as ExternalLink, Info } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import { useScopedT } from "@/contexts/I18nContext";
import { APP_HEADER_ICON_BUTTON_CLASS, openExternalLink } from "./TutorialHelp";

const WAYLO_REPO_URL = "https://github.com/albuquerquesz/waylo";
const RECORDLY_REPO_URL = "https://github.com/webadderallorg/Recordly";

export function AboutDialog() {
	const t = useScopedT("editor");
	const openFailed = t("feedback.openFailed", "Failed to open link.");

	return (
		<Dialog>
			<DialogTrigger asChild>
				<Button
					variant="ghost"
					size="sm"
					className={APP_HEADER_ICON_BUTTON_CLASS}
					title={t("about.trigger", "About Waylo")}
					aria-label={t("about.trigger", "About Waylo")}
				>
					<Info className="h-3.5 w-3.5" />
				</Button>
			</DialogTrigger>
			<DialogContent className="max-w-lg bg-editor-dialog border-foreground/10 [&>button]:text-muted-foreground [&>button:hover]:text-foreground">
				<DialogHeader>
					<DialogTitle className="text-xl font-semibold text-foreground">
						{t("about.title", "About Waylo")}
					</DialogTitle>
					<DialogDescription className="text-muted-foreground">
						{t(
							"about.description",
							"Screen recorder and screenshot editor for Arch Linux with Hyprland and Wayland.",
						)}
					</DialogDescription>
				</DialogHeader>
				<div className="mt-4 space-y-3 text-sm text-foreground/90">
					<p>
						{t(
							"about.credits",
							"Waylo is derived from Recordly, by webadderall. Recordly started as a fork of OpenScreen, by Siddharth Vaddem (2025). Waylo is an independent project and is not affiliated with or endorsed by Recordly.",
						)}
					</p>
					<p>
						{t(
							"about.license",
							"Licensed under the GNU AGPL v3. The part derived from OpenScreen keeps its MIT license notice. Source code is available in the repository.",
						)}
					</p>
					<div className="flex flex-wrap gap-2 pt-1">
						<Button
							type="button"
							variant="outline"
							onClick={() => void openExternalLink(WAYLO_REPO_URL, openFailed)}
							className="border-foreground/10 bg-foreground/5 text-foreground hover:bg-foreground/10 hover:text-foreground"
						>
							{t("about.repository", "Waylo repository")}
							<ExternalLink className="ml-2 h-3.5 w-3.5" />
						</Button>
						<Button
							type="button"
							variant="outline"
							onClick={() => void openExternalLink(RECORDLY_REPO_URL, openFailed)}
							className="border-foreground/10 bg-foreground/5 text-foreground hover:bg-foreground/10 hover:text-foreground"
						>
							{t("about.original", "Original project")}
							<ExternalLink className="ml-2 h-3.5 w-3.5" />
						</Button>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
}
