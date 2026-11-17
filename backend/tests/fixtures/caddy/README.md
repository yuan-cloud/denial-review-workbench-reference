# Illustrative Caddy containment fixture

These files are inputs for the offline acceptance tests in [test_caddy_containment.py](../../test_caddy_containment.py). They illustrate a routing policy; they are not an installed Caddy configuration. `workbench.example.invalid` is fictional, `/srv/workbench-example` is an example root, and port 8000 represents the local backend interface.

The pattern redirects non-ACME HTTP requests to HTTPS, proxies `/health`, `/cases` and `/demo-fallback*` to a loopback backend, denies paths starting with `/runs` through the `/runs*` matcher with 403, and serves static files through the catch-all. Narrowing the matcher to `/runs/*` fails the tests because it no longer denies the same paths.

The 24 test methods check template/rendered bytes, constrained substitutions and rejection mutations. They do not start Caddy or verify live routing or TLS. The backend has no application authentication; direct access bypasses this illustrative edge policy.
