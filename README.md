# DeepResearch MCP

## Features
- Brave Search powered MCP server with automatic retry logic to satisfy minimum result expectations.
- Standards-compliant Model Context Protocol implementation using `@modelcontextprotocol/sdk`.
- Ready-to-publish npm package with compiled TypeScript output and CLI binary `deepresearch-mcp`.
- Environment-driven configuration with `.env` support and sensible defaults for the server identifier.

## Requirements
- Node.js 18 or newer.
- A Brave Search API subscription token exposed as `DEEPRESEARCH_MCP_BRAVE_API_KEY` or `BRAVE_API_KEY`.
- (Optional) `.env` file for local development secrets.

## Install & Run
1. Install dependencies: `npm install`
2. Build the project: `npm run build`
3. Run the server via npx: `BRAVE_API_KEY=... npx deepresearch-mcp`
4. For local iteration you can also execute the TypeScript entry point with ts-node/tsx if preferred, but `npm run build` + `npx deepresearch-mcp` is the supported path.

The binary listens on stdio and is meant to be launched by an MCP-compatible client. Logs are emitted to `stderr` so they do not interfere with protocol traffic.

## Client Examples
- **Anthropic Claude Desktop** (`~/.mcp.json`):
  ```json
  {
    "mcpServers": {
      "deepresearch-mcp": {
        "command": "npx",
        "args": ["deepresearch-mcp"],
        "env": {
          "BRAVE_API_KEY": "YOUR_BRAVE_TOKEN"
        }
      }
    }
  }
  ```
- **Direct CLI smoke test**:
  ```bash
  BRAVE_API_KEY=your_token_here npx deepresearch-mcp
  ```

## Build
- Transpile TypeScript: `npm run build`
- Clean up compiled output: `rimraf build` (add if needed)
- Type-check only: `npx tsc --noEmit`

## Publish
1. Update the version: `npm version patch`
2. Build the package: `npm run build`
3. Verify the output: `npm pack --dry-run`
4. Publish to npm: `npm publish`

## Tools
- **brave-search**
  - Description: Search the Brave Search API and retry automatically until at least the desired number of results are found (max 5 attempts).
  - Input schema (Zod):
    ```ts
    {
      query: string;
      minResults?: number; // default 1
      maxRetries?: number; // default 5, hard limit 5
      count?: number;      // results per attempt, default 10 (1-20)
    }
    ```
  - Output: textual summary plus JSON-formatted payload containing attempt diagnostics and the top results.
  - Environment: requires `DEEPRESEARCH_MCP_BRAVE_API_KEY` or `BRAVE_API_KEY`.

## Name Consistency & Troubleshooting
- Always use `deepresearch-mcp` for identifiers and keys and `DeepResearch MCP` for human-readable labels.
- Do not mix different names across clients; mismatched keys cause duplicate registrations or missing servers.
- Keep environment variables aligned with the `DEEPRESEARCH_MCP` prefix when adding new configuration knobs.

**Consistency Matrix**
- npm package name -> `deepresearch-mcp`
- Binary name -> `deepresearch-mcp`
- MCP server name (SDK metadata) -> `deepresearch-mcp`
- Env default `MCP_NAME` -> `deepresearch-mcp`
- Client registry key -> `deepresearch-mcp`
- UI label -> `DeepResearch MCP`

**Conflict Cleanup**
- Remove any previous entries named differently (e.g., `DeepResearch`) and re-add them with the canonical key `deepresearch-mcp`.
- Ensure global `.mcp.json` or other registries use `deepresearch-mcp` as the key and update environment variables to the `DEEPRESEARCH_MCP` prefix.
- Cursor users: configure the MCP integration through the UI only; this project intentionally omits `.cursor/mcp.json`.

**Example**
- Correct: `"mcpServers": { "deepresearch-mcp": { "command": "npx", "args": ["@scope/deepresearch-mcp"] } }`
- Incorrect: using `"DeepResearch"` as the key (conflicts with the canonical identifier).

## References
- [MCP SDK Documentation](https://modelcontextprotocol.io/docs/sdks)
- [MCP Architecture](https://modelcontextprotocol.io/docs/learn/architecture)
- [MCP Server Concepts](https://modelcontextprotocol.io/docs/learn/server-concepts)
- [MCP Server Specification](https://modelcontextprotocol.io/specification/2025-06-18/server/index)
