-- 项目颜色补上青色和橙色，和改版后的八种颜色一致。已有项目不变。
-- 回滚：先把这两种颜色的项目改成 blue，再恢复原来的 CHECK。
ALTER TABLE projects DROP CONSTRAINT projects_color_check;
ALTER TABLE projects ADD CONSTRAINT projects_color_check CHECK (color IN ('blue','green','amber','violet','rose','slate','teal','orange'));
