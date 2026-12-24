// The top strip: the vault's name, the palette, what is due, the day, where
// sync stands (`synced · 2 s ago`, `3 to push`, `pulling…`, `offline`,
// `2 conflicts`; nothing when the vault has no remote), and the inspector
// toggle. The age beside `synced` is how long since the remote was last
// reached, kept current by a tick: the nudge's latency, in view. After
// the prototype's chrome.jsx, with its counts trimmed to the one that
// matters: the day's work, above the fold. On an iPad (milestone 55) the
// sidebar has a toggle too, at the left end: there may be no keyboard for
// ⌃⌘S and no pointer for the handle.

import { useEffect, useState } from 'react';
import { baseOf } from '../vault/index.js';
import { dayLabel, dueNow, dueToday } from './items.js';
import { budgetFor, dayTimeOf, minutesWord } from './dayTime.js';
import { useApp } from './store.js';
import { toggleInspector, toggleSidebar } from './vault.js';
import { shapeOf } from './platform.js';
import { inspectorShown, sidebarShown } from './layout.js';
import { appNow } from './clock.js';
import { openConflicts, lastUnreached, syncAge, syncNow, syncWord } from './sync.js';
import { crdtNow } from './crdt.js';
import { notify } from './land.js';
import { Glyph, Icon } from './icons.js';

/** A re-render each second while the age is in seconds, each half minute after. */
function useTick(at: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (at === null) return;
    setNow(Date.now());
    const fast = Date.now() - at < 60_000;
    const t = setInterval(() => setNow(Date.now()), fast ? 1000 : 30_000);
    return () => clearInterval(t);
  }, [at, now - (at ?? 0) < 60_000]);
  return now;
}

/** The strip's word pressed: a sync now, whichever way the collection syncs; what went wrong is said, not kept to the log. */
export function syncAsked(): void {
  void Promise.all([syncNow(), crdtNow()]).then(() => {
    // still not reached: why, as git said it, rather than the strip's one word
    const why = useApp.getState().sync.offline ? lastUnreached() : '';
    if (why) notify(`offline · ${why}`);
  }, (e: unknown) => notify(`sync: ${e instanceof Error ? e.message : String(e)}`));
}

/**
 * Where sync stands, pressed for a sync now (or, with conflicts, for them), and beside `synced` how long ago: the
 * strip's, and on a phone the sheet's foot. Nothing where the collection does not sync. It alone is drawn again as
 * the age ticks.
 */
export function SyncWord() {
  const sync = useApp((s) => s.sync);
  const word = syncWord(sync);
  const now = useTick(sync.at);
  const age = syncAge(sync, now);
  return (
    <>
      {word !== null && (sync.conflicts.length
        ? <button type="button" className="sync" data-sync="conflicts" onClick={openConflicts}>{word}</button>
        : <button type="button" className="sync" data-sync={sync.busy ?? (sync.offline ? 'offline' : sync.toPush ? 'pending' : 'synced')} title="sync now" onClick={syncAsked}>{word}</button>)}
      {age !== null && <span className="ago">{age}</span>}
    </>
  );
}

/** The settings, a press away on every device: a phone and an iPad have no ⌘, */
export function SettingsButton({ onPress }: { onPress?: () => void }) {
  const mobile = useApp((s) => s.mobile);
  const tweaksOpen = useApp((s) => s.tweaksOpen);
  return (
    <button type="button" className="insp-toggle set-toggle" data-on={tweaksOpen ? '1' : '0'} aria-pressed={tweaksOpen} aria-label="settings" title={mobile ? undefined : 'settings ⌘,'} onClick={() => { onPress?.(); useApp.setState((s) => ({ tweaksOpen: !s.tweaksOpen })); }}>
      <Icon name="settings" />
    </button>
  );
}

export function TopStrip() {
  const root = useApp((s) => s.vault);
  const queue = useApp((s) => s.queue);
  // drawn or not by the room rule (`layout.ts`); App draws this strip again on a resize
  const shown = useApp((s) => inspectorShown(s, window.innerWidth));
  // with minutes a day, what is left of them (the count of what is due under the pointer); with items a day, what is due of them
  useApp((s) => `${s.dayBy} ${s.minutes} ${s.items} ${s.reviews.length} ${s.readings.length}`);
  const st = useApp.getState();
  const due = dueNow(queue, appNow()).length;
  const day = dayTimeOf(st, appNow());
  const word = st.dayBy === 'items' ? `${dueToday(queue, appNow(), budgetFor(queue, st, appNow())).length} due`
    : !day || !due ? `${due} due` : day.left > 0 ? `${minutesWord(day.left)} left` : 'done for today';
  const mobile = useApp((s) => s.mobile);
  // a phone's strip names the collection and where sync stands; what the rest does is at its foot (`PhoneBar.tsx`)
  const phone = useApp((s) => s.phone);
  // lit while the sidebar is drawn: the column, or in portrait the sheet (App draws this strip again on a turn)
  const sideOn = useApp((s) => (shapeOf(s.mobile, window.innerWidth, window.innerHeight) === 'portrait' ? s.sideSheet : sidebarShown(s)));
  return (
    <div className="top">
      {!phone && (
        <button type="button" className="insp-toggle side-toggle" data-on={sideOn ? '1' : '0'} aria-pressed={sideOn} aria-label="sidebar" title={mobile ? undefined : 'sidebar ⌃⌘S'} onClick={toggleSidebar}>
          <Icon name="panel-left" />
        </button>
      )}
      <div className="ws"><b>{baseOf(root ?? '') || 'collection'}</b></div>
      {!phone && (
        <button type="button" className="palette" onClick={() => useApp.setState({ paletteOpen: true })}>
          <span className="g"><Glyph g="⌕" /></span>
          <span className="ph">open or run</span>
          <kbd>⌘k</kbd>
        </button>
      )}
      <div className="right">
        <span data-due={due && (!day || day.left > 0) ? '1' : '0'} title={day ? `${due} due` : undefined}>{word}</span>
        <span>{dayLabel(appNow())}</span>
        <SyncWord />
      </div>
      <SettingsButton />
      {!phone && (
        <button type="button" className="insp-toggle" data-on={shown ? '1' : '0'} aria-pressed={shown} title="inspector ⌘⇧I" onClick={toggleInspector}>
          <Icon name="panel" />
        </button>
      )}
    </div>
  );
}
