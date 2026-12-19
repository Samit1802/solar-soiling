import { useEffect, useRef } from "react";
import { day, fmt, money } from "./economics";

const CARD_SELECTOR =
  ".ov2-hero, .ov2-gauge-card, .ov2-card, .ov2-ticket, .da-card, .da-inv, .sp-ticker, .dynamic-island-nav";

/**
 * Dashboard-only ambient layer. Renders inside .bento-app-shell, so the
 * Login screen (which returns before the shell) never mounts or inherits it.
 */
export function SolarSpectacle() {
  const canvasRef = useRef(null);

  // Pointer + scroll CSS variables: spotlight, card glints, hero parallax.
  useEffect(() => {
    const canvas = canvasRef.current;
    const host = canvas?.closest(".bento-app-shell");
    if (!host) return undefined;

    let frame = 0;
    let px = 0;
    let py = 0;
    let card = null;

    const apply = () => {
      frame = 0;
      const nx = px / Math.max(1, window.innerWidth) - 0.5;
      const ny = py / Math.max(1, window.innerHeight) - 0.5;
      host.style.setProperty("--sp-mx", `${px}px`);
      host.style.setProperty("--sp-my", `${py}px`);
      host.style.setProperty("--sp-nx", nx.toFixed(3));
      host.style.setProperty("--sp-ny", ny.toFixed(3));
      if (card) {
        const rect = card.getBoundingClientRect();
        card.style.setProperty("--sp-cx", `${Math.round(px - rect.left)}px`);
        card.style.setProperty("--sp-cy", `${Math.round(py - rect.top)}px`);
      }
    };

    const onPointer = (e) => {
      px = e.clientX;
      py = e.clientY;
      card =
        e.target && e.target.closest ? e.target.closest(CARD_SELECTOR) : null;
      if (!frame) frame = requestAnimationFrame(apply);
    };

    const onScroll = () => {
      host.style.setProperty("--sp-scroll", String(window.scrollY || 0));
    };

    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  // Floating solar dust canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    const reduceQuery = window.matchMedia
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
    let reduced = Boolean(reduceQuery?.matches);
    let width = 0;
    let height = 0;
    let dpr = 1;
    let particles = [];
    let raf = 0;
    let last = 0;
    let elapsed = 0;
    let running = true;
    const mouse = { x: 0.5, y: 0.5 };

    const COLORS = [
      [245, 185, 66],
      [252, 211, 77],
      [255, 236, 190],
      [45, 212, 191],
    ];
    const rand = (a, b) => a + Math.random() * (b - a);

    const seed = () => {
      const count = Math.max(
        34,
        Math.min(92, Math.round((width * height) / 19500)),
      );
      particles = Array.from({ length: count }, (_, i) => {
        const rgb = i % 11 === 0 ? COLORS[3] : COLORS[i % 3];
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          r: rand(0.5, 1.85),
          vy: rand(0.06, 0.32),
          sway: rand(4, 20),
          phase: rand(0, Math.PI * 2),
          tw: rand(0.0006, 0.0022),
          depth: rand(0.2, 1),
          rgb: rgb.join(","),
          a: rand(0.24, 0.68),
          streak: Math.random() < 0.08,
        };
      });
    };

    const draw = (dt, staticMode = false) => {
      ctx.clearRect(0, 0, width, height);
      if (!staticMode) elapsed += dt;
      for (const p of particles) {
        if (!staticMode) {
          p.y -= p.vy * (dt / 16.67);
          if (p.y < -14) {
            p.y = height + 14;
            p.x = Math.random() * width;
          }
        }
        const tx =
          p.x +
          Math.sin(elapsed * 0.00035 + p.phase) * p.sway -
          (mouse.x - 0.5) * p.depth * 34;
        const ty = p.y - (mouse.y - 0.5) * p.depth * 18;
        const twinkle = staticMode
          ? 0.8
          : 0.55 + 0.45 * Math.sin(elapsed * p.tw + p.phase);
        const alpha = p.a * twinkle;

        ctx.fillStyle = `rgba(${p.rgb},${(alpha * 0.22).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(tx, ty, p.r * 3.4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(${p.rgb},${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(tx, ty, p.r, 0, Math.PI * 2);
        ctx.fill();

        if (p.streak) {
          ctx.strokeStyle = `rgba(${p.rgb},${(alpha * 0.32).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.6, p.r * 0.6);
          ctx.beginPath();
          ctx.moveTo(tx, ty + 5);
          ctx.lineTo(tx - p.sway * 0.35, ty + 16 + p.r * 5);
          ctx.stroke();
        }
      }
    };

    const loop = (now) => {
      if (!running) return;
      const dt = Math.min(34, Math.max(0, now - last));
      last = now;
      draw(dt);
      raf = requestAnimationFrame(loop);
    };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
      if (reduced) draw(0, true);
    };

    const restart = () => {
      cancelAnimationFrame(raf);
      if (reduced) {
        draw(0, true);
        return;
      }
      if (!running) return;
      last = performance.now();
      raf = requestAnimationFrame(loop);
    };

    const onPointer = (e) => {
      mouse.x = e.clientX / Math.max(1, window.innerWidth);
      mouse.y = e.clientY / Math.max(1, window.innerHeight);
    };
    const onResize = () => {
      resize();
      restart();
    };
    const onVisibility = () => {
      running = !document.hidden;
      if (!running) cancelAnimationFrame(raf);
      else restart();
    };
    const onReduceChange = (e) => {
      reduced = e.matches;
      restart();
    };

    resize();
    restart();
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    reduceQuery?.addEventListener?.("change", onReduceChange);

    return () => {
      cancelAnimationFrame(raf);
      running = false;
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      reduceQuery?.removeEventListener?.("change", onReduceChange);
    };
  }, []);

  return (
    <div className="sp-fx" aria-hidden="true">
      <div className="sp-ambient" />
      <div className="sp-aurora sp-aurora-a" />
      <div className="sp-aurora sp-aurora-b" />
      <div className="sp-grid" />
      <div className="sp-orbit sp-orbit-a">
        <i />
        <i />
      </div>
      <div className="sp-orbit sp-orbit-b">
        <i />
      </div>
      <canvas ref={canvasRef} className="sp-particles" />
      <div className="sp-vignette" />
    </div>
  );
}

