"""Verify the reviewed hosted source manifest can boot without local-only files."""
import ast
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[1]

class DeployManifestTest(unittest.TestCase):
    def test_minimal_hosted_source_tree(self):
        files = (ROOT / "deploy-files.txt").read_text().splitlines()
        self.assertEqual(files, sorted(set(files)))
        paths = set(files)
        self.assertTrue({"app.py", "vercel.json", "requirements.txt", "ledger_records.py",
                         "scripts/build-vercel-preview.sh", "frontend/package-lock.json",
                         "frontend/src/ledgerPresentation.ts",
                         "static/privacy.html", "static/terms.html",
                         "static/account-deletion.html", "static/native-security-check.js"} <= paths)
        self.assertTrue({"web_app.py", "python_companion.py", "static/app.css"}.isdisjoint(paths))
        local_modules = {file.stem for file in ROOT.glob("*.py")}
        for name in files:
            rel = PurePosixPath(name)
            source = ROOT / name
            self.assertFalse(rel.is_absolute() or ".." in rel.parts)
            self.assertTrue(source.is_file() and not source.is_symlink(), name)
            self.assertNotIn(rel.parts[0], {"db", "tests", "docs", "templates", "backups"})
            self.assertNotIn(source.suffix, {".apk", ".aab", ".p12", ".pem", ".dump", ".age"})
            self.assertNotIn(".env", name)
            if source.suffix == ".py":
                for node in ast.walk(ast.parse(source.read_text())):
                    imports = ([alias.name.split(".")[0] for alias in node.names]
                               if isinstance(node, ast.Import) else
                               [node.module.split(".")[0]] if isinstance(node, ast.ImportFrom) and node.module else [])
                    for module in set(imports) & local_modules:
                        self.assertIn(module + ".py", paths, f"{name} needs {module}")
        # Fresh staging directory contains only the manifest, no local browser
        # templates, database dumps, untracked config or test fixtures.
        with TemporaryDirectory() as tmp:
            stage = Path(tmp)
            for name in files:
                target = stage / name
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT / name, target)
            env = {k: v for k, v in os.environ.items() if k in ("PATH", "SYSTEMROOT", "WINDIR", "LANG", "LC_ALL")}
            env.update(INCOME_EXPO_DEMO="1", PGDATABASE="manifest_fixture_demo")
            subprocess.run([sys.executable, "-c", """
from expo_api import create_api
from app import app
assert app.url_map is not None
client = create_api().test_client()
for url in ('/privacy', '/terms', '/account-deletion'):
    assert client.get(url).status_code == 200, url
assert client.get('/healthz').status_code == 204
assert client.get('/native-security-check').status_code == 404
assert client.get('/').status_code == 503 # frontend has not been built
"""], cwd=stage, env=env, check=True, timeout=30)

if __name__ == "__main__":
    unittest.main()
