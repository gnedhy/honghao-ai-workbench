"""表格预览显示公式的结果，不显示公式本身。"""
import io
from zipfile import ZipFile

from openpyxl import Workbook
import pytest

from api import workbook_values
from api.file_preview import workbook_chunks
from api.presentation_preview import PreviewBusy


def formulas(path, result=None):
    """openpyxl 写出的公式没有结果；给了 result 就补成 Excel 保存后的样子。"""
    book = Workbook()
    book.active.append(['清单', '实际', '差'])
    book.active.append([12, 10, '=B2-A2'])
    raw = io.BytesIO()
    book.save(raw)
    with ZipFile(raw) as source, ZipFile(path, 'w') as target:
        for name in source.namelist():
            content = source.read(name)
            if result is not None and name == 'xl/worksheets/sheet1.xml':
                content = content.replace(b'<v />', b'<v>' + result + b'</v>').replace(b'<v/>', b'<v>' + result + b'</v>')
                assert b'<v>' + result + b'</v>' in content
            target.writestr(name, content)
    return path


def test_saved_results_show_without_recalculation(tmp_path, monkeypatch):
    monkeypatch.setattr(workbook_values, 'calculated', lambda path: pytest.fail('已有结果，不用再算'))
    page = ''.join(workbook_chunks(formulas(tmp_path / 'a.xlsx', b'0.30000000000000004'), ''))
    assert '<td>0.3</td>' in page and '=B2' not in page


def test_missing_results_are_calculated(tmp_path, monkeypatch):
    done = formulas(tmp_path / 'done.xlsx', b'-2').read_bytes()
    monkeypatch.setattr(workbook_values, 'calculated', lambda path: done)
    page = ''.join(workbook_chunks(formulas(tmp_path / 'a.xlsx'), ''))
    assert '<td>-2</td>' in page and '=B2' not in page


def test_failed_calculation_keeps_formulas_and_says_so(tmp_path, monkeypatch):
    def busy(path):
        raise PreviewBusy()
    monkeypatch.setattr(workbook_values, 'calculated', busy)
    page = ''.join(workbook_chunks(formulas(tmp_path / 'a.xlsx'), ''))
    assert '<td>=B2-A2</td>' in page and '公式暂时没有算出结果' in page
