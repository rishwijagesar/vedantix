import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const [workerConfig, metaPixel, consentUi, root] = await Promise.all([
  read("src/lib/partytown-config.ts"),
  read("src/components/MetaPixel.jsx"),
  read("src/components/CookieConsent.jsx"),
  read("src/routes/__root.tsx"),
]);

assert.match(workerConfig, /only defines the Meta initializer/i);
assert.doesNotMatch(
  workerConfig,
  /if \(!location\.pathname\.startsWith\('\/admin'\)[\s\S]*fbq\('track', 'PageView'\)/,
  "Meta PageView must not be emitted from the unconditional worker bootstrap",
);
assert.match(metaPixel, /consent !== "granted"/);
assert.doesNotMatch(metaPixel, /<noscript/);
assert.match(consentUi, />\s*Weigeren\s*</);
assert.match(consentUi, />\s*Accepteren\s*</);
assert.match(root, /<CookieConsent \/>/);

// The pixel must use the Meta dataset "Vedantix website", never the Meta app ID.
assert.match(metaPixel, /"1652008742881340"/);
assert.doesNotMatch(metaPixel, /2100259704034137/);

// Every lead form reports a lead, and only after the server confirmed storage.
for (const path of ["src/components/QuickLeadForm.jsx", "src/components/intake/ScanIntake.jsx", "src/pages/Contact.jsx"]) {
  assert.match(await read(path), /await submitContactEnquiry\([\s\S]*?\);\s*trackLead\(/, `${path} must track after storage`);
}

// Lead events: silent without consent, one event with only the label after consent.
const { trackLead } = await import("../src/lib/lead-tracking.js");
const calls = [];
let stored = null;
globalThis.window = { localStorage: { getItem: () => stored }, fbq: (...args) => calls.push(args) };
trackLead("Bedrijfsscan");
stored = "denied";
trackLead("Bedrijfsscan");
assert.equal(calls.length, 0, "No lead event without marketing consent");
stored = "granted";
trackLead("Bedrijfsscan");
assert.deepEqual(calls, [["track", "Lead", { content_name: "Bedrijfsscan" }]]);
delete globalThis.window;

console.log("Marketing tracking remains gated behind explicit browser consent.");
