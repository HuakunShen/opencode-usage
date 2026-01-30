#!/usr/bin/env node

import { createOpencode } from "@opencode-ai/sdk";
import { defineCommand, runMain } from "citty";
import Table from "cli-table3";
import chalk from "chalk";

interface SessionUsage {
  sessionID: string;
  title: string;
  modelID: string;
  providerID: string;
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
  messageCount: number;
}

interface DetailedSessionData {
  session: {
    id: string;
    title: string;
    modelID: string;
    providerID: string;
    directory: string;
    created: number;
    updated: number;
  };
  usage: {
    input: number;
    output: number;
    reasoning: number;
    cacheRead: number;
    cacheWrite: number;
    totalTokens: number;
    cost: number;
    messageCount: number;
  };
  messages: Array<{
    messageID: string;
    role: string;
    input: number;
    output: number;
    reasoning: number;
    cacheRead: number;
    cacheWrite: number;
    cost: number;
    modelID: string;
    providerID: string;
  }>;
}

function formatNumber(num: number): string {
  return num.toLocaleString();
}

function formatCost(cost: number): string {
  return `$${cost.toFixed(4)}`;
}

function truncate(str: string, maxLen: number): string {
  if (str.length <= maxLen) return str;
  return str.slice(0, maxLen - 3) + "...";
}

