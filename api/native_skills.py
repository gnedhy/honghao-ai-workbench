"""Materialize frozen packages; use the pinned Harness for parsing and selection."""
import base64
from uuid import UUID
from pathlib import PurePosixPath
from api.workspace_skills import digest


def prepare(skills,cwd):
    paths={}
    for skill in skills:
        if digest(skill['files'])!=skill['sha256']: raise ValueError('skill_snapshot')
        folder=cwd/'.agents'/'skills'/UUID(skill['id']).hex
        for name,encoded in skill['files'].items():
            relative=PurePosixPath(name)
            if relative.is_absolute() or '..' in relative.parts or '\\' in name: raise ValueError('skill_snapshot')
            path=folder.joinpath(*relative.parts)
            for part in (path,*path.parents):
                if part==cwd.parent: break
                if part.is_symlink() or part.is_junction(): raise ValueError('skill_snapshot')
            raw=base64.b64decode(encoded,validate=True)
            if path.exists():
                if path.read_bytes()!=raw: raise ValueError('skill_snapshot')
            else:
                path.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
                with path.open('xb') as stream: stream.write(raw)
                path.chmod(0o600)
        paths[str(folder/'SKILL.md')]=skill
    return paths


def configure(rpc,cwd,paths,deadline):
    listing=rpc.call('skills/list',{'cwds':[str(cwd)],'forceReload':True},deadline)
    found={}
    for entry in listing['data']:
        if entry.get('errors'): raise ValueError('skill_invalid')
        for skill in entry['skills']:
            wanted=skill['path'] in paths
            if skill['enabled']!=wanted:
                rpc.call('skills/config/write',{'path':skill['path'],'enabled':wanted},deadline)
            if wanted:
                if (skill.get('dependencies') or {}).get('tools'): raise ValueError('skill_dependencies_unavailable')
                found[skill['path']]=skill
    if set(found)!=set(paths): raise ValueError('skill_not_discovered')
    return [{'type':'skill','name':found[path]['name'],'path':path} for path,skill in paths.items() if skill['explicit']]
