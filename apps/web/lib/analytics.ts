import posthog from "posthog-js";

const projectToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
const apiHost = process.env.NEXT_PUBLIC_POSTHOG_HOST;

type IdentifyProperties = Record<string, string | number | boolean | undefined>;

// PostHog hanya aktif bila project token tersedia. Tanpa token, seluruh helper di
// bawah menjadi no-op sehingga pemanggilan identify/reset tidak memicu peringatan
// "You must initialize PostHog before calling ...".
export function initAnalytics(): void {
  if (!projectToken || typeof window === "undefined" || posthog.__loaded) return;
  posthog.init(projectToken, {
    api_host: apiHost,
    defaults: "2026-08-30",
  });
}

export function identifyUser(distinctId: string, properties?: IdentifyProperties): void {
  initAnalytics();
  if (!posthog.__loaded) return;
  posthog.identify(distinctId, properties);
}

export function resetAnalytics(): void {
  initAnalytics();
  if (!posthog.__loaded) return;
  posthog.reset();
}
