/** The "M route" mark. Stroke thickens as the logo shrinks; at favicon size the detail drops. */
function strokeFor(size: number) {
  if (size <= 16) return 10;
  if (size <= 30) return 10 - ((size - 16) / 14) * 3; // 10 -> 7
  if (size >= 240) return 5.5;
  return 7 - ((size - 30) / 210) * 1.5; // 7 -> 5.5
}

export function Logo({ size = 30, wordmark = false }: { size?: number; wordmark?: boolean }) {
  const tiny = size <= 16;
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
        <path
          d="M10 50 L10 16 L32 38 L54 16 L54 50"
          fill="none"
          stroke="var(--logo-route)"
          strokeWidth={strokeFor(size)}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {!tiny && <circle cx="10" cy="50" r="6" fill="var(--logo-dot)" />}
        <circle cx="54" cy="50" r="8" fill="var(--logo-coin)" />
        {!tiny && <circle cx="54" cy="50" r="3" fill="var(--logo-coin-center)" />}
      </svg>
      {wordmark && (
        <span className="text-lg font-extrabold tracking-[-0.02em]">Money Map</span>
      )}
    </span>
  );
}
