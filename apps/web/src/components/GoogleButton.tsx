import { useEffect, useRef, useState } from "react";
import { loginWithGoogle, type Session } from "../auth";
import { googleClientId, isGoogleConfigured, loadGoogleIdentity, parseGoogleCredential } from "../google";

export function GoogleButton({
  plan,
  onSession,
  onError,
}: {
  plan?: "basic" | "pro";
  onSession: (session: Session) => void;
  onError: (message: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const onSessionRef = useRef(onSession);
  const onErrorRef = useRef(onError);
  const planRef = useRef(plan);
  const [failed, setFailed] = useState(false);
  const clientId = googleClientId();
  const configured = isGoogleConfigured(clientId);

  onSessionRef.current = onSession;
  onErrorRef.current = onError;
  planRef.current = plan;

  useEffect(() => {
    if (!configured || !host.current) return;
    let cancelled = false;
    const parent = host.current;
    loadGoogleIdentity()
      .then((gis) => {
        if (cancelled) return;
        gis.initialize({
          client_id: clientId,
          callback: (response) => {
            const profile = response.credential ? parseGoogleCredential(response.credential) : null;
            if (!profile) {
              onErrorRef.current("Google did not return a usable account.");
              return;
            }
            const result = loginWithGoogle({ ...profile, plan: planRef.current });
            if (result.session) onSessionRef.current(result.session);
            else onErrorRef.current(result.errors.form ?? "Google login failed.");
          },
        });
        parent.replaceChildren();
        gis.renderButton(parent, {
          theme: "filled_black",
          size: "large",
          text: "continue_with",
          width: Math.max(parent.clientWidth, 280),
          shape: "rectangular",
        });
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
          onErrorRef.current("Google login could not load.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, configured]);

  if (!configured || failed) {
    return (
      <button
        type="button"
        className="google-fallback"
        onClick={() =>
          onError(
            configured
              ? "Google login could not load."
              : "Google login needs a client ID. Set VITE_GOOGLE_CLIENT_ID, then reload.",
          )
        }
      >
        <svg className="google-mark" viewBox="0 0 48 48" aria-hidden="true">
          <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
          <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
          <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
          <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
        </svg>
        Continue with Google
      </button>
    );
  }

  return <div className="google-btn" ref={host} />;
}
