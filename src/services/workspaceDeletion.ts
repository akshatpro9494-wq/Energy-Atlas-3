/**
 * Verified owner-only recursive workspace deletion orchestrator.
 *
 * Firestore parent-document deletion does NOT delete subcollections automatically.
 * This helper drains every workspace subcollection and non-owner membership mirror
 * in bounded paginated batches, verifies every subcollection is empty, and ONLY THEN
 * executes the atomic final batch deleting the parent site document and owner links.
 *
 * If any step fails or documents remain, the parent site document is intentionally
 * preserved so the owner retains permission to inspect or retry cleanup safely.
 */

export const WORKSPACE_SUBCOLLECTIONS = [
  'usage_records',
  'anomalies',
  'calendar_events',
  'appliances',
  'scenarios',
  'actions',
  'goals',
  'recommendation_snapshots',
  'profiles',
  'tariffs',
  'emission_factors',
] as const;

export type WorkspaceSubcollection = (typeof WORKSPACE_SUBCOLLECTIONS)[number];

export interface WorkspaceDeletionFailure {
  collection: string;
  reason: string;
}

export interface WorkspaceDeletionReport {
  completed: boolean;
  deletedCounts: Record<string, number>;
  deletedMemberCount: number;
  deletedMemberMirrorCount: number;
  failedCollections: WorkspaceDeletionFailure[];
  failedMemberMirrors: string[];
  remainingCollections: string[];
}

export class WorkspaceDeletionIncompleteError extends Error {
  public readonly report: WorkspaceDeletionReport;

  constructor(message: string, report: WorkspaceDeletionReport) {
    super(message);
    this.name = 'WorkspaceDeletionIncompleteError';
    this.report = report;
  }
}

export interface WorkspaceDeletionAdapter {
  /** Authoritatively verify caller owns the workspace before deleting anything. */
  verifyOwnership: () => Promise<boolean>;
  /** Delete one bounded batch (up to batchSize) from a subcollection. Returns deleted count and whether more may exist. */
  deleteSubcollectionBatch: (
    subcollection: WorkspaceSubcollection,
    batchSize: number
  ) => Promise<{ deletedCount: number; reachedLimit: boolean }>;
  /** Fetch one page of non-owner member UIDs (up to batchSize). */
  listNonOwnerMemberIds: (batchSize: number) => Promise<string[]>;
  /** Remove a non-owner member's /users/{uid}/memberships/{siteId} mirror pointer (idempotent when already absent). */
  deleteMemberMirror: (memberUid: string) => Promise<void>;
  /** Remove a batch of non-owner /sites/{siteId}/members/{uid} documents. */
  deleteSiteMembersBatch: (memberUids: string[]) => Promise<number>;
  /** Confirm whether any documents remain in a subcollection (limit 1). */
  hasRemainingInSubcollection: (subcollection: WorkspaceSubcollection) => Promise<boolean>;
  /** Confirm whether any non-owner members remain in /sites/{siteId}/members. */
  hasRemainingNonOwnerMembers: () => Promise<boolean>;
  /** Commit the final atomic batch deleting site doc, owner member doc, and owner directory pointer. */
  commitFinalAtomicDelete: () => Promise<void>;
}

export interface WorkspaceDeletionOptions {
  batchSize?: number;
  memberBatchSize?: number;
  maxIterationsPerCollection?: number;
}

function describeError(err: unknown): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  return 'Unexpected deletion error';
}

