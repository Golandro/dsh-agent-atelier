/**
 * Group-selection read-set base manifest for the model-group subpackage
 * (#265 / #308). Independent opaque base (wbase:v1:) over the read set only;
 * never derived from read-face tokens / entry or chunk ETags / scanId and never
 * stores a server plan token.
 */
import { groupSelectionResourceOf } from './group-protocol.ts'
import { compareCodepoint } from './read.ts'
import { writeBaseOf, type WriteBaseDigest } from '../write-kernel/index.ts'

import type {
  GroupSelectionResolution,
  ManagementDiagnostic,
  PolicyManager,
} from '../../contract/index.ts'

/** Canonical manifest covered by a group-selection plan base (read set only; no operation/base input). */
export interface GroupSelectionBaseManifestInput {
  readonly cwd: string | null
  readonly projectRoot: string | null
  readonly resourceScope: 'project' | 'user'
  readonly group: string
  readonly targetLayer: string
  readonly layers: readonly GroupSelectionLayerFacts[]
  readonly effectiveMembers: readonly string[]
  readonly resolution?: GroupSelectionResolution | undefined
  readonly ownershipState?: 'linked' | 'unlinked' | 'host' | 'unavailable' | undefined
  readonly manager?: PolicyManager | undefined
  readonly ownershipDiagnostics?: readonly ManagementDiagnostic[] | undefined
  readonly setupDiagnostics?: readonly ManagementDiagnostic[] | undefined
}

/** Stable machine facts of one declared manager layer included in the base. */
export interface GroupSelectionLayerFacts {
  readonly name: string
  readonly source?: string | undefined
  readonly path?: string | undefined
  readonly writable: boolean
}

function canonicalResolution(resolution: GroupSelectionResolution): unknown {
  return {
    status: resolution.status,
    configured: resolution.configured,
    mode: resolution.mode ?? null,
    active: [...resolution.active],
    effectiveMembers: [...resolution.effectiveMembers],
    activeMembers: [...resolution.activeMembers],
    staleActive: [...resolution.staleActive],
    orphan: resolution.orphan,
    allIn: resolution.allIn,
    managerId: resolution.managerId ?? null,
    source: resolution.source === undefined
      ? null
      : {
          managerId: resolution.source.managerId,
          layer: resolution.source.layer ?? null,
          source: resolution.source.source ?? null,
          path: resolution.source.path ?? null,
        },
    unlinkedCause: resolution.unlinkedCause ?? null,
    diagnostics: resolution.diagnostics.map(canonicalDiagnostic),
  }
}

function canonicalDiagnostic(diagnostic: ManagementDiagnostic): unknown {
  return {
    code: diagnostic.code,
    resource: diagnostic.resource === undefined
      ? null
      : { kind: diagnostic.resource.kind, key: diagnostic.resource.key, scope: diagnostic.resource.scope },
    groupKey: diagnostic.groupKey ?? null,
    entry: diagnostic.entry ?? null,
    entries: diagnostic.entries === undefined ? null : [...diagnostic.entries],
    managerId: diagnostic.managerId ?? null,
    layer: diagnostic.layer ?? null,
    path: diagnostic.path ?? null,
    operation: diagnostic.operation ?? null,
    unlinkedCause: diagnostic.unlinkedCause ?? null,
    conflictOwner: diagnostic.conflictOwner ?? null,
  }
}

/** Build the opaque independent base for one group-selection read set. */
export function groupSelectionBaseOf(
  input: GroupSelectionBaseManifestInput,
  digest: WriteBaseDigest | undefined,
): string {
  const manifest = {
    baseVersion: 1,
    kind: 'group-selection',
    scope: { cwd: input.cwd, projectRoot: input.projectRoot },
    resource: groupSelectionResourceOf(input.group, input.resourceScope),
    targetLayer: input.targetLayer,
    layers: input.layers.map((layer) => ({
      name: layer.name,
      source: layer.source ?? null,
      path: layer.path ?? null,
      writable: layer.writable,
    })),
    effectiveMembers: [...input.effectiveMembers],
    resolution: input.resolution === undefined ? null : canonicalResolution(input.resolution),
    ownershipState: input.ownershipState ?? null,
    manager: input.manager === undefined
      ? null
      : {
          id: input.manager.id,
          apiVersion: input.manager.apiVersion,
          capabilities: {
            manageConfig: input.manager.capabilities?.manageConfig === true,
            atomicApply: input.manager.capabilities?.atomicApply === true,
            revision: input.manager.capabilities?.revision === true,
            unlink: input.manager.capabilities?.unlink === true,
            stream: input.manager.capabilities?.stream === true,
          },
          defaultSelectionMode: input.manager.defaultSelectionMode === 'none' ? 'none' : 'all',
          resources: [...input.manager.resources].sort(compareCodepoint),
          scopes: [...input.manager.scopes].sort(compareCodepoint),
        },
    ownershipDiagnostics: (input.ownershipDiagnostics ?? []).map(canonicalDiagnostic),
    setupDiagnostics: (input.setupDiagnostics ?? []).map(canonicalDiagnostic),
  }
  return writeBaseOf(manifest, digest)
}
