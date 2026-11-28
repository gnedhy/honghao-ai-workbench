import json
from pathlib import Path
import subprocess
import sys

import pytest

from api.file_delivery import fulfilled, requested_files
from api.workspace_files import MissingDeliverable, WorkspaceFiles, inspect_content
from api import word_report


@pytest.mark.parametrize(('request_text', 'files', 'delivered'), [
    ('查询 CF042，生成 Word 报告。', [], False),
    ('请导出报告为 DOCX 并提供下载', ['report.pdf'], False),
    ('请导出 Word 和 PDF', ['report.docx'], False),
    ('请导出 Word 或 PDF', ['report.pdf'], True),
    ('生成一份可下载的文件', [], False),
    ('制作报价汇总，要能下载', [], False),
    ('读取 input.pdf，生成 Word 报告', ['report.docx'], True),
    ('请汇总附件里的 Excel 表，不用生成文件', [], True),
    ('查一下 CF042 的行情价', [], True),
    ('根据我提供的 Word 附件查一下价格', [], True),
    ('告诉我如何生成 PDF', [], True),
    ('给我解释 Word 中的图表', [], True),
    ('读一下刚才生成的 Word 报告，告诉我行情价', [], True),
    ('我需要一份 CF042 的 Word 报告', [], False),
    ('请制作一份文档', [], False),
    ('保存至 outputs/example/SKILL.md', ['example.skill.zip'], True),
])
def test_delivery_contract(request_text, files, delivered):
    assert fulfilled(requested_files(request_text), files) is delivered


def test_steering_can_request_or_cancel_delivery():
    expected = requested_files('请生成 Word 报告')
    assert not fulfilled(requested_files('另外导出 PDF', expected), ['report.docx'])
    assert fulfilled(requested_files('改为只在聊天中回复，不需要文件', expected), [])


def test_empty_or_wrong_format_stops_before_publication(tmp_path):
    outputs = tmp_path / 'outputs'
    outputs.mkdir()
    store = WorkspaceFiles('unused', tmp_path)
    for names in ([], ['notes.txt']):
        for name in names:
            (outputs / name).write_text('ordinary text', encoding='utf-8')
        with pytest.raises(MissingDeliverable):
            store.publish({}, tmp_path, required=requested_files('生成 Word 采购报告'))


def test_word_report_without_site_packages(tmp_path):
    (tmp_path / 'outputs').mkdir()
    spec = {'title': 'CF042 采购核验', 'sections': [{'table': [
        ['原料编号', 'CF042'], ['行情价', '2.60 元/kg'], ['库存价', '1.93 元/kg'], ['行情日期', '2026-11-17']
    ], 'paragraphs': ['示例 A&B <核验>']}]}
    (tmp_path / 'source.json').write_text(json.dumps(spec), encoding='utf-8')
    cmd = [sys.executable, '-I', '-S', str(Path(word_report.__file__)), 'source.json', 'outputs/test.docx']
    subprocess.run(cmd, cwd=tmp_path, check=True)
    data = (tmp_path / 'outputs/test.docx').read_bytes()
    text, validation = inspect_content('test.docx', data)
    assert validation and all(s in text for s in ('CF042', '2.60 元/kg', '1.93 元/kg', '2026-11-17', 'A&B <核验>'))
    assert subprocess.run(cmd, cwd=tmp_path, capture_output=True).returncode != 0
