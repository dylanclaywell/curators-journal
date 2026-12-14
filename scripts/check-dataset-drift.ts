/**
 * Has the wiki moved since the datasets were generated, and if so, what now.
 *
 * Driven by `.github/workflows/dataset-drift.yml` on a schedule, but written to
 * run identically by hand — `npm run check:drift` is safe anywhere, because
 * opening a PR takes an explicit flag.
 *
 * This lives in TypeScript rather than inline in the workflow for one reason
 * beyond readability: the exit-code contract is defined in `lib/wiki.ts`, and
 * expressing it again as bare numbers in a YAML shell step would be the same
 * mistake that predicate already records — logic written twice, the copies
 * drifting apart. Here the constants are imported, so they cannot.
 *
 * It also means the drift check is type-checked and linted like everything else
 * in `scripts/`, where a `run:` block is checked by nothing at all.
 *
 *   npm run check:drift             # report only; never writes anything
 *   npm run check:drift -- --open-pr   # regenerate, verify, and open the PR
 */
import { spawnSync } from 'node:child_process'
import type { SpawnSyncOptions } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { EXIT_FINDING, EXIT_OK, EXIT_UNREACHABLE } from './lib/wiki.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

const BRANCH = 'chore/dataset-refresh'
const TITLE = 'chore: refresh the generated datasets from the wiki'

/**
 * The generators, in the order they must run.
 *
 * Order is load-bearing three times over: `build-diaries` resolves every diary
 * prerequisite against `quests.json`, `build-guides` reads both the quest ids
 * and the canonical page titles out of `quests.sources.json`, and
 * `build-bosses` resolves each boss's quest requirements against `quests.json`
 * too. Run any of them against a stale quest list and a renamed quest becomes
 * a failed diary build, a silently missing guide, or a boss requirement that
 * quietly stops resolving.
 *
 * `build-bosses` comes after the three wiki-only generators because it is the
 * first that also reaches a *second* host — it reads the hiscores for the
 * activity names — so a Jagex outage cannot stop work that would otherwise
 * have succeeded.
 *
 * `build-items` is last and depends on `build-bosses` having run: it derives
 * which items to keep from the drop tables in `public/boss-detail/`, so against
 * a stale set it would trim out the items a newly added boss drops. It reaches
 * a third host again (the price service), which is the same argument for
 * putting it at the end.
 */
const GENERATORS = [
  'build-quests.ts',
  'build-diaries.ts',
  'build-guides.ts',
  'build-bosses.ts',
  'build-items.ts',
]

/** The one test file whose snapshots a regeneration is allowed to rewrite. */
const SNAPSHOT_TEST = 'test/datasets.snapshot.test.ts'
const SNAPSHOT_FILE = 'test/__snapshots__/datasets.snapshot.test.ts.snap'

/**
 * Everything a regeneration may rewrite, for staging and for the "did anything
 * change" test.
 *
 * `public/guides` and `public/boss-detail` are here and not only `src/data`
 * because both are served as static assets rather than bundled — left out, the
 * refresh PR would carry the revision-id lock saying they had changed while
 * carrying none of the changed files.
 *
 * Adding a generator means adding its output here as well. The two lists are
 * separate on purpose (one is what to run, one is what to stage) and that is
 * exactly what makes forgetting the second one silent.
 */
const GENERATED_PATHS = [
  'src/data',
  'public/guides',
  'public/boss-detail',
  SNAPSHOT_FILE,
]

/** GitHub renders these as annotations; harmless noise anywhere else. */
const notice = (message: string) => console.log(`::notice::${message}`)

function run(
  command: string,
  args: string[],
  options: SpawnSyncOptions = {},
): number {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    // npm and gh are shell scripts on Windows; the generators are not, but
    // passing shell for all of them keeps this runnable on a dev machine.
    shell: process.platform === 'win32',
    ...options,
  })
  if (result.error) throw result.error
  return result.status ?? 1
}

function capture(command: string, args: string[]): string {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
  return (result.stdout ?? '').trim()
}

/** One generator, in `--check` mode. Returns its exit code verbatim. */
const checkDataset = (script: string): number =>
  run(process.execPath, [
    '--experimental-strip-types',
    `scripts/${script}`,
    '--check',
  ])

const refreshDataset = (script: string): number =>
  run(process.execPath, [
    '--experimental-strip-types',
    `scripts/${script}`,
    '--refresh',
  ])

type Outcome = 'current' | 'stale' | 'unreachable'

function classify(codes: Record<string, number>): Outcome {
  const values = Object.values(codes)
  // Unreachable wins: if any fetch failed we learned nothing about the others,
  // and reporting those as stale would be asserting more than we checked.
  if (values.includes(EXIT_UNREACHABLE)) return 'unreachable'
  if (values.includes(EXIT_FINDING)) return 'stale'
  return 'current'
}

