import dotenv from "dotenv";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

dotenv.config();

const CANONICAL_ID = "deepresearch-mcp";
const CANONICAL_DISPLAY = "DeepResearch MCP";
const CANONICAL_CONST = "DEEPRESEARCH_MCP";
const SERVER_NAME = process.env.MCP_NAME ?? CANONICAL_ID;

const HARD_MAX_RETRIES = 5;
const DEFAULT_RESULT_COUNT = 10;
const BRAVE_API_URL = process.env.BRAVE_API_URL ?? "https://api.search.brave.com/res/v1/web/search";

const resolveApiKey = (): string | null => {
  return process.env[`${CANONICAL_CONST}_BRAVE_API_KEY`] ?? process.env.BRAVE_API_KEY ?? null;
};

if (!resolveApiKey()) {
  console.error(
    `[${CANONICAL_DISPLAY}] Warning: no Brave Search API key found. Set ${CANONICAL_CONST}_BRAVE_API_KEY or BRAVE_API_KEY before calling tools.`
  );
}

const server = new McpServer(
  {
    name: SERVER_NAME,
    version: "0.1.0",
  },
  {
    instructions: [
      `${CANONICAL_DISPLAY} exposes Brave Search via the Model Context Protocol.`,
      `Set ${CANONICAL_CONST}_BRAVE_API_KEY or BRAVE_API_KEY with your Brave Search subscription token before invoking tools.`,
      `Optional: set MCP_NAME to override the server identifier (default: ${CANONICAL_ID}).`,
    ].join("\n"),
  }
);

const BraveSearchArgsSchema = z
  .object({
    query: z
      .string()
      .min(1, "Provide a non-empty query to search Brave.")
      .describe("Search query passed to Brave Search."),
    minResults: z
      .number()
      .int()
      .min(0)
      .max(50)
      .default(1)
      .describe("Minimum number of results expected before stopping retries."),
    maxRetries: z
      .number()
      .int()
      .min(1)
      .max(HARD_MAX_RETRIES)
      .default(HARD_MAX_RETRIES)
      .describe("Maximum total attempts (including the first). Hard limited to 5."),
    count: z
      .number()
      .int()
      .min(1)
      .max(20)
      .default(DEFAULT_RESULT_COUNT)
      .describe("Number of web results to request per attempt (1-20)."),
  })
  .strict();

type BraveSearchArgs = z.infer<typeof BraveSearchArgsSchema>;

type BraveWebResult = {
  title?: string;
  url?: string;
  description?: string;
  snippet?: string;
  meta_url?: {
    display_url?: string;
  };
  score?: number;
};

type BraveSearchResponse = {
  web?: {
    results?: BraveWebResult[];
    totalResults?: number;
    estimatedResults?: number;
  };
  query?: {
    original?: string;
  };
};

type AttemptSummary = {
  attempt: number;
  resultCount: number;
  expectationMet: boolean;
  error?: string;
};

function ensureApiKey(): string {
  const apiKey = resolveApiKey();
  if (!apiKey) {
    throw new Error(
      `${CANONICAL_DISPLAY} requires ${CANONICAL_CONST}_BRAVE_API_KEY or BRAVE_API_KEY. Update your environment and try again.`
    );
  }
  return apiKey;
}

async function performBraveSearch(args: BraveSearchArgs, signal: AbortSignal): Promise<BraveSearchResponse> {
  const apiKey = ensureApiKey();
  const count = Math.min(Math.max(args.count, 1), 20);
  const url = new URL(BRAVE_API_URL);
  url.searchParams.set("q", args.query);
  url.searchParams.set("source", "web");
  url.searchParams.set("count", String(count));
  url.searchParams.set("offset", "0");

  const response = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "X-Subscription-Token": apiKey,
      "User-Agent": `${CANONICAL_DISPLAY}/0.1.0 (MCP Server)`
    },
    signal,
  });

  if (!response.ok) {
    const errorBody = await safeReadBody(response);
    throw new Error(
      `Brave Search request failed with status ${response.status} ${response.statusText}: ${errorBody}`
    );
  }

  return (await response.json()) as BraveSearchResponse;
}

async function safeReadBody(response: globalThis.Response): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    return `Unable to read response body: ${error instanceof Error ? error.message : String(error)}`;
  }
}

function normalizeResults(results: BraveWebResult[]): BraveWebResult[] {
  return results.filter((result) => Boolean(result && (result.title || result.url)));
}

function summarizeAttempts(attempts: AttemptSummary[]): string {
  if (!attempts.length) {
    return "No attempts recorded.";
  }

  return attempts
    .map((attempt) => {
      if (attempt.error) {
        return `Attempt ${attempt.attempt}: error - ${attempt.error}`;
      }

      const statusLabel = attempt.expectationMet ? "met expectation" : "below expectation";
      return `Attempt ${attempt.attempt}: ${attempt.resultCount} results (${statusLabel})`;
    })
    .join("\n");
}

