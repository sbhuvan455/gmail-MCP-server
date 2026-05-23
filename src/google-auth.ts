import { google } from "googleapis";
import { OAuth2Client } from "google-auth-library";
import * as fs from "fs/promises";
import * as path from "path";
import * as http from "http";
import { URL } from "url";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROJECT_ROOT = path.resolve(__dirname, "..");
const CREDENTIALS_PATH = path.join(PROJECT_ROOT, "credentials.json");
const TOKEN_PATH = path.join(PROJECT_ROOT, "token.json");

const SCOPES = ["https://www.googleapis.com/auth/gmail.modify"];

async function readCredentials() {
  const credentialsFile = await fs.readFile(CREDENTIALS_PATH, "utf-8");
  const credentials = JSON.parse(credentialsFile);
  const { client_secret, client_id, redirect_uris } = credentials.installed;
  return {
    client_id,
    client_secret,
    redirect_uri: redirect_uris[0] || "http://localhost:3000",
  };
}

/**
 * Returns an authenticated OAuth2Client if a saved token exists, otherwise null.
 */
export async function tryLoadExistingAuth(): Promise<OAuth2Client | null> {
  try {
    const { client_id, client_secret, redirect_uri } = await readCredentials();
    const oauth2Client = new google.auth.OAuth2(
      client_id,
      client_secret,
      redirect_uri,
    );

    const tokenFile = await fs.readFile(TOKEN_PATH, "utf-8");
    const tokens = JSON.parse(tokenFile);
    oauth2Client.setCredentials(tokens);

    oauth2Client.on("tokens", async (newTokens) => {
      if (newTokens.refresh_token) {
        const currentTokens = JSON.parse(
          await fs.readFile(TOKEN_PATH, "utf-8"),
        );
        await fs.writeFile(
          TOKEN_PATH,
          JSON.stringify({ ...currentTokens, ...newTokens }),
        );
      }
    });

    return oauth2Client;
  } catch {
    return null;
  }
}

/**
 * Triggers the full OAuth browser flow. Blocks until the user authorizes.
 */
export async function runOAuthFlow(): Promise<OAuth2Client> {
  const { client_id, client_secret, redirect_uri } = await readCredentials();
  const oauth2Client = new google.auth.OAuth2(
    client_id,
    client_secret,
    redirect_uri,
  );

  return new Promise<OAuth2Client>((resolve, reject) => {
    const authUrl = oauth2Client.generateAuthUrl({
      access_type: "offline",
      scope: SCOPES,
      prompt: "consent",
    });

    const server = http.createServer(async (req, res) => {
      try {
        if (!req.url) return;
        const urlParams = new URL(req.url, "http://localhost:3000");
        const code = urlParams.searchParams.get("code");

        if (code) {
          const { tokens } = await oauth2Client.getToken(code);
          oauth2Client.setCredentials(tokens);

          await fs.writeFile(TOKEN_PATH, JSON.stringify(tokens, null, 2));

          res.writeHead(200, { "Content-Type": "text/html" });
          res.end(
            "<h1>Authentication Successful!</h1><p>You can close this tab and return to your terminal.</p>",
          );

          server.close();
          resolve(oauth2Client);
        }
      } catch (err) {
        res.writeHead(500);
        res.end("Authentication failed");
        server.close();
        reject(err);
      }
    });

    server.listen(3000, () => {
      console.error("============= GMAIL OAUTH SETUP =============");
      console.error(
        "Action required: Please open this URL in your browser to authorize your MCP server:\n",
      );
      console.error(authUrl);
      console.error("\nWaiting for authorization...");
    });
  });
}
