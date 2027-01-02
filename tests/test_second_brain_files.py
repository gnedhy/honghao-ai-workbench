"""第二大脑读文件和链接。文件都是现做的编造内容，看图和读网页用固定回答代替。"""
import base64
import io
import json
from pathlib import Path
from types import SimpleNamespace
from zipfile import ZipFile

import pytest
from openpyxl import Workbook
from PIL import Image, ImageDraw
from psycopg.types.json import Jsonb
from pypdf import PdfReader, PdfWriter

from api import second_brain_chat as brain_chat
from api import second_brain_files as reading
from api.postgres import transaction
from api.second_brain_checks import UNCLEAR, unsure
from api.second_brain_tidy import PIECE, Tidy, Turns
from api.workspace_files import WorkspaceFiles, inspect_content
from tests.test_second_brain import Script, add, say, titles, world  # noqa: F401

OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PACKAGE = "http://schemas.openxmlformats.org/package/2006"


def picture(size=(900, 1200), kind="PNG", **options):
    image = Image.new("RGB", size, "white")
    ImageDraw.Draw(image).rectangle((50, 50, size[0] - 50, 200), fill="black")
    output = io.BytesIO()
    image.save(output, kind, **options)
    return output.getvalue()


def text_page(*lines):
    """只有一页英文的 PDF。"""
    stream = "BT /F1 12 Tf 60 700 Td " + " ".join(f"({line}) Tj 0 -20 Td" for line in lines) + " ET"
    objects = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
               "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
               f"<</Length {len(stream)}>>stream\n{stream}\nendstream", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"]
    body, places = "%PDF-1.4\n", []
    for number, text in enumerate(objects, 1):
        places.append(len(body))
        body += f"{number} 0 obj\n{text}\nendobj\n"
    table = "".join(f"{place:010d} 00000 n \n" for place in places)
    return (body + f"xref\n0 6\n0000000000 65535 f \n{table}trailer<</Size 6/Root 1 0 R>>\nstartxref\n{len(body)}\n%%EOF").encode()


def pdf(*pages):
    writer = PdfWriter()
    for page in pages:
        writer.append(PdfReader(io.BytesIO(page)))
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def slides(*pages):
    """pages 每项是 (页内文字, 备注, 要不要隐藏)。"""
    a, p = "http://schemas.openxmlformats.org/drawingml/2006/main", "http://schemas.openxmlformats.org/presentationml/2006/main"
    words = lambda lines: "".join(f"<a:p><a:r><a:t>{line}</a:t></a:r></a:p>" for line in lines)
    output = io.BytesIO()
    with ZipFile(output, "w") as archive:
        archive.writestr("[Content_Types].xml", f'<Types xmlns="{PACKAGE}/content-types"><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/></Types>')
        archive.writestr("_rels/.rels", f'<Relationships xmlns="{PACKAGE}/relationships"><Relationship Id="r" Type="{OFFICE}/officeDocument" Target="ppt/presentation.xml"/></Relationships>')
        archive.writestr("ppt/presentation.xml", f'<p:presentation xmlns:p="{p}" xmlns:r="{OFFICE}"><p:sldIdLst>' + "".join(f'<p:sldId id="{n}" r:id="r{n}"/>' for n in range(len(pages))) + "</p:sldIdLst></p:presentation>")
        archive.writestr("ppt/_rels/presentation.xml.rels", f'<Relationships xmlns="{PACKAGE}/relationships">' + "".join(f'<Relationship Id="r{n}" Type="{OFFICE}/slide" Target="slides/slide{n}.xml"/>' for n in range(len(pages))) + "</Relationships>")
        for n, (lines, note, hidden) in enumerate(pages):
            archive.writestr(f"ppt/slides/slide{n}.xml", f'<p:sld xmlns:p="{p}" xmlns:a="{a}"{" show=" + chr(34) + "0" + chr(34) if hidden else ""}><p:txBody>{words(lines)}</p:txBody></p:sld>')
            archive.writestr(f"ppt/slides/_rels/slide{n}.xml.rels", f'<Relationships xmlns="{PACKAGE}/relationships"><Relationship Id="n" Type="{OFFICE}/notesSlide" Target="../notesSlides/notesSlide{n}.xml"/></Relationships>')
            archive.writestr(f"ppt/notesSlides/notesSlide{n}.xml", f'<p:notes xmlns:p="{p}" xmlns:a="{a}">{words([note, str(n + 1)])}</p:notes>')
    return output.getvalue()


