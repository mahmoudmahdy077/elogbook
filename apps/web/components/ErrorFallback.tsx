import type { ReactNode } from 'react';

export function ErrorFallback({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="o-inline-error" role="alert">
      <h2>{title}</h2>
      <p>{description}</p>
      {action && <div className="o-inline-error__actions">{action}</div>}
    </div>
  );
}
