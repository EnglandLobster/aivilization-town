import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { applyCommittedRecord, createReplayState, enumerateWake } from './enumerator.mjs';
import {
  auditSerializedRequest,
  extractBriefFromMessages,
  mergeAuditReports,
} from './requestAuditor.mjs';

const RECORD_MARKERS = [
  '"turn.started"',
  '"AgreementChanged"',
  '"ObligationChanged"',
  '"CaseChanged"',
  '"MessageSent"',
  '"schedule.remind"',
  '"PhysiologyChanged"',
  '"ResidentIllnessChanged"',
  '"EnterpriseEmployeeLeft"',
  '"EnterpriseEmployeeLaidOff"',
  '"EnterpriseEmployeeJoined"',
  '"JobAssigned"',
  '"JobLeft"',
  '"PublicJobLeft"',
  '"PublicOfficeAppointed"',
  '"PublicOfficesSettled"',
];

function lineNeedsParse(line) {
  for (const marker of RECORD_MARKERS) {
    if (line.includes(marker)) return true;
  }
  return false;
}

export function buildInitialStateFromManifest(manifest) {
  const names = {};
  for (const resident of manifest.residents ?? []) {
    names[resident.id] = resident.displayName;
  }
  const initialWorld = manifest.initialWorld ?? {};
  const enterpriseNames = {};
  const employments = {};
  const enterprises = initialWorld.enterprises ?? {};
  const coveredByEnterprise = new Set();
  for (const [enterpriseId, enterprise] of Object.entries(enterprises)) {
    enterpriseNames[enterpriseId] = enterprise.name ?? enterpriseId;
    for (const agentId of enterprise.employeeAgentIds ?? []) {
      coveredByEnterprise.add(agentId);
      const dailyCents =
        enterprise.employeeWageOffers?.[agentId] ?? enterprise.jobPosting?.wageOffer ?? null;
      if (!employments[agentId]) employments[agentId] = [];
      employments[agentId].push({
        kind: 'enterprise',
        enterpriseId,
        workplaceName: enterprise.name ?? enterpriseId,
        occupationName: enterprise.occupationName ?? '雇员',
        dailyCents,
        employerId: enterprise.ownerAgentId ?? null,
        agreementId: null,
        until: null,
        startedAt: 0,
      });
    }
  }
  const agents = initialWorld.agents ?? {};
  for (const [agentId, agent] of Object.entries(agents)) {
    const job = agent.job;
    if (typeof job === 'string' && job && !coveredByEnterprise.has(agentId)) {
      if (!employments[agentId]) employments[agentId] = [];
      employments[agentId].push({
        kind: 'public',
        enterpriseId: null,
        workplaceName: null,
        occupationName: job,
        dailyCents: null,
        employerId: 'town',
        agreementId: null,
        until: null,
        startedAt: 0,
      });
    }
  }
  const body = {};
  for (const [agentId, agent] of Object.entries(agents)) {
    if (agent.physiology) {
      body[agentId] = {
        health: agent.physiology.health,
        satiety: agent.physiology.satiety,
        energy: agent.physiology.energy,
        at: 0,
      };
    }
  }
  return { names, initialState: { employments, body, enterpriseNames } };
}

export function listJournalFiles(root) {
  const segmentsDir = join(root, 'journal-segments');
  const files = [];
  // Segments are ascending, then the tail journal.jsonl. This is the recorded commit order.
  if (existsSync(segmentsDir) && statSync(segmentsDir).isDirectory()) {
    for (const name of readdirSync(segmentsDir).sort()) {
      if (name.endsWith('.jsonl')) files.push(join(segmentsDir, name));
    }
  }
  const tail = join(root, 'journal.jsonl');
  if (existsSync(tail)) files.push(tail);
  return files;
}

export async function scanJournal(files, onRecord) {
  for (const file of files) {
    const stream = createReadStream(file, { encoding: 'utf8' });
    const reader = createInterface({ input: stream, crlfDelay: Infinity });
    for await (const line of reader) {
      if (!line || !lineNeedsParse(line)) continue;
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      await onRecord(record);
    }
  }
}

function loadTraceBrief(root, actorId, turnId) {
  if (!turnId) return { brief: null, tracePath: null };
  const candidate = join(root, 'agent', actorId, `${turnId}.json`);
  if (existsSync(candidate)) {
    try {
      const trace = JSON.parse(readFileSync(candidate, 'utf8'));
      return { brief: extractBriefFromMessages(trace.messages ?? []), tracePath: candidate };
    } catch {
      return { brief: null, tracePath: candidate };
    }
  }
  return { brief: null, tracePath: candidate };
}

