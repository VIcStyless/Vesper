//! Unified error type. Serialized to the frontend as `{ kind, message }`.
use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("network error: {0}")]
    Http(#[from] reqwest::Error),
    #[error("invalid JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("archive error: {0}")]
    Zip(#[from] zip::result::ZipError),
    #[error("NBT error: {0}")]
    Nbt(#[from] fastnbt::error::Error),
    #[error("{0}")]
    Invalid(String),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("authentication failed: {0}")]
    Auth(String),
    #[error("integrity check failed for {path}: expected {expected}, got {actual}")]
    Integrity { path: String, expected: String, actual: String },
    #[error("HTTP {status} from {url}")]
    Status { status: u16, url: String },
    #[error("operation cancelled")]
    Cancelled,
    #[error("{0}")]
    Other(String),
}

impl Error {
    pub fn kind(&self) -> &'static str {
        match self {
            Error::Io(_) => "io",
            Error::Http(_) => "network",
            Error::Json(_) => "json",
            Error::Db(_) => "database",
            Error::Zip(_) => "archive",
            Error::Nbt(_) => "nbt",
            Error::Invalid(_) => "invalid",
            Error::NotFound(_) => "notFound",
            Error::Auth(_) => "auth",
            Error::Integrity { .. } => "integrity",
            Error::Status { .. } => "httpStatus",
            Error::Cancelled => "cancelled",
            Error::Other(_) => "other",
        }
    }
    pub fn invalid(msg: impl Into<String>) -> Self {
        Error::Invalid(msg.into())
    }
    pub fn other(msg: impl Into<String>) -> Self {
        Error::Other(msg.into())
    }
}

impl Serialize for Error {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut st = s.serialize_struct("Error", 2)?;
        st.serialize_field("kind", self.kind())?;
        st.serialize_field("message", &self.to_string())?;
        st.end()
    }
}

impl From<tokio::task::JoinError> for Error {
    fn from(e: tokio::task::JoinError) -> Self {
        Error::Other(format!("background task failed: {e}"))
    }
}

impl From<walkdir::Error> for Error {
    fn from(e: walkdir::Error) -> Self {
        Error::Other(format!("directory walk failed: {e}"))
    }
}

pub type Result<T> = std::result::Result<T, Error>;
