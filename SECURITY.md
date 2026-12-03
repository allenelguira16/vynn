# Security model

Vynn provides runtime and protocol safeguards, but it is not an authentication,
authorization, HTML-sanitization, or deployment-security product. Applications
remain responsible for deciding who may access each resource.

## Server functions

Treat every server function as a public network endpoint. Generated function
IDs and TypeScript types are not authorization controls.

- Authenticate the caller inside the server function or trusted server
  middleware. Never rely on a client-side route guard.
- Authorize every operation against the authenticated principal and the
  specific resource being accessed. Do not assume that a valid identifier
  grants permission to read or mutate a record.
- Validate all untrusted arguments at runtime. TypeScript annotations are
  erased before requests reach the server.
- Treat compiler captures as untrusted input too. They originate in the
  browser and can be modified by a caller.
- Avoid returning secrets, database entities, internal error details, or
  privileged fields to the browser.

Runtime validation belongs in each server function, where the function's domain rules are visible. Validate both arguments and compiler captures as untrusted input before using them. TypeScript annotations alone do not validate network data.

Validation checks data shape. It does not authenticate users or authorize
resource access. Those checks belong in the implementation or trusted
middleware and must run on every request.

## Cross-origin requests and CSRF

The server-function endpoint requires an exact `Origin` match with the request
origin or an origin explicitly listed in `allowedOrigins`. Cross-site requests
reported by Fetch Metadata are accepted only when their origin is explicitly
listed. Keep this list as small as possible.

Origin and Fetch Metadata checks are CSRF defenses, not authentication. Do not
use wildcard origins, reflect arbitrary origins, or treat CORS as a substitute
for authorization. Applications using cookies should also configure secure,
HttpOnly, appropriately scoped SameSite cookies.

## HTML and URL sinks

Vynn rejects executable and unsupported URL schemes in URL-bearing DOM, SSR,
and document-head attributes. This is defense in depth, not a general-purpose
HTML sanitizer.

The `html` prop is an explicit raw-HTML injection sink. Only pass content that
is trusted or sanitized with a vetted HTML sanitizer. Never pass user-generated
HTML directly to it. The URL policy does not sanitize HTML strings, CSS, SVG
markup, or arbitrary embedded documents.

## Deployment responsibilities

Production deployments should additionally provide:

- HTTPS and secure cookie configuration.
- Rate limiting and concurrency controls at the application, gateway, or
  platform layer.
- Request and execution timeouts appropriate to the workload.
- Secret management outside client bundles and source control.
- Structured logging and error monitoring without logging credentials or
  sensitive request bodies.
- Dependency and vulnerability monitoring.

## Reporting a vulnerability

Please report suspected security vulnerabilities privately to the repository
maintainer rather than opening a public issue with an exploit or sensitive
details. Include the affected version or commit, impact, and a minimal
reproduction when possible.
