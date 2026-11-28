import assert from "node:assert/strict";
import test from "node:test";

import {
  cartTokenFromSetCookies,
  normalizeReferralCode,
  planReferral,
  REFERRAL_APPLIED_COOKIE,
  REFERRAL_ATTRIBUTE,
  REFERRAL_COOKIE,
  withReferral,
} from "../app/lib/referral.ts";

function request(path: string, cookie?: string) {
  return new Request(`https://shop.example${path}`, {
    headers: cookie ? { cookie } : {},
  });
}

function cookieValue(setCookie: string): string {
  return decodeURIComponent(setCookie.split(";")[0]!.split("=").slice(1).join("="));
}

function fakeClient(result: unknown = { data: { cartAttributesUpdate: { cart: { id: "c" }, userErrors: [] } } }) {
  const calls: Array<{ variables: unknown }> = [];
  return {
    calls,
    client: {
      graphql: async (_query: unknown, options: { variables: unknown }) => {
        calls.push(options);
        if (result instanceof Error) throw result;
        return result;
      },
    } as never,
  };
}

test("normalizes and validates referral codes", () => {
  assert.equal(normalizeReferralCode("  northline-mark "), "NORTHLINE-MARK");
  assert.equal(normalizeReferralCode("A_1"), "A_1");
  assert.equal(normalizeReferralCode(""), null);
  assert.equal(normalizeReferralCode("<script>"), null);
  assert.equal(normalizeReferralCode("x".repeat(65)), null);
  assert.equal(normalizeReferralCode(null), null);
});

test("reads the cart token from a Set-Cookie header", () => {
  assert.equal(
    cartTokenFromSetCookies(["other=1; Path=/", "cart=abc%3Fkey%3Dxyz; Path=/; SameSite=Lax"]),
    "abc?key=xyz",
  );
  assert.equal(cartTokenFromSetCookies(["other=1"]), null);
});

test("?ref= sets the referral cookie; nothing to apply without a cart", () => {
  const plan = planReferral(request("/products/mug?ref=northline-mark"), []);
  assert.equal(plan.code, "NORTHLINE-MARK");
  assert.equal(plan.applyTo, null);
  assert.equal(plan.setCookies.length, 1);
  assert.match(plan.setCookies[0]!, new RegExp(`^${REFERRAL_COOKIE}=NORTHLINE-MARK;`));
  assert.match(plan.setCookies[0]!, /HttpOnly/);
  assert.match(plan.setCookies[0]!, /Secure/);
});

test("ignores an invalid ?ref= and keeps the stored referral", () => {
  const plan = planReferral(request("/?ref=%3Cbad%3E", `${REFERRAL_COOKIE}=OLD`), []);
  assert.equal(plan.code, "OLD");
  assert.deepEqual(plan.setCookies, []);
});

test("a new ?ref= replaces the stored one (last click wins)", () => {
  const plan = planReferral(request("/?ref=new", `${REFERRAL_COOKIE}=OLD`), []);
  assert.equal(plan.code, "NEW");
  assert.equal(plan.setCookies.length, 1);
});

test("applies the referral to a cart created by this response", () => {
  const plan = planReferral(request("/api/cart", `${REFERRAL_COOKIE}=NORTHLINE-MARK`), [
    "cart=tok123; Path=/; SameSite=Lax; Max-Age=1209600",
  ]);
  assert.equal(plan.applyTo?.cartId, "gid://shopify/Cart/tok123");
  assert.equal(plan.applyTo?.code, "NORTHLINE-MARK");
  assert.equal(cookieValue(plan.applyTo!.markerCookie), "tok123|NORTHLINE-MARK");
});

test("applies once per cart and code, then stops", () => {
  const cookies = `${REFERRAL_COOKIE}=NORTHLINE-MARK; cart=tok123`;
  assert.ok(planReferral(request("/", cookies), []).applyTo);
  const applied = `${cookies}; ${REFERRAL_APPLIED_COOKIE}=${encodeURIComponent("tok123|NORTHLINE-MARK")}`;
  assert.equal(planReferral(request("/", applied), []).applyTo, null);
  // A different code for the same cart is applied again.
  assert.ok(planReferral(request("/?ref=other", applied), []).applyTo);
});

test("withReferral writes the cart attribute and sets the marker", async () => {
  const { client, calls } = fakeClient();
  const response = await withReferral(
    request("/", `${REFERRAL_COOKIE}=NORTHLINE-MARK; cart=tok123`),
    new Response("ok"),
    client,
  );
  assert.deepEqual(calls[0]?.variables, {
    cartId: "gid://shopify/Cart/tok123",
    attributes: [{ key: REFERRAL_ATTRIBUTE, value: "NORTHLINE-MARK" }],
  });
  const setCookies = response.headers.getSetCookie();
  assert.equal(setCookies.length, 1);
  assert.match(setCookies[0]!, new RegExp(`^${REFERRAL_APPLIED_COOKIE}=`));
  assert.equal(await response.text(), "ok");
});

test("a failed write keeps the response and retries next time (no marker)", async () => {
  for (const result of [
    new Error("network down"),
    { data: { cartAttributesUpdate: { cart: null, userErrors: [{ message: "Cart not found" }] } } },
    { data: null, errors: [{ message: "boom" }] },
  ]) {
    const { client } = fakeClient(result);
    const original = console.error;
    console.error = () => {};
    try {
      const response = await withReferral(
        request("/", `${REFERRAL_COOKIE}=NORTHLINE-MARK; cart=tok123`),
        new Response("ok", { status: 200 }),
        client,
      );
      assert.equal(response.status, 200);
      assert.deepEqual(response.headers.getSetCookie(), []);
    } finally {
      console.error = original;
    }
  }
});

test("withReferral leaves the response untouched when there is no referral", async () => {
  const { client, calls } = fakeClient();
  const original = new Response("ok");
  assert.equal(await withReferral(request("/", "cart=tok123"), original, client), original);
  assert.equal(calls.length, 0);
});

test("keeps existing Set-Cookie headers and works on immutable headers", async () => {
  const { client } = fakeClient();
  const routeResponse = Response.redirect("https://shop.example/cart", 303);
  const response = await withReferral(request("/?ref=mark", "cart=tok1"), routeResponse, client);
  assert.equal(response.status, 303);
  assert.equal(response.headers.getSetCookie().length, 2);
});
