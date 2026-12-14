import { useState } from "react";
import {
  Eye,
  EyeOff,
  AlertCircle,
  Sparkles,
  Loader2,
} from "lucide-react";
import solarHeroImg from "./assets/solar-hero.jpg";

const API_BASE = import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000";

export function SolarCleanLogo() {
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
        <linearGradient id="scBg" x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1b2840" />
          <stop offset="100%" stopColor="#0b1220" />
        </linearGradient>
        <linearGradient id="scSun" x1="6" y1="5" x2="18" y2="17" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffe07d" />
          <stop offset="100%" stopColor="#f59e0b" />
        </linearGradient>
        <linearGradient id="scPanel" x1="8" y1="16" x2="29" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1e4976" />
          <stop offset="100%" stopColor="#0f2544" />
        </linearGradient>
        <linearGradient id="scSweep" x1="10" y1="27" x2="30" y2="11" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38dca5" stopOpacity="0.15" />
          <stop offset="60%" stopColor="#38dca5" />
          <stop offset="100%" stopColor="#56baff" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="34" height="34" rx="10" fill="url(#scBg)" stroke="#ffb540" strokeOpacity="0.38" strokeWidth="1.2" />
      <circle cx="12" cy="11.5" r="5" fill="url(#scSun)" />
      <path d="M12 4V5.6M12 17.4V19M4.5 11.5H6.1M17.9 11.5H19.5M6.7 6.2L7.8 7.3M16.2 15.7L17.3 16.8M17.3 6.2L16.2 7.3M7.8 15.7L6.7 16.8" stroke="#ffb540" strokeWidth="1.35" strokeLinecap="round" strokeOpacity="0.85" />
      <path d="M9.5 19.5L26 16.5L29.5 27.5L13 30.5Z" fill="url(#scPanel)" stroke="#56baff" strokeOpacity="0.65" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M17.75 18L21.25 29M11.2 25L27.8 22" stroke="#56baff" strokeOpacity="0.4" strokeWidth="1" />
      <path d="M8.5 27.5C15 24.5 21.5 19.5 28.5 11.5" stroke="url(#scSweep)" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M27.5 6.5L28.3 8.9L30.7 9.7L28.3 10.5L27.5 12.9L26.7 10.5L24.3 9.7L26.7 8.9Z" fill="#38dca5" />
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
    <div className="solar-auth-page" aria-label="SolarClean AI Authentication">
      <section
        className="solar-hero"
        style={{ backgroundImage: `url(${solarHeroImg})` }}
      >
        <div className="solar-hero-overlay" />
        <div className="solar-hero-inner wrap">
          <nav className="solar-nav flex items-center justify-between gap-4" aria-label="Primary">
            <div className="solar-wordmark flex items-center gap-2.5">
              <SolarCleanLogo />
              <span>
                SolarClean <b>AI</b>
              </span>
            </div>

            <div className="solar-nav-links hidden md:flex items-center gap-7">
              <span title="Clean-sky pvlib & inverter physics digital twin">
                Digital Twin
              </span>
              <span title="Open-Meteo + XGBoost 14-day dust accumulation forecast">
                14-Day Forecast
              </span>
              <span title="Economically optimal array wash scheduling & INR net savings">
                Wash ROI
              </span>
            </div>

            <button
              type="button"
              className="solar-nav-cta"
              onClick={() => switchMode(mode === "login" ? "register" : "login")}
            >
              {mode === "login" ? "Create Account" : "Sign In"}
            </button>
          </nav>

          <div className="solar-hero-copy">
            <h1>SOLAR INTELLIGENCE TO MAXIMIZE EVERY MEGAWATT</h1>
            <p>Clean-sky digital twin &amp; predictive soiling analytics</p>
          </div>
        </div>
      </section>

      <main className="solar-lower">
        <div className="wrap flex flex-col items-center">
          <section
            className="solar-login-card -mt-24"
            aria-labelledby="auth-card-heading"
          >
            <h2 id="auth-card-heading" className="solar-card-title">
              {mode === "login" ? "PLANT OPERATOR LOGIN" : "CREATE PLANT ACCOUNT"}
            </h2>

            <form className="solar-card-form" onSubmit={handleSubmit}>
              {mode === "register" && (
                <label className="solar-pill-field">
                  <span>Full Name</span>
                  <input
                    type="text"
                    required
                    minLength={2}
                    autoComplete="name"
                    placeholder="Plant Operator Name"
                    className="solar-pill-input"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </label>
              )}

              <label className="solar-pill-field">
                <span>Email Address</span>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="operator@solarclean.ai"
                  className="solar-pill-input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>

              <label className="solar-pill-field">
                <span>Password</span>
                <div className="solar-pill-pw-wrap">
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={mode === "register" ? 6 : 1}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    placeholder={mode === "register" ? "Minimum 6 characters" : "Enter password"}
                    className="solar-pill-input solar-pill-input-pw"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="solar-pw-toggle"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? <EyeOff /> : <Eye />}
                  </button>
                </div>
              </label>

              {errorMsg && (
                <div className="solar-auth-error" role="alert">
                  <AlertCircle />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                className="solar-submit-pill"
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
              <div className="solar-dev-wrap">
                <button
                  type="button"
                  className="solar-dev-quickfill"
                  onClick={quickFillAdmin}
                >
                  <Sparkles />
                  Demo / Admin Quick Fill
                </button>
              </div>
            )}
          </section>

          <footer className="solar-footer">
            SolarClean AI &bull; Utility PV Telemetry &amp; Wash Optimization
          </footer>
        </div>
      </main>
    </div>
  );
}
