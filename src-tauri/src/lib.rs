mod anki;
mod cloud;
#[cfg(debug_assertions)]
mod devcloud;
#[cfg(debug_assertions)]
mod devstore;
mod epub;
mod epub_math;
mod epub_text;
#[cfg(debug_assertions)]
mod nudge;
mod oauth;
mod pages;
mod plugin;
mod remote;
mod cache;
mod fit;
mod storage;
mod store;
mod sync;

#[cfg(desktop)]
use tauri::menu::{MenuBuilder, MenuItemBuilder, MenuItemKind, SubmenuBuilder};
use tauri::Emitter;
use tauri::Manager;
use tauri_plugin_fs::FsExt;

// What is the desktop's alone is under `cfg(desktop)` (milestone 55): the
// single-instance plugin, the menu bar with its Paste and Match Style, the
// second window. iOS has one instance, no menu bar, and one window.

/// The ids of the File menu's items, as the renderer receives them on the
/// `menu` event (`src/app/menu.ts` dispatches on them). A recent vault's
/// item is `recent:<path>`.
#[cfg(desktop)]
const MENU_FILE: &str = "file";
#[cfg(desktop)]
const MENU_RECENT: &str = "recent";
#[cfg(desktop)]
const MENU_NEW: &str = "new";
#[cfg(desktop)]
const MENU_OPEN: &str = "open";
#[cfg(desktop)]
const MENU_CLOSE: &str = "close";
#[cfg(desktop)]
const MENU_IMPORT: &str = "import";
/// Edit › Paste and Match Style (⌘⇧V, macOS): the webview's own
/// `pasteAsPlainText:`, whose paste event carries only the clipboard's plain
/// text. Handled here, not in the renderer: a page cannot start a paste.
#[cfg(target_os = "macos")]
const MENU_PASTE_PLAIN: &str = "paste-plain";

/// Widen the fs scope to a folder on disk: one an import reads or an export
/// writes, the repository kept beside a collection (since milestone 59 the
/// collection itself is a database, `store.rs`, and is not reached through
/// the fs plugin). The dialog plugin does this for a picked directory; this
/// covers paths that arrive any other way. The
/// plugin's global scope matches with `require_literal_leading_dot` on unix
/// whatever the config says, so `vault/**` never reaches `.ilmi/`; that
/// directory is granted by name.
#[tauri::command]
fn allow_vault(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let scope = app.fs_scope();
    scope
        .allow_directory(&path, true)
        .map_err(|e| e.to_string())?;
    scope
        .allow_directory(std::path::Path::new(&path).join(".ilmi"), true)
        .map_err(|e| e.to_string())
}

/// A hidden entry (`.ilmi`, `.gitignore`) of a folder the scope already
/// reaches, let in by name: an import reads a vault's dot-entries and an
/// export writes them (`src/app/collections.ts`), and `dir/**` does not
/// match them. Refused when the entry's folder is not in the scope.
#[tauri::command]
fn allow_hidden(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    let hidden = p.file_name().map(|n| n.to_string_lossy().starts_with('.')).unwrap_or(false);
    if !hidden {
        return Ok(());
    }
    let scope = app.fs_scope();
    match p.parent() {
        Some(parent) if scope.is_allowed(parent) => {}
        _ => return Err(format!("{path}: outside what was opened")),
    }
    scope.allow_directory(p, true).map_err(|e| e.to_string())?;
    scope.allow_file(p).map_err(|e| e.to_string())
}

/// A picked or dropped file's place as the system gave it: a path, or (an
/// iPad's and an iPhone's picker) a `file://` address with its name
/// percent-encoded, which no path is ("No such file or directory").
fn local_path(given: &str) -> std::path::PathBuf {
    if given.starts_with("file://") {
        if let Some(p) = tauri::Url::parse(given).ok().and_then(|u| u.to_file_path().ok()) {
            return p;
        }
    }
    std::path::PathBuf::from(given)
}

/// Whether `p` is a copy the system left for the app when a file was opened
/// in it (an iPad's or an iPhone's share sheet, `open in ilmi`): a file
/// directly in `Inbox` under the app's Documents, or in a folder named
/// `…-Inbox` under its temporary files. Nothing else is ever removed by
/// `inbox_forget` and `inbox_sweep`.
fn inbox_copy(p: &std::path::Path, docs: &std::path::Path, tmp: &std::path::Path) -> bool {
    let Some(dir) = p.parent() else { return false };
    if p.file_name().is_none() {
        return false;
    }
    if dir == docs.join("Inbox") {
        return true;
    }
    dir.parent() == Some(tmp) && dir.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.ends_with("-Inbox"))
}

/// The collection has the file: the system's copy of it is removed. True
/// when a copy was removed; false for anything that is not such a copy (a
/// Mac's file opened with ilmi is the person's own and stays).
#[tauri::command]
fn inbox_forget(app: tauri::AppHandle, path: String) -> bool {
    if !cfg!(target_os = "ios") {
        return false;
    }
    let (Ok(docs), Ok(tmp)) = (app.path().document_dir(), app.path().temp_dir()) else { return false };
    let given = local_path(&path);
    // (the system names the copy through `/private/var/…`, the app's folders through `/var/…`: both are made whole)
    let whole = |p: &std::path::Path| p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
    let p = whole(&given);
    inbox_copy(&p, &whole(&docs), &whole(&tmp)) && p.is_file() && std::fs::remove_file(&p).is_ok()
}

/// How long a copy never taken in is kept (a file that needed a choice in
/// the intake, or could not be read), seconds.
const INBOX_KEEP: u64 = 24 * 60 * 60;

/// The copies in the app's `Inbox` older than a day are removed. The count
/// removed.
#[tauri::command]
fn inbox_sweep(app: tauri::AppHandle) -> usize {
    if !cfg!(target_os = "ios") {
        return 0;
    }
    let Ok(docs) = app.path().document_dir() else { return 0 };
    let Ok(dir) = std::fs::read_dir(docs.join("Inbox")) else { return 0 };
    let mut n = 0;
    for e in dir.flatten() {
        let old = e.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).is_some_and(|d| d.as_secs() > INBOX_KEEP);
        if old && e.path().is_file() && std::fs::remove_file(e.path()).is_ok() {
            n += 1;
        }
    }
    n
}

/// A file dropped on the window, read as text. The fs scope covers only the
/// vault; a drop is a gesture on one file, so that file is read here by
/// path and nothing is added to the scope.
#[tauri::command]
fn read_dropped(path: String) -> Result<String, String> {
    std::fs::read_to_string(local_path(&path)).map_err(|e| e.to_string())
}

/// The same for a PDF: its bytes, raw over the IPC, for pdf.js on the
/// renderer side to read its text and for the vault to copy beside the
/// document it becomes.
#[tauri::command]
fn read_dropped_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    std::fs::read(local_path(&path))
        .map(tauri::ipc::Response::new)
        .map_err(|e| e.to_string())
}

/// A dropped or picked Anki package, read as plain data (`anki.rs`); the
/// renderer maps it to deck files. Read by path, as a drop, outside the scope.
#[tauri::command]
fn read_anki_package(path: String) -> Result<anki::AnkiPackage, String> {
    anki::read_package(&local_path(&path))
}

/// What is said of a dropped or picked book in EPUB (`epub.rs`): its title,
/// who wrote it, how long it is, its cover. Read by path, as a drop, outside
/// the scope.
#[tauri::command(async)]
fn epub_about(path: String) -> Result<epub::About, String> {
    epub::about(&local_path(&path))
}

/// A book of the collection, read once and held while it is read (milestone 99).
fn epub_book(app: &tauri::AppHandle, root: &str, hash: &str) -> Result<std::sync::Arc<epub::Book>, String> {
    app.state::<epub::Books>().get(hash, || epub_file(app, root, hash))
}

fn epub_file(app: &tauri::AppHandle, root: &str, hash: &str) -> Result<std::path::PathBuf, String> {
    app.state::<store::Stores>().blob_file(&collection_dir(app, root)?, hash)?.ok_or_else(|| format!("{hash}: not here"))
}

/// A book's contents, and the parts it is laid out in.
#[tauri::command(async)]
fn epub_open(app: tauri::AppHandle, root: String, hash: String) -> Result<epub::Outline, String> {
    Ok(epub_book(&app, &root, &hash)?.outline.clone())
}

/// The paragraphs of its part `part`, from 0.
#[tauri::command(async)]
fn epub_part(app: tauri::AppHandle, root: String, hash: String, part: usize) -> Result<Vec<epub_text::Block>, String> {
    epub_book(&app, &root, &hash)?.part(part).map(<[_]>::to_vec).ok_or_else(|| format!("no part {part}"))
}

/// Where some words are in it (milestone 100), the first `most` told.
#[tauri::command(async)]
fn epub_find(app: tauri::AppHandle, root: String, hash: String, words: String, most: usize) -> Result<epub::Hits, String> {
    Ok(epub_book(&app, &root, &hash)?.find(&words, most))
}

/// A picture of its, by its name in the file.
#[tauri::command(async)]
fn epub_picture(app: tauri::AppHandle, root: String, hash: String, name: String) -> Result<tauri::ipc::Response, String> {
    epub::picture(&epub_file(&app, &root, &hash)?, &name).map(tauri::ipc::Response::new)
}

/// A dropped or picked plugin package (`plugin.rs`): the files of a `.zip`
/// as text, for the renderer to check and land under `.ilmi/plugins/<id>/`.
/// Read by path, as a drop, outside the scope.
#[tauri::command]
fn read_plugin_zip(path: String) -> Result<plugin::PluginZip, String> {
    plugin::read_zip(&local_path(&path))
}

/// FSRS-7's weights fitted to a collection's reviews, each card's as `[{ t, g }]` (seconds, grade): `fit.rs`.
/// Off the main thread: a fit of some thousands of reviews takes seconds.
#[tauri::command(async)]
fn fsrs_fit(cards: Vec<Vec<fit::FitReview>>) -> Result<fit::Fit, String> {
    fit::fit(&cards)
}

fn plugin_cache_at(app: &tauri::AppHandle, collection: Option<&str>, plugin: &str, key: &str) -> Result<std::path::PathBuf, String> {
    cache::cache_path(&app.path().app_data_dir().map_err(|e| e.to_string())?, collection, plugin, key)
}

