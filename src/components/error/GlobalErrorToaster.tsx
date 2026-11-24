import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useI18n } from "@/contexts/I18nContext";
import { appErrorRing, createRateLimiter } from "@/lib/errorRing";

/** Shows at most one error toast per 30 s for new uncaught errors. */
export function GlobalErrorToaster() {
	const { t } = useI18n();
	const tRef = useRef(t);
	tRef.current = t;
	useEffect(() => {
		const limiter = createRateLimiter();
		return appErrorRing.subscribe((_entry, isNew) => {
			if (isNew && limiter.tryAcquire()) {
				toast.error(tRef.current("common.errorBoundary.toast"));
			}
		});
	}, []);
	return null;
}
