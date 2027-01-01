export interface LeftOutCard {
  title: string;
  needs: string;
}

/** Cards a ready-made dashboard could not have, under what each needs. */
export function LeftOutList({ cards }: { cards: LeftOutCard[] }) {
  return (
    <ul className="space-y-1">
      {[...new Set(cards.map((c) => c.needs))].map((needs) => (
        <li key={needs}>
          {cards.filter((c) => c.needs === needs).map((c) => c.title).join(', ')}: needs {needs}.
        </li>
      ))}
    </ul>
  );
}
