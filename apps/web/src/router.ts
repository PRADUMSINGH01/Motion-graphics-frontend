import { site } from "./data";

export const routes = ["/", "/product", "/pricing", "/login", "/register"] as const;
export type RoutePath = (typeof routes)[number] | "/not-found";

export function normalizePath(pathname: string): string {
  if (!pathname) return "/";
  const withoutQuery = pathname.split("?")[0] ?? pathname;
  const trimmed = withoutQuery.replace(/\/+$/, "");
  return trimmed.length === 0 ? "/" : trimmed;
}

export function matchRoute(pathname: string): RoutePath {
  const path = normalizePath(pathname);
  if (path === "/access") return "/register";
  return (routes as readonly string[]).includes(path) ? (path as RoutePath) : "/not-found";
}

export function pageTitle(route: RoutePath): string {
  switch (route) {
    case "/":
      return `${site.name}: 60-second vertical editor`;
    case "/product":
      return `Product — ${site.name}`;
    case "/pricing":
      return `Pricing — ${site.name}`;
    case "/login":
      return `Log in — ${site.name}`;
    case "/register":
      return `Create an account — ${site.name}`;
    default:
      return `Page not found — ${site.name}`;
  }
}
