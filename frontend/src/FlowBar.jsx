import { Sun, Zap } from "lucide-react";

export function FlowBar({ soilingLossPct }) {
  const loss = Math.min(100, Math.max(0, Number(soilingLossPct) || 0));
  const deliveredPct = (100 - loss).toFixed(1);
  // Derived from the rounded delivered share so the two labels always total 100.
  const lostPct = (100 - deliveredPct).toFixed(1);
  return (
    <section className="flow" aria-labelledby="flow-title">
      <h2 id="flow-title" className="text-balance">
        <span className="flow-pct">{deliveredPct}%</span> of clean-sky output is
        reaching the grid
      </h2>
      <div className="flow-track grid items-center">
        <div
          className="flow-node gold flex items-center justify-center"
          aria-hidden="true"
        >
          <Sun />
        </div>
        <div
          className="flow-bar flex h-7 rounded-full overflow-hidden"
          aria-hidden="true"
        >
          <div className="flow-delivered" style={{ width: `${deliveredPct}%` }} />
          <div className="flow-blocked flex-1" />
        </div>
        <div
          className="flow-node green flex items-center justify-center"
          aria-hidden="true"
        >
          <Zap />
        </div>
        <span className="flow-cap">Sunlight</span>
        <div className="flow-keys flex flex-wrap justify-between gap-x-4 gap-y-1">
          <span>
            <i className="green" />
            Delivered <b>{deliveredPct}%</b>
          </span>
          <span>
            <i className="red" />
            Lost to dust <b>{lostPct}%</b>
          </span>
        </div>
        <span className="flow-cap">Grid</span>
      </div>
    </section>
  );
}
