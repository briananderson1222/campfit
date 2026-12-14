export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-4xl p-5 space-y-5" role="status">
      <span className="sr-only">Loading your plans…</span>
      <div aria-hidden className="page-placeholder rounded-xl bg-pine-300/30 w-1/2 h-10" />
      {[1, 2, 3].map((i) => (
        <div aria-hidden key={i} className="page-placeholder rounded-2xl bg-pine-300/20 h-32" />
      ))}
    </div>
  );
}
