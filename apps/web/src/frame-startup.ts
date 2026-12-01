// One startup cycle per authenticated frame connection. Work begun after reveal is ordinary runtime work.
export class FrameStartup {
  private revision = 0;
  private pending = 0;
  private closed = false;
  private inspect?: (revision: number) => void;
  private timer?: ReturnType<typeof setTimeout>;

  hold = () => {
    if (this.closed) return () => {};
    this.revision++;
    this.pending++;
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.pending--;
      this.schedule();
    };
  };

  track<T>(work: Promise<T>): Promise<T> {
    return this.closed ? work : work.finally(this.hold());
  }

  afterCommit(inspect: (revision: number) => void) {
    this.inspect = inspect;
    this.schedule();
    return () => {
      this.inspect = undefined;
      clearTimeout(this.timer);
    };
  }

  isIdle(revision: number) {
    return !this.closed && this.pending === 0 && revision === this.revision;
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.inspect = undefined;
  }

  private schedule() {
    if (this.closed || this.pending || !this.inspect) return;
    clearTimeout(this.timer);
    // Let promise consumers enqueue their React updates before requesting a verification render.
    this.timer = setTimeout(() => {
      if (!this.pending) this.inspect?.(this.revision);
    }, 0);
  }
}
