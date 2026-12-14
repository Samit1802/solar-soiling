import { useEffect, useState } from "react";

const PHASES = [
  { id: 1, code: "01", label: "ASSEMBLY", start: 0, end: 3.0 },
  { id: 2, code: "02", label: "SUN TRACKING", start: 3.0, end: 5.5 },
  { id: 3, code: "03", label: "LIGHT TO ENERGY", start: 5.5, end: 9.0 },
  { id: 4, code: "04", label: "GRID SYNC", start: 9.0, end: 11.0 },
];

const PETAL_ANGLES = Array.from({ length: 12 }, (_, i) => i * 30);

export function SolarBootSequence({ waitingForData = false, onComplete, onSkip }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const startMs = performance.now();
    const timer = setInterval(() => {
      const sec = (performance.now() - startMs) / 1000;
      setElapsed(sec);
      if (sec >= 11.0 && !waitingForData) {
        clearInterval(timer);
        onComplete?.();
      }
    }, 50);
    return () => clearInterval(timer);
  }, [waitingForData, onComplete]);

  const stage =
    elapsed < 3.0 ? 1 : elapsed < 5.5 ? 2 : elapsed < 9.0 ? 3 : 4;

  // Stage-specific telemetry
  const modulesLocked =
    stage === 1 ? Math.min(12, Math.max(1, Math.floor((elapsed / 2.7) * 12) + 1)) : 12;

  const tiltDeg =
    stage === 1
      ? 0.0
      : stage === 2
        ? Math.min(48.1, ((elapsed - 3.0) / 2.3) * 48.1)
        : 48.1;

  const efficiencyPct =
    stage === 1
      ? 0
      : stage === 2
        ? Math.min(98, Math.round(((elapsed - 3.0) / 2.3) * 98))
        : 98;

  const petalsLit =
    stage < 3
      ? 0
      : stage === 3
        ? Math.min(12, Math.max(1, Math.floor(((elapsed - 5.5) / 3.1) * 12) + 1))
        : 12;

  const rawCharge =
    stage === 1
      ? 0
      : stage === 2
        ? Math.round(((elapsed - 3.0) / 2.5) * 15)
        : stage === 3
          ? Math.min(100, Math.round(15 + ((elapsed - 5.5) / 3.3) * 85))
          : waitingForData
            ? 99
            : 100;

  const headline =
    stage === 1
      ? {
          title: "Inspired by the sun.",
          sub: "Twelve solar arrays lock onto the Jodhpur tracking hub.",
        }
      : stage === 2
        ? {
            title: "It follows the sun.",
            sub: "Digital twin calibrated to clean-sky irradiance.",
          }
        : stage === 3
          ? {
              title: "Light becomes current.",
              sub: "Running XGBoost soiling diagnostics across 3 MW.",
            }
          : {
              title: "SolarClean AI",
              sub: waitingForData
                ? "Finalizing XGBoost forecast..."
                : "Grid sync complete — entering live telemetry.",
            };

  const rotateX = stage >= 2 ? (stage === 2 ? 22 : 16) : 0;
  const rotateY = stage >= 2 ? (stage === 2 ? -18 : -10) : 0;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="SolarClean AI boot sequence"
      className="fixed inset-0 z-50 bg-[#050608] text-white overflow-hidden select-none"
    >
      {/* Top-left chiaroscuro studio spotlight */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            stage >= 3
              ? "radial-gradient(circle at 50% 46%, rgba(245, 158, 11, 0.22) 0%, rgba(245, 158, 11, 0.06) 38%, transparent 70%), radial-gradient(circle at 18% 12%, rgba(255, 255, 255, 0.12) 0%, transparent 52%)"
              : "radial-gradient(circle at 18% 12%, rgba(255, 255, 255, 0.14) 0%, rgba(255, 255, 255, 0.03) 36%, transparent 62%)",
        }}
      />

      {/* Framed Architectural Viewport Inset + 4 Corner Crosshairs */}
      <div className="pointer-events-none absolute inset-4 sm:inset-6 border border-white/15">
        <span className="absolute -top-2.5 -left-2 text-xs font-mono text-white/45">+</span>
        <span className="absolute -top-2.5 -right-2 text-xs font-mono text-white/45">+</span>
        <span className="absolute -bottom-2.5 -left-2 text-xs font-mono text-white/45">+</span>
        <span className="absolute -bottom-2.5 -right-2 text-xs font-mono text-white/45">+</span>
      </div>

      {/* Top HUD Metadata */}
      <div className="relative z-10 flex items-center justify-between px-8 sm:px-12 pt-8 sm:pt-10 text-[11px] font-mono uppercase tracking-[0.2em] text-white/60">
        <span>SOLARCLEAN AI // JODHPUR 3 MW</span>
        <span>
          {stage === 1 && `MODULES IN PLACE: ${modulesLocked}/12`}
          {stage === 2 && `48.1° TILT • EFFICIENCY: ${efficiencyPct}%`}
          {stage === 3 && `PETALS LIT: ${petalsLit}/12 • SURGE ACTIVE`}
          {stage === 4 && (waitingForData ? "FINALIZING FORECAST..." : "SYSTEM ONLINE")}
        </span>
      </div>

      {/* Centerpiece 12-Petal Solar Array / Flower-Ring */}
      <div className="relative z-10 flex flex-col items-center justify-center h-[calc(100vh-190px)] px-6">
        <div
          style={{
            perspective: "1000px",
          }}
          className="w-64 h-64 sm:w-80 sm:h-80 flex items-center justify-center"
        >
          <div
            style={{
              transform: `rotateX(${rotateX}deg) rotateY(${rotateY}deg)`,
              transition: "transform 1.1s cubic-bezier(0.22, 1, 0.36, 1)",
              transformStyle: "preserve-3d",
            }}
            className="w-full h-full flex items-center justify-center"
          >
            <svg viewBox="0 0 260 260" className="w-full h-full overflow-visible" aria-hidden="true">
              {/* Outer minimal ring (morphs in Stage 4) */}
              <circle
                cx="130"
                cy="130"
                r="92"
                fill="none"
                stroke={stage === 4 ? "rgba(245, 158, 11, 0.65)" : "rgba(255, 255, 255, 0.12)"}
                strokeWidth={stage === 4 ? "1.6" : "1"}
                strokeDasharray={stage === 4 ? "none" : "4 6"}
              />

              {/* 12 Geometric Solar Petals */}
              {PETAL_ANGLES.map((deg, idx) => {
                const locked = idx < modulesLocked;
                const lit = idx < petalsLit;
                const radialOffset = locked ? 0 : 38;
                return (
                  <g
                    key={deg}
                    style={{
                      transform: `rotate(${deg}deg) translateY(${-radialOffset}px)`,
                      transformOrigin: "130px 130px",
                      opacity: locked ? 1 : 0.12,
                      transition: "transform 0.55s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.4s ease",
                    }}
                  >
                    <polygon
                      points="130,36 144,68 138,104 122,104 116,68"
                      fill={
                        lit
                          ? "rgba(245, 158, 11, 0.85)"
                          : stage === 4
                            ? "rgba(245, 158, 11, 0.92)"
                            : "rgba(30, 41, 59, 0.85)"
                      }
                      stroke={lit || stage === 4 ? "#FDE047" : "rgba(255, 255, 255, 0.35)"}
                      strokeWidth="1.2"
                    />
                  </g>
                );
              })}

              {/* Central Precision Tracking Hub */}
              <circle
                cx="130"
                cy="130"
                r="20"
                fill="#090D16"
                stroke={stage >= 3 ? "#F59E0B" : "rgba(255, 255, 255, 0.5)"}
                strokeWidth="2"
              />
              <circle
                cx="130"
                cy="130"
                r="7"
                fill={stage >= 3 ? "#FDE047" : "#FFFFFF"}
              />
            </svg>
          </div>
        </div>

        {/* Stage 4 Center Brand Mark */}
        {stage === 4 && (
          <div className="mt-2 text-xs font-mono tracking-[0.32em] text-amber-300 uppercase">
            SOLARCLEAN AI
          </div>
        )}
      </div>

      {/* Bottom Editorial Headline + Architectural Telemetry Bar */}
      <div className="relative z-10 px-8 sm:px-12 pb-8 sm:pb-10 space-y-5">
        <div>
          <h1
            className="m-0 text-2xl sm:text-4xl font-bold tracking-tight text-white"
            style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
          >
            {headline.title}
          </h1>
          <p className="mt-1 mb-0 text-xs sm:text-sm text-white/65">{headline.sub}</p>
        </div>

        {/* Bottom Architectural Telemetry Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-white/15">
          {/* Left: Segmented Progress + Phase Readout */}
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-1.5">
              {PHASES.map((p) => {
                const active = stage === p.id;
                const done = stage > p.id;
                return (
                  <span
                    key={p.id}
                    className={`h-1.5 w-8 sm:w-12 rounded-full transition-colors ${
                      done
                        ? "bg-amber-400"
                        : active
                          ? "bg-white"
                          : "bg-white/15"
                    }`}
                  />
                );
              })}
            </div>
            <span className="text-[11px] font-mono tracking-wider text-white/75">
              {PHASES[stage - 1].code} {PHASES[stage - 1].label}
            </span>
          </div>

          {/* Right: Live Telemetry Counters + Skip Button */}
          <div className="flex items-center gap-4 text-[11px] font-mono text-white/75">
            <span>
              Jodhpur 3 MW &bull; Tilt {tiltDeg.toFixed(1)}° &bull; Charge {rawCharge}%
            </span>
            {elapsed >= 3.0 && onSkip && (
              <button
                type="button"
                onClick={onSkip}
                className="px-3 py-1 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-white text-[11px] font-mono"
              >
                Skip &rarr;
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
