export const holdToSendMs = 2000;

type Decision = 'wait' | 'stop' | 'finish';
type Input = number | 'space';

/** Recognition can finish before the user releases the original press. */
export class VoicePress {
  private held: {input: Input; since: number} | null;
  private ended = false;
  private sendOnEnd = false;
  confirmedText = '';

  constructor(input: Input | null, since: number) {
    this.held = input === null ? null : {input, since};
  }

  get isHeld() { return this.held !== null; }

  holds(input: Input) { return this.held?.input === input; }

  release(input: Input, now: number): Decision {
    if (!this.held || this.held.input !== input) return 'wait';
    this.sendOnEnd = now - this.held.since >= holdToSendMs;
    this.held = null;
    if (this.ended) return 'finish';
    return this.sendOnEnd ? 'stop' : 'wait';
  }

  end(): Decision {
    this.ended = true;
    return this.held ? 'wait' : 'finish';
  }

  get textToSend() {
    return this.ended && this.sendOnEnd && this.confirmedText.trim() ? this.confirmedText : undefined;
  }
}
