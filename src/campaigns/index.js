// @yehgs/icvng-core/campaigns
//
// Shared, platform-neutral helpers for seasonal campaigns (Black Friday,
// Christmas, custom). Web (React DOM) and mobile (React Native) both import
// this, so the two platforms agree on endpoints, price display rules, theme
// tokens, countdown maths and effect limits.
//
// RULE ZERO: NOTHING HERE COMPUTES A PRICE. The server is the only authority
// for discounts (server/services/campaignPricing.js). These helpers only read
// the `campaignPricing` object the API attaches to products / cart lines and
// decide how to present it.

// ── endpoints ────────────────────────────────────────────────────────────────
export const campaignEndpoints = {
  activeCampaign: { url: "/api/campaign/active", method: "get" },
  campaignBySlug: (slug) => ({ url: `/api/campaign/public/${encodeURIComponent(slug)}`, method: "get" }),
  campaignProducts: (slug, params = {}) => ({
    url: `/api/campaign/public/${encodeURIComponent(slug)}/products`,
    method: "get",
    params,
  }),
};

const unwrap = (res) => (res && res.data && res.data.success !== false ? res.data.data ?? null : null);

/**
 * The live campaign for the shopper's storefront country, or null.
 * NEVER throws: a campaign outage must not break browsing or checkout.
 * @returns {Promise<{campaign: object|null, serverTime: string|null, others: object[]}>}
 */
export async function fetchActiveCampaign({ apiClient, language } = {}) {
  const empty = { campaign: null, serverTime: null, others: [] };
  try {
    const res = await apiClient({ ...campaignEndpoints.activeCampaign, ...(language ? { params: { language } } : {}) });
    const data = unwrap(res);
    if (!data) return empty;
    return { campaign: data.campaign || null, serverTime: data.serverTime || null, others: data.others || [], ...data };
  } catch {
    return empty;
  }
}

export async function fetchCampaignLanding({ apiClient, slug }) {
  try {
    return unwrap(await apiClient(campaignEndpoints.campaignBySlug(slug)));
  } catch {
    return null;
  }
}

export async function fetchCampaignProducts({ apiClient, slug, page = 1, limit = 24 }) {
  try {
    const res = await apiClient(campaignEndpoints.campaignProducts(slug, { page, limit }));
    return { products: unwrap(res) || [], pagination: res?.data?.pagination || { page, limit, total: 0, pages: 1 } };
  } catch {
    return { products: [], pagination: { page, limit, total: 0, pages: 1 } };
  }
}

// ── clock & countdown ────────────────────────────────────────────────────────
/** serverTime − clientNow. Add it to Date.now() to get "server now". */
export const getServerClockOffset = (serverTimeIso, clientNowMs = Date.now()) => {
  const t = Date.parse(serverTimeIso);
  return Number.isFinite(t) ? t - clientNowMs : 0;
};

/**
 * @returns {{ expired:boolean, totalMs:number, days:number, hours:number, minutes:number, seconds:number }}
 */
export function getCountdownParts(endsAtIso, offsetMs = 0, nowMs = Date.now()) {
  const end = Date.parse(endsAtIso);
  if (!Number.isFinite(end)) return { expired: true, totalMs: 0, days: 0, hours: 0, minutes: 0, seconds: 0 };
  const totalMs = Math.max(0, end - (nowMs + offsetMs));
  const s = Math.floor(totalMs / 1000);
  return {
    expired: totalMs <= 0,
    totalMs,
    days: Math.floor(s / 86400),
    hours: Math.floor((s % 86400) / 3600),
    minutes: Math.floor((s % 3600) / 60),
    seconds: s % 60,
  };
}

// ── product pricing (read-only) ─────────────────────────────────────────────
/**
 * The server-computed campaign pricing for a product + price option, or null.
 * Returned only when it is a genuine, still-running discount — a badge is never
 * shown after expiry even if a stale response is still in memory.
 */
export function getCampaignPricing(productOrLine, priceOption, { offsetMs = 0, nowMs = Date.now() } = {}) {
  const option = priceOption || productOrLine?.priceOption || "regular";
  const p = productOrLine?.campaignPricing?.[option] ?? (productOrLine?.campaignPricing?.source ? productOrLine.campaignPricing : null);
  if (!p || p.source !== "CAMPAIGN" || !p.isDiscounted) return null;
  if (!(p.finalPrice >= 0) || !(p.originalPrice > p.finalPrice)) return null;
  if (p.campaign?.endsAt && getCountdownParts(p.campaign.endsAt, offsetMs, nowMs).expired) return null;
  return p;
}

/**
 * Presentation facts for a discount badge. The component localises the text
 * (never hard-code English): PERCENT → t("campaign.percentOff", {value}),
 * AMOUNT → formatted amount. `label` is an admin-written override (already
 * localised by the server for the shopper's language).
 */
