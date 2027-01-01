// The tweaks panel: theme, accent, density, text size, whether the last
// vault reopens on start, whether a clipped page's images are downloaded,
// whether images from the web are shown, whether the queue names documents
// by title, whether the backlog is postponed when the day starts, whether
// a card never tested is first shown to learn, haptics where the device has
// them (an iPhone), the
// minutes a day for the queue, and where clippings land. ⌘, opens it. The first ten live
// in the webview's storage, not in any vault; the minutes and the clippings
// folder are the open vault's, in its `.ilmi/state.json`. Under the sync
// rows, the storage the collection syncs through (a folder, an S3 bucket, a
// WebDAV folder) and what this device keeps of its files (milestone 63).
// Beside a sync that is on, `pair a device` shows the code a new device
// joins by, and where nothing syncs yet `pairing code` takes one (milestone
// 84; `PairRows.tsx`).

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { PluginsSection } from '../plugins/PluginsSection.js';
import { SchedulerRow } from '../plugins/SchedulerRow.js';
import { folderPaths, titleOf } from './names.js';
import { ACCENTS, DENSITY_MAX, DENSITY_MIN, THEMES, useApp, type Accent, type Theme, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from './store.js';
import { notify } from './land.js';
import { hapticTick } from './haptics.js';
import { cloneCollection, connect, setNudgeServer, setRemote, syncWord } from './sync.js';
import { chooseMirror, mirrorOff } from './keep.js';
import { connectStorage, joinStorage, setStorage, signInStorage, signOutStorage, storageOff } from './crdt.js';
import { StorageFields, TextField } from './StorageFields.js';
import { keepOf, storageReady } from './storage.js';
import { open as pickDirectory } from '@tauri-apps/plugin-dialog';
import { currentVault, openVault, setClipDir, setDayBy, setItems, setMinutes } from './vault.js';
import { Glyph } from './icons.js';
import { MOVES } from './bookType.js';
import { PairButton, PairCode, PairField, RenewButton } from './PairRows.js';

/** The settings' sections, in the order they are listed. */
type Section = 'general' | 'appearance' | 'study' | 'clipping' | 'sync' | 'plugins';
/** The section open last: settings open on it again. */
let lastSection: Section = 'general';

const THEME_LABEL: Record<Theme, string> = { light: 'light', dark: 'dark', eink: 'e-ink' };

/** A number a day (minutes or items) as a field: empty is no limit; commits on blur or ⏎, escape restores. */
function DayField({ value, set }: { value: number; set(n: number): void }) {
  const shown = value ? String(value) : '';
  const [text, setText] = useState(shown);
  useEffect(() => { setText(shown); }, [shown]);
  const commit = () => {
    const n = text.trim() === '' ? 0 : Math.floor(Number(text));
    if (!Number.isFinite(n) || n < 0) { setText(shown); return; }
    set(n);
    setText(n ? String(n) : '');
  };
  return (
    <input
      className="tw-num"
      type="number"
      inputMode="numeric"
      min={0}
      step={1}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit(); e.currentTarget.blur(); }
        else if (e.key === 'Escape') { e.preventDefault(); setText(shown); e.currentTarget.blur(); }
        e.stopPropagation();
      }}
    />
  );
}

/** The folder an `ilmi://new` link lands in: every folder of the vault, the root as the vault's name. A folder set but gone reads as the root. */
function ClipDirPick({ value }: { value: string }) {
  const tree = useApp((s) => s.tree);
  const docs = useApp((s) => s.docs);
  const vault = useApp((s) => s.vault);
  const folders = folderPaths(tree);
  return (
    <select
      className="tw-sel"
      value={folders.includes(value) ? value : ''}
      onChange={(e) => setClipDir(e.target.value)}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {folders.map((f) => (
        <option key={f} value={f}>{f === '' ? titleOf('', docs, vault) : f}</option>
      ))}
    </select>
  );
}

/**
 * Sync: where the vault stands, its remote and token, and `connect` (this
 * collection becomes a repository on that remote) or `clone…` (the remote
 * as a new collection under its own name, opened). A collection that is a repository with a
 * remote already shows its word and the fields alone. `nudge` is the ntfy
 * server a push is announced over (milestone 54); empty, the timer alone.
 */
