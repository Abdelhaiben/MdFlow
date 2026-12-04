import sys
import unittest
from pathlib import Path
from unittest.mock import patch

with patch.object(sys, "path", [str(Path(__file__).resolve().parents[1] / "app"), *sys.path]):
    from markdown_math import normalize_math


class MarkdownMathTests(unittest.TestCase):
    def test_inline_matrix_and_boxed_math(self):
        source = r"Compute \(\det(A)\) for \\(2\times2\\) matrices." + "\n\n" + (
            "\\[\n" + r"A=\begin{bmatrix}1&4\\[4pt]2&3\end{bmatrix}" + "\n\\]\n\n"
        ) + r"\\[\boxed{\det(A)=ad-bc}\\]"
        expected = r"Compute $\det(A)$ for $2\times2$ matrices." + "\n\n" + (
            r"$$A=\begin{bmatrix}1&4\\[4pt]2&3\end{bmatrix}$$" + "\n\n"
        ) + r"$$\boxed{\det(A)=ad-bc}$$"
        self.assertEqual(normalize_math(source), expected)
        self.assertEqual(normalize_math(expected), expected)

    def test_code_existing_math_and_unmatched_delimiters_are_preserved(self):
        ticks = chr(96) * 2
        lines = [
            r"> ~~~tex", r"> \(not math\)", r"> ~~~", "",
            r"    \[indented code\]", "",
            f"Inside {ticks} " + r"\(inline code\) " + f"{ticks} " + r"and [link](https://example.invalid/\(keep\)).",
            r"Already math $\(\texttt{literal}\)$, literal \\(escaped prose\\), unmatched \[x.",
        ]
        source = "\r\n".join(lines)
        self.assertEqual(normalize_math(source), source)

    def test_valid_equation_after_malformed_opener(self):
        self.assertEqual(normalize_math(r"\(incomplete, then \(x^2\)"), r"\(incomplete, then $x^2$")

    def test_repairs_extra_matrix_row_escapes_in_a_whole_document(self):
        wrong = [r"\\[A=\begin{bmatrix}a&b\\\c&d\end{bmatrix}\\]",
                 r"\\[\boxed{\begin{bmatrix}d&-b\\\\-c&a\end{bmatrix}}\\]",
                 r"$$\begin{cases}x=2\\\3x=6\end{cases}$$",
                 r"\\[\boxed{S=\\{a:a>0\\}}\\]"]
        right = [r"$$A=\begin{bmatrix}a&b\\c&d\end{bmatrix}$$",
                 r"$$\boxed{\begin{bmatrix}d&-b\\-c&a\end{bmatrix}}$$",
                 r"$$\begin{cases}x=2\\3x=6\end{cases}$$",
                 r"$$\boxed{S=\{a:a>0\}}$$"]
        intro = "# Notes\n\nValid math $x^2$.\n\n"
        separator = "\n\nText between equations.\n\n"
        source = intro + separator.join(wrong)
        expected = intro + separator.join(right)
        self.assertEqual(normalize_math(source), expected)
        self.assertEqual(normalize_math(expected), expected)

    def test_leaves_commands_row_spacing_and_verbatim_matrix_source(self):
        valid = r"$$\begin{bmatrix}1&2\\[3pt]\frac{3}{2}&4\\\alpha&5\end{bmatrix}$$"
        literal = r"\\[A=\begin{bmatrix}a&b\\\c&d\end{bmatrix}\\]"
        code = f"\n\n~~~tex\n{literal}\n~~~\n\n" + chr(96) + literal + chr(96)
        self.assertEqual(normalize_math(valid + code), valid + code)
