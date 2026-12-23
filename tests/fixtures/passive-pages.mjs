// Fixture pages for the passive security, performance and SEO checks.
// Every page is labelled as a BugRadar test fixture.

const NOTE = "<p>BugRadar test fixture. Not a real website.</p>";

const STRONG_HEADERS = {
  "content-security-policy":
    "default-src 'self'; script-src 'self' 'nonce-fixture'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "set-cookie": "session_id=fixture; Path=/; HttpOnly; SameSite=Lax",
};

const goodHead = (title, description, path) => `
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <link rel="canonical" href="${path}">
  <meta property="og:title" content="${title}">
  <meta property="og:image" content="/img/ok.png">
  <script type="application/ld+json" nonce="fixture">{"@context":"https://schema.org","@type":"WebPage","name":"Fixture"}</script>`;

export const passivePages = {
  // Missing hardening headers, a readable session cookie, version headers and
  // most of the SEO basics.
  "/passive/weak.html": {
    headers: {
      "x-powered-by": "Express/4.18.2",
      server: "nginx/1.18.0",
      "set-cookie": ["session_id=fixture; Path=/", "prefs=dark; Path=/; SameSite=Lax"],
    },
    body: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <link rel="canonical" href="/passive/weak.html">
  <link rel="canonical" href="/passive/missing-canonical.html">
  <meta name="robots" content="noindex">
  <script type="application/ld+json">{"@context": "https://schema.org", "@type": "WebPage",}</script>
</head>
<body>
  <main>
    <h1>Weak fixture page</h1>
    <h1>A second top-level heading</h1>
    ${NOTE}
  </main>
</body>
</html>`,
  },

  // Every header and tag the checks look for.
  "/passive/strong.html": {
    headers: STRONG_HEADERS,
    body: `<!doctype html>
<html lang="en">
<head>${goodHead(
      "Strong fixture page | BugRadar fixtures",
      "A BugRadar test fixture that sends the recommended security headers and has complete search and sharing tags.",
      "/passive/strong.html",
    )}
</head>
<body>
  <main>
    <h1>Strong fixture page</h1>
    ${NOTE}
  </main>
</body>
</html>`,
  },

  // Two pages that share a title and description.
  "/passive/dup-a.html": {
    headers: STRONG_HEADERS,
    body: `<!doctype html>
<html lang="en">
<head>${goodHead(
      "Duplicate fixture title | BugRadar",
      "This description is shared by two BugRadar fixture pages so the duplicate checks have something to find.",
      "/passive/dup-a.html",
    )}
</head>
<body><main><h1>Duplicate A</h1>${NOTE}</main></body>
</html>`,
  },
  "/passive/dup-b.html": {
    headers: STRONG_HEADERS,
    body: `<!doctype html>
<html lang="en">
<head>${goodHead(
      "Duplicate fixture title | BugRadar",
      "This description is shared by two BugRadar fixture pages so the duplicate checks have something to find.",
      "/passive/dup-b.html",
    )}
</head>
<body><main><h1>Duplicate B</h1>${NOTE}</main></body>
</html>`,
  },
  "/passive/links-dup.html": {
    headers: STRONG_HEADERS,
    body: `<!doctype html>
<html lang="en">
<head>${goodHead(
      "Duplicate fixture title | BugRadar",
      "This description is shared by two BugRadar fixture pages so the duplicate checks have something to find.",
      "/passive/links-dup.html",
    )}
</head>
<body><main><h1>Links to a duplicate</h1>${NOTE}<a href="/passive/dup-b.html">Duplicate B</a></main></body>
</html>`,
  },

  // Slow largest image, a long task after load, a late layout shift, render-blocking
  // and uncompressed scripts, an image far larger than displayed.
  "/passive/heavy.html": {
    headers: {},
    body: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Heavy fixture page | BugRadar fixtures</title>
  <script src="/passive/big.js"></script>
  <script src="/passive/small.js"></script>
  <script src="/passive/big.js?copy=2"></script>
  <style>body { margin: 0; font: 16px/1.5 sans-serif; } .block { height: 600px; background: #dde6f3; }</style>
</head>
<body>
  <div class="block"><h1>Heavy fixture page</h1>${NOTE}</div>
  <img src="/passive/slow-hero.png" width="1000" height="400" alt="Slow fixture hero">
  <img src="/passive/big.png" width="100" height="70" alt="Oversized fixture image">
  <script>
    function busy(ms) { var end = Date.now() + ms; while (Date.now() < end) {} }
    window.addEventListener("load", function () {
      setTimeout(function () {
        var banner = document.createElement("div");
        banner.style.height = "300px";
        banner.textContent = "Late banner";
        document.body.insertBefore(banner, document.body.firstChild);
      }, 100);
      setTimeout(function () { busy(450); }, 300);
    });
  </script>
</body>
</html>`,
  },
};
