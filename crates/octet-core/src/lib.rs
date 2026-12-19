//! Presentation-independent session boundary. Persist events before publishing;
//! disk and subscriber failures stop execution instead of losing output silently.
#![forbid(unsafe_code)]
pub use octet_engine::auth;
pub use octet_engine::auth::Auth;
pub use octet_engine::live::claude_vars;
pub use octet_engine::live::panic_mask;
pub use octet_engine::live::{
    APPROVAL_DEMO, APPROVAL_SCOPE, ApprovalSummary, Command, Config, DEFAULT_APPROVAL_TIMEOUT,
    Engine, Event, Handle, HookOutcome, IMAGE_LIMIT, IMAGES_PER_PROMPT, ImageAttachment,
    ImageError, Listing, Mode, NOT_SENT, Outcome, PROBE_LIMIT, PROMPT_LIMIT, Plugins, SendError,
    ToolCall, ToolPhase, TrustedAtStart, WIRE_LIMIT, WorkspaceConfig, antigravity_trust,
    antigravity_trusted, antigravity_workspace_config, check_inline, encoded_len, home_dir, probe,
    valid_effort,
};
use octet_store::Journal;
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::{
    sync::mpsc,
    time::{Instant, timeout, timeout_at},
};
/// The journal's first record: what the session is. Claude's also records
/// its sign-in (never the key), so a resume can sign in the same way.
fn header(config: &Config) -> Value {
    let mut header = json!({
        "engine": config.engine.as_str(),
        "cwd": config.cwd,
        "resume": config.resume,
        "model": config.model,
        "mode": config.mode.label(),
    });
    if config.engine == Engine::CLAUDE {
        header["auth"] = json!(config.auth.label());
    }
    header
}
/// A running session: commands go in through `handle`, journaled events
/// come out of `events`.
pub struct Session {
    /// Sends prompts, answers and mode changes.
    pub handle: Handle,
    /// Events, each already in the journal.
    pub events: mpsc::Receiver<Event>,
    journal: PathBuf,
    task: tokio::task::JoinHandle<()>,
}
impl std::fmt::Debug for Session {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Session")
            .field("journal", &self.journal)
            .finish_non_exhaustive()
    }
}
impl Session {
    /// Starts a session for `config`, journaling to a new file in `directory`.
    /// # Errors
    ///
    /// Fails if the journal cannot be created or its first record written.
    pub async fn open(config: Config, directory: PathBuf) -> Result<Self, SessionError> {
        let mut journal = Journal::create(&directory)
            .await
            .map_err(SessionError::Create)?;
        journal
            .append("session", header(&config), true)
            .await
            .map_err(SessionError::Write)?;
        let path = journal.path().to_path_buf();
        let (handle, engine_events, driver) = octet_engine::live::spawn(config);
        let (tx, events) = mpsc::channel(128);
        let task = tokio::spawn(pump(engine_events, journal, tx, handle.clone(), driver));
        Ok(Self {
            handle,
            events,
            journal: path,
            task,
        })
    }
    /// This session's journal file.
    pub fn journal(&self) -> &Path {
        &self.journal
    }
    /// Stops the vendor and waits for the last events to be journaled. It
    /// takes the session: there is nothing to do with one after it.
    pub async fn shutdown(mut self) {
        self.handle.shutdown();
        // Keep draining so shutdown and durable terminal events cannot wait on UI.
        loop {
            tokio::select! {
                _ = &mut self.task => break,
                event = self.events.recv() => {
                    if event.is_none() {
                        let _ = (&mut self.task).await;
                        break;
                    }
                }
            }
        }
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        self.handle.shutdown();
    }
}
/// An event as one JSON object, in the journal's record shape:
/// `{"type": kind, "data": data}`.
pub fn event_json(event: &Event) -> Value {
    let (kind, data) = record(event);
    json!({"type": kind, "data": data})
}
/// How long the interface may take to accept one event.
const DELIVERY: Duration = Duration::from_secs(2);
/// How long one journal write may take.
const JOURNAL_WRITE: Duration = Duration::from_secs(3);
/// The longest error that may use the journal's closing room: four fit in
/// it, with the storage failure's own records.
const CLOSING_ERROR: usize = 3 * 1024;
/// How long the storage-failure message may wait for the interface.
const LAST_WORDS: Duration = Duration::from_secs(1);
/// How long the driver may take to stop before it is aborted.
const DRIVER_STOP: Duration = Duration::from_secs(3);

