"""CLI entrypoint for validating lesson JSONs and building catalog.json."""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from pathlib import Path

_PIPELINE_SRC = Path(__file__).resolve().parents[1] / "src"
if str(_PIPELINE_SRC) not in sys.path:
    sys.path.insert(0, str(_PIPELINE_SRC))

from export import find_repo_root, scan_and_build_catalog  # noqa: E402


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Validate all lesson JSON files and build static catalog.json."
    )
    parser.add_argument(
        "--lessons-dir",
        type=Path,
        default=Path("public/data/ielts"),
        help="Root directory containing lesson JSON files.",
    )
    parser.add_argument(
        "--public-root",
        type=Path,
        default=Path("public"),
        help="Public directory root used to compute relative dataPath.",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=Path("public/data/ielts/catalog.json"),
        help="Output catalog JSON path.",
    )
    parser.add_argument(
        "--contracts-dir",
        type=Path,
        default=None,
        help="Path to contracts/ directory.",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)
    contracts_dir = args.contracts_dir or (find_repo_root() / "contracts")

    catalog = scan_and_build_catalog(
        lessons_root=args.lessons_dir,
        public_root=args.public_root,
        out_path=args.out,
        contracts_dir=contracts_dir,
    )
    print(f"Built catalog '{args.out}' with {len(catalog.lessons)} lesson(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
