import { beforeEach, describe, expect, it } from "vitest";
import { hasAuthErrors, loginAccount, loginWithGoogle, validateLogin, validateRegister } from "../../apps/web/src/auth";
import { footerNotes, footerProduct, launchFilm, nav, pricingPlans, site, slides } from "../../apps/web/src/data";
import { isGoogleConfigured, parseGoogleCredential } from "../../apps/web/src/google";
import { matchRoute, normalizePath, pageTitle, routes } from "../../apps/web/src/router";

function memoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

describe("site routes", () => {
  it("normalizes trailing slashes and matches known pages", () => {
    expect(normalizePath("/pricing/")).toBe("/pricing");
    expect(matchRoute("/")).toBe("/");
    expect(matchRoute("/product")).toBe("/product");
    expect(matchRoute("/pricing/")).toBe("/pricing");
    expect(matchRoute("/login")).toBe("/login");
    expect(matchRoute("/register")).toBe("/register");
    expect(matchRoute("/register?plan=pro")).toBe("/register");
    expect(matchRoute("/access")).toBe("/register");
    expect(matchRoute("/missing")).toBe("/not-found");
  });

  it("gives every public route a document title", () => {
    for (const route of routes) {
      expect(pageTitle(route).length).toBeGreaterThan(4);
    }
    expect(pageTitle("/")).toContain("byreel.in");
    expect(pageTitle("/not-found")).toContain("not found");
    expect(site.name).toBe("byreel.in");
  });

  it("keeps navbar links pointed at real pages", () => {
    for (const item of nav) {
      expect(routes).toContain(item.href);
    }
  });

  it("keeps footer product links pointed at real pages", () => {
    for (const item of footerProduct) {
      expect(routes).toContain(item.href);
    }
    expect(footerNotes.length).toBeGreaterThan(1);
    expect(site.contactEmail).toBe("PLACEHOLDER_EMAIL");
  });
});

describe("launch film", () => {
  it("keeps the homepage film on a local 16:9 file with a poster", () => {
    expect(launchFilm.src).toBe("/film/launch.mp4");
    expect(launchFilm.poster).toBe("/film/launch.webp");
    expect(launchFilm.posterSm).toBe("/film/launch-sm.webp");
    expect(launchFilm.alt.length).toBeGreaterThan(12);
    expect(launchFilm.caption).toContain("30 seconds");
  });
});

describe("landing slides", () => {
  it("gives every sample reel a local video, poster, and alt text", () => {
    expect(slides.length).toBeGreaterThanOrEqual(4);
    for (const slide of slides) {
      expect(slide.src.startsWith("/slides/")).toBe(true);
      expect(slide.src.endsWith(".mp4")).toBe(true);
      expect(slide.poster.startsWith("/slides/")).toBe(true);
      expect(slide.posterSm.startsWith("/slides/")).toBe(true);
      expect(slide.alt.length).toBeGreaterThan(12);
      expect(slide.caption.length).toBeGreaterThan(2);
    }
  });
});

describe("pricing and accounts", () => {
  it("lists Basic at 20 reels and Pro at 50 reels with researched USD prices", () => {
    expect(site.priceStatus).toBe("LIST");
    expect(pricingPlans.length).toBe(2);
    const basic = pricingPlans.find((plan) => plan.id === "basic");
    const pro = pricingPlans.find((plan) => plan.id === "pro");
    expect(basic?.priceLabel).toBe("$15 / month");
    expect(basic?.audience).toContain("20");
    expect(pro?.priceLabel).toBe("$25 / month");
    expect(pro?.audience).toContain("50");
    expect(pro?.highlighted).toBe(true);
    for (const plan of pricingPlans) {
      expect(plan.features.length).toBeGreaterThan(2);
      expect(plan.cadence).toMatch(/\$\d+/);
      expect(plan.cta.toLowerCase()).not.toContain("request");
    }
  });

  it("rejects incomplete register and login forms and accepts valid ones", () => {
    const badRegister = validateRegister({
      name: "A",
      email: "not-an-email",
      password: "short",
      confirm: "other",
      plan: "team",
    });
    expect(hasAuthErrors(badRegister)).toBe(true);
    expect(badRegister.name).toBe("Enter your name.");
    expect(badRegister.email).toBe("Enter a valid email address.");
    expect(badRegister.password).toBe("Use at least 8 characters.");
    expect(badRegister.confirm).toBe("Passwords do not match.");
    expect(badRegister.plan).toBe("Choose Basic or Pro.");

    const goodRegister = validateRegister({
      name: "Hari",
      email: "hari@example.com",
      password: "longenough",
      confirm: "longenough",
      plan: "basic",
    });
    expect(goodRegister).toEqual({});

    const badLogin = validateLogin({ email: "nope", password: "" });
    expect(badLogin.email).toBe("Enter a valid email address.");
    expect(badLogin.password).toBe("Enter your password.");
    expect(validateLogin({ email: "hari@example.com", password: "longenough" })).toEqual({});
  });
});

describe("google accounts", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", { value: memoryStorage(), configurable: true });
  });

  it("reads a verified Google credential and rejects a broken one", () => {
    const payload = btoa(JSON.stringify({
      email: "Hari@Example.com",
      email_verified: true,
      name: "Hari",
      sub: "google-123",
    }));
    expect(parseGoogleCredential(`aaa.${payload}.bbb`)).toEqual({
      name: "Hari",
      email: "hari@example.com",
      sub: "google-123",
    });
    expect(parseGoogleCredential("not-a-token")).toBeNull();
    expect(isGoogleConfigured("PLACEHOLDER_GOOGLE_CLIENT_ID")).toBe(false);
    expect(isGoogleConfigured("123.apps.googleusercontent.com")).toBe(true);
    expect(site.googleClientId).toBe("PLACEHOLDER_GOOGLE_CLIENT_ID");
  });

  it("creates a local Google session and blocks password login for that account", async () => {
    const created = loginWithGoogle({
      name: "Hari",
      email: "hari@example.com",
      sub: "google-123",
      plan: "pro",
    });
    expect(created.session).toEqual({ name: "Hari", email: "hari@example.com", plan: "pro" });

    const again = loginWithGoogle({
      name: "Hari",
      email: "hari@example.com",
      sub: "google-123",
    });
    expect(again.session?.plan).toBe("pro");

    const passwordAttempt = await loginAccount({ email: "hari@example.com", password: "longenough" });
    expect(passwordAttempt.errors.form).toBe("This account uses Google. Continue with Google.");
  });
});
