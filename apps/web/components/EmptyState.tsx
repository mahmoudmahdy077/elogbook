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
    <div className="o-empty">
      {icon && <span className="o-empty__icon">{icon}</span>}
      <p className="o-empty__title">{title}</p>
      {description && <p className="o-empty__text">{description}</p>}
      {(action || secondaryAction) && (
        <div className="o-empty__actions">
          {action && (action.href ? (
            <a href={action.href} className="o-btn o-btn--primary">{action.label}</a>
          ) : (
            <button type="button" onClick={action.onClick} className="o-btn o-btn--primary">{action.label}</button>
          ))}
          {secondaryAction && (secondaryAction.href ? (
            <a href={secondaryAction.href} className="o-btn o-btn--secondary">{secondaryAction.label}</a>
          ) : (
            <button type="button" onClick={secondaryAction.onClick} className="o-btn o-btn--secondary">{secondaryAction.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}
