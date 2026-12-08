/**
 * Offers creative may name. FOUNDERS75 and FOUNDERS50 are retired (owner direction 2026-12-08) and are not live offers.
 * INTELFOUNDING is unchanged in Stripe and is not an offer the team may advertise.
 */
export const liveOffers = Object.freeze({});

export const offerCodes = Object.freeze(Object.keys(liveOffers));
export const offerFor = code => (typeof code === 'string' ? liveOffers[code.trim().toUpperCase()] ?? null : null);
