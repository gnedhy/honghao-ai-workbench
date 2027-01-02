"""Use LibreOfficeKit's stable C API without the desktop IPC server.

ABI: LibreOffice 7.3 include/LibreOfficeKit/LibreOfficeKit.h.
Runs only as a bounded subprocess inside the native sandbox.
"""
import os
import ctypes as C
from pathlib import Path
import sys


Destroy=C.CFUNCTYPE(None,C.c_void_p)
Load=C.CFUNCTYPE(C.c_void_p,C.c_void_p,C.c_char_p)
Save=C.CFUNCTYPE(C.c_int,C.c_void_p,C.c_char_p,C.c_char_p,C.c_char_p)


class OfficeAPI(C.Structure):
    _fields_=[('size',C.c_size_t),('destroy',Destroy),('load',Load)]


class DocumentAPI(C.Structure):
    _fields_=[('size',C.c_size_t),('destroy',Destroy),('save',Save)]


class Office(C.Structure):
    _fields_=[('api',C.POINTER(OfficeAPI))]


class Document(C.Structure):
    _fields_=[('api',C.POINTER(DocumentAPI))]


def convert(source,target,profile):
    source=Path(source).resolve(strict=True);target=Path(target).resolve()
    if target.exists(): raise FileExistsError(target)
    library=C.CDLL('/usr/lib/libreoffice/program/libmergedlo.so')
    init=library.libreofficekit_hook_2
    init.argtypes=[C.c_char_p,C.c_char_p];init.restype=C.POINTER(Office)
    office=init(b'/usr/lib/libreoffice/program',Path(profile).resolve().as_uri().encode())
    if not office: raise RuntimeError('LibreOfficeKit initialization failed')
    api=office.contents.api.contents
    if api.size<C.sizeof(OfficeAPI): raise RuntimeError('Unsupported LibreOfficeKit ABI')
    try:
        handle=api.load(office,source.as_uri().encode())
        if not handle: raise ValueError('LibreOfficeKit cannot load document')
        document=C.cast(handle,C.POINTER(Document)).contents.api.contents
        if document.size<C.sizeof(DocumentAPI): raise RuntimeError('Unsupported document ABI')
        try:
            if not document.save(handle,target.as_uri().encode(),target.suffix[1:].encode(),None):
                raise ValueError('LibreOfficeKit export failed')
        finally: document.destroy(handle)
    finally: api.destroy(office)


if __name__=='__main__':
    convert(*sys.argv[1:])
    # LibreOfficeKit requires _exit after explicit cleanup; see xrmx/pylokit README.
    sys.stdout.flush();sys.stderr.flush()
    os._exit(0)
