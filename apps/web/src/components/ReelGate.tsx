import { useEffect, useRef, type PointerEvent } from "react";
import { slides } from "../data";
import { ReelClip } from "./ReelClip";

const heroReel = slides[0] ?? slides[1];

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `00:${String(total).padStart(2, "0")}`;
}

export function ReelGate() {
  const stage = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const end = useRef<HTMLSpanElement>(null);
  const clip = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = clip.current;
    if (!video) return;
    let frame = 0;
    const tick = () => {
      const duration = video.duration || 6;
      const progress = duration > 0 ? video.currentTime / duration : 0;
      if (bar.current) bar.current.style.width = `${Math.max(4, progress * 100)}%`;
      if (clock.current) clock.current.textContent = formatClock(video.currentTime);
      if (end.current) end.current.textContent = formatClock(duration);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  const tilt = (event: PointerEvent<HTMLDivElement>) => {
    const node = stage.current;
    if (!node || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const box = node.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    node.style.transform = `rotateX(${(-y * 8).toFixed(2)}deg) rotateY(${(x * 10).toFixed(2)}deg)`;
  };

  const resetTilt = () => {
    if (stage.current) stage.current.style.transform = "";
  };

  return (
    <figure className="gate">
      <div
        className="gate-stage"
        ref={stage}
        onPointerMove={tilt}
        onPointerLeave={resetTilt}
      >
        <div className="gate-offset">
          <div className="gate-frame">
            <ReelClip
              src={heroReel.src}
              poster={heroReel.poster}
              label={heroReel.alt}
              loop
              videoRef={clip}
            />
            <div className="gate-ui" aria-hidden="true">
              <div className="gate-progress">
                <span ref={bar} />
              </div>
              <div className="gate-times">
                <span className="gate-time" ref={clock}>00:00</span>
                <span className="gate-end" ref={end}>00:08</span>
              </div>
            </div>
          </div>
          <span className="gate-crop gate-crop-tl" aria-hidden="true" />
          <span className="gate-crop gate-crop-tr" aria-hidden="true" />
          <span className="gate-crop gate-crop-bl" aria-hidden="true" />
          <span className="gate-crop gate-crop-br" aria-hidden="true" />
        </div>
      </div>
      <figcaption>Edited sample reel. 1080 × 1920. Titles, captions, and a finish card.</figcaption>
    </figure>
  );
}
