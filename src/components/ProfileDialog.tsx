import {ModuleAccess,workbenchAllowed} from '../moduleAccess';
import { UserAvatar } from "./UserAvatar";
import { AvatarDialog } from "./AvatarPicker";
import {WorkbenchLoading} from './WorkbenchLayout';
import { Check, ChevronRight, Pencil, Eye, EyeOff, KeyRound, LoaderCircle, LogOut, X } from "lucide-react";
import { useContext, useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { resetMyPassword, changeMyPassword, fetchPersonalProfile, fetchAIUsage, updateMyAvatar } from "../api";
import { DiscardChangesDialog, useFadingScrollbars, useExitTransition, useUnloadGuard } from "./Interaction";
import type { AIUsage, CurrentUser, PersonalProfile } from "../types";
import { AccessList, accessItems } from "./AccessList";
import { NewPasswordFields, newPasswordReady } from "./NewPasswordFields";
import { toast } from "./Toaster";
import {AIUsageView} from './AIUsageView';
import {WorkbenchOptionMenu} from './WorkbenchMenus';
import { openModal } from "./backStep";

// 资料页列出系统里在运行的全部功能，逐项标明本人是否开通（开通判断和侧边栏同一套），列表见 AccessList。

function PasswordInput({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const [visible, setVisible] = useState(false);
  const hasValue = String(props.value ?? "").length > 0;
  useEffect(() => { if (!hasValue) setVisible(false); }, [hasValue]);
  return <span className="personal-password-input"><input {...props} type={visible && hasValue ? "text" : "password"} /><button type="button" className="personal-password-eye" data-visible={hasValue} aria-hidden={!hasValue} tabIndex={hasValue ? 0 : -1} aria-label={`${visible ? "隐藏" : "显示"}${label}`} aria-pressed={visible} disabled={props.disabled || !hasValue} onClick={() => setVisible(value => !value)}>{visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}</button></span>;
}

export function ProfileDialog({ onClose, onUserChanged, onPasswordChanged, beforePasswordChange, onLogout }: {
  onClose: () => void;
  onUserChanged: (user: CurrentUser) => void;
  onPasswordChanged: (message: string) => void;
  beforePasswordChange: () => Promise<boolean>;
  onLogout: () => Promise<void>;
}) {
  const exit = useExitTransition(onClose);
  // 企业微信里退出后会自动登录回来，退出按钮置灰并写明登录方式（判断同 LoginScreen）
  const inWecom = /wxwork/i.test(navigator.userAgent);
  const dialog = useRef<HTMLDialogElement>(null);
  useFadingScrollbars(dialog);
  const busy = useRef(false);
  const [profile, setProfile] = useState<PersonalProfile | null>(null);
  const [loadError, setLoadError] = useState("");
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const [usage,setUsage]=useState<{actor:string;data:AIUsage}|null>(null);
  const [usageLoading,setUsageLoading]=useState(false);
  const [usageError,setUsageError]=useState(false);
  const [usageReload,setUsageReload]=useState(0);
  const [usagePeriod,setUsagePeriod]=useState<'7'|'30'|'all'>('30');
  const access=useContext(ModuleAccess);
  const showUsage=access.chat||access.tasks;
  useEffect(() => { const refresh = () => setReload(n => n + 1); window.addEventListener("activation-grants-changed", refresh); return () => window.removeEventListener("activation-grants-changed", refresh); }, []);
  const [expanded, setExpanded] = useState(false);
  const [instant, setInstant] = useState(false);
  const [passwords, setPasswords] = useState({ current_password: "", new_password: "", confirm_password: "" });
  const variety = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter(pattern => pattern.test(passwords.new_password)).length;
  const strength = passwords.new_password.length < 12 || /^(.)\1+$/.test(passwords.new_password) || /^(1234567890?|password|qwerty|admin)/i.test(passwords.new_password) ? "较弱" : variety >= 3 ? "较高" : "一般";
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [discardOpen, setDiscardOpen] = useState(false);
  const dirty = Object.values(passwords).some(Boolean);

  useEffect(() => {
    const trigger = document.querySelector<HTMLButtonElement>(".profile-trigger");
    const element = dialog.current;
    if (element) openModal(element);
    return () => { element?.close(); trigger?.focus(); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError("");
    void fetchPersonalProfile(controller.signal).then((data) => {
      if (!controller.signal.aborted) { setProfile(data); onUserChanged(data); }
    }).catch(() => { if (!controller.signal.aborted) setLoadError("我的账号读取失败，请重试；登录失效时请重新登录。"); });
    return () => controller.abort();
  }, [reload, onUserChanged]);

  const actor=showUsage?profile?.id:undefined;
  const currentUsage=usage&&usage.actor===actor?usage.data:null;
  useEffect(()=>{
    if(!actor)return;
    const controller=new AbortController();setUsageLoading(true);setUsageError(false);
    void fetchAIUsage(usagePeriod,actor,controller.signal).then(data=>{if(!controller.signal.aborted)setUsage({actor,data});}).catch(()=>{if(!controller.signal.aborted)setUsageError(true);}).finally(()=>{if(!controller.signal.aborted)setUsageLoading(false);});
    return()=>controller.abort();
  },[actor,usagePeriod,usageReload]);

  useUnloadGuard(dirty, busy);


  const close = () => {
    if (busy.current) return;
    if (dirty) { setDiscardOpen(true); return; }
    exit.close();
  };

  const reset = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy.current || !newPasswordReady(passwords.new_password, passwords.confirm_password)) return;
    busy.current = true; setSubmitting(true); setError("");
    try {
      await resetMyPassword({ new_password: passwords.new_password, confirm_password: passwords.confirm_password });
      setPasswords({ current_password: "", new_password: "", confirm_password: "" });
      setExpanded(false);
      toast("密码已重设，网页登录请用新密码");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "密码重设失败，请重试。"); }
    finally { busy.current = false; setSubmitting(false); }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy.current) return;
    if (passwords.new_password.length < 12) { setError("新密码至少 12 位。"); return; }
    if (passwords.new_password !== passwords.confirm_password) { setError("两次新密码不一致，请重新核对。"); return; }
    if (passwords.current_password === passwords.new_password) { setError("新密码不能与当前密码相同。"); return; }
    if (!await beforePasswordChange()) return;
    busy.current = true;
    setSubmitting(true);
    setError("");
    try {
      const result = await changeMyPassword(passwords);
      setPasswords({ current_password: "", new_password: "", confirm_password: "" });
      onPasswordChanged(result.message);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "密码修改失败，请重试。"); }
    finally { busy.current = false; setSubmitting(false); }
  };

  return <dialog inert={exit.closing} ref={dialog} className="settings-dialog personal-profile personal-profile--account" data-closing={exit.closing || undefined} aria-labelledby="personal-profile-title"
    onCancel={(event) => { event.preventDefault(); if (discardOpen) { setDiscardOpen(false); dialog.current?.querySelector<HTMLButtonElement>("header button")?.focus(); } else close(); }}
    onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}
    onMouseDown={(event) => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    }}>
    <header><h1 id="personal-profile-title">我的账号</h1><button className="icon-button" type="button" aria-label="关闭我的账号" autoFocus disabled={submitting} onClick={close}><X size={18} /></button></header>
    {discardOpen && <DiscardChangesDialog description="关闭后，未保存的密码输入将不会保留。" confirmLabel="放弃并关闭" onCancel={() => setDiscardOpen(false)} onDiscard={() => { setDiscardOpen(false); exit.close(); }} />}
    <div className="personal-profile__body">
      {loadError ? <div role="alert"><p>{loadError}</p><button className="secondary-button" onClick={() => setReload((value) => value + 1)}>重新读取</button></div> : !profile ? <WorkbenchLoading local title="正在读取我的账号…"/> : <>
        <div className="personal-profile__identity"><button type="button" className="personal-profile__avatar-edit" aria-label="更换头像" aria-haspopup="dialog" onClick={() => setAvatarOpen(true)}><UserAvatar user={profile} className="avatar" /><span className="personal-profile__avatar-pen" aria-hidden="true"><Pencil size={12} /></span></button><div><div className="personal-profile__name"><strong>{profile.display_name}</strong>{profile.is_ai && <span className="personal-profile__role" title="AI 使用的账号">AI</span>}{profile.is_system_admin && <span className="personal-profile__role">管理员</span>}{inWecom && <span className="personal-profile__role" id="login-method">企业微信登录</span>}</div><p><span aria-label={`登录账号：${profile.username}`}>{profile.username}</span><span aria-hidden="true"> · </span><span aria-label={`部门：${profile.department || "未分配"}`}>{profile.department || "未分配"}</span></p></div></div>
        {avatarOpen && <AvatarDialog name={profile.display_name} current={profile.avatar_id} onClose={() => setAvatarOpen(false)} onPick={async id => { const user = await updateMyAvatar(id); setProfile(current => current && { ...current, ...user }); onUserChanged(user); }} />}
        <div className="personal-profile__scroll" tabIndex={0} role="region" aria-label={showUsage?"AI使用情况、功能权限与账号安全":"功能权限与账号安全"}>
        {showUsage&&<section className="personal-profile__usage" aria-labelledby="my-ai-usage-title" aria-busy={usageLoading}>
            <div className="ai-usage-heading"><h2 id="my-ai-usage-title">AI使用情况{usageLoading&&<LoaderCircle size={14} className="run-activity__spinner" role="status" aria-label="正在更新使用情况"/>}</h2><WorkbenchOptionMenu label="统计范围" value={usagePeriod} className="ai-usage-range" options={[{value:'7',label:'近 7 天'},{value:'30',label:'近 30 天'},{value:'all',label:'全部记录'}]} onSelect={value=>setUsagePeriod(value as typeof usagePeriod)}/></div>
            {currentUsage?<AIUsageView usage={currentUsage} tasks={access.tasks}/>:!usageError&&<WorkbenchLoading compact title="正在读取使用情况…"/>}
            {usageError&&<p className="ai-usage-note" role="alert">AI使用情况读取失败。{currentUsage&&'当前仍显示上次结果。'}<button className="secondary-button" type="button" onClick={()=>setUsageReload(n=>n+1)}>重试</button></p>}
        </section>}
        <section className="personal-profile__access" aria-labelledby="my-access-title"><h2 id="my-access-title">功能权限</h2>
          {(() => {
            const rows = accessItems(access, id => !!profile.running_modules?.includes(id), profile.scope_levels, profile.is_system_admin,
              { airesults: workbenchAllowed(profile, "airesults"), ...(workbenchAllowed(profile, "workmanagement") && { workmanagement: true }) });
            return <>
              {profile.is_system_admin && <p className="personal-profile__hint">系统管理员，可管理账号、权限和系统设置。</p>}
              <AccessList items={rows} />
              {!rows.some(row => row.on) && <p className="personal-profile__hint">如需使用，请联系管理员开通。</p>}
            </>;
          })()}
        </section>
        <section className="personal-profile__security" aria-label="账号安全">
          <div className="personal-profile__security-row">{profile.password_login !== false && <button className="personal-profile__password-toggle" type="button" aria-expanded={expanded} aria-controls="profile-password-form" disabled={submitting} onClick={(event) => { setInstant(event.detail === 0); setExpanded(!expanded); }}><span><KeyRound size={16} />{profile.password_reset ? "重设密码" : "修改密码"}</span><ChevronRight size={16} /></button>}
            <button className="secondary-button is-danger" type="button" data-tooltip={inWecom ? "当前是企业微信登录，无需退出" : undefined} aria-describedby={inWecom ? "login-method" : undefined} disabled={submitting || inWecom} onClick={() => void onLogout()}><LogOut size={16} aria-hidden="true" />退出登录</button></div>
          {profile.password_login !== false && <div className="personal-profile__collapse" data-open={expanded} data-instant={instant} aria-hidden={!expanded} inert={!expanded}><div>
            {profile.password_reset ? <form id="profile-password-form" className="personal-profile__password-form" onSubmit={reset} aria-busy={submitting}>
              <p className="personal-profile__hint">你是从企业微信进来的，不用填原密码。新密码用于网页登录，登录名是 {profile.username}。</p>
              <NewPasswordFields password={passwords.new_password} confirm={passwords.confirm_password} onPassword={value => { setPasswords({ ...passwords, new_password: value }); setError(""); }} onConfirm={value => setPasswords({ ...passwords, confirm_password: value })} disabled={submitting} />
              {error && <p className="login-error" role="alert">{error}</p>}
              <div className="admin-form-actions"><button className="primary-button" type="submit" disabled={submitting || !newPasswordReady(passwords.new_password, passwords.confirm_password)}>{submitting ? "正在保存…" : "保存新密码"}</button></div>
            </form> : <form id="profile-password-form" className="personal-profile__password-form" onSubmit={submit} aria-busy={submitting}>
              <label>当前密码<PasswordInput label="当前密码" autoComplete="current-password" required maxLength={1000} disabled={submitting} value={passwords.current_password} onChange={(event) => setPasswords({ ...passwords, current_password: event.target.value })} /></label>
              <label>新密码<PasswordInput label="新密码" autoComplete="new-password" aria-describedby={passwords.new_password ? "password-strength" : undefined} required maxLength={1000} disabled={submitting} value={passwords.new_password} onChange={(event) => { setPasswords({ ...passwords, new_password: event.target.value }); setError(""); }} />{passwords.new_password && <span id="password-strength" className="password-strength" data-strength={strength} role="status"><span className="password-strength-line"><span className="password-strength-bars" aria-hidden="true">{[1, 2, 3].map(segment => <span key={segment} data-active={segment <= (strength === "较高" ? 3 : strength === "一般" ? 2 : 1)} />)}</span><span>安全性{strength}</span></span><span className="password-advice">{passwords.new_password.length < 12 ? "至少 12 位" : "仅供参考，不影响保存"}</span></span>}</label>
              <label>确认新密码<PasswordInput label="确认新密码" autoComplete="new-password" aria-describedby={passwords.confirm_password ? "password-match" : undefined} aria-invalid={!!passwords.confirm_password && passwords.new_password !== passwords.confirm_password} required maxLength={1000} disabled={submitting} value={passwords.confirm_password} onChange={(event) => { setPasswords({ ...passwords, confirm_password: event.target.value }); setError(""); }} />{passwords.confirm_password && <span id="password-match" className="password-advice" data-match={passwords.new_password === passwords.confirm_password} role="status">{passwords.new_password === passwords.confirm_password ? <><Check size={14} aria-hidden="true" />两次密码一致</> : "两次密码不一致，请核对"}</span>}</label>
              {error && <p className="login-error" role="alert">{error}</p>}
              <div className="admin-form-actions"><button className="primary-button" type="submit" disabled={submitting}>{submitting ? "正在修改…" : "修改密码并重新登录"}</button></div>
            </form>}
          </div></div>}
        </section>
        </div>
      </>}
    </div>
  </dialog>;
}
