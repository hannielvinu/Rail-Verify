// Server wrapper: streams the shared demo engine to every screen over SSE.
import { createDemo as createEngine } from "../public/demo-engine.mjs";

export function createDemo() {
  const engine = createEngine();
  function subscribe(res) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });
    const stop = engine.listen((snap) => res.write(`data: ${JSON.stringify(snap)}\n\n`));
    res.on("close", stop);
  }
  return { ...engine, subscribe };
}
