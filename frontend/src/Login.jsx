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

const API_BASE = import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000";

export function SolarCleanLogo({ variant = "default" }) {
  const isCoral = variant === "coral";
  return (
    <svg
      className="brand-logo"
      viewBox="0 0 36 36"
      width="36"
      height="36"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`scBg-${variant}`} x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={isCoral ? "#2b374c" : "#1b2840"} />
          <stop offset="100%" stopColor={isCoral ? "#1e2738" : "#0b1220"} />
        </linearGradient>
        <linearGradient id={`scSun-${variant}`} x1="6" y1="5" x2="18" y2="17" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={isCoral ? "#fba08a" : "#ffe07d"} />
          <stop offset="100%" stopColor={isCoral ? "#f27457" : "#f59e0b"} />
        </linearGradient>
        <linearGradient id={`scPanel-${variant}`} x1="8" y1="16" x2="29" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={isCoral ? "#334155" : "#1e4976"} />
          <stop offset="100%" stopColor={isCoral ? "#1e293b" : "#0f2544"} />
        </linearGradient>
        <linearGradient id={`scSweep-${variant}`} x1="10" y1="27" x2="30" y2="11" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#34d399" stopOpacity="0.15" />
          <stop offset="60%" stopColor="#34d399" />
          <stop offset="100%" stopColor={isCoral ? "#f27457" : "#56baff"} />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="34" height="34" rx="10" fill={`url(#scBg-${variant})`} stroke={isCoral ? "#f27457" : "#ffb540"} strokeOpacity={isCoral ? "0.48" : "0.38"} strokeWidth="1.2" />
      <circle cx="12" cy="11.5" r="5" fill={`url(#scSun-${variant})`} />
      <path d="M12 4V5.6M12 17.4V19M4.5 11.5H6.1M17.9 11.5H19.5M6.7 6.2L7.8 7.3M16.2 15.7L17.3 16.8M17.3 6.2L16.2 7.3M7.8 15.7L6.7 16.8" stroke={isCoral ? "#f27457" : "#ffb540"} strokeWidth="1.35" strokeLinecap="round" strokeOpacity="0.85" />
      <path d="M9.5 19.5L26 16.5L29.5 27.5L13 30.5Z" fill={`url(#scPanel-${variant})`} stroke={isCoral ? "#94a3b8" : "#56baff"} strokeOpacity="0.65" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M17.75 18L21.25 29M11.2 25L27.8 22" stroke={isCoral ? "#94a3b8" : "#56baff"} strokeOpacity="0.4" strokeWidth="1" />
      <path d="M8.5 27.5C15 24.5 21.5 19.5 28.5 11.5" stroke={`url(#scSweep-${variant})`} strokeWidth="2.2" strokeLinecap="round" />
      <path d="M27.5 6.5L28.3 8.9L30.7 9.7L28.3 10.5L27.5 12.9L26.7 10.5L24.3 9.7L26.7 8.9Z" fill="#34d399" />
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
      setErrorMsg(err.message || "Unable to reach authentication server.");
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
      aria-label="SolarClean AI Authentication"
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
            <span>
              SolarClean <b>AI</b>
            </span>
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
                      placeholder="operator@solarclean.ai"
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
          <span>SolarClean AI &bull; Jodhpur 3 MW Utility Plant</span>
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