/// What a plugin kept on this device under `key` for a collection, or with none named for the device (`cache.rs`); nothing when it kept nothing.
#[tauri::command(async)]
fn plugin_cache_get(app: tauri::AppHandle, collection: Option<String>, plugin: String, key: String) -> Result<tauri::ipc::Response, String> {
    // one byte before what was kept says that something was: an empty body is a key never written
    let held = cache::cache_get(&plugin_cache_at(&app, collection.as_deref(), &plugin, &key)?)?;
    Ok(tauri::ipc::Response::new(match held {
        Some(bytes) => [&[1u8][..], &bytes].concat(),
        None => Vec::new(),
    }))
}

/// A plugin's bytes kept, raw as the request's body; whose and where in the headers, percent-encoded.
#[tauri::command]
async fn plugin_cache_put(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("a cache entry is sent as bytes".to_string());
    };
    let head = |name: &str| -> Result<String, String> {
        let v = request.headers().get(name).and_then(|v| v.to_str().ok()).ok_or_else(|| format!("no {name} named"))?;
        Ok(percent_encoding::percent_decode_str(v).decode_utf8().map_err(|e| e.to_string())?.into_owned())
    };
    // no collection in the headers: the device's own
    let collection = if request.headers().contains_key("collection") { Some(head("collection")?) } else { None };
    cache::cache_put(&plugin_cache_at(&app, collection.as_deref(), &head("plugin")?, &head("key")?)?, bytes)
}

#[tauri::command(async)]
fn plugin_cache_remove(app: tauri::AppHandle, collection: Option<String>, plugin: String, key: String) -> Result<(), String> {
    cache::cache_remove(&plugin_cache_at(&app, collection.as_deref(), &plugin, &key)?)
}

/// Where the app runs, for the renderer: `mobile` (iOS: the welcome is
/// `connect` and the collections, the layout one pane) and the app's
/// Documents there, which the Files app shows. On the
/// desktop both are off; a dev build takes `ILMI_MOBILE=1` and
/// `ILMI_DOCUMENTS=/path` to draw the iPad's side in the Mac's window.
#[derive(serde::Serialize)]
struct Platform {
    mobile: bool,
    documents: Option<String>,
}

#[tauri::command]
fn platform(app: tauri::AppHandle) -> Platform {
    let documents = documents_dir(&app).map(|p| p.to_string_lossy().into_owned());
    Platform { mobile: documents.is_some(), documents }
}

/// The app's Documents on iOS (the Files app shows it; a dev run's
/// `smoke.json` is read from it); `None` on the desktop (but for the dev
/// override). The collections themselves are under the app's data directory.
fn documents_dir(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    #[cfg(mobile)]
    {
        app.path().document_dir().ok()
    }
    #[cfg(desktop)]
    {
        let _ = app;
        if cfg!(debug_assertions) && std::env::var("ILMI_MOBILE").map(|v| !v.is_empty()).unwrap_or(false) {
            std::env::var("ILMI_DOCUMENTS").ok().filter(|s| !s.is_empty()).map(std::path::PathBuf::from)
        } else {
            None
        }
    }
}

/// Dev only: an environment variable of the dev process, for
/// `ILMI_VAULT=/path npm run tauri dev` (open that vault at launch) and
/// `ILMI_SMOKE=…` (run a smoke script). An app on iOS has no environment
/// to set, so there the same names are read from `smoke.json` in its
/// Documents (`smoke_json`). Always `None` in release.
#[tauri::command]
fn dev_env(app: tauri::AppHandle, name: String) -> Option<String> {
    if cfg!(debug_assertions) && name.starts_with("ILMI_") {
        std::env::var(&name)
            .ok()
            .filter(|s| !s.is_empty())
            .or_else(|| documents_dir(&app).and_then(|dir| smoke_json(&dir, &name)))
    } else {
        None
    }
}

/// Dev only, macOS: the memory of this window's web content process, in
/// bytes, for `ILMI_SMOKE=size` (the page cannot weigh itself in WebKit):
/// what it holds now, and the most it has held. The process is the
/// `com.apple.WebKit.WebContent` whose responsible process is this one (or
/// the terminal this one answers to, for a `tauri dev` run), started after
/// it; of several (two windows), the most any of them holds and has held,
/// not the largest's own peak, which changes process between two readings
/// (what `storage` over s3 tripped on in 69, and in 64 until this). What is read is the physical
/// footprint, the figure Activity Monitor shows. With `collect`, WebKit is
/// first told memory is low (`org.WebKit.lowMemory`, the notification its
/// own tests post: every WebKit process of the session drops its caches
/// and collects garbage), so the figure is what the page holds and not
/// what it has yet to let go. `None` when no such process is found, on
/// other systems, and in release.
#[tauri::command(async)]
fn dev_web_memory(collect: bool) -> Option<(u64, u64)> {
    let got = dev_web_processes(collect);
    let now = got.iter().map(|p| p.1).max()?;
    Some((now, got.iter().map(|p| p.2).max()?))
}

/// Dev only, macOS: each of this app's web content processes: its pid, what it holds now, the most it has held.
#[tauri::command(async)]
fn dev_web_processes(collect: bool) -> Vec<(i32, u64, u64)> {
    #[cfg(all(debug_assertions, target_os = "macos"))]
    {
        use std::os::raw::{c_char, c_int, c_void};
        extern "C" {
            fn proc_listallpids(buffer: *mut c_void, buffersize: c_int) -> c_int;
            fn proc_name(pid: c_int, buffer: *mut c_void, buffersize: u32) -> c_int;
            fn proc_pid_rusage(pid: c_int, flavor: c_int, buffer: *mut c_void) -> c_int;
            fn responsibility_get_pid_responsible_for_pid(pid: c_int) -> c_int;
            fn notify_post(name: *const c_char) -> u32;
        }
        if collect {
            unsafe { notify_post(c"org.WebKit.lowMemory".as_ptr()) };
            std::thread::sleep(std::time::Duration::from_secs(6));
        }
        // rusage_info_v4: a 16-byte uuid, then 64-bit counters; the footprint is the eighth, the start time the
        // ninth, the footprint's lifetime peak the twenty-ninth
        const RUSAGE_INFO_V4: c_int = 4;
        let usage = |pid: c_int| -> Option<[u64; 48]> {
            let mut buf = [0u64; 48];
            (unsafe { proc_pid_rusage(pid, RUSAGE_INFO_V4, buf.as_mut_ptr().cast()) } == 0).then_some(buf)
        };
        let me = std::process::id() as c_int;
        let mine = [me, unsafe { responsibility_get_pid_responsible_for_pid(me) }];
        let Some(started) = usage(me).map(|u| u[10]) else { return Vec::new() };
        let mut pids = vec![0 as c_int; 8192];
        let n = unsafe { proc_listallpids(pids.as_mut_ptr().cast(), (pids.len() * std::mem::size_of::<c_int>()) as c_int) };
        let mut out = Vec::new();
        for &pid in pids.iter().take(n.max(0) as usize) {
            let mut name = [0u8; 256];
            let len = unsafe { proc_name(pid, name.as_mut_ptr().cast(), name.len() as u32) };
            if len <= 0 || !String::from_utf8_lossy(&name[..len as usize]).starts_with("com.apple.WebKit.WebContent") {
                continue;
            }
            if !mine.contains(&unsafe { responsibility_get_pid_responsible_for_pid(pid) }) {
                continue;
            }
            // one started before this app is another app's
            if let Some(u) = usage(pid).filter(|u| u[10] >= started) {
                out.push((pid, u[9], u[30]));
            }
        }
        out.sort();
        out
    }
    #[cfg(not(all(debug_assertions, target_os = "macos")))]
    {
        let _ = collect;
        Vec::new()
    }
}

/// `ILMI_<NAME>` as `Documents/smoke.json` gives it: `{"mode": "tour",
/// "vault": "double-major"}` is `ILMI_SMOKE=tour` over the vault of that
/// name in Documents (a path that is not absolute is taken from there); any
/// other key is the variable of its name in capitals (`"remote"` is
/// `ILMI_REMOTE`). A file that is missing or not an object gives nothing.
fn smoke_json(documents: &std::path::Path, name: &str) -> Option<String> {
    let text = std::fs::read_to_string(documents.join("smoke.json")).ok()?;
    let json: serde_json::Value = serde_json::from_str(&text).ok()?;
    let key = match name {
        "ILMI_SMOKE" => "mode".to_string(),
        other => other.strip_prefix("ILMI_")?.to_lowercase(),
    };
    let value = match json.get(&key)? {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::Bool(true) => "1".to_string(),
        _ => return None,
    };
    if value.is_empty() {
        return None;
    }
    if key == "vault" && !std::path::Path::new(&value).is_absolute() {
        return Some(documents.join(&value).to_string_lossy().into_owned());
    }
    Some(value)
}

/// Dev only: the loopback ntfy-shaped server the nudge smoke publishes
/// and listens over (`nudge.rs`); its address. An error in release.
#[tauri::command]
fn dev_nudge_serve() -> Result<String, String> {
    #[cfg(debug_assertions)]
    {
        nudge::serve()
    }
    #[cfg(not(debug_assertions))]
    {
        Err("dev only".to_string())
    }
}

/// Dev only: every stream on that server closed, as a lost connection would; how many there were.
#[tauri::command]
fn dev_nudge_drop() -> Result<usize, String> {
    #[cfg(debug_assertions)]
    {
        Ok(nudge::drop_all())
    }
    #[cfg(not(debug_assertions))]
    {
        Err("dev only".to_string())
    }
}

/// Dev only: how many streams are open on `topic`.
#[tauri::command]
fn dev_nudge_listeners(topic: String) -> Result<usize, String> {
    #[cfg(debug_assertions)]
    {
        Ok(nudge::listeners(&topic))
    }
    #[cfg(not(debug_assertions))]
    {
        let _ = topic;
        Err("dev only".to_string())
    }
}

// ── the store (milestone 59) ─────────────────────────────────────
//
// A collection is a folder under the app's data directory holding one
// SQLite file and its blobs (`store.rs`). The renderer names a collection
// by that folder, and nothing outside `collections/` can be named. The
// commands run off the main thread; the stores sit behind one lock.