export function getDiscountBadge(pricing) {
  if (!pricing) return null;
  const isPercent = pricing.rule?.discountType !== "FIXED_AMOUNT";
  return {
    kind: isPercent ? "PERCENT" : "AMOUNT",
    value: isPercent ? Math.round(pricing.discountPercentage) : pricing.discountAmount,
    label: pricing.rule?.label || "",
    campaignType: pricing.campaign?.type || "CUSTOM",
    campaignName: pricing.campaign?.name || "",
    endsAt: pricing.campaign?.endsAt || null,
  };
}

// ── theme ────────────────────────────────────────────────────────────────────
const THEME_COLOR_KEYS = [
  "primaryColor", "secondaryColor", "accentColor", "backgroundColor", "surfaceColor",
  "textColor", "mutedTextColor", "badgeBackground", "badgeText",
];
const HEX = /^#[0-9a-fA-F]{6}$/;

/** Named, validated colour tokens for React Native / JS style objects. Falls back to null per key. */
export function getThemeTokens(theme) {
  if (!theme) return null;
  const colors = {};
  for (const k of THEME_COLOR_KEYS) colors[k.replace(/Color$/, "")] = HEX.test(theme[k]) ? theme[k] : null;
  return {
    colors,
    fontFamily: ["DEFAULT", "SERIF", "SANS"].includes(theme.fontFamily) ? theme.fontFamily : "DEFAULT",
    effect: theme.effectEnabled ? theme.effect || "NONE" : "NONE",
    effectIntensity: clampIntensity(theme.effectIntensity),
    bannerImage: theme.bannerImage || "",
    mobileBannerImage: theme.mobileBannerImage || "",
  };
}

/** CSS custom properties for the web storefront (set on a wrapper element, never as raw CSS from the admin). */
export function themeToCssVars(theme) {
  const t = getThemeTokens(theme);
  if (!t) return {};
  const vars = {};
  for (const [name, value] of Object.entries(t.colors)) if (value) vars[`--campaign-${name.replace(/([A-Z])/g, "-$1").toLowerCase()}`] = value;
  return vars;
}

// ── effects ──────────────────────────────────────────────────────────────────
export const EFFECT_LIMITS = Object.freeze({ minIntensity: 1, maxIntensity: 10, maxParticles: 60 });
const clampIntensity = (v) => Math.min(EFFECT_LIMITS.maxIntensity, Math.max(EFFECT_LIMITS.minIntensity, Math.round(Number(v) || 4)));

/**
 * How many decorative particles to draw and how they move. Returns `enabled:false`
 * (render nothing) for reduced-motion, hidden/background, low-power, or no effect.
 * The caller supplies the platform signals.
 */
export function getEffectSpec({ theme, reducedMotion = false, hidden = false, lowPower = false, areaPx = 800 * 600 } = {}) {
  const t = getThemeTokens(theme);
  if (!t || t.effect === "NONE" || reducedMotion || hidden) return { enabled: false, count: 0 };
  const density = t.effectIntensity / EFFECT_LIMITS.maxIntensity;
  // scale with the screen area (a phone gets fewer than a desktop), always bounded
  const areaFactor = Math.min(1, Math.max(0.35, areaPx / (1200 * 800)));
  let count = Math.round(EFFECT_LIMITS.maxParticles * density * areaFactor);
  if (lowPower) count = Math.round(count / 2);
  count = Math.min(EFFECT_LIMITS.maxParticles, Math.max(4, count));
  return t.effect === "SPARKLE"
    ? { enabled: true, kind: "SPARKLE", count: Math.ceil(count / 2), minSize: 3, maxSize: 7, minDurationMs: 2200, maxDurationMs: 4200 }
    : { enabled: true, kind: t.effect === "SNOWFALL" ? "SNOWFALL" : "PARTICLES", count, minSize: 2, maxSize: 6, minDurationMs: 7000, maxDurationMs: 15000 };
}

// ── checkout ────────────────────────────────────────────────────────────────
/** True when a checkout call failed because the shopper's cart prices are stale (HTTP 409 PRICE_CHANGED). */
export const isPriceChanged = (result) => result?.code === "PRICE_CHANGED" || result?.status === 409;

// ── links ────────────────────────────────────────────────────────────────────
/** Admin-authored CTA targets: internal paths or https only. Anything else → null. */
export function safeCampaignLink(url) {
  if (typeof url !== "string") return null;
  const u = url.trim();
  if (/^\/(?!\/)[^\s]*$/.test(u)) return { internal: true, to: u };
  if (/^https:\/\/[^\s]+$/i.test(u)) return { internal: false, to: u };
  return null;
}
