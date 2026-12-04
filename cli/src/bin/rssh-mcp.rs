//! Fixed stdio MCP entry point for RSSH.
//!
//! MCP clients launch this binary directly. It connects to the unique live
//! RSSH frontend, starts/reuses its Streamable HTTP MCP service, and exposes
//! the same tools over stdio.

use std::sync::Arc;

use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ErrorData, Implementation,
    ListToolsResult, ServerCapabilities, ServerConfig,
};
use rmcp::service::{RunningService, ServiceExt};
use rmcp::transport::stdio;
use rmcp::transport::streamable_http_client::{StreamableHttpClientTransport, StreamableHttpClientTransportConfig};
use rmcp::{RoleClient, RoleServer, ServerHandler};
use rmcp::service::RequestContext;

#[path = "../mcp_bridge.rs"]
mod mcp_bridge;

#[derive(Clone)]
struct Bridge {
    upstream: Arc<RunningService<RoleClient, ()>>,
}

impl ServerHandler for Bridge {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("rssh-stdio", env!("CARGO_PKG_VERSION")))
            .with_instructions("RSSH exposes the user's connected terminal sessions over stdio.")
    }

    async fn list_tools(
        &self,
        _request: Option<rmcp::model::PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        self.upstream
            .peer()
            .list_tools(None)
            .await
            .map_err(|error| ErrorData::internal_error(error.to_string(), None))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        tokio::select! {
            _ = context.ct.cancelled() => Ok(CallToolResult::structured_error(
                serde_json::json!({"code": "request_cancelled"})
            ).into()),
            result = self.upstream.call_tool_once(request) => result
                .map_err(|error| ErrorData::internal_error(error.to_string(), None)),
        }
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let connection = match mcp_bridge::connect().await {
        Ok(connection) => connection,
        Err(error) => {
            eprintln!("{}", error.to_json());
            std::process::exit(1);
        }
    };

    let config = StreamableHttpClientTransportConfig::with_uri(connection.url)
        .auth_header(connection.token);
    let transport = StreamableHttpClientTransport::from_config(config);
    let upstream: RunningService<RoleClient, ()> = match ().serve(transport).await {
        Ok(upstream) => upstream,
        Err(error) => {
            eprintln!("{}", ErrorData::internal_error(error.to_string(), None));
            std::process::exit(1);
        }
    };

    let bridge = Bridge {
        upstream: Arc::new(upstream),
    };
    let server = match bridge.serve(stdio()).await {
        Ok(server) => server,
        Err(error) => {
            eprintln!("{}", ErrorData::internal_error(error.to_string(), None));
            std::process::exit(1);
        }
    };

    if let Err(error) = server.waiting().await {
        eprintln!("{}", ErrorData::internal_error(error.to_string(), None));
        std::process::exit(1);
    }
}