/// `collections/` under the app's data directory, made on first use.
fn collections_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("collections");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn collection_dir(app: &tauri::AppHandle, root: &str) -> Result<std::path::PathBuf, String> {
    store::dir_in(&collections_dir(app)?, root)
}

/// Where the collections live, and the ones there, by name.
#[derive(serde::Serialize)]
struct Collections {
    home: String,
    names: Vec<String>,
}

#[tauri::command(async)]
fn store_list(app: tauri::AppHandle) -> Result<Collections, String> {
    let home = collections_dir(&app)?;
    Ok(Collections { names: store::list(&home)?, home: home.to_string_lossy().into_owned() })
}

/// A new, empty collection called `name`; its folder. `already there` when the name is taken.
#[tauri::command(async)]
fn store_create(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, name: String) -> Result<String, String> {
    let clean = store::clean_name(&name).ok_or_else(|| "not a name".to_string())?;
    let dir = collections_dir(&app)?.join(clean);
    if dir.exists() {
        return Err("already there".to_string());
    }
    stores.create(&dir)?;
    Ok(dir.to_string_lossy().into_owned())
}

/// A collection closed and deleted with everything in it: an import that failed half way, a dev run's last copy.
#[tauri::command(async)]
fn store_delete(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String) -> Result<(), String> {
    stores.delete(&collection_dir(&app, &root)?)
}

/// Whether a window has the collection in `dir` open. A window's title is
/// `<name> · ilmi` while it has one (`setWindowTitle` in `src/app/vault.ts`),
/// and that is what is read: no window reports what it holds. On iOS there
/// is one window, and it is on the welcome when it asks.
fn held_by_a_window(app: &tauri::AppHandle, dir: &std::path::Path) -> bool {
    #[cfg(desktop)]
    {
        let Some(name) = dir.file_name().and_then(|n| n.to_str()) else { return false };
        let title = format!("{name} · ilmi");
        app.webview_windows().values().any(|w| w.title().map(|t| t == title).unwrap_or(false))
    }
    #[cfg(mobile)]
    {
        let _ = (app, dir);
        false
    }
}

/// Whether the collection is open in a window: the welcome's `rename…` and `delete…` are refused while it is.
#[tauri::command(async)]
fn store_held(app: tauri::AppHandle, root: String) -> Result<bool, String> {
    Ok(held_by_a_window(&app, &collection_dir(&app, &root)?))
}

/// The collection renamed: its folder moved under `name`; the new folder.
/// `not a name`, `already there`, or `close it first` while a window has it open.
#[tauri::command(async)]
fn store_rename(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, name: String) -> Result<String, String> {
    let dir = collection_dir(&app, &root)?;
    let clean = store::clean_name(&name).ok_or_else(|| "not a name".to_string())?;
    if held_by_a_window(&app, &dir) {
        return Err("close it first".to_string());
    }
    let to = collections_dir(&app)?.join(clean);
    stores.rename(&dir, &to)?;
    Ok(to.to_string_lossy().into_owned())
}

/// How many cards and documents the collection holds, read from its tables.
#[tauri::command(async)]
fn store_counts(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String) -> Result<store::Counts, String> {
    stores.counts(&collection_dir(&app, &root)?)
}

#[tauri::command(async)]
fn store_rows(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String) -> Result<Vec<store::Row>, String> {
    stores.rows(&collection_dir(&app, &root)?)
}

#[tauri::command(async)]
fn store_text(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, id: String) -> Result<String, String> {
    stores.text(&collection_dir(&app, &root)?, &id)
}

#[tauri::command(async)]
fn store_put(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, at: store::Place, content: Option<store::Content>, lift: Option<store::Lift>) -> Result<store::Row, String> {
    stores.put(&collection_dir(&app, &root)?, &at, content.as_ref(), lift.as_ref())
}

#[tauri::command(async)]
fn store_version(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String) -> Result<i64, String> {
    stores.version(&collection_dir(&app, &root)?)
}

#[tauri::command(async)]
fn store_set_version(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, version: i64) -> Result<(), String> {
    stores.set_version(&collection_dir(&app, &root)?, version)
}

#[tauri::command(async)]
fn store_doc(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, id: String) -> Result<store::DocContent, String> {
    stores.doc(&collection_dir(&app, &root)?, &id)
}

#[tauri::command(async)]
fn store_places(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, set: Vec<(String, f64)>) -> Result<(), String> {
    stores.places(&collection_dir(&app, &root)?, &set)
}

/// A page of the index, as the JSON it is stored as: the response is that text, read once by the renderer.
#[tauri::command(async)]
fn store_digests(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, after: Option<String>, limit: i64) -> Result<tauri::ipc::Response, String> {
    stores.digests(&collection_dir(&app, &root)?, after.as_deref(), limit).map(tauri::ipc::Response::new)
}

#[tauri::command(async)]
fn store_search(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, phrase: String, words: Vec<String>, limit: i64) -> Result<Vec<store::SearchHit>, String> {
    stores.search(&collection_dir(&app, &root)?, &phrase, &words, limit)
}

#[tauri::command(async)]
fn store_search_state(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String) -> Result<store::SearchState, String> {
    stores.search_state(&collection_dir(&app, &root)?)
}

#[tauri::command(async)]
fn store_search_walk(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, after: Option<String>, limit: i64) -> Result<Vec<(String, String)>, String> {
    stores.search_walk(&collection_dir(&app, &root)?, after.as_deref(), limit)
}

#[tauri::command(async)]
fn store_review_files(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String) -> Result<Vec<(String, i64)>, String> {
    stores.review_files(&collection_dir(&app, &root)?)
}

#[tauri::command(async)]
fn store_reviews(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, file: Option<String>) -> Result<Vec<String>, String> {
    stores.reviews(&collection_dir(&app, &root)?, file.as_deref())
}

#[tauri::command(async)]
fn store_reviews_put(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, file: String, rows: Vec<store::ReviewRow>, replace: bool) -> Result<(), String> {
    stores.reviews_put(&collection_dir(&app, &root)?, &file, &rows, replace)
}

#[tauri::command(async)]
fn store_same(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String) -> Result<Vec<String>, String> {
    stores.same(&collection_dir(&app, &root)?)
}

#[tauri::command(async)]
fn store_same_put(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, pairs: Vec<String>) -> Result<(), String> {
    stores.same_put(&collection_dir(&app, &root)?, &pairs)
}

#[tauri::command(async)]
fn store_originals(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String) -> Result<Vec<(String, store::Original)>, String> {
    stores.originals(&collection_dir(&app, &root)?)
}

#[tauri::command(async)]
fn store_original_put(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, key: String, original: Option<store::Original>) -> Result<(), String> {
    stores.original_put(&collection_dir(&app, &root)?, &key, original.as_ref())
}

/// Several writes as one transaction (milestone 61): a row with the engine's record of it, a merge whole.
#[tauri::command(async)]
fn store_batch(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, ops: Vec<store::Op>) -> Result<Vec<store::Row>, String> {
    stores.batch(&collection_dir(&app, &root)?, &ops)
}

#[tauri::command(async)]
fn store_meta(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String) -> Result<Vec<(String, String)>, String> {
    stores.meta(&collection_dir(&app, &root)?)
}

#[tauri::command(async)]
fn store_regs(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, keys: Vec<String>) -> Result<Vec<store::Reg>, String> {
    stores.regs(&collection_dir(&app, &root)?, &keys)
}

#[tauri::command(async)]
fn store_regs_under(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, prefixes: Vec<String>) -> Result<Vec<store::Reg>, String> {
    stores.regs_under(&collection_dir(&app, &root)?, &prefixes)
}

#[tauri::command(async)]
fn store_crdt(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, doc: String) -> Result<Option<String>, String> {
    stores.crdt(&collection_dir(&app, &root)?, &doc)
}

#[tauri::command(async)]
fn store_outbox(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, after: i64, bytes: i64) -> Result<Vec<(i64, String)>, String> {
    stores.outbox(&collection_dir(&app, &root)?, after, bytes)
}

#[tauri::command(async)]
fn store_outbox_count(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String) -> Result<i64, String> {
    stores.outbox_count(&collection_dir(&app, &root)?)
}

#[tauri::command(async)]
fn store_blob_has(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, hash: String) -> Result<bool, String> {
    stores.blob_has(&collection_dir(&app, &root)?, &hash)
}

#[tauri::command(async)]
fn store_remove(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, ids: Vec<String>) -> Result<(), String> {
    stores.remove(&collection_dir(&app, &root)?, &ids)
}

/// A blob's bytes, raw as the request's body; its collection in the `root` header, percent-encoded (a header is ASCII).
#[tauri::command]
async fn store_blob_put(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, request: tauri::ipc::Request<'_>) -> Result<store::BlobInfo, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("a blob is sent as bytes".to_string());
    };
    let header = request.headers().get("root").and_then(|v| v.to_str().ok()).ok_or_else(|| "no collection named".to_string())?;
    let root = percent_encoding::percent_decode_str(header).decode_utf8().map_err(|e| e.to_string())?;
    stores.blob_put(&collection_dir(&app, &root)?, bytes)
}

#[tauri::command(async)]
fn store_blob_get(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, hash: String) -> Result<tauri::ipc::Response, String> {
    stores.blob_get(&collection_dir(&app, &root)?, &hash).map(tauri::ipc::Response::new)
}

/// A page of ink's strokes (milestone 58), in the order they were drawn.
#[tauri::command(async)]
fn store_ink(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, page: String) -> Result<Vec<store::InkStroke>, String> {
    stores.ink(&collection_dir(&app, &root)?, &page)
}

/// A page of ink as a file, made from its strokes: `drawing` (what PencilKit opens) or `picture` (a PNG).
#[tauri::command(async)]
fn store_ink_file(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, page: String, what: String) -> Result<tauri::ipc::Response, String> {
    stores.ink_file(&collection_dir(&app, &root)?, &page, &what).map(tauri::ipc::Response::new)
}

/// The pages that hold strokes and whose name starts with `prefix` (milestone 67: a book's pages, `p.<hash>.<n>`).
#[tauri::command(async)]
fn store_ink_pages(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, prefix: String) -> Result<Vec<String>, String> {
    stores.ink_pages(&collection_dir(&app, &root)?, &prefix)
}

