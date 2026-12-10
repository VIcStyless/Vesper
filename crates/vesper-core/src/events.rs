//! Events pushed from the engine to the UI.
use serde::Serialize;
use std::sync::Arc;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    pub id: String,
    pub kind: String, // download|update|backup|crash|automation|launcher|content|info
    pub level: String, // info|success|warning|error
    pub title: String,
    pub body: String,
    pub created_at: i64,
    pub read: bool,
    /// Optional navigation target inside the app, e.g. "instance:<id>" or "crash:<id>".
    pub link: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Event {
    Job(crate::download::JobSnapshot),
    #[serde(rename_all = "camelCase")]
    GameLog { instance_id: String, lines: Vec<String> },
    #[serde(rename_all = "camelCase")]
    GameState { instance_id: String, state: String, exit_code: Option<i32>, crash_id: Option<String> },
    Notification(Notification),
    #[serde(rename_all = "camelCase")]
    InstancesChanged { id: Option<String> },
    AccountsChanged,
    #[serde(rename_all = "camelCase")]
    AutomationRan { automation_id: String, ok: bool, message: String },
}

pub trait EventSink: Send + Sync {
    fn emit(&self, event: Event);
}

/// Sink that drops everything (CLI/tests).
pub struct NullSink;
impl EventSink for NullSink {
    fn emit(&self, _event: Event) {}
}

pub type Sink = Arc<dyn EventSink>;
