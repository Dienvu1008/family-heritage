# ADR 0006: Server-side sessions in an HttpOnly cookie

Status: accepted

Opaque random tokens (256 bit) stored as SHA-256 hashes; browser receives them in an `HttpOnly; SameSite=Strict` cookie (`Secure` when PUBLIC_URL is https). Cookie-authenticated writes require the `X-FH-CSRF: 1` header. Bearer tokens remain available for scripts and tests.

Rejected: JWTs (no immediate revocation without a deny-list; revocation is a core requirement), tokens in localStorage (readable by any XSS). Media `<img>`/`<audio>` tags work with the cookie, so no media tokens in URLs are needed.
