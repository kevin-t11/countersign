/** Shown the moment a link is pressed. The title is real, and the block holds the space while data loads. */
export function PageLoading({ title }: { title?: string }) {
  return (
    <div role="status" className="space-y-10">
      <div className="space-y-2">
        {title ? <h1 className="text-title">{title}</h1> : <div className="h-8 w-56 rounded-md bg-muted" />}
        <div className="h-6 w-full max-w-md rounded-md bg-muted" />
      </div>
      <div className="h-96 rounded-panel bg-muted" />
      <span className="sr-only">Loading</span>
    </div>
  );
}
