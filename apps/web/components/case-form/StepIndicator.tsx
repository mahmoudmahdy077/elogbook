'use client';

interface StepIndicatorProps {
  currentStep: number;
  steps: string[];
}

export default function StepIndicator({ currentStep, steps }: StepIndicatorProps) {
  return (
    <ol className="cf-steps" aria-label="Case entry steps">
      {steps.map((label, i) => {
        const state = i < currentStep ? 'done' : i === currentStep ? 'current' : 'todo';
        return (
          <li
            key={label}
            className="cf-step"
            data-state={state}
            aria-current={i === currentStep ? 'step' : undefined}
          >
            <span className="cf-step__num" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
            <span className="cf-step__label">
              {label}
              {i < currentStep && <span className="sr-only"> (completed)</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
