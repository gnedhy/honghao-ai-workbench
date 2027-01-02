-- 团队项目也能选图标和颜色。空的表示没选过，页面按编号固定配一个。
-- 回滚：ALTER TABLE work_management_projects DROP COLUMN icon, DROP COLUMN color;
ALTER TABLE work_management_projects ADD COLUMN icon text CHECK (icon IN ('folder','briefcase','flask','chart','code','book','lightbulb','palette','users','target','rocket','megaphone','cart','package','factory','truck','wrench','shield','graduation','calendar','mail','message','database','file','calculator','wallet','scale','heart','globe','leaf','star','zap'));
ALTER TABLE work_management_projects ADD COLUMN color text CHECK (color IN ('blue','green','amber','violet','rose','slate','teal','orange'));
