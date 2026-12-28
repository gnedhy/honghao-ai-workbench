# 用户管理组织结构

- primaryTarget: src/components/OrganizationControls.tsx
- relatedTargets: src/components/OrganizationControls.css, src/components/DirectoryControls.tsx, src/components/SettingsDialog.tsx, src/components/ProfileDialog.tsx
- 系统管理员配置授权，普通员工只读查看本人资料。接入企业微信后，部门和姓名来自通讯录，页面只读，规则见 [用户管理与企业微信](../../docs/business/用户管理与企业微信.md)；没有接入时才手工维护部门。
- 紧凑树形：部门标题与人员缩进构成层级，无连接线，选中用浅灰。人员仅在主部门展示一次；父部门人数包含下级主部门人员并去重，列表总数按账号去重；兼属信息保留在人员详情，不重复铺开。
- 维护表单在右侧，不层叠编辑弹窗；删除确认复用系统设置的原生 dialog。资料表单取消直接撤销，切换对象保护草稿。
- 窄屏变为目录在上、详情在下；深层缩进、长名字截断并带完整 title，字段路径允许换行；菜单提供键盘焦点和 Esc 局部关闭，支持减少动态效果。
