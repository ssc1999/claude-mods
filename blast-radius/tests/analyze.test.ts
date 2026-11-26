import { expect, test } from 'claude-code/testing'

import { classify, findDryRun, segments } from '../hooks/analyze'

const kinds = (command: string) => classify(command).map(a => a.kind)

test('everyday commands are left alone', async () => {
  for (const command of [
    'ls -la',
    'rm tmp.txt',
    'rm -f a.log b.log',
    'git status',
    'git push origin feature',
    'git checkout main',
    'git restore --staged file.ts',
    'git stash push -u -m wip',
    'find . -name "*.ts"',
    'echo "rm -rf /"',
    'grep -r "git reset --hard" docs',
  ]) {
    expect(kinds(command)).toEqual([])
  }
})

test('destructive commands are caught', async () => {
  expect(kinds('rm -rf build')).toEqual(['rm'])
  expect(kinds('sudo rm -R ~/x')).toEqual(['rm'])
  expect(kinds('rm *.csv')).toEqual(['rm'])
  expect(kinds('cd build && rm -rf cache')).toEqual(['rm'])
  expect(kinds('find . -name "*.pyc" -delete')).toEqual(['find-delete'])
  expect(kinds('find tmp -type f -exec rm {} \\;')).toEqual(['find-delete'])
  expect(kinds('git reset --hard origin/main')).toEqual(['git-reset-hard'])
  expect(kinds('git -C web clean -fdx')).toEqual(['git-clean'])
  expect(kinds('git checkout -- .')).toEqual(['git-discard'])
  expect(kinds('git restore src/a.ts')).toEqual(['git-discard'])
  expect(kinds('git push --force-with-lease')).toEqual(['git-force-push'])
  expect(kinds('git push origin +main')).toEqual(['git-force-push'])
  expect(kinds('git branch -D old')).toEqual(['git-branch-delete'])
  expect(kinds('git stash clear')).toEqual(['git-stash-drop'])
  expect(kinds('npm run build; rm -rf .next && git clean -f')).toEqual(['rm', 'git-clean'])
})

test('cd before rm is carried into the action', async () => {
  const [a] = classify('cd build/out && rm -rf cache')
  expect(a).toEqual({ kind: 'rm', cwd: 'build/out', targets: ['cache'], isRecursive: true })
})

test('quotes keep words together', async () => {
  expect(segments(`rm -rf "my dir" 'a b'`)).toEqual([['rm', '-rf', 'my dir', 'a b']])
})

test('a find that deletes becomes a find that prints', async () => {
  expect(findDryRun(['find', '.', '-name', '*.pyc', '-delete'])).toEqual(['find', '.', '-name', '*.pyc', '-print'])
  expect(findDryRun(['find', 'tmp', '-exec', 'rm', '{}', ';'])).toEqual(['find', 'tmp', '-print'])
})
