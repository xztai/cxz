# Frontend

Follow the [shared API and security rules](../AGENTS.md). Use TypeScript, Svelte 5 and pnpm.

- Use the Svelte MCP section index and relevant documentation when working on components. Run the Svelte autofixer on changed components and resolve its findings.
- Update the OpenAPI contract and run `pnpm generate:api` for API changes. Keep browser requests same-origin.
- Run `pnpm lint`, `pnpm check`, `pnpm test:unit --run` and `pnpm build` from this directory. Use Playwright for browser flows.
