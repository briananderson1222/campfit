'use client';

export default function AdminError({ reset }: { reset: () => void }) {
  return (
    <div className="glass-panel p-6" role="alert">
      <h1 className="font-display text-xl font-bold">Could not load this page</h1>
      <p className="my-3 text-sm">We couldn’t retrieve the latest records. Try again before making changes.</p>
      <button className="btn-secondary" onClick={reset}>Try again</button>
    </div>
  );
}
