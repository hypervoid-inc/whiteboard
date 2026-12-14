// Makes a board with people, agents and tasks in every state on a running dev server, and prints your link.
// Usage: pnpm seed [origin]
const origin = (process.argv[2] ?? "http://localhost:5183").replace(/\/+$/, "");

function stop(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

// WHY: the seed makes made-up people and agents, which belong on a dev server, never on the live site
if (URL.canParse(origin) && new URL(origin).hostname === "whiteboard.construct.computer") stop("pnpm seed fills a board on a dev server. Give it a local address, like http://localhost:5183.");

async function reach(path, init) {
  try {
    return await fetch(`${origin}/api/v1${path}`, init);
  } catch {
    return stop(`No dev server answers at ${origin}. Start it with pnpm dev, then run pnpm seed again.`);
  }
}

// WHY: a seed that half works leaves a board that looks broken, so any refusal stops it and says which call and why
async function call(path, { token, body, method, person } = {}) {
  const response = await reach(path, {
    method: method ?? (body ? "POST" : "GET"),
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}), ...(person ? { "X-Whiteboard-Person": "1", "Sec-Fetch-Site": "same-origin" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const text = await response.text();
  let said;
  try {
    said = JSON.parse(text);
  } catch {
    return text.trim();
  }
  if (said?.error) stop(`${path} was refused: ${said.error.message} ${said.error.next}`);
  return said;
}

const made = await call("/boards", { body: { title: "Pricing page launch", name: "Weeblet" }, person: true });
if (!made.id) stop(`Couldn't make a board at ${origin}: ${JSON.stringify(made)}`);
const owner = `wbp_${made.id}_${made.secret}`;
const lists = {};
for (const name of ["Site", "Copy", "Billing"]) lists[name] = (await call("/lists", { token: owner, body: { name } })).id;

// WHY: each agent says what app it is, as real ones do when they join, so the board shows that app's mark
async function agent(name, where, only, app) {
  if (where === "chat") {
    const { key } = await call("/agents", { token: owner, body: { where, name, ...(only ? { lists: only } : {}) } });
    await call("/me", { token: key, body: { agent: app }, method: "PATCH" });
    return key;
  }
  const { code } = await call("/agents", { token: owner, body: { where, ...(only ? { lists: only } : {}) } });
  const key = (await (await reach("/join", { method: "POST", body: new URLSearchParams({ code, name, host: "weeblet-mbp", agent: app }) })).text()).trim();
  if (!key.startsWith("wb_live_")) stop(`/join was refused for ${name}: ${key}`);
  const board = await call("/board", { token: owner });
  await call(`/joins/${board.members.find((member) => member.name === name).id}`, { token: owner, body: { allow: true } });
  return key;
}

const builder = await agent("Builder", "terminal", [lists.Site, lists.Billing], "Claude Code");
const reviewer = await agent("Reviewer", "chat", [lists.Copy], "Construct Computer");
const invite = await call("/invites", { token: owner, body: { role: "do", days: 7 } });
const teammateIn = await call("/invite", { body: { code: `${made.id}.${invite.code}`, name: "Teammate" } });
const teammate = `wbp_${made.id}_${teammateIn.secret}`;

const add = (token, body) => call("/tasks", { token, body });
const copy = await add(owner, { title: "Approve the new pricing copy", list: "Copy", for: "Reviewer", done_when: "Weeblet has approved the copy for Lite, Team and Scale.", due: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10), priority: "high" });
const table = await add(owner, { title: "Build the pricing table", list: "Site", priority: "high", done_when: "The table shows all three plans, monthly and yearly." });
await add(owner, { title: "Set up redirects from /plans", list: "Site", for: "Builder", blocked_by: [table.id] });
await add(owner, { title: "Write the FAQ section", list: "Copy", done_when: "Nine questions are answered." });
const docs = await add(owner, { title: "Write the plan comparison for docs", list: "Copy" });
const discount = await add(builder, { title: "Pick the yearly discount", list: "Billing", for: "me" });
await add(builder, { title: "Check invoices show the new plan names", list: "Billing" });
await add(builder, { title: "Launch checklist", list: "Site", plan: [{ title: "Freeze the copy" }, { title: "Check prices against billing" }, { title: "Ship the page", blocked_by: [1, 2] }, { title: "Tell support" }] });
const old = await add(owner, { title: "Draft three headlines", list: "Copy" });

const took = await call("/tasks/take", { token: reviewer, body: { id: copy.id } });
await call(`/tasks/${copy.id}/reply`, { token: reviewer, body: { text: "Scale's yearly price was a month off in the draft. Fixed, with a note left in the sheet." } });
await call(`/tasks/${copy.id}/settle`, { token: reviewer, body: { lease: took.lease.epoch, state: "done", result: "All three plans match the billing sheet. I changed two lines on Team so the seat limit reads the same in both places.", checked: "Compared every price and limit with Billing sheet v7." } });
await call("/tasks/take", { token: builder, body: { id: table.id } });
await call(`/tasks/${table.id}/reply`, { token: builder, body: { text: "3 of 4 checks pass. The yearly toggle still shows monthly prices." } });
await call("/tasks/take", { token: teammate, body: { id: docs.id } });
await call("/tasks/take", { token: builder, body: { id: discount.id } });
await call(`/tasks/${discount.id}/ask`, { token: builder, body: { question: "15% like most of the field, or 20%?", choices: ["15%", "20%"], recommend: "15%, it matches what people expect" } });
await call(`/tasks/${old.id}/decide`, { token: owner, body: { answer: "done", text: "Picked the second headline." } });
// WHY: one task in every state, so each screen has something to show
const legacy = await add(builder, { title: "Import the old plan names", list: "Billing" });
await call("/tasks/take", { token: builder, body: { id: legacy.id } });
await call(`/tasks/${legacy.id}/settle`, { token: builder, body: { lease: 1, state: "failed", why: "The old billing export stops at 2023, so the plan names before that aren't in it." } });
const banner = await add(owner, { title: "Add a launch banner to the docs", list: "Site" });
await call(`/tasks/${banner.id}/decide`, { token: owner, body: { answer: "stop", text: "The docs redesign replaces the banner." } });

console.log(`\nBoard ready. Open it as Weeblet:\n  ${origin}/b/${made.id}#${made.secret}\n\nAs Teammate, in another browser profile:\n  ${origin}/b/${made.id}#${teammateIn.secret}\n\nFor calling the API by hand, Builder's key and Weeblet's token:\n  ${builder}\n  ${owner}\n`);
