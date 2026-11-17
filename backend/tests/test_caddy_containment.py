"""Offline checks of an illustrative fixture, not live Caddy configuration."""

import hashlib
import re
import unittest
from pathlib import Path


TEMPLATE_SHA256 = "b3d4a0dc7329e4994ab5fe73598e0dea1b3f9525016d5e9e8c8f7adb79660c9c"
RENDERED_SHA256 = "09be99136c3fa8a5e59d596d49b0737be1d4fc985c86cdc2df35de97d7ef02fb"
HOST_DECLARATIONS = {
    "app_root": "/srv/workbench-example",
    "frontend_dist": '"{{ app_root }}/frontend/dist"',
    "app_domain": "workbench.example.invalid",
    "backend_port": "8000",
}
DENY_HANDLER = b"    handle /runs* {\n        respond 403\n    }\n"
EXPECTED_ACTIVE_LINES = tuple(
    line.strip()
    for line in """
http://workbench.example.invalid {
    @non_acme not path /.well-known/acme-challenge/*
    redir @non_acme https://workbench.example.invalid{uri}
}
https://workbench.example.invalid {
    handle /health {
        reverse_proxy 127.0.0.1:8000
    }
    handle /cases {
        reverse_proxy 127.0.0.1:8000
    }
    handle /runs* {
        respond 403
    }
    handle /demo-fallback* {
        reverse_proxy 127.0.0.1:8000
    }
    handle {
        root * /srv/workbench-example/frontend/dist
        try_files {path} /index.html
        file_server
    }
}
""".splitlines()
    if line.strip()
)


def validate_line_endings(source: bytes) -> None:
    if b"\r" in source:
        raise ValueError("template must use LF line endings")
    if not source.endswith(b"\n") or source.endswith(b"\n\n"):
        raise ValueError("template must have exactly one final newline")


def substitutions(host_source: bytes) -> dict[bytes, bytes]:
    """Recognize flat declarations without evaluating YAML or Jinja."""
    declarations = {}
    for line in host_source.decode("utf-8").splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        match = re.fullmatch(r"([a-z_][a-z0-9_]*): (.+)", line)
        if match is None:
            raise ValueError("unsupported host declaration syntax")
        key, value = match.groups()
        if key in declarations:
            raise ValueError(f"duplicate host declaration: {key}")
        declarations[key] = value
    for key, expected in HOST_DECLARATIONS.items():
        if key not in declarations:
            raise ValueError(f"missing host declaration: {key}")
        if declarations[key] != expected:
            raise ValueError(f"changed host declaration: {key}")

    # Only this already-validated reference is resolved. Other values are inert.
    frontend_dist = declarations["frontend_dist"][1:-1].replace(
        "{{ app_root }}", declarations["app_root"]
    )
    return {
        b"{{ app_domain }}": declarations["app_domain"].encode("utf-8"),
        b"{{ backend_port }}": declarations["backend_port"].encode("utf-8"),
        b"{{ frontend_dist }}": frontend_dist.encode("utf-8"),
    }


def render_template(source: bytes, host_source: bytes) -> bytes:
    validate_line_endings(source)
    replacements = substitutions(host_source)
    if any(token in source for token in (b"{%", b"{#", b"%}", b"#}")):
        raise ValueError("unsupported Jinja construct")
    for expression in re.findall(rb"\{\{.*?\}\}", source, flags=re.DOTALL):
        if expression not in replacements:
            raise ValueError("unsupported template expression")
    rendered = source
    for expression, value in replacements.items():
        rendered = rendered.replace(expression, value)
    if b"{{" in rendered or b"}}" in rendered:
        raise ValueError("unresolved template delimiters")
    return rendered


