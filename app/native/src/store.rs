//! The cache of encrypted files, in the application's data folder.
//!
//! A write replaces the file in one step: after a crash or a power cut the file
//! holds either its previous content or the new one, never a part of it.

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::PathBuf;
use std::sync::Mutex;

const TMP_SUFFIX: &str = ".tmp";

pub struct Store {
    dir: PathBuf,
    /// One write at a time: two writes of the same file share a temporary file.
    writing: Mutex<()>,
}

impl Store {
    pub fn open(dir: impl Into<PathBuf>) -> io::Result<Self> {
        let dir = dir.into();
        fs::create_dir_all(&dir)?;
        // What an interrupted write left behind.
        for entry in fs::read_dir(&dir)? {
            let path = entry?.path();
            if path.to_string_lossy().ends_with(TMP_SUFFIX) {
                fs::remove_file(path)?;
            }
        }
        Ok(Self { dir, writing: Mutex::new(()) })
    }

    /// Names come from the webview: only plain file names, nothing that leaves the folder.
    fn path(&self, name: &str) -> io::Result<PathBuf> {
        let plain = !name.is_empty()
            && name.len() <= 128
            && !name.starts_with('.')
            && !name.ends_with(TMP_SUFFIX)
            && name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'));
        if !plain {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, format!("invalid file name: {name:?}")));
        }
        Ok(self.dir.join(name))
    }

    /// None if the file does not exist.
    pub fn read(&self, name: &str) -> io::Result<Option<Vec<u8>>> {
        match fs::read(self.path(name)?) {
            Ok(data) => Ok(Some(data)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    }

    pub fn write(&self, name: &str, data: &[u8]) -> io::Result<()> {
        let path = self.path(name)?;
        let tmp = self.dir.join(format!("{name}{TMP_SUFFIX}"));
        let _guard = self.writing.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut file = File::create(&tmp)?;
        file.write_all(data)?;
        file.sync_all()?; // on disk before it takes the place of the previous version
        drop(file);
        fs::rename(&tmp, &path)?;
        self.sync_dir()
    }

    /// A file that is already gone counts as removed.
    pub fn remove(&self, name: &str) -> io::Result<()> {
        match fs::remove_file(self.path(name)?) {
            Ok(()) => self.sync_dir(),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error),
        }
    }

    /// Makes the rename or the removal itself survive a power cut.
    #[cfg(unix)]
    fn sync_dir(&self) -> io::Result<()> {
        File::open(&self.dir)?.sync_all()
    }

    /// Windows cannot flush a folder; NTFS journals the rename.
    #[cfg(not(unix))]
    fn sync_dir(&self) -> io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(test: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("yuzu-store-{test}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn reads_back_what_was_written() {
        let store = Store::open(temp_dir("roundtrip")).unwrap();
        assert_eq!(store.read("note-1.md.age").unwrap(), None);
        store.write("note-1.md.age", b"first").unwrap();
        store.write("note-1.md.age", b"second").unwrap();
        assert_eq!(store.read("note-1.md.age").unwrap().as_deref(), Some(&b"second"[..]));
    }

    #[test]
    fn survives_reopening() {
        let dir = temp_dir("reopen");
        Store::open(&dir).unwrap().write("meta.json", b"{}").unwrap();
        assert_eq!(Store::open(&dir).unwrap().read("meta.json").unwrap().as_deref(), Some(&b"{}"[..]));
    }

    #[test]
    fn removing_twice_is_fine() {
        let store = Store::open(temp_dir("remove")).unwrap();
        store.write("meta.json", b"{}").unwrap();
        store.remove("meta.json").unwrap();
        store.remove("meta.json").unwrap();
        assert_eq!(store.read("meta.json").unwrap(), None);
    }

    #[test]
    fn an_interrupted_write_keeps_the_previous_version() {
        let dir = temp_dir("interrupted");
        Store::open(&dir).unwrap().write("note-1.md.age", b"complete").unwrap();
        // the state a crash leaves in the middle of a write: a partial temporary file
        fs::write(dir.join("note-1.md.age.tmp"), b"par").unwrap();
        let store = Store::open(&dir).unwrap();
        assert_eq!(store.read("note-1.md.age").unwrap().as_deref(), Some(&b"complete"[..]));
        assert!(!dir.join("note-1.md.age.tmp").exists());
    }

    #[test]
    fn refuses_names_that_leave_the_folder() {
        let store = Store::open(temp_dir("names")).unwrap();
        for name in ["", "../meta.json", "a/b", "a\\b", ".hidden", "C:meta", "note.tmp", "é"] {
            assert!(store.write(name, b"x").is_err(), "{name:?} was accepted");
            assert!(store.read(name).is_err(), "{name:?} was accepted");
        }
    }
}
