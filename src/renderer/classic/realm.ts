// Classic windows are opened with window.open and rendered by this window's React, so libraries create
// their ResizeObservers from this window's realm. A ResizeObserver only reports during its own document's
// rendering steps, so when the main window is covered (and stops painting) the diagram in a Classic window never
// gets its node sizes and the canvas looks empty. This wraps the global ResizeObserver so that elements in
// another window are observed by an observer from that window. Same-window elements use the native observer.

type RoCtor = typeof ResizeObserver;
type Host = { ResizeObserver: RoCtor };
const MARK = '__lfCrossRealm';

/** Replaces `host.ResizeObserver` with a cross-window wrapper. Safe to call more than once. */
export function installCrossRealmResizeObserver(host: Host & object): void {
  const Native = host.ResizeObserver as RoCtor & { [MARK]?: true };
  if (!Native || Native[MARK]) return;
  class CrossRealmResizeObserver {
    static readonly [MARK] = true;
    private readonly cb: ResizeObserverCallback;
    private readonly native: ResizeObserver;
    private readonly others = new Map<Host, ResizeObserver>();
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb;
      this.native = new Native((entries) => cb(entries, this as unknown as ResizeObserver));
    }
    private forElement(el: Element): ResizeObserver {
      const view = el.ownerDocument?.defaultView as (Host & { closed?: boolean }) | null;
      if (!view || view === host || !view.ResizeObserver) return this.native;
      for (const [w, o] of this.others) if ((w as { closed?: boolean }).closed) { o.disconnect(); this.others.delete(w); }
      let o = this.others.get(view);
      if (!o) {
        o = new view.ResizeObserver((entries) => this.cb(entries, this as unknown as ResizeObserver));
        this.others.set(view, o);
      }
      return o;
    }
    observe(el: Element, options?: ResizeObserverOptions): void { this.forElement(el).observe(el, options); }
    unobserve(el: Element): void { this.forElement(el).unobserve(el); }
    disconnect(): void {
      this.native.disconnect();
      for (const o of this.others.values()) o.disconnect();
      this.others.clear();
    }
  }
  host.ResizeObserver = CrossRealmResizeObserver as unknown as RoCtor;
}
