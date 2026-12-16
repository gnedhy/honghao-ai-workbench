import type {ConversationMessage} from '../types';

// shortcut: legacy rows encode context in text; use explicit metadata if this protocol changes.
// Execution always keeps the stored content.
export function messageText(message:Pick<ConversationMessage,'role'|'content'>){
 return message.role==='user'?message.content.replace(/^当前工作台：(原料价格管理|产品成本计算|产品报价管理|AI成果共享) \/ [^\r\n]+\r?\n\r?\n(?=\S)/,''):message.content;
}
