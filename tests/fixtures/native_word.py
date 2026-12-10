"""Synthetic Word layout used by native fidelity tests."""

from io import BytesIO
import base64
from zipfile import ZipFile, ZIP_DEFLATED


W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
REL = "http://schemas.openxmlformats.org/package/2006/relationships"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS = f'xmlns:w="{W}" xmlns:r="{R}"'
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==")


def fixture():
    section = """<w:headerReference r:id="header" w:type="default"/><w:footerReference r:id="footer" w:type="default"/>
      <w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:right="1260" w:bottom="1080" w:left="1260"/>"""
    inline = """<w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
      <wp:extent cx="1270000" cy="635000"/><wp:docPr id="1" name="Figure" descr="Fixture chart"/>
      <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
          <pic:nvPicPr><pic:cNvPr id="0" name="chart.png"/><pic:cNvPicPr/></pic:nvPicPr>
          <pic:blipFill><a:blip r:embed="figure"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
          <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1270000" cy="635000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
        </pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>"""
    anchor = inline.replace("<wp:inline ", '<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="0" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1" ').replace(
        '<wp:extent ', '<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:align>right</wp:align></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent ').replace(
        "<wp:docPr", '<wp:wrapSquare wrapText="bothSides"/><wp:docPr').replace('id="1" name="Figure"', 'id="2" name="Floating chart"').replace("</wp:inline>", "</wp:anchor>")
    document = f"""<w:document {NS}><w:body>
     <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Field Notes</w:t></w:r></w:p>
     <w:p><w:pPr><w:jc w:val="both"/><w:ind w:left="240" w:firstLine="360"/>
       <w:spacing w:before="80" w:after="140" w:line="300" w:lineRule="auto"/><w:keepNext/></w:pPr>
       <w:r><w:rPr><w:rFonts w:ascii="Calibri"/><w:sz w:val="24"/><w:color w:val="123456"/></w:rPr><w:t xml:space="preserve">Mixed size </w:t></w:r>
       <w:r><w:rPr><w:rFonts w:ascii="Georgia"/><w:sz w:val="34"/><w:i/><w:u w:val="single"/><w:highlight w:val="yellow"/></w:rPr><w:t>same paragraph</w:t></w:r></w:p>
     <w:tbl><w:tblPr><w:tblW w:w="6400" w:type="dxa"/><w:jc w:val="center"/><w:tblBorders><w:top w:val="double" w:sz="12" w:color="215A78"/><w:insideH w:val="single" w:sz="6"/></w:tblBorders>
     <w:tblCellMar><w:left w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>
     <w:tblGrid><w:gridCol w:w="3200"/><w:gridCol w:w="3200"/></w:tblGrid>
     <w:tr><w:trPr><w:trHeight w:val="500"/><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:gridSpan w:val="2"/><w:shd w:fill="CCE6F7"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:t>Measurements</w:t></w:r></w:p></w:tc></w:tr>
     <w:tr><w:tc><w:p><w:r><w:t>Water depth</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>12.8 m</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
     <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r>{inline}</w:r></w:p>
     <w:p><w:pPr><w:pStyle w:val="Caption"/></w:pPr><w:r><w:t>Figure 1. Field chart</w:t></w:r></w:p>
     <w:p><w:r>{anchor}</w:r><w:r><w:t>Text flowing beside a small figure.</w:t></w:r></w:p>
     <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="7"/></w:numPr></w:pPr><w:r><w:t>Numbered observation</w:t></w:r></w:p>
     <w:p><w:pPr><w:sectPr>{section}</w:sectPr></w:pPr></w:p>
     <w:p><w:r><w:t>Landscape section</w:t><w:br w:type="page"/><w:t>After explicit page break</w:t></w:r></w:p>
     <w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/></w:sectPr>
    </w:body></w:document>"""
    styles = f"""<w:styles {NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>
    <w:style w:type="paragraph" w:styleId="Title"><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
    <w:style w:type="paragraph" w:styleId="Caption"><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:i/></w:rPr></w:style></w:styles>"""
    entries = {
        "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
        "".join(f'<Override PartName="/word/{file}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.{kind}+xml"/>'
                for file, kind in (("document", "document.main"), ("styles", "styles"), ("header1", "header"), ("footer1", "footer"),
                                   ("numbering", "numbering"))) + "</Types>",
        "_rels/.rels": f'<Relationships xmlns="{REL}"><Relationship Id="main" Type="{R}/officeDocument" Target="word/document.xml"/></Relationships>',
        "word/_rels/document.xml.rels": f'<Relationships xmlns="{REL}">' +
        "".join(f'<Relationship Id="{key}" Type="{R}/{kind}" Target="{path}"/>' for key, kind, path in
                (("styles", "styles", "styles.xml"), ("numbering", "numbering", "numbering.xml"),
                 ("header", "header", "header1.xml"), ("footer", "footer", "footer1.xml"),
                 ("figure", "image", "media/chart.png"))) + "</Relationships>",
        "word/document.xml": document, "word/styles.xml": styles, "word/media/chart.png": PNG,
        "word/numbering.xml": f'<w:numbering {NS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="3"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="7"><w:abstractNumId w:val="0"/></w:num></w:numbering>',
        "word/header1.xml": f'<w:hdr {NS}><w:p><w:r><w:t>Survey register</w:t></w:r></w:p></w:hdr>',
        "word/footer1.xml": f'<w:ftr {NS}><w:p><w:fldSimple w:instr="PAGE"><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>',
    }
    archive = BytesIO()
    with ZipFile(archive, "w", ZIP_DEFLATED) as output:
        for path, data in entries.items():
            output.writestr(path, data)
    return archive.getvalue()
