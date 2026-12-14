import { useEffect, useState } from "react";

const STATUS_MESSAGES = [
  "Authenticating operator session...",
  "Syncing Jodhpur 3 MW digital twin...",
  "Running XGBoost soiling forecast...",
];

const BOLT_RAYS = [
  { id: "r1", x1: 95, y1: 24, x2: 112, y2: 108, delay: "0s" },
  { id: "r2", x1: 132, y1: 18, x2: 146, y2: 104, delay: "0.38s" },
  { id: "r3", x1: 168, y1: 14, x2: 178, y2: 102, delay: "0.76s" },
  { id: "r4", x1: 204, y1: 16, x2: 212, y2: 104, delay: "1.14s" },
  { id: "r5", x1: 240, y1: 20, x2: 244, y2: 108, delay: "1.52s" },
  { id: "r6", x1: 274, y1: 26, x2: 274, y2: 112, delay: "1.90s" },
];

export function PlantSyncOverlay() {
  const [statusIdx, setStatusIdx] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setStatusIdx((prev) => (prev + 1) % STATUS_MESSAGES.length);
    }, 820);
    return () => clearInterval(interval);
  }, []);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Connecting to your plant"
      className="fixed inset-0 z-50 bg-[#090D16]/95 backdrop-blur-xl flex flex-col items-center justify-center overflow-hidden px-6"
    >
      {/* Breathing side radial aura */}
      <div className="plant-sync-aura" aria-hidden="true" />

      {/* Perimeter Energy Surge (4 viewport edge busbars) */}
      <div className="plant-sync-edge plant-sync-edge-top" aria-hidden="true" />
      <div className="plant-sync-edge plant-sync-edge-right" aria-hidden="true" />
      <div className="plant-sync-edge plant-sync-edge-bottom" aria-hidden="true" />
      <div className="plant-sync-edge plant-sync-edge-left" aria-hidden="true" />

      {/* Symmetrical Left & Right Side Circuit Traces */}
      <svg
        className="plant-sync-side-trace left-0"
        viewBox="0 0 120 600"
        fill="none"
        aria-hidden="true"
      >
        <path
          className="trace-line trace-1"
          d="M14 580 L14 430 L48 396 L48 250 L20 222 L20 40"
        />
        <path
          className="trace-line trace-2"
          d="M36 580 L36 470 L74 432 L74 285 L44 255 L44 90"
        />
        <path
          className="trace-line trace-3"
          d="M62 580 L62 505 L96 471 L96 330 L70 304 L70 165"
        />
        <circle className="trace-node node-1" cx="48" cy="396" r="3.5" />
        <circle className="trace-node node-2" cx="74" cy="285" r="3.5" />
        <circle className="trace-node node-3" cx="20" cy="40" r="4" />
      </svg>

      <svg
        className="plant-sync-side-trace right-0 -scale-x-100"
        viewBox="0 0 120 600"
        fill="none"
        aria-hidden="true"
      >
        <path
          className="trace-line trace-1"
          d="M14 580 L14 430 L48 396 L48 250 L20 222 L20 40"
        />
        <path
          className="trace-line trace-2"
          d="M36 580 L36 470 L74 432 L74 285 L44 255 L44 90"
        />
        <path
          className="trace-line trace-3"
          d="M62 580 L62 505 L96 471 L96 330 L70 304 L70 165"
        />
        <circle className="trace-node node-1" cx="48" cy="396" r="3.5" />
        <circle className="trace-node node-2" cx="74" cy="285" r="3.5" />
        <circle className="trace-node node-3" cx="20" cy="40" r="4" />
      </svg>

      {/* Centerpiece: Electric Sunrays -> Tilted 3D Photovoltaic Panel -> Grid Link */}
      <div className="relative z-10 flex flex-col items-center max-w-xl w-full text-center">
        <div className="w-full max-w-[380px] mb-2">
          <svg
            viewBox="0 0 380 235"
            className="w-full h-auto overflow-visible"
            aria-hidden="true"
          >
            <defs>
              <radialGradient id="sunOrbGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#FEF08A" />
                <stop offset="45%" stopColor="#F59E0B" />
                <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
              </radialGradient>

              <linearGradient id="panelSurface" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#0F172A" />
                <stop offset="55%" stopColor="#091326" />
                <stop offset="100%" stopColor="#06161B" />
              </linearGradient>

              <linearGradient id="panelChargeWave" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#10B981" stopOpacity="0" />
                <stop offset="45%" stopColor="#10B981" stopOpacity="0.48" />
                <stop offset="55%" stopColor="#34D399" stopOpacity="0.6" />
                <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
              </linearGradient>

              <linearGradient id="panelFrameGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#F59E0B" />
                <stop offset="50%" stopColor="#FBBF24" />
                <stop offset="100%" stopColor="#10B981" />
              </linearGradient>

              <clipPath id="solarArrayClip">
                <polygon points="86,104 294,104 334,174 46,174" />
              </clipPath>
            </defs>

            {/* Top Glowing Sun Source */}
            <circle cx="190" cy="18" r="36" fill="url(#sunOrbGlow)" className="sun-corona-pulse" />
            <circle cx="190" cy="18" r="11" fill="#FDE047" />

            {/* Falling Electric-Bolt Sunrays */}
            {BOLT_RAYS.map((ray) => {
              const mx = (ray.x1 + ray.x2) / 2;
              const my = (ray.y1 + ray.y2) / 2;
              const boltPath = `M${ray.x1} ${ray.y1} L${mx - 6} ${my - 4} L${mx + 5} ${my + 2} L${ray.x2} ${ray.y2}`;
              return (
                <g key={ray.id}>
                  <path
                    d={boltPath}
                    fill="none"
                    stroke="#FBBF24"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="electric-sunray"
                    style={{ animationDelay: ray.delay }}
                  />
                  {/* Impact spark at panel surface */}
                  <g
                    className="impact-spark"
                    style={{
                      transformOrigin: `${ray.x2}px ${ray.y2}px`,
                      animationDelay: ray.delay,
                    }}
                  >
                    <circle cx={ray.x2} cy={ray.y2} r="6" fill="#FDE047" opacity="0.7" />
                    <path
                      d={`M${ray.x2 - 9} ${ray.y2} L${ray.x2 + 9} ${ray.y2} M${ray.x2} ${ray.y2 - 9} L${ray.x2} ${ray.y2 + 9}`}
                      stroke="#FEF08A"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </g>
                </g>
              );
            })}

            {/* Tilted 3D-Style Photovoltaic Panel */}
            <g className="solar-panel-frame">
              {/* Outer 3D base bevel */}
              <polygon
                points="46,174 334,174 330,181 50,181"
                fill="#1E293B"
                stroke="#F59E0B"
                strokeOpacity="0.45"
                strokeWidth="1"
              />
              {/* Main tilted solar array surface */}
              <polygon
                points="86,104 294,104 334,174 46,174"
                fill="url(#panelSurface)"
                stroke="url(#panelFrameGrad)"
                strokeWidth="2.4"
              />

              {/* Emerald charge ripple sweeping across cells */}
              <g clipPath="url(#solarArrayClip)">
                <rect
                  x="-120"
                  y="98"
                  width="170"
                  height="84"
                  fill="url(#panelChargeWave)"
                  className="panel-charge-sweep"
                />

                {/* Horizontal cell gridlines (perspective) */}
                <line x1="76" y1="121" x2="304" y2="121" stroke="#38BDF8" strokeOpacity="0.32" strokeWidth="1" />
                <line x1="66" y1="139" x2="314" y2="139" stroke="#F59E0B" strokeOpacity="0.38" strokeWidth="1" />
                <line x1="56" y1="157" x2="324" y2="157" stroke="#38BDF8" strokeOpacity="0.32" strokeWidth="1" />

                {/* Vertical/angled cell busbars */}
                <line x1="121" y1="104" x2="94" y2="174" stroke="#38BDF8" strokeOpacity="0.34" strokeWidth="1" />
                <line x1="155" y1="104" x2="142" y2="174" stroke="#F59E0B" strokeOpacity="0.35" strokeWidth="1" />
                <line x1="190" y1="104" x2="190" y2="174" stroke="#38BDF8" strokeOpacity="0.42" strokeWidth="1.2" />
                <line x1="225" y1="104" x2="238" y2="174" stroke="#F59E0B" strokeOpacity="0.35" strokeWidth="1" />
                <line x1="259" y1="104" x2="286" y2="174" stroke="#38BDF8" strokeOpacity="0.34" strokeWidth="1" />
              </g>
            </g>

            {/* Bottom GRID LINK Conduit */}
            <line
              x1="190"
              y1="181"
              x2="190"
              y2="212"
              stroke="#10B981"
              strokeWidth="2.5"
              strokeDasharray="5 4"
              className="grid-conduit-flow"
            />
            <rect
              x="140"
              y="212"
              width="100"
              height="19"
              rx="9.5"
              fill="#06221A"
              stroke="#10B981"
              strokeWidth="1.2"
            />
            <circle cx="153" cy="221.5" r="3" fill="#34D399" className="sun-corona-pulse" />
            <text
              x="196"
              y="225"
              textAnchor="middle"
              fill="#34D399"
              fontSize="9"
              fontWeight="700"
              letterSpacing="1.6"
            >
              GRID LINK
            </text>
          </svg>
        </div>

        {/* Center Typography */}
        <h1 className="m-0 text-2xl md:text-3xl font-bold text-white uppercase tracking-wider drop-shadow-[0_0_20px_rgba(245,158,11,0.5)]">
          CONNECTING TO YOUR PLANT
        </h1>

        {/* Sleek Animated Progress Bar */}
        <div className="w-full max-w-sm mt-5">
          <div className="h-2 w-full rounded-full bg-slate-800/90 border border-slate-700/80 overflow-hidden p-[1px]">
            <div className="plant-sync-progress h-full rounded-full" />
          </div>
        </div>

        {/* Cycling Micro-Status Line */}
        <p className="mt-3 text-xs sm:text-sm font-mono text-amber-300/90 tracking-wide min-h-[20px]">
          {STATUS_MESSAGES[statusIdx]}
        </p>
      </div>
    </div>
  );
}
