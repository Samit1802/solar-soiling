import { useEffect, useRef, useState } from "react";

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Fires once when the ref'd element scrolls into view. */
export function useInViewOnce({ threshold = 0.18, rootMargin = "0px 0px -6% 0px" } = {}) {
  const ref = useRef(null);
  const [inView, setInView] = useState(() => prefersReducedMotion());

  useEffect(() => {
    if (inView) return undefined;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return undefined;
    }
    const reveal = () => setInView(true);
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          reveal();
          observer.disconnect();
        }
      },
      { threshold, rootMargin },
    );
    observer.observe(node);

    // Fallback for instant scroll jumps (PageDown/End/anchor) that can skip
    // past the observer threshold without an intersecting frame.
    const checkPosition = () => {
      const rect = node.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top < window.innerHeight * 0.94) reveal();
    };
    checkPosition();
    window.addEventListener("scroll", checkPosition, { passive: true });
    window.addEventListener("resize", checkPosition);

    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", checkPosition);
      window.removeEventListener("resize", checkPosition);
    };
  }, [inView, threshold, rootMargin]);

  return [ref, inView];
}
