'use client';

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: {
    label: string;
    href?: string;
    onClick?: () => void;
  };
  secondaryAction?: {
    label: string;
    href?: string;
    onClick?: () => void;
  };
  /** `plain` renders a ruled row without the panel and the icon coin, for
   *  surfaces that already carry their own rule system (the dashboard). */
  variant?: 'panel' | 'plain';
}

export default function EmptyState({ icon, title, description, action, secondaryAction, variant = 'panel' }: EmptyStateProps) {
  if (variant === 'plain') {
    return (
      <div className="dash-empty">
        <p className="dash-empty__title">{title}</p>
        {description && <p className="dash-empty__text">{description}</p>}
        {(action || secondaryAction) && (
          <div className="dash-empty__actions">
            {action && (action.href ? (
              <a href={action.href} className="dash-link">{action.label}</a>
            ) : (
              <button onClick={action.onClick} className="dash-link">{action.label}</button>
            ))}
            {secondaryAction && (secondaryAction.href ? (
              <a href={secondaryAction.href} className="dash-link">{secondaryAction.label}</a>
            ) : (
              <button onClick={secondaryAction.onClick} className="dash-link">{secondaryAction.label}</button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="panel p-8 text-center space-y-3">
      {icon && (
        <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-neutral-dark border border-border mb-1">
          {icon}
        </div>
      )}
      <p className="text-sm font-medium text-text-primary">{title}</p>
      {description && (
        <p className="text-xs text-text-secondary max-w-xs mx-auto">{description}</p>
      )}
      {(action || secondaryAction) && (
        <div className="flex items-center justify-center gap-3 pt-1">
          {action && (action.href ? (
            <a href={action.href} className="inline-flex min-h-[44px] items-center px-4 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors">
              {action.label}
            </a>
          ) : (
            <button onClick={action.onClick} className="inline-flex px-4 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors">
              {action.label}
            </button>
          ))}
          {secondaryAction && (secondaryAction.href ? (
            <a href={secondaryAction.href} className="inline-flex min-h-[44px] items-center px-4 py-2 rounded-lg border border-border text-sm font-medium text-text-secondary hover:border-primary hover:text-fg-primary transition-colors">
              {secondaryAction.label}
            </a>
          ) : (
            <button onClick={secondaryAction.onClick} className="inline-flex min-h-[44px] items-center px-4 py-2 rounded-lg border border-border text-sm font-medium text-text-secondary hover:border-primary hover:text-fg-primary transition-colors">
              {secondaryAction.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
