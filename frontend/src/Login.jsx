import { useEffect, useRef, useState } from "react";
import {
  Eye,
  EyeOff,
  AlertCircle,
  Sparkles,
  Loader2,
  SunMedium,
  Cpu,
} from "lucide-react";
import solarHeroImg from "./assets/solar-hero.jpg";

const API_BASE = import.meta.env.VITE_API_BASE || (import.meta.env.DEV ? "" : "http://127.0.0.1:8000");

export function SolarCleanLogo({ variant = "default", width = 36, height = 36 }) {
  const isCoral = variant === "coral";
  const sun = isCoral ? "#F27457" : "#F5B942";
  return (
    <svg
      className="brand-logo"
      viewBox="0 0 64 64"
      width={width}
      height={height}
      fill="none"
      aria-hidden="true"
    >
      <rect x="1.5" y="1.5" width="61" height="61" rx="14" fill="#0C0F14" stroke="#FFFFFF" strokeOpacity="0.14" strokeWidth="1.5" />
      <g transform="translate(0 8)">
        {/* Sun (behind panel) */}
        <g stroke={sun} strokeLinecap="round">
          <path d="M27 24 A10 10 0 0 1 45.7 29" strokeWidth="3" />
          <path d="M24 24 L19.5 24" strokeWidth="3" />
          <path d="M25.7 17.5 L21.8 15.3" strokeWidth="3" />
          <path d="M30.5 12.7 L28.3 8.8" strokeWidth="3" />
          <path d="M37 11 L37 6.5" strokeWidth="3" />
          <path d="M43.5 12.7 L45.7 8.8" strokeWidth="3" />
          <path d="M48.3 17.5 L52.2 15.3" strokeWidth="3" />
          <path d="M50 24 L54.5 24" strokeWidth="3" />
          <path d="M48.3 30.5 L52.2 32.8" strokeWidth="3" />
        </g>
        {/* Tilted panel + A-frame */}
        <g stroke="#F8FAFC" strokeLinejoin="round" strokeLinecap="round">
          <path d="M8 25 L33 30 L47 46 L22 46 Z" strokeWidth="3.2" fill="rgba(255,255,255,0.04)" />
          <path d="M16.3 26.7 L30.3 46" strokeWidth="2.4" />
          <path d="M24.7 28.3 L38.7 46" strokeWidth="2.4" />
          <path d="M15 35.5 L40 38" strokeWidth="2.4" />
          <path d="M16 37 L12 46 L22 46" strokeWidth="3" />
        </g>
        {/* Sensor dot */}
        <circle cx="34.5" cy="37.6" r="2.7" fill="#2DD4BF" />
      </g>
    </svg>
  );
}

