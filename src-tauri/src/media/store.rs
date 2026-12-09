//! The media files: `media/<courseId>/<sha256>.<ext>` in the app-data directory.

use std::fs;
use std::path::Path;

use sha2::{Digest, Sha256};

use crate::db::repo_courses::canonical_course_id;
use crate::db::{new_id, DbError};

/// A stored file: its path relative to the app-data directory, and the hash of its bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stored {
    pub local_path: String,
    pub sha256: String,
}

/// Writes `bytes` under the course, named by their hash. The file appears complete or not at all,
/// and storing the same bytes again replaces it with itself.
pub fn store(data_dir: &Path, course_id: &str, bytes: &[u8], ext: &str) -> Result<Stored, DbError> {
    let course_id = canonical_course_id(course_id)?;
    if ext.is_empty() || !ext.bytes().all(|byte| byte.is_ascii_alphanumeric()) {
        return Err(DbError::Invalid("the file extension is not alphanumeric".to_owned()));
    }
    let sha256 = format!("{:x}", Sha256::digest(bytes));
    let local_path = format!("media/{course_id}/{sha256}.{ext}");

    let dir = data_dir.join("media").join(&course_id);
    fs::create_dir_all(&dir)?;
    let temp = dir.join(format!("{}.tmp", new_id()));
    let written = fs::write(&temp, bytes).and_then(|()| fs::rename(&temp, data_dir.join(&local_path)));
    if let Err(error) = written {
        let _ = fs::remove_file(&temp); // best effort: the first error is the one to report
        return Err(error.into());
    }
    Ok(Stored { local_path, sha256 })
}

/// The bytes of a course's file. A `local_path` that does not resolve (after `..` and symlinks)
/// to somewhere inside the course's media directory is `Invalid`.
pub fn read(data_dir: &Path, course_id: &str, local_path: &str) -> Result<Vec<u8>, DbError> {
    let course_id = canonical_course_id(course_id)?;
    let course_dir = data_dir.join("media").canonicalize()?.join(course_id);
    let file = data_dir.join(local_path).canonicalize()?;
    if !file.starts_with(&course_dir) {
        return Err(DbError::Invalid(
            "the file is outside the course's media directory".to_owned(),
        ));
    }
    Ok(fs::read(file)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_support::TempDir;

    /// The SHA-256 of `abc`.
    const ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    fn names(dir: &Path) -> Vec<String> {
        fs::read_dir(dir)
            .expect("directory")
            .map(|entry| entry.expect("entry").file_name().to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn a_file_is_named_by_its_hash_under_its_course() {
        let dir = TempDir::new();
        let course = new_id();

        let stored = store(&dir.0, &course, b"abc", "png").expect("stored");

        assert_eq!(stored.sha256, ABC);
        assert_eq!(stored.local_path, format!("media/{course}/{ABC}.png"));
        assert_eq!(fs::read(dir.0.join(&stored.local_path)).expect("file"), b"abc");
        assert_eq!(read(&dir.0, &course, &stored.local_path).expect("read"), b"abc");
    }

    #[test]
    fn storing_the_same_bytes_again_leaves_one_file() {
        let dir = TempDir::new();
        let course = new_id();

        let first = store(&dir.0, &course, b"abc", "png").expect("stored");
        let second = store(&dir.0, &course, b"abc", "png").expect("stored again");

        assert_eq!(first, second);
        assert_eq!(names(&dir.0.join("media").join(&course)), [format!("{ABC}.png")]);
    }

    #[test]
    fn a_bad_course_id_or_extension_writes_nothing() {
        let dir = TempDir::new();
        let course = new_id();

        for id in ["../etc", "", "not-a-ulid", ".."] {
            let result = store(&dir.0, id, b"abc", "png");

            assert!(matches!(result, Err(DbError::Invalid(_))), "{id:?}");
        }
        for ext in ["", "png/../../x", "a.b"] {
            let result = store(&dir.0, &course, b"abc", ext);

            assert!(matches!(result, Err(DbError::Invalid(_))), "{ext:?}");
        }
        assert!(names(&dir.0).is_empty());
    }

    #[test]
    fn a_failed_write_leaves_no_temporary_file() {
        let dir = TempDir::new();
        let course = new_id();
        let course_dir = dir.0.join("media").join(&course);
        // A directory where the file should go makes the rename fail.
        fs::create_dir_all(course_dir.join(format!("{ABC}.png"))).expect("blocker");

        let result = store(&dir.0, &course, b"abc", "png");

        assert!(matches!(result, Err(DbError::Io(_))));
        assert_eq!(names(&course_dir), [format!("{ABC}.png")]);
    }

    #[test]
    fn reading_outside_the_courses_directory_is_refused() {
        let dir = TempDir::new();
        let (course, other) = (new_id(), new_id());
        let mine = store(&dir.0, &course, b"mine", "png").expect("stored");
        let theirs = store(&dir.0, &other, b"theirs", "png").expect("stored");
        let secret = dir.0.join("secret.txt");
        fs::write(&secret, b"secret").expect("written");
        let link = format!("media/{course}/link.png");
        std::os::unix::fs::symlink(&secret, dir.0.join(&link)).expect("symlink");

        for path in [
            theirs.local_path.as_str(),
            "secret.txt",
            &format!("media/{course}/../../secret.txt"),
            secret.to_str().expect("UTF-8 path"),
            &link,
        ] {
            let result = read(&dir.0, &course, path);

            assert!(matches!(result, Err(DbError::Invalid(_))), "{path:?}");
        }
        for id in ["..", ""] {
            let result = read(&dir.0, id, &mine.local_path);

            assert!(matches!(result, Err(DbError::Invalid(_))), "{id:?}");
        }
    }

    #[test]
    fn a_course_directory_that_links_elsewhere_is_refused() {
        let dir = TempDir::new();
        let course = new_id();
        let elsewhere = dir.0.join("elsewhere");
        fs::create_dir_all(&elsewhere).expect("directory");
        fs::write(elsewhere.join("x.png"), b"x").expect("written");
        fs::create_dir_all(dir.0.join("media")).expect("media");
        std::os::unix::fs::symlink(&elsewhere, dir.0.join("media").join(&course)).expect("symlink");

        let result = read(&dir.0, &course, &format!("media/{course}/x.png"));

        assert!(matches!(result, Err(DbError::Invalid(_))));
    }
}
