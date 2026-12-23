export interface Account {
  name: string;
  email: string;
  plan: "basic" | "pro";
  provider: "password" | "google";
  salt?: string;
  hash?: string;
  googleSub?: string;
}

export interface Session {
  name: string;
  email: string;
  plan: "basic" | "pro";
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  confirm: string;
  plan: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface AuthErrors {
  name?: string;
  email?: string;
  password?: string;
  confirm?: string;
  plan?: string;
  form?: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const usersKey = "reel.users";
const sessionKey = "reel.session";

function readUsers(): Account[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(usersKey) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const user = entry as Partial<Account>;
      if (typeof user.email !== "string" || typeof user.name !== "string") return [];
      const plan = user.plan === "pro" ? "pro" : "basic";
      const provider = user.provider === "google" || (!user.hash && user.googleSub) ? "google" : "password";
      return [{
        name: user.name,
        email: user.email,
        plan,
        provider,
        salt: user.salt,
        hash: user.hash,
        googleSub: user.googleSub,
      }];
    });
  } catch {
    return [];
  }
}

function writeUsers(users: Account[]) {
  localStorage.setItem(usersKey, JSON.stringify(users));
}

export function readSession(): Session | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(sessionKey) ?? "null") as Session | null;
    if (!parsed || typeof parsed.email !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeSession(session: Session) {
  localStorage.setItem(sessionKey, JSON.stringify(session));
}

export function clearSession() {
  localStorage.removeItem(sessionKey);
}

export function validateRegister(input: RegisterInput): AuthErrors {
  const errors: AuthErrors = {};
  if (input.name.trim().length < 2) errors.name = "Enter your name.";
  if (!EMAIL.test(input.email.trim())) errors.email = "Enter a valid email address.";
  if (input.password.length < 8) errors.password = "Use at least 8 characters.";
  if (input.confirm !== input.password) errors.confirm = "Passwords do not match.";
  if (input.plan !== "basic" && input.plan !== "pro") errors.plan = "Choose Basic or Pro.";
  return errors;
}

export function validateLogin(input: LoginInput): AuthErrors {
  const errors: AuthErrors = {};
  if (!EMAIL.test(input.email.trim())) errors.email = "Enter a valid email address.";
  if (input.password.length === 0) errors.password = "Enter your password.";
  return errors;
}

export function hasAuthErrors(errors: AuthErrors): boolean {
  return Object.keys(errors).length > 0;
}

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  return toHex(await crypto.subtle.digest("SHA-256", data));
}

function newSalt(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return toHex(bytes.buffer);
}

export async function registerAccount(input: RegisterInput): Promise<{ session?: Session; errors: AuthErrors }> {
  const errors = validateRegister(input);
  if (hasAuthErrors(errors)) return { errors };

  const email = input.email.trim().toLowerCase();
  const users = readUsers();
  if (users.some((user) => user.email === email)) {
    return { errors: { email: "An account with this email already exists on this device." } };
  }

  const salt = newSalt();
  const hash = await hashPassword(input.password, salt);
  const plan = input.plan === "pro" ? "pro" : "basic";
  const account: Account = {
    name: input.name.trim(),
    email,
    plan,
    provider: "password",
    salt,
    hash,
  };
  users.push(account);
  writeUsers(users);
  const session = { name: account.name, email: account.email, plan: account.plan };
  writeSession(session);
  return { session, errors: {} };
}

export async function loginAccount(input: LoginInput): Promise<{ session?: Session; errors: AuthErrors }> {
  const errors = validateLogin(input);
  if (hasAuthErrors(errors)) return { errors };

  const email = input.email.trim().toLowerCase();
  const user = readUsers().find((account) => account.email === email);
  if (!user) return { errors: { form: "Email or password is wrong." } };
  if (!user.hash || !user.salt) {
    return { errors: { form: "This account uses Google. Continue with Google." } };
  }

  const hash = await hashPassword(input.password, user.salt);
  if (hash !== user.hash) return { errors: { form: "Email or password is wrong." } };

  const session = { name: user.name, email: user.email, plan: user.plan };
  writeSession(session);
  return { session, errors: {} };
}

export function loginWithGoogle(input: {
  name: string;
  email: string;
  sub: string;
  plan?: "basic" | "pro";
}): { session?: Session; errors: AuthErrors } {
  const email = input.email.trim().toLowerCase();
  if (!EMAIL.test(email) || input.sub.trim().length === 0) {
    return { errors: { form: "Google did not return a usable account." } };
  }

  const users = readUsers();
  const existing = users.find((account) => account.email === email || account.googleSub === input.sub);
  if (existing) {
    existing.googleSub = input.sub;
    if (existing.provider !== "password") existing.provider = "google";
    if (input.name.trim().length >= 2) existing.name = input.name.trim();
    writeUsers(users);
    const session = { name: existing.name, email: existing.email, plan: existing.plan };
    writeSession(session);
    return { session, errors: {} };
  }

  const plan = input.plan === "pro" ? "pro" : "basic";
  const account: Account = {
    name: input.name.trim().length >= 2 ? input.name.trim() : email,
    email,
    plan,
    provider: "google",
    googleSub: input.sub,
  };
  users.push(account);
  writeUsers(users);
  const session = { name: account.name, email: account.email, plan: account.plan };
  writeSession(session);
  return { session, errors: {} };
}
