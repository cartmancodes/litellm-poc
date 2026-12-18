//! Work that reads the disk or runs programs, kept off the event loop so
//! vendor events and approvals keep flowing. One job runs at a time. A job
//! outlives a reconnect (it moves to the next interface); on quit only an
//! export is waited for, so it is never cut short. A job a phone asked for
//! (an `/export`) carries its [`Asker`], who is answered when it ends.
use crate::{app::App, pairing::Control, remote};
use octet_core::{ExportError, RecentSession};
use std::{
    future::Future,
    path::{Path, PathBuf},
    pin::Pin,
    time::Duration,
};
use tokio::task::JoinHandle;

/// How long quitting waits for an export.
pub(crate) const GRACE: Duration = Duration::from_secs(5);

/// What a finished job reports.
pub(crate) enum Done {
    /// Where the hub stands, for plain `/remote-control`.
    Remote(remote::HubState),
    /// A pairing opened on the hub; its link is shown once, in the transcript only.
    Pair(remote::Opened),
    Sessions(Vec<RecentSession>),
    /// What `/auth` says about the stored key, and the interface it was read
    /// for: a reconnect may have moved the job to another session or sign-in
    /// by the time it ends, and then it says nothing.
    Auth {
        journal: PathBuf,
        note: String,
    },
    Exported {
        path: PathBuf,
        /// How many journals went into it, one per connection.
        journals: usize,
        /// How many earlier journals were gone and are not in it.
        skipped: usize,
        result: Result<(), ExportError>,
    },
}

/// What a failed export says before the reason; the desk's job and a phone's `export` share it.
pub(crate) const EXPORT_FAILED: &str = "Export failed: ";

/// The words for a failed export.
pub(crate) fn export_failure(error: &octet_core::ExportError) -> String {
    format!("{EXPORT_FAILED}{error}")
}

/// What an export says of the earlier journals that were gone, after its other words.
pub(crate) fn skipped_words(skipped: usize) -> String {
    match skipped {
        0 => String::new(),
        1 => ". An earlier journal was missing and is not in it".into(),
        n => format!(". {n} earlier journals were missing and are not in it"),
    }
}

/// A phone that asked for a job, to be answered when it ends: the hub connection it came on,
/// the hub's req, and the device's name for the desk's note.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Asker {
    pub(crate) peer: u64,
    pub(crate) req: u64,
    pub(crate) by: String,
}

/// A job a command asked for: its name for the status line, and its work.
pub(crate) struct Job {
    pub(crate) label: &'static str,
    /// Quitting waits for it (an export: cut short, it would leave a
    /// partial file); other jobs are abandoned.
    pub(crate) must_finish: bool,
    pub(crate) work: Pin<Box<dyn Future<Output = Done> + Send>>,
    /// The phone that asked for it, if one did.
    pub(crate) asker: Option<Asker>,
}

