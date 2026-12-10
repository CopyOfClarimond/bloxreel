export default function ComingNext({ title }: { title: string }) {
  return (
    <div className="anim-in flex flex-col items-center gap-3 rounded-[20px] border border-line bg-surface p-12 text-center shadow-card">
      <span aria-hidden className="bob size-10 rounded-[10px] border-[3px] border-black bg-white/20" />
      <h2 className="font-display text-xl font-extrabold">{title}</h2>
      <p className="text-sm text-muted">Coming next.</p>
    </div>
  );
}
