import React, { useEffect, useMemo, useRef, useState } from "react";
import { DateTime } from "luxon";
import { Play, Pause, RotateCcw } from "lucide-react";

// Helper: list of zones the user asked for
const ZONES = [
  { key: "Etc/GMT", label: "GMT" },
  { key: "America/New_York", label: "US Eastern (NY)" }, // "EST" colloquially
  { key: "America/Los_Angeles", label: "US Pacific" },
  { key: "America/Indiana/Indianapolis", label: "Indianapolis" },
  { key: "Asia/Kolkata", label: "Bengaluru" },
];

// Size config
const CLOCK_SIZE = 220; // px
const R = CLOCK_SIZE / 2; // radius
const CENTER = { x: R, y: R };

// Convert a time to hand angles
function getHandAngles(dt: DateTime) {
  const seconds = dt.second + dt.millisecond / 1000;
  const minuteAngle = (dt.minute + seconds / 60) * 6; // 360/60
  const hourAngle = ((dt.hour % 12) + dt.minute / 60 + seconds / 3600) * 30; // 360/12
  const secondAngle = seconds * 6;
  return { hourAngle, minuteAngle, secondAngle };
}

// Polar to cartesian for a hand length
function handEnd(angleDeg: number, length: number) {
  const rad = (Math.PI / 180) * (angleDeg - 90);
  return {
    x: CENTER.x + length * Math.cos(rad),
    y: CENTER.y + length * Math.sin(rad),
  };
}

// Normalize angle to [0, 360)
function norm360(deg: number) {
  let a = deg % 360;
  if (a < 0) a += 360;
  return a;
}

// Compute angle (0 at 12 o'clock, clockwise) from pointer within SVG
function angleFromPoint(px: number, py: number, svg: SVGSVGElement) {
  const rect = svg.getBoundingClientRect();
  const x = px - (rect.left + CENTER.x);
  const y = py - (rect.top + CENTER.y);
  const raw = (Math.atan2(y, x) * 180) / Math.PI + 90;
  return norm360(raw);
}

// Distance from center
function distFromCenter(px: number, py: number, svg: SVGSVGElement) {
  const rect = svg.getBoundingClientRect();
  const x = px - (rect.left + CENTER.x);
  const y = py - (rect.top + CENTER.y);
  return Math.sqrt(x * x + y * y);
}

type DragState =
  | { active: false }
  | {
      active: true;
      zoneKey: string; // which clock is being dragged
      hand: "minute" | "hour"; // which hand is selected
    };

