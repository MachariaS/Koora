import * as React from 'react';

export function Panel(props: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={[
        'rounded-3xl bg-white p-6 shadow-sm ring-1 ring-slate-200',
        props.className ?? ''
      ].join(' ')}
    />
  );
}
