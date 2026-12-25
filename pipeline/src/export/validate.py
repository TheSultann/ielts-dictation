"""Contract validation against contracts/lesson.schema.json and contracts/catalog.schema.json."""

from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from export.models import CatalogIndexModel, LessonModel


class ContractValidationError(ValueError):
    """Raised when a lesson or catalog payload violates Pydantic or JSON Schema contracts."""


def find_repo_root(start_path: Path | None = None) -> Path:
    """Locate the repository root containing contracts/lesson.schema.json."""
    candidates = [
        start_path or Path.cwd(),
        Path(__file__).resolve().parents[3],
        Path(__file__).resolve().parents[2],
    ]
    for base in candidates:
        for parent in [base, *base.parents]:
            if (parent / "contracts" / "lesson.schema.json").is_file():
                return parent
    raise FileNotFoundError(
        "Could not locate contracts/lesson.schema.json in parent directories."
    )


def _load_schema(schema_name: str, contracts_dir: Path | None = None) -> dict[str, Any]:
    base_dir = contracts_dir or (find_repo_root() / "contracts")
    schema_path = base_dir / schema_name
    if not schema_path.is_file():
        raise FileNotFoundError(f"Schema file not found: {schema_path}")
    return json.loads(schema_path.read_text(encoding="utf-8"))


def _resolve_ref(ref: str, root_schema: dict[str, Any]) -> dict[str, Any]:
    if not ref.startswith("#/"):
        raise ContractValidationError(f"Unsupported schema $ref: {ref}")
    node: Any = root_schema
    for part in ref[2:].split("/"):
        if not isinstance(node, dict) or part not in node:
            raise ContractValidationError(f"Unresolvable schema $ref: {ref}")
        node = node[part]
    if not isinstance(node, dict):
        raise ContractValidationError(f"Schema $ref does not resolve to an object: {ref}")
    return node


def _is_valid_rfc3339_datetime(value: str) -> bool:
    if "T" not in value.upper():
        return False
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return False
    return parsed.tzinfo is not None


def _matches_json_type(value: Any, expected_type: str) -> bool:
    if expected_type == "object":
        return isinstance(value, dict)
    if expected_type == "array":
        return isinstance(value, list)
    if expected_type == "string":
        return isinstance(value, str)
    if expected_type == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if expected_type == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if expected_type == "boolean":
        return isinstance(value, bool)
    return True


def _iter_fallback_schema_errors(
    value: Any,
    schema: dict[str, Any],
    root_schema: dict[str, Any],
    path: str = "<root>",
) -> list[str]:
    """Pure-Python structural JSON Schema subset validator used when jsonschema/rpds fails."""
    if "$ref" in schema:
        target = _resolve_ref(schema["$ref"], root_schema)
        return _iter_fallback_schema_errors(value, target, root_schema, path)

    errors: list[str] = []
    expected_type = schema.get("type")
    if isinstance(expected_type, str) and not _matches_json_type(value, expected_type):
        errors.append(f"{path}: expected type {expected_type}")
        return errors

    if "const" in schema:
        expected_const = schema["const"]
        if value != expected_const or isinstance(value, bool) != isinstance(expected_const, bool):
            errors.append(f"{path}: {expected_const!r} was expected")

    if "enum" in schema:
        options = schema["enum"]
        if not any(
            value == opt and isinstance(value, bool) == isinstance(opt, bool) for opt in options
        ):
            errors.append(f"{path}: {value!r} is not one of {options!r}")

    if isinstance(value, str):
        if "minLength" in schema and len(value) < schema["minLength"]:
            errors.append(f"{path}: {value!r} is shorter than {schema['minLength']}")
        if "pattern" in schema and re.search(schema["pattern"], value) is None:
            errors.append(f"{path}: {value!r} does not match {schema['pattern']!r}")
        if schema.get("format") == "date-time" and not _is_valid_rfc3339_datetime(value):
            errors.append(f"{path}: {value!r} is not a valid date-time")

    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            errors.append(f"{path}: {value} is less than the minimum of {schema['minimum']}")
        if "exclusiveMinimum" in schema and value <= schema["exclusiveMinimum"]:
            errors.append(
                f"{path}: {value} is less than or equal to {schema['exclusiveMinimum']}"
            )
        if "maximum" in schema and value > schema["maximum"]:
            errors.append(f"{path}: {value} is greater than the maximum of {schema['maximum']}")

    if isinstance(value, list):
        if "minItems" in schema and len(value) < schema["minItems"]:
            errors.append(f"{path}: array length {len(value)} < minItems {schema['minItems']}")
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            errors.append(f"{path}: array length {len(value)} > maxItems {schema['maxItems']}")
        item_schema = schema.get("items")
        if isinstance(item_schema, dict):
            prefix = "" if path == "<root>" else f"{path}."
            for idx, item in enumerate(value):
                errors.extend(
                    _iter_fallback_schema_errors(item, item_schema, root_schema, f"{prefix}{idx}")
                )

    if isinstance(value, dict):
        for req_key in schema.get("required", ()):
            if req_key not in value:
                errors.append(f"{path}: {req_key!r} is a required property")

        properties = schema.get("properties", {})
        if schema.get("additionalProperties") is False:
            extras = sorted(k for k in value if k not in properties)
            if extras:
                joined = ", ".join(repr(k) for k in extras)
                errors.append(f"{path}: Additional properties are not allowed ({joined})")

        prefix = "" if path == "<root>" else f"{path}."
        for prop_key, prop_schema in properties.items():
            if prop_key in value and isinstance(prop_schema, dict):
                errors.extend(
                    _iter_fallback_schema_errors(
                        value[prop_key], prop_schema, root_schema, f"{prefix}{prop_key}"
                    )
                )

    return errors


