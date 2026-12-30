import type { PatchOp } from "../../convex/appModel";

// Example apps an agent would write (appModel.ts), shared by the backend
// and web tests and the desktop apps e2e: a gym membership app and its
// redesign (a patch), a laptop dashboard on this computer's readings, a
// multi-page orders app with navigation and state, and a hand-coded
// check-in kiosk (kind custom) sharing the gym's member records.

const memberFields = [
  { key: "name", label: "Name", type: "text", required: true },
  { key: "phone", label: "Phone", type: "phone" },
  {
    key: "plan",
    label: "Plan",
    type: "choice",
    options: ["Monthly", "Quarterly", "Yearly"],
    required: true,
  },
  { key: "renews", label: "Renews on", type: "date", required: true },
  { key: "paid", label: "Paid", type: "yesno" },
  { key: "visits", label: "Visits", type: "number" },
  { key: "last_visit", label: "Last visit", type: "date" },
];

const renewalStatus = {
  cases: [
    {
      when: [{ field: "renews", op: "lt", value: { expr: "today" } }],
      value: "Expired",
    },
    {
      when: [{ field: "renews", op: "lte", value: { expr: "today", days: 7 } }],
      value: "Due soon",
    },
  ],
  else: "Active",
};

const statusTones = { Active: "green", "Due soon": "amber", Expired: "red" };

export const DRAFT_PROMPT =
  "Write a short, warm renewal reminder in Arabic for each member below, with their name and renewal date. One message per member.";

export const gymApp = {
  kind: "spec",
  name: "Iron House Members",
  description: "Members, renewals and who's due this week at Iron House Gym.",
  icon: "dumbbell",
  accent: "orange",
  collections: {
    members: { label: "Members", fields: memberFields },
    messages: {
      label: "Renewal messages",
      fields: [
        { key: "member", label: "Member", type: "text", required: true },
        { key: "message", label: "Message", type: "text", required: true },
      ],
    },
  },
  sources: {
    all_members: {
      kind: "records",
      collection: "members",
      derive: { status: renewalStatus },
    },
    members: {
      kind: "records",
      collection: "members",
      derive: { status: renewalStatus },
      where: [
        {
          field: "name",
          op: "contains",
          value: { expr: "state", key: "search" },
        },
      ],
      sort: { field: "renews", dir: "asc" },
    },
    due: {
      kind: "records",
      collection: "members",
      derive: { status: renewalStatus },
      where: [
        { field: "renews", op: "lte", value: { expr: "today", days: 7 } },
      ],
      sort: { field: "renews", dir: "asc" },
    },
    messages: {
      kind: "records",
      collection: "messages",
      sort: { field: "_created", dir: "desc" },
    },
  },
  actions: {
    draft_renewals: {
      kind: "ask_agent",
      prompt: DRAFT_PROMPT,
      records: { source: "due" },
      output_collection: "messages",
      done_message: "Asked. The drafts will show up below.",
    },
  },
  state: { search: "" },
  pages: [
    { id: "members", title: "Members", children: ["stats", "member_list"] },
    { id: "signup", title: "Sign up", children: ["signup_form"] },
    {
      id: "due",
      title: "Who's due",
      children: ["due_intro", "due_list", "drafts"],
    },
  ],
  components: {
    stats: {
      type: "grid",
      columns: 3,
      children: ["stat_members", "stat_due", "stat_visits"],
    },
    stat_members: {
      type: "stat",
      label: "Members",
      value: { expr: "count", source: "all_members" },
      icon: "users",
    },
    stat_due: {
      type: "stat",
      label: "Due this week",
      value: { expr: "count", source: "due" },
      icon: "calendar",
      tone: "amber",
    },
    stat_visits: {
      type: "stat",
      label: "Visits",
      value: { expr: "sum", source: "all_members", field: "visits" },
      icon: "activity",
      tone: "green",
    },
    member_list: {
      type: "card",
      title: "All members",
      children: ["search", "members_table"],
    },
    search: {
      type: "input",
      state: "search",
      label: "Find a member",
      input: "search",
      placeholder: "Name",
    },
    members_table: {
      type: "table",
      source: "members",
      title: "Members",
      columns: [
        { field: "name" },
        { field: "plan" },
        { field: "renews" },
        { field: "status", label: "Status", tones: statusTones },
        { field: "visits" },
      ],
      empty_text: "No members yet. Sign someone up.",
    },
    signup_form: {
      type: "form",
      collection: "members",
      fields: ["name", "phone", "plan", "renews", "paid"],
      title: "New member",
      description: "Sign someone up. Renewal reminders go out a week before.",
      submit_label: "Sign up",
      defaults: { plan: "Monthly", renews: { expr: "today", days: 30 } },
    },
    due_intro: {
      type: "stack",
      direction: "horizontal",
      align: "between",
      children: ["due_heading", "draft_button"],
    },
    due_heading: {
      type: "heading",
      text: "Who's due",
      subtitle: "Renewals in the next 7 days, and anyone who already lapsed.",
    },
    draft_button: {
      type: "button",
      label: "Draft Arabic renewal messages",
      action: "draft_renewals",
      icon: "sparkles",
    },
    due_list: {
      type: "list",
      source: "due",
      title: "name",
      subtitle: "plan",
      meta: "renews",
      meta_format: "relative_date",
      badge: { field: "status", tones: statusTones },
      icon: "user",
      empty_text: "Nobody is due this week.",
    },
    drafts: {
      type: "table",
      source: "messages",
      title: "Renewal messages",
      columns: [{ field: "member" }, { field: "message" }],
      empty_text: "No drafts yet.",
    },
  },
};