def validate_routes(rendered: bytes) -> None:
    active = tuple(
        line.strip()
        for line in rendered.decode("utf-8").splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    )
    operational = [
        line for line in active if re.match(r"handle(?:_path)?\s+/runs", line)
    ]
    if len(operational) != 1:
        raise ValueError("expected exactly one operational handler")
    if operational[0] != "handle /runs* {":
        raise ValueError("operational matcher must be /runs*")
    if rendered.count(DENY_HANDLER) != 1:
        raise ValueError("operational handler must contain only respond 403")
    if active != EXPECTED_ACTIVE_LINES:
        raise ValueError("non-operational routes or other directives changed")


def validate_semantics(source: bytes, host_source: bytes) -> bytes:
    """Keep semantic rejection independent of the complete-file hash guards."""
    rendered = render_template(source, host_source)
    validate_routes(rendered)
    return rendered


class CaddyContainmentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[2]
        cls.source = (
            root / "backend" / "tests" / "fixtures" / "caddy" / "Caddyfile.j2"
        ).read_bytes()
        cls.host_source = (
            root / "backend" / "tests" / "fixtures" / "caddy" / "hostvars.yml"
        ).read_bytes()

    def assert_semantic_rejection(self, source, reason):
        self.assertNotEqual(source, self.source, "negative fixture did not mutate")
        with self.assertRaisesRegex(ValueError, re.escape(reason)):
            validate_semantics(source, self.host_source)

    def test_template_sha256(self):
        self.assertEqual(hashlib.sha256(self.source).hexdigest(), TEMPLATE_SHA256)
        self.assertEqual(len(self.source), 690)

    def test_rendered_sha256(self):
        rendered = validate_semantics(self.source, self.host_source)
        self.assertEqual(hashlib.sha256(rendered).hexdigest(), RENDERED_SHA256)
        self.assertEqual(len(rendered), 692)

    def test_lf_and_one_final_newline(self):
        validate_line_endings(self.source)
        self.assertNotIn(b"\r", self.source)
        self.assertTrue(self.source.endswith(b"\n"))
        self.assertFalse(self.source.endswith(b"\n\n"))

    def test_render_preserves_caddy_placeholders_and_routes(self):
        rendered = validate_semantics(self.source, self.host_source)
        self.assertNotIn(b"{{", rendered)
        self.assertNotIn(b"}}", rendered)
        self.assertEqual(rendered.count(DENY_HANDLER), 1)
        self.assertIn(b"try_files {path} /index.html\n", rendered)
        self.assertIn(b"https://workbench.example.invalid{uri}\n", rendered)
        self.assertIn(b"https://workbench.example.invalid {\n", rendered)

    def test_expected_host_substitutions(self):
        self.assertEqual(substitutions(self.host_source), {
            b"{{ app_domain }}": b"workbench.example.invalid",
            b"{{ backend_port }}": b"8000",
            b"{{ frontend_dist }}": (
                b"/srv/workbench-example/frontend/dist"
            ),
        })

    def test_reject_restored_proxy(self):
        proxy = DENY_HANDLER.replace(
            b"respond 403", b"reverse_proxy 127.0.0.1:{{ backend_port }}"
        )
        self.assert_semantic_rejection(
            self.source.replace(DENY_HANDLER, proxy, 1),
            "operational handler must contain only respond 403",
        )

    def test_reject_narrowed_matcher(self):
        self.assert_semantic_rejection(
            self.source.replace(b"handle /runs* {", b"handle /runs/* {", 1),
            "operational matcher must be /runs*",
        )

    def test_reject_duplicate_handler(self):
        self.assert_semantic_rejection(
            self.source.replace(DENY_HANDLER, DENY_HANDLER * 2, 1),
            "expected exactly one operational handler",
        )

    def test_reject_changed_other_route(self):
        self.assert_semantic_rejection(
            self.source.replace(b"handle /health {", b"handle /healthz {", 1),
            "non-operational routes or other directives changed",
        )

    def test_reject_alternative_proxy(self):
        self.assert_semantic_rejection(
            self.source.replace(
                b"        file_server\n",
                b"        reverse_proxy 127.0.0.1:{{ backend_port }}\n",
                1,
            ),
            "non-operational routes or other directives changed",
        )

    def test_reject_unknown_expression(self):
        self.assert_semantic_rejection(
            self.source + b"# {{ unknown }}\n", "unsupported template expression"
        )

    def test_reject_modified_expression(self):
        for expression in (b"{{app_domain}}", b"{{ app_domain | lower }}"):
            with self.subTest(expression=expression):
                self.assert_semantic_rejection(
                    self.source.replace(b"{{ app_domain }}", expression, 1),
                    "unsupported template expression",
                )

    def test_reject_jinja_statements_and_comments(self):
        for syntax in (b"{% if true %}\n", b"{# comment #}\n"):
            with self.subTest(syntax=syntax):
                self.assert_semantic_rejection(
                    self.source + syntax, "unsupported Jinja construct"
                )

    def test_reject_unresolved_opening_delimiter(self):
        self.assert_semantic_rejection(
            self.source + b"# {{ unfinished\n", "unresolved template delimiters"
        )

    def test_reject_unresolved_closing_delimiter(self):
        self.assert_semantic_rejection(
            self.source + b"# stray }}\n", "unresolved template delimiters"
        )

    def test_reject_missing_final_newline(self):
        self.assert_semantic_rejection(
            self.source[:-1], "template must have exactly one final newline"
        )

    def test_reject_extra_final_newline(self):
        self.assert_semantic_rejection(
            self.source + b"\n", "template must have exactly one final newline"
        )

    def test_reject_crlf(self):
        self.assert_semantic_rejection(
            self.source.replace(b"\n", b"\r\n"), "template must use LF line endings"
        )

    def test_reject_missing_host_declarations(self):
        for key, value in HOST_DECLARATIONS.items():
            with self.subTest(key=key):
                line = f"{key}: {value}\n".encode("utf-8")
                mutated = self.host_source.replace(line, b"", 1)
                self.assertNotEqual(mutated, self.host_source)
                with self.assertRaisesRegex(ValueError, f"missing host declaration: {key}"):
                    substitutions(mutated)

    def test_reject_duplicate_host_declarations(self):
        for key, value in HOST_DECLARATIONS.items():
            with self.subTest(key=key):
                mutated = self.host_source + f"{key}: {value}\n".encode("utf-8")
                with self.assertRaisesRegex(ValueError, f"duplicate host declaration: {key}"):
                    substitutions(mutated)

    def test_reject_changed_host_declarations(self):
        for key, value in HOST_DECLARATIONS.items():
            with self.subTest(key=key):
                line = f"{key}: {value}\n".encode("utf-8")
                mutated = self.host_source.replace(
                    line, f"{key}: changed\n".encode("utf-8"), 1
                )
                self.assertNotEqual(mutated, self.host_source)
                with self.assertRaisesRegex(ValueError, f"changed host declaration: {key}"):
                    substitutions(mutated)

    def test_reject_conflicting_host_declarations(self):
        for key in HOST_DECLARATIONS:
            with self.subTest(key=key):
                mutated = self.host_source + f"{key}: conflicting\n".encode("utf-8")
                with self.assertRaisesRegex(ValueError, f"duplicate host declaration: {key}"):
                    substitutions(mutated)

    def test_reject_unsupported_host_syntax(self):
        for extra in (
            b'"backend_port": 9000\n',
            b"vars:\n  backend_port: 9000\n",
            b"<<: *other\n",
            b"---\nbackend_port: 9000\n",
        ):
            with self.subTest(extra=extra):
                with self.assertRaisesRegex(ValueError, "unsupported host declaration syntax"):
                    substitutions(self.host_source + extra)

    def test_hash_guard_is_independent_of_semantic_checks(self):
        mutated = self.source + b"# unapproved comment\n"
        validate_semantics(mutated, self.host_source)
        self.assertNotEqual(hashlib.sha256(mutated).hexdigest(), TEMPLATE_SHA256)


if __name__ == "__main__":
    unittest.main(verbosity=2)
