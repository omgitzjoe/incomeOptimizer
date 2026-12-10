"""Document API flow tests with fake files and an in-memory Storage stand-in."""

import base64
import json
import unittest
from unittest.mock import patch
from uuid import UUID

from flask import Flask, g, jsonify, request
from werkzeug.exceptions import HTTPException

from benefits_documents import (
    BUCKET, MAX_DOCUMENT_BYTES, MAX_REQUEST_BYTES, MAX_VAULT_BYTES, USAGE_PAGE_SIZE, DocumentNotFound,
    StorageUnavailable, register_benefits_documents, sample_pdf,
)

OWNER = UUID("00875c2d-987e-4df7-8eef-37be6b955419")
OTHER = UUID("15b741e4-da3e-433c-9491-2cea342c421e")
FOREIGN_DOC = str(UUID("650a93fc-792b-47aa-b70e-f90bcdf71e5e"))
OWNER_AUTH = "Bearer fixture.owner.token"
OTHER_AUTH = "Bearer fixture.other.token"
# These deliberately inert fixture bytes have a file signature; they are not a real pay stub.
FAKE_PDF = b"%PDF-1.7\nFictional test file only\n" + b" " * 9000


class DocumentsTest(unittest.TestCase):
    def setUp(self):
        self.setup_client()

    def setup_client(self, synthetic_only=False):
        app = Flask(__name__)
        app.config.update(TESTING=True, MAX_CONTENT_LENGTH=8192)

        @app.before_request
        def authenticated():
            identity = request.headers.get("Authorization")
            if identity == OWNER_AUTH:
                g.user_id = OWNER
            elif identity == OTHER_AUTH:
                g.user_id = OTHER
            else:
                return jsonify(error="Sign in to continue."), 401

        @app.errorhandler(HTTPException)
        def http_error(error):
            return jsonify(error=error.description), error.code

        register_benefits_documents(app, supabase_url="https://fixture.supabase.co",
                                    publishable_key="sb_publishable_fixture", owner_id=OWNER,
                                    synthetic_only=synthetic_only)
        self.client = app.test_client()
        self.owner = {"Authorization": OWNER_AUTH}
        self.other = {"Authorization": OTHER_AUTH}
        self.documents = "/api/v1/documents"
        self.objects = {}
        self.omit_user_metadata = False
        self.provider = self.enterContext(patch("benefits_documents.storage_call", side_effect=self.fake_storage))

    def test_preview_accepts_only_builtin_sample_and_roundtrips(self):
        self.setup_client(synthetic_only=True)
        arbitrary = dict(filename="real.pdf", content_base64=base64.b64encode(FAKE_PDF[:200]).decode())
        self.assertEqual(self.client.post(self.documents, headers=self.owner, json=arbitrary).status_code, 403)
        self.provider.assert_not_called()
        result = self.client.post(self.documents, headers=self.owner, json={"sample": "yes"})
        self.assertEqual(result.status_code, 201)
        self.assertEqual(result.json["filename"], "Income-Optimizer-Sample.pdf")
        target = self.documents + "/" + result.json["id"]
        self.assertEqual(self.client.get(target, headers=self.owner).data, sample_pdf())
        self.assertEqual(self.client.delete(target, headers=self.owner).status_code, 200)
        self.assertEqual(self.client.get(target, headers=self.owner).status_code, 404)

    def fake_storage(self, url, key, auth, method, path, body=None, headers=None, **_limits):
        self.assertEqual(url, "https://fixture.supabase.co")
        self.assertEqual(key, "sb_publishable_fixture")
        self.assertEqual(auth, OWNER_AUTH)
        if method == "POST" and path == f"/object/list/{BUCKET}":
            params = json.loads(body)
            prefix = params["prefix"] + "/"
            rows = [
                dict(meta, name=name.removeprefix(prefix))
                for name, (meta, _data) in sorted(self.objects.items())
                if name.startswith(prefix) and params.get("search", "") in name.removeprefix(prefix)
            ]
            if self.omit_user_metadata:
                for row in rows:
                    row.pop("user_metadata", None)
            return json.dumps(rows[params["offset"]:params["offset"] + params["limit"]]).encode()
        if method == "POST":
            object_path = path.removeprefix(f"/object/{BUCKET}/")
            self.assertRegex(object_path, rf"^{OWNER}/[0-9a-f-]{{36}}$")
            self.assertNotIn(object_path, self.objects)
            self.assertEqual(headers["x-upsert"], "false")
            custom = json.loads(base64.b64decode(headers["x-metadata"]))
            self.objects[object_path] = (
                {"id": "provider-id", "metadata": {"size": len(body), "mimetype": headers["Content-Type"]},
                 "user_metadata": custom, "created_at": "2026-12-10T00:00:00+00:00"}, body,
            )
            return b"{}"
        if method == "GET" and path.startswith(f"/object/info/authenticated/{BUCKET}/"):
            name = path.removeprefix(f"/object/info/authenticated/{BUCKET}/")
            self.assertTrue(name.startswith(str(OWNER) + "/"))
            if name not in self.objects:
                raise DocumentNotFound
            return json.dumps({"metadata": self.objects[name][0]["user_metadata"]}).encode()
        if method == "GET":
            name = path.removeprefix(f"/object/authenticated/{BUCKET}/")
            self.assertTrue(name.startswith(str(OWNER) + "/"))
            if name not in self.objects:
                raise DocumentNotFound
            return self.objects[name][1]
        self.assertEqual(method, "DELETE")
        self.assertEqual(path, f"/object/{BUCKET}")
        names = json.loads(body)["prefixes"]
        self.assertTrue(all(name.startswith(str(OWNER) + "/") for name in names))
        return json.dumps([{"name": name} for name in names if self.objects.pop(name, None)]).encode()

    def upload(self, data=FAKE_PDF, name="Fictional Pay Stub.pdf", headers=None):
        return self.client.post(self.documents, headers=self.owner if headers is None else headers,
                                json={"filename": name, "content_base64": base64.b64encode(data).decode()})

    def test_synthetic_roundtrip(self):
        uploaded = self.upload()
        self.assertEqual(uploaded.status_code, 201)
        item = uploaded.get_json()
        self.assertEqual(item["filename"], "Fictional Pay Stub.pdf")
        path = self.documents + "/" + item["id"]
        listed = self.client.get(self.documents, headers=self.owner).get_json()
        self.assertEqual(listed["documents"][0]["filename"], item["filename"])
        self.assertEqual(listed["documents"][0]["size"], len(FAKE_PDF))
        self.assertEqual(listed["max_bytes"], MAX_DOCUMENT_BYTES)
        self.assertIsNone(listed["next_offset"])
        downloaded = self.client.get(path, headers=self.owner)
        self.assertEqual(downloaded.data, FAKE_PDF)
        self.assertEqual(downloaded.headers["Content-Type"], "application/octet-stream")
        self.assertIn("attachment", downloaded.headers["Content-Disposition"])
        self.assertIn("no-store", downloaded.headers["Cache-Control"])
        self.assertEqual(downloaded.headers["X-Content-Type-Options"], "nosniff")
        response = self.client.delete(path, headers=self.owner)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.get_json()["deleted"])
        self.assertEqual(self.client.get(path, headers=self.owner).status_code, 404)
        self.assertEqual(self.client.delete(path, headers=self.owner).status_code, 404)
        self.assertEqual(self.client.get(self.documents, headers=self.owner).get_json()["documents"], [])

    def test_vault_full_then_delete_and_retry(self):
        # Model provider metadata for a large existing object without transmitting real files.
        large = f"{OWNER}/{FOREIGN_DOC}"
        self.objects[large] = ({"id": "large-fixture", "metadata": {
            "size": MAX_VAULT_BYTES - 200, "mimetype": "application/pdf",
        }, "user_metadata": {"filename": "large-fixture.pdf"}}, b"")
        self.assertEqual(self.upload(data=FAKE_PDF[:201]).status_code, 409)
        added = self.upload(data=FAKE_PDF[:200])
        self.assertEqual(added.status_code, 201)
        listed = self.client.get(self.documents, headers=self.owner).get_json()
        self.assertEqual(listed["usage"], dict(bytes=MAX_VAULT_BYTES, max_bytes=MAX_VAULT_BYTES))
        self.assertEqual(self.upload().status_code, 409)
        self.assertEqual(len(self.objects), 2)
        path = self.documents + "/" + FOREIGN_DOC
        self.assertEqual(self.client.delete(path, headers=self.owner).status_code, 200)
        self.assertEqual(self.upload().status_code, 201)

    def test_more_than_twenty_files_and_sizes_beyond_first_usage_page(self):
        object_count = USAGE_PAGE_SIZE + 1
        for i in range(object_count):
            name = f"{OWNER}/{UUID(int=i + 1)}"
            self.objects[name] = ({"id": "fixture", "metadata": {
                "size": 200, "mimetype": "application/pdf",
            }, "user_metadata": {"filename": "fixture.pdf"}, "user_metadata": {"filename": "large-fixture.pdf"}}, b"")
        result = self.upload(data=FAKE_PDF[:200])
        self.assertEqual(result.status_code, 201)
        listed = self.client.get(self.documents, headers=self.owner).get_json()
        self.assertEqual(listed["usage"]["bytes"], (object_count + 1) * 200)
        self.assertTrue(listed["next_offset"])

    def test_provider_list_without_user_metadata_uses_owner_scoped_info(self):
        self.omit_user_metadata = True
        item = self.upload(name="Fictional expense.pdf").get_json()
        result = self.client.get(self.documents, headers=self.owner).get_json()
        self.assertEqual(result["documents"][0]["filename"], "Fictional expense.pdf")
        download = self.client.get(self.documents + "/" + item["id"], headers=self.owner)
        self.assertIn("Fictional expense.pdf", download.headers["Content-Disposition"])

    def test_owner_auth_before_any_storage_action(self):
        for headers, status in (({}, 401), (self.other, 403)):
            with self.subTest(status=status):
                path = self.documents + "/" + FOREIGN_DOC
                self.assertEqual(self.client.get(self.documents, headers=headers).status_code, status)
                self.assertEqual(self.upload(headers=headers).status_code, status)
                self.assertEqual(self.client.get(path, headers=headers).status_code, status)
                self.assertEqual(self.client.delete(path, headers=headers).status_code, status)
        self.provider.assert_not_called()

    def test_foreign_path_is_never_requested(self):
        self.objects[f"{OTHER}/{FOREIGN_DOC}"] = ({"id": "not-accessible"}, FAKE_PDF)
        path = self.documents + "/" + FOREIGN_DOC
        self.assertEqual(self.client.get(path, headers=self.owner).status_code, 404)
        self.assertEqual(self.client.delete(path, headers=self.owner).status_code, 404)
        self.assertIn(f"{OTHER}/{FOREIGN_DOC}", self.objects)

    def test_rejects_invalid_names_signatures_and_request_sizes(self):
        for name in ("../fixture.pdf", "fake\r\n.pdf", "a\u202eb.pdf", ".hidden.pdf"):
            self.assertEqual(self.upload(name=name).status_code, 400)
        self.assertEqual(self.upload(data=b"<!doctype html>fixture").status_code, 415)
        self.assertEqual(self.upload(name="fake.png").status_code, 415)
        self.assertEqual(self.upload(data=b"x" * (MAX_DOCUMENT_BYTES + 1)).status_code, 413)
        malformed = self.client.post(self.documents, headers=self.owner, json={
            "filename": "fixture.pdf", "content_base64": "!",
        })
        self.assertEqual(malformed.status_code, 400)
        beyond_parser = self.client.post(self.documents, headers=self.owner, data=b" " * (MAX_REQUEST_BYTES + 1),
                                        content_type="application/json")
        self.assertEqual(beyond_parser.status_code, 413)
        self.provider.assert_not_called()

    def test_accepts_largest_supported_file_and_keeps_server_errors_generic(self):
        data = FAKE_PDF.ljust(MAX_DOCUMENT_BYTES, b" ")
        self.assertEqual(self.upload(data=data).status_code, 201)
        self.provider.side_effect = StorageUnavailable("private filename must not leak")
        response = self.client.get(self.documents, headers=self.owner)
        self.assertEqual(response.status_code, 503)
        self.assertNotIn(b"private filename", response.data)

    def test_inconsistent_upstream_bytes_are_not_served(self):
        doc = self.upload().get_json()
        name = f"{OWNER}/{doc['id']}"
        self.objects[name] = (self.objects[name][0], b"not fixture")
        result = self.client.get(self.documents + "/" + doc["id"], headers=self.owner)
        self.assertEqual(result.status_code, 503)
        self.assertNotIn(b"not fixture", result.data)

    def test_disabled_registration_requires_real_owner_id(self):
        with self.assertRaises(RuntimeError):
            register_benefits_documents(Flask(__name__), supabase_url="", publishable_key="", owner_id=None)


if __name__ == "__main__":
    unittest.main()
