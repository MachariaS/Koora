const sources = [
  'Excel / CSV upload',
  'Google Sheets connector',
  'Airtable connector',
  'Future API connectors'
];

export default function DataSourcesPage() {
  return (
    <main className="rounded-3xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
      <h2 className="text-2xl font-bold">Data Sources</h2>
      <p className="mt-2 max-w-3xl text-slate-600">
        This page will manage source connections. In version 1, we will start with uploads, Google Sheets, and Airtable.
      </p>
      <ul className="mt-6 space-y-3 text-slate-700">
        {sources.map((source) => (
          <li key={source} className="rounded-2xl border border-slate-200 px-4 py-3">
            {source}
          </li>
        ))}
      </ul>
    </main>
  );
}
