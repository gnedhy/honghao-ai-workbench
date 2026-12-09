import {Check,Circle,CircleAlert,LoaderCircle} from 'lucide-react';
export const states = {connected: '运行正常', degraded: '工具异常', unavailable: '连接异常', unconfigured: '待配置'};

export function Status({text}: {text: string}) {
  const pending = ['待配置','未执行'].includes(text);
  const error = /异常|失败/.test(text);
  const Icon = text === '检测中' ? LoaderCircle : error ? CircleAlert : pending ? Circle : Check;
  return <span className="mcp-status" data-tone={error ? 'error' : pending || text === '检测中' || text === '定义通过' ? undefined : 'ok'}>
    <Icon className={Icon === LoaderCircle ? 'run-activity__spinner' : undefined} size={14} aria-hidden="true"/>{text}
  </span>;
}
