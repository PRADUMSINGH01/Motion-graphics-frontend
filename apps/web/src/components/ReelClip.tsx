import { useEffect, useRef, useState, type RefObject } from "react";

export function ReelClip({
  src,
  poster,
  label,
  loop = false,
  autoPlay = true,
  decorative = false,
  videoRef,
  onEnded,
}: {
  src: string;
  poster: string;
  label: string;
  loop?: boolean;
  autoPlay?: boolean;
  decorative?: boolean;
  videoRef?: RefObject<HTMLVideoElement | null>;
  onEnded?: () => void;
}) {
  const localRef = useRef<HTMLVideoElement>(null);
  const ref = videoRef ?? localRef;
  const [paused, setPaused] = useState(true);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.muted = true;
    video.defaultMuted = true;
    const sync = () => setPaused(video.paused);
    video.addEventListener("play", sync);
    video.addEventListener("pause", sync);
    video.addEventListener("ended", sync);

    const start = () => {
      if (!autoPlay) return;
      void video.play().then(sync).catch(() => setPaused(true));
    };

    if (video.readyState >= 2) start();
    else video.addEventListener("canplay", start, { once: true });

    return () => {
      video.removeEventListener("play", sync);
      video.removeEventListener("pause", sync);
      video.removeEventListener("ended", sync);
      video.removeEventListener("canplay", start);
    };
  }, [autoPlay, ref, src]);

  const play = () => {
    const video = ref.current;
    if (!video) return;
    video.muted = true;
    void video.play().catch(() => setPaused(true));
  };

  return (
    <>
      <video
        ref={ref}
        src={src}
        poster={poster}
        muted
        loop={loop}
        playsInline
        autoPlay={autoPlay}
        preload="auto"
        width={1080}
        height={1920}
        aria-label={decorative ? undefined : label}
        aria-hidden={decorative || undefined}
        onEnded={onEnded}
      />
      {!decorative && paused ? (
        <button type="button" className="reel-play" onClick={play}>
          Play reel
        </button>
      ) : null}
    </>
  );
}
