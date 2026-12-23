import { outputContract, productDeferred, productIncludes } from "../data";

export function ProductPage({ onNavigate }: { onNavigate: (href: string) => void }) {
  return (
    <article className="page">
      <header className="page-head">
        <h1>What byreel.in is for</h1>
        <p>Short vertical videos. One person at a desk. A finished MP4 at the end of the session.</p>
      </header>

      <div className="product-grid">
        <section aria-labelledby="includes-title">
          <h2 id="includes-title">In the first version</h2>
          <ul className="plain-list">
            {productIncludes.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="contract-title">
          <h2 id="contract-title">The file you export</h2>
          <table>
            <tbody>
              {outputContract.map((item) => (
                <tr key={item.label}>
                  <th scope="row">{item.label}</th>
                  <td>{item.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className="later" aria-labelledby="later-title">
        <h2 id="later-title">Left for later</h2>
        <ul className="later-list">
          {productDeferred.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      <p className="page-cta">
        <button type="button" className="primary" onClick={() => onNavigate("/pricing")}>Compare plans</button>
      </p>
    </article>
  );
}
