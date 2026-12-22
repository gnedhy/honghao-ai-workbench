-- 项目图标扩充到 32 个（2026-12-21）：只放宽 icon 的取值范围，原有 8 个保留，不改已有数据。
ALTER TABLE projects DROP CONSTRAINT projects_icon_check;
ALTER TABLE projects ADD CONSTRAINT projects_icon_check CHECK (icon IN ('folder','briefcase','flask','chart','code','book','lightbulb','palette','users','target','rocket','megaphone','cart','package','factory','truck','wrench','shield','graduation','calendar','mail','message','database','file','calculator','wallet','scale','heart','globe','leaf','star','zap'));
