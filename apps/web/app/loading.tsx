/** The shape of a page while its rows are read. It waits a moment before it shows. */
export default function Loading() {
  return (
    <div className="loading" aria-busy="true">
      <p role="status">Loading…</p>
      <div />
      <div />
      <div />
    </div>
  );
}