function SyncRows() {
  const sync = useApp((s) => s.sync);
  const settings = useApp((s) => s.syncSettings);
  const [busy, setBusy] = useState(false);
  // an iPad's clone is the welcome's `connect`
  const mobile = useApp((s) => s.mobile);
  // a collection that syncs through a storage does not sync by git: the word is the storage's row's
  const stored = useApp((s) => s.storage.on);
  const word = stored ? null : syncWord(sync);
  const fail = (what: string) => (e: unknown) => { notify(`${what} failed: ${e instanceof Error ? e.message : String(e)}`); };
  // the remote and the token as typed, before their fields commit: `connect` and `clone…` are pressable for them, and take them
  const [typed, setTyped] = useState<{ url?: string; token?: string }>({});
  useEffect(() => { setTyped({}); }, [settings]);
  const url = typed.url ?? settings.url;
  const token = typed.token ?? settings.token;
  // `pair a device`: the code is there only while this is open
  const [pairing, setPairing] = useState(false);
  const pairs = sync.on && !stored && settings.url.trim() !== '';
  const doConnect = () => {
    setBusy(true);
    connect(url, token).catch(fail('connect')).finally(() => setBusy(false));
  };
  const doClone = async () => {
    setBusy(true);
    try {
      const dest = await cloneCollection(url, token);
      useApp.setState({ tweaksOpen: false });
      await openVault(dest);
    } catch (e) {
      fail('clone')(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="tw-row">
        <span className="tw-lbl">sync <span className="tw-val">{word ?? 'off'}</span></span>
        {(!sync.on || stored) && (
          <div className="tw-seg">
            <button type="button" disabled={busy || stored || !url.trim()} onClick={doConnect}>connect</button>
            {!mobile && <button type="button" disabled={busy || !url.trim()} onClick={() => void doClone()}>clone…</button>}
          </div>
        )}
        {pairs && (
          <div className="tw-seg">
            <PairButton open={pairing} onToggle={() => setPairing((on) => !on)} />
            {mobile && <RenewButton url={settings.url} />}
          </div>
        )}
      </div>
      {pairs && pairing && <PairCode />}
      <div className="tw-row">
        <span className="tw-lbl">remote</span>
        <TextField value={settings.url} onType={(v) => setTyped((t) => ({ ...t, url: v }))} onCommit={(v) => void setRemote(v, token).catch(fail('remote'))} />
      </div>
      <div className="tw-row">
        <span className="tw-lbl">token</span>
        <TextField value={settings.token} type="password" onType={(v) => setTyped((t) => ({ ...t, token: v }))} onCommit={(v) => void setRemote(url, v).catch(fail('token'))} />
      </div>
      <div className="tw-row">
        <span className="tw-lbl">nudge</span>
        <TextField value={settings.server} onCommit={(server) => setNudgeServer(server)} />
      </div>
    </>
  );
}

/**
 * Storage (milestone 63): where the collection's changes and files are
 * kept for its other devices. The kind, the fields that kind needs,
 * `connect` (this collection syncs through it from now on: an empty
 * storage takes it) or `join…` (what the storage holds as a new
 * collection, opened), and `off`. Dropbox and Google Drive (milestone 64)
 * are signed in to, in the browser, before either. Then what this device keeps of the
 * PDFs and images: every one, or the ones it has opened. The fields are
 * kept with the tweaks, as sync's remote and token are.
 */
function StorageRows() {
  const st = useApp((s) => s.storage);
  const sync = useApp((s) => s.sync);
  const mobile = useApp((s) => s.mobile);
  const [busy, setBusy] = useState(false);
  const [signing, setSigning] = useState(false);
  const fail = (what: string) => (e: unknown) => { notify(`${what} failed: ${e instanceof Error ? e.message : String(e)}`); };
  // the fields as typed, before they commit: `connect` and `join…` are pressable for them, and keep them first
  const [typed, setTyped] = useState<Partial<typeof st>>({});
  useEffect(() => { setTyped({}); }, [st]);
  const ready = storageReady({ ...st, ...typed });
  const keepTyped = () => { if (Object.keys(typed).length) setStorage(typed); };
  const [pairing, setPairing] = useState(false);
  const locked = st.on || busy;
  const doConnect = () => {
    setBusy(true);
    keepTyped();
    connectStorage().catch(fail('storage')).finally(() => setBusy(false));
  };
  const doJoin = async () => {
    setBusy(true);
    try {
      keepTyped();
      const dest = await joinStorage();
      useApp.setState({ tweaksOpen: false });
      await openVault(dest);
    } catch (e) {
      fail('storage')(e);
    } finally {
      setBusy(false);
    }
  };
  const choose = async () => {
    const dir = await pickDirectory({ directory: true, recursive: true, multiple: false });
    if (dir) setStorage({ folder: dir });
  };
  // a second press starts again: the browser may have been closed
  const doSignIn = () => {
    setSigning(true);
    signInStorage().catch(fail('storage')).finally(() => setSigning(false));
  };
  const keep = keepOf(st);
  return (
    <>
      <StorageFields st={st} word={st.on ? (syncWord(sync) ?? 'off') : 'off'} locked={locked} mobile={mobile} signing={signing} set={setStorage} onType={(p) => setTyped((t) => ({ ...t, ...p }))} onChoose={() => void choose()} onSignIn={doSignIn} onSignOut={() => { signOutStorage().catch(fail('storage')); }} />
      <div className="tw-row">
        <div className="tw-seg">
          {st.on
            ? (
              <>
                <button type="button" disabled={busy} onClick={() => { setBusy(true); setPairing(false); storageOff().catch(fail('storage')).finally(() => setBusy(false)); }}>off</button>
                <PairButton open={pairing} onToggle={() => setPairing((on) => !on)} />
              </>
            )
            : (
              <>
                <button type="button" disabled={busy || !ready} onClick={doConnect}>connect</button>
                <button type="button" disabled={busy || !ready} onClick={() => void doJoin()}>join…</button>
              </>
            )}
        </div>
      </div>
      {st.on && pairing && <PairCode />}
      <div className="tw-row">
        <span className="tw-lbl">keep files</span>
        <div className="tw-seg">
          <button type="button" data-active={keep === 'all' ? '1' : '0'} onClick={() => setStorage({ keep: 'all' })}>all</button>
          <button type="button" data-active={keep === 'opened' ? '1' : '0'} onClick={() => setStorage({ keep: 'opened' })}>opened</button>
        </div>
      </div>
    </>
  );
}

/**
 * A book's pages on an iPad: the native page view (the system's scroll and zoom, `PdfSurface.swift`), the default,
 * or the web view's (as before). Kept on this device.
 */
function PagesRow() {
  const [on, setOn] = useState(() => { try { return localStorage.getItem('ilmi.pdf.native') !== '0'; } catch { return true; } });
  const pick = (v: boolean) => {
    try { localStorage.setItem('ilmi.pdf.native', v ? '1' : '0'); } catch { /* none */ }
    setOn(v);
    window.dispatchEvent(new Event('ilmi-pdf-native'));
  };
  return (
    <div className="tw-row">
      <span className="tw-lbl">book pages</span>
      <div className="tw-seg">
        <button type="button" data-active={on ? '0' : '1'} onClick={() => pick(false)}>web</button>
        <button type="button" data-active={on ? '1' : '0'} onClick={() => pick(true)}>native</button>
      </div>
    </div>
  );
}

/**
 * Mirror: a folder kept as the collection is, one way, for other tools to
 * read (`keep.ts`). Off by default; `choose…` asks for a folder and the
 * mirror is a folder of the collection's name inside it.
 */
function MirrorRow() {
  const mirror = useApp((s) => s.mirror);
  const [busy, setBusy] = useState(false);
  const choose = () => {
    const vault = currentVault();
    if (!vault) return;
    setBusy(true);
    chooseMirror(vault).catch((e: unknown) => notify(`mirror failed: ${e instanceof Error ? e.message : String(e)}`)).finally(() => setBusy(false));
  };
  return (
    <div className="tw-row">
      <span className="tw-lbl">mirror <span className="tw-val" title={mirror || undefined}>{mirror ? mirror.slice(mirror.lastIndexOf('/', mirror.lastIndexOf('/') - 1) + 1) : 'off'}</span></span>
      <div className="tw-seg">
        <button type="button" disabled={busy} onClick={choose}>choose…</button>
        {mirror && <button type="button" disabled={busy} onClick={() => { const vault = currentVault(); if (vault) mirrorOff(vault); }}>off</button>}
      </div>
    </div>
  );
}

export function Tweaks() {
  const theme = useApp((s) => s.theme);
  const accent = useApp((s) => s.accent);
  const accentHex = useApp((s) => s.accentHex);
  const density = useApp((s) => s.density);
  const zoom = useApp((s) => s.zoom);
  const reopen = useApp((s) => s.reopen);
  const clipImages = useApp((s) => s.clipImages);
  const remoteImages = useApp((s) => s.remoteImages);
  const queueTitles = useApp((s) => s.queueTitles);
  const bookType = useApp((s) => s.bookType);
  const focusBudget = useApp((s) => s.focusBudget);
  const backlog = useApp((s) => s.backlog);
  const learnNew = useApp((s) => s.learnNew);
  const vocabAuto = useApp((s) => s.vocabAuto);
  const haptics = useApp((s) => s.haptics);
  const canHaptics = useApp((s) => s.canHaptics);
  const vault = useApp((s) => s.vault);
  const minutes = useApp((s) => s.minutes);
  const dayBy = useApp((s) => s.dayBy);
  const items = useApp((s) => s.items);
  const clipDir = useApp((s) => s.clipDir);
  const mobile = useApp((s) => s.mobile);
  // a collection that syncs, by git or through a storage, is one to pair from; one that does not takes a code
  const syncs = useApp((s) => s.sync.on || s.storage.on);
  const close = () => useApp.setState({ tweaksOpen: false });
  const [section, setSection] = useState<Section>(lastSection);
  const [find, setFind] = useState('');
  const findRef = useRef('');
  findRef.current = find;

  useEffect(() => {
    // escape clears a search first, then closes
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); if (findRef.current) setFind(''); else close(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const sections: [Section, ReactNode][] = [
    ['general', <>
      <div className="tw-row">
        <span className="tw-lbl">reopen last collection on launch</span>
        <div className="tw-seg">
          <button type="button" data-active={reopen ? '1' : '0'} onClick={() => useApp.getState().setReopen(true)}>on</button>
          <button type="button" data-active={reopen ? '0' : '1'} onClick={() => useApp.getState().setReopen(false)}>off</button>
        </div>
      </div>
      {canHaptics && (
        <div className="tw-row" data-tw="haptics">
          <span className="tw-lbl">haptics</span>
          <div className="tw-seg">
            <button type="button" data-active={haptics ? '1' : '0'} onClick={() => { useApp.getState().setHaptics(true); hapticTick(); }}>on</button>
            <button type="button" data-active={haptics ? '0' : '1'} onClick={() => useApp.getState().setHaptics(false)}>off</button>
          </div>
        </div>
      )}
    </>],
    ['appearance', <>
      <div className="tw-row">
        <span className="tw-lbl">theme</span>
        <div className="tw-seg">
          {THEMES.map((t) => (
            <button key={t} type="button" data-active={theme === t ? '1' : '0'} onClick={() => useApp.getState().setTheme(t)}>{THEME_LABEL[t]}</button>
          ))}
        </div>
      </div>
      <div className="tw-row">
        <span className="tw-lbl">accent</span>
        <div className="tw-seg wrap">
          {(Object.keys(ACCENTS) as Accent[]).map((a) => (
            <button key={a} type="button" data-active={accent === a && !accentHex ? '1' : '0'} onClick={() => useApp.getState().setAccent(a)}>
              <i className="tw-dot" style={{ background: `oklch(${ACCENTS[a].light} ${ACCENTS[a].c} ${ACCENTS[a].h})` }} />
              {ACCENTS[a].label}
            </button>
          ))}
          {/* any colour: the system's own picker; a preset pressed afterwards puts it away */}
          <label className="tw-own" data-active={accentHex ? '1' : '0'}>
            <i className="tw-dot" style={{ background: accentHex ?? 'conic-gradient(#e5484d, #f5d90a, #46a758, #0090ff, #8e4ec6, #e5484d)' }} />
            your own
            <input type="color" aria-label="your own accent" value={accentHex ?? '#b8860b'} onChange={(e) => useApp.getState().setAccentHex(e.target.value.toLowerCase())} />
          </label>
        </div>
      </div>
      {mobile && <PagesRow />}
      <div className="tw-row">
        <span className="tw-lbl">density <span className="tw-val">{density.toFixed(2)}</span></span>
        <input
          type="range"
          className="tw-slider"
          min={DENSITY_MIN}
          max={DENSITY_MAX}
          step={0.05}
          value={density}
          onChange={(e) => useApp.getState().setDensity(Number(e.target.value))}
        />
      </div>
      <div className="tw-row">
        <span className="tw-lbl">text size <span className="tw-val">{Math.round(zoom * 100)}%</span></span>
        <input
          type="range"
          className="tw-slider"
          min={ZOOM_MIN}
          max={ZOOM_MAX}
          step={ZOOM_STEP}
          value={zoom}
          onChange={(e) => useApp.getState().setZoom(Number(e.target.value))}
          title="⌘= bigger, ⌘− smaller, ⌘0 back to 100%"
        />
      </div>
      <div className="tw-row">
        <span className="tw-lbl" title="how a book in epub goes on: a page at a time, or down one long page">epub pages</span>
        <div className="tw-seg">
          {MOVES.map((m) => <button key={m} type="button" data-active={bookType.move === m ? '1' : '0'} onClick={() => useApp.getState().setBookType({ ...bookType, move: m })}>{m}</button>)}
        </div>
      </div>
      <div className="tw-row">
        <span className="tw-lbl">show titles in queue</span>
        <div className="tw-seg">
          <button type="button" data-active={queueTitles ? '1' : '0'} onClick={() => useApp.getState().setQueueTitles(true)}>on</button>
          <button type="button" data-active={queueTitles ? '0' : '1'} onClick={() => useApp.getState().setQueueTitles(false)}>off</button>
        </div>
      </div>
    </>],
    ['study', <>
      {vault !== null && (
        <div className="tw-row">
          <span className="tw-lbl">a day</span>
          <div className="tw-seg" data-tw="day-by">
            <button type="button" data-active={dayBy === 'time' ? '1' : '0'} onClick={() => setDayBy('time')}>time</button>
            <button type="button" data-active={dayBy === 'items' ? '1' : '0'} onClick={() => setDayBy('items')}>items</button>
          </div>
          {dayBy === 'time' ? <DayField key="time" value={minutes} set={setMinutes} /> : <DayField key="items" value={items} set={setItems} />}
        </div>
      )}
      <div className="tw-row" data-tw="learn-new">
        <span className="tw-lbl" title="the first time a card comes up: shown with its answer to learn, or asked as a test">new cards</span>
        <div className="tw-seg">
          <button type="button" data-active={learnNew ? '1' : '0'} onClick={() => useApp.getState().setLearnNew(true)}>learn</button>
          <button type="button" data-active={learnNew ? '0' : '1'} onClick={() => useApp.getState().setLearnNew(false)}>test</button>
        </div>
      </div>
      <div className="tw-row" data-tw="vocab-auto">
        <span className="tw-lbl" title="a word looked up goes into the vocab deck by itself, or when you press add card">card for every word looked up</span>
        <div className="tw-seg">
          <button type="button" data-active={vocabAuto ? '1' : '0'} onClick={() => useApp.getState().setVocabAuto(true)}>on</button>
          <button type="button" data-active={vocabAuto ? '0' : '1'} onClick={() => useApp.getState().setVocabAuto(false)}>off</button>
        </div>
      </div>
      {vault !== null && <SchedulerRow />}
      <div className="tw-row">
        <span className="tw-lbl">focus stays within the day</span>
        <div className="tw-seg" data-tweak="focus-budget">
          <button type="button" data-active={focusBudget ? '1' : '0'} onClick={() => useApp.getState().setFocusBudget(true)}>on</button>
          <button type="button" data-active={focusBudget ? '0' : '1'} onClick={() => useApp.getState().setFocusBudget(false)}>off</button>
        </div>
      </div>
      <div className="tw-row">
        <span className="tw-lbl">postpone backlog at start of day</span>
        <div className="tw-seg">
          <button type="button" data-active={backlog ? '1' : '0'} onClick={() => useApp.getState().setBacklog(true)}>on</button>
          <button type="button" data-active={backlog ? '0' : '1'} onClick={() => useApp.getState().setBacklog(false)}>off</button>
        </div>
      </div>
    </>],
    ['clipping', <>
      <div className="tw-row">
        <span className="tw-lbl">download images when clipping</span>
        <div className="tw-seg">
          <button type="button" data-active={clipImages ? '1' : '0'} onClick={() => useApp.getState().setClipImages(true)}>on</button>
          <button type="button" data-active={clipImages ? '0' : '1'} onClick={() => useApp.getState().setClipImages(false)}>off</button>
        </div>
      </div>
      <div className="tw-row">
        <span className="tw-lbl">show remote images</span>
        <div className="tw-seg">
          <button type="button" data-active={remoteImages ? '1' : '0'} onClick={() => useApp.getState().setRemoteImages(true)}>on</button>
          <button type="button" data-active={remoteImages ? '0' : '1'} onClick={() => useApp.getState().setRemoteImages(false)}>off</button>
        </div>
      </div>
      {vault !== null && (
        <div className="tw-row">
          <span className="tw-lbl">save clippings to</span>
          <ClipDirPick value={clipDir} />
        </div>
      )}
    </>],
    ...(vault !== null ? [['sync', <>
      {!mobile && <MirrorRow />}
      {!syncs && <PairField />}
      <SyncRows />
      <StorageRows />
    </>] as [Section, ReactNode], ['plugins', <PluginsSection />] as [Section, ReactNode]] : []),
  ];
  const on = sections.some(([k]) => k === section) ? section : 'general';
  const bodyRef = useRef<HTMLDivElement>(null);
  const pick = (k: Section) => { lastSection = k; setSection(k); setFind(''); bodyRef.current?.scrollTo({ top: 0 }); };
  const [none, setNone] = useState(false);
  // a search: every section's rows that say the words (a row's label, its buttons, their tooltips), the rest hidden
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const sec of body.querySelectorAll<HTMLElement>('.st-sec')) {
      const own = words.length > 0 && words.every((w) => (sec.dataset.sec ?? '').includes(w));
      let any = false;
      for (const row of sec.querySelectorAll<HTMLElement>('.tw-row')) {
        const text = `${row.textContent ?? ''} ${[...row.querySelectorAll<HTMLElement>('[title]')].map((x) => x.title).join(' ')}`.toLowerCase();
        const hit = !words.length || own || words.every((w) => text.includes(w));
        row.hidden = !hit;
        if (hit) any = true;
      }
      sec.dataset.found = words.length && (any || own) ? '1' : '0';
      if (any || own) shown++;
    }
    body.dataset.finding = words.length ? '1' : '0';
    setNone(words.length > 0 && shown === 0);
  });

  // a window over the app, as a notes app has it: the sections down its left, the one picked beside them. On a phone
  // every section, one under the other, in the sheet from the foot
  return (
    <>
      <div className="settings-veil" onMouseDown={close} />
      <div className="tweaks tw-rows settings" role="dialog" aria-label="settings">
        <nav className="st-nav">
          <div className="st-title">settings</div>
          <input className="st-find" type="search" placeholder="search" value={find} autoFocus={!mobile} spellCheck={false} onChange={(e) => setFind(e.target.value)} aria-label="search settings" />
          {sections.map(([k]) => (
            <button key={k} type="button" className="st-tab" data-sec={k} data-on={k === on && !find.trim() ? '1' : '0'} onClick={() => pick(k)}>{k}</button>
          ))}
        </nav>
        <div className="st-body" ref={bodyRef}>
          <button type="button" className="tw-x" aria-label="close" onClick={close}><Glyph g="×" /></button>
          {sections.map(([k, rows]) => (
            <section key={k} className="st-sec" data-sec={k} hidden={k !== on}>
              <h2 className="st-h">{k}</h2>
              {rows}
            </section>
          ))}
          {none && <p className="st-none">nothing matches</p>}
        </div>
      </div>
    </>
  );
}