/// The writing on a book's page, made from its strokes: `drawing` (what the canvas opens) or `picture` (a PNG of the whole page, `w` by `h` points, on nothing, `scale` pixels to the point: 2 when not said, never more than 6).
#[tauri::command(async)]
fn store_ink_page(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, page: String, what: String, w: f64, h: f64, scale: Option<f64>) -> Result<tauri::ipc::Response, String> {
    stores.ink_page(&collection_dir(&app, &root)?, &page, &what, w, h, scale.unwrap_or(2.0)).map(tauri::ipc::Response::new)
}

/// Dev only: a made-up drawing (base64), `lines` lines of `per` strokes from `seed`, as PencilKit writes one. A Mac has no canvas, and a check there writes on a page with this.
#[tauri::command(async)]
fn dev_ink_sample(lines: u32, per: u32, seed: u32) -> Result<String, String> {
    if !cfg!(debug_assertions) {
        return Err("a dev build's only".to_string());
    }
    use base64::Engine as _;
    Ok(base64::engine::general_purpose::STANDARD.encode(tauri_plugin_ink::sample(lines, per, seed)?))
}

/// A PencilKit drawing (base64) as its strokes, each with the name it keeps across saves.
#[tauri::command(async)]
fn ink_split(drawing: String) -> Result<Vec<store::InkStroke>, String> {
    use base64::Engine as _;
    let b64 = base64::engine::general_purpose::STANDARD;
    let bytes = b64.decode(drawing).map_err(|e| e.to_string())?;
    Ok(tauri_plugin_ink::split(&bytes)?.into_iter().map(|s| store::InkStroke { stroke: s.key, at: s.at, data: b64.encode(s.data) }).collect())
}

/// What a drawing's strokes cover, in its own points (milestone 69): where a picture cut to them lies.
#[tauri::command]
fn ink_bounds(drawing: String) -> Result<Option<[f64; 4]>, String> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD.decode(drawing).map_err(|e| e.to_string())?;
    tauri_plugin_ink::bounds(&bytes)
}

/// Where the sheets lie now, in each scroller's content: the canvases over the web view follow.
#[tauri::command]
async fn ink_scene(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, scene: serde_json::Value) -> Result<serde_json::Value, String> {
    ink.scene(scene).await
}

/// What a sheet holds, from the store.
#[tauri::command]
async fn ink_fill(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, sheet: String, drawing: Option<String>, show: Option<bool>, names: Option<Vec<String>>) -> Result<serde_json::Value, String> {
    ink.fill(&sheet, drawing.as_deref(), show.unwrap_or(false), names).await
}

/// A sheet's drawing, when it has changed.
#[tauri::command]
async fn ink_take(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, sheet: String) -> Result<tauri_plugin_ink::Taken, String> {
    ink.take(&sheet).await
}

/// Strokes (each as the store keeps it, base64) as the page draws them itself (milestone 89): a JSON list, a stroke
/// each, its name and its outline as an SVG path.
#[tauri::command(async)]
fn ink_shapes(strokes: Vec<String>) -> Result<String, String> {
    use base64::Engine as _;
    let b64 = base64::engine::general_purpose::STANDARD;
    let bytes = strokes.iter().map(|s| b64.decode(s).map_err(|e| e.to_string())).collect::<Result<Vec<_>, _>>()?;
    tauri_plugin_ink::shapes(&bytes.iter().map(|b| b.as_slice()).collect::<Vec<_>>())
}

/// The page has drawn what a sheet said it holds, up to its telling `seq` (89).
#[tauri::command]
async fn ink_shown(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, sheet: String, seq: u64) -> Result<(), String> {
    ink.shown(&sheet, seq).await
}

/// The outlines of those of a sheet's strokes the page names: one it was told of and has not (89).
#[tauri::command]
async fn ink_outlines(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, sheet: String, names: Vec<String>) -> Result<serde_json::Value, String> {
    ink.outlines(&sheet, names).await
}

/// A sheet's canvas hidden: the page is showing its picture.
#[tauri::command]
async fn ink_rest(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, sheet: String) -> Result<(), String> {
    ink.rest(&sheet).await
}

/// The tool the page's bar holds (milestone 82): `{ kind: pen | highlighter | eraser | select, color: #rrggbb, width }`. Every canvas takes it; `seq` numbers the tellings, and one numbered under the last taken is let go (two sent in one turn may arrive either way round).
#[tauri::command]
async fn ink_tool(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, tool: serde_json::Value, seq: Option<u64>) -> Result<(), String> {
    ink.tool(tool, seq).await
}

/// The last thing done on any sheet taken back: `{ undo, redo }`, what is possible after.
#[tauri::command]
async fn ink_undo(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>) -> Result<serde_json::Value, String> {
    ink.undo().await
}

/// And put back.
#[tauri::command]
async fn ink_redo(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>) -> Result<serde_json::Value, String> {
    ink.redo().await
}

/// A book has the whole screen: a device's clock and home bar stand aside.
#[tauri::command]
async fn full_screen(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, on: bool) -> Result<(), String> {
    ink.full(on).await
}

/// Words looked up in the system's panel, over the page (a device's).
#[tauri::command]
async fn look_up(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, text: String) -> Result<(), String> {
    ink.look_up(text).await
}

/// The page's own actions in the system's menu over its selection: `{ held }`, whether that menu has them (iOS 16 on).
#[tauri::command]
async fn selection_menu(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, acts: serde_json::Value, typed: bool) -> Result<serde_json::Value, String> {
    ink.selection_menu(acts, typed).await
}

/// `draw with finger`: on, a finger writes as the Pencil does and two scroll.
#[tauri::command]
async fn ink_finger(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, on: bool) -> Result<(), String> {
    ink.finger(on).await
}

/// The system's colour wheel from `at` on the page: `{ color }` when it closes, null when none was chosen.
#[tauri::command]
async fn ink_color(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, color: String, at: serde_json::Value) -> Result<serde_json::Value, String> {
    ink.color(&color, at).await
}

/// A dev run's: with the colour wheel up, as if `color` were chosen and the wheel closed.
#[tauri::command]
async fn dev_ink_wheel(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, color: String) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Err("a dev run's".to_string());
    }
    ink.wheel(&color).await
}

/// The page is sending what was written as the app leaves the screen (`on`), or is done: on iOS the app is
/// kept awake for it in the background as long as the system allows; elsewhere nothing needs doing. What it
/// says: on iOS whether it is held and the seconds left (-1 in front), elsewhere null.
#[tauri::command]
async fn app_hold(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, on: bool) -> Result<serde_json::Value, String> {
    if cfg!(target_os = "ios") {
        ink.hold(on).await
    } else {
        let _ = (ink, on);
        Ok(serde_json::Value::Null)
    }
}

/// A tap under the finger for what a session does (milestone 83; `src/app/haptics.ts`): on iOS the ink plugin's
/// `haptic` makes it and says whether the device can (`{ can }`); elsewhere there is nothing to tap and it says
/// null. `kind` is a name from a short list, and one not on it makes nothing.
#[tauri::command]
async fn app_haptic(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, kind: String) -> Result<serde_json::Value, String> {
    if cfg!(target_os = "ios") {
        ink.haptic(&kind).await
    } else {
        let _ = (ink, kind);
        Ok(serde_json::Value::Null)
    }
}

/// The phone as a remote (milestone 90, `remote.rs`): the server started with the remote's page, its address back.
#[tauri::command]
fn remote_start(app: tauri::AppHandle, page: String) -> Result<serde_json::Value, String> {
    remote::start(app, page)
}

/// The remote's server stopped: every phone let go.
#[tauri::command]
fn remote_stop() {
    remote::stop();
}

/// What the phones show now, as JSON.
#[tauri::command]
fn remote_state(state: String) {
    remote::set_state(state);
}

/// How many phones are connected.
#[tauri::command]
fn remote_clients() -> usize {
    remote::clients()
}

/// A dev run's: a finger stands in for the Pencil, which no simulator has.
#[tauri::command]
async fn dev_ink_pen(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, on: bool, once: Option<bool>, keep: Option<bool>) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Err("a dev run's".to_string());
    }
    ink.pen(on, once.unwrap_or(false), keep).await
}

/// A dev run's: a sheet's canvas emptied as an eraser would.
#[tauri::command]
async fn dev_ink_wipe(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, sheet: String) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Err("a dev run's".to_string());
    }
    ink.wipe(&sheet).await
}

/// What this device's PencilKit can do (milestone 85): `{ inks: { name: [least, most] }, squeeze }`.
#[tauri::command]
async fn ink_caps(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>) -> Result<serde_json::Value, String> {
    ink.caps().await
}

/// A written notebook's pages as one surface of the system's own, over the web view where the page says (87); `{ id }` alone takes it away.
#[tauri::command]
async fn ink_surface(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, surface: serde_json::Value) -> Result<(), String> {
    ink.surface(surface).await
}

/// A surface asked to go to a place (`go`) or a zoom (`zoom`); `settle` answers once every picture on it is made (a dev run's).
#[tauri::command]
async fn ink_surface_do(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, ask: serde_json::Value) -> Result<serde_json::Value, String> {
    ink.surface_do(ask).await
}

/// Two fingers pinch the pages of `host`: `{ host, k, dx, dy }`, its sheets shown at `k * p + (dx, dy)` until the page lays them out anew; no `k` puts them back.
#[tauri::command]
async fn ink_pinch(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, pinch: serde_json::Value) -> Result<(), String> {
    ink.pinch(pinch).await
}

/// A book's pages as a native surface over the page's area (an iPad's, with the setting on): the page names the PDF by its
/// collection and hash, and the surface is given its file. A spec with no `x` lets it go.
#[tauri::command]
async fn ink_pdf(app: tauri::AppHandle, ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, mut spec: serde_json::Value) -> Result<serde_json::Value, String> {
    if spec.get("x").is_some_and(|v| !v.is_null()) {
        let root = spec.get("root").and_then(|v| v.as_str()).unwrap_or_default().to_string();
        let hash = spec.get("hash").and_then(|v| v.as_str()).unwrap_or_default().to_string();
        let ask = pages::parse(&format!("/{hash}/1"), &format!("root={}&w=1", percent_encoding::utf8_percent_encode(&root, percent_encoding::NON_ALPHANUMERIC)))?;
        let path = page_file(&app, &ask)?;
        spec["path"] = serde_json::Value::String(path.to_string_lossy().into_owned());
    }
    ink.pdf_surface(spec).await
}

