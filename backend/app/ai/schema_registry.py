"""Schema-version registry for persisted Message Studio JSON.

A ``schema_version`` string only means something if reading actually dispatches
on it. This registry is that dispatch: JSONB written under ``v1`` is always
parsed by the ``v1`` contract, even after a ``v2`` exists.

The failure mode this prevents is quiet: without dispatch, a future model with
an added optional field would happily parse an old payload and report a default
the run never actually produced. Here an unregistered version raises instead.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ValidationError

from app.ai.contracts import (
    ClaimScanResultV1,
    CritiqueResultV1,
    InputSnapshotV1,
    ProviderMetadataV1,
)


class UnknownSchemaVersionError(ValueError):
    """Raised when stored JSON declares a version this build cannot parse."""


class SchemaPayloadError(ValueError):
    """Raised when stored JSON declares a known version but does not match it."""


# (kind, schema_version) -> contract. Old versions stay registered forever;
# adding v2 means adding a row here, never editing or removing one.
_REGISTRY: dict[tuple[str, str], type[BaseModel]] = {
    ("input_snapshot", "v1"): InputSnapshotV1,
    ("critique", "v1"): CritiqueResultV1,
    ("claim_scan", "v1"): ClaimScanResultV1,
    ("provider_metadata", "v1"): ProviderMetadataV1,
}


def registered_kinds() -> frozenset[str]:
    """Every payload kind the registry can parse, for tests and diagnostics."""
    return frozenset(kind for kind, _ in _REGISTRY)


def parse_versioned(kind: str, payload: Any) -> BaseModel:
    """Validate stored JSON with the contract matching its declared version.

    There is deliberately **no default version**. A payload without an explicit
    ``schema_version`` is a stored-integrity problem, not a v1 payload: assuming
    v1 would silently accept rows written by a future version that dropped the
    field, or by a bug that wrote a bare ``{}``.

    Args:
        kind: payload family, e.g. ``"critique"``.
        payload: the raw JSONB value read from the database.

    Raises:
        SchemaPayloadError: the payload is not an object, declares no version,
            or declares a known version it does not satisfy.
        UnknownSchemaVersionError: the declared version has no registered
            contract — the caller must not guess.
    """
    if not isinstance(payload, dict):
        raise SchemaPayloadError(f"Stored {kind!r} payload is not a JSON object.")

    version = payload.get("schema_version")
    if version is None:
        raise SchemaPayloadError(f"Stored {kind!r} payload declares no schema_version.")

    contract = _REGISTRY.get((kind, version))
    if contract is None:
        raise UnknownSchemaVersionError(
            f"No registered contract for {kind!r} schema version {version!r}."
        )
    try:
        return contract.model_validate(payload)
    except ValidationError as exc:
        # The version is one we claim to understand, so a mismatch is a real
        # integrity problem, not an unknown-format case.
        raise SchemaPayloadError(f"Stored {kind!r} payload does not match {version!r}.") from exc


def dump_versioned(model: BaseModel) -> dict[str, Any]:
    """Serialize a contract for JSONB storage, in JSON-native types.

    ``mode="json"`` matters: UUID and datetime values must land in JSONB as
    strings, not as Python objects psycopg would refuse.
    """
    return model.model_dump(mode="json")
