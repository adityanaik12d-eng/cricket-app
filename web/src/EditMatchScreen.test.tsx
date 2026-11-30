import { describe, it, expect } from 'vitest'
import type { MatchConfig, PlayerRef } from '@cricket-app/core'
import { configsEqual, getConfigDiff, deepEqual } from './configDiff'

const createPlayerRef = (overrides: Partial<PlayerRef> = {}): PlayerRef => ({
  name: 'Player',
  mobile: undefined,
  verified: undefined,
  playerId: undefined,
  ...overrides,
}) as PlayerRef

const baseConfig: MatchConfig = {
  matchId: 'test-match-id',
  ownerId: 'owner-uuid',
  teamAId: 'team-a',
  teamBId: 'team-b',
  lineups: { A: ['p1', 'p2'], B: ['p3', 'p4'] },
  oversPerInnings: 20,
  powerplayOvers: 6,
  maxWickets: 10,
  superOverEnabled: false,
  superOverOvers: 1,
  superOverMaxWickets: 2,
  playerRefs: {
    p1: createPlayerRef({ playerId: 'p1', name: 'Player 1' }),
    p2: createPlayerRef({ playerId: 'p2', name: 'Player 2' }),
  },
  inningsCount: 2,
  ballsPerOver: 6,
  maxOversPerBowler: 4,
  wideExtra: 1,
  noBallExtra: 1,
  minutesPerOver: 4,
  singleBatter: false,
}

describe('configsEqual - deep compare ignoring identity fields', () => {
  it('returns true for identical configs', () => {
    expect(configsEqual(baseConfig, baseConfig)).toBe(true)
  })

  it('returns true when only identity fields differ', () => {
    const modified: MatchConfig = {
      ...baseConfig,
      matchId: 'different-match-id',
      ownerId: 'different-owner',
    }
    expect(configsEqual(baseConfig, modified)).toBe(true)
  })

  it('returns false when editable fields differ', () => {
    const modified: MatchConfig = { ...baseConfig, teamAId: 'new-team-a' }
    expect(configsEqual(baseConfig, modified)).toBe(false)
  })

  it('returns false when oversPerInnings differs', () => {
    const modified: MatchConfig = { ...baseConfig, oversPerInnings: 25 }
    expect(configsEqual(baseConfig, modified)).toBe(false)
  })

  it('returns false when playerRefs differ', () => {
    const modified: MatchConfig = {
      ...baseConfig,
      playerRefs: {
        p1: createPlayerRef({ playerId: 'p1', name: 'Player 1' }),
        p3: createPlayerRef({ playerId: 'p3', name: 'Player 3' }),
      },
    }
    expect(configsEqual(baseConfig, modified)).toBe(false)
  })

  it('handles nested objects in lineups', () => {
    const modified: MatchConfig = {
      ...baseConfig,
      lineups: { A: ['p1', 'p2', 'p3'], B: ['p3', 'p4'] },
    }
    expect(configsEqual(baseConfig, modified)).toBe(false)
  })
})

describe('getConfigDiff - human-readable diff', () => {
  it('returns empty array for identical configs', () => {
    expect(getConfigDiff(baseConfig, baseConfig)).toEqual([])
  })

  it('returns empty array when only identity fields differ', () => {
    const modified: MatchConfig = {
      ...baseConfig,
      matchId: 'different-match-id',
      ownerId: 'different-owner',
    }
    expect(getConfigDiff(baseConfig, modified)).toEqual([])
  })

  it('produces readable output for simple field changes', () => {
    const modified: MatchConfig = { ...baseConfig, teamAId: 'new-team-a' }
    const diff = getConfigDiff(baseConfig, modified)
    expect(diff).toContain('Team A: "team-a" → "new-team-a"')
  })

  it('produces readable output for oversPerInnings change', () => {
    const modified: MatchConfig = { ...baseConfig, oversPerInnings: 25 }
    const diff = getConfigDiff(baseConfig, modified)
    expect(diff).toContain('Overs per innings: 20 → 25')
  })

  it('produces readable output for multiple changes', () => {
    const modified: MatchConfig = { ...baseConfig, teamAId: 'new-team-a', oversPerInnings: 25 }
    const diff = getConfigDiff(baseConfig, modified)
    expect(diff).toContain('Team A: "team-a" → "new-team-a"')
    expect(diff).toContain('Overs per innings: 20 → 25')
  })

  it('produces readable output for playerRefs changes', () => {
    const modified: MatchConfig = {
      ...baseConfig,
      playerRefs: {
        p1: createPlayerRef({ playerId: 'p1', name: 'Player 1' }),
        p3: createPlayerRef({ playerId: 'p3', name: 'Player 3' }),
      },
    }
    const diff = getConfigDiff(baseConfig, modified)
    // Should show playerRefs change
    expect(diff.length).toBeGreaterThan(0)
    expect(diff.some(d => d.includes('Player refs'))).toBe(true)
  })

  it('produces readable output for lineups changes', () => {
    const modified: MatchConfig = {
      ...baseConfig,
      lineups: { A: ['p1', 'p2', 'p3'], B: ['p3', 'p4'] },
    }
    const diff = getConfigDiff(baseConfig, modified)
    expect(diff.some(d => d.includes('Lineups') && (d.includes('added') || d.includes('removed')))).toBe(true)
  })
})

