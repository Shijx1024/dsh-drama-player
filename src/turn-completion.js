export const turnCompletionKey = 'djplayer.turnCompletion'

const completionSequence = {
  parse(value) {
    if (value !== null && (!Number.isSafeInteger(value) || value < 0)) {
      throw new TypeError('Invalid completed turn sequence')
    }
    return value
  },
}

export const turnCompletionProjection = {
  key: turnCompletionKey,
  stateVersion: 1,
  stateSchema: completionSequence,
  init: () => null,
  apply: (lastCompletion, event) =>
    event.type === 'turn/end' && event.data.reason.kind === 'completed' ? event.seq : lastCompletion,
  wire: {
    viewSchema: completionSequence,
    view: lastCompletion => lastCompletion,
    summary: false,
  },
}
