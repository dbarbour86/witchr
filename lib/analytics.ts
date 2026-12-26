export type AnalyticsEventName =
  | "spell_finder_started"
  | "spell_finder_category_selected"
  | "spell_finder_result_viewed"
  | "ritual_viewed"
  | "ritual_related_clicked"
  | "tarot_spread_viewed"
  | "problem_hub_viewed"
  | "email_placeholder_submitted"
  | "tarot_cta_click"
  | "sanctum_enter"
  | "sign_up"
  | "tarot_reading_started"
  | "tarot_reading_completed";

export interface AnalyticsEventProps {
  category?: string;
  ritualSlug?: string;
  tarotSlug?: string;
  hubSlug?: string;
  source?: string;
  cta_location?: string;
  destination?: string;
  reading_type?: "daily" | "three_card";
  method?: "email" | "google";
  [key: string]: string | number | boolean | undefined;
}

export interface UtmAttribution {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  landing_path?: string;
}

const UTM_STORAGE_KEY = "witchr_utm_attribution";
const UTM_COOKIE_NAME = "witchr_utm_attribution";
const DEDUPE_STORAGE_KEY = "witchr_analytics_dedupe";

const ALLOWED_EVENT_KEYS = new Set([
  "category",
  "ritualSlug",
  "tarotSlug",
  "hubSlug",
  "source",
  "cta_location",
  "destination",
  "reading_type",
  "method",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "landing_path",
]);

const memoryDedupe = new Set<string>();

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const prefix = `${name}=`;
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return null;
}

function writeCookie(name: string, value: string, maxAgeSeconds = 60 * 60 * 24 * 7): void {
  if (typeof document === "undefined") return;
  const isSecure = typeof window !== "undefined" && window.location.protocol === "https:";
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax${isSecure ? "; Secure" : ""}`;
}

/**
 * Captures UTM campaign parameters from the current URL and persists them
 * across client navigation and OAuth/auth redirects via sessionStorage + SameSite cookie.
 */
export function captureUtmAttribution(): UtmAttribution | null {
  if (typeof window === "undefined") return null;

  try {
    const params = new URLSearchParams(window.location.search);
    const utmKeys: (keyof UtmAttribution)[] = [
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_content",
      "utm_term",
    ];

    const incoming: UtmAttribution = {};
    let hasUtm = false;

    for (const key of utmKeys) {
      const val = params.get(key)?.trim();
      if (val) {
        incoming[key] = val.slice(0, 120);
        hasUtm = true;
      }
    }

    if (hasUtm) {
      incoming.landing_path = window.location.pathname;
      const serialized = JSON.stringify(incoming);
      try {
        sessionStorage.setItem(UTM_STORAGE_KEY, serialized);
      } catch {}
      writeCookie(UTM_COOKIE_NAME, serialized);
      return incoming;
    }

    return getUtmAttribution();
  } catch {
    return null;
  }
}

/**
 * Reads persisted UTM attribution from sessionStorage or fallback cookie.
 */
export function getUtmAttribution(): UtmAttribution | null {
  if (typeof window === "undefined") return null;

  try {
    let raw: string | null = null;
    try {
      raw = sessionStorage.getItem(UTM_STORAGE_KEY);
    } catch {}

    if (!raw) {
      raw = readCookie(UTM_COOKIE_NAME);
      if (raw) {
        try {
          sessionStorage.setItem(UTM_STORAGE_KEY, raw);
        } catch {}
      }
    }

    if (!raw) return null;
    const parsed = JSON.parse(raw) as UtmAttribution;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function sanitizeProps(
  props?: AnalyticsEventProps,
  utm?: UtmAttribution | null
): Record<string, string | number | boolean> {
  const merged: Record<string, unknown> = {
    ...(utm || {}),
    ...(props || {}),
  };

  const clean: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(merged)) {
    if (!ALLOWED_EVENT_KEYS.has(key)) continue;
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      clean[key] = value;
    }
  }
  return clean;
}

/**
 * Lightweight analytics event dispatcher.
 * Dispatches privacy-safe events to Google Analytics 4 (gtag) and Plausible if loaded,
 * enriched with non-PII UTM campaign attribution.
 */
export function trackEvent(
  eventName: AnalyticsEventName,
  props?: AnalyticsEventProps
): void {
  if (typeof window === "undefined") return;

  const utm = getUtmAttribution();
  const payload = sanitizeProps(props, utm);

  const win = window as unknown as {
    plausible?: (event: string, options?: { props?: Record<string, unknown> }) => void;
    gtag?: (command: string, action: string, params?: Record<string, unknown>) => void;
  };

  if (typeof win.gtag === "function") {
    win.gtag("event", eventName, payload);
  }

  if (typeof win.plausible === "function") {
    win.plausible(eventName, { props: payload });
  }

  if (
    process.env.NODE_ENV === "development" &&
    typeof localStorage !== "undefined" &&
    localStorage.getItem("witchr_debug_analytics") === "true"
  ) {
    // eslint-disable-next-line no-console
    console.debug(`[Witchr Analytics] ${eventName}`, payload);
  }
}

/**
 * Dispatches an analytics event at most once per browser session for a given dedupeKey.
 */
export function trackEventOnce(
  dedupeKey: string,
  eventName: AnalyticsEventName,
  props?: AnalyticsEventProps
): void {
  if (typeof window === "undefined") return;

  if (memoryDedupe.has(dedupeKey)) return;

  try {
    const raw = sessionStorage.getItem(DEDUPE_STORAGE_KEY);
    const seen: string[] = raw ? JSON.parse(raw) : [];
    if (Array.isArray(seen) && seen.includes(dedupeKey)) {
      memoryDedupe.add(dedupeKey);
      return;
    }
    seen.push(dedupeKey);
    sessionStorage.setItem(DEDUPE_STORAGE_KEY, JSON.stringify(seen.slice(-50)));
  } catch {}

  memoryDedupe.add(dedupeKey);
  trackEvent(eventName, props);
}