def sheet():
    book = Workbook()
    page = book.active
    page.title = "备件"
    for row in (["类别", "名称", "单价", "内部备注", "占比"], ["滤芯", "空压机滤芯", 120.5, "别外传", 0.15], [None, "油滤", "=C2*2", "别外传", 0.2], ["隐藏行", "旧件", 1, "", 0]):
        page.append(row)
    page.merge_cells("A2:A3")
    page.column_dimensions["D"].hidden = True
    page.row_dimensions[4].hidden = True
    page["E2"].number_format = page["E3"].number_format = "0%"
    book.create_sheet("草稿").append(["不该读到"])
    book["草稿"].sheet_state = "hidden"
    output = io.BytesIO()
    book.save(output)
    return output.getvalue()


# ---- 取文字 ----

def test_sheets_fill_merged_cells_and_skip_hidden_ones():
    [text] = reading.parts_of("备件.xlsx", sheet())
    assert text.split("\n") == ["【工作表 备件】", "类别 | 名称 | 单价 | 占比", "滤芯 | 空压机滤芯 | 120.5 | 15%", "滤芯 | 油滤 | （公式没有存结果） | 20%"]


def test_slides_keep_notes_and_skip_hidden_pages():
    parts = reading.parts_of("方案.pptx", slides((["充电区要通风"], "每班检查一次", False), (["作废页"], "", True), (["第三页内容"], "", False)))
    assert parts == ["第 1 页\n充电区要通风\n备注：每班检查一次", "第 3 页\n第三页内容"]


def test_only_pages_without_text_go_to_the_model():
    parts = reading.parts_of("说明书.pdf", pdf(text_page("Torque for bolt M12 is 45 Nm", "Check every 6 months"), picture(kind="PDF"), text_page("")))
    assert isinstance(parts[0], str) and "45 Nm" in parts[0] and parts[1].label == "第 2 页（扫描件）" and len(parts[1].images) == 1
    assert len([part for part in parts if isinstance(part, reading.Look)]) == 1


def test_pictures_are_turned_upright_and_long_ones_are_cut():
    turned = Image.Exif()
    turned[0x0112] = 6  # 手机横着拍的
    [photo] = reading.pictures(picture((1200, 900), "JPEG", exif=turned))
    with Image.open(io.BytesIO(base64.b64decode(photo.split(",")[1]))) as image:
        assert image.size == (900, 1200)
    assert len(reading.pictures(picture((800, 5000)))) == 5


def test_links_that_may_carry_a_login_are_left_alone():
    text = "看看 https://example.com/safety/a.html。还有 https://example.com/x?token=abc 和 http://192.168.1.2/doc 、 http://erp.local/doc"
    assert reading.links(text) == ["https://example.com/safety/a.html"]


def test_numbers_that_differ_between_two_readings_become_unclear():
    assert unsure("QX-80 每 6 个月换油 1.5 升", "QX-80 每 8 个月换油 1.5 升") == f"QX-80 每 {UNCLEAR} 个月换油 1.5 升"
    assert unsure("用 QX-80 清洗 3 遍", "用 QX-60 清洗 3 遍") == f"用 {UNCLEAR} 清洗 3 遍"


# ---- 接到整理 ----

@pytest.fixture
def shelf(world, tmp_path):
    url, brain, ids = world
    store = WorkspaceFiles(url, tmp_path)

    def attach(user, name, raw, *lines, **more):
        text, details = inspect_content(name, raw)
        with transaction(url, write=True) as db:
            file = store._insert(db, ids[user], None, "original", None, f"{ids[user]}/{name}", name, raw, text, details)["id"]
        chat = say(url, ids[user], *lines, **more)
        with transaction(url, write=True) as db:
            db.execute("UPDATE conversation_messages SET file_ids=%s WHERE id=(SELECT id FROM conversation_messages WHERE conversation_id=%s AND role='user' ORDER BY _order LIMIT 1)", (Jsonb([file]), chat))
        return file

    def library(user, see=None, fetch=None, most=None):
        return reading.Library(url, tmp_path, ids[user], see, fetch, most)
    return SimpleNamespace(url=url, brain=brain, ids=ids, attach=attach, library=library, folder=tmp_path)