impl Job {
    /// Where the hub at `control` stands, for plain `/remote-control`.
    pub(crate) fn remote(control: impl Control + Send + Sync + 'static) -> Self {
        Self {
            label: "Asking the hub…",
            must_finish: false,
            asker: None,
            work: Box::pin(async move { Done::Remote(remote::status(&control).await) }),
        }
    }
    /// A pairing opened on the hub at `control`, for `/remote-control pair`.
    pub(crate) fn pair(control: impl Control + Send + Sync + 'static) -> Self {
        Self {
            label: "Opening a pairing…",
            must_finish: false,
            asker: None,
            work: Box::pin(async move { Done::Pair(remote::open(control).await) }),
        }
    }
    /// The journals beside this one, for `/sessions`.
    pub(crate) fn sessions(directory: PathBuf, workspace: PathBuf, limit: usize) -> Self {
        Self {
            label: "Reading recent sessions…",
            must_finish: false,
            asker: None,
            work: Box::pin(async move {
                Done::Sessions(octet_core::recent_sessions(&directory, &workspace, limit).await)
            }),
        }
    }
    /// The stored key's redacted form (or why there is none), for `/auth` in key mode.
    pub(crate) fn auth(data_dir: PathBuf, journal: PathBuf) -> Self {
        Self {
            label: "Reading the stored key…",
            must_finish: false,
            asker: None,
            work: Box::pin(async move {
                // The keychain tool may take a moment: off the event loop.
                let note =
                    tokio::task::spawn_blocking(move || crate::commands::stored_key(&data_dir))
                        .await
                        .unwrap_or_else(|error| {
                            format!("Claude sign-in: key. The key couldn't be read: {error}")
                        });
                Done::Auth { journal, note }
            }),
        }
    }
    /// A copy of the conversation's `journals`, oldest first, for `/export`.
    pub(crate) fn export(journals: Vec<PathBuf>, path: PathBuf) -> Self {
        Self {
            label: "Exporting the journal…",
            must_finish: true,
            asker: None,
            work: Box::pin(async move {
                let (result, skipped) = match export_all(&journals, &path).await {
                    Ok(skipped) => (Ok(()), skipped),
                    Err(error) => (Err(error), 0),
                };
                Done::Exported {
                    path,
                    journals: journals.len() - skipped,
                    skipped,
                    result,
                }
            }),
        }
    }
}

/// Writes `journals` to a new owner-only file at `path` (never an existing
/// one, nor through a link), one after another through that one handle, and
/// says how many earlier journals were skipped for being gone. Each journal is
/// copied as far as it reached when the export began, and a part whose last
/// record was cut short gets a newline, so the next part's records start on
/// their own lines. Only one journal is open at a time, however many
/// connections the conversation had. A failure leaves no file.
async fn export_all(journals: &[PathBuf], path: &Path) -> Result<usize, ExportError> {
    let read = |source: &Path| {
        let source = source.to_owned();
        move |error| ExportError::Read {
            path: source,
            error,
        }
    };
    // The snapshot: every journal's size, before any copying. The last is the
    // one still being written, so it must be there; an earlier one that was
    // deleted or rotated away is left out.
    let mut parts = Vec::with_capacity(journals.len());
    let mut skipped = 0;
    for (index, journal) in journals.iter().enumerate() {
        match tokio::fs::metadata(journal).await {
            Ok(meta) => parts.push((journal, meta.len())),
            Err(error)
                if error.kind() == std::io::ErrorKind::NotFound && index + 1 < journals.len() =>
            {
                skipped += 1;
            }
            Err(error) => return Err(read(journal)(error)),
        }
    }
    let mut output =
        octet_store::create_private(path)
            .await
            .map_err(|error| ExportError::Create {
                path: path.to_owned(),
                error,
            })?;
    let copied = copy_parts(parts, &mut output).await;
    if copied.is_err() {
        // A partial copy would look like a real export, and a retry to the
        // same path would then fail.
        drop(output);
        let _ = tokio::fs::remove_file(path).await;
    }
    copied
        .map(|gone| skipped + gone)
        .map_err(|(source, error)| match source {
            Some(source) => ExportError::Read {
                path: source.to_owned(),
                error,
            },
            None => ExportError::Write {
                path: path.to_owned(),
                error,
            },
        })
}

/// Copies each part to `output`, a newline first where the part before it did
/// not end with one, and says how many earlier parts were gone by the time
/// they were opened. Each is opened and closed in turn. An error names the
/// journal it came from, or none for a write.
async fn copy_parts<'a>(
    parts: Vec<(&'a PathBuf, u64)>,
    output: &mut tokio::fs::File,
) -> Result<usize, (Option<&'a Path>, std::io::Error)> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let written = |error| (None, error);
    let mut last = None;
    let mut skipped = 0;
    let mut buffer = vec![0; 64 * 1024];
    let count = parts.len();
    for (index, (journal, size)) in parts.into_iter().enumerate() {
        let input = match tokio::fs::File::open(journal).await {
            Ok(input) => input,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound && index + 1 < count => {
                skipped += 1;
                continue;
            }
            Err(error) => return Err((Some(journal.as_path()), error)),
        };
        if last.is_some_and(|byte| byte != b'\n') {
            output.write_all(b"\n").await.map_err(written)?;
            last = Some(b'\n');
        }
        let mut input = input.take(size);
        loop {
            let n = input
                .read(&mut buffer)
                .await
                .map_err(|error| (Some(journal.as_path()), error))?;
            if n == 0 {
                break;
            }
            output.write_all(&buffer[..n]).await.map_err(written)?;
            last = Some(buffer[n - 1]);
        }
    }
    output.flush().await.map_err(written)?;
    output.sync_data().await.map_err(written)?;
    Ok(skipped)
}

