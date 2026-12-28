import { readMarketingConsent } from "./marketing-consent";

/**
 * Reports a lead to Meta and Google Analytics. Call this only after the server confirmed
 * storage. Sends nothing without marketing consent, and only a fixed form label:
 * never form answers or contact details.
 */
export function trackLead(label) {
  if (typeof window === "undefined" || readMarketingConsent() !== "granted") return;
  try {
    if (typeof window.fbq === "function") window.fbq("track", "Lead", { content_name: label });
  } catch {
    /* ignore */
  }
  try {
    if (typeof window.gtag === "function")
      window.gtag("event", "generate_lead", { lead_topic: label });
  } catch {
    /* ignore */
  }
}