/** The redesign: another accent, a sidebar, a card grid of members. */
export const gymRedesign: PatchOp[] = [
  { op: "replace", path: "/accent", value: "teal" },
  { op: "add", path: "/nav", value: "sidebar" },
  { op: "add", path: "/pages/0/icon", value: "users" },
  { op: "add", path: "/pages/1/icon", value: "plus" },
  { op: "add", path: "/pages/2/icon", value: "calendar" },
  {
    op: "replace",
    path: "/components/member_list",
    value: {
      type: "stack",
      children: ["search", "member_cards"],
    },
  },
  {
    op: "add",
    path: "/components/member_cards",
    value: {
      type: "list",
      source: "members",
      title: "name",
      subtitle: "phone",
      meta: "renews",
      meta_format: "relative_date",
      badge: { field: "status", tones: statusTones },
      icon: "dumbbell",
      empty_text: "No members yet. Sign someone up.",
    },
  },
  { op: "remove", path: "/components/members_table" },
  {
    op: "add",
    path: "/components/stat_members/tone",
    value: "accent",
  },
];

export const laptopApp = {
  kind: "spec",
  name: "Laptop Health",
  description: "Battery, storage and CPU on this computer, live.",
  icon: "laptop",
  accent: "blue",
  sources: {
    now: { kind: "computer", view: "now", refresh_seconds: 5 },
    history: { kind: "computer", view: "history", refresh_seconds: 5 },
    disks: { kind: "computer", view: "disks" },
    cores: { kind: "computer", view: "cores" },
  },
  pages: [
    {
      id: "overview",
      title: "Overview",
      children: ["vitals", "charts", "details"],
    },
  ],
  components: {
    vitals: {
      type: "grid",
      columns: 4,
      children: ["battery", "cpu", "memory", "storage"],
    },
    battery: {
      type: "stat",
      label: "Battery",
      value: { expr: "last", source: "now", field: "battery_percent" },
      format: "percent",
      icon: "battery",
      tone: "green",
    },
    cpu: {
      type: "stat",
      label: "CPU",
      value: { expr: "last", source: "now", field: "cpu_percent" },
      format: "percent",
      icon: "cpu",
    },
    memory: {
      type: "stat",
      label: "Memory",
      value: { expr: "last", source: "now", field: "memory_percent" },
      format: "percent",
      icon: "activity",
      tone: "violet",
    },
    storage: {
      type: "stat",
      label: "Storage used",
      value: { expr: "last", source: "now", field: "storage_percent" },
      format: "percent",
      icon: "storage",
      tone: "amber",
    },
    charts: {
      type: "grid",
      columns: 2,
      children: ["cpu_card", "battery_card", "disks_card", "cores_card"],
    },
    cpu_card: {
      type: "card",
      title: "CPU and memory",
      description: "Since you opened this app",
      children: ["cpu_chart"],
    },
    cpu_chart: {
      type: "chart",
      source: "history",
      chart: "line",
      x: "time",
      y: ["cpu_percent", "memory_percent"],
      format: "percent",
      y_max: 100,
    },
    battery_card: {
      type: "card",
      title: "Battery",
      children: ["battery_chart"],
    },
    battery_chart: {
      type: "chart",
      source: "history",
      chart: "area",
      x: "time",
      y: ["battery_percent"],
      format: "percent",
      y_max: 100,
    },
    disks_card: {
      type: "card",
      title: "Storage",
      children: ["disks_chart"],
    },
    disks_chart: {
      type: "chart",
      source: "disks",
      chart: "bar",
      x: "name",
      y: ["used_gb", "free_gb"],
      unit: "GB",
    },
    cores_card: {
      type: "card",
      title: "CPU cores",
      children: ["cores_chart"],
    },
    cores_chart: {
      type: "chart",
      source: "cores",
      chart: "bar",
      x: "core",
      y: ["percent"],
      format: "percent",
      y_max: 100,
    },
    details: {
      type: "card",
      title: "Details",
      variant: "sunken",
      children: ["details_list"],
    },
    details_list: {
      type: "key_value",
      items: [
        {
          label: "Charging",
          value: { expr: "last", source: "now", field: "charging" },
          format: "yesno",
        },
        {
          label: "Memory in use (GB)",
          value: { expr: "last", source: "now", field: "memory_used_gb" },
          format: "number",
        },
        {
          label: "Up for (hours)",
          value: { expr: "last", source: "now", field: "uptime_hours" },
          format: "number",
        },
      ],
    },
  },
};

