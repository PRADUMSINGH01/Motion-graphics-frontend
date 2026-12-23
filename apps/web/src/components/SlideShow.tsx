import { useRef, useState } from "react";
import { slides } from "../data";
import { ReelClip } from "./ReelClip";

export function SlideShow() {
  const [index, setIndex] = useState(1);
  const touchX = useRef<number | null>(null);
  const slide = slides[index] ?? slides[0];

  const go = (next: number) => {
    const count = slides.length;
    setIndex((next + count) % count);
  };

  return (
    <section className="slides" aria-labelledby="slides-title">
      <div className="slides-copy">
        <h2 id="slides-title">Edited sample reels.</h2>
        <p>Landing samples with titles, captions, and a finish card. Street, stage, food, a desk cut. The editor is built for short vertical clips like these.</p>
        <p className="slides-count" aria-live="polite">
          {String(index + 1).padStart(2, "0")} / {String(slides.length).padStart(2, "0")}
        </p>
        <div className="slides-controls">
          <button type="button" onClick={() => go(index - 1)}>Previous reel</button>
          <button type="button" className="primary" onClick={() => go(index + 1)}>Next reel</button>
        </div>
      </div>

      <div
        className="slides-stage"
        onTouchStart={(event) => {
          touchX.current = event.changedTouches[0]?.clientX ?? null;
        }}
        onTouchEnd={(event) => {
          const start = touchX.current;
          const end = event.changedTouches[0]?.clientX;
          touchX.current = null;
          if (start == null || end == null) return;
          if (end - start > 40) go(index - 1);
          if (start - end > 40) go(index + 1);
        }}
      >
        <figure className="slides-frame">
          <div className="slides-offset">
            <ReelClip
              key={slide.id}
              src={slide.src}
              poster={slide.poster}
              label={slide.alt}
              onEnded={() => go(index + 1)}
            />
          </div>
          <figcaption>{slide.caption}</figcaption>
        </figure>
        <div className="slides-thumbs" role="tablist" aria-label="Sample reels">
          {slides.map((item, itemIndex) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={itemIndex === index}
              className={itemIndex === index ? "thumb active" : "thumb"}
              onClick={() => setIndex(itemIndex)}
            >
              <img src={item.posterSm} alt="" width={72} height={128} loading="lazy" />
              <span className="sr-only">{item.caption}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