/// A book's surface asked something (`go`, `zoom`, `state`; `mark`, `stats`, `scroll` for the checks).
#[tauri::command]
async fn ink_pdf_do(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, ask: serde_json::Value) -> Result<serde_json::Value, String> {
    ink.pdf_surface_do(ask).await
}

/// (dev) The prototype native reader over the page's area (phase 1 of the native page view): only in a debug build.
#[tauri::command]
async fn ink_reader(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, args: serde_json::Value) -> Result<serde_json::Value, String> {
    if !cfg!(debug_assertions) {
        return Err("the native reader is a dev prototype".into());
    }
    ink.reader(args).await
}

/// What the lasso holds: `cut`, `copy`, `duplicate`, `delete`, or `color` with a colour. `{ selected, clip }` after.
#[tauri::command]
async fn ink_selection(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, op: String, color: Option<String>) -> Result<serde_json::Value, String> {
    ink.selection(&op, color.as_deref()).await
}

/// What was cut or copied, put down on a sheet with its middle at `x`, `y` of its host's content.
#[tauri::command]
async fn ink_paste(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, sheet: String, x: f64, y: f64) -> Result<serde_json::Value, String> {
    ink.paste(&sheet, x, y).await
}

/// One page of what `pages_pdf` writes: its size in points, the paper a notebook's sheet is (`blank`, `ruled`,
/// `grid`, `dotted`), or the page of a PDF it is (`source`, counted from 1), and the page of ink on it.
#[derive(serde::Deserialize)]
struct PdfPage {
    w: f64,
    h: f64,
    paper: Option<String>,
    source: Option<u32>,
    ink: Option<String>,
    /// A notebook's page setup, in points, where it says them; `at` where a pageless notebook's piece begins on its
    /// long sheet; `above` the page of ink on the sheet before it, which may run on over this one.
    rule: Option<f64>,
    left: Option<f64>,
    right: Option<f64>,
    top: Option<f64>,
    bottom: Option<f64>,
    /// Where a line is drawn down the sheet, each from the left edge, and its colour where one was chosen (88).
    lines: Option<Vec<f64>>,
    margin: Option<String>,
    at: Option<f64>,
    above: Option<String>,
    /// The pages of ink on the sheets before that one, the sheet two up first (a stroke taller than a sheet).
    further: Option<Vec<String>>,
    /// The paper's colour and its lines' (`#rrggbb`) where the notebook's page setup chose them, and whether the paper is dark (87).
    color: Option<String>,
    line: Option<String>,
    dark: Option<bool>,
}

/// A colour as `#rrggbb`, as a number.
fn hex_colour(c: &Option<String>) -> Option<u32> {
    let h = c.as_deref()?.strip_prefix('#')?;
    if h.len() != 6 { return None; }
    u32::from_str_radix(h, 16).ok()
}

/// A notebook's sheets, or a PDF's pages with what is written on them, as one PDF (milestone 85): written beside
/// the app's other passing files (or at `out`, a place chosen for it) and its path said. The paper and a PDF's own page are drawn as they are (lines,
/// text), the ink over them as a picture of each page at four times its points. `pdf` is the hash of the PDF the pages are of.
#[tauri::command(async)]
fn pages_pdf(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, name: String, pdf: Option<String>, pages: Vec<PdfPage>, out: Option<String>) -> Result<String, String> {
    use tauri::Manager as _;
    let dir = collection_dir(&app, &root)?;
    let mut made = Vec::with_capacity(pages.len());
    for p in &pages {
        let strokes = match &p.ink { Some(key) => stores.ink_strokes(&dir, key)?, None => Vec::new() };
        let above = match &p.above { Some(key) => stores.ink_strokes(&dir, key)?, None => Vec::new() };
        let mut further = Vec::new();
        for key in p.further.iter().flatten() {
            further.push(stores.ink_strokes(&dir, key)?);
        }
        made.push(tauri_plugin_ink::PdfPage { w: p.w, h: p.h, paper: p.paper.clone(), source: p.source, strokes, rule: p.rule, left: p.left, right: p.right, top: p.top, bottom: p.bottom, lines: p.lines.clone().unwrap_or_default(), margin: hex_colour(&p.margin), at: p.at, above, further, color: hex_colour(&p.color), line: hex_colour(&p.line), dark: p.dark.unwrap_or(false) });
    }
    let folder = app.path().temp_dir().map_err(|e| e.to_string())?.join("ilmi-share");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let safe: String = name.chars().map(|c| if c == '/' || c == ':' || c == '\\' { '-' } else { c }).collect();
    let path = folder.join(format!("{}.pdf", if safe.trim().is_empty() { "pages" } else { safe.trim() }));
    // a place chosen for it (the Mac's save dialog) is where it goes
    let path = out.map(std::path::PathBuf::from).unwrap_or(path);
    // the PDF the pages are of is a blob of the collection, named by its hash
    let source = match &pdf {
        Some(hash) if hash.len() >= 2 && hash.chars().all(|c| c.is_ascii_hexdigit()) => Some(dir.join("blobs").join(&hash[..2]).join(hash)),
        Some(_) => return Err("not a pdf of this collection".to_string()),
        None => None,
    };
    tauri_plugin_ink::pages_pdf(&made, source.as_ref().map(|p| p.to_string_lossy()).as_deref(), &path.to_string_lossy())?;
    Ok(path.to_string_lossy().into_owned())
}

/// The system's share sheet for a file `pages_pdf` wrote, from `at` on the page (an iPad's, a phone's): `{ done }` when it closes.
#[tauri::command]
async fn ink_share(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, path: String, at: serde_json::Value) -> Result<serde_json::Value, String> {
    ink.share(&path, at).await
}

/// A dev run's: the share sheet closed with nothing chosen.
#[tauri::command]
async fn dev_ink_unshare(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Err("a dev run's".to_string());
    }
    ink.unshare().await
}

/// A dev run's: the Pencil tapped twice (`tap`) or squeezed, which no simulator has.
#[tauri::command]
async fn dev_ink_pencil(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, what: String) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Err("a dev run's".to_string());
    }
    ink.pencil(&what).await
}

/// A dev run's: a stroke through `points` of a sheet's drawing in the ink held, ended with the Pencil resting or not.
#[tauri::command]
async fn dev_ink_stroke(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, sheet: String, points: serde_json::Value, rest: bool, hand: Option<bool>) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Err("a dev run's".to_string());
    }
    ink.stroke(&sheet, points, rest, hand.unwrap_or(false)).await
}

/// A dev run's: how many pages a PDF file has, and its first page's size in points; what `pages_pdf` wrote is read back with it.
#[tauri::command(async)]
fn dev_pdf_info(path: String) -> Result<(u32, f64, f64, u64), String> {
    if !cfg!(debug_assertions) {
        return Err("a dev run's".to_string());
    }
    let (n, w, h) = tauri_plugin_ink::pdf_info(&path)?;
    Ok((n, w, h, std::fs::metadata(&path).map_err(|e| e.to_string())?.len()))
}

/// A dev run's: the canvases laid as they were before milestone 86 (where the page says, a pixel for a pixel), or as they are.
#[tauri::command]
async fn dev_ink_plain(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, on: bool) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Err("a dev run's".to_string());
    }
    ink.plain(on).await
}

/// A dev run's: a sheet's drawing as a picture at the screen's own pixels (`<name>.png` in the app's Documents), to hold its canvas against.
#[tauri::command]
async fn dev_ink_picture(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>, sheet: String, name: String) -> Result<serde_json::Value, String> {
    if !cfg!(debug_assertions) {
        return Err("a dev run's".to_string());
    }
    ink.picture(&sheet, &name).await
}

/// How the canvases stand, for the checks.
#[tauri::command]
async fn dev_ink_state(ink: tauri::State<'_, tauri_plugin_ink::Ink<tauri::Wry>>) -> Result<serde_json::Value, String> {
    ink.state().await
}

#[tauri::command(async)]
fn store_regs_page(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, after: Option<String>, limit: i64) -> Result<Vec<store::Reg>, String> {
    stores.regs_page(&collection_dir(&app, &root)?, after.as_deref(), limit)
}

/// The blobs rows name whose bytes are not here (milestone 63), each with its size.
#[tauri::command(async)]
fn store_blobs_away(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String) -> Result<Vec<(String, i64)>, String> {
    stores.blobs_away(&collection_dir(&app, &root)?)
}

/// A file on disk taken in as a blob without its bytes crossing to the renderer: copied and named by its hash here.
#[tauri::command(async)]
fn store_blob_take(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, path: String) -> Result<store::BlobInfo, String> {
    stores.take(&collection_dir(&app, &root)?, std::path::Path::new(&path))
}

/// Whether the page's own process was taken from under it in this run of the app (it was loaded again then). An
/// app closed and opened again knows of none: only then is a file that was opening held to have taken the page down.
static PAGE_FELL: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Whether the page went down in this run of the app. A dev build's checks can say that it did (`mark`).
#[tauri::command]
fn page_fell(mark: Option<bool>) -> bool {
    if let (true, Some(v)) = (cfg!(debug_assertions), mark) {
        PAGE_FELL.store(v, std::sync::atomic::Ordering::SeqCst);
    }
    PAGE_FELL.load(std::sync::atomic::Ordering::SeqCst)
}

/// A blob written to a file on disk without its bytes crossing to the renderer (the repository's folder, kept as the
/// collection is): true when the file was written, false when it already held it.
#[tauri::command(async)]
fn store_blob_give(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, hash: String, path: String) -> Result<bool, String> {
    stores.give(&collection_dir(&app, &root)?, &hash, std::path::Path::new(&path))
}

/// Every page's size of a PDF the collection holds, in points as a reader shows them: read here in a moment, before
/// the reader's own library has the file open, so a book's pages are laid out from its first frame.
#[tauri::command(async)]
fn pdf_sizes(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, hash: String) -> Result<Vec<(f64, f64)>, String> {
    let path = stores.blob_file(&collection_dir(&app, &root)?, &hash)?.ok_or_else(|| format!("{hash}: not here"))?;
    tauri_plugin_ink::pdf_sizes(path.to_str().ok_or("a path that is not text")?)
}

