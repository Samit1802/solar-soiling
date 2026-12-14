import { useEffect, useState } from "react";

export function useScrollProgressAndParallax() {
  const [state, setState] = useState({ progress: 0, scrolled: false });

  useEffect(() => {
    let rafId = 0;

    function update() {
      rafId = 0;
      const scrollY = window.scrollY || window.pageYOffset || 0;
      const docHeight =
        document.documentElement.scrollHeight - window.innerHeight;
      const progress = docHeight > 0 ? Math.min(1, Math.max(0, scrollY / docHeight)) : 0;
      document.documentElement.style.setProperty("--scroll-y", String(scrollY));
      setState({ progress, scrolled: scrollY > 24 });
    }

    function onScroll() {
      if (!rafId) {
        rafId = window.requestAnimationFrame(update);
      }
    }

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return state;
}
