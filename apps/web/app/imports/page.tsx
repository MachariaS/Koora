const importRuns = [
  { name: 'Employee master file', status: 'Not run yet' },
  { name: 'Recruiting pipeline file', status: 'Not run yet' },
  { name: 'Exit records file', status: 'Not run yet' }
];

export default function ImportsPage() {
  return (
    <main className="rounded-3xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
      <h2 className="text-2xl font-bold">Imports</h2>
      <p className="mt-2 text-slate-600">
        This page will show upload history, sync runs, validation results, and mapping progress.
      </p>
      <div className="mt-6 overflow-hidden rounded-2xl border border-slate-200">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50">
            <tr>
              <th className="px-4 py-3 font-semibold">Import Name</th>
              <th className="px-4 py-3 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 bg-white">
            {importRuns.map((run) => (
              <tr key={run.name}>
                <td className="px-4 py-3">{run.name}</td>
                <td className="px-4 py-3">{run.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