/// A page of a PDF the collection holds, or a piece of it, as a picture (`pages.rs`): `ilmipage://localhost/<hash>/<page>?root=…&w=<the page's pixels
/// across>&q=<quality>`, and for a tile `&x=&y=&tw=&th=&k=tile`, `&f=bmp|jpg|png`, `&p=<the lower the sooner>&g=<generation>`.
/// Drawn on one of a few worker threads at once by the system's own PDF drawing, nearest first; whole pages kept on disk.
fn page_file(app: &tauri::AppHandle, a: &pages::Ask) -> Result<std::path::PathBuf, String> {
    // (asked once a book: the store is not asked again for each of a screen's tiles, drawn at once)
    static FILES: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<(String, String), std::path::PathBuf>>> = std::sync::OnceLock::new();
    let files = FILES.get_or_init(Default::default);
    let key = (a.root.clone(), a.hash.clone());
    if let Some(p) = files.lock().unwrap().get(&key) { if p.exists() { return Ok(p.clone()); } }
    let stores = app.state::<store::Stores>();
    let p = stores.blob_file(&collection_dir(app, &a.root)?, &a.hash)?.ok_or_else(|| format!("{}: not here", a.hash))?;
    files.lock().unwrap().insert(key, p.clone());
    Ok(p)
}

/// The reader has zoomed: what it asked of this book's pages before generation `g` is not drawn.
#[tauri::command]
fn pages_generation(hash: String, g: u32) {
    pages::set_generation(&hash, g);
}

/// A line in the zoom log (`Library/Caches/ilmi-zoom.log` on an iPad, in the app's caches on a Mac): the reader's
/// word for a zoom, beside each drawing's.
#[tauri::command]
fn zoom_log(line: String) {
    pages::note(&line.replace('\n', " "));
}

/// Where the zoom log is.
#[tauri::command]
fn zoom_log_path() -> Option<String> {
    pages::log_path().map(|p| p.to_string_lossy().into_owned())
}

/// (dev) Each page's drawing held back as on a slower processor (`factor` times as long), on `workers` threads (0: all).
#[tauri::command]
fn dev_pages_slow(factor: f64, workers: usize) {
    if cfg!(debug_assertions) { pages::dev_slow(factor, workers); }
}

/// A piece of a blob, for a reader that takes a big file as it needs it (the PDF lens).
#[tauri::command(async)]
fn store_blob_range(app: tauri::AppHandle, stores: tauri::State<'_, store::Stores>, root: String, hash: String, begin: u64, end: u64) -> Result<tauri::ipc::Response, String> {
    stores.blob_range(&collection_dir(&app, &root)?, &hash, begin, end).map(tauri::ipc::Response::new)
}

// ── the storages (milestone 63) ──────────────────────────────────
//
// `storage.rs` reaches a bucket or a WebDAV folder (and a folder on disk,
// for a blob). The renderer's engine reads and writes the small files
// through the four verbs; a blob goes between the collection's `blobs/`
// and the storage here, a piece at a time, the window told how far it is.

#[tauri::command]
async fn storage_list(config: storage::Config, prefix: String) -> Result<Vec<String>, String> {
    storage::list(&config, &prefix).await
}

/// A file's bytes, raw; `null` when the storage does not hold it.
#[tauri::command]
async fn storage_read(config: storage::Config, path: String) -> Result<tauri::ipc::Response, String> {
    Ok(match storage::read(&config, &path).await? {
        Some(bytes) => tauri::ipc::Response::new(bytes),
        None => tauri::ipc::Response::new("null".to_string()),
    })
}

/// The bytes raw as the request's body; the storage and the path in headers, percent-encoded (a header is ASCII).
#[tauri::command]
async fn storage_write(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("a file is sent as bytes".to_string());
    };
    let header = |name: &str| -> Result<String, String> {
        let v = request.headers().get(name).and_then(|v| v.to_str().ok()).ok_or_else(|| format!("no {name}"))?;
        Ok(percent_encoding::percent_decode_str(v).decode_utf8().map_err(|e| e.to_string())?.into_owned())
    };
    let config: storage::Config = serde_json::from_str(&header("config")?).map_err(|e| e.to_string())?;
    storage::write(&config, &header("path")?, bytes.clone()).await
}

#[tauri::command]
async fn storage_remove(config: storage::Config, path: String) -> Result<(), String> {
    storage::remove(&config, &path).await
}

/// How far a blob is on its way, for the strip: sent to the window that asked, at most a hundred times a file.
#[derive(serde::Serialize, Clone)]
struct BlobProgress {
    hash: String,
    done: u64,
    total: u64,
    up: bool,
}

fn progress_to(window: &tauri::WebviewWindow, hash: &str, total: u64, up: bool) -> impl Fn(u64, Option<u64>) + Send + Sync + 'static {
    let app = window.app_handle().clone();
    let label = window.label().to_string();
    let hash = hash.to_string();
    let last = std::sync::atomic::AtomicU64::new(0);
    move |done, whole| {
        let total = whole.unwrap_or(total).max(1);
        let was = last.load(std::sync::atomic::Ordering::Relaxed);
        if done < total && done.saturating_sub(was) < (total / 100).max(1 << 18) {
            return;
        }
        last.store(done, std::sync::atomic::Ordering::Relaxed);
        let _ = app.emit_to(label.as_str(), "blob-progress", BlobProgress { hash: hash.clone(), done, total, up });
    }
}

/// A blob of the collection sent to its storage as `blobs/<hash>`, from its file, a piece at a time.
#[tauri::command]
async fn storage_blob_up(window: tauri::WebviewWindow, stores: tauri::State<'_, store::Stores>, root: String, config: storage::Config, hash: String) -> Result<(), String> {
    let dir = collection_dir(window.app_handle(), &root)?;
    let file = stores.blob_file(&dir, &hash)?.ok_or_else(|| format!("{hash}: not here"))?;
    let total = std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
    let tell = progress_to(&window, &hash, total, true);
    storage::upload(&config, &format!("blobs/{hash}"), &file, &hash, move |n| tell(n, None)).await
}

/// A blob fetched from the storage into the collection, written to a file as it arrives and kept only when its
/// bytes hash to its name. False when the storage does not hold it (yet).
#[tauri::command]
async fn storage_blob_down(window: tauri::WebviewWindow, stores: tauri::State<'_, store::Stores>, root: String, config: storage::Config, hash: String, size: Option<u64>) -> Result<bool, String> {
    if !store::is_hash(&hash) {
        return Err(format!("{hash}: not a hash"));
    }
    let dir = collection_dir(window.app_handle(), &root)?;
    if stores.blob_has(&dir, &hash)? {
        return Ok(true);
    }
    let tmp = stores.blob_tmp(&dir)?;
    let got = storage::download(&config, &format!("blobs/{hash}"), &tmp, progress_to(&window, &hash, size.unwrap_or(0), false)).await;
    match got {
        Ok(Some((sha, len))) if sha == hash => stores.blob_land(&dir, &hash, &tmp, len as i64).map(|_| true),
        Ok(Some(_)) => {
            let _ = std::fs::remove_file(&tmp);
            Err("the file in the storage is not what its name says".to_string())
        }
        Ok(None) => {
            let _ = std::fs::remove_file(&tmp);
            Ok(false)
        }
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}

/// `sign in`: the system browser sent to the service, and what it answers kept (`oauth.rs`). The account's name.
/// With `dev` set, in a debug build, a plain client plays the browser against the loopback server.
#[tauri::command]
async fn oauth_sign_in(app: tauri::AppHandle, request: oauth::SignIn) -> Result<String, String> {
    let dev = request.dev.is_some() && cfg!(debug_assertions);
    let opener_app = app.clone();
    oauth::sign_in(request, move |url| {
        if dev {
            #[cfg(debug_assertions)]
            devcloud::play_browser(opener_app.clone(), url);
            return Ok(());
        }
        use tauri_plugin_opener::OpenerExt;
        opener_app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
    })
    .await
}

/// A sign-in's link, as `clipper.ts` was handed it.
#[tauri::command]
fn oauth_back(url: String) -> bool {
    oauth::back(&url)
}

/// Whether a sign-in is still held.
/// The app's iCloud folder, where it has one (milestone 65; PLAN.md says what signing it takes).
#[tauri::command(async)]
fn icloud_folder() -> Option<String> {
    tauri_plugin_ink::icloud_folder()
}

/// A file of that folder asked down, and waited for a minute at most.
#[tauri::command(async)]
fn icloud_down(path: String) -> bool {
    tauri_plugin_ink::icloud_down(&path, 60)
}

#[tauri::command]
fn oauth_sign_out(account: String) -> Result<(), String> {
    oauth::forget(&account)
}

#[tauri::command]
fn oauth_signed_in(account: String) -> bool {
    oauth::signed_in(&account)
}

/// Dev only: what the loopback servers shaped like Dropbox and Google Drive have seen, for the smoke.
#[tauri::command]
fn dev_cloud_stats() -> Result<serde_json::Value, String> {
    #[cfg(debug_assertions)]
    {
        Ok(devcloud::stats())
    }
    #[cfg(not(debug_assertions))]
    {
        Err("dev only".to_string())
    }
}

/// Dev only: every sign-in of a client let go, as a service does when it is revoked.
#[tauri::command]
fn dev_cloud_revoke(client: String) -> Result<(), String> {
    #[cfg(debug_assertions)]
    {
        devcloud::revoke(&client);
        Ok(())
    }
    #[cfg(not(debug_assertions))]
    {
        let _ = client;
        Err("dev only".to_string())
    }
}

/// Dev only: the loopback servers shaped like an S3 bucket and a WebDAV folder (`devstore.rs`), over
/// `ILMI_STORAGE_DIR` or a folder of the system's temporary ones; the settings that reach each. An error in release.
#[tauri::command]
fn dev_storage_serve() -> Result<serde_json::Value, String> {
    #[cfg(debug_assertions)]
    {
        let root = std::env::var("ILMI_STORAGE_DIR")
            .ok()
            .filter(|s| !s.is_empty())
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::env::temp_dir().join(format!("ilmi-devstore-{}", std::process::id())));
        let mut settings = devstore::serve(&root).map(|url| devstore::settings(&url))?;
        // `ILMI_S3=endpoint,bucket,key,secret`: the s3 row reaches a bucket of yours instead (an empty one).
        if let Some(v) = std::env::var("ILMI_S3").ok().filter(|s| !s.is_empty()) {
            let f: Vec<&str> = v.splitn(4, ',').collect();
            if f.len() != 4 {
                return Err("ILMI_S3=endpoint,bucket,key,secret".to_string());
            }
            settings["s3"] = serde_json::json!({ "kind": "s3", "endpoint": f[0], "bucket": f[1], "key": f[2], "secret": f[3] });
        }
        Ok(settings)
    }
    #[cfg(not(debug_assertions))]
    {
        Err("dev only".to_string())
    }
}

