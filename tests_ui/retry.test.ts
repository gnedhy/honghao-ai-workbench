import assert from 'node:assert/strict';
import test from 'node:test';
import {retry} from '../src/chat/retry.ts';
import {replyPreloadBlocked,whenUiIdle,type PreloadIdleDeps} from '../src/chat/preloadIdle.ts';

test('a download that fails once is tried again',async()=>{
  let calls=0;
  assert.equal(await retry(async()=>{calls+=1;if(calls<2)throw new Error('offline');return 'ok';},2,1),'ok');
  assert.equal(calls,2);
});

test('a download that keeps failing is reported after the last try',async()=>{
  let calls=0;
  await assert.rejects(retry(async()=>{calls+=1;throw new Error('offline');},2,1),/offline/);
  assert.equal(calls,3);
});

const fakeDoc = (opts: { dialog?: boolean; popover?: boolean; animations?: { playState: string; endTime?: unknown }[] }) => ({
  querySelector: (selector: string) => (selector === 'dialog[open]' && opts.dialog ? {} : null),
  querySelectorAll: (selector: string) => (selector === '[popover]' && opts.popover ? [{ matches: (s: string) => s === ':popover-open' }] : []),
  getAnimations: () => (opts.animations ?? []).map(a => ({ playState: a.playState, effect: { getComputedTiming: () => ({ endTime: a.endTime }) } })),
});

test('reply preload defers for open dialog, open popover or running finite transition but not infinite spinner', () => {
  assert.equal(replyPreloadBlocked(fakeDoc({})), false);
  assert.equal(replyPreloadBlocked(fakeDoc({ dialog: true })), true);
  assert.equal(replyPreloadBlocked(fakeDoc({ popover: true })), true);
  assert.equal(replyPreloadBlocked(fakeDoc({ animations: [{ playState: 'running', endTime: 300 }] })), true);
  assert.equal(replyPreloadBlocked(fakeDoc({ animations: [{ playState: 'pending', endTime: 300 }] })), true);
  assert.equal(replyPreloadBlocked(fakeDoc({ animations: [{ playState: 'running', endTime: Infinity }] })), false);
  assert.equal(replyPreloadBlocked(fakeDoc({ animations: [{ playState: 'finished', endTime: 300 }] })), false);
});

test('idle preload scheduler defers while blocked and cancels cleanly before running', () => {
  let blocked = true;
  const timers: { cb: () => void; ms: number }[] = [];
  const idles: (() => void)[] = [];
  const ran: string[] = [];
  const deps: PreloadIdleDeps = {
    isBlocked: () => blocked,
    requestIdle: cb => { idles.push(cb); return () => { const i = idles.indexOf(cb); if (i >= 0) idles.splice(i, 1); }; },
    setTimer: (cb, ms) => { const item = { cb, ms }; timers.push(item); return () => { const i = timers.indexOf(item); if (i >= 0) timers.splice(i, 1); }; },
  };
  const runTimer = () => { const item = timers.shift(); assert.ok(item); item.cb(); };
  const runIdle = () => { const cb = idles.shift(); assert.ok(cb); cb(); };

  const cancel = whenUiIdle(() => ran.push('ran'), deps);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 250);
  assert.equal(idles.length, 0, 'does not enter idle queue while UI is busy');
  runTimer();
  assert.equal(timers.length, 1, 'still busy keeps deferring');
  cancel();
  assert.equal(timers.length, 0);

  blocked = false;
  const cancel2 = whenUiIdle(() => ran.push('ran2'), deps);
  assert.equal(idles.length, 1);
  blocked = true; // became busy right before idle callback executed
  runIdle();
  assert.deepEqual(ran, [], 're-checks busy state inside idle callback');
  assert.equal(timers.length, 1);
  blocked = false;
  runTimer();
  assert.equal(idles.length, 1);
  runIdle();
  assert.deepEqual(ran, ['ran2']);
  cancel2();

  const cancel3 = whenUiIdle(() => ran.push('ran3'), deps);
  cancel3();
  assert.equal(timers.length, 0);
  assert.equal(idles.length, 0);
  assert.deepEqual(ran, ['ran2']);
});