/// Hands `event` to the interface; false when it is gone or too slow.
async fn deliver(tx: &mpsc::Sender<Event>, event: Event) -> bool {
    matches!(timeout(DELIVERY, tx.send(event)).await, Ok(Ok(())))
}

/// Journals each engine event, then hands it to the interface. A storage
/// failure, or an interface that is gone or too slow, stops the session.
async fn pump(
    mut engine_events: mpsc::Receiver<Event>,
    mut journal: Journal,
    tx: mpsc::Sender<Event>,
    control: Handle,
    mut driver: tokio::task::JoinHandle<()>,
) {
    // Refusals re-send the current mode so the UI can clear its pending
    // state; the journal only records actual changes.
    let mut journaled_mode = None;
    // Vendors list their skills again on every mode change; this journal
    // records a list only when it differs from the last one in it. A
    // reconnect opens a new journal, which records its first list.
    let mut journaled_skills = None;
    while let Some(event) = engine_events.recv().await {
        if let Event::ModeChanged(mode) = event {
            if journaled_mode == Some(mode) {
                if !deliver(&tx, event).await {
                    break;
                }
                continue;
            }
            journaled_mode = Some(mode);
        }
        let (kind, data) = record(&event);
        if let Event::Skills(_) = event {
            if journaled_skills.as_ref() == Some(&data) {
                if !deliver(&tx, event).await {
                    break;
                }
                continue;
            }
            journaled_skills = Some(data.clone());
        }
        // A turn's end, the session's, and an error (often why it ends) are
        // the records that end a session: they may use the room the journal
        // keeps for that. A long error may not, so it cannot fill the room.
        let deadline = Instant::now() + JOURNAL_WRITE;
        let closing = match &event {
            Event::Finished { .. } | Event::Stopped => true,
            Event::Error(error) => error.len() <= CLOSING_ERROR,
            _ => false,
        };
        let written = if closing {
            timeout_at(deadline, journal.append_closing(kind, data)).await
        } else {
            timeout_at(deadline, journal.append(kind, data, false)).await
        };
        if !matches!(written, Ok(Ok(()))) {
            let reason = match written {
                Ok(Err(e)) => e.to_string(),
                _ => "Journal write timed out".into(),
            };
            let mut message = format!("Storage failure: {reason}. Session stopped");
            // The journal says why it ends, in the room it keeps for that
            // (the limit leaves it), when it can still be written at all.
            // A write that timed out may still hold the file, and the session
            // stops within one write's limit: the closing records get what
            // is left of it.
            let closed = matches!(
                timeout_at(deadline, async {
                    journal
                        .append_closing("error", json!(format!("{message}.")))
                        .await?;
                    journal.append_closing("stopped", Value::Null).await
                })
                .await,
                Ok(Ok(()))
            );
            message.push_str(if closed {
                "."
            } else {
                "; journal may have an incomplete tail."
            });
            let _ = timeout(LAST_WORDS, tx.send(Event::Error(message))).await;
            break;
        }
        if !deliver(&tx, event).await {
            // Stopping on a stalled interface is by design; doing it silently
            // is not. The journal says why the session ended.
            let reason = "The interface did not keep up with the vendor; session stopped.";
            let _ = timeout(
                JOURNAL_WRITE,
                journal.append_closing("error", json!(reason)),
            )
            .await;
            break;
        }
    }
    control.shutdown();
    // The driver's last events have nowhere to go: dropping the receiver lets
    // its final sends fail at once instead of waiting out their timeouts.
    drop(engine_events);
    if timeout(DRIVER_STOP, &mut driver).await.is_err() {
        driver.abort();
        let _ = driver.await;
    }
}