export const ordersApp = {
  kind: "spec",
  name: "Bakery Orders",
  description: "Custom cake orders from taking them to handing them over.",
  icon: "cart",
  accent: "rose",
  collections: {
    orders: {
      label: "Orders",
      fields: [
        { key: "customer", label: "Customer", type: "text", required: true },
        { key: "item", label: "Cake", type: "text", required: true },
        { key: "amount", label: "Price", type: "money", currency: "USD" },
        {
          key: "status",
          label: "Status",
          type: "choice",
          options: ["New", "Baking", "Ready", "Collected"],
        },
        { key: "due", label: "Pick-up", type: "date" },
      ],
    },
  },
  state: { status: "", selected: "" },
  sources: {
    board: {
      kind: "records",
      collection: "orders",
      where: [
        { field: "status", op: "eq", value: { expr: "state", key: "status" } },
      ],
      sort: { field: "due", dir: "asc" },
    },
    all: { kind: "records", collection: "orders" },
    selected_order: {
      kind: "records",
      collection: "orders",
      where: [
        { field: "_id", op: "eq", value: { expr: "state", key: "selected" } },
      ],
      limit: 1,
    },
  },
  actions: {
    back: { kind: "navigate", page: "board" },
  },
  nav: "tabs",
  pages: [
    {
      id: "board",
      title: "Orders",
      icon: "tasks",
      children: ["board_stats", "status_filter", "orders_table"],
    },
    { id: "new", title: "New order", icon: "plus", children: ["order_form"] },
    {
      id: "detail",
      title: "Order",
      icon: "note",
      children: ["back_button", "none_picked", "order_card"],
    },
  ],
  components: {
    board_stats: {
      type: "grid",
      columns: 2,
      children: ["open_count", "takings"],
    },
    open_count: {
      type: "stat",
      label: "Orders shown",
      value: { expr: "count", source: "board" },
      icon: "tasks",
    },
    takings: {
      type: "stat",
      label: "All orders",
      value: { expr: "sum", source: "all", field: "amount" },
      format: "money",
      icon: "money",
      tone: "green",
    },
    status_filter: {
      type: "segmented",
      state: "status",
      options: [
        { label: "All", value: "" },
        { label: "New", value: "New" },
        { label: "Baking", value: "Baking" },
        { label: "Ready", value: "Ready" },
      ],
    },
    orders_table: {
      type: "table",
      source: "board",
      title: "Orders",
      columns: [
        { field: "customer" },
        { field: "item" },
        {
          field: "status",
          tones: {
            New: "blue",
            Baking: "amber",
            Ready: "green",
            Collected: "neutral",
          },
        },
        { field: "due" },
        { field: "amount" },
      ],
      totals: true,
      on_row_click: [
        {
          kind: "set_state",
          key: "selected",
          value: { expr: "row", field: "_id" },
        },
        { kind: "navigate", page: "detail" },
      ],
      empty_text: "No orders here.",
    },
    order_form: {
      type: "form",
      collection: "orders",
      title: "New order",
      submit_label: "Save order",
      defaults: { status: "New", due: { expr: "today", days: 2 } },
      after_submit: "back",
    },
    back_button: {
      type: "button",
      label: "All orders",
      action: "back",
      variant: "ghost",
    },
    none_picked: {
      type: "alert",
      title: "Pick an order on the Orders page",
      tone: "info",
      show_if: { left: { expr: "state", key: "selected" }, op: "empty" },
    },
    order_card: {
      type: "card",
      title: "Order",
      show_if: { left: { expr: "state", key: "selected" }, op: "not_empty" },
      children: ["order_details", "order_buttons"],
    },
    order_details: {
      type: "key_value",
      items: [
        {
          label: "Customer",
          value: { expr: "first", source: "selected_order", field: "customer" },
        },
        {
          label: "Cake",
          value: { expr: "first", source: "selected_order", field: "item" },
        },
        {
          label: "Status",
          value: { expr: "first", source: "selected_order", field: "status" },
        },
        {
          label: "Pick-up",
          value: { expr: "first", source: "selected_order", field: "due" },
          format: "date",
        },
        {
          label: "Price",
          value: { expr: "first", source: "selected_order", field: "amount" },
          format: "money",
        },
      ],
    },
    order_buttons: {
      type: "stack",
      direction: "horizontal",
      children: ["mark_ready", "mark_collected"],
    },
    mark_ready: {
      type: "button",
      label: "Mark ready",
      icon: "check",
      action: {
        kind: "update_record",
        collection: "orders",
        record: { expr: "state", key: "selected" },
        values: { status: "Ready" },
      },
    },
    mark_collected: {
      type: "button",
      label: "Collected",
      variant: "secondary",
      action: [
        {
          kind: "update_record",
          collection: "orders",
          record: { expr: "state", key: "selected" },
          values: { status: "Collected" },
        },
        { kind: "navigate", page: "board" },
      ],
    },
  },
};