export async function runVerifiedWorkspaceCleanup(
  adapter: WorkspaceDeletionAdapter,
  options: WorkspaceDeletionOptions = {}
): Promise<WorkspaceDeletionReport> {
  const batchSize = options.batchSize ?? 200;
  const memberBatchSize = options.memberBatchSize ?? 100;
  const maxIterations = options.maxIterationsPerCollection ?? 250;

  const report: WorkspaceDeletionReport = {
    completed: false,
    deletedCounts: {},
    deletedMemberCount: 0,
    deletedMemberMirrorCount: 0,
    failedCollections: [],
    failedMemberMirrors: [],
    remainingCollections: [],
  };

  const isOwner = await adapter.verifyOwnership();
  if (!isOwner) {
    throw new WorkspaceDeletionIncompleteError(
      'Only the verified workspace owner can permanently delete this workspace. No data was removed.',
      report
    );
  }

  // 1. Drain all 11 workspace subcollections in bounded batches
  for (const sub of WORKSPACE_SUBCOLLECTIONS) {
    let totalDeleted = 0;
    try {
      let iterations = 0;
      let continueLoop = true;
      while (continueLoop) {
        iterations += 1;
        if (iterations > maxIterations) {
          report.failedCollections.push({
            collection: sub,
            reason: `Exceeded ${maxIterations} batch iterations; retry to finish removing remaining records.`,
          });
          break;
        }
        const res = await adapter.deleteSubcollectionBatch(sub, batchSize);
        totalDeleted += res.deletedCount;
        if (res.deletedCount === 0 || !res.reachedLimit) {
          continueLoop = false;
        }
      }
    } catch (err) {
      report.failedCollections.push({
        collection: sub,
        reason: describeError(err),
      });
    }
    report.deletedCounts[sub] = totalDeleted;
  }

  // 2. Drain all non-owner members and their /users/{uid}/memberships/{siteId} mirror indexes
  const failedMirrorSet = new Set<string>();
  try {
    let memberIterations = 0;
    while (true) {
      memberIterations += 1;
      if (memberIterations > maxIterations) {
        report.failedCollections.push({
          collection: 'members',
          reason: `Exceeded ${maxIterations} member cleanup iterations; retry to finish.`,
        });
        break;
      }
      const memberIds = (await adapter.listNonOwnerMemberIds(memberBatchSize)).filter(
        (uid) => !failedMirrorSet.has(uid)
      );
      if (memberIds.length === 0) break;

      const removableIds: string[] = [];
      for (const uid of memberIds) {
        try {
          await adapter.deleteMemberMirror(uid);
          report.deletedMemberMirrorCount += 1;
          removableIds.push(uid);
        } catch {
          failedMirrorSet.add(uid);
          report.failedMemberMirrors.push(uid);
        }
      }

      if (removableIds.length > 0) {
        const deletedMembers = await adapter.deleteSiteMembersBatch(removableIds);
        report.deletedMemberCount += deletedMembers;
      }

      // Prevent spinning infinitely if every member in this page had a mirror delete failure
      if (removableIds.length === 0) {
        break;
      }
    }
  } catch (err) {
    report.failedCollections.push({
      collection: 'members',
      reason: describeError(err),
    });
  }

  // 3. Post-cleanup verification sweep before touching the parent workspace document
  for (const sub of WORKSPACE_SUBCOLLECTIONS) {
    try {
      const stillHasDocs = await adapter.hasRemainingInSubcollection(sub);
      if (stillHasDocs) {
        report.remainingCollections.push(sub);
      }
    } catch (err) {
      if (!report.failedCollections.some((f) => f.collection === sub)) {
        report.failedCollections.push({
          collection: sub,
          reason: `Verification failed: ${describeError(err)}`,
        });
      }
      report.remainingCollections.push(sub);
    }
  }

  try {
    const hasMembers = await adapter.hasRemainingNonOwnerMembers();
    if (hasMembers) {
      report.remainingCollections.push('members');
    }
  } catch (err) {
    if (!report.failedCollections.some((f) => f.collection === 'members')) {
      report.failedCollections.push({
        collection: 'members',
        reason: `Verification failed: ${describeError(err)}`,
      });
    }
    report.remainingCollections.push('members');
  }

  // 4. Refuse to delete parent site if anything failed or remains
  if (
    report.failedCollections.length > 0 ||
    report.remainingCollections.length > 0 ||
    report.failedMemberMirrors.length > 0
  ) {
    const totalRemoved =
      Object.values(report.deletedCounts).reduce((sum, n) => sum + n, 0) +
      report.deletedMemberCount;
    const issues = Array.from(
      new Set([
        ...report.failedCollections.map((f) => f.collection),
        ...report.remainingCollections,
        ...(report.failedMemberMirrors.length > 0 ? ['member directory pointers'] : []),
      ])
    );

    const summaryParts = [
      `Permanent deletion stopped before removing the workspace record so you can safely retry.`,
      totalRemoved > 0 ? `${totalRemoved} associated document(s) were removed.` : 'No associated documents were removed.',
      `Remaining or failed: ${issues.join(', ')}.`,
    ];
    throw new WorkspaceDeletionIncompleteError(summaryParts.join(' '), report);
  }

  // 5. Commit final atomic batch: site doc + owner member doc + owner membership mirror
  try {
    await adapter.commitFinalAtomicDelete();
  } catch (err) {
    report.failedCollections.push({
      collection: 'site',
      reason: describeError(err),
    });
    throw new WorkspaceDeletionIncompleteError(
      `Subcollections were cleared, but the final workspace record could not be removed (${describeError(err)}). Retry deletion to finish cleanup.`,
      report
    );
  }

  report.completed = true;
  return report;
}