def _validate_with_contract(
    payload: dict[str, Any],
    schema_name: str,
    contracts_dir: Path | None = None,
) -> None:
    schema = _load_schema(schema_name, contracts_dir=contracts_dir)
    validator_cls: Any = None
    format_checker_cls: Any = None
    try:
        from jsonschema import Draft202012Validator, FormatChecker

        validator_cls = Draft202012Validator
        format_checker_cls = FormatChecker
    except ImportError:
        pass

    if validator_cls is None or format_checker_cls is None:
        errors = _iter_fallback_schema_errors(payload, schema, root_schema=schema)
        if errors:
            formatted = "; ".join(errors[:5])
            raise ContractValidationError(f"{schema_name} validation failed: {formatted}")
        return

    validator = validator_cls(schema, format_checker=format_checker_cls())
    errors = sorted(validator.iter_errors(payload), key=lambda err: list(err.path))
    if errors:
        formatted = "; ".join(
            f"{'.'.join(str(p) for p in err.path) or '<root>'}: {err.message}"
            for err in errors[:5]
        )
        raise ContractValidationError(f"{schema_name} validation failed: {formatted}")


def validate_lesson(
    payload: dict[str, Any] | LessonModel,
    contracts_dir: Path | None = None,
) -> LessonModel:
    """Validate a lesson payload with Pydantic v2 and contracts/lesson.schema.json."""
    try:
        model = payload if isinstance(payload, LessonModel) else LessonModel.model_validate(payload)
    except ValidationError as err:
        raise ContractValidationError(f"LessonModel validation failed: {err}") from err

    raw = model.to_json_dict()
    _validate_with_contract(raw, "lesson.schema.json", contracts_dir=contracts_dir)
    return model


def validate_catalog(
    payload: dict[str, Any] | CatalogIndexModel,
    contracts_dir: Path | None = None,
) -> CatalogIndexModel:
    """Validate a catalog payload with Pydantic v2 and contracts/catalog.schema.json."""
    try:
        model = (
            payload
            if isinstance(payload, CatalogIndexModel)
            else CatalogIndexModel.model_validate(payload)
        )
    except ValidationError as err:
        raise ContractValidationError(f"CatalogIndexModel validation failed: {err}") from err

    seen_ids: set[str] = set()
    for entry in model.lessons:
        if entry.id in seen_ids:
            raise ContractValidationError(f"Duplicate lesson id in catalog: {entry.id!r}")
        seen_ids.add(entry.id)

    raw = model.to_json_dict()
    _validate_with_contract(raw, "catalog.schema.json", contracts_dir=contracts_dir)
    return model
