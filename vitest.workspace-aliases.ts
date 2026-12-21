import { fileURLToPath } from 'node:url';

const workspaceRoot = new URL('./', import.meta.url);

export const workspaceAliases = {
  '@aivilization/governance': fileURLToPath(
    new URL('packages/governance/src/index.ts', workspaceRoot),
  ),
  '@aivilization/premises': fileURLToPath(new URL('packages/premises/src/index.ts', workspaceRoot)),
  '@aivilization/materials': fileURLToPath(
    new URL('./packages/materials/src/index.ts', import.meta.url),
  ),
  '@aivilization/industry': fileURLToPath(
    new URL('./packages/industry/src/index.ts', import.meta.url),
  ),
  '@aivilization/services': fileURLToPath(
    new URL('./packages/services/src/index.ts', import.meta.url),
  ),
  '@aivilization/knowledge': fileURLToPath(
    new URL('./packages/knowledge/src/index.ts', import.meta.url),
  ),
  '@aivilization/authority': fileURLToPath(
    new URL('packages/authority/src/index.ts', workspaceRoot),
  ),
  '@aivilization/commerce': fileURLToPath(new URL('packages/commerce/src/index.ts', workspaceRoot)),
  '@aivilization/collaboration': fileURLToPath(
    new URL('packages/collaboration/src/index.ts', workspaceRoot),
  ),
  '@aivilization/information': fileURLToPath(
    new URL('packages/information/src/index.ts', workspaceRoot),
  ),
  '@aivilization/residents': fileURLToPath(new URL('apps/residents/src/index.ts', workspaceRoot)),
  '@aivilization/agent-runtime': fileURLToPath(
    new URL('packages/agent-runtime/src/index.ts', workspaceRoot),
  ),
  '@aivilization/api': fileURLToPath(new URL('apps/api/src/index.ts', workspaceRoot)),
  '@aivilization/content/countyTown2024V2b': fileURLToPath(
    new URL('packages/content/src/countyTown2024V2b/index.ts', workspaceRoot),
  ),
  '@aivilization/content/countyTown2024V3': fileURLToPath(
    new URL('packages/content/src/countyTown2024V3/index.ts', workspaceRoot),
  ),
  '@aivilization/content/countyTown2024G2': fileURLToPath(
    new URL('packages/content/src/countyTown2024G2/index.ts', workspaceRoot),
  ),
  '@aivilization/content/metro2024V4': fileURLToPath(
    new URL('packages/content/src/metro2024V4/index.ts', workspaceRoot),
  ),
  '@aivilization/content/civilization2024V5': fileURLToPath(
    new URL('packages/content/src/civilization2024V5/index.ts', workspaceRoot),
  ),
  '@aivilization/content/civilization2024G2': fileURLToPath(
    new URL('packages/content/src/civilization2024G2/index.ts', workspaceRoot),
  ),
  '@aivilization/content/countyTown2024V2': fileURLToPath(
    new URL('packages/content/src/countyTown2024V2/index.ts', workspaceRoot),
  ),
  '@aivilization/content': fileURLToPath(new URL('packages/content/src/index.ts', workspaceRoot)),
  '@aivilization/agreements': fileURLToPath(
    new URL('packages/agreements/src/index.ts', workspaceRoot),
  ),
  '@aivilization/credit': fileURLToPath(new URL('packages/credit/src/index.ts', workspaceRoot)),
  '@aivilization/economy': fileURLToPath(new URL('packages/economy/src/index.ts', workspaceRoot)),
  '@aivilization/enterprise': fileURLToPath(
    new URL('packages/enterprise/src/index.ts', workspaceRoot),
  ),
  '@aivilization/llm': fileURLToPath(new URL('packages/llm/src/index.ts', workspaceRoot)),
  '@aivilization/memory': fileURLToPath(new URL('packages/memory/src/index.ts', workspaceRoot)),
  '@aivilization/observability/vitality': fileURLToPath(
    new URL('packages/observability/src/vitality/index.ts', workspaceRoot),
  ),
  '@aivilization/observability': fileURLToPath(
    new URL('packages/observability/src/index.ts', workspaceRoot),
  ),
  '@aivilization/server': fileURLToPath(new URL('apps/server/src/index.ts', workspaceRoot)),
  '@aivilization/sim-core': fileURLToPath(new URL('packages/sim-core/src/index.ts', workspaceRoot)),
  '@aivilization/society': fileURLToPath(new URL('packages/society/src/index.ts', workspaceRoot)),
  '@aivilization/worker/observation': fileURLToPath(
    new URL('apps/worker/src/openSociety/observation/index.ts', workspaceRoot),
  ),
  '@aivilization/worker/test-fixtures': fileURLToPath(
    new URL('apps/worker/src/openSociety/testFixtures/smallTownDefinition.ts', workspaceRoot),
  ),
  '@aivilization/worker': fileURLToPath(new URL('apps/worker/src/index.ts', workspaceRoot)),
  '@aivilization/web': fileURLToPath(new URL('apps/web/src/index.ts', workspaceRoot)),
  '@aivilization/world': fileURLToPath(new URL('packages/world/src/index.ts', workspaceRoot)),
} as const;
