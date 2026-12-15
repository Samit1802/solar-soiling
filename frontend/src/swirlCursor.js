const SAMPLES = 40;
const HEAD_WIDTH = 15;
const OPACITY = 0.8;
const COLOR_START = "#FFFFFF";
const COLOR_END = "#5B9BF6";
const INTERACTIVE_SELECTOR = "a, button, input";

export function initSwirlCursor(targetContainer) {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => {};
  }

  const pointerQuery = window.matchMedia("(hover: hover) and (pointer: fine)");
  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  const isBody = !targetContainer || targetContainer === document.body;
  const host = isBody ? document.body : targetContainer;

  let canvas = null;
  let ctx = null;
  let rafId = 0;
  let resizeObserver = null;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let points = [];
  let isInteractive = false;
  let lastMoveTime = 0;
  let active = false;

  function updateSize() {
    if (!canvas || !ctx) return;
    const rect = isBody
      ? { width: window.innerWidth, height: window.innerHeight }
      : host.getBoundingClientRect();

    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function toLocalCoords(e) {
    if (isBody) {
      return { x: e.clientX, y: e.clientY };
    }
    const rect = host.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function onPointerMove(e) {
    const pos = toLocalCoords(e);
    isInteractive =
      e.target instanceof Element && Boolean(e.target.closest(INTERACTIVE_SELECTOR));
    lastMoveTime = performance.now();

    points.push(pos);
    if (points.length > SAMPLES) {
      points.shift();
    }
  }

  function onPointerLeave() {
    points = [];
    isInteractive = false;
  }

  function draw() {
    rafId = window.requestAnimationFrame(draw);
    if (!ctx) return;

    ctx.clearRect(0, 0, width, height);

    // Gently taper out the tail if the pointer rests stationary
    if (points.length > 0 && performance.now() - lastMoveTime > 45) {
      points.shift();
    }

    if (points.length < 2) return;

    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, COLOR_START);
    grad.addColorStop(1, COLOR_END);

    ctx.save();
    ctx.globalAlpha = OPACITY;
    ctx.strokeStyle = grad;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const headScale = isInteractive ? 1.15 : 1;
    const count = points.length;

    // Midpoint-quadratic spline with per-segment tapered width (0 -> HEAD_WIDTH)
    for (let i = 1; i < count - 1; i++) {
      const prev = points[i - 1];
      const curr = points[i];
      const next = points[i + 1];

      const mid1x = (prev.x + curr.x) * 0.5;
      const mid1y = (prev.y + curr.y) * 0.5;
      const mid2x = (curr.x + next.x) * 0.5;
      const mid2y = (curr.y + next.y) * 0.5;

      const t = i / (count - 1);
      const segWidth = Math.max(0.25, HEAD_WIDTH * headScale * t * t);

      ctx.beginPath();
      ctx.moveTo(mid1x, mid1y);
      ctx.quadraticCurveTo(curr.x, curr.y, mid2x, mid2y);
      ctx.lineWidth = segWidth;
      ctx.stroke();
    }

    // Final tip segment to the latest pointer sample
    if (count >= 2) {
      const pLast = points[count - 1];
      const pPrev = points[count - 2];
      const midX = (pPrev.x + pLast.x) * 0.5;
      const midY = (pPrev.y + pLast.y) * 0.5;
      ctx.beginPath();
      ctx.moveTo(midX, midY);
      ctx.lineTo(pLast.x, pLast.y);
      ctx.lineWidth = HEAD_WIDTH * headScale;
      ctx.stroke();
    }

    ctx.restore();
  }

  function mount() {
    if (active) return;
    if (!pointerQuery.matches || motionQuery.matches) return;

    active = true;
    canvas = document.createElement("canvas");
    canvas.className = isBody ? "swirl-cursor-canvas" : "swirl-cursor-canvas is-contained";
    canvas.setAttribute("aria-hidden", "true");
    ctx = canvas.getContext("2d");

    if (!isBody && window.getComputedStyle(host).position === "static") {
      host.style.position = "relative";
    }
    host.appendChild(canvas);
    updateSize();

    const target = isBody ? window : host;
    target.addEventListener("pointermove", onPointerMove, { passive: true });
    target.addEventListener("pointerleave", onPointerLeave, { passive: true });
    window.addEventListener("resize", updateSize, { passive: true });

    if (!isBody && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateSize);
      resizeObserver.observe(host);
    }

    rafId = window.requestAnimationFrame(draw);
  }

  function unmount() {
    if (!active) return;
    active = false;

    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }

    const target = isBody ? window : host;
    target.removeEventListener("pointermove", onPointerMove);
    target.removeEventListener("pointerleave", onPointerLeave);
    window.removeEventListener("resize", updateSize);

    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }

    if (canvas && canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
    canvas = null;
    ctx = null;
    points = [];
    isInteractive = false;
  }

  function syncMedia() {
    if (pointerQuery.matches && !motionQuery.matches) {
      mount();
    } else {
      unmount();
    }
  }

  syncMedia();
  pointerQuery.addEventListener("change", syncMedia);
  motionQuery.addEventListener("change", syncMedia);

  return function destroy() {
    pointerQuery.removeEventListener("change", syncMedia);
    motionQuery.removeEventListener("change", syncMedia);
    unmount();
  };
}