async function getSessionUsage(options: { json?: boolean; output?: string }): Promise<void> {
  const { client, server } = await createOpencode();

  // List all sessions
  const sessionsResponse = await client.session.list();
  const sessions = sessionsResponse.data || [];

  if (sessions.length === 0) {
    console.log(chalk.yellow("No sessions found."));
    return;
  }

  const sessionUsages: SessionUsage[] = [];
  const detailedData: DetailedSessionData[] = [];

  for (const session of sessions) {
    // Skip child sessions (forks) to avoid double counting
    if (session.parentID) {
      continue;
    }

    // Get all messages for this session
    const messagesResponse = await client.session.messages({
      path: { id: session.id },
      query: { limit: 10000 }, // Get all messages
    });
    const messages = messagesResponse.data || [];

    // Aggregate token usage from assistant messages
    let input = 0;
    let output = 0;
    let reasoning = 0;
    let cacheRead = 0;
    let cacheWrite = 0;
    let cost = 0;
    let assistantMessageCount = 0;
    let modelID = "N/A";
    let providerID = "N/A";

    const messageDetails: DetailedSessionData["messages"] = [];

    for (const message of messages) {
      if (message.info.role === "assistant") {
        const assistantMsg = message.info;
        const msgInput = assistantMsg.tokens?.input || 0;
        const msgOutput = assistantMsg.tokens?.output || 0;
        const msgReasoning = assistantMsg.tokens?.reasoning || 0;
        const msgCacheRead = assistantMsg.tokens?.cache?.read || 0;
        const msgCacheWrite = assistantMsg.tokens?.cache?.write || 0;
        const msgCost = assistantMsg.cost || 0;

        input += msgInput;
        output += msgOutput;
        reasoning += msgReasoning;
        cacheRead += msgCacheRead;
        cacheWrite += msgCacheWrite;
        cost += msgCost;
        assistantMessageCount++;

        // Capture model info from the first assistant message
        if (modelID === "N/A" && assistantMsg.modelID) {
          modelID = assistantMsg.modelID;
          providerID = assistantMsg.providerID;
        }

        messageDetails.push({
          messageID: assistantMsg.id,
          role: assistantMsg.role,
          input: msgInput,
          output: msgOutput,
          reasoning: msgReasoning,
          cacheRead: msgCacheRead,
          cacheWrite: msgCacheWrite,
          cost: msgCost,
          modelID: assistantMsg.modelID || "N/A",
          providerID: assistantMsg.providerID || "N/A",
        });
      }
    }

    const sessionUsage: SessionUsage = {
      sessionID: session.id,
      title: session.title || "Untitled",
      modelID,
      providerID,
      input,
      output,
      reasoning,
      cacheRead,
      cacheWrite,
      cost,
      messageCount: assistantMessageCount,
    };

    sessionUsages.push(sessionUsage);

    detailedData.push({
      session: {
        id: session.id,
        title: session.title || "Untitled",
        modelID,
        providerID,
        directory: session.directory,
        created: session.time.created,
        updated: session.time.updated,
      },
      usage: {
        input,
        output,
        reasoning,
        cacheRead,
        cacheWrite,
        totalTokens: input + output + reasoning + cacheRead + cacheWrite,
        cost,
        messageCount: assistantMessageCount,
      },
      messages: messageDetails,
    });
  }

  // Sort by creation time (most recent first)
  sessionUsages.reverse();
  detailedData.reverse();

  // Output JSON if requested
  if (options.json) {
    const output = {
      summary: {
        totalSessions: sessionUsages.length,
        totalInput: sessionUsages.reduce((sum, s) => sum + s.input, 0),
        totalOutput: sessionUsages.reduce((sum, s) => sum + s.output, 0),
        totalReasoning: sessionUsages.reduce((sum, s) => sum + s.reasoning, 0),
        totalCacheRead: sessionUsages.reduce((sum, s) => sum + s.cacheRead, 0),
        totalCacheWrite: sessionUsages.reduce((sum, s) => sum + s.cacheWrite, 0),
        totalCost: sessionUsages.reduce((sum, s) => sum + s.cost, 0),
        totalMessages: sessionUsages.reduce((sum, s) => sum + s.messageCount, 0),
      },
      sessions: detailedData,
    };

    const jsonOutput = JSON.stringify(output, null, 2);

    if (options.output) {
      const fs = await import("node:fs/promises");
      await fs.writeFile(options.output, jsonOutput, "utf-8");
      console.log(chalk.green(`✓ JSON output written to: ${options.output}`));
    } else {
      console.log(jsonOutput);
    }
    server.close();
    return;
  }

  // Create table using cli-table3
  const table = new Table({
    head: [
      chalk.cyan.bold("Session ID"),
      chalk.cyan.bold("Title"),
      chalk.cyan.bold("Provider"),
      chalk.cyan.bold("Model"),
      chalk.cyan.bold("Input"),
      chalk.cyan.bold("Output"),
      chalk.cyan.bold("Cache R"),
      chalk.cyan.bold("Cache W"),
      chalk.cyan.bold("Cost"),
    ],
    colWidths: [22, 20, 14, 26, 12, 12, 10, 10, 10],
    wordWrap: true,
    style: {
      head: [],
      border: ["gray"],
    },
  });

  // Add data rows
  for (const usage of sessionUsages) {
    table.push([
      chalk.gray(truncate(usage.sessionID, 20)),
      truncate(usage.title, 18),
      usage.providerID, // Show full provider name
      truncate(usage.modelID, 24),
      formatNumber(usage.input),
      formatNumber(usage.output),
      formatNumber(usage.cacheRead),
      formatNumber(usage.cacheWrite),
      chalk.green(formatCost(usage.cost)),
    ]);
  }

  // Calculate totals
  const totals = sessionUsages.reduce(
    (acc, s) => ({
      input: acc.input + s.input,
      output: acc.output + s.output,
      cacheRead: acc.cacheRead + s.cacheRead,
      cacheWrite: acc.cacheWrite + s.cacheWrite,
      cost: acc.cost + s.cost,
    }),
    { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }
  );

  // Add separator and totals row
  table.push([
    {
      content: chalk.yellow.bold("TOTAL"),
      colSpan: 4,
      hAlign: "right",
    },
    chalk.yellow.bold(formatNumber(totals.input)),
    chalk.yellow.bold(formatNumber(totals.output)),
    chalk.yellow.bold(formatNumber(totals.cacheRead)),
    chalk.yellow.bold(formatNumber(totals.cacheWrite)),
    chalk.yellow.bold(formatCost(totals.cost)),
  ]);

  // Print title
  console.log("\n" + chalk.bold.blue("📊 Session Token Usage"));
  console.log(chalk.gray("═".repeat(144)));

  // Print table
  console.log(table.toString());

  // Print summary footer
  console.log(chalk.gray("─".repeat(144)));
  console.log(
    chalk.dim(`Total Sessions: ${chalk.white.bold(sessionUsages.length)} | `) +
    chalk.dim(`Total Messages: ${chalk.white.bold(sessionUsages.reduce((sum, s) => sum + s.messageCount, 0))} | `) +
    chalk.dim(`Total Tokens: ${chalk.white.bold(formatNumber(totals.input + totals.output + totals.cacheRead + totals.cacheWrite))}`)
  );
  console.log();

  // Close the server to exit
  server.close();
}

const main = defineCommand({
  meta: {
    name: "get-session-usage",
    description: "Display per-session token usage statistics from OpenCode",
  },
  args: {
    json: {
      type: "boolean",
      description: "Output detailed data as JSON",
      default: false,
    },
    output: {
      type: "string",
      description: "Write JSON output to file (requires --json)",
      required: false,
    },
  },
  async run({ args }) {
    await getSessionUsage({
      json: args.json,
      output: args.output,
    });
  },
});

await runMain(main);
