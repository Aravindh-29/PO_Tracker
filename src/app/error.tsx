"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="status-page">
      <h1>Workspace unavailable</h1>
      <p>
        The tracker could not load this page. Check the database connection and
        try again.
      </p>
      <button className="brand-btn" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
