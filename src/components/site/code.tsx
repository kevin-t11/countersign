/** A labelled block of code. It scrolls sideways on its own, so a long line never widens the page. */
export function Code({ label, children }: { label: string; children: string }) {
  return (
    <figure className="min-w-0 overflow-hidden rounded-panel bg-foreground text-background">
      <figcaption className="border-b border-background/15 px-5 py-2.5 text-caption font-medium text-background/75">{label}</figcaption>
      <pre tabIndex={0} aria-label={label} className="overflow-x-auto px-5 py-4 font-mono text-caption leading-relaxed -outline-offset-2 outline-background">
        <code>{children}</code>
      </pre>
    </figure>
  );
}
