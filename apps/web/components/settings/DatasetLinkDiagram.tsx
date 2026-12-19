import type { DatasetLinkView } from '@koora/analytics';

const BOX = { width: 190, minHeight: 40, gap: 28 };
/** Room for one line and its label on the side of a box. */
const PORT = 16;
const WIDTH = 640;

/** The linked datasets and how they join: "many" where a value can repeat, "1" where it cannot. */
export function DatasetLinkDiagram({ links }: { links: DatasetLinkView[] }) {
  const drawn = links.flatMap((l) => (l.from && l.to ? [{ id: l.id, from: l.from, to: l.to, ok: Boolean(l.check && !l.problem) }] : []));
  if (!drawn.length) return null;
  const names = new Map(drawn.flatMap((l) => [[l.from.entity, l.from.dataset], [l.to.entity, l.to.dataset]] as Array<[string, string]>));
  // Datasets that others look up stand on the right.
  const lookedUp = new Set<string>(drawn.map((l) => l.to.entity));
  const columns = [[...names.keys()].filter((e) => !lookedUp.has(e)), [...lookedUp]];
  const left = new Set(columns[0]);

  // Every line gets its own place on the side of a box, so labels never overlap.
  const ports = new Map<string, string[]>();
  const side = (entity: string, right: boolean) => `${entity}|${right ? 'right' : 'left'}`;
  const join = (key: string, end: string) => ports.set(key, [...(ports.get(key) ?? []), end]);
  for (const l of drawn) {
    join(side(l.from.entity, true), `${l.id}:from`);
    // Two datasets in the same column join round the outside.
    join(side(l.to.entity, !left.has(l.from.entity)), `${l.id}:to`);
  }
  const heightOf = (entity: string) =>
    Math.max(BOX.minHeight, PORT * Math.max(...[true, false].map((r) => ports.get(side(entity, r))?.length ?? 0)) + 12);
  const tall = (column: string[]) => column.reduce((sum, e) => sum + heightOf(e) + BOX.gap, -BOX.gap);
  const height = Math.max(...columns.map(tall)) + 16;
  const at = new Map<string, { x: number; y: number }>();
  columns.forEach((column, i) => {
    let y = (height - tall(column)) / 2;
    for (const entity of column) {
      at.set(entity, { x: i === 0 ? 8 : WIDTH - BOX.width - 90, y });
      y += heightOf(entity) + BOX.gap;
    }
  });
  const portY = (entity: string, right: boolean, end: string) => {
    const all = ports.get(side(entity, right))!;
    return at.get(entity)!.y + heightOf(entity) / 2 + (all.indexOf(end) - (all.length - 1) / 2) * PORT;
  };

  return (
    <div className="overflow-x-auto rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <svg
        viewBox={`0 0 ${WIDTH} ${height}`}
        className="w-full min-w-[480px]"
        role="img"
        aria-label={`Linked datasets: ${drawn.map((l) => `many ${l.from.dataset} to one ${l.to.dataset}`).join('; ')}`}
      >
        {drawn.map((l, i) => {
          const a = at.get(l.from.entity)!;
          const b = at.get(l.to.entity)!;
          const across = left.has(l.from.entity);
          const x1 = a.x + BOX.width;
          const x2 = across ? b.x : b.x + BOX.width;
          const y1 = portY(l.from.entity, true, `${l.id}:from`);
          const y2 = portY(l.to.entity, !across, `${l.id}:to`);
          const bend = across ? (x2 - x1) / 2 : 60 + (i % 5) * 5;
          return (
            <g key={l.id} className={l.ok ? 'text-teal-500' : 'text-amber-400'}>
              <title>{`${l.from.dataset} ${l.from.label} = ${l.to.dataset} ${l.to.label}`}</title>
              <path
                d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${across ? x2 - bend : x2 + bend} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                strokeDasharray={l.ok ? undefined : '4 3'}
              />
              <text x={x1 + 5} y={y1 - 4} fontSize={10} className="fill-neutral-400">many</text>
              <text x={across ? x2 - 10 : x2 + 5} y={y2 - 4} fontSize={10} className="fill-neutral-400">1</text>
            </g>
          );
        })}
        {[...names].map(([entity, name]) => {
          const { x, y } = at.get(entity)!;
          return (
            <g key={entity}>
              <title>{name}</title>
              <rect x={x} y={y} width={BOX.width} height={heightOf(entity)} rx={8} className="fill-neutral-800 stroke-neutral-700" />
              <text x={x + BOX.width / 2} y={y + heightOf(entity) / 2 + 4} textAnchor="middle" fontSize={12} className="fill-neutral-100">
                {name.length > 26 ? `${name.slice(0, 25)}…` : name}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
