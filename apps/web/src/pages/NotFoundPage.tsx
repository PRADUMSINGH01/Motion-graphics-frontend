export function NotFoundPage({ onNavigate }: { onNavigate: (href: string) => void }) {
  return (
    <article className="page narrow">
      <h1>That page is not here</h1>
      <p>The address does not match a byreel.in page.</p>
      <button type="button" className="primary" onClick={() => onNavigate("/")}>Back to the start</button>
    </article>
  );
}
