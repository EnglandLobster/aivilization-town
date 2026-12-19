import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type {
  ChatAssistantMessage,
  ChatCompletionClient,
  ChatCompletionRequest,
} from '@aivilization/llm';
import {
  createTownManifest,
  legalCapacityOf,
  OpenSocietyRuntime,
  townV2LifeFeatures,
} from '@aivilization/worker';
import { readW3CityProjection } from '@aivilization/world';
import { runMigrantLightSessions } from './migrantSessions';
import { residentAgentToolsFor } from './residentAgentTools';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function briefOf(request: ChatCompletionRequest): string {
  const user = request.messages.find((message) => message.role === 'user')?.content;
  return typeof user === 'string' ? user : '';
}

test('in-town migrant sees every open room offer and gets one extra housing chance to accept one', async () => {
  const root = mkdtempSync(join(tmpdir(), 'migrant-housing-session-'));
  roots.push(root);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 'migrant-housing-session-s0',
    ...townV2LifeFeatures(1),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  try {
    const cohort = runtime.townDefinition.w3?.migrantLabor;
    expect(cohort).toBeDefined();
    const visitor = `${cohort!.cohortId}-0001`;
    const came = runtime.migrantInvoke(visitor, {
      requestId: 'come',
      operation: 'migrant.consider',
      payload: JSON.stringify({ decision: 'come' }),
    });
    expect(came.ok, came.error).toBe(true);

    const landlords = Object.values(runtime.state.world.agents)
      .filter(
        (agent) =>
          agent.agentId !== visitor &&
          legalCapacityOf(runtime.state, agent.agentId) === 'full' &&
          agent.residenceLocationId !== undefined &&
          agent.residenceLocationId !== null,
      )
      .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'))
      .slice(0, 2)
      .map((agent) => ({
        id: agent.agentId,
        home: agent.residenceLocationId!,
      }));
    expect(landlords).toHaveLength(2);

    const invokeFeature = (
      actorId: string,
      requestId: string,
      operation: string,
      payload: Record<string, unknown>,
    ) => {
      runtime.beginTurn(actorId);
      const result = runtime.invoke(actorId, {
        name: 'feature.invoke',
        requestId,
        arguments: { operation, payload: JSON.stringify(payload) },
      });
      runtime.finishTurn(actorId, { summary: 'test' });
      return result;
    };
    for (const [index, landlord] of landlords.entries()) {
      const offered = invokeFeature(landlord.id, `room-offer-${index}`, 'migrant.rent', {
        visitorId: visitor,
        landlordId: landlord.id,
        placeId: landlord.home,
        monthlyRent: 20 + index * 10,
        floorAreaM2: 12,
      });
      expect(offered.ok, offered.error).toBe(true);
    }
    const clock = () => runtime.state.world.clock.now;
    const roomOffers = Object.values(runtime.state.agreements?.agreements ?? {}).filter(
      (agreement) =>
        agreement.status === 'open' &&
        agreement.counterpartyId === visitor &&
        agreement.legs.some((leg) => leg.kind === 'act' && leg.operation === 'migrant.rent'),
    );
    expect(roomOffers).toHaveLength(2);
    expect(roomOffers.every((agreement) => agreement.expiresAt > clock() + 86_400_000)).toBe(true);

    let targetCalls = 0;
    const targetRequests: ChatCompletionRequest[] = [];
    const client: ChatCompletionClient = {
      url: 'http://127.0.0.1:1/v1/chat/completions',
      complete: (request) => {
        const user = briefOf(request);
        const marker = 'Brief: ';
        const at = user.indexOf(marker);
        const brief = (at >= 0 ? JSON.parse(user.slice(at + marker.length)) : {}) as {
          candidate?: { visitorId?: string };
          offers?: readonly { accept: { operation: string; payload: unknown } }[];
        };
        const target = brief.candidate?.visitorId === visitor;
        let content: string | null = '{"operation":"none"}';
        let toolCalls: ChatAssistantMessage['toolCalls'];
        if (target) {
          targetCalls += 1;
          targetRequests.push(request);
          if (targetCalls >= 2) {
            const room = brief.offers?.find((offer) => offer.accept.operation === 'migrant.rent');
            if (room !== undefined)
              content = JSON.stringify({
                operation: 'migrant.rent',
                payload: room.accept.payload,
              });
          }
          // A tool call in a migrant light session must be ignored: no world action runs.
          toolCalls =
            targetCalls === 1
              ? [
                  {
                    id: 'migrant-tool-1',
                    name: 'give',
                    arguments: JSON.stringify({ recipientId: visitor, money: 1000 }),
                  },
                ]
              : [
                  {
                    id: `migrant-tool-${targetCalls}`,
                    name: 'wait',
                    arguments: JSON.stringify({ summary: 'should not execute' }),
                  },
                ];
          if (targetCalls === 1) content = null;
        }
        const message: ChatAssistantMessage = {
          role: 'assistant',
          content,
          ...(toolCalls === undefined ? {} : { toolCalls }),
        };
        return Promise.resolve({
          model: 'mock-c',
          message,
          finishReason: 'stop',
          usage: { promptTokens: 10, cachedPromptTokens: 0, completionTokens: 5 },
          attempts: 1,
        });
      },
    };

    const outcomes = await runMigrantLightSessions({
      runtime,
      client,
      model: 'mock-c',
      day: 0,
    });
    expect(targetCalls).toBe(2);
    const firstUser = briefOf(targetRequests[0]!);
    expect(firstUser).not.toContain('migrant.consider');
    const firstBrief = JSON.parse(firstUser.slice(firstUser.indexOf('Brief: ') + 7)) as {
      offers?: readonly { accept: { operation: string } }[];
    };
    expect(
      firstBrief.offers?.filter((offer) => offer.accept.operation === 'migrant.rent'),
    ).toHaveLength(2);
    expect(
      outcomes.some(
        (outcome) =>
          outcome.visitorId === visitor && outcome.operation === 'migrant.rent' && outcome.ok,
      ),
    ).toBe(true);
    const features = manifest.enabledG2Features ?? [];
    const expectedTools = residentAgentToolsFor(
      features.length > 0 ? 'gen2' : undefined,
      features.includes('resident-memory-v2') ? 'resident-memory-v2' : undefined,
      features.includes('resident-memory-v2') && features.includes('resident-associative-recall'),
    );
    expect(targetRequests.length).toBeGreaterThan(0);
    for (const request of targetRequests) {
      expect(request.toolChoice).toBeUndefined();
      expect(JSON.stringify(request.tools)).toBe(JSON.stringify(expectedTools));
      expect(request.messages[0]?.content).toMatch(/do not call any tools/iu);
    }
    const housing = readW3CityProjection(runtime.state.world)?.migrants?.[visitor]?.housing;
    expect(housing).toBeDefined();
    expect(landlords.map((landlord) => landlord.id)).toContain(housing!.landlordId);
  } finally {
    runtime.close();
  }
});
