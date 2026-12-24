//! Append-only, owner-only session journals: one JSONL file per connection.
#![forbid(unsafe_code)]
use std::{
    io,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::{
    fs::{self, File, OpenOptions},
    io::{AsyncSeekExt, AsyncWriteExt},
};
const LIMIT: u64 = 64 * 1024 * 1024;
/// The end of the journal that only the records ending a turn or a session
/// may use ([`Journal::append_closing`]), so a session that ends there ends
/// normally, and a journal stopped by its limit still says why.
const CLOSING_ROOM: u64 = 16 * 1024;
/// The journal record format, written in every record.
pub const FORMAT: &str = "octet-preview-1";
/// Creates `path` and any missing parents, owner-only (0700), so the names of
/// journals and goal files are private too.
///
/// # Errors
///
/// Fails if a directory cannot be created.
pub async fn create_private_dir(path: &Path) -> io::Result<()> {
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(path)
        .await
}
/// Opens a new owner-only file for writing; fails if `path` exists.
///
/// # Errors
///
/// Fails if `path` exists or cannot be created.
pub async fn create_private(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
        .await
}
/// Makes `directory`'s entries durable: a file created or renamed in it
/// survives a power loss only once its directory is synced too.
///
/// # Errors
///
/// Fails if the directory cannot be opened or synced.
pub async fn sync_directory(directory: &Path) -> io::Result<()> {
    File::open(directory).await?.sync_all().await
}
/// What [`make_durable`] makes durable.
#[derive(Clone, Copy)]
enum Durable {
    /// A journal's records.
    Records,
    /// A directory's entries: a journal created in it.
    Entries,
}
/// Makes what was written to `file` (a journal, or the directory it was
/// created in) durable, off the async threads.
///
/// On Apple platforms that is an ordering barrier (`F_BARRIERFSYNC`): the
/// records reach the drive before anything written after them, so neither
/// an Octet crash nor a system crash can lose them, but they are not forced
/// out of the drive's cache, which takes milliseconds, and a power cut can
/// lose the last of them. Elsewhere it is `sync_data` for records and
/// `sync_all` for a directory, which on Linux is already that cheap.
async fn make_durable(file: &File, what: Durable) -> io::Result<()> {
    #[cfg(target_vendor = "apple")]
    {
        use std::os::fd::AsFd;
        match what {
            Durable::Records | Durable::Entries => {
                let file = std::fs::File::from(file.as_fd().try_clone_to_owned()?);
                tokio::task::spawn_blocking(move || octet_proc::disk::barrier_sync(&file))
                    .await
                    .map_err(io::Error::other)?
            }
        }
    }
    #[cfg(not(target_vendor = "apple"))]
    match what {
        Durable::Records => file.sync_data().await,
        Durable::Entries => file.sync_all().await,
    }
}
/// One session's append-only JSONL record, owner-only and capped at 64 MiB.
#[derive(Debug)]
pub struct Journal {
    file: File,
    path: PathBuf,
    bytes: u64,
    sequence: u64,
    /// A write began and did not finish (it failed, or was given up on):
    /// part of its record may follow the last whole one.
    torn: bool,
}
impl Journal {
    /// Creates a new journal in `directory`, named by time, process ID and a
    /// per-process count, so two sessions never share one.
    ///
    /// # Errors
    ///
    /// Fails if `directory` cannot be created or the file cannot be opened.
    pub async fn create(directory: &Path) -> io::Result<Self> {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        create_private_dir(directory).await?;
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(io::Error::other)?
            .as_nanos();
        let count = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let path = directory.join(format!(
            "session-{nonce}-{}-{count}.jsonl",
            std::process::id()
        ));
        let file = create_private(&path).await?;
        make_durable(&File::open(directory).await?, Durable::Entries).await?;
        Ok(Self {
            file,
            path,
            bytes: 0,
            sequence: 0,
            torn: false,
        })
    }
    /// Appends one record of type `kind`; `durable` also flushes it to disk,
    /// for records that must survive a crash (turn ends, shutdown). The last
    /// 16 KiB under the limit are kept for [`Journal::append_closing`].
    ///
    /// # Errors
    ///
    /// Fails if the write fails or would take the journal past 64 MiB, less
    /// that room.
    pub async fn append(
        &mut self,
        kind: &str,
        data: serde_json::Value,
        durable: bool,
    ) -> io::Result<()> {
        self.write(kind, data, durable, LIMIT - CLOSING_ROOM).await
    }
    /// Appends, durably, one of the records that end a turn or a session
    /// (`finished`, `stopped`, or why it stopped), which may use the room
    /// [`Journal::append`] leaves under the limit.
    ///
    /// # Errors
    ///
    /// Fails if the write fails or would take the journal past 64 MiB.
    pub async fn append_closing(&mut self, kind: &str, data: serde_json::Value) -> io::Result<()> {
        self.write(kind, data, true, LIMIT).await
    }
    async fn write(
        &mut self,
        kind: &str,
        data: serde_json::Value,
        durable: bool,
        limit: u64,
    ) -> io::Result<()> {
        let value =
            serde_json::json!({"format":FORMAT,"seq":self.sequence,"type":kind,"data":data});
        let mut bytes = serde_json::to_vec(&value)?;
        bytes.push(b'\n');
        if self.bytes + bytes.len() as u64 > limit {
            return Err(io::Error::other("64 MiB session journal limit reached"));
        }
        // What a failed write left of its record goes, so this one starts
        // a line of its own.
        if self.torn {
            self.file.set_len(self.bytes).await?;
            self.file.seek(io::SeekFrom::Start(self.bytes)).await?;
        }
        self.torn = true;
        // tokio's `write_all` only queues the bytes; `flush` waits for the
        // write and reports its error, which `sync_data` alone would not.
        self.file.write_all(&bytes).await?;
        self.file.flush().await?;
        self.torn = false;
        self.bytes += bytes.len() as u64;
        self.sequence += 1;
        if durable {
            make_durable(&self.file, Durable::Records).await?;
        }
        Ok(())
    }
    /// Where the journal is on disk.
    pub fn path(&self) -> &Path {
        &self.path
    }
}
/// How much of a journal [`read_summary`] reads.
const SUMMARY_BYTES: u64 = 64 * 1024;
/// How much of a longer journal's end [`read_summary`] reads for its latest
/// prompt.
const TAIL_BYTES: u64 = 256 * 1024;
/// When the journal at `path` was created, in nanoseconds since the Unix
/// epoch, from its name (`session-<nanos>-<pid>[-<count>].jsonl`); `None`
/// for any other name.
pub fn journal_stamp(path: &Path) -> Option<u64> {
    path.file_name()?
        .to_str()?
        .strip_prefix("session-")?
        .strip_suffix(".jsonl")?
        .split('-')
        .next()?
        .parse()
        .ok()
}
/// What a session browser shows for one journal.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JournalSummary {
    /// When the journal was created, from its file name.
    pub started: SystemTime,
    /// The provider's name, as the header recorded it.
    pub engine: String,
    /// The workspace the session ran in.
    pub cwd: PathBuf,
    /// The model requested, if any.
    pub model: Option<String>,
    /// The vendor session ID; empty if the vendor never named one.
    pub session: String,
    /// The first prompt the user sent, if any.
    pub first_prompt: Option<String>,
    /// The latest prompt the user sent, if any and if it is in the journal's
    /// last 256 KiB.
    pub last_prompt: Option<String>,
    /// How a Claude session was signed in to (`subscription` or `key`), as
    /// the header recorded it; `None` when it did not.
    pub auth: Option<String>,
}
/// Summarises the journal at `path` from at most its first 64 KiB, and its
/// latest prompt from at most its last 256 KiB. `None` if it is not a
/// journal: a name other than `session-<nanos>-<pid>.jsonl`, or a first
/// record that is not a session header.
///
/// Reading stops at the first line that does not parse (a torn tail), or at
/// 64 KiB. The session is the last one named in that window: Claude names a
/// new or forked session only with its first turn.
pub async fn read_summary(path: &Path) -> Option<JournalSummary> {
    let (mut file, read, complete, mut summary) = read_window(path).await?;
    // A longer journal's latest prompt is near its end, not in the window.
    if let Ok(metadata) = file.metadata().await
        && metadata.len() > read
    {
        let earlier = summary.last_prompt.take();
        summary.last_prompt = latest_prompt(&mut file, metadata.len(), complete, earlier).await;
    }
    Some(summary)
}
/// [`read_summary`] from the journal's first 64 KiB only: its header and the
/// session it names, never its tail, so scanning every journal stays cheap.
/// `last_prompt` is the latest one in that window.
pub async fn read_head(path: &Path) -> Option<JournalSummary> {
    read_window(path).await.map(|(_, _, _, summary)| summary)
}
/// The open journal, how many bytes its window read, how many of them were
/// whole lines, and the summary of that window.
async fn read_window(path: &Path) -> Option<(File, u64, u64, JournalSummary)> {
    use tokio::io::AsyncReadExt;
    let nanos = journal_stamp(path)?;
    let mut file = File::open(path).await.ok()?;
    let mut bytes = Vec::new();
    (&mut file)
        .take(SUMMARY_BYTES)
        .read_to_end(&mut bytes)
        .await
        .ok()?;
    // Only whole lines: the last one may be cut by the limit or a crash.
    let complete = bytes.iter().rposition(|&b| b == b'\n').map_or(0, |i| i + 1);
    let mut records = bytes[..complete]
        .split(|&b| b == b'\n')
        .map_while(|line| serde_json::from_slice::<serde_json::Value>(line).ok());
    let header = records.next()?;
    if header["format"] != FORMAT || header["type"] != "session" {
        return None;
    }
    let data = &header["data"];
    let mut summary = JournalSummary {
        started: UNIX_EPOCH + std::time::Duration::from_nanos(nanos),
        engine: data["engine"].as_str()?.to_owned(),
        cwd: PathBuf::from(data["cwd"].as_str()?),
        model: data["model"].as_str().map(str::to_owned),
        session: String::new(),
        first_prompt: None,
        last_prompt: None,
        auth: data["auth"].as_str().map(str::to_owned),
    };
    for record in records {
        match (record["type"].as_str(), record["data"].as_str()) {
            (Some("ready"), Some(session)) if !session.is_empty() => {
                session.clone_into(&mut summary.session);
            }
            (Some("user"), Some(text)) => {
                if summary.first_prompt.is_none() {
                    summary.first_prompt = Some(text.to_owned());
                }
                summary.last_prompt = Some(text.to_owned());
            }
            _ => {}
        }
    }
    Some((file, bytes.len() as u64, complete as u64, summary))
}
/// The latest user prompt in the journal `file`, `length` bytes long, whose
/// summary window ended on a whole line at byte `read` with the prompt
/// `earlier`. Only the last [`TAIL_BYTES`] are read: `None` if the latest
/// is before them, since an earlier prompt is not the latest.
async fn latest_prompt(
    file: &mut File,
    length: u64,
    read: u64,
    earlier: Option<String>,
) -> Option<String> {
    use tokio::io::{AsyncReadExt, AsyncSeekExt};
    let start = length.saturating_sub(TAIL_BYTES).max(read);
    file.seek(io::SeekFrom::Start(start)).await.ok()?;
    let mut tail = Vec::new();
    file.take(TAIL_BYTES).read_to_end(&mut tail).await.ok()?;
    // Past the window's end the first line may be cut; a torn last line
    // does not parse.
    let covered = start == read;
    let whole = if covered {
        &tail[..]
    } else {
        let cut = tail.iter().position(|&b| b == b'\n')?;
        &tail[cut + 1..]
    };
    // From the end: the first user record found is the latest.
    let latest = whole
        .rsplit(|&b| b == b'\n')
        .filter_map(|line| serde_json::from_slice::<serde_json::Value>(line).ok())
        .filter(|record| record["format"] == FORMAT && record["type"] == "user")
        .find_map(|record| record["data"].as_str().map(str::to_owned));
    // With the window, the tail covers the journal: the window's is latest.
    latest.or(if covered { earlier } else { None })
}
#[cfg(test)]
mod tests {
    use super::*;
    /// Writes `lines` (records as `(type, data)`) to a journal named for
    /// `stamp` in `dir`, then `tail` unterminated.
    use octet_testkit::write_journal as journal_file;
    #[tokio::test]
    async fn a_full_journal_still_takes_the_records_that_say_why_it_stopped() {
        let temp = octet_testkit::TempDir::new("octet-store-full");
        let mut journal = Journal::create(temp.path()).await.unwrap();
        let chunk = serde_json::json!("x".repeat(1024 * 1024));
        let error = loop {
            if let Err(error) = journal.append("text", chunk.clone(), false).await {
                break error;
            }
        };
        assert!(error.to_string().contains("64 MiB"), "{error}");
        journal
            .append_closing("error", serde_json::json!(error.to_string()))
            .await
            .unwrap();
        journal
            .append_closing("stopped", serde_json::Value::Null)
            .await
            .unwrap();
        let text = std::fs::read_to_string(journal.path()).unwrap();
        assert!(text.len() as u64 <= LIMIT);
        let kinds: Vec<String> = text
            .lines()
            .rev()
            .take(2)
            .map(|line| {
                serde_json::from_str::<serde_json::Value>(line).unwrap()["type"].to_string()
            })
            .collect();
        assert_eq!(kinds, ["\"stopped\"", "\"error\""]);
    }
    #[tokio::test]
    async fn durable_records_read_back_whole_and_in_order_after_a_reopen() {
        let temp = octet_testkit::TempDir::new("octet-store-durable");
        let mut journal = Journal::create(temp.path()).await.unwrap();
        let path = journal.path().to_path_buf();
        journal
            .append("session", serde_json::json!({"engine":"codex"}), true)
            .await
            .unwrap();
        for n in 0..5 {
            journal
                .append("text", serde_json::json!(format!("t{n}")), false)
                .await
                .unwrap();
            journal
                .append_closing("finished", serde_json::json!("completed"))
                .await
                .unwrap();
        }
        journal
            .append_closing("stopped", serde_json::Value::Null)
            .await
            .unwrap();
        drop(journal);
        let text = tokio::fs::read_to_string(&path).await.unwrap();
        let records: Vec<serde_json::Value> = text
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(records.len(), 12, "{text}");
        for (seq, record) in records.iter().enumerate() {
            assert_eq!(record["seq"], seq, "{record}");
            assert_eq!(record["format"], FORMAT);
        }
        assert_eq!(records[0]["type"], "session");
        assert_eq!(records[1]["data"], "t0");
        assert_eq!(records[10]["type"], "finished");
        assert_eq!(records[11]["type"], "stopped");
        assert!(text.ends_with('\n'));
    }
    #[test]
    fn the_test_fixtures_write_this_format() {
        assert_eq!(octet_testkit::JOURNAL_FORMAT, FORMAT);
    }
    fn header(engine: &str) -> (&'static str, serde_json::Value) {
        (
            "session",
            serde_json::json!({"engine":engine,"cwd":"/work","resume":null,"model":"m1","mode":"ask"}),
        )
    }
    #[test]
    fn journal_stamp_reads_the_creation_time_from_the_name() {
        assert_eq!(
            journal_stamp(Path::new("/j/session-1791362141855619000-37796.jsonl")),
            Some(1_791_362_141_855_619_000)
        );
        for other in [
            "/j/notes.txt",
            "/j/session-x-1.jsonl",
            "/j/session-1-1.json",
            "/",
        ] {
            assert_eq!(journal_stamp(Path::new(other)), None, "{other}");
        }
    }
    #[tokio::test]
    async fn summary_survives_a_torn_tail() {
        let temp = octet_testkit::TempDir::new("octet-store-summary");
        // Claude names its session only after the first prompt.
        let path = journal_file(
            temp.path(),
            1_700_000_000_000_000_000,
            &[
                header("claude"),
                ("ready", serde_json::json!("")),
                ("user", serde_json::json!("fix the build")),
                ("ready", serde_json::json!("claude-1")),
            ],
            r#"{"format":"octet-preview-1","seq":4,"ty"#,
        );
        let summary = read_summary(&path).await.unwrap();
        assert_eq!(summary.engine, "claude");
        assert_eq!(summary.cwd, Path::new("/work"));
        assert_eq!(summary.model.as_deref(), Some("m1"));
        assert_eq!(summary.session, "claude-1");
        assert_eq!(summary.first_prompt.as_deref(), Some("fix the build"));
        assert_eq!(
            summary.started,
            UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000)
        );
    }
    #[tokio::test]
    async fn a_header_with_auth_is_summarised() {
        let temp = octet_testkit::TempDir::new("octet-store-auth");
        let mut header = header("claude").1;
        header["auth"] = serde_json::json!("key");
        let path = journal_file(temp.path(), 1, &[("session", header)], "");
        let summary = read_summary(&path).await.unwrap();
        assert_eq!(summary.auth.as_deref(), Some("key"));
    }
    #[tokio::test]
    async fn a_header_without_auth_reads_as_none() {
        let temp = octet_testkit::TempDir::new("octet-store-no-auth");
        let path = journal_file(temp.path(), 1, &[header("claude")], "");
        assert_eq!(read_summary(&path).await.unwrap().auth, None);
    }
    #[tokio::test]
    async fn summary_stops_at_a_bad_line_and_after_64_kib() {
        let temp = octet_testkit::TempDir::new("octet-store-bad");
        let path = journal_file(
            temp.path(),
            1,
            &[header("codex"), ("ready", serde_json::json!("t-1"))],
            "not json\n",
        );
        let summary = read_summary(&path).await.unwrap();
        assert_eq!(summary.session, "t-1");
        assert_eq!(summary.first_prompt, None);
        let long = "x".repeat(70 * 1024);
        let path = journal_file(
            temp.path(),
            2,
            &[
                header("codex"),
                ("user", serde_json::json!(long)),
                ("ready", serde_json::json!("too-late")),
            ],
            "",
        );
        assert_eq!(read_summary(&path).await.unwrap().session, "");
    }
    #[tokio::test]
    async fn summary_reads_the_latest_prompt_from_a_long_journals_tail() {
        let temp = octet_testkit::TempDir::new("octet-store-tail");
        let reply = "y".repeat(100 * 1024);
        let path = journal_file(
            temp.path(),
            1,
            &[
                header("claude"),
                ("ready", serde_json::json!("c-1")),
                ("user", serde_json::json!("first")),
                ("text", serde_json::json!(reply)),
                ("user", serde_json::json!("second")),
                ("text", serde_json::json!(reply)),
                ("user", serde_json::json!("third")),
                ("text", serde_json::json!("done")),
            ],
            r#"{"format":"octet-preview-1","seq":8,"ty"#,
        );
        let summary = read_summary(&path).await.unwrap();
        assert_eq!(summary.first_prompt.as_deref(), Some("first"));
        assert_eq!(summary.last_prompt.as_deref(), Some("third"));
    }
    #[tokio::test]
    async fn summary_keeps_the_windows_prompt_when_none_follows_it() {
        let temp = octet_testkit::TempDir::new("octet-store-covered");
        let reply = "y".repeat(100 * 1024);
        let path = journal_file(
            temp.path(),
            1,
            &[
                header("claude"),
                ("user", serde_json::json!("only")),
                ("text", serde_json::json!(reply)),
            ],
            "",
        );
        let summary = read_summary(&path).await.unwrap();
        assert_eq!(summary.last_prompt.as_deref(), Some("only"));
    }
    #[tokio::test]
    async fn summary_has_no_latest_prompt_when_the_tail_holds_none() {
        let temp = octet_testkit::TempDir::new("octet-store-no-tail");
        // More than the tail reads after the latest prompt: it is not known,
        // and an earlier one is not the latest.
        let reply = "y".repeat(257 * 1024);
        assert!(reply.len() as u64 > TAIL_BYTES);
        let path = journal_file(
            temp.path(),
            1,
            &[
                header("claude"),
                ("ready", serde_json::json!("c-1")),
                ("user", serde_json::json!("first")),
                ("text", serde_json::json!(reply)),
                ("user", serde_json::json!("second")),
                ("text", serde_json::json!(reply)),
            ],
            "",
        );
        let summary = read_summary(&path).await.unwrap();
        assert_eq!(summary.first_prompt.as_deref(), Some("first"));
        assert_eq!(summary.last_prompt, None);
    }
    #[tokio::test]
    async fn summary_takes_the_last_named_session() {
        // A Claude fork reports the original, then names the fork with its
        // first turn.
        let temp = octet_testkit::TempDir::new("octet-store-fork");
        let path = journal_file(
            temp.path(),
            7,
            &[
                header("claude"),
                ("ready", serde_json::json!("original")),
                ("user", serde_json::json!("hi")),
                ("ready", serde_json::json!("forked")),
                ("text", serde_json::json!("hello")),
            ],
            "",
        );
        let summary = read_summary(&path).await.unwrap();
        assert_eq!(summary.session, "forked");
        assert_eq!(summary.first_prompt.as_deref(), Some("hi"));
    }
    #[tokio::test]
    async fn non_journals_are_ignored() {
        let temp = octet_testkit::TempDir::new("octet-store-other");
        let dir = temp.path();
        std::fs::create_dir_all(dir).unwrap();
        let notes = dir.join("notes.txt");
        std::fs::write(&notes, "hello\n").unwrap();
        assert!(read_summary(&notes).await.is_none());
        let headless = journal_file(dir, 3, &[("ready", serde_json::json!("x"))], "");
        assert!(read_summary(&headless).await.is_none());
        let empty = journal_file(dir, 4, &[], "");
        assert!(read_summary(&empty).await.is_none());
        assert!(read_summary(&dir.join("session-5-1.jsonl")).await.is_none());
    }
    #[tokio::test]
    async fn private_files_are_new_and_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir = octet_testkit::TempDir::new("octet-store-private");
        fs::create_dir_all(dir.path()).await.unwrap();
        let path = dir.path().join("file");
        drop(create_private(&path).await.unwrap());
        let mode = fs::metadata(&path).await.unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        assert_eq!(
            create_private(&path).await.unwrap_err().kind(),
            io::ErrorKind::AlreadyExists
        );
    }
    #[tokio::test]
    async fn journal_is_private_unique_and_preserves_unicode() {
        let temp = octet_testkit::TempDir::new("octet-store-test");
        let dir = temp.path();
        let mut first = Journal::create(dir).await.unwrap();
        let second = Journal::create(dir).await.unwrap();
        assert_ne!(first.path(), second.path());
        first
            .append("text", serde_json::json!("hello 世界\n"), true)
            .await
            .unwrap();
        let record: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(first.path()).await.unwrap()).unwrap();
        assert_eq!(record["data"], "hello 世界\n");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(first.path())
                    .await
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
        }
        drop(first);
        drop(second);
    }
    fn runtime() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
    }
    #[test]
    fn a_failed_append_is_reported() {
        let temp = octet_testkit::TempDir::new("octet-store-full");
        let dir = temp.path().to_path_buf();
        octet_testkit::with_file_limit("tests::a_failed_append_is_reported", 200, || {
            runtime().block_on(async {
                let mut journal = Journal::create(&dir).await.unwrap();
                journal
                    .append("text", serde_json::json!("fits"), true)
                    .await
                    .unwrap();
                // Past the disk's limit: the record cannot be durable.
                let failed = journal
                    .append("text", serde_json::json!("x".repeat(300)), true)
                    .await;
                assert!(failed.is_err(), "a torn record was reported durable");
            });
        });
    }
    #[test]
    fn a_record_cut_short_is_cut_away_before_the_next() {
        let temp = octet_testkit::TempDir::new("octet-store-cut-short");
        let dir = temp.path().to_path_buf();
        let test = "tests::a_record_cut_short_is_cut_away_before_the_next";
        octet_testkit::with_passing_file_limit(test, 200, |lift| {
            runtime().block_on(async {
                let mut journal = Journal::create(&dir).await.unwrap();
                journal
                    .append("text", serde_json::json!("fits"), true)
                    .await
                    .unwrap();
                // A failure partway through a record (the disk fills, then
                // frees space) leaves part of it in the file.
                let failed = journal
                    .append("text", serde_json::json!("x".repeat(300)), false)
                    .await;
                assert!(failed.is_err());
                lift();
                journal
                    .append_closing("error", serde_json::json!("why"))
                    .await
                    .unwrap();
                journal
                    .append_closing("stopped", serde_json::Value::Null)
                    .await
                    .unwrap();
                let text = fs::read_to_string(journal.path()).await.unwrap();
                let kinds: Vec<String> = text
                    .lines()
                    .map(|line| {
                        let record: serde_json::Value = serde_json::from_str(line)
                            .unwrap_or_else(|_| panic!("a broken line: {line:.80}"));
                        record["type"].as_str().unwrap().to_owned()
                    })
                    .collect();
                assert_eq!(kinds, ["text", "error", "stopped"]);
            });
        });
    }
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn journal_names_are_unique_within_a_process() {
        let temp = octet_testkit::TempDir::new("octet-store-unique");
        let dir = temp.path().to_path_buf();
        let creates: Vec<_> = (0..64)
            .map(|_| {
                let dir = dir.clone();
                tokio::spawn(
                    async move { Journal::create(&dir).await.map(|j| j.path().to_path_buf()) },
                )
            })
            .collect();
        let mut paths = Vec::new();
        for create in creates {
            paths.push(create.await.unwrap().unwrap());
        }
        paths.sort();
        paths.dedup();
        assert_eq!(paths.len(), 64);
    }
    #[tokio::test]
    async fn journal_directories_are_private() {
        use std::os::unix::fs::PermissionsExt;
        let temp = octet_testkit::TempDir::new("octet-store-dirs");
        let nested = temp.path().join("a/b");
        drop(Journal::create(&nested).await.unwrap());
        for dir in [temp.path().join("a"), nested] {
            let mode = std::fs::metadata(&dir).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o700, "{}", dir.display());
        }
    }
}
