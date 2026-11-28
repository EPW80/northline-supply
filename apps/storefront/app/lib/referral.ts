// Referral capture (task 6 subtask): `?ref=CODE` → first-party cookie → cart
// attribute `referral_code`. Shopify copies cart attributes onto the order as
// `note_attributes`, which the embedded app's `orders/create` webhook reads
// to attribute the order (apps/shopify-app/app/lib/order-webhook.ts).
//
// Flow, all in the root middleware:
// 1. A request with a valid `?ref=` sets the `nl_ref` cookie (30 days). The
//    latest referral link wins (last click).
// 2. Whenever a cart exists (from the request's `cart` cookie, or one the
//    cart handler just created on the first add), and the referral hasn't
//    been written to *that* cart yet, the middleware runs
//    `cartAttributesUpdate` and sets the `nl_ref_cart` marker cookie. The
//    marker means each cart gets one extra mutation, not one per request.
//
// Hydrogen's cart handler creates the cart on the first add with no hook for
// attributes, so step 2 runs on the response of that `/api/cart` request,
// before the shopper can reach checkout.
//
// Note: `cartAttributesUpdate` replaces the cart's attribute list. The
// storefront sets no other cart attributes; merge here if that changes.

import { gql } from "@shopify/hydrogen";

import type { RequestStorefrontClient } from "./storefront";

export const REFERRAL_PARAM = "ref";
/** Must match REFERRAL_ATTRIBUTE in apps/shopify-app/app/lib/order-webhook.ts. */
export const REFERRAL_ATTRIBUTE = "referral_code";
export const REFERRAL_COOKIE = "nl_ref";
export const REFERRAL_APPLIED_COOKIE = "nl_ref_cart";
export const REFERRAL_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

const CART_COOKIE = "cart";
const CART_GID_PREFIX = "gid://shopify/Cart/";
const REFERRAL_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,63}$/;

/**
 * Normalize a referral code the same way `normalizeReferralCode` in
 * packages/db does (trim + uppercase), and reject anything that isn't a
 * plausible code so arbitrary input never reaches the cart.
 */
export function normalizeReferralCode(raw: string | null | undefined): string | null {
  const code = raw?.trim().toUpperCase();
  return code && REFERRAL_CODE_PATTERN.test(code) ? code : null;
}

export function parseCookieHeader(header: string | null): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const part of header?.split(";") ?? []) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    if (!name || cookies.has(name)) continue;
    const value = part.slice(index + 1).trim();
    try {
      cookies.set(name, decodeURIComponent(value));
    } catch {
      cookies.set(name, value);
    }
  }
  return cookies;
}

/** The cart token from a `Set-Cookie: cart=…` header, if the response sets one. */
export function cartTokenFromSetCookies(setCookies: readonly string[]): string | null {
  for (const header of setCookies) {
    const [pair] = header.split(";");
    const token = parseCookieHeader(pair ?? null).get(CART_COOKIE);
    if (token) return token;
  }
  return null;
}

export function cartGid(token: string): string {
  return token.startsWith(CART_GID_PREFIX) ? token : `${CART_GID_PREFIX}${token}`;
}

function appliedMarker(cartToken: string, code: string): string {
  return `${cartToken}|${code}`;
}

function serializeCookie(name: string, value: string, secure: boolean): string {
  return [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    `Max-Age=${REFERRAL_MAX_AGE_SECONDS}`,
    "SameSite=Lax",
    "HttpOnly",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

export type ReferralPlan = {
  /** The referral to use for this request, or null when there is none. */
  code: string | null;
  /** `Set-Cookie` values to add to the response. */
  setCookies: string[];
  /** The cart to write the attribute to, when it hasn't been written yet. */
  applyTo: { cartId: string; code: string; markerCookie: string } | null;
};

/**
 * Decide what to do for one request/response pair. Pure, so it can be tested
 * without a Storefront API.
 */
export function planReferral(request: Request, responseSetCookies: readonly string[]): ReferralPlan {
  const url = new URL(request.url);
  const secure = url.protocol === "https:";
  const cookies = parseCookieHeader(request.headers.get("cookie"));

  const fromQuery = normalizeReferralCode(url.searchParams.get(REFERRAL_PARAM));
  const fromCookie = normalizeReferralCode(cookies.get(REFERRAL_COOKIE));
  const code = fromQuery ?? fromCookie;

  const setCookies: string[] = [];
  if (fromQuery && fromQuery !== fromCookie) {
    setCookies.push(serializeCookie(REFERRAL_COOKIE, fromQuery, secure));
  }
  if (!code) return { code: null, setCookies, applyTo: null };

  // A cart created by this response takes precedence over the request's cart.
  const cartToken = cartTokenFromSetCookies(responseSetCookies) ?? cookies.get(CART_COOKIE) ?? null;
  if (!cartToken) return { code, setCookies, applyTo: null };

  const marker = appliedMarker(cartToken, code);
  if (cookies.get(REFERRAL_APPLIED_COOKIE) === marker) {
    return { code, setCookies, applyTo: null };
  }

  return {
    code,
    setCookies,
    applyTo: {
      cartId: cartGid(cartToken),
      code,
      markerCookie: serializeCookie(REFERRAL_APPLIED_COOKIE, marker, secure),
    },
  };
}

export const REFERRAL_CART_ATTRIBUTES_MUTATION = gql(`
  mutation ReferralCartAttributesUpdate($cartId: ID!, $attributes: [AttributeInput!]!) {
    cartAttributesUpdate(cartId: $cartId, attributes: $attributes) {
      cart {
        id
      }
      userErrors {
        message
      }
    }
  }
`);

type GraphqlClient = Pick<RequestStorefrontClient, "graphql">;

/** Write the referral attribute to a cart. Returns false (and logs) on failure. */
export async function writeReferralAttribute(
  storefrontClient: GraphqlClient,
  cartId: string,
  code: string,
): Promise<boolean> {
  try {
    const { data, errors } = await storefrontClient.graphql(REFERRAL_CART_ATTRIBUTES_MUTATION, {
      variables: { cartId, attributes: [{ key: REFERRAL_ATTRIBUTE, value: code }] },
    });
    const userErrors = data?.cartAttributesUpdate?.userErrors ?? [];
    if (errors?.length || userErrors.length || !data?.cartAttributesUpdate?.cart) {
      console.error("Referral cart attribute update failed", {
        errors: [...(errors ?? []), ...userErrors].map((error) => error.message),
      });
      return false;
    }
    return true;
  } catch (error) {
    console.error("Referral cart attribute update failed", error);
    return false;
  }
}

/**
 * Apply the referral plan to a response: write the cart attribute when
 * needed and add the cookies. Never fails the request; a failed write is
 * retried on the next request because the marker cookie isn't set.
 */
export async function withReferral(
  request: Request,
  response: Response,
  storefrontClient: GraphqlClient,
): Promise<Response> {
  const plan = planReferral(request, response.headers.getSetCookie());
  const setCookies = [...plan.setCookies];

  if (plan.applyTo) {
    const written = await writeReferralAttribute(storefrontClient, plan.applyTo.cartId, plan.applyTo.code);
    if (written) setCookies.push(plan.applyTo.markerCookie);
  }
  if (setCookies.length === 0) return response;

  // Responses from route handlers can have immutable headers; copy them.
  const headers = new Headers(response.headers);
  for (const cookie of setCookies) headers.append("set-cookie", cookie);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
