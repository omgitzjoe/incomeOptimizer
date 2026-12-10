"""Private document routes for the single-owner preview, disabled by default."""

import base64
from binascii import Error as Base64Error
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from datetime import datetime, timezone
from http.client import HTTPException
from io import BytesIO
import json
import re
import unicodedata
from urllib.error import HTTPError
from urllib.request import Request, build_opener
from uuid import UUID, uuid4

from flask import g, jsonify, request, send_file

from cloud_auth import NoRedirect

BUCKET = "benefits-verification-documents"
# Transport limit for the legacy JSON path, not the vault quota.
MAX_DOCUMENT_BYTES = 3 * 1024 * 1024
# Base64 expands the file to 4 MiB; the small JSON envelope stays below 4.5 MB.
MAX_REQUEST_BYTES = 4 * ((MAX_DOCUMENT_BYTES + 2) // 3) + 4096
MAX_VAULT_BYTES = 60 * 1024 * 1024
USAGE_PAGE_SIZE = 100
PAGE_SIZE = 25
KNOWN_TYPES = {
    "application/pdf": (b"%PDF-", (".pdf",)),
    "image/jpeg": (b"\xff\xd8\xff", (".jpeg", ".jpg")),
    "image/png": (b"\x89PNG\r\n\x1a\n", (".png",)),
}


def sample_pdf():
    """One valid PDF fixture with no personal information or active content."""
    stream = b"BT /F1 18 Tf 70 710 Td (Income Optimizer - SAMPLE DOCUMENT) Tj ET"
    objects = (
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length " + str(len(stream)).encode("ascii") + b" >>\nstream\n" + stream + b"\nendstream",
    )
    data = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, obj in enumerate(objects, 1):
        offsets.append(len(data))
        data += f"{number} 0 obj\n".encode("ascii") + obj + b"\nendobj\n"
    xref = len(data)
    data += b"xref\n0 6\n0000000000 65535 f \n"
    for offset in offsets:
        data += f"{offset:010d} 00000 n \n".encode("ascii")
    data += f"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode("ascii")
    return bytes(data)


class StorageUnavailable(Exception):
    pass


class DocumentNotFound(Exception):
    pass


def safe_filename(value):
    if not isinstance(value, str):
        return None
    value = unicodedata.normalize("NFC", value).strip()
    if (
        not 1 <= len(value) <= 120
        or value.startswith(".")
        or any(c in '/\\:<>"|?*' or unicodedata.category(c).startswith("C") for c in value)
    ):
        return None
    return value


def content_type(data):
    for kind, (signature, _ext) in KNOWN_TYPES.items():
        if data.startswith(signature):
            return kind
    return None


def matching_filename(name, kind):
    return bool(name and kind in KNOWN_TYPES and name.lower().endswith(KNOWN_TYPES[kind][1]))


def storage_call(url, key, auth, method, path, body=None, headers=None, maximum=1024 * 1024,
                 allow_not_found=False, timeout=8):
    req = Request(
        url + "/storage/v1" + path,
        data=body,
        headers={"apikey": key, "Authorization": auth, **(headers or {})},
        method=method,
    )
    try:
        with build_opener(NoRedirect()).open(req, timeout=timeout) as response:
            data = response.read(maximum + 1)
            if len(data) > maximum:
                raise StorageUnavailable
            return data
    except HTTPError as exc:
        code = exc.code
        exc.close()
        # Never copy provider error strings, object paths, headers, or filenames into errors or logs.
        if allow_not_found and code in (403, 404):
            raise DocumentNotFound from None
        raise StorageUnavailable from None
    except (OSError, HTTPException):
        raise StorageUnavailable from None


def register_benefits_documents(app, *, supabase_url, publishable_key, owner_id, synthetic_only=False, write_lock=nullcontext):
    """Register after provisioning and testing; callers must have verified g.user_id."""
    if not isinstance(owner_id, UUID):
        raise RuntimeError("A verified preview owner is required to enable the document vault.")

    def require_owner():
        return getattr(g, "user_id", None) == owner_id

    def call(*args, **kwargs):
        return storage_call(supabase_url, publishable_key, request.headers["Authorization"],
                            *args, **kwargs)

    def json_call(method, path, body):
        raw = call(method, path, json.dumps(body).encode("utf-8"),
                   headers={"Content-Type": "application/json"})
        try:
            rows = json.loads(raw)
        except (ValueError, UnicodeError, RecursionError):
            raise StorageUnavailable from None
        if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
            raise StorageUnavailable
        return rows

    def list_objects(limit, *, offset=0, search=None):
        query = {
            "prefix": str(owner_id),
            "limit": limit,
            "offset": offset,
            "sortBy": {"column": "name", "order": "asc"},
        }
        if search is not None:
            query["search"] = search
        return json_call("POST", "/object/list/" + BUCKET, query)

    def vault_usage(complete_rows=None):
        # Count every committed object's provider-reported size, not just the visible page.
        used_bytes = 0
        offset = 0
        while True:
            rows = complete_rows if complete_rows is not None else list_objects(USAGE_PAGE_SIZE, offset=offset)
            for row in rows:
                metadata = row.get("metadata")
                size = metadata.get("size") if isinstance(metadata, dict) else None
                if type(size) is not int or size <= 0:
                    raise StorageUnavailable
                used_bytes += size
            if complete_rows is not None or len(rows) < USAGE_PAGE_SIZE:
                return used_bytes
            offset += len(rows)

    def complete_metadata(rows):
        # Some Storage list versions return system metadata but omit user_metadata.
        # Fetch only missing metadata, using a bounded batch and the same owner token.
        auth = request.headers["Authorization"]

        def fetch(row):
            name = row.get("name")
            if not isinstance(name, str) or not re.fullmatch(r"[0-9a-f-]{36}", name):
                return row
            try:
                if str(UUID(name)) != name or row.get("user_metadata") is not None or not row.get("id"):
                    return row
                path = f"/object/info/authenticated/{BUCKET}/{owner_id}/{name}"
                raw = storage_call(supabase_url, publishable_key, auth, "GET", path,
                                   maximum=16 * 1024, allow_not_found=True, timeout=4)
                info = json.loads(raw)
                if isinstance(info, dict):
                    return {**row, "user_metadata": info.get("metadata")}
            except (DocumentNotFound, StorageUnavailable, ValueError, UnicodeError, RecursionError):
                # A concurrent deletion or metadata outage must not disclose another filename.
                pass
            return row

        if all(row.get("user_metadata") is not None for row in rows):
            return rows
        with ThreadPoolExecutor(max_workers=8) as workers:
            return list(workers.map(fetch, rows))

    def document_info(row):
        name = row.get("name")
        try:
            document_id = str(UUID(name))
        except (ValueError, AttributeError, TypeError):
            return None
        if document_id != name or not row.get("id"):
            return None
        metadata = row.get("metadata")
        if not isinstance(metadata, dict):
            return None
        kind = metadata.get("mimetype")
        size = metadata.get("size")
        if not isinstance(kind, str) or kind not in KNOWN_TYPES or type(size) is not int or not 0 < size <= MAX_DOCUMENT_BYTES:
            return None
        custom = row.get("user_metadata")
        filename = safe_filename(custom.get("filename")) if isinstance(custom, dict) else None
        if not matching_filename(filename, kind):
            filename = "document" + KNOWN_TYPES[kind][1][0]
        created_at = row.get("created_at")
        return {"id": document_id, "filename": filename, "content_type": kind, "size": size,
                "created_at": created_at if isinstance(created_at, str) else None}

    @app.errorhandler(StorageUnavailable)
    def unavailable(_error):
        return jsonify(error="Document storage is temporarily unavailable."), 503

    @app.errorhandler(DocumentNotFound)
    def not_found(_error):
        return jsonify(error="Document not found."), 404

    @app.get("/api/v1/documents")
    def list_documents():
        if not require_owner():
            return jsonify(error="This preview is only available to its owner."), 403
        offset = request.args.get("offset", "0")
        if not re.fullmatch(r"[0-9]{1,6}", offset):
            return jsonify(error="Invalid document page."), 400
        offset = int(offset)
        rows = list_objects(PAGE_SIZE + 1, offset=offset)
        documents = [item for row in complete_metadata(rows[:PAGE_SIZE]) if (item := document_info(row))]
        usage = None if offset else dict(
            bytes=vault_usage(rows if len(rows) <= PAGE_SIZE else None), max_bytes=MAX_VAULT_BYTES
        )
        return jsonify(documents=documents, max_bytes=MAX_DOCUMENT_BYTES, usage=usage,
                       next_offset=offset + PAGE_SIZE if len(rows) > PAGE_SIZE else None)

    @app.post("/api/v1/documents")
    def upload_document():
        if not require_owner():
            return jsonify(error="This preview is only available to its owner."), 403
        if not request.is_json:
            return jsonify(error="Use JSON to upload a document."), 415
        if synthetic_only:
            if request.get_json(silent=True) != {"sample": "yes"}:
                return jsonify(error="This preview accepts only the built-in sample PDF."), 403
            filename, data = "Income-Optimizer-Sample.pdf", sample_pdf()
        else:
            request.max_content_length = MAX_REQUEST_BYTES
            value = request.get_json(silent=True)
            if not isinstance(value, dict) or value.keys() != {"filename", "content_base64"}:
                return jsonify(error="Provide a filename and file data."), 400
            filename = safe_filename(value["filename"])
            encoded = value["content_base64"]
            if not filename or not isinstance(encoded, str):
                return jsonify(error="Provide a valid filename and file data."), 400
            if len(encoded) > MAX_REQUEST_BYTES - 4096:
                return jsonify(error="Documents must be 3 MiB or smaller."), 413
            try:
                data = base64.b64decode(encoded, validate=True)
            except (ValueError, Base64Error):
                return jsonify(error="The file could not be read."), 400
            if len(data) > MAX_DOCUMENT_BYTES:
                return jsonify(error="Documents must be 3 MiB or smaller."), 413
        kind = content_type(data)
        if not matching_filename(filename, kind):
            return jsonify(error="Choose a PDF, JPG, or PNG with a matching file extension."), 415

        doc_id = str(uuid4())
        metadata = base64.b64encode(json.dumps({"filename": filename}).encode("utf-8")).decode("ascii")
        with write_lock():
            if vault_usage() + len(data) > MAX_VAULT_BYTES:
                return jsonify(error="Vault full. Download a copy, then delete a file to free up space."), 409
            call("POST", f"/object/{BUCKET}/{owner_id}/{doc_id}", data,
                 headers={"Content-Type": kind, "Cache-Control": "max-age=0", "x-metadata": metadata,
                          "x-upsert": "false", "x-robots-tag": "noindex, nofollow"})
        return jsonify(id=doc_id, filename=filename, content_type=kind, size=len(data),
                       created_at=datetime.now(timezone.utc).isoformat()), 201

    @app.get("/api/v1/documents/<uuid:document_id>")
    def download_document(document_id):
        if not require_owner():
            return jsonify(error="This preview is only available to its owner."), 403
        rows = [row for row in list_objects(5, search=str(document_id)) if row.get("name") == str(document_id)]
        item = next((document_info(row) for row in complete_metadata(rows)), None)
        if item is None:
            raise DocumentNotFound
        path = f"/object/authenticated/{BUCKET}/{owner_id}/{document_id}"
        data = call("GET", path, maximum=MAX_DOCUMENT_BYTES, allow_not_found=True)
        if content_type(data) != item["content_type"] or len(data) != item["size"]:
            # Even if an owner uploads directly to Storage, reject inconsistent bytes here.
            raise StorageUnavailable
        response = send_file(BytesIO(data), mimetype="application/octet-stream", as_attachment=True,
                             download_name=item["filename"], conditional=False, max_age=0, etag=False)
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["Content-Security-Policy"] = "sandbox; default-src 'none'"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.delete("/api/v1/documents/<uuid:document_id>")
    def delete_document(document_id):
        if not require_owner():
            return jsonify(error="This preview is only available to its owner."), 403
        path = f"{owner_id}/{document_id}"
        # Keep this listing stable during another request's quota scan.
        with write_lock():
            deleted = json_call("DELETE", f"/object/{BUCKET}", {"prefixes": [path]})
        if not any(row.get("name") == path for row in deleted):
            raise DocumentNotFound
        return jsonify(deleted=True)
