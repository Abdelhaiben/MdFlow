from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from xml.dom import minidom

with patch.object(sys, "path", [str(Path(__file__).resolve().parents[1] / "app"), *sys.path]):
    from template_profiles import BASE, validate_profile
    from word_layout import W, color_table


class DocumentStyleTests(unittest.TestCase):
    def test_old_templates_get_neutral_branding_defaults(self):
        profile = validate_profile({**BASE, "name": "Earlier template"})
        self.assertEqual(
            {key: profile[key] for key in ("header", "footer", "pageNumbers", "logo", "tableStyle")},
            {"header": "", "footer": "", "pageNumbers": False, "logo": "", "tableStyle": "default"},
        )

    def test_template_rejects_invalid_branding_values(self):
        for fields in (
            {"logo": "https://example.invalid/logo.png"},
            {"logo": "data:image/svg+xml;base64,PHN2Zz4="},
            {"tableStyle": "custom"},
            {"header": "Two\nlines"},
            {"pageNumbers": "true"},
        ):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                validate_profile({**BASE, "name": "Custom", **fields})

    def test_stripes_preserve_existing_shading_and_merged_cells(self):
        doc = minidom.parseString(f"""
          <w:tbl xmlns:w="{W}">
            <w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr></w:tc></w:tr>
            <w:tr><w:tc><w:tcPr><w:shd w:fill="BBCCDD"/></w:tcPr></w:tc><w:tc/></w:tr>
            <w:tr><w:tc/><w:tc/></w:tr>
          </w:tbl>
        """)
        color_table(doc, "striped", "184688")
        self.assertEqual([node.getAttributeNS(W, "fill") for node in doc.getElementsByTagNameNS(W, "shd")],
                         ["E4EBF2", "BBCCDD", "FFFFFF", "F3F6FA", "F3F6FA"])
        self.assertEqual(doc.getElementsByTagNameNS(W, "gridSpan")[0].getAttributeNS(W, "val"), "2")
