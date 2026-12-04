"""Recognize pasted TeX delimiters without changing saved Markdown."""

from bisect import bisect_right
import re


DELIMITER = re.compile(r"\\+[\[\]()$]|\$+")
FENCE = re.compile(r"^[ ]{0,3}([~]{3,}|[\x60]{3,})(.*)")
INLINE_LITERAL = re.compile(r"[\x60]+|(?<=\])\((?:\\.|[^()\\\r\n]|\([^()\r\n]*\))*\)|<(?:https?://|mailto:)[^\s<>]+>")
MATH_LIKE = re.compile(r"\\[a-zA-Z]+|[=+*/^_<>|]|^\s*(?:[A-Za-z]|[0-9]+(?:\.[0-9]+)?)\s*$")
SINGLE_DOLLAR_BODY = re.compile(r"\S(?:[^\n\r]*\S)?\Z")
MATRIX = re.compile(
    r"(\\begin\{((?:[bBpPvV]?matrix\*?)|smallmatrix|array|cases)\})(.*?)(\\end\{\2\})", re.S
)
EXTRA_ROW_SLASH = re.compile(r"(?<!\\)\\{3}(?=[0-9]|[A-Za-z](?:\s|[&^_]|$))")
DOUBLED_ROW = re.compile(r"(?<!\\)\\{4}(?=-\s*\w)")
DOUBLED_BRACES = re.compile(r"(?<!\\)\\{2}\{([^{}]+?)(?<!\\)\\{2}\}")


def repair_math_body(body, copied_with_escaping):
    def rows(match):
        content = EXTRA_ROW_SLASH.sub(lambda _: r"\\", match[3])
        if copied_with_escaping:
            content = DOUBLED_ROW.sub(lambda _: r"\\", content)
        return match[1] + content + match[4]

    repaired = MATRIX.sub(rows, body)
    if copied_with_escaping and not MATRIX.search(repaired) and r"\begin{" not in repaired:
        repaired = DOUBLED_BRACES.sub(lambda match: r"\{" + match[1] + r"\}", repaired)
    return repaired


def escaped(text, start):
    end = start
    while start > 0 and text[start - 1] == "\\":
        start -= 1
    return (end - start) % 2 == 1


def inline_literals(text):
    matches = list(INLINE_LITERAL.finditer(text))
    next_tick = {}
    closes = {}
    for index in range(len(matches) - 1, -1, -1):
        marker = matches[index][0]
        if marker.startswith(chr(96)):
            closes[index] = next_tick.get(marker)
            next_tick[marker] = index
    index = 0
    while index < len(matches):
        match = matches[index]
        if index not in closes:
            yield match.span()
        elif closes[index] is not None and not escaped(text, match.start()):
            index = closes[index]
            yield match.start(), matches[index].end()
        index += 1


def normalize_inline(text):
    literals = list(inline_literals(text))
    literal_ends = [end for _, end in literals]
    tokens = []
    for match in DELIMITER.finditer(text):
        literal = bisect_right(literal_ends, match.start())
        if literal < len(literals) and literals[literal][0] < match.end():
            continue
        mark = match[0]
        start = match.start()
        if mark.startswith("\\") and mark.endswith("$"):
            if (len(mark) - 1) % 2:
                continue
            mark, start = "$", match.end() - 1
        tokens.append((mark, start, match.end()))
    next_marker = {}
    following = [None] * len(tokens)
    for index in range(len(tokens) - 1, -1, -1):
        mark = tokens[index][0]
        if mark in ("$", "$$"):
            following[index] = next_marker.get(mark)
        elif mark in (r"\(", r"\[", r"\\(", r"\\["):
            close = next_marker.get(mark[:-1] + (")" if mark.endswith("(") else "]"))
            if close is not None and close < next_marker.get(mark, len(tokens)):
                following[index] = close
        next_marker[mark] = index
    output = []
    index = end = 0
    while index < len(tokens):
        mark, start, body_start = tokens[index]
        close = following[index]
        if close is not None:
            _, body_end, close_end = tokens[close]
            body = text[body_start:body_end]
            if mark in ("$", "$$"):
                if body and (mark == "$$" or (SINGLE_DOLLAR_BODY.fullmatch(body)
                                               and not text[close_end:close_end + 1].isdigit())):
                    repaired = repair_math_body(body, False)
                    if repaired != body:
                        output.extend((text[end:start], mark, repaired, mark))
                        end = close_end
                    index = close + 1
                    continue
            else:
                body = body.strip()
                inline = mark.endswith("(")
                literal = bisect_right(literal_ends, body_start)
                if (body and (not inline or not re.search(r"[\r\n]", body))
                        and (literal == len(literals) or literals[literal][0] >= body_end)
                        and (len(mark) == 2 or MATH_LIKE.search(body))):
                    delimiter = "$" if inline else "$$"
                    output.extend((text[end:start], delimiter, repair_math_body(body, len(mark) == 3), delimiter))
                    end = close_end
                    index = close + 1
                    continue
        index += 1
    return "".join(output) + text[end:]


def normalize_math(markdown):
    if "\\(" not in markdown and "\\[" not in markdown and r"\begin{" not in markdown:
        return markdown
    protected = []
    offset = 0
    fence = None
    for line in markdown.splitlines(keepends=True):
        end = offset + len(line)
        bare = line.rstrip("\r\n")
        bare = re.sub(r"^(?:[ ]{0,3}>[ \t]?)+", "", bare)
        bare = re.sub(r"^[ ]{0,3}(?:[-+*]|\d+[.)])[ \t]+(?=[\x60~])", "", bare)
        marker = FENCE.match(bare)
        if fence:
            if marker and marker[1][0] == fence[0][0] and len(marker[1]) >= len(fence[0]) and not marker[2].strip():
                protected.append((fence[1], end))
                fence = None
        elif marker and (marker[1].startswith("~") or chr(96) not in marker[2]):
            fence = (marker[1], offset)
        elif bare.startswith(("    ", "\t")):
            protected.append((offset, end))
        offset = end
    if fence:
        protected.append((fence[1], len(markdown)))

    output = []
    cursor = 0
    for start, end in protected:
        output.extend((normalize_inline(markdown[cursor:start]), markdown[start:end]))
        cursor = end
    return "".join(output) + normalize_inline(markdown[cursor:])