const KIOSK_HTML = `<!doctype html>
<html><head><title>Check-in</title>
<style>
.kiosk{min-height:100vh;display:grid;grid-template-rows:auto 1fr;background:radial-gradient(120% 80% at 50% 0%,color-mix(in oklch,var(--brand) 16%,var(--background)),var(--background))}
.top{display:flex;align-items:center;justify-content:space-between;padding:28px 36px}
.clock{font-size:44px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.find{max-width:640px;margin:0 auto;width:100%;padding:0 24px;display:flex;flex-direction:column;gap:16px}
.find .hx-input{height:60px;font-size:22px;border-radius:16px;padding:0 20px}
.people{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px;padding:8px 0 40px}
.person{display:flex;align-items:center;gap:14px}
.avatar{width:48px;height:48px;border-radius:999px;display:grid;place-items:center;font-weight:700;background:var(--brand-soft);color:var(--brand)}
.welcome{font-size:20px;font-weight:600;text-align:center;min-height:30px}
</style></head>
<body><div class="kiosk">
<div class="top"><div><div class="hx-faint">IRON HOUSE</div><div class="hx-h1">Welcome in</div></div><div class="clock" id="clock"></div></div>
<div class="find">
<input class="hx-input" id="q" placeholder="Type your name" aria-label="Your name" autocomplete="off">
<div class="welcome" id="welcome" role="status"></div>
<div class="people" id="people"></div>
</div></div>
<script>
const today=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10)};
let members=[];
const clock=()=>{document.getElementById("clock").textContent=new Date().toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})};
const draw=()=>{const q=document.getElementById("q").value.trim().toLowerCase();const box=document.getElementById("people");box.textContent="";
for(const m of members.filter(m=>!q||String(m.name).toLowerCase().includes(q)).slice(0,12)){
const card=document.createElement("div");card.className="hx-card person";card.dataset.member=m.name;
const av=document.createElement("div");av.className="avatar";av.textContent=String(m.name).slice(0,1);
const info=document.createElement("div");info.style.flex="1";
const name=document.createElement("div");name.className="hx-h2";name.textContent=m.name;
const meta=document.createElement("div");meta.className="hx-faint";meta.textContent=(m.visits||0)+" visits"+(m.last_visit===today()?" · in today":"");
info.append(name,meta);
const btn=document.createElement("button");btn.className="hx-btn hx-btn-brand hx-btn-lg";btn.textContent=m.last_visit===today()?"In":"Check in";btn.disabled=m.last_visit===today();
btn.onclick=async()=>{btn.disabled=true;await handoff.records.update("members",m._id,{visits:(m.visits||0)+1,last_visit:today()});document.getElementById("welcome").textContent="Welcome, "+m.name+"!";await load()};
card.append(av,info,btn);box.append(card)}};
const load=async()=>{members=await handoff.records.list("members");draw()};
document.getElementById("q").addEventListener("input",draw);
handoff.onChange(load);clock();setInterval(clock,10000);load();
</script></body></html>`;

/** The kiosk shares the gym app's members (a linked collection). */
export const kioskApp = (gymAppId: string) => ({
  kind: "custom",
  name: "Front Desk Check-in",
  description: "A big-screen check-in for members at the front desk.",
  icon: "qr",
  accent: "orange",
  collections: {
    members: {
      label: "Members",
      fields: memberFields,
      link: { app: gymAppId, collection: "members" },
    },
  },
  html: KIOSK_HTML,
});

