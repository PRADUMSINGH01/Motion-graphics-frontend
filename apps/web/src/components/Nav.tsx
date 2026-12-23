import { useEffect, useId, useState } from "react";
import type { Session } from "../auth";
import { nav, site } from "../data";
import type { RoutePath } from "../router";

export function Nav({
  route,
  session,
  onNavigate,
  onLogout,
}: {
  route: RoutePath;
  session: Session | null;
  onNavigate: (href: string) => void;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const menuId = useId();

  useEffect(() => {
    setOpen(false);
  }, [route]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.body.classList.add("menu-open");
    document.getElementById("content")?.setAttribute("inert", "");
    document.querySelector(".footer")?.setAttribute("inert", "");
    document.querySelector(".mobile-cta")?.setAttribute("inert", "");
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.classList.remove("menu-open");
      document.getElementById("content")?.removeAttribute("inert");
      document.querySelector(".footer")?.removeAttribute("inert");
      document.querySelector(".mobile-cta")?.removeAttribute("inert");
    };
  }, [open]);

  const go = (href: string) => {
    setOpen(false);
    onNavigate(href);
  };

  return (
    <header className={scrolled ? "nav is-scrolled" : "nav"}>
      <div className="nav-inner">
        <a
          className="brand"
          href="/"
          onClick={(event) => {
            event.preventDefault();
            go("/");
          }}
        >
          <img src="/favicon.svg" alt="" width={28} height={28} />
          <span>{site.name}</span>
        </a>
        <button
          type="button"
          className="nav-toggle"
          aria-expanded={open}
          aria-controls={menuId}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Close" : "Menu"}
        </button>
        <nav id={menuId} className={open ? "nav-links open" : "nav-links"} aria-label="Primary">
          <div className="nav-pages">
            {nav.map((item) => (
              <a
                key={item.href}
                href={item.href}
                aria-current={route === item.href ? "page" : undefined}
                onClick={(event) => {
                  event.preventDefault();
                  go(item.href);
                }}
              >
                {item.label}
              </a>
            ))}
          </div>
          <div className="nav-account">
            {session ? (
              <>
                <a
                  href="/login"
                  aria-current={route === "/login" ? "page" : undefined}
                  onClick={(event) => {
                    event.preventDefault();
                    go("/login");
                  }}
                >
                  {session.name}
                </a>
                <button type="button" className="nav-cta" onClick={() => { setOpen(false); onLogout(); }}>
                  Log out
                </button>
              </>
            ) : (
              <>
                <a
                  href="/login"
                  aria-current={route === "/login" ? "page" : undefined}
                  onClick={(event) => {
                    event.preventDefault();
                    go("/login");
                  }}
                >
                  Log in
                </a>
                <button
                  type="button"
                  className="nav-cta"
                  aria-current={route === "/register" ? "page" : undefined}
                  onClick={() => go("/register")}
                >
                  Register
                </button>
              </>
            )}
          </div>
        </nav>
      </div>
    </header>
  );
}