/// `export collection` as a zip: the folder the renderer wrote (`dir`), zipped under `top` at `dest`; how many files.
#[tauri::command(async)]
fn zip_folder(dir: String, top: String, dest: String) -> Result<usize, String> {
    let top = store::clean_name(&top).ok_or_else(|| "not a name".to_string())?;
    store::zip_dir(std::path::Path::new(&dir), top, std::path::Path::new(&dest))
}

/// One vault the renderer remembers, for the Open Recent submenu.
#[derive(serde::Deserialize)]
#[cfg_attr(mobile, allow(dead_code))]
struct RecentVault {
    path: String,
    name: String,
}

/// Rebuild File → Open Recent from the renderer's recents (newest first): the
/// submenu's items are replaced, one per vault with its name as the text and
/// `recent:<path>` as the id, and the submenu is disabled when there are
/// none. Tauri runs every menu mutation on the main thread.
#[tauri::command]
fn set_recent_vaults(app: tauri::AppHandle, items: Vec<RecentVault>) -> Result<(), String> {
    // no menu bar on iOS: the welcome's rows are the list
    #[cfg(mobile)]
    {
        let _ = (app, items);
        Ok(())
    }
    #[cfg(desktop)]
    set_recent_menu(app, items)
}

#[cfg(desktop)]
fn set_recent_menu(app: tauri::AppHandle, items: Vec<RecentVault>) -> Result<(), String> {
    let Some(menu) = app.menu() else { return Ok(()) };
    let Some(MenuItemKind::Submenu(file)) = menu.get(MENU_FILE) else { return Ok(()) };
    let Some(MenuItemKind::Submenu(recent)) = file.get(MENU_RECENT) else { return Ok(()) };
    for old in recent.items().map_err(|e| e.to_string())? {
        recent.remove(&old).map_err(|e| e.to_string())?;
    }
    for r in &items {
        let item = MenuItemBuilder::with_id(format!("{MENU_RECENT}:{}", r.path), &r.name)
            .build(&app)
            .map_err(|e| e.to_string())?;
        recent.append(&item).map_err(|e| e.to_string())?;
    }
    recent.set_enabled(!items.is_empty()).map_err(|e| e.to_string())
}

/// ⌘⇧V: the main webview pastes the clipboard as plain text, as Safari's
/// Paste and Match Style does (WebKit fires a `paste` event holding only
/// `text/plain`, which the reader lands as Markdown).
#[cfg(target_os = "macos")]
fn paste_plain(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.with_webview(|wv| {
            let view = wv.inner() as *mut objc2::runtime::AnyObject;
            if view.is_null() {
                return;
            }
            // SAFETY: `inner()` is the window's live WKWebView, messaged on the main thread;
            // the action is sent only when the view answers to it, and its sender may be nil.
            unsafe {
                let sel = objc2::sel!(pasteAsPlainText:);
                let answers: bool = objc2::msg_send![view, respondsToSelector: sel];
                if answers {
                    let _: () = objc2::msg_send![view, pasteAsPlainText: std::ptr::null_mut::<objc2::runtime::AnyObject>()];
                }
            }
        });
    }
}

// ── sync (milestone 53) ──────────────────────────────────────────
//
// Each command runs its git work off the main thread (`spawn_blocking`): a
// fetch or a push waits on the network, and a merge reads every changed
// blob. The renderer's `src/app/sync.ts` drives them; `sync.rs` says what
// each does.

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn sync_status(root: String) -> Result<sync::Status, String> {
    blocking(move || sync::status(&root)).await
}

#[tauri::command]
async fn sync_init(root: String, remote: Option<String>) -> Result<(), String> {
    blocking(move || sync::init(&root, remote.as_deref())).await
}

#[tauri::command]
async fn sync_init_bare(path: String) -> Result<(), String> {
    blocking(move || sync::init_bare(&path)).await
}

#[tauri::command]
async fn sync_set_remote(root: String, url: String) -> Result<(), String> {
    blocking(move || sync::set_remote(&root, &url)).await
}

#[tauri::command]
async fn sync_clone(url: String, token: Option<String>, dest: String) -> Result<(), String> {
    blocking(move || sync::clone(&url, token, &dest)).await
}

#[tauri::command]
async fn sync_changes(root: String) -> Result<Vec<sync::Change>, String> {
    blocking(move || sync::changes(&root)).await
}

#[tauri::command]
async fn sync_commit(root: String, message: String) -> Result<Option<String>, String> {
    blocking(move || sync::commit(&root, &message)).await
}

#[tauri::command]
async fn sync_fetch(root: String, token: Option<String>) -> Result<sync::Status, String> {
    blocking(move || sync::fetch(&root, token)).await
}

#[tauri::command]
async fn sync_merge(root: String) -> Result<sync::Merge, String> {
    blocking(move || sync::merge(&root)).await
}

#[tauri::command]
async fn sync_resolve(root: String, theirs: String, message: String, files: Vec<sync::Resolved>) -> Result<String, String> {
    blocking(move || sync::resolve(&root, &theirs, &message, files)).await
}

