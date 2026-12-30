/** The local inspector: one page over `/_inspect/requests`. */
export const inspectorPage = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>LoremLLM inspector</title>
<style>
  :root { color-scheme: dark light; font: 14px/1.5 ui-sans-serif, system-ui, sans-serif; }
  body { margin: 0 auto; max-width: 72rem; padding: 1.5rem; }
  h1 { font-size: 1.1rem; }
  details { border-top: 1px solid color-mix(in srgb, currentcolor 20%, transparent); }
  summary { cursor: pointer; display: grid; gap: 1rem; grid-template-columns: 7rem 9rem 9rem 1fr 3rem; padding: .6rem 0; }
  summary > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  pre { font: 12px/1.5 ui-monospace, monospace; margin: 0 0 1rem; overflow-x: auto; white-space: pre-wrap; }
  .bad { color: #e5484d; }
</style>
<h1>Requests</h1>
<label><input type="checkbox" id="unmatched"> Only unmatched</label>
<div id="list"><p>Nothing yet. Send a request to a mock.</p></div>
<script type="module">
  const list = document.querySelector("#list");
  const unmatched = document.querySelector("#unmatched");
  let shown = "";
  const cell = (text, className) => {
    const node = document.createElement("span");
    node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const section = (title, value) => {
    const heading = document.createElement("strong");
    heading.textContent = title;
    const body = document.createElement("pre");
    body.textContent = value;
    return [heading, body];
  };
  const row = (log) => {
    const details = document.createElement("details");
    details.dataset.id = log.id;
    const summary = document.createElement("summary");
    summary.append(
      cell(new Date(log.at).toLocaleTimeString()),
      cell(log.mock),
      cell(log.scenario === undefined ? "no match" : [log.scenario, log.result].filter(Boolean).join(" / "), log.scenario === undefined ? "bad" : ""),
      cell(log.mcp ? log.mcp.name + " " + JSON.stringify(log.mcp.arguments) : log.request.lastUserMessage),
      cell(log.status, log.status >= 400 || log.status < 0 ? "bad" : ""),
    );
    const trace = log.trace.map((item) =>
      (item.passed ? "✓ " : "✗ ") + item.scenario +
      (item.similarity === undefined ? "" : " (similarity " + item.similarity.toFixed(2) + ")") +
      item.conditions.map((condition) => "\\n    " + (condition.passed ? "✓ " : "✗ ") + condition.condition).join(""),
    ).join("\\n");
    details.append(
      summary,
      ...(log.error ? section("Error", log.error) : []),
      ...section("Scenarios", trace),
      ...section("Reply", JSON.stringify(log.mcp ? log.mcp.result ?? log.mcp.error ?? "Connection dropped" : log.parts, null, 2)),
      ...section("Request", JSON.stringify(log.request, null, 2)),
      ...section("Chunks", log.chunks.map((chunk) => chunk.atMs + "ms  " + chunk.data.trim()).join("\\n")),
    );
    return details;
  };
  const refresh = async () => {
    const logs = await (await fetch("/_inspect/requests" + location.search)).json();
    const wanted = logs.filter((log) => !unmatched.checked || log.scenario === undefined).reverse();
    const key = wanted.map((log) => log.id).join();
    if (key === shown || wanted.length === 0 && shown === "") return;
    shown = key;
    const open = new Set([...list.querySelectorAll("details[open]")].map((node) => node.dataset.id));
    const rows = wanted.map(row);
    for (const node of rows) node.open = open.has(node.dataset.id);
    list.replaceChildren(...rows);
  };
  unmatched.addEventListener("change", refresh);
  await refresh();
  setInterval(refresh, 1000);
</script>
</html>
`;
