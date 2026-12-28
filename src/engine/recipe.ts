import type { Dataset, Operation } from './model.js'
import { stageOperation } from './operations.js'

// Stage bounded undo snapshots locally. No state or event callbacks during replay.
export function applyRecipe(data: Dataset, input: unknown) {
  if (
    !input ||
    typeof input !== 'object' ||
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
      data = stageOperation(data, operations[index])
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
