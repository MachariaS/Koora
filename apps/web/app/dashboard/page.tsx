const kpis = [
  { label: 'Total Headcount', value: '0' },
  { label: 'Open Roles', value: '0' },
  { label: 'Monthly Attrition', value: '0%' },
  { label: 'Offer Acceptance', value: '0%' }
];

export default function DashboardPage() {
  return (
    <main className="space-y-6">
      <section>
        <h2 className="text-2xl font-bold">Dashboard</h2>
        <p className="mt-2 text-slate-600">
          This is the starter shell for the executive dashboard. Real data will be connected after we build imports.
        </p>
      </section>

      <section className="grid gap-4 md:grid-cols-4">
        {kpis.map((item) => (
          <div key={item.label} className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
            <p className="text-sm text-slate-500">{item.label}</p>
            <p className="mt-3 text-3xl font-bold text-teal-700">{item.value}</p>
          </div>
        ))}
      </section>

      <section className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <h3 className="text-lg font-semibold">Hiring Funnel Placeholder</h3>
          <div className="mt-4 h-64 rounded-2xl border border-dashed border-slate-300 bg-slate-50" />
        </div>
        <div className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <h3 className="text-lg font-semibold">Alerts Placeholder</h3>
          <ul className="mt-4 space-y-3 text-sm text-slate-600">
            <li>No alerts yet.</li>
            <li>Import summaries will appear here later.</li>
            <li>Retention or hiring risks can appear here in a future version.</li>
          </ul>
        </div>
      </section>
    </main>
  );
}