export function Login({ onAuthenticated }) {
  const [mode, setMode] = useState("login");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const stageRef = useRef(null);
  const cardRef = useRef(null);
  const motionRef = useRef({
    enabled: false,
    tx: 0,
    ty: 0,
    cx: 0,
    cy: 0,
    bgTx: 0,
    bgTy: 0,
    bgCx: 0,
    bgCy: 0,
    gx: 78,
    gy: 20,
    tgx: 78,
    tgy: 20,
    rafId: 0,
  });

  useEffect(() => {
    const canTilt =
      window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const state = motionRef.current;
    state.enabled = canTilt;
    if (!canTilt) return undefined;

    function tick() {
      const k = 0.12;
      state.cx += (state.tx - state.cx) * k;
      state.cy += (state.ty - state.cy) * k;
      state.bgCx += (state.bgTx - state.bgCx) * k;
      state.bgCy += (state.bgTy - state.bgCy) * k;
      state.gx += (state.tgx - state.gx) * k;
      state.gy += (state.tgy - state.gy) * k;

      const stage = stageRef.current;
      const card = cardRef.current;
      if (stage) {
        stage.style.setProperty("--bg-x", `${state.bgCx.toFixed(2)}px`);
        stage.style.setProperty("--bg-y", `${state.bgCy.toFixed(2)}px`);
        stage.style.setProperty("--float-x", `${(-state.bgCx * 0.7).toFixed(2)}px`);
        stage.style.setProperty("--float-y", `${(-state.bgCy * 0.7).toFixed(2)}px`);
      }
      if (card) {
        card.style.setProperty("--tilt-x", `${state.cx.toFixed(3)}deg`);
        card.style.setProperty("--tilt-y", `${state.cy.toFixed(3)}deg`);
        card.style.setProperty("--glare-x", `${state.gx.toFixed(2)}%`);
        card.style.setProperty("--glare-y", `${state.gy.toFixed(2)}%`);
      }
      state.rafId = window.requestAnimationFrame(tick);
    }

    state.rafId = window.requestAnimationFrame(tick);
    return () => {
      if (state.rafId) window.cancelAnimationFrame(state.rafId);
    };
  }, []);

  function handlePointerMove(e) {
    const state = motionRef.current;
    if (!state.enabled) return;

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const nxView = (e.clientX / vw) * 2 - 1;
    const nyView = (e.clientY / vh) * 2 - 1;
    state.bgTx = -nxView * 14;
    state.bgTy = -nyView * 10;

    const card = cardRef.current;
    if (card) {
      const rect = card.getBoundingClientRect();
      const relX = Math.max(-1.2, Math.min(1.2, ((e.clientX - rect.left) / rect.width) * 2 - 1));
      const relY = Math.max(-1.2, Math.min(1.2, ((e.clientY - rect.top) / rect.height) * 2 - 1));
      state.tx = Math.max(-7, Math.min(7, -relY * 5.8));
      state.ty = Math.max(-7, Math.min(7, relX * 5.8));
      state.tgx = Math.max(8, Math.min(92, ((e.clientX - rect.left) / rect.width) * 100));
      state.tgy = Math.max(8, Math.min(92, ((e.clientY - rect.top) / rect.height) * 100));
    }
  }

  function handlePointerLeave() {
    const state = motionRef.current;
    state.tx = 0;
    state.ty = 0;
    state.bgTx = 0;
    state.bgTy = 0;
    state.tgx = 78;
    state.tgy = 20;
  }

  function switchMode(nextMode) {
    setMode(nextMode);
    setErrorMsg("");
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMsg("");
    setLoading(true);
    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload =
        mode === "login"
          ? { email: email.trim(), password }
          : { email: email.trim(), password, full_name: fullName.trim() };

      const res = await fetch(API_BASE + endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail =
          typeof data.detail === "string"
            ? data.detail
            : Array.isArray(data.detail)
              ? data.detail.map((d) => d.msg).join(", ")
              : `Authentication failed (${res.status})`;
        throw new Error(detail);
      }
      localStorage.setItem("solarclean_jwt", data.access_token);
      onAuthenticated(data.access_token, data.user);
    } catch (err) {
      if (err instanceof TypeError) {
        setErrorMsg("Unable to reach authentication server (port 8000). Check that the backend is running.");
      } else {
        setErrorMsg(err.message || "Unable to reach authentication server.");
      }
    } finally {
      setLoading(false);
    }
  }

  function quickFillAdmin() {
    setMode("login");
    setEmail("admin@solarclean.ai");
    setPassword("SolarClean@2026");
    setErrorMsg("");
  }

  return (
    <div
      ref={stageRef}
      className="glass-stage"
      aria-label="Solglint Authentication"
      onMouseMove={handlePointerMove}
      onMouseLeave={handlePointerLeave}
    >
      <div className="glass-bg-layer" aria-hidden="true">
        <img
          src={solarHeroImg}
          alt=""
          className="glass-bg-img object-cover"
        />
        <div className="glass-bg-vignette" />
      </div>

      <div className="glass-shell wrap">
        <header className="glass-topbar flex items-center justify-between gap-4">
          <div className="solar-wordmark flex items-center gap-2.5">
            <SolarCleanLogo />
            <span>Solglint</span>
          </div>

          <div className="glass-mode-pill" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              className={mode === "login" ? "active" : ""}
              onClick={() => switchMode("login")}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              className={mode === "register" ? "active" : ""}
              onClick={() => switchMode("register")}
            >
              Create Account
            </button>
          </div>
        </header>

        <main className="glass-center">
          <div className="glass-hero-copy">
            <div className="glass-float-badges" aria-hidden="true">
              <div className="glass-badge glass-badge-one">
                <SunMedium />
                <span>3.0 MW Digital Twin</span>
              </div>
              <div className="glass-badge glass-badge-two">
                <Cpu />
                <span>99.8% XGBoost Accuracy</span>
              </div>
            </div>

            <h1>SOLAR INTELLIGENCE TO MAXIMIZE EVERY MEGAWATT</h1>
            <p>
              Clean-sky digital twin &amp; predictive soiling analytics engineered for golden-hour to peak utility arrays.
            </p>
          </div>

          <div className="glass-card-perspective">
            <section
              ref={cardRef}
              className="glass-card"
              aria-labelledby="glass-auth-heading"
            >
              <div className="glass-glare" aria-hidden="true" />
              <div className="glass-card-content">
                <h2 id="glass-auth-heading" className="glass-card-title">
                  {mode === "login" ? "PLANT OPERATOR LOGIN" : "CREATE PLANT ACCOUNT"}
                </h2>

                <form className="glass-card-form" onSubmit={handleSubmit}>
                  {mode === "register" && (
                    <label className="glass-pill-field">
                      <span>Full Name</span>
                      <input
                        type="text"
                        required
                        minLength={2}
                        autoComplete="name"
                        placeholder="Plant Operator Name"
                        className="glass-pill-input"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                      />
                    </label>
                  )}

                  <label className="glass-pill-field">
                    <span>Email Address</span>
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      placeholder="admin@solarclean.ai"
                      className="glass-pill-input"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </label>

                  <label className="glass-pill-field">
                    <span>Password</span>
                    <div className="glass-pill-pw-wrap">
                      <input
                        type={showPassword ? "text" : "password"}
                        required
                        minLength={mode === "register" ? 6 : 1}
                        autoComplete={mode === "login" ? "current-password" : "new-password"}
                        placeholder={mode === "register" ? "Minimum 6 characters" : "Enter password"}
                        className="glass-pill-input glass-pill-input-pw"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        className="glass-pw-toggle"
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowPassword((v) => !v)}
                      >
                        {showPassword ? <EyeOff /> : <Eye />}
                      </button>
                    </div>
                  </label>

                  {errorMsg && (
                    <div className="glass-auth-error" role="alert">
                      <AlertCircle />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    className="glass-submit-pill"
                    disabled={loading}
                  >
                    {loading && <Loader2 className="animate-spin" />}
                    <span>
                      {loading
                        ? mode === "login"
                          ? "SIGNING IN..."
                          : "CREATING ACCOUNT..."
                        : mode === "login"
                          ? "SIGN IN TO DASHBOARD"
                          : "CREATE PLANT ACCOUNT"}
                    </span>
                  </button>
                </form>

                {import.meta.env.DEV && (
                  <div className="glass-dev-wrap">
                    <button
                      type="button"
                      className="glass-dev-quickfill"
                      onClick={quickFillAdmin}
                    >
                      <Sparkles />
                      Demo / Admin Quick Fill
                    </button>
                  </div>
                )}
              </div>
            </section>
          </div>
        </main>

        <footer className="glass-footer flex flex-wrap items-center justify-between gap-3 px-6">
          <span>Solglint &bull; PV Soiling &amp; Wash Forecast</span>
          <a
            href="tel:+917878137821"
            className="text-white/90 hover:text-[#F27457] font-medium no-underline transition-colors"
          >
            Operator Support: +91 7878137821
          </a>
        </footer>
      </div>
    </div>
  );
}
