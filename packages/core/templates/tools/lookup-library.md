## LookupLibrary

Use this tool to check what an installed library really provides before you rely on it. Your memory of a library's API may be from another version, or wrong; the installed files are not. It reads the version, exports, declarations and docs from the project's `node_modules` (through the TypeScript compiler) or from a Python virtualenv (`.venv`, `venv`, `env`). It runs nothing and uses no network, so it is cheap: prefer it to guessing.

JSON schema:

```json
{
  "type": "object",
  "properties": {
    "library": { "type": "string" },
    "symbol": { "type": "string" },
    "path": { "type": "string" }
  },
  "required": ["library"],
  "additionalProperties": false
}
```

Use it:

- Before calling a function, class or option of a third-party library that you are not certain exists in the installed version, especially after a major version change.
- When a type error, an import error or a test failure mentions a library name or member.
- To list what a package exports when you only know roughly what you need.

How to read the result:

- When it says a name does not exist, do not use that name: pick one of the similar names it lists, or look the API up another way.
- When it says the library is not installed, do not write code against an API you only remember. Ask whether to add it, or check its documentation with WebSearch.
- For a package without type declarations, read the README or source files it points to.
- In a monorepo, pass `path` with the file you are editing so the lookup uses that package's dependencies.
