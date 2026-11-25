"""Render with installed LibreOffice and Poppler; run inside the existing file sandbox."""
from pathlib import Path
import os
import subprocess
import sys


def render(source, destination):
    source=Path(source).resolve(strict=True)
    destination=Path(destination).resolve()
    work=(Path.cwd()/'work').resolve(strict=True)
    if source.suffix.lower() not in ('.docx','.pptx') or not destination.is_relative_to(work):
        raise ValueError('Use a DOCX/PPTX source and a preview directory inside work/')
    destination.mkdir(parents=True,exist_ok=False)
    profile=destination/'profile'
    temporary=destination/'tmp';temporary.mkdir()
    env=dict(os.environ,HOME=str(destination),XDG_CACHE_HOME=str(destination/'cache'),
             XDG_CONFIG_HOME=str(destination/'config'),SAL_USE_VCLPLUGIN='svp',TMPDIR=str(temporary))
    pdf=destination/(source.stem+'.pdf')
    subprocess.run([sys.executable,str(Path(__file__).with_name('convert.py')),str(source),str(pdf),str(profile)],check=True,timeout=60,env=env)
    if not pdf.is_file() or not pdf.stat().st_size: raise ValueError('No rendered PDF')
    subprocess.run(['/usr/bin/pdfinfo',str(pdf)],check=True,timeout=10)
    subprocess.run(['/usr/bin/pdftotext',str(pdf),str(destination/'text.txt')],check=True,timeout=15)
    subprocess.run(['/usr/bin/pdftoppm','-scale-to','1600','-png',str(pdf),str(destination/'page')],check=True,timeout=60)
    text=(destination/'text.txt').read_text(encoding='utf-8')
    print('Extracted text (first 12000 characters; full text in text.txt):\n'+text[:12000])
    print('Preview:',destination)


if __name__=='__main__':
    render(*sys.argv[1:])
