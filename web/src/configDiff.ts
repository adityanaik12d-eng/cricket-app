import type { MatchConfig } from '@cricket-app/core'
import { DEFAULT_MATCH_CONFIG } from '@cricket-app/core'

/** Fields that are preserved server-side and should be ignored in comparisons. */
const IDENTITY_FIELDS = new Set(['matchId', 'ownerId', 'scorerTokenHash'])

/** Human-readable labels for config fields. */
const FIELD_LABELS: Record<string, string> = {
  teamAId: 'Team A',
  teamBId: 'Team B',
  oversPerInnings: 'Overs per innings',
  powerplayOvers: 'Powerplay overs',
  maxWickets: 'Max wickets',
  superOverEnabled: 'Super over enabled',
  superOverOvers: 'Super over overs',
  superOverMaxWickets: 'Super over max wickets',
  playerRefs: 'Player refs',
  lineups: 'Lineups',
  inningsCount: 'Innings count',
  ballsPerOver: 'Balls per over',
  maxOversPerBowler: 'Max overs per bowler',
  wideExtra: 'Wide extra',
  noBallExtra: 'No ball extra',
  minutesPerOver: 'Minutes per over',
  singleBatter: 'Single batter',
}

/** Format a value for display, showing "(not set)" for undefined. */
function formatValue(value: unknown): string {
  if (value === undefined) return '(not set)'
  return JSON.stringify(value)
}

/** Get a human-readable label for a field path. */
function getLabel(path: string): string {
  const parts = path.split('.')
  const key = parts[parts.length - 1] ?? ''
  // For nested paths like "lineups.A", show "Lineups (A)"
  if (parts.length > 1) {
    const parentKey = parts[parts.length - 2] ?? ''
    const parentLabel = parentKey ? (FIELD_LABELS[parentKey] ?? parentKey) : parts[0]
    return `${parentLabel} (${key})`
  }
  return key ? (FIELD_LABELS[key] ?? key) : ''
}

/** Deep compare two values, ignoring identity fields. */
export function deepEqual(a: unknown, b: unknown, identityFields: Set<string> = new Set()): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i], identityFields)) return false
    }
    return true
  }
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const key of keys) {
      if (identityFields.has(key)) continue
      if (!deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], identityFields)) return false
    }
    return true
  }
  return a === b
}

/** Apply core defaults to a config for comparison purposes. */
function withDefaultsForCompare(config: MatchConfig): MatchConfig {
  return {
    ...DEFAULT_MATCH_CONFIG,
    ...config,
    playerRefs: config.playerRefs ?? {},
    lineups: config.lineups ?? { A: [], B: [] },
  }
}

/** Deep compare two configs, ignoring identity fields and treating missing keys as defaults. */
export function configsEqual(a: MatchConfig, b: MatchConfig): boolean {
  const aWithDefaults = withDefaultsForCompare(a)
  const bWithDefaults = withDefaultsForCompare(b)
  return deepEqual(aWithDefaults, bWithDefaults, IDENTITY_FIELDS)
}

/** Get added and removed items from two arrays. */
function getArrayDiff(a: unknown[], b: unknown[]): { added: unknown[]; removed: unknown[] } {
  const aSet = new Set(a.map(v => JSON.stringify(v)))
  const bSet = new Set(b.map(v => JSON.stringify(v)))
  const added = b.filter(item => !aSet.has(JSON.stringify(item)))
  const removed = a.filter(item => !bSet.has(JSON.stringify(item)))
  return { added, removed }
}

/** Get added and removed keys from two objects. */
function getObjectKeyDiff(a: Record<string, unknown>, b: Record<string, unknown>): { added: string[]; removed: string[]; changed: string[] } {
  const aKeys = new Set(Object.keys(a))
  const bKeys = new Set(Object.keys(b))
  const added = [...bKeys].filter(k => !aKeys.has(k))
  const removed = [...aKeys].filter(k => !bKeys.has(k))
  const common = [...aKeys].filter(k => bKeys.has(k))
  const changed = common.filter(k => !deepEqual(a[k], b[k]))
  return { added, removed, changed }
}

/** Recursive diff that returns human-readable changes. */
function getConfigDiffRecursive(
  a: unknown,
  b: unknown,
  identityFields: Set<string>,
  prefix: string
): string[] {
  const changes: string[] = []
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length || a.some((v, i) => !deepEqual(v, b[i], identityFields))) {
      const { added, removed } = getArrayDiff(a, b)
      if (added.length > 0) {
        changes.push(`${getLabel(prefix)}: added ${added.map(v => formatValue(v)).join(', ')}`)
      }
      if (removed.length > 0) {
        changes.push(`${getLabel(prefix)}: removed ${removed.map(v => formatValue(v)).join(', ')}`)
      }
      if (added.length === 0 && removed.length === 0) {
        changes.push(`${getLabel(prefix)}: array length ${a.length} → ${b.length}`)
      }
    }
  } else if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    const aObj = a as Record<string, unknown>
    const bObj = b as Record<string, unknown>
    const { added, removed, changed } = getObjectKeyDiff(aObj, bObj)
    if (added.length > 0) {
      changes.push(`${getLabel(prefix)}: added ${added.join(', ')}`)
    }
    if (removed.length > 0) {
      changes.push(`${getLabel(prefix)}: removed ${removed.join(', ')}`)
    }
    for (const key of changed) {
      if (identityFields.has(key)) continue
      const nestedPrefix = prefix ? `${prefix}.${key}` : key
      const nestedChanges = getConfigDiffRecursive(
        aObj[key],
        bObj[key],
        identityFields,
        nestedPrefix
      )
      changes.push(...nestedChanges)
    }
  } else if (a !== b) {
    changes.push(`${getLabel(prefix)}: ${formatValue(a)} → ${formatValue(b)}`)
  }
  return changes
}

/** Return human-readable list of changed fields between two configs. */
export function getConfigDiff(a: MatchConfig, b: MatchConfig): string[] {
  const aWithDefaults = withDefaultsForCompare(a)
  const bWithDefaults = withDefaultsForCompare(b)
  return getConfigDiffRecursive(aWithDefaults, bWithDefaults, IDENTITY_FIELDS, '')
}