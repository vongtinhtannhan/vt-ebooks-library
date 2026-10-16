use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SourceKind {
    Local,
    Removable,
    Smb,
}

impl SourceKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            SourceKind::Local => "local",
            SourceKind::Removable => "removable",
            SourceKind::Smb => "smb",
        }
    }
}

impl std::str::FromStr for SourceKind {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_lowercase().as_str() {
            "local" => Ok(SourceKind::Local),
            "removable" => Ok(SourceKind::Removable),
            "smb" => Ok(SourceKind::Smb),
            _ => Err(format!("Unknown source kind: {}", s)),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SourceMode {
    Reference,
    Managed,
}

impl SourceMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            SourceMode::Reference => "reference",
            SourceMode::Managed => "managed",
        }
    }
}

impl std::str::FromStr for SourceMode {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_lowercase().as_str() {
            "reference" => Ok(SourceMode::Reference),
            "managed" => Ok(SourceMode::Managed),
            _ => Err(format!("Unknown source mode: {}", s)),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SourceAvailability {
    Online,
    Offline,
    Checking,
    Error,
}

impl SourceAvailability {
    pub fn as_str(&self) -> &'static str {
        match self {
            SourceAvailability::Online => "online",
            SourceAvailability::Offline => "offline",
            SourceAvailability::Checking => "checking",
            SourceAvailability::Error => "error",
        }
    }
}

impl std::str::FromStr for SourceAvailability {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_lowercase().as_str() {
            "online" => Ok(SourceAvailability::Online),
            "offline" => Ok(SourceAvailability::Offline),
            "checking" => Ok(SourceAvailability::Checking),
            "error" => Ok(SourceAvailability::Error),
            _ => Err(format!("Unknown source availability: {}", s)),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibrarySource {
    pub id: Uuid,
    pub name: String,
    pub root_path: String,
    pub kind: SourceKind,
    pub mode: SourceMode,
    pub availability: SourceAvailability,
    pub last_scan_at: Option<DateTime<Utc>>,
    pub scan_policy: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateSourceInput {
    pub name: String,
    pub root_path: String,
    pub kind: Option<SourceKind>,
    pub mode: Option<SourceMode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateSourceInput {
    pub name: Option<String>,
    pub mode: Option<SourceMode>,
    pub scan_policy: Option<String>,
}
