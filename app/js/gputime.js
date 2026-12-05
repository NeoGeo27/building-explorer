/* Per-pass GPU time, measured on the machine that is actually drawing.

   Why this exists: the frame can only be profiled where it runs. Timing passes by switching them off and
   watching the frame rate does not work - disabling a pass changes the chain, which recompiles shaders, and
   the recompile swamps the thing being measured. (Tried, at two resolutions: it produced a frame in which
   four separate passes each accounted for half of it, and in which removing ambient occlusion made the frame
   slower. Numbers that cannot all be true.) And profiling on a machine without a GPU answers a different
   question, because a software rasteriser misweighs exactly the per-pixel work that costs most at 1440p.

   So the app measures itself. `EXT_disjoint_timer_query_webgl2` gives the GPU's own elapsed time for a range
   of commands, which is the real number: it excludes driver queueing and includes nothing else.

   The one constraint is that only a single TIME_ELAPSED query can be open at a time - they cannot nest - so
   passes are measured one per frame, round robin. A dozen passes means each is sampled once every dozen
   frames, which at any playable rate is several times a second, and each reading is smoothed into a running
   mean. The cost of measuring is one query object per frame and no stalls: results are collected when the GPU
   says they are ready, several frames later, never waited on.

   Disjoint frames are thrown away rather than recorded. The GPU can be interrupted - another application, a
   clock change - and the extension reports that; a reading taken across such an interruption is meaningless
   and is worse than no reading, because it looks like a spike in a specific pass.
*/

export class PassTimer {
  constructor(renderer) {
    this.gl = renderer.getContext();
    // Present on WebGL2 in Chrome and Edge; absent in Safari, and absent in Firefox unless the user has
    // enabled it. Everything here is a no-op without it, so the readout simply has nothing to show.
    this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.names = [];
    this.ms = new Map();
    this.pending = [];
    this.turn = 0;
    this.active = null;
    this.busy = false;
  }

  get available() { return !!this.ext; }

  /* Bracket one pass's own draw commands. The wrapper is installed once and stays; on all but one frame in
     the rotation it calls straight through, so the pass pays a function call and nothing else. */
  watch(pass, name) {
    if (!this.ext || !pass || pass.__timedAs) return;
    pass.__timedAs = name;
    this.names.push(name);
    const self = this;
    const orig = pass.render.bind(pass);
    pass.render = function timed(...args) {
      if (self.active !== name || self.busy || !pass.enabled) return orig(...args);
      const { gl, ext } = self;
      const q = gl.createQuery();
      self.busy = true;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      try {
        return orig(...args);
      } finally {
        gl.endQuery(ext.TIME_ELAPSED_EXT);
        self.busy = false;
        self.pending.push({ name, q });
      }
    };
  }

  /* Whose turn it is this frame. Only enabled passes are worth a turn, or a chain with several passes switched
     off would spend most of its rotation measuring nothing. */
  begin(passes) {
    if (!this.ext || !this.names.length) return;
    const live = passes
      ? passes.filter((p) => p.__timedAs && p.enabled).map((p) => p.__timedAs)
      : this.names;
    if (!live.length) { this.active = null; return; }
    this.active = live[this.turn % live.length];
    this.turn = (this.turn + 1) % 1e6;
  }

  /* Collect whatever the GPU has finished. Never waits: a query not ready this frame is read a frame or two
     later, which is why this cannot stall the pipeline the way reading pixels back does. */
  poll() {
    if (!this.ext || !this.pending.length) return;
    const gl = this.gl;
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      let ready = false;
      try { ready = gl.getQueryParameter(p.q, gl.QUERY_RESULT_AVAILABLE); } catch (e) { ready = true; }
      if (!ready) continue;
      if (!disjoint) {
        try {
          const ms = gl.getQueryParameter(p.q, gl.QUERY_RESULT) / 1e6;
          if (ms >= 0 && ms < 1000) {
            const prev = this.ms.get(p.name);
            // Smoothed, because a single frame's reading moves with whatever else the machine is doing.
            this.ms.set(p.name, prev == null ? ms : prev * 0.75 + ms * 0.25);
          }
        } catch (e) { /* context lost, or the query went away with it */ }
      }
      gl.deleteQuery(p.q);
      this.pending.splice(i, 1);
    }
  }

  /* Slowest first, which is the order anyone reading this wants. */
  rows() {
    return [...this.ms.entries()]
      .filter(([, ms]) => ms > 0.005)
      .sort((a, b) => b[1] - a[1]);
  }

  total() { return [...this.ms.values()].reduce((a, c) => a + c, 0); }

  dispose() {
    for (const p of this.pending) { try { this.gl.deleteQuery(p.q); } catch (e) { /* gone already */ } }
    this.pending.length = 0;
    this.ms.clear();
  }
}
