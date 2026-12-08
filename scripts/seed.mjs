// Makes a board with people, agents and tasks in every state on a running dev server, and prints your link.
// Usage: pnpm seed [origin]
const origin = process.argv[2] ?? "http://localhost:5183";

async function call(path, { token, body, method, person } = {}) {
  const response = await fetch(`${origin}/api/v1${path}`, {
    method: method ?? (body ? "POST" : "GET"),
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}), ...(person ? { "X-Whiteboard-Person": "1", "Sec-Fetch-Site": "same-origin" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return text.trim();
  }
}

const made = await call("/boards", { body: { title: "Pricing page launch", name: "Ines Okafor" }, person: true });
if (!made.id) throw new Error(`Couldn't make a board at ${origin}: ${JSON.stringify(made)}`);
const ines = `wbp_${made.id}_${made.secret}`;
const lists = {};
for (const name of ["Site", "Copy", "Billing"]) lists[name] = (await call("/lists", { token: ines, body: { name } })).id;

async function agent(name, where, only) {
  if (where === "chat") return (await call("/agents", { token: ines, body: { where, name, ...(only ? { lists: only } : {}) } })).key;
  const { code } = await call("/agents", { token: ines, body: { where, ...(only ? { lists: only } : {}) } });
  const key = await (await fetch(`${origin}/api/v1/join`, { method: "POST", body: new URLSearchParams({ code, name, host: "ines-mbp" }) })).text();
  const board = await call("/board", { token: ines });
  await call(`/joins/${board.members.find((member) => member.name === name).id}`, { token: ines, body: { allow: true } });
  return key.trim();
}

const builder = await agent("Builder", "terminal", [lists.Site, lists.Billing]);
const reviewer = await agent("Reviewer", "chat", [lists.Copy]);
const invite = await call("/invites", { token: ines, body: { role: "do", days: 7 } });
const kofiIn = await call("/invite", { body: { code: `${made.id}.${invite.code}`, name: "Kofi Brandt" } });
const kofi = `wbp_${made.id}_${kofiIn.secret}`;

const add = (token, body) => call("/tasks", { token, body });
const copy = await add(ines, { title: "Approve the new pricing copy", list: "Copy", for: "Reviewer", done_when: "Ines has approved the copy for Lite, Team and Scale.", due: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10), priority: "high" });
const table = await add(ines, { title: "Build the pricing table", list: "Site", priority: "high", done_when: "The table shows all three plans, monthly and yearly." });
await add(ines, { title: "Set up redirects from /plans", list: "Site", for: "Builder", blocked_by: [table.id] });
await add(ines, { title: "Write the FAQ section", list: "Copy", done_when: "Nine questions are answered." });
const docs = await add(ines, { title: "Write the plan comparison for docs", list: "Copy" });
const discount = await add(builder, { title: "Pick the yearly discount", list: "Billing", for: "me" });
await add(builder, { title: "Check invoices show the new plan names", list: "Billing" });
await add(builder, { title: "Launch checklist", list: "Site", plan: [{ title: "Freeze the copy" }, { title: "Check prices against billing" }, { title: "Ship the page", blocked_by: [1, 2] }, { title: "Tell support" }] });
const old = await add(ines, { title: "Draft three headlines", list: "Copy" });

const took = await call("/tasks/take", { token: reviewer, body: { id: copy.id } });
await call(`/tasks/${copy.id}/reply`, { token: reviewer, body: { text: "Scale's yearly price was a month off in the draft. Fixed, with a note left in the sheet." } });
await call(`/tasks/${copy.id}/settle`, { token: reviewer, body: { lease: took.lease.epoch, state: "done", result: "All three plans match the billing sheet. I changed two lines on Team so the seat limit reads the same in both places.", checked: "Compared every price and limit with Billing sheet v7." } });
await call("/tasks/take", { token: builder, body: { id: table.id } });
await call(`/tasks/${table.id}/reply`, { token: builder, body: { text: "3 of 4 checks pass. The yearly toggle still shows monthly prices." } });
await call("/tasks/take", { token: kofi, body: { id: docs.id } });
await call("/tasks/take", { token: builder, body: { id: discount.id } });
await call(`/tasks/${discount.id}/ask`, { token: builder, body: { question: "15% like most of the field, or 20%?", choices: ["15%", "20%"], recommend: "15%, it matches what people expect" } });
await call(`/tasks/${old.id}/decide`, { token: ines, body: { answer: "done", text: "Picked the second headline." } });

console.log(`\nBoard ready. Open it as Ines:\n  ${origin}/b/${made.id}#${made.secret}\n\nAs Kofi, in another browser profile:\n  ${origin}/b/${made.id}#${kofiIn.secret}\n\nBuilder's key, for calling the API by hand:\n  ${builder}\n`);
