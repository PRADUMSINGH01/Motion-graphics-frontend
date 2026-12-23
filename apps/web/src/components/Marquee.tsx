import { useEffect, useRef } from "react";
import { slides } from "../data";

export function Marquee() {
  const track = useRef<HTMLDivElement>(null);
  const loop = [...slides, ...slides];

  useEffect(() => {
    const videos = track.current?.querySelectorAll("video") ?? [];
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    videos.forEach((video) => {
      video.muted = true;
      if (reduce) {
        video.pause();
        return;
      }
      void video.play().catch(() => undefined);
    });
  }, []);

  return (
    <div className="marquee" aria-hidden="true">
      <div className="marquee-track" ref={track}>
        {loop.map((slide, index) => (
          <video
            key={`${slide.id}-${index}`}
            src={slide.src}
            poster={slide.posterSm}
            muted
            loop
            playsInline
            autoPlay
            preload="metadata"
            width={120}
            height={214}
          />
        ))}
      </div>
    </div>
  );
}
