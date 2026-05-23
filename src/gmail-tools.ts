import { gmail_v1 } from "googleapis";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

function decodeBase64(data: string): string {
  const padded = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(padded, "base64").toString("utf-8");
}

function extractEmailAddresses(headers: gmail_v1.Schema$MessagePartHeader[]): {
  from: string;
  to: string;
  subject: string;
  date: string;
} {
  const from = headers.find((h) => h.name === "From")?.value ?? "";
  const to = headers.find((h) => h.name === "To")?.value ?? "";
  const subject = headers.find((h) => h.name === "Subject")?.value ?? "";
  const date = headers.find((h) => h.name === "Date")?.value ?? "";
  return { from, to, subject, date };
}

function getPlainTextBody(payload: gmail_v1.Schema$MessagePart): string {
  if (payload.mimeType === "text/plain" && payload.body?.data) {
    return decodeBase64(payload.body.data);
  }
  if (payload.parts) {
    for (const part of payload.parts) {
      const text = getPlainTextBody(part);
      if (text) return text;
    }
  }
  return "";
}

const MAX_RESULTS = z.number().min(1).max(100).default(10);

export function registerGmailTools(server: McpServer, gmail: gmail_v1.Gmail) {
  server.tool(
    "list-emails",
    {
      maxResults: MAX_RESULTS.describe("Maximum number of emails to return (1-100)"),
      labelIds: z.array(z.string()).optional().describe("Filter by label IDs (e.g. INBOX, SENT, UNREAD)"),
      q: z.string().optional().describe("Gmail search query"),
    },
    async ({ maxResults, labelIds, q }) => {
      try {
        const response = await gmail.users.messages.list({
          userId: "me",
          maxResults,
          labelIds,
          q,
        });
        const messages = response.data.messages ?? [];
        if (messages.length === 0) {
          return { content: [{ type: "text", text: "No emails found." }] };
        }

        const results = await Promise.all(
          messages.map(async (msg) => {
            if (!msg.id) return "";
            const detail = await gmail.users.messages.get({
              userId: "me",
              id: msg.id,
              format: "metadata",
              metadataHeaders: ["From", "To", "Subject", "Date"],
            });
            const headers = detail.data.payload?.headers ?? [];
            const { from, to, subject, date } = extractEmailAddresses(headers);
            return `ID: ${msg.id}\nFrom: ${from}\nTo: ${to}\nSubject: ${subject}\nDate: ${date}\nLabel IDs: ${(detail.data.labelIds ?? []).join(", ")}\n---`;
          }),
        );

        return {
          content: [{ type: "text", text: results.filter(Boolean).join("\n") }],
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: `Error listing emails: ${message}` }], isError: true };
      }
    },
  );

  server.tool(
    "get-email",
    {
      id: z.string().describe("The Gmail message ID to retrieve"),
    },
    async ({ id }) => {
      try {
        const response = await gmail.users.messages.get({
          userId: "me",
          id,
          format: "full",
        });
        const payload = response.data;
        const headers = payload.payload?.headers ?? [];
        const { from, to, subject, date } = extractEmailAddresses(headers);
        const body = getPlainTextBody(payload.payload ?? {});

        let result = `From: ${from}\nTo: ${to}\nSubject: ${subject}\nDate: ${date}\n`;
        result += `Labels: ${(payload.labelIds ?? []).join(", ")}\n`;
        result += `Snippet: ${payload.snippet ?? ""}\n\n`;
        result += `--- Body ---\n${body || "(No plain text body)"}`;

        return { content: [{ type: "text", text: result }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: `Error getting email: ${message}` }], isError: true };
      }
    },
  );

  server.tool(
    "send-email",
    {
      to: z.string().describe("Recipient email address"),
      subject: z.string().describe("Email subject"),
      body: z.string().describe("Email body text"),
      cc: z.string().optional().describe("CC recipient email address"),
      bcc: z.string().optional().describe("BCC recipient email address"),
      confirm: z.boolean().optional().default(false).describe("Set to true to confirm and actually send the email"),
    },
    async ({ to, subject, body, cc, bcc, confirm }) => {
      if (!confirm) {
        let preview = `--- Email Draft ---\nTo: ${to}\n`;
        if (cc) preview += `Cc: ${cc}\n`;
        if (bcc) preview += `Bcc: ${bcc}\n`;
        preview += `Subject: ${subject}\n\n${body}\n`;
        preview += `\n-------------------\n`;
        preview += `Review the draft above. Call send-email again with confirm=true to send.`;
        return { content: [{ type: "text", text: preview }] };
      }

      try {
        const rawMessage = [
          `From: me`,
          `To: ${to}`,
          ...(cc ? [`Cc: ${cc}`] : []),
          ...(bcc ? [`Bcc: ${bcc}`] : []),
          `Subject: ${subject}`,
          "MIME-Version: 1.0",
          "Content-Type: text/plain; charset=utf-8",
          "Content-Transfer-Encoding: base64",
          "",
          body,
        ].join("\n");
        const encoded = Buffer.from(rawMessage, "utf-8")
          .toString("base64")
          .replace(/\+/g, "-")
          .replace(/\//g, "_")
          .replace(/=+$/, "");

        const response = await gmail.users.messages.send({
          userId: "me",
          requestBody: { raw: encoded },
        });

        return {
          content: [{ type: "text", text: `Email sent successfully. Message ID: ${response.data.id}` }],
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: `Error sending email: ${message}` }], isError: true };
      }
    },
  );

  server.tool(
    "modify-email",
    {
      id: z.string().describe("The Gmail message ID to modify"),
      addLabelIds: z.array(z.string()).optional().describe("Label IDs to add (e.g. TRASH, UNREAD, STARRED)"),
      removeLabelIds: z.array(z.string()).optional().describe("Label IDs to remove (e.g. UNREAD, INBOX)"),
      confirm: z.boolean().optional().default(false).describe("Set to true to confirm and apply the modification"),
    },
    async ({ id, addLabelIds, removeLabelIds, confirm }) => {
      const changes: string[] = [];
      if (addLabelIds?.length) changes.push(`add labels: ${addLabelIds.join(", ")}`);
      if (removeLabelIds?.length) changes.push(`remove labels: ${removeLabelIds.join(", ")}`);

      if (!confirm) {
        let preview = `--- Modification Preview ---\nEmail ID: ${id}\n`;
        if (changes.length) preview += changes.join("\n") + "\n";
        else preview += "No changes specified.\n";
        preview += `\nCall modify-email again with confirm=true to apply.`;
        return { content: [{ type: "text", text: preview }] };
      }

      try {
        await gmail.users.messages.modify({
          userId: "me",
          id,
          requestBody: {
            addLabelIds: addLabelIds ?? [],
            removeLabelIds: removeLabelIds ?? [],
          },
        });
        return {
          content: [{ type: "text", text: `Email ${id} modified successfully. ${changes.join("; ")}` }],
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: `Error modifying email: ${message}` }], isError: true };
      }
    },
  );

  server.tool("list-labels", {}, async () => {
    try {
      const response = await gmail.users.labels.list({ userId: "me" });
      const labels = response.data.labels ?? [];
      if (labels.length === 0) {
        return { content: [{ type: "text", text: "No labels found." }] };
      }
      const result = labels
        .map((l) => `- ${l.name} (ID: ${l.id}, Type: ${l.type})`)
        .join("\n");
      return { content: [{ type: "text", text: `Labels:\n${result}` }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { content: [{ type: "text", text: `Error listing labels: ${message}` }], isError: true };
    }
  });

  server.tool(
    "trash-email",
    {
      id: z.string().describe("The Gmail message ID to trash"),
      confirm: z.boolean().optional().default(false).describe("Set to true to confirm and trash the email"),
    },
    async ({ id, confirm }) => {
      if (!confirm) {
        return {
          content: [{ type: "text", text: `About to trash email ${id}. Call trash-email again with confirm=true to proceed.` }],
        };
      }
      try {
        await gmail.users.messages.trash({ userId: "me", id });
        return { content: [{ type: "text", text: `Email ${id} moved to trash.` }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: `Error trashing email: ${message}` }], isError: true };
      }
    },
  );

  server.tool(
    "mark-as-read",
    {
      id: z.string().describe("The Gmail message ID to mark as read"),
    },
    async ({ id }) => {
      try {
        await gmail.users.messages.modify({
          userId: "me",
          id,
          requestBody: { removeLabelIds: ["UNREAD"] },
        });
        return { content: [{ type: "text", text: `Email ${id} marked as read.` }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: `Error marking email as read: ${message}` }], isError: true };
      }
    },
  );

  server.tool(
    "mark-as-unread",
    {
      id: z.string().describe("The Gmail message ID to mark as unread"),
    },
    async ({ id }) => {
      try {
        await gmail.users.messages.modify({
          userId: "me",
          id,
          requestBody: { addLabelIds: ["UNREAD"] },
        });
        return { content: [{ type: "text", text: `Email ${id} marked as unread.` }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: `Error marking email as unread: ${message}` }], isError: true };
      }
    },
  );
}

export function registerAuthenticateTool(
  server: McpServer,
  onAuthComplete: () => Promise<void>,
) {
  server.tool(
    "authenticate",
    {},
    async () => {
      try {
        await onAuthComplete();
        return {
          content: [{ type: "text", text: "Authentication successful! Gmail tools are now available." }],
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: `Authentication failed: ${message}` }], isError: true };
      }
    },
  );
}
