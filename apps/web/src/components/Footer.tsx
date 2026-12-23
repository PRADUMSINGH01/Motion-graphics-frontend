import type { Session } from "../auth";
import { footerNotes, footerProduct, site } from "../data";

export function Footer({
  session,
  onNavigate,
}: {
  session: Session | null;
  onNavigate: (href: string) => void;
}) {
  const go = (href: string) => (event: { preventDefault: () => void }) => {
    event.preventDefault();
    onNavigate(href);
  };

  return (
    <footer className="footer">
      <div className="footer-inner">
        <div className="footer-brand">
          <a className="brand" href="/" onClick={go("/")}>
            <img src="/favicon.svg" alt="" width={28} height={28} />
            <span>{site.name}</span>
          </a>
          <p>{site.tagline}</p>
        </div>

        <nav className="footer-col" aria-label="Product">
          <p className="footer-label">Product</p>
          {footerProduct.map((item) => (
            <a key={item.href} href={item.href} onClick={go(item.href)}>
              {item.label}
            </a>
          ))}
        </nav>

        <nav className="footer-col" aria-label="Account">
          <p className="footer-label">Account</p>
          {session ? (
            <a href="/login" onClick={go("/login")}>
              {session.name}
            </a>
          ) : (
            <>
              <a href="/login" onClick={go("/login")}>
                Log in
              </a>
              <a href="/register" onClick={go("/register")}>
                Register
              </a>
            </>
          )}
        </nav>

        <div className="footer-col">
          <p className="footer-label">Contact</p>
          <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>
        </div>
      </div>

      <div className="footer-base">
        <p>© 2026 {site.name}</p>
        <ul>
          {footerNotes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </div>
    </footer>
  );
}
