//! Notification center persistence.
use crate::Core;
use crate::db::now;
use crate::error::Result;
use crate::events::{Event, Notification};

pub fn push(core: &Core, kind: &str, level: &str, title: &str, body: &str, link: Option<String>) -> Option<Notification> {
    if !core.settings.read().notification_enabled(kind) {
        return None;
    }
    let n = Notification {
        id: uuid::Uuid::new_v4().to_string(),
        kind: kind.into(),
        level: level.into(),
        title: title.into(),
        body: body.into(),
        created_at: now(),
        read: false,
        link,
    };
    let _ = core.db.with(|c| {
        c.execute(
            "INSERT INTO notifications(id,kind,level,title,body,created_at,read,link) VALUES(?1,?2,?3,?4,?5,?6,0,?7)",
            rusqlite::params![n.id, n.kind, n.level, n.title, n.body, n.created_at, n.link],
        )?;
        // Retain the most recent 500.
        c.execute("DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY created_at DESC LIMIT 500)", [])
    });
    core.sink.emit(Event::Notification(n.clone()));
    Some(n)
}

pub fn list(core: &Core, limit: u32) -> Result<Vec<Notification>> {
    core.db.with(|c| {
        let mut st = c.prepare("SELECT id,kind,level,title,body,created_at,read,link FROM notifications ORDER BY created_at DESC LIMIT ?1")?;
        let rows = st.query_map([limit], |r| {
            Ok(Notification {
                id: r.get(0)?,
                kind: r.get(1)?,
                level: r.get(2)?,
                title: r.get(3)?,
                body: r.get(4)?,
                created_at: r.get(5)?,
                read: r.get::<_, i64>(6)? != 0,
                link: r.get(7)?,
            })
        })?;
        rows.collect()
    })
}

pub fn mark_read(core: &Core, id: Option<&str>) -> Result<()> {
    core.db.with(|c| match id {
        Some(id) => c.execute("UPDATE notifications SET read=1 WHERE id=?1", [id]),
        None => c.execute("UPDATE notifications SET read=1", []),
    })?;
    Ok(())
}

pub fn clear(core: &Core) -> Result<()> {
    core.db.with(|c| c.execute("DELETE FROM notifications", []))?;
    Ok(())
}
