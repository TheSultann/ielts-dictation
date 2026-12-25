"""Optional audio upload helpers for Hugging Face Hub (S7ltan/ielts-audio) and Cloudflare R2."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

DEFAULT_HF_DATASET_REPO = "S7ltan/ielts-audio"


class UploadError(RuntimeError):
    """Raised when uploading audio to Hugging Face Hub or Cloudflare R2 fails."""


def upload_to_hf_dataset(
    local_path: str | Path,
    path_in_repo: str,
    repo_id: str = DEFAULT_HF_DATASET_REPO,
    token: str | None = None,
    api_client: Any | None = None,
) -> str:
    """Upload a prepared .m4a file to the Hugging Face audio dataset repository."""
    src = Path(local_path)
    if not src.is_file():
        raise FileNotFoundError(f"Audio file to upload not found: {src}")

    clean_repo_path = path_in_repo.replace("\\", "/").lstrip("/")
    if not clean_repo_path:
        raise ValueError("path_in_repo must not be empty")

    client = api_client
    if client is None:
        try:
            from huggingface_hub import HfApi
        except ImportError as err:
            raise UploadError(
                "huggingface-hub is not installed. Run `pip install huggingface-hub` to upload."
            ) from err
        resolved_token = token or os.environ.get("HF_TOKEN")
        client = HfApi(token=resolved_token)

    client.upload_file(
        path_or_fileobj=str(src),
        path_in_repo=clean_repo_path,
        repo_id=repo_id,
        repo_type="dataset",
    )
    return f"https://huggingface.co/datasets/{repo_id}/resolve/main/{clean_repo_path}"


def upload_to_r2(
    local_path: str | Path,
    object_key: str,
    bucket: str,
    endpoint_url: str,
    access_key_id: str | None = None,
    secret_access_key: str | None = None,
    s3_client: Any | None = None,
) -> str:
    """Upload a prepared .m4a file to Cloudflare R2 (S3-compatible) with audio/mp4 ContentType."""
    src = Path(local_path)
    if not src.is_file():
        raise FileNotFoundError(f"Audio file to upload not found: {src}")

    clean_key = object_key.replace("\\", "/").lstrip("/")
    if not clean_key or not bucket:
        raise ValueError("bucket and object_key must not be empty")

    client = s3_client
    if client is None:
        try:
            import boto3
        except ImportError as err:
            raise UploadError(
                "boto3 is not installed. Run `pip install boto3` to upload to Cloudflare R2."
            ) from err

        client = boto3.client(
            "s3",
            endpoint_url=endpoint_url,
            aws_access_key_id=access_key_id or os.environ.get("R2_ACCESS_KEY_ID"),
            aws_secret_access_key=secret_access_key or os.environ.get("R2_SECRET_ACCESS_KEY"),
            region_name="auto",
        )

    client.upload_file(
        str(src),
        bucket,
        clean_key,
        ExtraArgs={"ContentType": "audio/mp4", "CacheControl": "public, max-age=31536000"},
    )
    return f"{endpoint_url.rstrip('/')}/{bucket}/{clean_key}"
