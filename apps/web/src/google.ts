import { site } from "./data";

export interface GoogleProfile {
  name: string;
  email: string;
  sub: string;
}

interface GoogleCredentialResponse {
  credential?: string;
}

interface GoogleAccountsId {
  initialize: (config: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      theme?: "outline" | "filled_blue" | "filled_black";
      size?: "large" | "medium" | "small";
      text?: "signin_with" | "signup_with" | "continue_with" | "signin";
      width?: number;
      shape?: "rectangular" | "pill" | "circle" | "square";
    },
  ) => void;
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleAccountsId } };
  }
}

const GIS_SRC = "https://accounts.google.com/gsi/client";

export function googleClientId(): string {
  const fromEnv = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim();
  return fromEnv || site.googleClientId;
}

export function isGoogleConfigured(clientId = googleClientId()): boolean {
  return clientId.endsWith(".apps.googleusercontent.com");
}

export function parseGoogleCredential(credential: string): GoogleProfile | null {
  const payload = credential.split(".")[1];
  if (!payload) return null;
  try {
    const padded = payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "=");
    const json = JSON.parse(atob(padded)) as {
      email?: unknown;
      email_verified?: unknown;
      name?: unknown;
      sub?: unknown;
    };
    if (typeof json.email !== "string" || typeof json.sub !== "string") return null;
    if (json.email_verified === false) return null;
    const email = json.email.trim().toLowerCase();
    const name = typeof json.name === "string" && json.name.trim().length >= 2 ? json.name.trim() : email.split("@")[0] ?? "Google user";
    return { name, email, sub: json.sub };
  } catch {
    return null;
  }
}

export function loadGoogleIdentity(): Promise<GoogleAccountsId> {
  if (window.google?.accounts.id) return Promise.resolve(window.google.accounts.id);
  const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SRC}"]`);
  return new Promise((resolve, reject) => {
    const onReady = () => {
      if (window.google?.accounts.id) resolve(window.google.accounts.id);
      else reject(new Error("Google Identity Services did not load."));
    };
    if (existing) {
      existing.addEventListener("load", onReady, { once: true });
      existing.addEventListener("error", () => reject(new Error("Google Identity Services failed to load.")), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = GIS_SRC;
    script.async = true;
    script.onload = onReady;
    script.onerror = () => reject(new Error("Google Identity Services failed to load."));
    document.head.appendChild(script);
  });
}
