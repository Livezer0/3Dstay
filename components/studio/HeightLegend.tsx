import { HEIGHT_STOPS } from "./heightColours";

/** What the colours of the ground mean, in metres above the sea. The steps are evenly spaced, the metres are not. */
export default function HeightLegend() {
  const last = HEIGHT_STOPS.length - 1;
  return (
    <div className="w-full min-w-64 pt-0.5 md:mb-1">
      <div className="flex justify-between text-[11px] text-white">
        <span>Low ground</span>
        <span>High ground</span>
      </div>
      <div className="mt-1 h-2.5 rounded-full" style={{ background: `linear-gradient(to right, ${HEIGHT_STOPS.map(([, c], i) => `${c} ${(i / last) * 100}%`).join(", ")})` }} />
      <div className="relative mt-0.5 h-3.5 text-[10px] tabular-nums">
        {HEIGHT_STOPS.map(([m], i) => (
          <span key={m} className={`absolute ${i === 0 ? "" : i === last ? "right-0" : "-translate-x-1/2"}`} style={i === last ? undefined : { left: `${(i / last) * 100}%` }}>
            {m}
            {i === last ? "+ m" : ""}
          </span>
        ))}
      </div>
    </div>
  );
}
