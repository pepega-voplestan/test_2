import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/** Fraction of the page scroll the clip follows; < 1 makes it feel far away. */
const PARALLAX = 1 / 3;

/**
 * Looping winter clip behind the top of the feed and the wheel page. Fixed under the header and
 * shifted up by a fraction of the scroll, so it drifts away slower than the content. Sits at
 * z-index -1, which only shows because App drops the wrapper's opaque background on these routes.
 */
const WinterBackdrop: React.FC = () => {
  const ref = useRef<HTMLVideoElement>(null);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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
  }, [reducedMotion]);

  return createPortal(
    <video ref={ref} className="winter-backdrop" autoPlay={!reducedMotion} muted loop playsInline preload="auto" aria-hidden="true">
      <source src="/winter-bg.webm" type="video/webm" />
      <source src="/winter-bg.mp4" type="video/mp4" />
    </video>,
    document.body,
  );
};

export default WinterBackdrop;
