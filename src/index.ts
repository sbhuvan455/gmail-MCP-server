import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { google } from "googleapis";
import { OAuth2Client } from "google-auth-library";
import { tryLoadExistingAuth, runOAuthFlow } from "./google-auth.js";
import { registerGmailTools, registerAuthenticateTool } from "./gmail-tools.js";

const server = new McpServer(
  {
    name: "gmail-mcp-server",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  },
);

function initGmailTools(auth: OAuth2Client) {
  const gmail = google.gmail({ version: "v1", auth });
  registerGmailTools(server, gmail);
  server.sendToolListChanged();
}

async function main() {
  const existingAuth = await tryLoadExistingAuth();

  if (existingAuth) {
    initGmailTools(existingAuth);
    console.error("Gmail tools ready (authenticated)");
  } else {
    registerAuthenticateTool(server, async () => {
      const auth = await runOAuthFlow();
      initGmailTools(auth);
      console.error("Gmail tools registered after authentication");
    });
    console.error("No saved token found — use the 'authenticate' tool to sign in");
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Gmail MCP server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
