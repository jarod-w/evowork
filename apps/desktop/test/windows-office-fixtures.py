"""Use the packaged runtime to create genuine Office files, never to index them."""
import sys
from pathlib import Path
from zipfile import ZipFile, ZIP_STORED

from docx import Document
from openpyxl import Workbook
from pptx import Presentation


def write_fixtures(folder, count):
    workbook = Workbook(write_only=True)
    sheet = workbook.create_sheet("大表")
    for row in range(1, count):
        sheet.append([row % 100 if count == 500000 else row])
    sheet.append(["ZXTABLEEND"])
    workbook.create_sheet("第二表").append(["ZXSECOND"])
    table = folder / "采购明细.xlsx"
    workbook.save(table)
    if count in (200000, 500000):
        # Also exercise the large on-disk file path with fully valid OOXML.
        uncompressed = table.with_suffix(".tmp")
        with ZipFile(table) as source, ZipFile(uncompressed, "w", ZIP_STORED) as target:
            for name in source.namelist():
                target.writestr(name, source.read(name))
        uncompressed.replace(table)

    doc = Document()
    for _ in range(15000):
        doc.add_paragraph("月度采购合同与付款复查")
    doc.add_paragraph("ZXDOCEND")
    doc.save(folder / "规章.docx")

    deck = Presentation()
    for number in range(1, 61):
        slide = deck.slides.add_slide(deck.slide_layouts[0])
        slide.shapes.title.text = f"项目排期 {number}"
        slide.notes_slide.notes_text_frame.text = "ZXNOTESEND" if number == 60 else "会议安排"
    deck.save(folder / "计划.pptx")


if __name__ == "__main__":
    write_fixtures(Path(sys.argv[1]), int(sys.argv[2]))