def test_scan_reaches_the_tidy_once_and_unclear_parts_are_not_written(shelf):
    scan = picture(kind="PDF")  # 里面带生成时间，两次现做的不是同一个文件
    shelf.attach("a1", "告知书.pdf", scan, "这份以后照着做", "好的。")
    seen, answers = [], ["危化品仓 6 小时巡检一次\n灭火器 8 具", "危化品仓 6 小时巡检一次\n灭火器 3 具"]

    def see(image):
        seen.append(image)
        return answers[len(seen) % 2]

    def tidy(payload):
        assert "【文件内容】" in payload and "危化品仓 6 小时巡检一次" in payload and UNCLEAR in payload
        return [{**add("巡检", "危化品仓 6 小时巡检一次", "危化品仓 6 小时巡检一次"), "by": "资料里说的"},
                {**add("灭火器", f"灭火器 {UNCLEAR} 具", f"灭火器 {UNCLEAR} 具"), "by": "资料里说的"}]
    script = Script(整理到我的=tidy, 判断要不要用=[{"n": 0, "用": True, "本人的话": "这份以后照着做"}])
    result = Tidy(shelf.url, script, shelf.library("a1", see)).run("personal", shelf.ids["a1"])
    assert result["status"] == "succeeded" and titles(shelf.brain, shelf.ids["a1"]) == {"巡检"} and len(seen) == 2
    # 看过的存下来，下次不再看；别人拿到编号也读不到
    file = json.loads(json.dumps(shelf.attach("a1", "告知书.pdf", scan, "再看一次")))
    assert "6 小时" in shelf.library("a1", see)("file", file) and len(seen) == 2
    assert shelf.library("a2", see)("file", file) == ""


def test_removed_file_is_not_read_and_its_copied_text_goes_with_it(shelf):
    file = str(shelf.attach("a1", "告知书.png", picture(), "看一下", "好的。"))
    see = lambda image: "危化品仓 6 小时巡检一次"

    def removed(at):
        with transaction(shelf.url, write=True) as db:
            db.execute("UPDATE workspace_files SET removed_at=%s WHERE id=%s", (at, file))
    assert "6 小时" in shelf.library("a1", see)("file", file)
    removed("2026-01-01T00:00:00+00:00")
    assert shelf.library("a1", see)("file", file) == ""
    removed(None)
    assert "6 小时" in shelf.library("a1", see)("file", file)  # 撤销删除就照旧
    removed("2026-01-01T00:00:00+00:00")
    with transaction(shelf.url, write=True) as db:
        WorkspaceFiles(shelf.url, shelf.folder)._purge(db, shelf.ids["a1"])
        assert db.execute("SELECT count(*) FROM second_brain_readings WHERE file_id=%s", (file,)).fetchone()[0] == 0


def test_model_not_answering_means_try_again_later(shelf):
    shelf.attach("a1", "照片.png", picture(), "这份以后照着做", "好的。")

    def down(image):
        raise OSError("timeout")
    script = Script(整理到我的=[])
    assert Tidy(shelf.url, script, shelf.library("a1", down)).run("personal", shelf.ids["a1"])["status"] == "failed" and not script.calls
    Tidy(shelf.url, script, shelf.library("a1", lambda image: "寄样前先登记")).run("personal", shelf.ids["a1"])
    assert "寄样前先登记" in script.calls[0][1]  # 没有漏掉

    def refuse(image):
        raise reading.Refused
    file = shelf.attach("a2", "照片.png", picture(), "看看")
    assert "没能读出来" in shelf.library("a2", refuse)("file", file)


def test_bad_file_dead_link_and_keep_local(shelf):
    file = shelf.attach("a1", "说明.txt", "寄样前先登记".encode(), "看看 https://example.com/a 这份")
    for path in Path(shelf.folder).rglob("content.txt"):
        path.write_bytes(b"changed")

    def dead(url):
        raise reading.Refused
    script = Script(整理到我的=[])
    assert Tidy(shelf.url, script, shelf.library("a1", None, dead)).run("personal", shelf.ids["a1"])["status"] == "succeeded"
    assert "有一个文件没能打开" in script.calls[0][1] and "这个网页没能打开" in script.calls[0][1]
    assert "没能打开" in shelf.library("a1")("file", file)
    # 本人说了不要上传的，不读
    shelf.attach("a2", "说明.txt", "寄样前先登记".encode(), "只在本地看，不要上传")
    script = Script(整理到我的=[])
    Tidy(shelf.url, script, lambda kind, key: pytest.fail("不该读")).run("personal", shelf.ids["a2"])
    assert "文件内容" not in script.calls[0][1]


