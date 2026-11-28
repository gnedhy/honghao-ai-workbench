<h1 align="center">宏昊 AI 工作台</h1>

<p align="center">从采购录价、研发核算到销售报价，在同一套台账和权限下完成工作。</p>

<p align="center">
  <a href="https://github.com/gnedhy/honghao-ai-workbench/releases/latest">最新版本</a>　·　
  <a href="docs/README.md">文档导航</a>　·　
  <a href="docs/运行与维护.md">运行与维护</a>
</p>

## 从价格到报价

<table>
  <thead><tr><th width="92" align="left">工作台</th><th align="left">主要工作</th></tr></thead>
  <tbody>
    <tr><td><strong>采购</strong></td><td>录入原料行情价和库存价，核对后启用。可回看价格版本，追溯一次调价。</td></tr>
    <tr><td><strong>研发</strong></td><td>按配方投料量，分别用行情价和库存价核算产品成本。可在草稿中试算，再决定是否启用。</td></tr>
    <tr><td><strong>销售</strong></td><td>引用产品成本测算报价，保存客户报价，回看采用和调整记录。</td></tr>
  </tbody>
</table>

采购启用新价格后，研发成本随之更新。销售可以引用新的成本参考，已保存的历史报价保留当时的记录。

## 在工作台问 AI

点击工作台里的 **问 AI** 即可围绕当前页面提问。聊天和工作模式已向总经办指定员工开放，业务查询沿用账号已有的工作台权限。

1. **核对数据**　问「这项原料的行情价和库存价相差多少？」，展开「查看依据」核对来源，或者接着追问。
2. **交付报告**　在工作模式说明报告需包含哪些价格、日期和缺项。从会话或「资料空间」预览、下载对应版本。
3. **沿用前面的讨论**　在一条聊天回复下点「新建工作」，带入截至该回复的对话，再补充交付要求。

**员工入口**　使用管理员提供的内网地址登录。左侧显示已开放的功能，左下角问号可打开「使用说明」。

**管理员入口**　从头像进入「系统设置」，管理功能开关、员工授权、模型接入和预算提醒。发布后的改动可在「关于系统 → 更新日志」查看。

## 本地开发

前端使用 React、TypeScript 和 Vite，后端使用 FastAPI 和 PostgreSQL。准备 Node.js 24.16 或更高的 24.x、Python 3.12、uv 和 PostgreSQL 18，然后在项目根目录安装依赖。

```sh
npm ci
uv sync --locked --group dev --python 3.12
npm exec -- playwright install chromium
```

1. **准备开发库**　为开发实例配置独立数据库和附件目录。用迁移账号执行迁移，切回应用账号运行 `doctor`。全新数据库再创建管理员。[环境准备](docs/运行与维护.md#环境准备)
2. **启动开发服务**　开发专机执行 `npm run dev`。与正式服务同机时，使用独立端口和代理启动。[热更新开发与 API 代理](docs/运行与维护.md#热更新开发与-api-代理)
3. **运行完整检查**　配置独立 PostgreSQL 测试库与客户端工具，执行 `npm run test:api:prepare-native`，再执行 `npm run verify`。范围覆盖接口、权限、浏览器、性能和恢复。[关键回归地图](docs/agents/workbench-regression.md)

已有 Windows 部署可双击 [启动工作台.cmd](启动工作台.cmd)，脚本会查找该机器的现役版本并等待服务就绪。

## 继续阅读

- **业务与核算**　[产品范围](PRODUCT.md) · [领域约定](docs/agents/domain.md) · [研发成本调整](docs/business/研发受控成本调整-2026-09-14.md)
- **开发与设计**　[项目规则](AGENTS.md) · [协作指引](docs/agents/skill-workflow.md) · [组件索引](docs/components.md)
- **服务与恢复**　[运行手册](docs/运行与维护.md) · [生产巡检](docs/agents/operations-monitoring.md) · [持续质量保障](docs/agents/continuous-quality.md)
- **版本与历史**　[正式发布](https://github.com/gnedhy/honghao-ai-workbench/releases) · [部署记录](docs/releases/) · [历史索引](docs/history/README.md)