fn record(event: &Event) -> (&'static str, Value) {
    match event {
        Event::Skills(skills) => {
            let skills: Vec<Value> = skills
                .iter()
                .map(|s| json!({"name":s.name,"description":s.description,"aliases":s.aliases}))
                .collect();
            ("skills", json!(skills))
        }
        Event::Models(models) => {
            let models: Vec<Value> = models
                .iter()
                .map(|m| {
                    json!({
                        "selection": m.selection,
                        "id": m.id,
                        "name": m.name,
                        "description": m.description,
                    })
                })
                .collect();
            ("models", json!(models))
        }
        Event::ModelSelected(id) => ("model_selected", json!(id)),
        Event::ModeChanged(mode) => ("mode", json!(mode.label())),
        Event::Effort(level) => ("effort", json!(level)),
        Event::Ready { session } => ("ready", json!(session)),
        Event::User(text) => ("user", json!(text)),
        Event::Started => ("started", Value::Null),
        Event::Text(text) => ("text", json!(text)),
        Event::Tool(call) => (
            "tool",
            json!({
                "id":call.id,"name":call.name,"target":call.target,
                "phase":call.phase.as_str(),"detail":call.detail}),
        ),
        Event::Approval {
            id,
            detail,
            summary,
        } => (
            "approval",
            json!({"id":id,"detail":detail,"summary":{
                "action":summary.action,"command":summary.command,"files":summary.files,
                "cwd":summary.cwd,"scope":summary.scope}}),
        ),
        Event::ApprovalClosed(id) => ("approval_closed", json!(id)),
        Event::Usage(text) => ("usage", json!(text)),
        Event::Background(tasks) => ("background", json!(tasks)),
        Event::Finished { outcome } => ("finished", json!(outcome.as_str())),
        Event::Hook {
            name,
            event,
            outcome,
            detail,
        } => {
            let mut data =
                json!({"name":name,"event":event,"outcome":outcome.as_str(),"detail":detail});
            if let Some(decision) = outcome.decision() {
                data["decision"] = json!(decision);
            }
            ("hook", data)
        }
        Event::Notice(text) => ("notice", json!(text)),
        Event::Error(text) => ("error", json!(text)),
        Event::Stopped => ("stopped", Value::Null),
    }
}

/// Export a bounded journal snapshot without overwriting any existing file.
///
/// # Errors
///
/// Fails if the journal cannot be read, or `target` exists or cannot be
/// written.
pub async fn export_journal(
    source: &std::path::Path,
    target: &std::path::Path,
) -> Result<(), ExportError> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let read = |error| ExportError::Read {
        path: source.to_owned(),
        error,
    };
    let input = tokio::fs::File::open(source).await.map_err(read)?;
    let size = input.metadata().await.map_err(read)?.len();
    let mut output =
        octet_store::create_private(target)
            .await
            .map_err(|error| ExportError::Create {
                path: target.to_owned(),
                error,
            })?;
    let copied = async {
        tokio::io::copy(&mut input.take(size), &mut output).await?;
        output.flush().await?;
        output.sync_data().await
    }
    .await;
    if let Err(error) = copied {
        // A partial copy would look like a real export, and a retry to the
        // same path would then fail.
        drop(output);
        let _ = tokio::fs::remove_file(target).await;
        return Err(ExportError::Write {
            path: target.to_owned(),
            error,
        });
    }
    Ok(())
}

mod error;
pub use error::{ExportError, GoalError, SelectionError, SessionError};
pub mod background;
pub mod catalog;
pub mod goal;
pub mod model;
pub mod remote;
pub mod sessions;
pub mod skills;
pub use octet_store::JournalSummary;
pub use sessions::{RecentSession, recent_sessions, recent_sessions_in};