/**
 * Audit one read-only archive snapshot (the town directory itself, not a nested /town).
 * The archive is never written. Only lines containing relevant raw event markers are parsed.
 */
export async function auditArchiveSnapshot(root, options = {}) {
  const manifestPath = join(root, 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`archive snapshot missing manifest.json: ${root}`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const { names, initialState } = buildInitialStateFromManifest(manifest);
  const state = createReplayState({ names, initialState });
  state.enterpriseNames = new Map(Object.entries(initialState.enterpriseNames ?? {}));
  const files = listJournalFiles(root);
  const lastWakeAt = new Map();
  const reports = [];
  const skipped = { noTrace: 0, emptyBrief: 0, untracedTurns: [] };
  let starts = 0;
  let sequenceSeen = 0;
  let minAt = Infinity;
  let maxAt = -Infinity;
  const progress = options.onProgress;

  await scanJournal(files, (record) => {
    if (
      record.capability === 'turn.started' &&
      Array.isArray(record.residents) &&
      record.residents.length > 0
    ) {
      starts += 1;
      sequenceSeen = record.sequence ?? sequenceSeen;
      const resident = record.residents[0];
      const actorId = resident.actorId ?? record.actorId;
      const turnId = record.requestId ?? resident.activeTurnId;
      const at = typeof record.at === 'number' ? record.at : state.lastAt;
      if (typeof at === 'number') {
        minAt = Math.min(minAt, at);
        maxAt = Math.max(maxAt, at);
      }
      const { brief, tracePath } = loadTraceBrief(root, actorId, turnId);
      if (brief == null) {
        skipped.noTrace += 1;
        if (skipped.untracedTurns.length < 20) {
          skipped.untracedTurns.push({ turnId, actorId, at, tracePath });
        }
        lastWakeAt.set(actorId, at);
        return;
      }
      if (!brief.trim()) {
        skipped.emptyBrief += 1;
        lastWakeAt.set(actorId, at);
        return;
      }
      const wake = {
        turnId,
        requestId: turnId,
        actorId,
        at,
        sequence: record.sequence,
        wakeReason: resident.wakeReason ?? '',
        unreadMessageIds: resident.unreadMessageIds ?? [],
      };
      const previousWakeAt = lastWakeAt.get(actorId);
      const enumerated = enumerateWake(state, wake, { previousWakeAt });
      const report = auditSerializedRequest({
        items: enumerated.items,
        forbiddenLeaks: [],
        brief,
        wake,
      });
      reports.push(report);
      lastWakeAt.set(actorId, at);
      if (progress && reports.length % (options.progressEvery ?? 1000) === 0) {
        progress({
          requests: reports.length,
          starts,
          at,
          lastSequence: record.sequence,
        });
      }
      return;
    }
    applyCommittedRecord(state, record);
  });

  const aggregate = mergeAuditReports(reports, { exampleLimit: options.exampleLimit ?? 5 });
  // Additional useful counts for the report.
  const statusCounts = { full: 0, explicitOverflow: 0, silentOmission: 0 };
  const silentByKind = {};
  const silentReasons = {};
  const overflowRoutes = {};
  for (const report of reports) {
    for (const item of report.items) {
      if (item.status === 'full') statusCounts.full += 1;
      else if (item.status === 'explicit-overflow') {
        statusCounts.explicitOverflow += 1;
        overflowRoutes[item.reason] = (overflowRoutes[item.reason] ?? 0) + 1;
      } else {
        statusCounts.silentOmission += 1;
        silentByKind[item.kind] = (silentByKind[item.kind] ?? 0) + 1;
        silentReasons[item.reason] = (silentReasons[item.reason] ?? 0) + 1;
      }
    }
  }
  return {
    root,
    archiveName: options.name ?? root.split('/').filter(Boolean).at(-1),
    scanned: {
      journalFiles: files.length,
      turnStarts: starts,
      tracedRequestsAudited: reports.length,
      skippedNoTrace: skipped.noTrace,
      skippedEmptyBrief: skipped.emptyBrief,
      untracedTurnsSample: skipped.untracedTurns,
      maxSequence: sequenceSeen,
      minAt,
      maxAt,
    },
    summary: aggregate.summary,
    examples: aggregate.examples,
    examplesByKind: aggregate.examplesByKind,
    statusCounts,
    silentByKind,
    silentReasons,
    overflowRoutes,
  };
}