function prBody(codes: Record<string, number>, verified: boolean): string {
  const verdict = verified
    ? 'passed'
    : '**FAILED** — read the diff before merging'

  return [
    'The wiki has moved since these datasets were generated.',
    '',
    ...Object.entries(codes).map(
      ([script, code]) =>
        `- \`${script.replace(/^build-|\.ts$/g, '')} --check\` exited ${code}`,
    ),
    `- typecheck and tests: ${verdict}`,
    '',
    `**Start with the diff of \`${SNAPSHOT_FILE}\`**, if there is one. It`,
    'lists the quests, diary tasks and bosses that came or went, and was updated',
    'automatically, so the tests passing says nothing about it. A removed quest',
    'or diary task id can orphan progress a player entered by hand.',
    '',
    'Regenerated by `scripts/check-dataset-drift.ts`. **Read the diff rather',
    'than merging on the green tick** — the wiki is world-editable, so this is',
    "the one path by which someone else's edit reaches production, and a parser",
    'regression looks like a clean exit code and an obvious diff.',
    '',
    'Merging this does not deploy: `chore:` carries no release, so the running',
    'app keeps its current data until the next release or a manual run of the',
    'Release workflow.',
  ].join('\n')
}

function openPullRequest(body: string): void {
  // Both datasets carry a `generatedAt` date, so an unchanged tree here means
  // regeneration produced byte-identical output — in practice a second run on
  // the same day, after the first already opened the PR. It is not a test for
  // "the wiki edit didn't matter"; that edit still moves the date.
  if (run('git', ['diff', '--quiet', '--', ...GENERATED_PATHS]) === 0) {
    notice(
      'Regenerating changed nothing. The refresh PR is already up to date.',
    )
    return
  }

  run('git', ['config', 'user.name', 'github-actions[bot]'])
  run('git', [
    'config',
    'user.email',
    '41898282+github-actions[bot]@users.noreply.github.com',
  ])

  // One reused branch, force-pushed, so there is at most one open PR that
  // updates itself rather than a pile of dated ones.
  run('git', ['checkout', '-B', BRANCH])
  run('git', ['add', ...GENERATED_PATHS])
  run('git', ['commit', '-m', TITLE])
  run('git', ['push', '--force', 'origin', BRANCH])

  const existing = capture('gh', [
    'pr',
    'list',
    '--head',
    BRANCH,
    '--state',
    'open',
    '--json',
    'number',
    '--jq',
    '.[0].number',
  ])

  if (existing) {
    run('gh', ['pr', 'edit', existing, '--body', body])
    notice(`Updated the existing dataset refresh PR (#${existing}).`)
    return
  }

  run('gh', [
    'pr',
    'create',
    '--base',
    'main',
    '--head',
    BRANCH,
    '--title',
    TITLE,
    '--body',
    body,
  ])
}

function main(): void {
  const openPr = process.argv.includes('--open-pr')

  const codes: Record<string, number> = {}
  for (const script of GENERATORS) codes[script] = checkDataset(script)
  const outcome = classify(codes)

  if (outcome === 'unreachable') {
    // Not a finding, so not a failure. A volunteer-run wiki being down on a
    // Thursday says nothing about our data, and a job that goes red for it is
    // a job people stop reading.
    notice(
      'The wiki could not be reached. No conclusion about the datasets; ' +
        'trying again next week.',
    )
    process.exitCode = EXIT_OK
    return
  }

  if (outcome === 'current') {
    notice('Every dataset matches the wiki.')
    process.exitCode = EXIT_OK
    return
  }

  if (!openPr) {
    notice(
      `Stale: ${Object.entries(codes)
        .map(([script, code]) => `${script} exited ${code}`)
        .join(', ')}. Re-run with --open-pr to regenerate and raise a PR.`,
    )
    process.exitCode = EXIT_FINDING
    return
  }

  /*
   * In `GENERATORS` order, which quests has to lead — see the note there.
   *
   * They all fail loud by design, so a non-zero here means the parser met
   * something new — a different finding from "the wiki moved", and one that
   * wants a person at the parser rather than a merge button. Left to fail the
   * run rather than swallowed.
   */
  for (const script of GENERATORS) {
    const code = refreshDataset(script)
    if (code !== 0) {
      console.error(`\n${script} failed to regenerate (exit ${code}).`)
      process.exitCode = code
      return
    }
  }

  // Accept the new identities so the PR shows them as a diff instead of a
  // failing test. Scoped to one file, and the path has to come before `-u`,
  // which would otherwise take it as a value and update every snapshot.
  const accepted = run('npx', ['vitest', 'run', SNAPSHOT_TEST, '-u']) === 0

  /*
   * Verified here rather than by CI on the resulting PR: GitHub does not
   * trigger workflows from events created by GITHUB_TOKEN, so that PR would
   * sit with no checks unless this job carried a long-lived PAT with write
   * access. Running them inline is both simpler and less to leak.
   *
   * `npm test` is the one that earns its place — the committed-dataset test
   * walks the regenerated data and fails if a prerequisite stops resolving or
   * two task ids collide.
   */
  const verified =
    run('npm', ['run', 'typecheck']) === 0 &&
    run('npm', ['test']) === 0 &&
    accepted

  openPullRequest(prBody(codes, verified))

  // Deliberately not a failure when `verified` is false: the PR is more useful
  // than a red run, and its body carries the verdict where it will be read.
  process.exitCode = EXIT_OK
}

main()