def test_long_file_is_tidied_in_parts_with_the_whole_talk():
    text = "《长文》\n" + "\n".join(f"第 {n} 条要求" + "内容" * 100 for n in range(500))
    turns = Turns(None, "2026-12-30", [("user", "照这个做"), ("file", "f"), ("assistant", "好"), ("user", "再看看"), ("file", "f")])
    parts = turns.opened(lambda kind, key: text)
    assert len(parts) == 3 and all("照这个做" in part.text and "《长文》（第" in part.text and len(part.text) < PIECE * 1.2 for part in parts)
    assert all(f"第 {n} 条要求" in "".join(part.text for part in parts) for n in range(500))
    [whole] = turns.opened(lambda kind, key: text, whole=True)
    assert [role for role, _ in whole.lines] == ["user", "assistant", "user", "material"]


def test_leader_puts_in_what_a_picture_says(shelf, monkeypatch):
    said = "照这张图的要求，这条放进部门"
    file = shelf.attach("alead", "要求.png", picture(), said)
    looked = []
    script = Script(取负责人的话=[{"title": "巡检", "type": "规定口径", "topic": "安全", "text": "危化品仓 6 小时巡检一次", "quote": said, "用在": "危化品仓"}])
    monkeypatch.setattr(brain_chat.Model, "asker", lambda self, actor, seconds: script)
    monkeypatch.setattr(brain_chat.Model, "library", lambda self, actor, seconds, most: shelf.library("alead", lambda image: looked.append(1) or "危化品仓 6 小时巡检一次", None, most))
    runtime = SimpleNamespace(settings=SimpleNamespace(database_url=shelf.url, module_modes={"knowledge": "active"}, data_dir=shelf.folder))
    with transaction(shelf.url) as db:
        chat = db.execute("SELECT conversation_id FROM conversation_messages WHERE file_ids=%s", (Jsonb([file]),)).fetchone()[0]
    run = {"owner_id": shelf.ids["alead"], "conversation_id": chat}
    assert "只有这里的负责人" in brain_chat.execute(runtime, run, {"put": {"layer": "company", "said": said}})[1] and not looked
    monkeypatch.setattr(brain_chat, "CHAT_PICTURES", 0)  # 太多的当场不看，说清楚
    ok, text, *_ = brain_chat.execute(runtime, run, {"put": {"layer": "department", "said": said}})
    assert not ok and "要求.png" in text and not looked
    monkeypatch.setattr(brain_chat, "CHAT_PICTURES", 8)
    ok, text, *_ = brain_chat.execute(runtime, run, {"put": {"layer": "department", "said": said}})
    assert ok and "危化品仓 6 小时巡检一次" in text and len(looked) == 2


def test_reading_a_page_is_charged_and_a_picture_is_sent_as_a_picture(shelf, monkeypatch):
    control = SimpleNamespace(selection=lambda *rest, **more: {"key_version": 1}, read_key=lambda version, fallback: "synthetic", mark_unknown=lambda usage: None)
    runtime = SimpleNamespace(control=control, inspect_configuration=lambda: ({}, None), settings=SimpleNamespace(database_url=shelf.url, data_dir=shelf.folder))
    model = brain_chat.Model(runtime)
    monkeypatch.setattr(brain_chat.web_tools, "request", lambda name, body, key, deadline: (True, {"url": body["url"], "title": "安全提示", "content": "开桶前先接地", "truncated": False}, True))
    sent = []
    monkeypatch.setattr(model, "_send", lambda actor, rules, content, seconds: sent.append((rules, content)) or '[{"text":"抄出来的"}]')
    with transaction(shelf.url, write=True) as db:
        db.execute("UPDATE identity_users SET ai_enabled=1 WHERE id=%s", (shelf.ids["a1"],))
    library = model.library(shelf.ids["a1"], 5)
    assert library("link", "https://example.com/a") == "网页《安全提示》（https://example.com/a）\n开桶前先接地"
    library("link", "https://example.com/a")
    with transaction(shelf.url) as db:
        assert db.execute("SELECT owner_id,purpose,status,cost_cny::float FROM ai_request_usage").fetchall() == [(shelf.ids["a1"], "web_fetch", "completed", .005)]
    assert library.see("data:image/jpeg;base64,x") == "抄出来的"
    assert sent == [(reading.SEEING, [{"type": "input_image", "image_url": "data:image/jpeg;base64,x", "detail": "high"}])]
