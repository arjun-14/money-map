// Fixed positions from the index, so server and client render the same dots.
// One dot per cell of a 7 by 4 grid, nudged within its cell: even cover without visible rows.
const DOTS = Array.from({ length: 28 }, (_, i) => ({
  left: ((i % 7) + 0.15 + ((i * 3) % 10) * 0.07) * (100 / 7),
  top: (Math.floor(i / 7) + 0.15 + ((i * 7 + 4) % 10) * 0.07) * 25,
  size: 4 + ((i * 5) % 7),
  duration: 3 + ((i * 7) % 4),
  delay: -((i * 11) % 23),
  x: ((i * 29) % 81) - 40,
  y: ((i * 43) % 101) - 50,
}));

/** Decoration behind the Welcome screen. */
export function FloatingDots() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {DOTS.map((d, i) => (
        <span
          key={i}
          className="floating-dot absolute rounded-full"
          style={
            {
              left: `${d.left}%`,
              top: `${d.top}%`,
              width: d.size,
              height: d.size,
              animationDuration: `${d.duration}s`,
              animationDelay: `${d.delay}s`,
              "--float-x": `${d.x}px`,
              "--float-y": `${d.y}px`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}
