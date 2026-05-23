# Gmail MCP Server

An MCP (Model Context Protocol) server that provides Gmail integration tools.

## Prerequisites

- [Node.js](https://nodejs.org/) >= 18
- A Google Cloud project with the Gmail API enabled
- OAuth 2.0 credentials (Desktop application type)

## Setup

### 1. Get Google API credentials

1. Go to the [Google Cloud Console](https://console.cloud.google.com/).
2. Create a new project or select an existing one.
3. Enable the **Gmail API**.
4. Go to **Credentials** → **Create Credentials** → **OAuth client ID**.
5. Choose **Desktop app** as the application type.
6. Download the JSON file and save it as `credentials.json` in the project root.

### 2. Install and build

```bash
npm install
npm run build
```

### 3. Run

```bash
npm start
```

On the first run, the server will print an OAuth URL. Open it in your browser to authorize access to your Gmail account. A `token.json` will be saved for subsequent runs.

## Authentication flow

1. The server connects immediately and checks for a saved `token.json`.
2. If no token is found, only an `authenticate` tool is exposed.
3. Call the `authenticate` tool — the server starts a local HTTP server on port 3000 and prints an OAuth URL to stderr.
4. Open the URL, authorize in your browser, and you're redirected to `http://localhost:3000`.
5. Tokens are saved locally. All Gmail tools become available automatically.

## Available tools

| Tool | Description |
|---|---|
| `authenticate` | Start the OAuth flow to authorize Gmail access |
| `list-emails` | List emails with optional filters (maxResults, labelIds, query) |
| `get-email` | Get full email content by message ID |
| `send-email` | Send an email (shows draft preview first — requires `confirm=true`) |
| `modify-email` | Add/remove labels on an email (requires `confirm=true`) |
| `trash-email` | Move an email to trash (requires `confirm=true`) |
| `mark-as-read` | Mark an email as read |
| `mark-as-unread` | Mark an email as unread |
| `list-labels` | List all Gmail labels |

## Project structure

```
src/
  index.ts        — MCP server entry point
  google-auth.ts  — OAuth2 authentication logic
  gmail-tools.ts  — Gmail API tool implementations
```