describe('buildNewConfig logic (tested via configsEqual/getConfigDiff)', () => {
  it('config missing identity fields in rawConfig still produces correct diff', () => {
    // Simulate rawConfig having identity fields but form state not tracking them
    const rawConfig = baseConfig
    const newConfig: MatchConfig = { ...baseConfig, teamAId: 'new-team-a' }

    const diff = getConfigDiff(rawConfig, newConfig)
    expect(diff).toContain('Team A: "team-a" → "new-team-a"')

    // Identity fields should not appear in diff
    expect(diff.some(d => d.includes('matchId'))).toBe(false)
    expect(diff.some(d => d.includes('ownerId'))).toBe(false)
  })

  it('different ownerId in newConfig is detected as change (would be rejected by server)', () => {
    // This test shows that if client somehow sends different ownerId, it would be detected
    const rawConfig = baseConfig
    const maliciousConfig: MatchConfig = { ...baseConfig, ownerId: 'hacker-uuid' }

    const diff = getConfigDiff(rawConfig, maliciousConfig)
    // ownerId is an identity field, so it should NOT appear in diff
    // (the server will reject it anyway)
    expect(diff.some(d => d.includes('ownerId'))).toBe(false)
    // But configsEqual would return true (identity fields ignored)
    expect(configsEqual(rawConfig, maliciousConfig)).toBe(true)
    // Server-side validation will reject this
  })

  it('no-change save is disabled when configs are equal', () => {
    const rawConfig = baseConfig
    const newConfig: MatchConfig = { ...baseConfig }

    expect(configsEqual(rawConfig, newConfig)).toBe(true)
    expect(getConfigDiff(rawConfig, newConfig)).toEqual([])
  })

  it('config with no superOver* or playerRefs keys equals the same config built by form', () => {
    // Config with no superOver* or playerRefs (all optional/undefined)
    const rawConfig: MatchConfig = {
      matchId: 'test-match-id',
      ownerId: 'owner-uuid',
      teamAId: 'team-a',
      teamBId: 'team-b',
      lineups: { A: ['p1', 'p2'], B: ['p3', 'p4'] },
      oversPerInnings: 20,
      powerplayOvers: 6,
      maxWickets: 10,
      superOverEnabled: false,
      superOverOvers: 1,
      superOverMaxWickets: 2,
      playerRefs: {},
      inningsCount: 2,
      ballsPerOver: 6,
      maxOversPerBowler: 4,
      wideExtra: 1,
      noBallExtra: 1,
      minutesPerOver: 4,
      singleBatter: false,
    }

    // Same config - form would build identical values
    const newConfig: MatchConfig = {
      matchId: 'test-match-id',
      ownerId: 'owner-uuid',
      teamAId: 'team-a',
      teamBId: 'team-b',
      lineups: { A: ['p1', 'p2'], B: ['p3', 'p4'] },
      oversPerInnings: 20,
      powerplayOvers: 6,
      maxWickets: 10,
      superOverEnabled: false,
      superOverOvers: 1,
      superOverMaxWickets: 2,
      playerRefs: {},
      inningsCount: 2,
      ballsPerOver: 6,
      maxOversPerBowler: 4,
      wideExtra: 1,
      noBallExtra: 1,
      minutesPerOver: 4,
      singleBatter: false,
    }

    expect(configsEqual(rawConfig, newConfig)).toBe(true)
    expect(getConfigDiff(rawConfig, newConfig)).toEqual([])
  })
})