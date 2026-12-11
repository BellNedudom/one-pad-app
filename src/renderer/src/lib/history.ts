// Undo/redo history for the note body. Quick bursts of typing are grouped into
// one step, like in a normal text editor.

export interface Snapshot {
  value: string
  selStart: number
  selEnd: number
}

const GROUP_MS = 700
const LIMIT = 300
/** All steps together, in characters, so a very long note cannot fill the memory. */
const LIMIT_CHARS = 20_000_000
// Thai has no spaces between words, so a typing burst is also cut after this long.
const GROUP_MAX_MS = 2000

export class History {
  private stack: Snapshot[]
  private index = 0
  private lastAt = 0
  private groupStart = 0

  constructor(initial: Snapshot) {
    this.stack = [initial]
  }

  record(snap: Snapshot): void {
    const now = Date.now()
    const top = this.stack[this.index]
    if (top && top.value === snap.value) return
    // Typing after an undo throws away the redo steps.
    this.stack.length = this.index + 1
    const grow = Math.abs(snap.value.length - (top?.value.length ?? 0))
    const group =
      this.index > 0 && grow <= 2 && now - this.lastAt < GROUP_MS && now - this.groupStart < GROUP_MAX_MS
    if (group) {
      this.stack[this.index] = snap
    } else {
      this.stack.push(snap)
      this.index++
      this.groupStart = now
      let chars = this.stack.reduce((sum, s) => sum + s.value.length, 0)
      while (this.stack.length > LIMIT || (chars > LIMIT_CHARS && this.stack.length > 2)) {
        chars -= this.stack.shift()!.value.length
        this.index--
      }
    }
    this.lastAt = now
    // A space or line break ends a word: the next letters start a new undo step.
    const typed = snap.value.length > (top?.value.length ?? 0) ? snap.value[snap.selStart - 1] : ''
    if (typed && /\s/.test(typed)) this.lastAt = 0
  }

  /** Ends the current typing group, so the next change becomes its own step. */
  seal(): void {
    this.lastAt = 0
  }

  undo(): Snapshot | null {
    if (this.index === 0) return null
    this.index--
    this.lastAt = 0
    return this.stack[this.index]
  }

  redo(): Snapshot | null {
    if (this.index >= this.stack.length - 1) return null
    this.index++
    this.lastAt = 0
    return this.stack[this.index]
  }

  get canUndo(): boolean {
    return this.index > 0
  }

  get canRedo(): boolean {
    return this.index < this.stack.length - 1
  }
}
