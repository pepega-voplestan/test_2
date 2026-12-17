import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** Fraction of the page scroll the clip follows; < 1 makes it feel far away. */
const PARALLAX = 1 / 3;

// Landscape screens get the 16:9 clip (the larger file only on screens wider than 1920 px);
// portrait screens keep the 4:3 one, as a 16:9 strip would be tiny on a phone.
const PORTRAIT = '(max-aspect-ratio: 1/1)';

function usePortrait(): boolean {
  const [portrait, setPortrait] = useState(() => window.matchMedia(PORTRAIT).matches);
  useEffect(() => {
    const mq = window.matchMedia(PORTRAIT);
    const onChange = () => setPortrait(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return portrait;
}

/**
 * Looping winter clip behind the top of the wheel page. Fixed under the header and shifted up by
 * a fraction of the scroll, so it drifts away slower than the content. Portalled to <body> at
 * z-index -1: index.html makes the page wrapper transparent while it is mounted.
 */
const WinterBackdrop: React.FC = () => {
  const ref = useRef<HTMLVideoElement>(null);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const portrait = usePortrait();

  useEffect(() => {
    const speed = reducedMotion ? 1 : PARALLAX;
    let frame = 0;
    const place = () => {
      frame = 0;
      if (ref.current) ref.current.style.transform = `translate3d(0, ${-window.scrollY * speed}px, 0)`;
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(place); };
    place();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [reducedMotion, portrait]); // a swapped clip is a new element: place it at once

  // `key` makes the browser load the other clip when the screen turns; the class tells the CSS the clip's shape.
  return createPortal(
    portrait ? (
      <video key="tall" ref={ref} className="winter-backdrop winter-backdrop-tall" autoPlay={!reducedMotion} muted loop playsInline preload="auto" aria-hidden="true">
        <source src="/winter-bg.webm" type="video/webm" />
        <source src="/winter-bg.mp4" type="video/mp4" />
      </video>
    ) : (
      <video key="wide" ref={ref} className="winter-backdrop" poster="/winter-bg-wide-poster.jpg" autoPlay={!reducedMotion} muted loop playsInline preload="auto" aria-hidden="true">
        <source src="/winter-bg-wide-2560.webm" type="video/webm" media="(min-width: 1921px)" />
        <source src="/winter-bg-wide-2560.mp4" type="video/mp4" media="(min-width: 1921px)" />
        <source src="/winter-bg-wide-1920.mp4" type="video/mp4" />
      </video>
    ),
    document.body,
  );
};

export default WinterBackdrop;
