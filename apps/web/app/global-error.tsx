"use client";

// Last-resort boundary: replaces the root layout, so it brings its own <html>.
export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          background: "#070d1a",
          color: "#e7ecf4",
          fontFamily: "system-ui, sans-serif",
          display: "grid",
          placeItems: "center",
        }}
      >
        <main style={{ maxWidth: 480, padding: 24 }} role="alert">
          <h1 style={{ fontSize: 24 }}>BugRadar couldn&apos;t load</h1>
          <p style={{ color: "#a3afc4" }}>
            Something went wrong on our side. Try again in a moment.
          </p>
          <button
            type="button"
            onClick={reset}
            style={{
              marginTop: 16,
              padding: "10px 16px",
              borderRadius: 9,
              border: "1px solid #31446b",
              background: "#0f1b31",
              color: "#e7ecf4",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
