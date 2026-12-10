const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/** Number that rolls digit by digit when it changes. Keys count from the right, so a digit keeps its column. */
export default function Odometer({ value, className = "" }: { value: number; className?: string }) {
  const s = Math.max(0, Math.round(value)).toLocaleString("en-US");
  const chars = [...s];
  return (
    <span className={`inline-flex tabular-nums ${className}`} style={{ lineHeight: "1.15" }}>
      <span className="sr-only">{s}</span>
      {chars.map((ch, i) => {
        const key = chars.length - i;
        if (!/\d/.test(ch))
          return (
            <span key={key} aria-hidden>
              {ch}
            </span>
          );
        return (
          <span key={key} aria-hidden className="relative inline-block overflow-hidden" style={{ height: "1.15em", width: "1ch" }}>
            <span
              className="flex flex-col transition-transform duration-300 ease-out"
              style={{ transform: `translateY(${-Number(ch) * 1.15}em)` }}
            >
              {DIGITS.map((d) => (
                <span key={d} style={{ height: "1.15em" }}>
                  {d}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}
