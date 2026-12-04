//! Shared bootstrap for the fixed stdio MCP entry point.
//!
//! It discovers a live RSSH frontend over the native MCP control transport,
//! starts (or reuses) that frontend's Streamable HTTP MCP service, and returns
//! the loopback connection details. No credentials are stored in the client
//! configuration.

use rssh_core::mcp_control::{self, ControlDescriptor, ControlRequest};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fmt;

const NO_TARGET: &str = "Run an updated RSSH desktop GUI or a local headless/JetBrains frontend, then retry.";

#[derive(Clone, Debug, Deserialize)]
struct Target {
    owner_id: String,
    #[allow(dead_code)]
    label: String,
}

#[derive(Clone, Debug, Deserialize)]
struct Targets {
    instance_id: String,
    targets: Vec<Target>,
}

#[derive(Clone, Debug)]
struct LiveInstance {
    descriptor: ControlDescriptor,
    owner_id: String,
}

#[derive(Debug)]
pub struct BridgeError {
    code: String,
    message: String,
    candidates: Vec<Value>,
}

impl BridgeError {
    fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            candidates: Vec::new(),
        }
    }

    pub fn to_json(&self) -> Value {
        let mut value = json!({"error": {"code": self.code, "message": self.message}});
        if !self.candidates.is_empty() {
            value["candidates"] = json!(self.candidates);
        }
        value
    }
}

impl fmt::Display for BridgeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for BridgeError {}

impl From<rssh_core::error::AppError> for BridgeError {
    fn from(error: rssh_core::error::AppError) -> Self {
        Self::new(error.code(), error.to_string())
    }
}

impl From<std::io::Error> for BridgeError {
    fn from(error: std::io::Error) -> Self {
        let code = match error.kind() {
            std::io::ErrorKind::InvalidData => "mcp_control_response",
            _ => "mcp_control_unreachable",
        };
        Self::new(code, error.to_string())
    }
}

#[derive(Clone, Debug)]
pub struct Connection {
    pub url: String,
    pub token: String,
}

async fn request(descriptor: &ControlDescriptor, command: &ControlRequest) -> Result<Value, BridgeError> {
    let value = mcp_control::request(&descriptor.endpoint, command).await?;
    if let Some(error) = value.get("error") {
        return Err(BridgeError::new(
            error["code"].as_str().unwrap_or("mcp_control_response"),
            error["message"]
                .as_str()
                .unwrap_or("Local MCP control request failed"),
        ));
    }
    Ok(value)
}

async fn discover(descriptors: Vec<ControlDescriptor>) -> Vec<LiveInstance> {
    let mut live = Vec::new();
    for descriptor in descriptors {
        let Ok(value) = request(&descriptor, &ControlRequest::Targets).await else {
            continue;
        };
        let Ok(targets) = serde_json::from_value::<Targets>(value) else {
            continue;
        };
        if targets.instance_id != descriptor.instance_id {
            continue;
        }
        for target in targets.targets {
            if target.owner_id.is_empty() {
                continue;
            }
            live.push(LiveInstance {
                descriptor: descriptor.clone(),
                owner_id: target.owner_id,
            });
        }
    }
    live
}

fn select_unique(instances: &[LiveInstance]) -> Result<&LiveInstance, BridgeError> {
    if instances.len() == 1 {
        return Ok(&instances[0]);
    }
    if instances.is_empty() {
        return Err(BridgeError::new(
            "mcp_target_not_found",
            format!("No live RSSH frontend. {NO_TARGET}"),
        ));
    }
    let mut error = BridgeError::new(
        "mcp_target_ambiguous",
        "Multiple RSSH frontends are live. Close all but one before using the fixed stdio MCP entry point.",
    );
    error.candidates = instances
        .iter()
        .map(|instance| {
            json!({
                "instance_id": instance.descriptor.instance_id,
                "host": instance.descriptor.host,
                "owner_id": instance.owner_id,
            })
        })
        .collect();
    Err(error)
}

fn parse_connection(value: &Value, instance: &LiveInstance) -> Result<Connection, BridgeError> {
    let url = value["url"].as_str().unwrap_or_default();
    let authorization = value["headers"]["Authorization"].as_str().unwrap_or_default();
    let token = authorization
        .strip_prefix("Bearer ")
        .filter(|token| !token.is_empty() && !token.contains(['\r', '\n']));

    let parsed = url::Url::parse(url).ok();
    let valid = value["instance_id"] == instance.descriptor.instance_id
        && value["owner_id"] == instance.owner_id
        && value["transport"] == "streamable-http"
        && token.is_some()
        && parsed.as_ref().is_some_and(|parsed| {
            parsed.scheme() == "http"
                && parsed.host_str() == Some("127.0.0.1")
                && parsed.port().is_some_and(|port| port > 0)
                && parsed.path() == "/mcp"
                && parsed.username().is_empty()
                && parsed.password().is_none()
                && parsed.query().is_none()
                && parsed.fragment().is_none()
        });

    if !valid {
        return Err(BridgeError::new(
            "mcp_control_response",
            "Invalid MCP connection information",
        ));
    }

    Ok(Connection {
        url: url.to_owned(),
        token: token.unwrap().to_owned(),
    })
}

