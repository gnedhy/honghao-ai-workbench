from __future__ import annotations

import argparse
import json
import getpass
import re
import sys
from collections.abc import Sequence
from pathlib import Path

import uvicorn
import psycopg

from api.identity import DuplicateIdentityError, IdentityStore
from api.operations import create_snapshot, doctor, migrate_data, restore_snapshot, verify_snapshot, readiness_checks
from api.settings import Settings


def main(argv: Sequence[str] | None = None, *, settings: Settings | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m api.cli")
    subcommands = parser.add_subparsers(dest="command", required=True)
    subcommands.add_parser("create-admin", help="交互创建本地系统管理员")
    reset = subcommands.add_parser("reset-password", help="给账号生成临时密码，用于主管理员自己进不去时")
    reset.add_argument("username")
    subcommands.add_parser("migrate", help="使用迁移账号显式迁移 PostgreSQL 结构")
    backup = subcommands.add_parser("backup", help="创建完整数据快照")
    backup.add_argument("--destination", type=Path)
    restore = subcommands.add_parser("restore", help="校验或恢复数据快照")
    restore.add_argument("snapshot", type=Path)
    restore.add_argument("--verify-only", action="store_true")
    restore.add_argument("--apply", action="store_true")
    restore.add_argument("--confirm")
    subcommands.add_parser("doctor", help="检查本地运行环境")
    retain = subcommands.add_parser("accounts-retain", help="只保留指定账号，其余停用并清空手工部门；默认只预检")
    retain.add_argument("--keep", action="append", required=True, help="要保留的账号名或姓名，可重复")
    retain.add_argument("--apply", action="store_true")
    airesults = subcommands.add_parser("airesults-import", help="把线下评审完的一期 AI成果 整期导入；默认只预检")
    airesults.add_argument("package", type=Path, help="导入包 JSON")
    airesults.add_argument("--pictures", type=Path, required=True, help="截图所在目录")
    airesults.add_argument("--apply", action="store_true")
    submissions = subcommands.add_parser("airesults-import-submissions", help="把征集中这期在别处收到的提报导入；默认只预检")
    submissions.add_argument("package", type=Path, help="导入包 JSON")
    submissions.add_argument("--files", type=Path, required=True, help="附件所在目录")
    submissions.add_argument("--apply", action="store_true")
    serve = subcommands.add_parser("serve", help="启动正式单机服务")
    serve.add_argument("--host", default="127.0.0.1")
    serve.add_argument("--port", default=8000, type=int)
    serve.add_argument("--dist", type=Path)
    args = parser.parse_args(argv)
    try:
        if args.command == "serve":
            repository_root = Path(__file__).resolve().parent.parent
            static_dir = (args.dist or repository_root / "dist").resolve()
            if not (static_dir / "index.html").is_file():
                raise FileNotFoundError("前端构建产物不存在，请先运行 npm run build")
            if not 1 <= args.port <= 65535:
                raise ValueError("端口必须在 1 到 65535 之间")
            if args.host not in {"127.0.0.1", "localhost", "::1"}:
                print("警告：服务将对外监听，请先配置 HTTPS 与 Windows 防火墙。")
            from api.main import API_VERSION, create_app, create_unready_app

            try:
                runtime_settings = settings or Settings.from_environment()
            except (OSError, RuntimeError, ValueError) as error:
                print(f"运行配置无效，服务将以不可用状态启动：{error}", file=sys.stderr)
                application = create_unready_app(static_dir)
                environment_label = "配置异常"
                data_label = "不可用"
                enabled = "无"
            else:
                application = create_app(runtime_settings, static_dir=static_dir)
                environment_label = "测试环境" if runtime_settings.environment == "test" else "正式环境"
                data_label = runtime_settings.data_dir.name
                enabled = ", ".join(
                    module_id
                    for module_id, mode in runtime_settings.module_modes.items()
                    if mode != "off"
                ) or "无"
            print(f"AI小组 {API_VERSION} · {environment_label} · 数据目录 {data_label}")
            print(f"监听 http://{args.host}:{args.port} · 运行模块 {enabled}")
            uvicorn.run(
                application,
                host=args.host,
                port=args.port,
                log_level="info",
                # 页面一直开着会话动态连接，不设上限就等不到它们关闭，重启会拖到被系统强杀
                timeout_graceful_shutdown=5,
            )
            return 0

        runtime_settings = settings or Settings.from_environment()
        if args.command == "accounts-retain":
            from api.identity import IdentityStore as _Identities
            from api.wecom import DirectoryStore
            result = DirectoryStore(runtime_settings.database_url, None, _Identities(runtime_settings.database_url)).retain_only(args.keep, apply=args.apply)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            if not args.apply:
                print("以上为预检，未写入数据；确认后加 --apply 执行。")
            return 0
        if args.command == "reset-password":
            identities = IdentityStore(runtime_settings.database_url)
            target = next((user for user in identities.list_users() if user["username"].lower() == args.username.lower()), None)
            if target is None:
                raise ValueError("没有这个账号")
            issued = identities.issue_temporary_password(target["id"], actor_id=None)
            if issued is None:
                raise ValueError("账号已停用")
            print(f"{target['display_name']} 的临时密码：{issued[0]}")
            print("只显示这一次，24 小时内有效；登录后须先设定新密码。已有的登录都已退出。")
            return 0
        if args.command == "airesults-import":
            from api.airesults import AiResultsStore
            result = AiResultsStore(runtime_settings.database_url, runtime_settings.data_dir).import_period(
                json.loads(args.package.read_text(encoding="utf-8")), args.pictures, apply=args.apply)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            if not args.apply:
                print("以上为预检，未写入数据；确认后加 --apply 执行。")
            return 0
        if args.command == "airesults-import-submissions":
            from api.airesults import AiResultsStore
            result = AiResultsStore(runtime_settings.database_url, runtime_settings.data_dir).import_submissions(
                json.loads(args.package.read_text(encoding="utf-8")), args.files, apply=args.apply)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            if not args.apply:
                print("以上为预检，未写入数据；确认后加 --apply 执行。")
            return 0
        if args.command == "migrate":
            versions = migrate_data(runtime_settings)
            print("迁移完成：" + ", ".join(f"{key}={value}" for key, value in versions.items()))
            return 0
        if args.command == "backup":
            destination = args.destination or runtime_settings.data_dir / "backups"
            print(create_snapshot(runtime_settings, destination))
            return 0
        if args.command == "restore":
            verify_snapshot(args.snapshot, expected_environment=runtime_settings.environment, expected_database_environment=runtime_settings.database_environment)
            if not args.apply:
                print("快照校验通过，未写入数据。")
                return 0
            if args.verify_only:
                print("--verify-only 不能与 --apply 同时使用。", file=sys.stderr)
                return 1
            if args.confirm != "RESTORE":
                print("恢复已阻止：写入时必须提供 --confirm RESTORE。", file=sys.stderr)
                return 1
            restore_snapshot(runtime_settings, args.snapshot)
            print("恢复完成：已核验数据库及附件，原快照保持不变。")
            return 0
        if args.command == "doctor":
            checks = doctor(runtime_settings)
            for name, detail, passed in checks:
                status = "OK" if passed is True else "WARN" if passed is None else "FAIL"
                print(f"[{status}] {name}：{detail}")
            return 0 if all(passed is not False for _, _, passed in checks) else 1
        if args.command == "create-admin" and any(value != "ok" for value in readiness_checks(runtime_settings).values()):
            raise RuntimeError("应用数据库未就绪；请先完成迁移，再使用应用账号创建管理员")
    except psycopg.Error:
        print("操作失败：数据库连接、权限或操作异常，未输出连接凭据。", file=sys.stderr)
        return 1
    except (FileNotFoundError, OSError, RuntimeError, ValueError) as error:
        print(f"操作失败：{error}", file=sys.stderr)
        return 1

    username = input("用户名：").strip()
    display_name = input("姓名：").strip()
    department = input("部门（可留空）：").strip() or None
    password = getpass.getpass("密码（至少 12 位）：")
    confirmation = getpass.getpass("再次输入密码：")
    valid_username = bool(re.fullmatch(r"[A-Za-z0-9._-]{1,100}", username))
    if (
        not valid_username
        or not 1 <= len(display_name) <= 100
        or department is not None and len(department) > 100
        or not 12 <= len(password) <= 1_000
        or password != confirmation
    ):
        print("管理员信息无效或两次密码不一致。", file=sys.stderr)
        return 1

    runtime_settings.ensure_directories()
    identities = IdentityStore(runtime_settings.database_url)
    try:
        identities.create_user(
            username=username,
            display_name=display_name,
            department=department,
            password=password,
            is_system_admin=True,
        )
    except psycopg.Error:
        print("管理员创建失败：请检查数据库连接及权限。", file=sys.stderr)
        return 1
    except DuplicateIdentityError:
        print("该用户名已存在。", file=sys.stderr)
        return 1

    print(f"已创建系统管理员：{username}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
