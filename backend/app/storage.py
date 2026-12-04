import os

from azure.storage.blob import BlobServiceClient, ContentSettings


def _container_client():
    connection_string = os.getenv("AZURE_STORAGE_CONNECTION_STRING", "").strip()
    container_name = os.getenv("AZURE_STORAGE_CONTAINER", "resumes").strip()
    if not connection_string:
        raise RuntimeError("Blob Storage is not configured. Set AZURE_STORAGE_CONNECTION_STRING in .env.")
    if not container_name:
        raise RuntimeError("Set AZURE_STORAGE_CONTAINER in .env.")
    return BlobServiceClient.from_connection_string(connection_string).get_container_client(container_name)


def upload_blob(blob_name: str, data: bytes, content_type: str) -> None:
    _container_client().upload_blob(
        name=blob_name,
        data=data,
        overwrite=False,
        content_settings=ContentSettings(content_type=content_type),
    )


def download_blob(blob_name: str) -> bytes:
    return _container_client().download_blob(blob_name).readall()


def delete_blob(blob_name: str) -> None:
    _container_client().delete_blob(blob_name, delete_snapshots="include")
