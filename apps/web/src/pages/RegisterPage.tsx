import { useState, type FormEvent } from "react";
import { hasAuthErrors, registerAccount, type AuthErrors, type Session } from "../auth";
import { GoogleButton } from "../components/GoogleButton";

function planFromUrl(): "basic" | "pro" {
  return new URLSearchParams(window.location.search).get("plan") === "pro" ? "pro" : "basic";
}

export function RegisterPage({
  session,
  onNavigate,
  onSession,
}: {
  session: Session | null;
  onNavigate: (href: string) => void;
  onSession: (session: Session | null) => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [plan, setPlan] = useState<"basic" | "pro">(planFromUrl);
  const [errors, setErrors] = useState<AuthErrors>({});
  const [busy, setBusy] = useState(false);

  if (session) {
    return (
      <article className="page narrow">
        <h1>You already have an account on this device</h1>
        <p>Signed in as {session.email}. {session.plan === "pro" ? "Pro, 50 reels." : "Basic, 20 reels."}</p>
        <p className="auth-switch">
          <button type="button" className="primary" onClick={() => onNavigate("/")}>Back to the start</button>
        </p>
      </article>
    );
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const result = await registerAccount({ name, email, password, confirm, plan });
    setBusy(false);
    setErrors(result.errors);
    if (result.session) {
      onSession(result.session);
      onNavigate("/login");
      return;
    }
    const first = result.errors.name
      ? "register-name"
      : result.errors.email
        ? "register-email"
        : result.errors.password
          ? "register-password"
          : result.errors.confirm
            ? "register-confirm"
            : "register-plan";
    document.getElementById(first)?.focus();
  };

  return (
    <article className="page narrow">
      <header className="page-head">
        <h1>Create an account</h1>
        <p>Accounts stay in this browser until a server login is connected. Passwords are hashed on this device.</p>
      </header>
      <fieldset className="auth-plan">
        <legend>Plan</legend>
        <label className="choice">
          <input
            id="register-plan"
            type="radio"
            name="plan"
            checked={plan === "basic"}
            onChange={() => setPlan("basic")}
          />
          Basic, 20 reels
        </label>
        <label className="choice">
          <input type="radio" name="plan" checked={plan === "pro"} onChange={() => setPlan("pro")} />
          Pro, 50 reels
        </label>
      </fieldset>
      <div className="auth-google">
        <GoogleButton
          plan={plan}
          onSession={(next) => {
            onSession(next);
            onNavigate("/login");
          }}
          onError={(message) => setErrors({ form: message })}
        />
      </div>
      {errors.form && <p className="field-error" role="alert">{errors.form}</p>}
      <p className="auth-or">or create with email</p>
      <form className="auth-form" onSubmit={onSubmit} noValidate>
        <label htmlFor="register-name">
          Name
          <input
            id="register-name"
            name="name"
            autoComplete="name"
            value={name}
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? "register-name-error" : undefined}
            onChange={(event) => setName(event.target.value)}
          />
          {errors.name && <span className="field-error" id="register-name-error">{errors.name}</span>}
        </label>
        <label htmlFor="register-email">
          Email
          <input
            id="register-email"
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? "register-email-error" : undefined}
            onChange={(event) => setEmail(event.target.value)}
          />
          {errors.email && <span className="field-error" id="register-email-error">{errors.email}</span>}
        </label>
        <label htmlFor="register-password">
          Password
          <input
            id="register-password"
            name="password"
            type="password"
            autoComplete="new-password"
            value={password}
            aria-invalid={Boolean(errors.password)}
            aria-describedby={errors.password ? "register-password-error" : undefined}
            onChange={(event) => setPassword(event.target.value)}
          />
          {errors.password && <span className="field-error" id="register-password-error">{errors.password}</span>}
        </label>
        <label htmlFor="register-confirm">
          Confirm password
          <input
            id="register-confirm"
            name="confirm"
            type="password"
            autoComplete="new-password"
            value={confirm}
            aria-invalid={Boolean(errors.confirm)}
            aria-describedby={errors.confirm ? "register-confirm-error" : undefined}
            onChange={(event) => setConfirm(event.target.value)}
          />
          {errors.confirm && <span className="field-error" id="register-confirm-error">{errors.confirm}</span>}
        </label>
        {errors.plan && <span className="field-error" id="register-plan-error">{errors.plan}</span>}
        <button type="submit" className="primary" disabled={busy}>Create account</button>
      </form>
      <p className="auth-switch">
        Already registered?{" "}
        <a
          href="/login"
          onClick={(event) => {
            event.preventDefault();
            onNavigate("/login");
          }}
        >
          Log in
        </a>
      </p>
    </article>
  );
}
