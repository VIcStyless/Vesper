//! Secret storage: OS keychain (Secret Service / Keychain / Credential Manager) with a
//! permission-restricted file fallback when no keychain is available. Secrets never leave
//! the backend and are never logged.
use crate::error::{Error, Result};
use parking_lot::Mutex;
use std::collections::BTreeMap;
use std::path::PathBuf;

const SERVICE: &str = "dev.vesper.launcher";

pub struct Secrets {
    fallback: PathBuf,
    lock: Mutex<()>,
}

impl Secrets {
    pub fn new(fallback: PathBuf) -> Self {
        Self { fallback, lock: Mutex::new(()) }
    }

    /// Which backend is currently usable.
    pub fn backend(&self) -> &'static str {
        match keyring::Entry::new(SERVICE, "__probe__").and_then(|e| match e.get_password() {
            Ok(_) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e),
        }) {
            Ok(()) => "keychain",
            Err(_) => "file",
        }
    }

    pub fn set(&self, key: &str, value: &str) -> Result<()> {
        let _g = self.lock.lock();
        if let Ok(e) = keyring::Entry::new(SERVICE, key)
            && e.set_password(value).is_ok()
        {
            // Remove any stale fallback copy.
            let mut map = self.read_fallback();
            if map.remove(key).is_some() {
                self.write_fallback(&map)?;
            }
            return Ok(());
        }
        tracing::warn!("system keychain unavailable; storing secret in restricted file");
        let mut map = self.read_fallback();
        map.insert(key.to_string(), value.to_string());
        self.write_fallback(&map)
    }

    pub fn get(&self, key: &str) -> Result<Option<String>> {
        let _g = self.lock.lock();
        if let Ok(e) = keyring::Entry::new(SERVICE, key) {
            match e.get_password() {
                Ok(v) => return Ok(Some(v)),
                Err(keyring::Error::NoEntry) => {}
                Err(_) => {}
            }
        }
        Ok(self.read_fallback().get(key).cloned())
    }

    pub fn delete(&self, key: &str) -> Result<()> {
        let _g = self.lock.lock();
        if let Ok(e) = keyring::Entry::new(SERVICE, key) {
            let _ = e.delete_credential();
        }
        let mut map = self.read_fallback();
        if map.remove(key).is_some() {
            self.write_fallback(&map)?;
        }
        Ok(())
    }

    fn read_fallback(&self) -> BTreeMap<String, String> {
        std::fs::read(&self.fallback).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    fn write_fallback(&self, map: &BTreeMap<String, String>) -> Result<()> {
        let data = serde_json::to_vec(map).map_err(Error::from)?;
        crate::fsutil::atomic_write(&self.fallback, &data)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&self.fallback, std::fs::Permissions::from_mode(0o600))?;
        }
        Ok(())
    }
}
