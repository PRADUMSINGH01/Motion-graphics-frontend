import type { Session } from "../auth";
import { LaunchFilm } from "../components/LaunchFilm";
import { Marquee } from "../components/Marquee";
import { ReelGate } from "../components/ReelGate";
import { SlideShow } from "../components/SlideShow";
import { outputContract, workflow } from "../data";

export function HomePage({ session, onNavigate }: { session: Session | null; onNavigate: (href: string) => void }) {
  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <h1 id="hero-title">
            <span className="hero-line">One minute.</span>
            <span className="hero-line hero-line-accent">Vertical.</span>
            <span className="hero-line">In the browser.</span>
          </h1>
          <p className="hero-lead">Cut a 60-second vertical reel on the laptop. Preview and export stay on the machine.</p>
          <div className="hero-actions">
            <button type="button" className="primary cta-lg" onClick={() => onNavigate(session ? "/login" : "/register")}>
              {session ? "Your account" : "Create account"}
            </button>
            <button type="button" className="text-cta" onClick={() => onNavigate("/pricing")}>See pricing</button>
          </div>
          <p className="hero-note">Basic is 20 finished reels a month. Pro is 50.</p>
        </div>
        <ReelGate />
      </section>

      <LaunchFilm />

      <Marquee />

      <SlideShow />

      <section className="specs" aria-labelledby="specs-title">
        <h2 id="specs-title">What the file is</h2>
        <dl>
          {outputContract.map((item) => (
            <div key={item.label}>
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="workflow" aria-labelledby="workflow-title">
        <h2 id="workflow-title">Clip in. File out.</h2>
        <ol>
          {workflow.map((item, index) => (
            <li key={item.step} className={`step step-${index + 1}`}>
              <span>{item.step}</span>
              <h3>{item.title}</h3>
              <p>{item.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="close" aria-labelledby="close-title">
        <div className="close-inner">
          <div>
            <h2 id="close-title">Made for a laptop session.</h2>
            <p>{session ? `Signed in as ${session.email}.` : "Create an account, then pick Basic or Pro."}</p>
          </div>
          <div className="close-actions">
            <button type="button" className="primary cta-lg" onClick={() => onNavigate(session ? "/login" : "/register")}>
              {session ? "Your account" : "Create account"}
            </button>
            <button type="button" className="text-cta" onClick={() => onNavigate("/pricing")}>See pricing</button>
          </div>
        </div>
      </section>
    </>
  );
}
