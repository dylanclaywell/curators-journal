/**
 * What the committed datasets contain, by identity.
 *
 * A change here is not a bug, it is something to read. Quest and diary task ids
 * key the player's hand-entered progress, so a **removed** line can mean a
 * completion that no longer points at anything.
 *
 * Invariants belong in the other test files: nothing asserted there should be
 * acceptable by updating a snapshot.
 *
 * After regenerating, review and accept the changes with the path first, since
 * `-u` takes a following argument as its own value and then runs every file:
 *
 *   npx vitest run test/datasets.snapshot.test.ts -u
 */
import { describe, expect, it } from 'vitest'
import bossData from '../src/data/bosses.json' with { type: 'json' }
import diaryData from '../src/data/diaries.json' with { type: 'json' }
import questData from '../src/data/quests.json' with { type: 'json' }

// Sorted, so a generator reordering its output is not reported as a change.
describe('dataset identities', () => {
  it('quest ids', () => {
    expect(questData.quests.map((q) => q.id).sort()).toMatchSnapshot()
  })

  it('diary task ids', () => {
    const ids = diaryData.diaries.flatMap((d) =>
      d.tiers.flatMap((t) => t.tasks.map((task) => task.id)),
    )
    expect(ids.sort()).toMatchSnapshot()
  })

  it('boss ids and the hiscore row each one reads', () => {
    const rows = bossData.bosses.map(
      (b) => `${b.id}: ${b.hiscoreName ?? '(no kill count)'}`,
    )
    expect(rows.sort()).toMatchSnapshot()
  })
})
