import solarHeroImg from "./assets/solar-hero.jpg";

const AMBIENT_VIDEO_SRC = import.meta.env.VITE_AMBIENT_SOLAR_VIDEO || "";

export default function AmbientSolarBackdrop() {
  return (
    <div
      className="fixed inset-0 pointer-events-none z-0 overflow-hidden"
      aria-hidden="true"
    >
      {AMBIENT_VIDEO_SRC ? (
        <video
          className="ambient-solar-motion w-full h-full object-cover select-none"
          autoPlay
          muted
          loop
          playsInline
          preload="none"
          poster={solarHeroImg}
        >
          <source src={AMBIENT_VIDEO_SRC} type="video/mp4" />
        </video>
      ) : (
        <img
          src={solarHeroImg}
          alt=""
          loading="lazy"
          decoding="async"
          className="ambient-solar-motion w-full h-full object-cover select-none"
        />
      )}

      {/* High-contrast deep slate readability mask */}
      <div className="absolute inset-0 bg-[#090D16]/85 backdrop-blur-[2px]" />
    </div>
  );
}
