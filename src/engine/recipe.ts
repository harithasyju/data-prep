import type { Dataset, Operation } from './model.js'
import { stageOperation } from './operations.js'

import { describeChange } from './changes.js'
import { investigate, type Rule } from './forensics.js'

export function previewRecipe(
  source: Dataset,
  input: unknown,
  rules: Rule[] = [],
) {
  const changes: ReturnType<typeof describeChange>[] = []
  const result = stage(source, input, changes)
  return {
    source,
    result,
    changes,
    before: investigate(source, rules),
    after: investigate(result.data, rules),
  }
}

export function applyRecipe(data: Dataset, input: unknown) {
  return stage(data, input)
}

// Stage bounded undo snapshots locally. No state or event callbacks during replay.
function stage(
  data: Dataset,
  input: unknown,
  changes?: ReturnType<typeof describeChange>[],
) {
  if (
    !input ||
    typeof input !== 'object' ||
    'kind' in input ||
    'columns' in input ||
    !('version' in input) ||
    input.version !== 1 ||
    !('operations' in input) ||
    !Array.isArray(input.operations) ||
    input.operations.length > 100
  )
    throw new Error('Expected a version 1 recipe with at most 100 steps.')
  const operations: Operation[] = input.operations
  const history: { data: Dataset; index: number }[] = []
  for (let index = 0; index < operations.length; index++) {
    try {
      if (index >= operations.length - 30) history.push({ data, index })
      const prior = data
      data = stageOperation(data, operations[index])
      changes?.push(describeChange(prior, data, operations[index]))
    } catch (error) {
      throw new Error(
        'Recipe step ' +
          (index + 1) +
          ': ' +
          (error instanceof Error ? error.message : 'Invalid operation.'),
      )
    }
  }
  return { data, operations, history }
}
