"""CSV framing and single-file publication. No dataset values in diagnostics."""

import os
import re
import tempfile
import unicodedata
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import IO, TextIO

LIMIT = 15 * 1024 * 1024
RECORD = 1024 * 1024
SPACE = "\t\n\v\f\r \xa0\u1680\u2028\u2029\u202f\u205f\u3000\ufeff" + "".join(
    map(chr, range(8192, 8203))
)


def trim(value: str) -> str:
    return value.strip(SPACE)


def missing(value: str) -> bool:
    return trim(value).lower() in ("", "na", "n/a", "null", "undefined")


def size_check(path: Path) -> None:
    if not path.is_file() or path.stat().st_size > LIMIT:
        raise ValueError("Expected a regular file up to 15 MiB")


def records(stream: TextIO, sep: str) -> Iterator[list[str]]:
    """Keep line endings within quotes. Bound record size before splitting."""
    token = re.compile(f'["{re.escape(sep)}\\r\\n]|[^"{re.escape(sep)}\\r\\n]+')
    width = count = length = total = 0
    row: list[str] = []
    field: list[str] = []
    quoted = closed = explicit = False
    while line := stream.readline(RECORD + 1):
        length += len(line)
        total += len(line.encode())
        if length > RECORD or total > LIMIT or "\0" in line:
            raise ValueError("Oversize CSV or record, or NUL in input")
        for match in token.finditer(line):
            part = match[0]
            if quoted:
                if part == '"':
                    quoted = False
                    closed = True
                else:
                    field.append(part)
                continue
            if part == '"':
                if closed:
                    field.append('"')
                elif field:
                    raise ValueError(f"Unexpected quote in record {count + 1}")
                quoted = explicit = True
                closed = False
            elif part == sep:
                if len(row) >= 149:
                    raise ValueError("Maximum 150 columns")
                row.append("".join(field))
                field = []
                closed = False
            elif part not in ("\r", "\n"):
                if closed:
                    if (
                        part.strip(" \t")
                        or match.end() < len(line)
                        and line[match.end()] == '"'
                    ):
                        raise ValueError(
                            f"Invalid text after quote in record {count + 1}"
                        )
                else:
                    field.append(part)
        if quoted:
            continue
        row.append("".join(field))
        if not width:
            width = len(row)
            if width == 1 and not explicit and not trim(row[0]):
                raise ValueError("Empty header")
        if len(row) > width:
            raise ValueError(f"Too many cells in record {count + 1}")
        if not count or explicit or any(row):
            count += 1
            if count > 100001:
                raise ValueError("Maximum 100,000 data rows")
            yield row + [""] * (width - len(row))
        row, field = [], []
        closed = explicit = False
        length = 0
    if quoted or not count:
        raise ValueError("Unclosed quote or empty file")


def headers(raw: list[str]) -> list[str]:
    names: list[str] = []
    for i, cell in enumerate(raw, 1):
        base = trim(cell) or f"Column {i}"
        name = base
        suffix = 1
        while name in names:
            suffix += 1
            name = f"{base} ({suffix})"
        names.append(name)
    return names


def protect(value: str) -> str:
    if re.fullmatch(
        r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?", value
    ):
        return value
    for char in value:
        if char in "=+@-＝＋－＠\t\r\n":
            return "'" + value
        if char not in SPACE and unicodedata.category(char) not in ("Cf", "Cc"):
            break
    return value


def csv_line(row: list[str], header: bool = False) -> str:
    fields = []
    for cell in row:
        value = protect(cell)
        if any(c in value for c in ('",\r\n;|\t' if header else '",\r\n')):
            value = '"' + value.replace('"', '""') + '"'
        fields.append(value)
    if not any(row):
        fields[0] = '""'
    line = ",".join(fields) + "\r\n"
    if len(line) > RECORD:
        raise ValueError("Exported record exceeds 1,048,576 characters")
    return line


@contextmanager
def output(path: Path, inputs: list[Path], force: bool) -> Iterator[IO[str]]:
    if path.exists() and not path.is_file():
        raise ValueError("Output must be a regular file")
    if path.is_symlink() or any(
        path.resolve() == p.resolve() or (path.exists() and path.samefile(p))
        for p in inputs
    ):
        raise ValueError("Output cannot alias an input or be a symbolic link")
    if path.exists() and not force:
        raise ValueError("Output exists. Choose another path or use --force")
    temp = tempfile.NamedTemporaryFile(
        mode="w", dir=path.parent, encoding="utf-8", newline="", delete=False
    )
    try:
        with temp:
            yield temp
            temp.flush()
            os.fsync(temp.fileno())
        if force:
            os.replace(temp.name, path)
        else:
            os.link(temp.name, path)
    finally:
        Path(temp.name).unlink(missing_ok=True)
