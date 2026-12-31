# Yukino Chat contributor guide

- Use CodeGraph to explore references and callers. Refresh its index after substantial edits.
- The root is a pnpm workspace. Use Node 24 and the pnpm version pinned in `package.json`.
- Build both [local packages](README.md#local-packages) before `pnpm setup`. Keep the SDK and Sentry dependencies on `file:`.
- `client/` is the React app. Follow `client/eslint.config.ts` and Prettier. Prefer Tailwind utilities and the existing shadcn components. Check touch, landscape and narrow layouts.
- `server/` is the TypeScript API. Follow `server/biome.json`. Keep PostgreSQL and SQLite schemas and migrations aligned. Regenerate both clients with `pnpm db:generate`. Generated files are disposable.
- Keep tests in TypeScript. Run `pnpm check` before delivery. Use disposable databases for HTTP and WebSocket smoke tests. The live SDK test calls a configured model.
- Keep credentials, runtime data and rendered host configuration outside Git. See [deployment](deploy/README.md) and [operations](docs/OPERATIONS.md).