export default function WorldClocks() {
  // Base instant in UTC milliseconds
  const [utcMillis, setUtcMillis] = useState<number>(() => Date.now());
  const [running, setRunning] = useState(true);
  const dragRef = useRef<DragState>({ active: false });
  const svgRefs = useRef<Record<string, SVGSVGElement | null>>({});

  // Ticker
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setUtcMillis((t) => t + 1000), 1000);
    return () => clearInterval(id);
  }, [running]);

  // Utility: set base UTC by specifying a wall time in a given zone
  function setTimeInZone(zoneKey: string, hours24: number, minutes: number, seconds = 0) {
    // Use today's date in that zone
    const target = DateTime.fromMillis(utcMillis).setZone(zoneKey);
    // Construct new time (preserve date); if the chosen time is far (e.g., wraps), prefer nearest day
    let candidate = target.set({ hour: hours24, minute: minutes, second: seconds, millisecond: 0 });

    // Heuristic: choose the closest occurrence of this wall-clock time (today vs +/- 1 day)
    const options = [candidate, candidate.plus({ days: 1 }), candidate.minus({ days: 1 })];
    let best = options[0];
    let bestDiff = Math.abs(options[0].toMillis() - utcMillis);
    for (let i = 1; i < options.length; i++) {
      const d = Math.abs(options[i].toMillis() - utcMillis);
      if (d < bestDiff) {
        best = options[i];
        bestDiff = d;
      }
    }

    setUtcMillis(best.toUTC().toMillis());
  }

  // Pointer handlers shared by all clocks
  function onPointerDown(e: React.PointerEvent, zoneKey: string, dt: DateTime, angles: { hourAngle: number; minuteAngle: number }) {
    const svg = svgRefs.current[zoneKey]!;
    if (!svg) return;
    // Decide which hand is closer by angle+radius heuristic
    const ang = angleFromPoint(e.clientX, e.clientY, svg);
    const r = distFromCenter(e.clientX, e.clientY, svg);

    // Expected radii for hands (inner for hour, outer for minute)
    const hourLen = R * 0.55;
    const minLen = R * 0.82;

    // Compute the nearest angle distances
    function angleDiff(a: number, b: number) {
      let d = Math.abs(a - b) % 360;
      return d > 180 ? 360 - d : d;
    }

    const dHour = angleDiff(ang, angles.hourAngle) + Math.abs(r - hourLen) * 0.05;
    const dMin = angleDiff(ang, angles.minuteAngle) + Math.abs(r - minLen) * 0.05;

    const hand: "hour" | "minute" = dHour < dMin ? "hour" : "minute";
    dragRef.current = { active: true, zoneKey, hand };
    (e.target as Element).setPointerCapture(e.pointerId);
    onPointerMove(e, zoneKey, dt); // apply immediately
  }

  function onPointerMove(e: React.PointerEvent, zoneKey: string, dt: DateTime) {
    if (!dragRef.current.active || dragRef.current.zoneKey !== zoneKey) return;
    const svg = svgRefs.current[zoneKey]!;
    if (!svg) return;
    const ang = angleFromPoint(e.clientX, e.clientY, svg);

    // Convert angle to time units
    const minutes = Math.round(ang / 6) % 60; // 6 deg per minute
    const hours12 = Math.round(ang / 30) % 12; // 30 deg per hour

    if (dragRef.current.hand === "minute") {
      // Preserve hour, change minutes. Adjust hour if we cross 30-minute boundary (natural behavior).
      let newHour = dt.hour;
      const deltaMin = minutes - dt.minute;
      if (deltaMin > 30) newHour -= 1;
      else if (deltaMin < -30) newHour += 1;
      newHour = (newHour + 24) % 24;
      setTimeInZone(zoneKey, newHour, minutes, 0);
    } else {
      // Hour hand: set hour, preserve minutes; choose closest AM/PM to current hour
      const curHour = dt.hour; // 0-23
      const candidates = [hours12, (hours12 + 12) % 24];
      let bestHour = candidates[0];
      let bestDiff = Math.abs(candidates[0] - curHour);
      if (Math.abs(candidates[1] - curHour) < bestDiff) bestHour = candidates[1];
      setTimeInZone(zoneKey, bestHour, dt.minute, 0);
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    if (!dragRef.current.active) return;
    dragRef.current = { active: false };
    try {
      (e.target as Element).releasePointerCapture(e.pointerId);
    } catch {}
  }

  // Controls
  function resetToNow() {
    setUtcMillis(Date.now());
  }

  const clocks = useMemo(() => {
    return ZONES.map((z) => {
      const dt = DateTime.fromMillis(utcMillis).setZone(z.key);
      const { hourAngle, minuteAngle, secondAngle } = getHandAngles(dt);
      return { ...z, dt, hourAngle, minuteAngle, secondAngle };
    });
  }, [utcMillis]);

  return (
    <div className="min-h-screen w-full bg-neutral-950 text-neutral-100 p-6">
      <div className="max-w-6xl mx-auto">
        <header className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold">World Time — Analog & Digital (Draggable)</h1>
            <p className="text-neutral-400 text-sm">Drag the hour or minute hand on any clock. All clocks sync instantly.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setRunning((r) => !r)}
              className="px-3 py-2 rounded-2xl bg-neutral-800 hover:bg-neutral-700 transition shadow"
              title={running ? "Pause ticking" : "Resume ticking"}
            >
              {running ? (
                <span className="inline-flex items-center gap-2"><Pause size={16}/> Pause</span>
              ) : (
                <span className="inline-flex items-center gap-2"><Play size={16}/> Play</span>
              )}
            </button>
            <button
              onClick={resetToNow}
              className="px-3 py-2 rounded-2xl bg-neutral-800 hover:bg-neutral-700 transition shadow inline-flex items-center gap-2"
              title="Set to current system time"
            >
              <RotateCcw size={16}/> Now
            </button>
          </div>
        </header>

        <main className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {clocks.map(({ key, label, dt, hourAngle, minuteAngle, secondAngle }) => (
            <div key={key} className="rounded-3xl bg-neutral-900/60 shadow p-4 flex flex-col items-center">
              <div className="w-full flex items-center justify-between mb-3">
                <div className="text-lg font-medium">{label}</div>
                <div className="text-xs text-neutral-400">{key}</div>
              </div>

              {/* Analog clock */}
              <svg
                ref={(el) => (svgRefs.current[key] = el)}
                width={CLOCK_SIZE}
                height={CLOCK_SIZE}
                className="select-none cursor-pointer"
                onPointerDown={(e) => onPointerDown(e, key, dt, { hourAngle, minuteAngle })}
                onPointerMove={(e) => onPointerMove(e, key, dt)}
                onPointerUp={onPointerUp}
                onPointerLeave={onPointerUp}
              >
                {/* Outer face */}
                <circle cx={CENTER.x} cy={CENTER.y} r={R - 2} fill="#0a0a0a" stroke="#2f2f2f" strokeWidth="2" />

                {/* Minute ticks */}
                {Array.from({ length: 60 }).map((_, i) => {
                  const major = i % 5 === 0;
                  const len = major ? 14 : 8;
                  const a = i * 6;
                  const p1 = handEnd(a, R - 18);
                  const p2 = handEnd(a, R - 18 - len);
                  return (
                    <line
                      key={i}
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke={major ? "#d4d4d8" : "#525252"}
                      strokeWidth={major ? 2 : 1}
                      strokeLinecap="round"
                    />
                  );
                })}

                {/* Hour hand */}
                <line
                  x1={CENTER.x}
                  y1={CENTER.y}
                  x2={handEnd(hourAngle, R * 0.55).x}
                  y2={handEnd(hourAngle, R * 0.55).y}
                  stroke="#e5e7eb"
                  strokeWidth={5}
                  strokeLinecap="round"
                />

                {/* Minute hand */}
                <line
                  x1={CENTER.x}
                  y1={CENTER.y}
                  x2={handEnd(minuteAngle, R * 0.82).x}
                  y2={handEnd(minuteAngle, R * 0.82).y}
                  stroke="#fafafa"
                  strokeWidth={3}
                  strokeLinecap="round"
                />

                {/* Second hand */}
                <line
                  x1={CENTER.x}
                  y1={CENTER.y}
                  x2={handEnd(secondAngle, R * 0.78).x}
                  y2={handEnd(secondAngle, R * 0.78).y}
                  stroke="#ef4444"
                  strokeWidth={1}
                  strokeLinecap="round"
                />

                {/* Center cap */}
                <circle cx={CENTER.x} cy={CENTER.y} r={4} fill="#ef4444" />
              </svg>

              {/* Digital readout */}
              <div className="mt-3 w-full text-center">
                <div className="text-xl font-semibold tabular-nums">
                  {dt.toFormat("ccc, dd LLL yyyy — HH:mm:ss")}
                </div>
                <div className="text-xs text-neutral-400">
                  UTC{dt.offset >= 0 ? "+" : ""}{(dt.offset / 60).toFixed(0)} ({dt.zoneName})
                </div>
              </div>
            </div>
          ))}
        </main>

        <footer className="mt-8 text-center text-sm text-neutral-500">
          Tip: Drag near the short hand to set hours; drag near the long hand to set minutes. Shift-click not required.
        </footer>
      </div>
    </div>
  );
}