pub async fn connect() -> Result<Connection, BridgeError> {
    let data_dir = rssh_core::db::data_dir()?;
    let scan = mcp_control::read_descriptors(&data_dir)?;
    let instances = discover(scan.descriptors).await;
    let selected = select_unique(&instances)?;
    let value = request(
        &selected.descriptor,
        &ControlRequest::Start {
            owner_id: selected.owner_id.clone(),
        },
    )
    .await?;
    parse_connection(&value, selected)
}

#[cfg(test)]
mod tests {
    use super::*;
    use mcp_control::{native_transport, read_json, write_json, CONTROL_VERSION, REQUEST_LIMIT, RESPONSE_LIMIT};
    use uuid::Uuid;

    fn instance() -> LiveInstance {
        let id = Uuid::new_v4().to_string();
        LiveInstance {
            descriptor: ControlDescriptor {
                version: CONTROL_VERSION,
                instance_id: id.clone(),
                pid: std::process::id(),
                endpoint: native_transport().endpoint(&id).unwrap(),
                host: "desktop".into(),
            },
            owner_id: "window:main".into(),
        }
    }

    fn connection(instance: &LiveInstance) -> Value {
        json!({
            "instance_id": instance.descriptor.instance_id,
            "owner_id": instance.owner_id,
            "transport": "streamable-http",
            "url": "http://127.0.0.1:12345/mcp",
            "headers": {"Authorization": "Bearer endpoint-token"},
        })
    }

    #[test]
    fn unique_frontend_is_selected_automatically() {
        let one = instance();
        assert_eq!(select_unique(std::slice::from_ref(&one)).unwrap().owner_id, one.owner_id);
        assert_eq!(
            select_unique(&[]).unwrap_err().code,
            "mcp_target_not_found"
        );
        let two = instance();
        let error = select_unique(&[one, two]).unwrap_err();
        assert_eq!(error.code, "mcp_target_ambiguous");
        assert_eq!(error.candidates.len(), 2);
    }

    #[test]
    fn connection_validation_preserves_loopback_boundary() {
        let one = instance();
        let parsed = parse_connection(&connection(&one), &one).unwrap();
        assert_eq!(parsed.token, "endpoint-token");

        let mut external = connection(&one);
        external["url"] = json!("http://example.com/mcp");
        assert_eq!(
            parse_connection(&external, &one).unwrap_err().code,
            "mcp_control_response"
        );
    }

    #[tokio::test]
    async fn start_connection_is_bootstrapped_over_control_pipe() {
        let one = instance();
        let expected = connection(&one);
        let mut listener = native_transport()
            .bind(&one.descriptor.endpoint)
            .await
            .unwrap();
        let descriptor = one.descriptor.clone();
        let owner_id = one.owner_id.clone();
        let targets = json!({
            "instance_id": one.descriptor.instance_id,
            "targets": [{"owner_id": one.owner_id, "label": "Main"}]
        });
        let response = expected.clone();
        let server = tokio::spawn(async move {
            for (wanted, answer) in [
                (ControlRequest::Targets, targets),
                (
                    ControlRequest::Start {
                        owner_id: owner_id.clone(),
                    },
                    response,
                ),
            ] {
                let mut stream = listener.accept().await.unwrap();
                let request: ControlRequest = read_json(&mut *stream, REQUEST_LIMIT).await.unwrap();
                assert_eq!(request, wanted);
                write_json(&mut stream, &answer, RESPONSE_LIMIT)
                    .await
                    .unwrap();
            }
        });
        let directory = tempfile::tempdir().unwrap();
        mcp_control::publish_descriptor(directory.path(), &descriptor).unwrap();
        let scan = mcp_control::read_descriptors(directory.path()).unwrap();
        let discovered = discover(scan.descriptors).await;
        assert_eq!(discovered.len(), 1);
        let selected = select_unique(&discovered).unwrap();
        let started = request(
            &selected.descriptor,
            &ControlRequest::Start {
                owner_id: selected.owner_id.clone(),
            },
        )
        .await
        .unwrap();
        let parsed = parse_connection(&started, selected).unwrap();
        assert_eq!(parsed.url, expected["url"]);
        server.await.unwrap();
    }
}