/**
 * Live telemetry ribbon shown above dashboard tabs. Decorative duplicate is
 * aria-hidden so screen readers hear the metrics once.
 */
export function SolarTicker({ site, status, plan, forecast }) {
  const soiling = Number(status?.current_soiling_pct || 0);
  const delivered = Math.max(0, 100 - Math.min(100, Math.max(0, soiling)));
  const pm10 = Number(status?.latest_pm10_ugm3 || 0);
  const items = [
    { label: "Soiling", value: `${fmt(soiling, 2)}%`, tone: "hot" },
    { label: "Delivered", value: `${fmt(delivered, 2)}%`, tone: "teal" },
    {
      label: "Wash window",
      value: plan?.date ? day(plan.date, true) : "Hold",
      tone: "amber",
    },
    {
      label: "Net saving",
      value: money(plan?.savings || 0),
      tone: "amber",
    },
    {
      label: "Daily bleed",
      value: money(status?.daily_revenue_loss_inr || 0),
      tone: "hot",
    },
    { label: "PM10", value: `${fmt(pm10, 1)} µg/m³`, tone: "muted" },
    {
      label: "Model",
      value: forecast?.model_source || status?.model_source || "XGBoost",
      tone: "muted",
    },
    { label: "Plant", value: site || "—", tone: "white" },
  ];

  const renderGroup = () =>
    items.map((item) => (
      <span key={item.label} className={`sp-tick is-${item.tone}`}>
        {item.label}
        <b>{item.value}</b>
      </span>
    ));

  return (
    <div className="sp-ticker" role="region" aria-label="Live plant telemetry">
      <span className="sp-ticker-tag">
        <i aria-hidden="true" />
        Live feed
      </span>
      <div className="sp-ticker-viewport">
        <div className="sp-ticker-track">
          <div className="sp-ticker-group">{renderGroup()}</div>
          <div className="sp-ticker-group" aria-hidden="true">
            {renderGroup()}
          </div>
        </div>
      </div>
    </div>
  );
}
