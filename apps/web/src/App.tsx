import { useEffect, useState } from "react";
import { clearSession, readSession, type Session } from "./auth";
import { Footer } from "./components/Footer";
import { Nav } from "./components/Nav";
import { HomePage } from "./pages/HomePage";
import { LoginPage } from "./pages/LoginPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { PricingPage } from "./pages/PricingPage";
import { ProductPage } from "./pages/ProductPage";
import { RegisterPage } from "./pages/RegisterPage";
import { matchRoute, pageTitle, type RoutePath } from "./router";

function currentRoute(): RoutePath {
  return matchRoute(window.location.pathname);
}

export function App() {
  const [route, setRoute] = useState<RoutePath>(currentRoute);
  const [session, setSession] = useState<Session | null>(() => readSession());

  useEffect(() => {
    const onPop = () => setRoute(currentRoute());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (window.location.pathname.replace(/\/+$/, "") === "/access") {
      window.history.replaceState({}, "", "/register");
      setRoute("/register");
    }
  }, []);

  useEffect(() => {
    document.title = pageTitle(route);
    window.scrollTo(0, 0);
  }, [route]);

  const go = (href: string) => {
    const url = new URL(href, window.location.origin);
    if (url.pathname === window.location.pathname && url.search === window.location.search) return;
    window.history.pushState({}, "", href);
    setRoute(matchRoute(href));
  };

  const authRoute = route === "/login" || route === "/register";
  const [showStickyCta, setShowStickyCta] = useState(route !== "/");

  useEffect(() => {
    if (authRoute) {
      setShowStickyCta(false);
      return;
    }
    if (route !== "/") {
      setShowStickyCta(true);
      return;
    }
    const target = document.querySelector(".hero-actions");
    if (!target) {
      setShowStickyCta(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setShowStickyCta(!entry?.isIntersecting),
      { threshold: 0.4 },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [authRoute, route]);

  return (
    <div className={authRoute ? "site" : "site has-mobile-cta"}>
      <a className="skip" href="#content">Skip to content</a>
      <Nav
        route={route}
        session={session}
        onNavigate={go}
        onLogout={() => {
          clearSession();
          setSession(null);
          go("/");
        }}
      />
      <main id="content">
        {route === "/" && <HomePage session={session} onNavigate={go} />}
        {route === "/product" && <ProductPage onNavigate={go} />}
        {route === "/pricing" && <PricingPage onNavigate={go} />}
        {route === "/login" && <LoginPage session={session} onNavigate={go} onSession={setSession} />}
        {route === "/register" && <RegisterPage session={session} onNavigate={go} onSession={setSession} />}
        {route === "/not-found" && <NotFoundPage onNavigate={go} />}
      </main>
      <Footer session={session} onNavigate={go} />
      {!authRoute && showStickyCta && (
        <div className="mobile-cta">
          <button type="button" className="cta-lg" onClick={() => go(session ? "/login" : "/register")}>
            {session ? "Your account" : "Create account"}
          </button>
        </div>
      )}
    </div>
  );
}