/// The job running off the loop.
pub(crate) struct Running {
    pub(crate) label: &'static str,
    must_finish: bool,
    task: JoinHandle<Done>,
    asker: Option<Asker>,
}

impl Running {
    pub(crate) fn spawn(job: Job) -> Self {
        Self {
            label: job.label,
            must_finish: job.must_finish,
            task: tokio::spawn(job.work),
            asker: job.asker,
        }
    }
    /// The phone that asked for it, to be answered now that it ended.
    pub(crate) fn into_asker(self) -> Option<Asker> {
        self.asker
    }
    /// Waits for the job to end.
    pub(crate) async fn wait(&mut self) -> Ended {
        match (&mut self.task).await {
            Ok(done) => Ended::Done(done),
            Err(error) => Ended::Failed(error.to_string()),
        }
    }
}

/// How a job ended.
pub(crate) enum Ended {
    Done(Done),
    /// The task panicked or was cancelled.
    Failed(String),
    /// It outlived its session's grace period and was stopped.
    Stopped(&'static str),
}

/// Waits up to `grace` for `running` to end, stopping it after that.
pub(crate) async fn finish(running: Option<Running>, grace: Duration) -> Option<Ended> {
    let mut running = running?;
    Some(
        if let Ok(ended) = tokio::time::timeout(grace, running.wait()).await {
            ended
        } else {
            running.task.abort();
            Ended::Stopped(running.label)
        },
    )
}

/// Quitting: waits up to `GRACE` for a job that must finish (an export),
/// and stops any other at once. Nothing is left to show the result.
pub(crate) async fn on_quit(running: Option<Running>) {
    match running {
        Some(running) if running.must_finish => {
            let _ = finish(Some(running), GRACE).await;
        }
        Some(running) => running.task.abort(),
        None => {}
    }
}

/// Shows how a job ended.
pub(crate) fn apply(app: &mut App, ended: Ended) {
    let done = match ended {
        Ended::Done(done) => done,
        Ended::Failed(error) => return app.error(format!("A background task failed: {error}")),
        Ended::Stopped(label) => {
            return app.error(format!("{label} did not finish in time and was stopped"));
        }
    };
    match done {
        Done::Remote(state) => {
            let report = remote::report(&state, app.remote_off.as_deref());
            app.note(report.as_str());
            // The status line, one row high, gets the report on one line.
            app.hint(report.replace('\n', " · "));
        }
        Done::Pair(opened) => remote::show(app, opened),
        Done::Sessions(listed) => crate::commands::show_sessions(app, listed),
        // Only for the session and sign-in it was read for: after a switch
        // or a reconnect the note would be about something else.
        Done::Auth { journal, note } => {
            if app.conn.engine == octet_core::Engine::CLAUDE
                && app.conn.auth == octet_core::Auth::Key
                && app.conn.journal == journal
            {
                app.note(note);
            }
        }
        Done::Exported {
            path,
            journals,
            skipped,
            result,
        } => match result {
            Ok(()) if journals > 1 => app.note(format!(
                "Exported the conversation's journals, from its {journals} connections, \
                 to {}{}",
                path.display(),
                skipped_words(skipped)
            )),
            Ok(()) => app.note(format!(
                "Exported journal to {}{}",
                path.display(),
                skipped_words(skipped)
            )),
            Err(error) => app.error(export_failure(&error)),
        },
    }
}
