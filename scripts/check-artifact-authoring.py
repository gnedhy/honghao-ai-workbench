"""Run with the isolated artifact runtime; output stays in the supplied scratch directory."""
import importlib.util
import os
from pathlib import Path
import sys
from zipfile import ZipFile

root=Path(__file__).resolve().parents[1]
workspace=Path(sys.argv[1]).resolve();workspace.mkdir(parents=True,exist_ok=True);os.chdir(workspace)
for slug,extension,spec in [
 ('documents','docx',{'title':'采购核算报告','subtitle':'合成演示数据','summary':'两项物料核算合计202.00元，税费口径待确认。','sections':[{'heading':'核算明细','widths':[3,1,2,2],'numeric_columns':[1,2,3],'table':[['物料','数量','单价','金额'],['A','12','8.50','102.00'],['B','5','20.00','100.00']]}]}),
 ('presentations','pptx',{'footer':'合成演示数据｜税费口径待确认','slides':[{'layout':'metric','title':'核算合计','label':'核算金额','value':'202.00','unit':'元','paragraphs':['2种物料，共17件']},{'layout':'chart','title':'金额对比','chart':{'categories':['A','B'],'values':[102,100]}},{'title':'明细','table':[['物料','金额'],['A','102.00']]},{'layout':'steps','title':'后续确认','steps':[{'title':'复核数据','body':'确认数量和单价'},{'title':'确认口径','body':'税费口径待确认'}]}]})]:
 module_spec=importlib.util.spec_from_file_location(slug,root/'api/adapted_skills'/slug/'create.py');module=importlib.util.module_from_spec(module_spec);module_spec.loader.exec_module(module)
 target=workspace/'outputs'/('sample.'+extension);module.create(spec,target)
 with ZipFile(target) as archive:
  if slug=='presentations':
   chart=archive.read('ppt/charts/chart1.xml').decode();assert '102' in chart and '100' in chart
   assert '<c:title>' not in chart
   assert any(n.startswith('ppt/embeddings/') for n in archive.namelist())
  else:
   xml=archive.read('word/document.xml').decode();assert 'tblHeader' in xml and 'cantSplit' in xml and 'right' in xml
   assert 'w:pBdr' not in archive.read('word/styles.xml').decode()
 for invalid in [target,workspace/('outside.'+extension)]:
  try: module.create(spec,invalid)
  except (ValueError,FileExistsError): pass
  else: raise AssertionError('Overwrite or path escape accepted')
 if slug=='presentations':
  try: module.create({'slides':[{'title':'bad','layout':'chart','chart':{'categories':['A'],'values':[float('nan')]}}]},workspace/'outputs/bad.pptx')
  except ValueError: pass
  else: raise AssertionError('Nonfinite chart value accepted')
 print(slug,'editable structure and output boundaries OK')
