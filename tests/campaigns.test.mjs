// Run: node tests/campaigns.test.mjs [path-to-dist/campaigns/index.js]
import assert from "node:assert/strict";
const mod = await import(process.argv[2] || "../src/campaigns/index.js");
const { getCountdownParts, getServerClockOffset, getCampaignPricing, getDiscountBadge, getThemeTokens, themeToCssVars, getEffectSpec, isPriceChanged, safeCampaignLink, fetchActiveCampaign, campaignEndpoints } = mod;
let n = 0; const t = (name, fn) => { fn(); n++; console.log("  ✓", name); };
const ta = async (name, fn) => { await fn(); n++; console.log("  ✓", name); };

const NOW = Date.parse("2026-11-27T12:00:00Z");
const pricing = (over = {}) => ({ source: "CAMPAIGN", isDiscounted: true, originalPrice: 50000, finalPrice: 40000, discountAmount: 10000, discountPercentage: 20, rule: { discountType: "PERCENTAGE", label: "" }, campaign: { type: "BLACK_FRIDAY", name: "Black Friday", endsAt: "2026-11-30T23:59:59Z" }, ...over });

t("countdown breaks down days/hours/min/sec", () => { const c = getCountdownParts("2026-11-29T14:30:15Z", 0, NOW); assert.deepEqual([c.days, c.hours, c.minutes, c.seconds, c.expired], [2, 2, 30, 15, false]); });
t("countdown uses the SERVER clock, not a wrong device clock", () => { const device = NOW - 3 * 3600_000; const off = getServerClockOffset("2026-11-27T12:00:00Z", device); const c = getCountdownParts("2026-11-27T13:00:00Z", off, device); assert.equal(c.hours, 1); });
t("countdown never goes negative / expired flag", () => { const c = getCountdownParts("2026-11-01T00:00:00Z", 0, NOW); assert.deepEqual([c.expired, c.totalMs], [true, 0]); assert.equal(getCountdownParts("garbage").expired, true); });
t("pricing: returned only for a real running campaign discount", () => {
  const p = { campaignPricing: { regular: pricing() } };
  assert.equal(getCampaignPricing(p, "regular", { nowMs: NOW }).finalPrice, 40000);
  assert.equal(getCampaignPricing(p, "3weeks", { nowMs: NOW }), null, "other price option has none");
  assert.equal(getCampaignPricing({}, "regular"), null);
});
t("pricing: stale response after expiry shows NO badge", () => assert.equal(getCampaignPricing({ campaignPricing: { regular: pricing() } }, "regular", { nowMs: Date.parse("2026-12-01T00:00:01Z") }), null));
t("pricing: never shows a false strikethrough (original must exceed final)", () => assert.equal(getCampaignPricing({ campaignPricing: { regular: pricing({ originalPrice: 40000 }) } }, "regular", { nowMs: NOW }), null));
t("pricing: non-campaign sources are ignored", () => assert.equal(getCampaignPricing({ campaignPricing: { regular: pricing({ source: "PRODUCT_DISCOUNT" }) } }, "regular", { nowMs: NOW }), null));
t("pricing: cart-line shape (single pricing object) also works", () => assert.equal(getCampaignPricing({ campaignPricing: pricing() }, "regular", { nowMs: NOW }).finalPrice, 40000));
t("badge facts: percent vs amount, custom label", () => {
  assert.deepEqual(getDiscountBadge(pricing()).kind, "PERCENT"); assert.equal(getDiscountBadge(pricing()).value, 20);
  const a = getDiscountBadge(pricing({ rule: { discountType: "FIXED_AMOUNT", label: "₦10k off" } })); assert.deepEqual([a.kind, a.value, a.label], ["AMOUNT", 10000, "₦10k off"]);
  assert.equal(getDiscountBadge(null), null);
});
t("theme tokens: invalid colours become null, never passed through", () => {
  const tk = getThemeTokens({ primaryColor: "#185B42", textColor: "red", backgroundColor: "url(javascript:1)", effect: "SNOWFALL", effectEnabled: true, effectIntensity: 99, fontFamily: "Comic" });
  assert.equal(tk.colors.primary, "#185B42"); assert.equal(tk.colors.text, null); assert.equal(tk.colors.background, null);
  assert.equal(tk.effectIntensity, 10); assert.equal(tk.fontFamily, "DEFAULT");
});
t("css vars only contain validated hex values", () => { const v = themeToCssVars({ primaryColor: "#185B42", badgeBackground: "#8E2638", textColor: "expression(1)" }); assert.deepEqual(v, { "--campaign-primary": "#185B42", "--campaign-badge-background": "#8E2638" }); });
t("effect: disabled for reduced-motion, hidden tab, effect off, or NONE", () => {
  const theme = { effect: "SNOWFALL", effectEnabled: true, effectIntensity: 6 };
  assert.equal(getEffectSpec({ theme, reducedMotion: true }).enabled, false);
  assert.equal(getEffectSpec({ theme, hidden: true }).enabled, false);
  assert.equal(getEffectSpec({ theme: { ...theme, effectEnabled: false } }).enabled, false);
  assert.equal(getEffectSpec({ theme: { ...theme, effect: "NONE" } }).enabled, false);
  assert.equal(getEffectSpec({}).enabled, false);
});
t("effect: particle count is bounded, scales with intensity/area, halves on low power", () => {
  const theme = { effect: "SNOWFALL", effectEnabled: true, effectIntensity: 10 };
  const big = getEffectSpec({ theme, areaPx: 1920 * 1080 }); assert.ok(big.enabled && big.count <= 60 && big.count >= 4);
  const phone = getEffectSpec({ theme, areaPx: 390 * 844 }); assert.ok(phone.count < big.count);
  assert.ok(getEffectSpec({ theme, areaPx: 1920 * 1080, lowPower: true }).count < big.count);
  const low = getEffectSpec({ theme: { ...theme, effectIntensity: 1 } }); assert.ok(low.count < big.count);
  assert.equal(getEffectSpec({ theme: { ...theme, effect: "SPARKLE" } }).kind, "SPARKLE");
});
t("PRICE_CHANGED detection", () => { assert.equal(isPriceChanged({ code: "PRICE_CHANGED" }), true); assert.equal(isPriceChanged({ status: 409 }), true); assert.equal(isPriceChanged({ success: false, message: "x" }), false); });
t("safe links: internal path or https only", () => {
  assert.deepEqual(safeCampaignLink("/campaign/black-friday"), { internal: true, to: "/campaign/black-friday" });
  assert.equal(safeCampaignLink("https://i-coffee.ng/x").internal, false);
  for (const bad of ["javascript:alert(1)", "//evil.com", "http://x.com", "data:text/html,x", "", null, " /a b"]) assert.equal(safeCampaignLink(bad), null, String(bad));
});
t("endpoints", () => { assert.equal(campaignEndpoints.activeCampaign.url, "/api/campaign/active"); assert.equal(campaignEndpoints.campaignBySlug("a b").url, "/api/campaign/public/a%20b"); });
await ta("fetchActiveCampaign never throws — outage degrades to 'no campaign'", async () => {
  const r = await fetchActiveCampaign({ apiClient: async () => { throw new Error("boom"); } });
  assert.deepEqual(r, { campaign: null, serverTime: null, others: [] });
  const ok = await fetchActiveCampaign({ apiClient: async () => ({ data: { success: true, data: { campaign: { id: 1 }, serverTime: "x", others: [] } } }) });
  assert.equal(ok.campaign.id, 1);
});
console.log(`\n${n} passed`);