/** Members for the gym, renewing relative to `today` (YYYY-MM-DD). */
export const sampleMembers = (today: string) => {
  const day = (offset: number) => {
    const date = new Date(`${today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  };
  return [
    {
      name: "Omar Haddad",
      phone: "+966 55 123 4567",
      plan: "Monthly",
      renews: day(3),
      paid: true,
      visits: 14,
    },
    {
      name: "Lina Saleh",
      phone: "+966 55 222 1100",
      plan: "Yearly",
      renews: day(160),
      paid: true,
      visits: 52,
    },
    {
      name: "Yousef Karim",
      phone: "+966 50 909 3030",
      plan: "Monthly",
      renews: day(-2),
      paid: false,
      visits: 6,
    },
    {
      name: "Sara Nasser",
      phone: "+966 54 777 8800",
      plan: "Quarterly",
      renews: day(6),
      paid: true,
      visits: 21,
    },
    {
      name: "Fahad Aziz",
      phone: "+966 56 404 2020",
      plan: "Monthly",
      renews: day(24),
      paid: true,
      visits: 9,
    },
  ];
};

// ---- A multi-file custom app ----------------------------------------------------------------

const STUDIO_LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="#7c3aed"/><path d="M9 21c3-8 11-8 14 0" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="16" cy="11" r="3" fill="#fff"/></svg>`;

const STUDIO_CSS = `@import "./tokens.css";
.studio{min-height:100vh;display:grid;grid-template-rows:auto 1fr;background:linear-gradient(180deg,color-mix(in oklch,var(--studio-accent) 10%,var(--background)),var(--background) 320px)}
.studio-nav{display:flex;align-items:center;gap:6px;padding:14px 28px;border-bottom:1px solid var(--border)}
.studio-brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:17px;margin-right:18px}
.studio-brand img{width:28px;height:28px}
.studio-nav a{color:var(--fg-2);text-decoration:none;padding:6px 12px;border-radius:8px;font-weight:500}
.studio-nav a[aria-current="page"]{background:var(--studio-accent);color:#fff}
a.hx-btn{text-decoration:none;align-self:flex-start}
.studio-hero{border-left:4px solid var(--studio-accent);padding-left:14px}
.studio-tag{display:inline-flex;padding:2px 8px;border-radius:999px;background:color-mix(in oklch,var(--studio-accent) 16%,transparent);color:var(--studio-accent);font-size:12px;font-weight:600}`;

const STUDIO_TOKENS = ":root{--studio-accent: #7c3aed}";

const STUDIO_NAV_JS = `export const PAGES = [
  { path: "index.html", title: "Today" },
  { path: "classes.html", title: "Classes" },
  { path: "pages/about.html", title: "About" },
];

export const BRAND = "Pulse Studio";

/** The shared header: brand, logo and links, the current page marked. */
export const renderNav = () => {
  const nav = document.createElement("nav");
  nav.className = "studio-nav";
  nav.setAttribute("aria-label", "Studio pages");
  const brand = document.createElement("div");
  brand.className = "studio-brand";
  const logo = document.createElement("img");
  logo.src = window.handoff.asset("img/logo.svg");
  logo.alt = "";
  brand.append(logo, BRAND);
  nav.append(brand);
  for (const page of PAGES) {
    const link = document.createElement("a");
    link.href = "/" + page.path;
    link.textContent = page.title;
    if (window.handoff.page.path === page.path) {
      link.setAttribute("aria-current", "page");
    }
    nav.append(link);
  }
  document.querySelector(".studio").prepend(nav);
};`;

const STUDIO_DATA_JS = `import { BRAND } from "./nav.js";

export const classes = async () =>
  (await window.handoff.records.list("classes")).sort((a, b) =>
    String(a.day).localeCompare(String(b.day))
  );

export const spotsLeft = (rows) =>
  rows.reduce((sum, row) => sum + (Number(row.spots) || 0), 0);

export const title = (page) => page + " · " + BRAND;`;

const studioPage = (
  body: string,
  script: string,
  depth = ""
) => `<!doctype html>
<html><head><title>Pulse Studio</title>
<link rel="stylesheet" href="${depth}css/app.css">
</head><body><div class="studio"><main class="hx-app">${body}</main></div>
<script type="module">
import { renderNav } from "${depth ? "../" : "./"}js/nav.js";
renderNav();
${script}
</script></body></html>`;

export const studioApp = {
  kind: "custom",
  name: "Pulse Studio",
  description: "The studio's day, its classes and who we are, on three pages.",
  icon: "dumbbell",
  accent: "violet",
  collections: {
    classes: {
      label: "Classes",
      fields: [
        { key: "name", label: "Class", type: "text" },
        { key: "day", label: "Day", type: "text" },
        { key: "spots", label: "Spots", type: "number" },
      ],
    },
  },
  files: {
    "index.html": studioPage(
      `<div class="studio-hero"><span class="studio-tag">Today</span><h1 class="hx-h1">Good morning</h1><p class="hx-muted" id="summary">Loading…</p></div>
<a class="hx-btn hx-btn-brand" href="classes.html">See classes</a>`,
      `import { classes, spotsLeft } from "./js/data.js";
const draw = async () => {
  const rows = await classes();
  document.getElementById("summary").textContent = rows.length + " classes, " + spotsLeft(rows) + " spots open";
};
window.handoff.onChange(draw);
await draw();`
    ),
    "classes.html": studioPage(
      `<h1 class="hx-h1">Classes</h1>
<table class="hx-table" aria-label="Classes"><thead><tr><th>Class</th><th>Day</th><th>Spots</th></tr></thead><tbody id="rows"></tbody></table>
<p><a href="pages/about.html#team">Meet the team</a></p>`,
      `import { classes, title } from "./js/data.js";
document.title = title("Classes");
const body = document.getElementById("rows");
const draw = async () => {
  const rows = await classes();
  body.textContent = "";
  for (const row of rows) {
    const tr = document.createElement("tr");
    for (const key of ["name", "day", "spots"]) {
      const td = document.createElement("td");
      td.textContent = String(row[key] ?? "");
      tr.append(td);
    }
    body.append(tr);
  }
};
window.handoff.onChange(draw);
await draw();`
    ),
    "pages/about.html": studioPage(
      `<div class="studio-hero"><span class="studio-tag">About</span><h1 class="hx-h1">About the studio</h1></div>
<img src="../img/logo.svg" alt="Pulse Studio logo" width="64" height="64">
<h2 class="hx-h2" id="team">The team</h2><p class="hx-muted">Small classes, big energy.</p>
<p><a href="../index.html">Back to today</a></p>`,
      "",
      "../"
    ),
    "css/app.css": STUDIO_CSS,
    "css/tokens.css": STUDIO_TOKENS,
    "js/nav.js": STUDIO_NAV_JS,
    "js/data.js": STUDIO_DATA_JS,
    "img/logo.svg": STUDIO_LOGO,
  },
};

export const sampleClasses = [
  { name: "Sunrise Flow", day: "Mon", spots: 6 },
  { name: "Power HIIT", day: "Tue", spots: 3 },
  { name: "Core & Stretch", day: "Wed", spots: 9 },
];

/** update_app's file edits: rename the studio and recolour it, two files only. */
export const studioEdits = [
  {
    op: "edit",
    path: "js/nav.js",
    find: 'export const BRAND = "Pulse Studio";',
    replace: 'export const BRAND = "Pulse Studio Nine";',
  },
  {
    op: "write",
    path: "css/tokens.css",
    content: ":root{--studio-accent: #db2777}",
  },
] as const;

// ---- Built from Handoff's components first -------------------------------------------------
//
// The same kiosk and studio as spec apps with a custom component: custom
// code is a block on a page of a standard app, never an app of its own.

/** A spec app around one custom component (what create_app takes). */
const withCustomComponent = <
  App extends {
    accent: string;
    description: string;
    icon: string;
    name: string;
  },
>(
  app: App & {
    collections?: unknown;
    entry?: string;
    files?: Record<string, string>;
    html?: string;
  },
  componentId: string
) => {
  const { html, files, entry, collections, ...identity } = app;
  return {
    ...identity,
    kind: "spec",
    ...(collections ? { collections } : {}),
    pages: [{ id: "home", title: app.name, children: [componentId] }],
    components: {
      [componentId]: {
        type: "custom",
        height: "full",
        ...(html ? { html } : {}),
        ...(files ? { files } : {}),
        ...(entry ? { entry } : {}),
      },
    },
  };
};

/** The kiosk as a spec app with its screen as a custom component. */
export const kioskSpecApp = (gymAppId: string) =>
  withCustomComponent(kioskApp(gymAppId), "screen");

/** The studio's pages as one custom component of a spec app. */
export const studioSpecApp = withCustomComponent(studioApp, "site");

/**
 * "Make a simple form for getting emails, names and phone numbers,
 * supporting Arabic, English and French with toggle buttons": one
 * create_app form_app call. The texts are the agent's, translated in full.
 */
export const contactForm = {
  name: "Contact Form",
  description: "Collect names, emails and phone numbers.",
  icon: "mail",
  accent: "blue",
  records_label: "Contacts",
  form_title: "Get in touch",
  submit_label: "Send",
  fields: [
    { key: "name", label: "Name", type: "text", required: true },
    { key: "email", label: "Email", type: "email", required: true },
    { key: "phone", label: "Phone", type: "phone" },
  ],
  languages: [
    { code: "en", label: "English" },
    { code: "ar", label: "العربية" },
    { code: "fr", label: "Français" },
  ],
  translations: {
    ar: {
      "Contact Form": "نموذج التواصل",
      "Collect names, emails and phone numbers.":
        "اجمع الأسماء والبريد الإلكتروني وأرقام الهواتف.",
      Contacts: "جهات الاتصال",
      "Get in touch": "تواصل معنا",
      Send: "إرسال",
      Name: "الاسم",
      Email: "البريد الإلكتروني",
      Phone: "الهاتف",
    },
    fr: {
      "Contact Form": "Formulaire de contact",
      "Collect names, emails and phone numbers.":
        "Recueillez les noms, e-mails et numéros de téléphone.",
      Contacts: "Contacts",
      "Get in touch": "Contactez-nous",
      Send: "Envoyer",
      Name: "Nom",
      Email: "E-mail",
      Phone: "Téléphone",
    },
  },
};

const contactFields = [
  { key: "name", label: "Name", type: "text", required: true },
  { key: "email", label: "Email", type: "email", required: true },
  { key: "phone", label: "Phone", type: "phone" },
  { key: "company", label: "Company", type: "text" },
  {
    key: "status",
    label: "Status",
    type: "choice",
    options: ["New", "Contacted", "Qualified", "Lost"],
    required: true,
  },
  {
    key: "source",
    label: "Source",
    type: "choice",
    options: ["Website", "Referral", "Event", "Instagram"],
  },
  { key: "deal", label: "Deal size", type: "money", currency: "SAR" },
  { key: "next_call", label: "Next call", type: "date" },
];

const contactStatusTones = {
  New: "blue",
  Contacted: "amber",
  Qualified: "green",
  Lost: "neutral",
};

/**
 * A contacts desk built only from components: KPIs, a searchable, sortable,
 * filterable, paged table with columns to show and hide, a ⋯ menu per row,
 * rows picked several at a time with a floating bar (mark contacted, ask
 * the agent to draft follow-ups, delete), a detail page and an add form.
 */
export const contactsDeskApp = {
  kind: "spec",
  name: "Contacts Desk",
  description: "Every lead in one place: follow up, qualify, clean up.",
  icon: "users",
  accent: "teal",
  collections: {
    contacts: { label: "Contacts", fields: contactFields },
    drafts: {
      label: "Follow-up drafts",
      fields: [
        { key: "contact", label: "Contact", type: "text", required: true },
        { key: "message", label: "Message", type: "text", required: true },
      ],
    },
  },
  state: { picked_contact: "" },
  sources: {
    contacts: {
      kind: "records",
      collection: "contacts",
      sort: { field: "_created", dir: "desc" },
    },
    fresh: {
      kind: "records",
      collection: "contacts",
      where: [{ field: "status", op: "eq", value: "New" }],
    },
    qualified: {
      kind: "records",
      collection: "contacts",
      where: [{ field: "status", op: "eq", value: "Qualified" }],
    },
    picked: {
      kind: "records",
      collection: "contacts",
      where: [
        {
          field: "_id",
          op: "eq",
          value: { expr: "state", key: "picked_contact" },
        },
      ],
    },
    drafts: { kind: "records", collection: "drafts" },
  },
  actions: {
    draft_follow_ups: {
      kind: "ask_agent",
      prompt:
        "Draft a short, friendly follow-up message for each of these contacts, in the language they wrote to us in.",
      records: "selected",
      output_collection: "drafts",
      done_message: "Drafting follow-ups",
    },
  },
  nav: "tabs",
  pages: [
    { id: "desk", title: "Desk", icon: "users", children: ["kpis", "table"] },
    {
      id: "add",
      title: "Add a contact",
      icon: "plus",
      children: ["new_contact"],
    },
    {
      id: "contact",
      title: "Contact",
      icon: "user",
      children: ["details", "back"],
    },
    {
      id: "follow_ups",
      title: "Follow-ups",
      icon: "message",
      children: ["drafts_list"],
    },
  ],
  components: {
    kpis: {
      type: "grid",
      columns: 4,
      children: ["k_all", "k_new", "k_qualified", "k_pipeline"],
    },
    k_all: {
      type: "stat",
      label: "Contacts",
      value: { expr: "count", source: "contacts" },
      icon: "users",
    },
    k_new: {
      type: "stat",
      label: "New",
      value: { expr: "count", source: "fresh" },
      icon: "sparkles",
      tone: "blue",
    },
    k_qualified: {
      type: "stat",
      label: "Qualified",
      value: { expr: "count", source: "qualified" },
      icon: "target",
      tone: "green",
    },
    k_pipeline: {
      type: "stat",
      label: "Pipeline",
      value: { expr: "sum", source: "contacts", field: "deal" },
      icon: "money",
    },
    table: {
      type: "table",
      source: "contacts",
      title: "Contacts",
      search: "Search name, email, company…",
      filters: ["status", "source"],
      sort: { field: "name", dir: "asc" },
      page_size: 10,
      column_picker: true,
      totals: true,
      columns: [
        { field: "name" },
        { field: "email" },
        { field: "phone", hidden: true },
        { field: "company" },
        { field: "status", tones: contactStatusTones },
        { field: "source", hidden: true },
        { field: "deal" },
        { field: "next_call", format: "relative_date" },
      ],
      on_row_click: [
        {
          kind: "set_state",
          key: "picked_contact",
          value: { expr: "row", field: "_id" },
        },
        { kind: "navigate", page: "contact" },
      ],
      row_actions: [
        {
          label: "Open",
          icon: "user",
          action: [
            {
              kind: "set_state",
              key: "picked_contact",
              value: { expr: "row", field: "_id" },
            },
            { kind: "navigate", page: "contact" },
          ],
        },
        {
          label: "Mark contacted",
          icon: "check",
          action: {
            kind: "update_record",
            collection: "contacts",
            values: { status: "Contacted" },
          },
        },
        {
          label: "Mark qualified",
          icon: "target",
          action: {
            kind: "update_record",
            collection: "contacts",
            values: { status: "Qualified" },
          },
        },
        {
          label: "Delete",
          destructive: true,
          action: {
            kind: "delete_record",
            collection: "contacts",
            confirm: "Delete this contact?",
          },
        },
      ],
      bulk_actions: [
        {
          label: "Mark contacted",
          icon: "check",
          action: {
            kind: "update_record",
            collection: "contacts",
            values: { status: "Contacted" },
          },
        },
        {
          label: "Draft follow-ups",
          icon: "sparkles",
          action: "draft_follow_ups",
        },
        {
          label: "Delete",
          destructive: true,
          action: {
            kind: "delete_record",
            collection: "contacts",
            confirm: "Delete the selected contacts?",
          },
        },
      ],
    },
    new_contact: {
      type: "form",
      collection: "contacts",
      title: "New contact",
      submit_label: "Add contact",
      defaults: { status: "New" },
      after_submit: { kind: "navigate", page: "desk" },
    },
    details: {
      type: "key_value",
      items: [
        {
          label: "Name",
          value: { expr: "first", source: "picked", field: "name" },
        },
        {
          label: "Email",
          value: { expr: "first", source: "picked", field: "email" },
        },
        {
          label: "Phone",
          value: { expr: "first", source: "picked", field: "phone" },
        },
        {
          label: "Company",
          value: { expr: "first", source: "picked", field: "company" },
        },
        {
          label: "Status",
          value: { expr: "first", source: "picked", field: "status" },
        },
        {
          label: "Deal size",
          value: { expr: "first", source: "picked", field: "deal" },
          format: "money",
        },
      ],
    },
    back: {
      type: "button",
      label: "Back to the desk",
      variant: "secondary",
      action: { kind: "navigate", page: "desk" },
    },
    drafts_list: {
      type: "list",
      source: "drafts",
      title: "contact",
      subtitle: "message",
      icon: "message",
      empty_text: "Pick contacts on the desk and choose Draft follow-ups.",
      item_actions: [
        {
          label: "Remove",
          destructive: true,
          action: { kind: "delete_record", collection: "drafts" },
        },
      ],
    },
  },
};

/** Contacts for the desk, one of each status, several sources. */
export const sampleContacts = (today: string) => {
  const day = (offset: number) => {
    const date = new Date(`${today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  };
  return [
    {
      name: "Layla Haddad",
      email: "layla@sahra.sa",
      phone: "+966 55 123 4567",
      company: "Sahra Studio",
      status: "New",
      source: "Website",
      deal: 18_000,
      next_call: day(1),
    },
    {
      name: "Karim Mansour",
      email: "karim@nakhla.co",
      phone: "+966 50 222 1100",
      company: "Nakhla Coffee",
      status: "Contacted",
      source: "Referral",
      deal: 42_500,
      next_call: day(3),
    },
    {
      name: "Amélie Durand",
      email: "amelie@lumiere.fr",
      phone: "+33 6 12 34 56 78",
      company: "Lumière",
      status: "Qualified",
      source: "Event",
      deal: 95_000,
      next_call: day(7),
    },
    {
      name: "Omar Fayez",
      email: "omar@fayez.dev",
      phone: "+966 54 777 8800",
      company: "Fayez Dev",
      status: "New",
      source: "Instagram",
      deal: 7500,
      next_call: day(0),
    },
    {
      name: "Sara Nasser",
      email: "sara@qamar.sa",
      phone: "+966 56 404 2020",
      company: "Qamar Events",
      status: "Lost",
      source: "Website",
      deal: 12_000,
      next_call: day(-4),
    },
    {
      name: "Hugo Martin",
      email: "hugo@atelier.fr",
      phone: "+33 7 88 11 22 33",
      company: "Atelier Martin",
      status: "Contacted",
      source: "Event",
      deal: 30_000,
      next_call: day(2),
    },
  ];
};