function buildResultText(results: BraveWebResult[]): string {
  if (!results.length) {
    return "No results returned.";
  }

  const limited = results.slice(0, Math.min(results.length, 5));

  return limited
    .map((result, index) => {
      const title = result.title ?? result.url ?? "Untitled result";
      const url = result.url ?? result.meta_url?.display_url ?? "(no URL provided)";
      const snippet = result.description ?? result.snippet ?? "";
      const score = typeof result.score === "number" ? ` (score ${result.score.toFixed(3)})` : "";
      const snippetBlock = snippet ? `\n${snippet}` : "";
      return `${index + 1}. ${title}${score}\n${url}${snippetBlock}`;
    })
    .join("\n\n");
}

server.tool(
  "brave-search",
  "Searches the Brave Search API and retries automatically until the expected number of results are found (up to five attempts).",
  BraveSearchArgsSchema.shape,
  async (args, extra) => {
    const parsed = await BraveSearchArgsSchema.safeParseAsync(args);
    if (!parsed.success) {
      throw new Error(`Invalid arguments for brave-search: ${parsed.error.message}`);
    }

    const input = parsed.data;
    const expectedResults = Math.max(input.minResults, 0);
    const maxAttempts = Math.min(Math.max(input.maxRetries, 1), HARD_MAX_RETRIES);
    const attempts: AttemptSummary[] = [];

    let finalResponse: BraveSearchResponse | undefined;
    let finalResults: BraveWebResult[] = [];
    let attempt = 0;
    let lastError: string | undefined;

    while (attempt < maxAttempts) {
      attempt += 1;
      try {
        const response = await performBraveSearch(input, extra.signal);
        const rawResults = response.web?.results ?? [];
        const normalized = normalizeResults(rawResults);

        const expectationMet = normalized.length >= expectedResults;
        attempts.push({
          attempt,
          resultCount: normalized.length,
          expectationMet,
        });

        finalResponse = response;
        finalResults = normalized;

        if (expectationMet || expectedResults === 0) {
          break;
        }

        if (attempt < maxAttempts) {
          console.error(
            `[${CANONICAL_DISPLAY}] Attempt ${attempt} returned ${normalized.length} results (< ${expectedResults}). Retrying...`
          );
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          throw new Error("Brave search request was cancelled by the client.");
        }

        lastError = error instanceof Error ? error.message : String(error);
        attempts.push({
          attempt,
          resultCount: 0,
          expectationMet: false,
          error: lastError,
        });

        console.error(`[${CANONICAL_DISPLAY}] Attempt ${attempt} failed: ${lastError}`);

        if (attempt >= maxAttempts) {
          throw new Error(`Brave search failed after ${attempt} attempts: ${lastError}`);
        }
      }
    }

    if (!finalResponse) {
      throw new Error(lastError ?? "Brave search did not yield any response.");
    }

    const expectationMet = attempts.some((record) => record.expectationMet);
    const truncatedResults = finalResults.slice(0, Math.min(finalResults.length, input.count));

    const textBlocks: string[] = [
      `${CANONICAL_DISPLAY} Brave Search`,
      `Server name: ${SERVER_NAME}`,
      `Query: ${input.query}`,
      `Attempts run: ${attempts.length} (max ${maxAttempts})`,
      `Expectation met: ${expectationMet ? "yes" : "no"} (need >= ${expectedResults}, final count ${finalResults.length})`,
      `Attempt summary:\n${summarizeAttempts(attempts)}`,
      `Top results:\n${buildResultText(truncatedResults)}`,
    ];

    const jsonSummary = {
      query: input.query,
      serverName: SERVER_NAME,
      expectedMinResults: expectedResults,
      attempts,
      expectationMet,
      finalResultCount: finalResults.length,
      results: truncatedResults.map((result) => ({
        title: result.title,
        url: result.url ?? result.meta_url?.display_url,
        description: result.description ?? result.snippet,
        score: result.score,
      })),
      apiEndpoint: BRAVE_API_URL,
    };

    return {
      content: [
        {
          type: "text",
          text: textBlocks.join("\n\n"),
        },
        {
          type: "text",
          text: `JSON summary:\n${JSON.stringify(jsonSummary, null, 2)}`,
        },
      ],
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[${CANONICAL_DISPLAY}] MCP server started on stdio as ${SERVER_NAME}.`);
}

main().catch((error) => {
  console.error(
    `[${CANONICAL_DISPLAY}] Fatal error: ${error instanceof Error ? error.stack ?? error.message : String(error)}`
  );
  process.exit(1);
});