#[tauri::command]
async fn sync_push(root: String, token: Option<String>) -> Result<sync::Status, String> {
    blocking(move || sync::push(&root, token)).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // a PDF's pages as pictures, each drawn on a thread of its own (`page_picture`)
    let builder = builder.register_asynchronous_uri_scheme_protocol("ilmipage", |ctx, request, responder| {
        let app = ctx.app_handle().clone();
        let uri = request.uri().clone();
        let answer = |status: u16, kind: &str, body: Vec<u8>, timing: String| {
            tauri::http::Response::builder()
                .status(status)
                .header("Content-Type", kind)
                .header("Access-Control-Allow-Origin", "*")
                .header("Access-Control-Expose-Headers", "X-Ilmi-Took")
                .header("Cache-Control", "private, max-age=86400")
                .header("X-Ilmi-Took", timing)
                .body(body)
        };
        let ask = match pages::parse(uri.path(), uri.query().unwrap_or_default()) {
            Ok(a) => a,
            Err(e) => { if let Ok(r) = answer(404, "text/plain", e.into_bytes(), String::new()) { responder.respond(r); } return; }
        };
        pages::queue(ask.priority, move |waited, depth| {
            // asked before the reader's latest zoom: not drawn
            if !pages::wanted(&ask) {
                if let Ok(r) = answer(410, "text/plain", vec![], String::new()) { responder.respond(r); }
                return;
            }
            let t0 = std::time::Instant::now();
            let res = match pages::picture(&ask, || page_file(&app, &ask)) {
                Ok((bytes, from, draw, make)) => {
                    let px = if ask.at.2 > 0 { ask.at.2 as u64 * ask.at.3 as u64 } else { 0 };
                    let total = t0.elapsed().as_secs_f64() * 1000.0;
                    pages::note(&format!("draw kind={} page={} w={} px={} at={},{} from={} wait={:.1} draw={:.1} make={:.1} all={:.1} depth={} f={} bytes={}", ask.kind, ask.page, ask.width, px, ask.at.0, ask.at.1, from, waited, draw, make, total, depth, ask.format, bytes.len()));
                    answer(200, ask.mime(), bytes.to_vec(), format!("{from} {waited:.1} {draw:.1} {make:.1} {depth}"))
                }
                Err(e) => answer(404, "text/plain", e.into_bytes(), String::new()),
            };
            if let Ok(r) = res { responder.respond(r); }
        });
    });
    // the page's own process can be taken from under it (a device short of memory): the web view is then white
    // and stays so. It is loaded again; what was being opened when it went is not opened by itself a second time
    // (`Pdf.tsx`, `fellOpening`)
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    let builder = builder.on_web_content_process_terminate(|webview| {
        log::warn!("the page's process is gone: loading it again");
        PAGE_FELL.store(true, std::sync::atomic::Ordering::SeqCst);
        let _ = webview.reload();
    });
    // First, so a second launch (the OS opening an `ilmi://` link on
    // Windows or Linux, where a link is an argument to a new process)
    // hands its arguments to the running one and exits. The plugin's
    // `deep-link` feature forwards the link to the deep-link plugin's
    // event; this closure only brings the window to the front.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    }));
    // Every item of the File menu reaches the renderer as one `menu`
    // event carrying the item's id; `src/app/menu.ts` does the rest.
    #[cfg(desktop)]
    let builder = builder.on_menu_event(|app, event| {
        #[cfg(target_os = "macos")]
        if event.id().0 == MENU_PASTE_PLAIN {
            paste_plain(app);
            return;
        }
        let _ = app.emit("menu", event.id().0.clone());
    });
    // `scan a code` (milestone 84; `src/app/scan.ts`): the camera reading a pairing code, on a device alone.
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    builder
        // `ilmi://`, the scheme in `tauri.conf.json`; the renderer listens
        // for `deep-link://new-url` and `clipper.ts` does what the link asks.
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_ink::init())
        .manage(store::Stores::default())
        .manage(epub::Books::default())
        .invoke_handler(tauri::generate_handler![allow_vault, allow_hidden, read_dropped, read_dropped_bytes, read_anki_package, epub_about, epub_open, epub_part, epub_find, epub_picture, read_plugin_zip, fsrs_fit, plugin_cache_get, plugin_cache_put, plugin_cache_remove, inbox_forget, inbox_sweep, platform, dev_env, dev_web_memory, dev_web_processes, dev_nudge_serve, dev_nudge_drop, dev_nudge_listeners, set_recent_vaults, store_list, store_create, store_delete, store_held, store_rename, store_counts, store_rows, store_text, store_put, store_remove, store_version, store_set_version, store_doc, store_places, store_digests, store_search, store_search_state, store_search_walk, store_review_files, store_reviews, store_reviews_put, store_same, store_same_put, store_originals, store_original_put, store_blob_put, store_blob_get, store_batch, store_meta, store_regs, store_regs_under, store_crdt, store_outbox, store_outbox_count, store_blob_has, store_regs_page, store_blobs_away, store_blob_take, store_blob_range, store_ink, store_ink_file, store_ink_pages, store_ink_page, dev_ink_sample, ink_split, ink_bounds, ink_scene, ink_fill, ink_take, ink_rest, ink_shapes, ink_shown, ink_outlines, ink_tool, ink_undo, ink_redo, full_screen, look_up, selection_menu, ink_finger, ink_color, ink_caps, ink_pinch, ink_surface, ink_surface_do, ink_selection, ink_paste, ink_share, pages_pdf, dev_ink_unshare, dev_ink_pencil, dev_ink_stroke, dev_pdf_info, app_hold, app_haptic, dev_ink_pen, dev_ink_wipe, dev_ink_wheel, dev_ink_state, dev_ink_picture, dev_ink_plain, storage_list, storage_read, storage_write, storage_remove, storage_blob_up, storage_blob_down, dev_storage_serve, icloud_folder, icloud_down, oauth_sign_in, oauth_sign_out, oauth_back, oauth_signed_in, dev_cloud_stats, dev_cloud_revoke, zip_folder, sync_status, sync_init, sync_init_bare, sync_set_remote, sync_clone, sync_changes, sync_commit, sync_fetch, sync_merge, sync_resolve, sync_push, pdf_sizes, store_blob_give, page_fell, ink_reader, ink_pdf, ink_pdf_do, pages_generation, zoom_log, zoom_log_path, dev_pages_slow, remote_start, remote_stop, remote_state, remote_clients])
        .setup(|app| {
            // a PDF's pages drawn are kept a while among the app's caches, and the zoom log beside them (on an iPad
            // `Library/Caches/ilmi-zoom.log` in the app's own container, never in a collection)
            if let Ok(dir) = app.path().app_cache_dir() {
                pages::set_disk(dir.join("ilmi-pages"));
            }
            let logs = if cfg!(target_os = "ios") { app.path().cache_dir() } else { app.path().app_cache_dir() };
            if let Ok(dir) = logs {
                let _ = std::fs::create_dir_all(&dir);
                let at = dir.join("ilmi-zoom.log");
                log::info!("zoom log: {}", at.display());
                pages::set_log(at);
                pages::note(&format!("start workers={} version={}", pages::workers(), app.package_info().version));
            }
            // the sign-ins to Dropbox and Google Drive are kept in the app's own folder, not a collection's
            if let Ok(dir) = app.path().app_data_dir() {
                oauth::keep_in(dir);
            }
            // Windows and Linux learn the scheme at run time; macOS reads it
            // from the bundle's Info.plist, which Tauri writes from the
            // config, so a dev binary there may not own it.
            #[cfg(any(windows, target_os = "linux"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                app.deep_link().register_all()?;
            }
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        // a smoke's whole run in one file: at the plugin's 40 kB the file is
                        // dropped mid-run, and the touch rig, which reads its asks there, loses count
                        .max_file_size(8_000_000)
                        .build(),
                )?;
                // Dev only: `ILMI_VAULT2=/path` opens a second window over
                // that vault beside the first (the sync smoke's other
                // device). The renderer tells the windows apart by label.
                #[cfg(desktop)]
                if std::env::var("ILMI_VAULT2").map(|v| !v.is_empty()).unwrap_or(false) {
                    tauri::WebviewWindowBuilder::new(app, "second", tauri::WebviewUrl::default())
                        .title("ilmi · second")
                        .inner_size(1280.0, 820.0)
                        .min_inner_size(720.0, 480.0)
                        .position(80.0, 80.0)
                        .build()?;
                }
            }
            // The menu bar. The default macOS menu binds ⌘W to Close Window;
            // the app uses ⌘W to close a tab, so the menu is built here
            // without that item. File holds the collection commands (a new
            // one named on the welcome, or a folder imported as one) and
            // Import… (the picker; the files land as a drop does); its
            // Open Recent submenu is filled by `set_recent_vaults` from the
            // renderer's recents and rebuilt when they change. The app menu
            // is macOS only; Windows and Linux get File, Edit, and Window
            // with Quit at the end of File. iOS has no menu bar.
            #[cfg(desktop)]
            {
                let new_item = MenuItemBuilder::with_id(MENU_NEW, "New Collection…")
                    .accelerator("CmdOrCtrl+Shift+N")
                    .build(app)?;
                let open_item = MenuItemBuilder::with_id(MENU_OPEN, "New Collection from Folder…")
                    .accelerator("CmdOrCtrl+O")
                    .build(app)?;
                let recent = SubmenuBuilder::with_id(app, MENU_RECENT, "Open Recent")
                    .enabled(false)
                    .build()?;
                let import_item = MenuItemBuilder::with_id(MENU_IMPORT, "Import…")
                    .accelerator("CmdOrCtrl+Shift+O")
                    .build(app)?;
                let close_item = MenuItemBuilder::with_id(MENU_CLOSE, "Close Collection")
                    .accelerator("CmdOrCtrl+Shift+W")
                    .build(app)?;
                let file = SubmenuBuilder::with_id(app, MENU_FILE, "File")
                    .item(&new_item)
                    .item(&open_item)
                    .item(&recent)
                    .separator()
                    .item(&import_item)
                    .separator()
                    .item(&close_item);
                #[cfg(not(target_os = "macos"))]
                let file = file.separator().quit();
                let file = file.build()?;
                let edit = SubmenuBuilder::new(app, "Edit")
                    .undo()
                    .redo()
                    .separator()
                    .cut()
                    .copy()
                    .paste();
                #[cfg(target_os = "macos")]
                let edit = edit.item(
                    &MenuItemBuilder::with_id(MENU_PASTE_PLAIN, "Paste and Match Style")
                        .accelerator("CmdOrCtrl+Shift+V")
                        .build(app)?,
                );
                let edit = edit.select_all().build()?;
                let window = SubmenuBuilder::new(app, "Window")
                    .minimize()
                    .maximize()
                    .fullscreen()
                    .build()?;
                let bar = MenuBuilder::new(app);
                #[cfg(target_os = "macos")]
                let bar = bar.item(
                    &SubmenuBuilder::new(app, "ilmi")
                        .about(None)
                        .separator()
                        .services()
                        .separator()
                        .hide()
                        .hide_others()
                        .show_all()
                        .separator()
                        .quit()
                        .build()?,
                );
                let menu = bar.items(&[&file, &edit, &window]).build()?;
                app.set_menu(menu)?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running ilmi");
}

#[cfg(test)]
mod tests {
    use super::smoke_json;

    #[test]
    fn only_the_systems_own_copies_are_inbox_copies() {
        use super::inbox_copy;
        use std::path::Path;
        let docs = Path::new("/var/mobile/Containers/Data/Application/X/Documents");
        let tmp = Path::new("/var/mobile/Containers/Data/Application/X/tmp");
        // a file opened in the app: a copy directly in Documents/Inbox
        assert!(inbox_copy(&docs.join("Inbox/paper.pdf"), docs, tmp));
        assert!(inbox_copy(&docs.join("Inbox/a name with spaces-2.pdf"), docs, tmp));
        // or in a folder of the temporary files the system names …-Inbox
        assert!(inbox_copy(&tmp.join("dev.ilmi.app-Inbox/paper.pdf"), docs, tmp));
        // a collection's own files are never one, wherever a folder is called Inbox
        assert!(!inbox_copy(&docs.join("double-major/Inbox/paper.pdf"), docs, tmp));
        assert!(!inbox_copy(&docs.join("paper.pdf"), docs, tmp));
        assert!(!inbox_copy(&docs.join("Inbox/deeper/paper.pdf"), docs, tmp));
        assert!(!inbox_copy(&docs.join("Inbox"), docs, tmp));
        assert!(!inbox_copy(&tmp.join("paper.pdf"), docs, tmp));
        assert!(!inbox_copy(&tmp.join("other/dev.ilmi.app-Inbox/paper.pdf"), docs, tmp));
        // nor a person's own folder of that name anywhere else
        assert!(!inbox_copy(Path::new("/Users/someone/Inbox/paper.pdf"), docs, tmp));
        assert!(!inbox_copy(Path::new("/"), docs, tmp));
    }

    #[test]
    fn smoke_json_stands_in_for_the_environment() {
        let dir = std::env::temp_dir().join(format!("ilmi-smoke-json-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // no file: nothing
        assert_eq!(smoke_json(&dir, "ILMI_SMOKE"), None);
        std::fs::write(
            dir.join("smoke.json"),
            r#"{"mode": "tour", "vault": "double-major", "remote": "/tmp/bare.git", "empty": "", "list": [1]}"#,
        )
        .unwrap();
        assert_eq!(smoke_json(&dir, "ILMI_SMOKE").as_deref(), Some("tour"));
        // a vault by name is the one in Documents
        assert_eq!(
            smoke_json(&dir, "ILMI_VAULT"),
            Some(dir.join("double-major").to_string_lossy().into_owned())
        );
        assert_eq!(smoke_json(&dir, "ILMI_REMOTE").as_deref(), Some("/tmp/bare.git"));
        assert_eq!(smoke_json(&dir, "ILMI_EMPTY"), None);
        assert_eq!(smoke_json(&dir, "ILMI_LIST"), None);
        assert_eq!(smoke_json(&dir, "ILMI_VAULT2"), None);
        assert_eq!(smoke_json(&dir, "HOME"), None);
        // an absolute vault is taken as it is
        std::fs::write(dir.join("smoke.json"), r#"{"mode": "queue", "vault": "/elsewhere/v"}"#).unwrap();
        assert_eq!(smoke_json(&dir, "ILMI_VAULT").as_deref(), Some("/elsewhere/v"));
        // not an object, not JSON: nothing
        std::fs::write(dir.join("smoke.json"), "[]").unwrap();
        assert_eq!(smoke_json(&dir, "ILMI_SMOKE"), None);
        std::fs::write(dir.join("smoke.json"), "mode: tour").unwrap();
        assert_eq!(smoke_json(&dir, "ILMI_SMOKE"), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