pub use octet_engine::live::{ModelInfo, SkillInfo};

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_claude_header_records_its_sign_in() {
        let mut config = Config::new(Engine::CLAUDE, "claude", "/work");
        assert_eq!(header(&config)["auth"], "subscription");
        config.auth = Auth::Key;
        assert_eq!(header(&config)["auth"], "key");
    }
    #[test]
    fn other_headers_have_no_auth() {
        let mut config = Config::new(Engine::CODEX, "codex", "/work");
        config.auth = Auth::Key;
        assert!(header(&config).get("auth").is_none());
    }
    #[test]
    fn a_hook_record_names_its_outcome_and_decision() {
        let hook = |outcome| Event::Hook {
            name: "PreToolUse:Bash".into(),
            event: "PreToolUse".into(),
            outcome,
            detail: String::new(),
        };
        let decided = event_json(&hook(HookOutcome::Decided("allow".into())));
        assert_eq!(decided["type"], "hook");
        assert_eq!(decided["data"]["outcome"], "decided");
        assert_eq!(decided["data"]["decision"], "allow");
        let ran = event_json(&hook(HookOutcome::Ran));
        assert_eq!(ran["data"]["outcome"], "ran");
        assert!(ran["data"].get("decision").is_none(), "{ran}");
    }

    #[test]
    fn a_tool_call_and_an_approval_journal_their_fields() {
        let call = Event::Tool(ToolCall {
            id: "t1".into(),
            name: "Bash".into(),
            target: "ls".into(),
            phase: ToolPhase::Failed,
            detail: "exit 2".into(),
        });
        assert_eq!(
            event_json(&call)["data"],
            json!({"id":"t1","name":"Bash","target":"ls","phase":"failed","detail":"exit 2"})
        );
        let summary = ApprovalSummary {
            command: Some("ls".into()),
            ..ApprovalSummary::new("Run a shell command")
        };
        let approval = Event::Approval {
            id: 3,
            detail: "{}".into(),
            summary,
        };
        let data = &event_json(&approval)["data"];
        assert_eq!(data["summary"]["action"], "Run a shell command");
        assert_eq!(data["summary"]["command"], "ls");
        assert_eq!(data["summary"]["scope"], APPROVAL_SCOPE);
    }

    #[tokio::test]
    async fn a_failed_export_leaves_no_file() {
        let temp = octet_testkit::TempDir::new("octet-core-export");
        std::fs::create_dir_all(temp.path()).unwrap();
        // A directory opens, but reading it fails mid-copy.
        let source = temp.path().join("not-a-journal");
        std::fs::create_dir_all(&source).unwrap();
        let target = temp.path().join("export.jsonl");
        assert!(export_journal(&source, &target).await.is_err());
        assert!(!target.exists(), "a partial export was left behind");
    }
    #[tokio::test]
    async fn a_consumer_stall_is_journaled() {
        let temp = octet_testkit::TempDir::new("octet-core-stall");
        let journal = Journal::create(temp.path()).await.unwrap();
        let path = journal.path().to_path_buf();
        let config = Config::new(Engine::DEMO, "demo", temp.path());
        let (handle, _driver_events, driver) = octet_engine::live::spawn(config);
        let (engine_tx, engine_rx) = mpsc::channel(8);
        // The interface takes one event and then never reads again.
        let (tx, _never_read) = mpsc::channel(1);
        let pump = tokio::spawn(pump(engine_rx, journal, tx, handle, driver));
        for text in ["a", "b", "c"] {
            let _ = engine_tx.send(Event::Text(text.into())).await;
        }
        tokio::time::timeout(Duration::from_secs(10), pump)
            .await
            .expect("the pump stopped")
            .unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        let last: Value = serde_json::from_str(text.lines().last().unwrap()).unwrap();
        assert_eq!(last["type"], "error", "{text}");
        assert!(
            last["data"].as_str().unwrap().contains("did not keep up"),
            "{last}"
        );
    }
    #[tokio::test]
    async fn a_journal_stopped_by_its_limit_says_why() {
        let temp = octet_testkit::TempDir::new("octet-core-cap");
        let journal = Journal::create(temp.path()).await.unwrap();
        let path = journal.path().to_path_buf();
        let config = Config::new(Engine::DEMO, "demo", temp.path());
        let (handle, _driver_events, driver) = octet_engine::live::spawn(config);
        let (engine_tx, engine_rx) = mpsc::channel(8);
        let (tx, mut rx) = mpsc::channel(8);
        let pump = tokio::spawn(pump(engine_rx, journal, tx, handle, driver));
        tokio::spawn(async move {
            let chunk = "x".repeat(1024 * 1024);
            while engine_tx.send(Event::Text(chunk.clone())).await.is_ok() {}
        });
        let reader = tokio::spawn(async move {
            let mut last = None;
            while let Some(event) = rx.recv().await {
                last = Some(event);
            }
            last
        });
        tokio::time::timeout(Duration::from_secs(30), pump)
            .await
            .expect("the pump stopped")
            .unwrap();
        let last = reader.await.unwrap();
        // Its last records were written: the journal's tail is whole. It
        // says once that the session stopped.
        assert!(
            matches!(&last, Some(Event::Error(error))
                if error.contains("64 MiB")
                    && !error.contains("incomplete tail")
                    && error.to_lowercase().matches("session stopped").count() == 1),
            "{last:?}"
        );
        let text = std::fs::read_to_string(&path).unwrap();
        let tail: Vec<Value> = text
            .lines()
            .rev()
            .take(2)
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(tail[0]["type"], "stopped", "{:?}", tail[0]["type"]);
        assert_eq!(tail[1]["type"], "error", "{:?}", tail[1]["type"]);
        assert!(
            tail[1]["data"]
                .as_str()
                .unwrap()
                .contains("64 MiB session journal limit"),
            "{}",
            tail[1]["data"]
        );
    }
    #[test]
    fn a_journal_write_that_hangs_stops_the_session_within_one_write_limit() {
        // One blocking thread, held: the journal's writes wait behind it, as
        // they would on a disk that has stopped answering.
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .max_blocking_threads(1)
            .enable_all()
            .build()
            .unwrap();
        let temp = octet_testkit::TempDir::new("octet-core-hung");
        let (elapsed, last) = runtime.block_on(async {
            let journal = Journal::create(temp.path()).await.unwrap();
            let config = Config::new(Engine::DEMO, "demo", temp.path());
            let (handle, _driver_events, driver) = octet_engine::live::spawn(config);
            let (engine_tx, engine_rx) = mpsc::channel(8);
            let (tx, mut rx) = mpsc::channel(8);
            let (held_tx, held_rx) = std::sync::mpsc::channel::<()>();
            tokio::task::spawn_blocking(move || {
                let _ = held_rx.recv_timeout(Duration::from_secs(20));
            });
            let started = tokio::time::Instant::now();
            let pump = tokio::spawn(pump(engine_rx, journal, tx, handle, driver));
            engine_tx.send(Event::Text("a".into())).await.unwrap();
            let mut last = None;
            while let Some(event) = rx.recv().await {
                last = Some(event);
            }
            pump.await.unwrap();
            let elapsed = started.elapsed();
            drop(held_tx);
            (elapsed, last)
        });
        runtime.shutdown_timeout(Duration::from_secs(1));
        assert!(
            matches!(&last, Some(Event::Error(error)) if error.contains("incomplete tail")),
            "{last:?}"
        );
        assert!(
            elapsed < JOURNAL_WRITE + LAST_WORDS,
            "the session took {elapsed:?} to stop"
        );
    }
    /// A journal filled to `room` bytes short of the room kept for the
    /// records that end a session, and its path.
    async fn nearly_full_journal(dir: &Path, room: u64) -> (Journal, PathBuf) {
        const LIMIT: u64 = 64 * 1024 * 1024;
        const CLOSING_ROOM: u64 = 16 * 1024;
        let mut journal = Journal::create(dir).await.unwrap();
        let path = journal.path().to_path_buf();
        let size = || std::fs::metadata(&path).unwrap().len();
        let chunk = "x".repeat(1024 * 1024);
        while size() + 2 * 1024 * 1024 < LIMIT {
            journal.append("text", json!(chunk), false).await.unwrap();
        }
        // A record's frame around its text: write one and measure it.
        let before = size();
        journal.append("text", json!(""), false).await.unwrap();
        let frame = size() - before;
        let fill = LIMIT - CLOSING_ROOM - room - size() - frame;
        let text = "x".repeat(usize::try_from(fill).unwrap());
        journal.append("text", json!(text), false).await.unwrap();
        assert_eq!(size(), LIMIT - CLOSING_ROOM - room);
        (journal, path)
    }
    #[tokio::test]
    async fn a_session_that_ends_in_the_journals_last_room_ends_normally() {
        let temp = octet_testkit::TempDir::new("octet-core-last-room");
        // Too little room left under the kept room for a `finished` record.
        let (journal, path) = nearly_full_journal(temp.path(), 8).await;
        let config = Config::new(Engine::DEMO, "demo", temp.path());
        let (handle, _driver_events, driver) = octet_engine::live::spawn(config);
        let (engine_tx, engine_rx) = mpsc::channel(8);
        let (tx, mut rx) = mpsc::channel(8);
        let pump = tokio::spawn(pump(engine_rx, journal, tx, handle, driver));
        engine_tx
            .send(Event::Finished {
                outcome: octet_engine::live::Outcome::Completed,
            })
            .await
            .unwrap();
        engine_tx.send(Event::Stopped).await.unwrap();
        drop(engine_tx);
        let mut events = Vec::new();
        while let Some(event) = rx.recv().await {
            events.push(event);
        }
        tokio::time::timeout(Duration::from_secs(10), pump)
            .await
            .expect("the pump stopped")
            .unwrap();
        assert!(
            matches!(events.as_slice(), [Event::Finished { .. }, Event::Stopped]),
            "{events:?}"
        );
        let text = std::fs::read_to_string(&path).unwrap();
        let kinds: Vec<String> = text
            .lines()
            .rev()
            .take(2)
            .map(|line| serde_json::from_str::<Value>(line).unwrap()["type"].to_string())
            .collect();
        assert_eq!(kinds, [r#""stopped""#, r#""finished""#]);
    }
    #[tokio::test]
    async fn a_vendor_error_that_ends_a_session_in_the_journals_last_room_is_shown() {
        let temp = octet_testkit::TempDir::new("octet-core-last-error");
        let (journal, path) = nearly_full_journal(temp.path(), 8).await;
        let config = Config::new(Engine::DEMO, "demo", temp.path());
        let (handle, _driver_events, driver) = octet_engine::live::spawn(config);
        let (engine_tx, engine_rx) = mpsc::channel(8);
        let (tx, mut rx) = mpsc::channel(8);
        let pump = tokio::spawn(pump(engine_rx, journal, tx, handle, driver));
        let reason = "Codex exited unexpectedly";
        engine_tx.send(Event::Error(reason.into())).await.unwrap();
        engine_tx.send(Event::Stopped).await.unwrap();
        drop(engine_tx);
        let mut events = Vec::new();
        while let Some(event) = rx.recv().await {
            events.push(event);
        }
        tokio::time::timeout(Duration::from_secs(10), pump)
            .await
            .expect("the pump stopped")
            .unwrap();
        assert!(
            matches!(events.as_slice(), [Event::Error(error), Event::Stopped] if error == reason),
            "{events:?}"
        );
        let text = std::fs::read_to_string(&path).unwrap();
        let tail: Vec<Value> = text
            .lines()
            .rev()
            .take(2)
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(tail[0]["type"], "stopped");
        assert_eq!(tail[1]["data"], reason);
    }
    #[tokio::test]
    async fn a_skills_list_is_journaled_only_when_it_changes() {
        let temp = octet_testkit::TempDir::new("octet-core-skills");
        let journal = Journal::create(temp.path()).await.unwrap();
        let path = journal.path().to_path_buf();
        let config = Config::new(Engine::DEMO, "demo", temp.path());
        let (handle, _driver_events, driver) = octet_engine::live::spawn(config);
        let (engine_tx, engine_rx) = mpsc::channel(8);
        let (tx, mut rx) = mpsc::channel(16);
        let pump = tokio::spawn(pump(engine_rx, journal, tx, handle, driver));
        let skill = |name: &str| SkillInfo {
            name: name.into(),
            description: "a skill".into(),
            aliases: Vec::new(),
            argument_hint: String::new(),
            path: None,
        };
        // A mode change and a reconnect each list the same skills again.
        for skills in [
            vec![skill("a")],
            vec![skill("a")],
            vec![skill("a"), skill("b")],
            vec![skill("a"), skill("b")],
        ] {
            engine_tx.send(Event::Skills(skills)).await.unwrap();
        }
        drop(engine_tx);
        let mut delivered = 0;
        while let Some(event) = rx.recv().await {
            delivered += usize::from(matches!(event, Event::Skills(_)));
        }
        pump.await.unwrap();
        // The interface still gets every list.
        assert_eq!(delivered, 4);
        let text = std::fs::read_to_string(&path).unwrap();
        let journaled = text
            .lines()
            .filter(|line| line.contains(r#""type":"skills""#))
            .count();
        assert_eq!(journaled, 2, "{text}");
    }
    #[tokio::test]
    async fn a_closed_receiver_is_not_a_delivery() {
        let (tx, rx) = mpsc::channel(1);
        drop(rx);
        assert!(!deliver(&tx, Event::Started).await);
        let (tx, mut rx) = mpsc::channel(1);
        assert!(deliver(&tx, Event::Started).await);
        assert!(matches!(rx.recv().await, Some(Event::Started)));
    }
}
