const cards = [
  {
    title: 'Executive visibility',
    text: 'Top-level KPIs for leadership, including headcount, hiring, attrition, and engagement.'
  },
  {
    title: 'Recruiting analytics',
    text: 'Track requisitions, funnel conversion, recruiter utilization, and offer performance.'
  },
  {
    title: 'Connected sources',
    text: 'Start with spreadsheets, then add Google Sheets, Airtable, and future API-based connectors.'
  }
];

export default function HomePage() {
  return (
    <main className="space-y-6">
      <section className="rounded-3xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-2xl font-bold">What we are building</h2>
        <p className="mt-3 max-w-3xl text-slate-600">
          A talent analytics platform for HR and senior leadership that follows the full people journey,
          from first candidate interaction to exit.
        </p>
      </section>

      <section className="grid gap-6 md:grid-cols-3">
        {cards.map((card) => (
          <article key={card.title} className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
            <h3 className="text-lg font-semibold">{card.title}</h3>
            <p className="mt-3 text-sm leading-6 text-slate-600">{card.text}</p>
          </article>
        ))}
      </section>
    </main>
  );
}
