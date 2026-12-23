import { useState, type FormEvent } from "react";
import { clearSession, hasAuthErrors, loginAccount, type AuthErrors, type Session } from "../auth";
import { GoogleButton } from "../components/GoogleButton";

export function LoginPage({
  session,
  onNavigate,
  onSession,
}: {
  session: Session | null;
  onNavigate: (href: string) => void;
  onSession: (session: Session | null) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<AuthErrors>({});
  const [busy, setBusy] = useState(false);

  if (session) {
    return (
      <article className="page narrow">
        <h1>You are signed in</h1>
        <p>{session.name}, {session.email}. Plan on this device: {session.plan === "pro" ? "Pro, 50 reels" : "Basic, 20 reels"}.</p>
        <p className="auth-switch">
          <button
            type="button"
            className="primary"
            onClick={() => {
              clearSession();
              onSession(null);
            }}
          >
            Log out
          </button>
        </p>
      </article>
    );
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const result = await loginAccount({ email, password });
    setBusy(false);
    setErrors(result.errors);
    if (result.session) {
      onSession(result.session);
      return;
    }
    const first = result.errors.email ? "login-email" : result.errors.password ? "login-password" : "login-email";
    if (result.errors.form) return;
    document.getElementById(first)?.focus();
  };

  return (
    <article className="page narrow">
      <header className="page-head">
        <h1>Log in</h1>
        <p>Use the account you created in this browser, or continue with Google. There is no server login yet.</p>
      </header>
      <div className="auth-google">
        <GoogleButton
          onSession={onSession}
          onError={(message) => setErrors({ form: message })}
        />
      </div>
      {errors.form && <p className="field-error" role="alert">{errors.form}</p>}
      <p className="auth-or">or use email</p>
      <form className="auth-form" onSubmit={onSubmit} noValidate>
        <label htmlFor="login-email">
          Email
          <input
            id="login-email"
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? "login-email-error" : undefined}
            onChange={(event) => setEmail(event.target.value)}
          />
          {errors.email && <span className="field-error" id="login-email-error">{errors.email}</span>}
        </label>
        <label htmlFor="login-password">
          Password
          <input
            id="login-password"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            aria-invalid={Boolean(errors.password)}
            aria-describedby={errors.password ? "login-password-error" : undefined}
            onChange={(event) => setPassword(event.target.value)}
          />
          {errors.password && <span className="field-error" id="login-password-error">{errors.password}</span>}
        </label>
        <button type="submit" className="primary" disabled={busy}>Log in</button>
      </form>
      <p className="auth-switch">
        New here?{" "}
        <a
          href="/register"
          onClick={(event) => {
            event.preventDefault();
            onNavigate("/register");
          }}
        >
          Create an account
        </a>
      </p>
    </article>
  );
}
