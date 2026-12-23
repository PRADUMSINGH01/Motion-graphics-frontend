import { useEffect, useRef, useState } from "react";
import { launchFilm } from "../data";

export function LaunchFilm() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(true);
  const [muted, setMuted] = useState(true);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    video.muted = true;
    video.defaultMuted = true;
    const sync = () => {
      setPaused(video.paused);
      setMuted(video.muted);
    };
    video.addEventListener("play", sync);
    video.addEventListener("pause", sync);
    video.addEventListener("ended", sync);
    video.addEventListener("volumechange", sync);

    const start = () => {
      void video.play().then(sync).catch(() => setPaused(true));
    };
    if (!reduce) {
      if (video.readyState >= 2) start();
      else video.addEventListener("canplay", start, { once: true });
    }

    return () => {
      video.removeEventListener("play", sync);
      video.removeEventListener("pause", sync);
      video.removeEventListener("ended", sync);
      video.removeEventListener("volumechange", sync);
      video.removeEventListener("canplay", start);
    };
  }, []);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => setPaused(true));
    else video.pause();
  };

  const toggleSound = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    if (!video.muted && video.paused) void video.play().catch(() => setPaused(true));
    setMuted(video.muted);
  };

  return (
    <section className="film" aria-labelledby="film-title">
      <div className="film-inner">
        <div className="film-copy">
          <h2 id="film-title">Launch film</h2>
          <p>The 30-second byreel.in film, with titles, motion graphics, and the end card.</p>
        </div>
        <figure className="film-frame">
          <video
            ref={videoRef}
            src={launchFilm.src}
            poster={launchFilm.poster}
            muted
            loop
            playsInline
            preload="metadata"
            width={1920}
            height={1080}
            aria-label={launchFilm.alt}
          />
          <div className="film-controls">
            <button type="button" className="primary" onClick={togglePlay}>
              {paused ? "Play film" : "Pause film"}
            </button>
            <button type="button" onClick={toggleSound}>
              {muted ? "Play with sound" : "Mute film"}
            </button>
          </div>
          <figcaption>{launchFilm.caption}</figcaption>
        </figure>
      </div>
    </section>
  );
}
