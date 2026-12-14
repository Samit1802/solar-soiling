import { Sun, Zap } from "lucide-react";

export function FlowBar({ soilingLossPct }) {
  const loss = Math.min(100, Math.max(0, Number(soilingLossPct) || 0));
  const deliveredPct = (100 - loss).toFixed(2);
  const lostPct = (100 - Number(deliveredPct)).toFixed(2);

  return (
    <div className="bento-flow-wrap">
      <div className="bento-flow-track grid items-center gap-x-3 gap-y-2">
        <div
          className="bento-flow-node amber flex items-center justify-center"
          aria-hidden="true"
        >
          <Sun className="w-5 h-5" />
        </div>

        <div
          className="bento-flow-bar flex h-7 rounded-lg overflow-hidden"
          aria-hidden="true"
        >
          <div
            className="bento-flow-delivered"
            style={{ width: `${deliveredPct}%` }}
          />
          <div className="bento-flow-blocked flex-1" />
        </div>

        <div
          className="bento-flow-node emerald flex items-center justify-center"
          aria-hidden="true"
        >
          <Zap className="w-5 h-5" />
        </div>

        <span className="text-xs text-slate-300 text-center">Sunlight</span>
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-slate-300">
          <span className="flex items-center gap-1.5">
            <i className="w-2.5 h-2.5 rounded-sm bg-emerald-400 inline-block" />
            Delivered <strong className="text-white">{deliveredPct}%</strong>
          </span>
          <span className="flex items-center gap-1.5">
            <i className="w-2.5 h-2.5 rounded-sm bg-[#F27457] inline-block" />
            Lost to dust <strong className="text-white">{lostPct}%</strong>
          </span>
        </div>
        <span className="text-xs text-slate-300 text-center">Grid</span>
      </div>
    </div>
  );
}
