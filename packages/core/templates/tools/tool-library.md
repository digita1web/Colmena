## ToolSearch and CallTool

The tools of connectors (MCP servers) are not in your tool list. They are in a tool library: a hidden message tells you which connectors are connected.

- Use `ToolSearch` with what the tool should do (for example `create github issue`) or its exact name. It returns the exact name, the description and the parameter schema of the best matches.
- Then run it with `CallTool`, passing that exact name and an `arguments` object that follows the schema. It goes through the same permissions as any connector tool.
- Search again with other words if nothing fits, or use `offset` to see more results. Do not guess tool names: `CallTool` only runs names that ToolSearch returned.
