export function ErrorFallback({ title, description }: { title: string; description: string }) {
  return (
    <div className="o-inline-error" role="alert">
      <h2>{title}</h2>
      <p>{description}</p>
    </div>
  );
}
