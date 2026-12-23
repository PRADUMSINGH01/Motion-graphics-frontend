import { pricingNotes, pricingPlans } from "../data";

export function PricingPage({ onNavigate }: { onNavigate: (href: string) => void }) {
  return (
    <article className="page">
      <header className="page-head">
        <h1>Pricing</h1>
        <p>Basic is 20 finished reels a month. Pro is 50. Both are one person, one laptop, local MP4 export.</p>
      </header>

      <div className="plans">
        {pricingPlans.map((plan) => (
          <section key={plan.id} className={plan.highlighted ? "plan featured" : "plan"} aria-labelledby={`${plan.id}-title`}>
            <h2 id={`${plan.id}-title`}>{plan.name}</h2>
            <p className="plan-audience">{plan.audience}</p>
            <p className="plan-price">{plan.priceLabel}</p>
            <p className="plan-cadence">{plan.cadence}</p>
            <ul>
              {plan.features.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
            <button type="button" className="primary" onClick={() => onNavigate(`/register?plan=${plan.id}`)}>{plan.cta}</button>
          </section>
        ))}
      </div>

      <section className="notes" aria-labelledby="pricing-notes">
        <h2 id="pricing-notes">Before you choose</h2>
        <ul>
          {pricingNotes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </section>
    </article>
  );
}
