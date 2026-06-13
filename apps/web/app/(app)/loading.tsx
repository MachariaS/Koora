export default function AppLoading() {
  return (
    <main className="space-y-4">
      <div className="space-y-2">
        <div className="h-7 w-48 animate-pulse rounded bg-neutral-800" />
        <div className="h-4 w-72 animate-pulse rounded bg-neutral-800" />
      </div>

      <div className="grid grid-cols-12 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={`kpi-${i}`}
            className="col-span-3 h-24 animate-pulse rounded-2xl bg-neutral-900 ring-1 ring-neutral-800"
          />
        ))}
        <div className="col-span-12 h-64 animate-pulse rounded-2xl bg-neutral-900 ring-1 ring-neutral-800" />
        <div className="col-span-6 h-64 animate-pulse rounded-2xl bg-neutral-900 ring-1 ring-neutral-800" />
        <div className="col-span-6 h-64 animate-pulse rounded-2xl bg-neutral-900 ring-1 ring-neutral-800" />
      </div>
    </main>
  );
}
