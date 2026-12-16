// Each mounted editor contributes a promise; navigation waits for every guard.
export async function confirmWorkbenchLeave() {
  const approvals: Promise<boolean>[] = [];
  const allowed = window.dispatchEvent(new CustomEvent("workbench-before-leave", { cancelable: true, detail: {
    waitUntil: (approval: Promise<boolean>) => approvals.push(approval),
  } }));
  return allowed && (await Promise.all(approvals)).every(Boolean);
}
