// The team's key findings: ONE ranking shared by the Overview's "Top habits" and the Scouting report's "Key findings",
// so both pages always lead with the same reads. The ranking itself lives in the API (pipeline/queries/insights.py:
// every finding is a rate vs the league, strongest evidence first, one per kind for the headline).

import type { Confidence, Finding, InsightsFile } from '../../lib/insights'

export const KEY_FINDINGS = 3

/** The headline findings, in the API's order (empty when the API has none or isn't reachable). */
export function keyFindings(insights: InsightsFile | null | undefined): Finding[] {
  return insights?.findings.filter((f) => f.hero).slice(0, KEY_FINDINGS) ?? []
}

/** Plain words for how sure a finding is (no stats jargon on screen); "small sample" is the one low-confidence term. */
export const SURE: Record<Confidence, string> = { high: 'Clear pattern', medium: 'Likely pattern', low: 'Small sample' }

const GUN: Record<string, string> = { operator: 'Operator' }

/** Short card label for a finding's kind. */
export function findingKicker(f: Finding): string {
  switch (f.kind) {
    case 'gun_side':
    case 'gun_hold':
      return GUN[f.gun ?? ''] ?? (f.gun ? f.gun[0].toUpperCase() + f.gun.slice(1) : 'Weapons')
    case 'util_setup':
      return 'Utility setup'
    case 'plant_site':
    case 'post_plant':
    case 'retake':
      return 'Spike'
    case 'first_contact':
      return 'First contact'
    case 'map_side':
      return 'Attack vs defense'
    case 'pistol':
      return 'Pistol rounds'
  }
}
