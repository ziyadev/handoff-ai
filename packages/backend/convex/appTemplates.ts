import type { SpecApp } from "./appModel";

// App templates: good starting apps for common businesses (a gym's members,
// a shop's orders and stock, a simple CRM, bookings). Each is a normal spec
// app definition, checked by checkApp like any other (tests/apps.test.ts),
// with its collections empty: no sample records. People pick one under
// Apps ("Start from a template", apps.createFromTemplate); agents find them
// with list_app_templates and start from one with create_app's `template`.
// Kept free of server imports: the web app shows the gallery from it.

export interface AppTemplate {
  /** The definition, created as is (an agent then adapts it). */
  app: SpecApp;
  /** Who it's for, in a few words (the gallery and list_app_templates). */
  forWho: string;
  id: string;
}

// ---- Gym members ---------------------------------------------------------------------

const renewalStatus = {
  cases: [
    {
      when: [
        {
          field: "renews",
          op: "lt" as const,
          value: { expr: "today" as const },
        },
      ],
      value: "Expired",
    },
    {
      when: [
        {
          field: "renews",
          op: "lte" as const,
          value: { expr: "today" as const, days: 7 },
        },
      ],
      value: "Due soon",
    },
  ],
  else: "Active",
};
const renewalTones = {
  Active: "green",
  "Due soon": "amber",
  Expired: "red",
} as const;

const gym: SpecApp = {
  kind: "spec",
  name: "Gym members",
  description: "Members, their plans, check-ins and who's due to renew.",
  icon: "dumbbell",
  accent: "orange",
  collections: {
    members: {
      label: "Members",
      fields: [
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
      ],
    },
    checkins: {
      label: "Check-ins",
      fields: [
        { key: "member", label: "Member", type: "text", required: true },
        { key: "day", label: "Day", type: "date", required: true },
      ],
    },
  },
  state: { search: "" },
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
    checkins: {
      kind: "records",
      collection: "checkins",
      sort: { field: "_created", dir: "desc" },
    },
    checkins_today: {
      kind: "records",
      collection: "checkins",
      where: [{ field: "day", op: "eq", value: { expr: "today" } }],
    },
  },
  actions: {
    draft_reminders: {
      kind: "ask_agent",
      prompt:
        "Write a short, friendly renewal reminder for each member below, with their name, plan and renewal date. One message per member, ready to send.",
      records: { source: "due" },
      done_message: "Asked. The reminders will be in your chat.",
    },
  },
  pages: [
    {
      id: "members",
      title: "Members",
      icon: "users",
      children: ["stats", "member_card"],
    },
    {
      id: "checkin",
      title: "Check-ins",
      icon: "check",
      children: ["checkin_form", "checkin_table"],
    },
    {
      id: "renewals",
      title: "Renewals",
      icon: "calendar",
      children: ["renewals_head", "due_list"],
    },
    {
      id: "signup",
      title: "Sign up",
      icon: "plus",
      children: ["signup_form"],
    },
  ],
  components: {
    stats: {
      type: "grid",
      columns: 3,
      children: ["stat_members", "stat_due", "stat_today"],
    },
    stat_members: {
      type: "stat",
      label: "Members",
      value: { expr: "count", source: "all_members" },
      icon: "users",
      tone: "accent",
    },
    stat_due: {
      type: "stat",
      label: "Due this week",
      value: { expr: "count", source: "due" },
      icon: "calendar",
      tone: "amber",
    },
    stat_today: {
      type: "stat",
      label: "Check-ins today",
      value: { expr: "count", source: "checkins_today" },
      icon: "activity",
      tone: "green",
    },
    member_card: {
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
        { field: "renews", format: "date" },
        { field: "status", label: "Status", tones: renewalTones },
        { field: "paid", format: "yesno" },
      ],
      empty_text: "No members yet. Sign someone up.",
    },
    checkin_form: {
      type: "form",
      collection: "checkins",
      title: "Check someone in",
      submit_label: "Check in",
      defaults: { day: { expr: "today" } },
    },
    checkin_table: {
      type: "table",
      source: "checkins",
      title: "Check-ins",
      columns: [{ field: "member" }, { field: "day", format: "date" }],
      empty_text: "No check-ins yet.",
    },
    renewals_head: {
      type: "stack",
      direction: "horizontal",
      align: "between",
      children: ["renewals_heading", "remind_button"],
    },
    renewals_heading: {
      type: "heading",
      text: "Who's due",
      subtitle: "Renewals in the next 7 days, and anyone who lapsed.",
    },
    remind_button: {
      type: "button",
      label: "Draft reminders",
      action: "draft_reminders",
      icon: "sparkles",
      variant: "secondary",
    },
    due_list: {
      type: "list",
      source: "due",
      title: "name",
      subtitle: "plan",
      meta: "renews",
      meta_format: "relative_date",
      badge: { field: "status", tones: renewalTones },
      icon: "user",
      empty_text: "Nobody is due this week.",
    },
    signup_form: {
      type: "form",
      collection: "members",
      title: "New member",
      description: "Sign someone up. They show under Renewals a week before.",
      submit_label: "Sign up",
      defaults: { plan: "Monthly", renews: { expr: "today", days: 30 } },
      after_submit: { kind: "navigate", page: "members" },
    },
  },
};

// ---- Shop orders and stock -------------------------------------------------------------

const orderTones = {
  New: "blue",
  Paid: "violet",
  Shipped: "amber",
  Done: "green",
} as const;

const shop: SpecApp = {
  kind: "spec",
  name: "Shop orders",
  description: "Orders from taking them to delivery, and the stock you have.",
  icon: "store",
  accent: "teal",
  collections: {
    orders: {
      label: "Orders",
      fields: [
        { key: "customer", label: "Customer", type: "text", required: true },
        { key: "items", label: "Items", type: "text", required: true },
        { key: "total", label: "Total", type: "money", currency: "USD" },
        {
          key: "status",
          label: "Status",
          type: "choice",
          options: ["New", "Paid", "Shipped", "Done"],
          required: true,
        },
        { key: "day", label: "Ordered on", type: "date" },
      ],
    },
    products: {
      label: "Products",
      fields: [
        { key: "name", label: "Product", type: "text", required: true },
        { key: "sku", label: "SKU", type: "text" },
        {
          key: "price",
          label: "Price",
          type: "money",
          currency: "USD",
          measure: "rate",
        },
        { key: "stock", label: "In stock", type: "number", required: true },
      ],
    },
  },
  state: { status: "" },
  sources: {
    all_orders: { kind: "records", collection: "orders" },
    orders: {
      kind: "records",
      collection: "orders",
      where: [
        { field: "status", op: "eq", value: { expr: "state", key: "status" } },
      ],
      sort: { field: "_created", dir: "desc" },
    },
    open_orders: {
      kind: "records",
      collection: "orders",
      where: [{ field: "status", op: "neq", value: "Done" }],
    },
    products: {
      kind: "records",
      collection: "products",
      derive: {
        level: {
          cases: [
            { when: [{ field: "stock", op: "lte", value: 0 }], value: "Out" },
            { when: [{ field: "stock", op: "lte", value: 5 }], value: "Low" },
          ],
          else: "OK",
        },
      },
      sort: { field: "stock", dir: "asc" },
    },
    low_stock: {
      kind: "records",
      collection: "products",
      where: [{ field: "stock", op: "lte", value: 5 }],
    },
  },
  actions: {
    reorder: {
      kind: "ask_agent",
      prompt:
        "These products are low or out of stock. Suggest how many of each to reorder and draft a short order message I can send to my supplier.",
      records: { source: "low_stock" },
      done_message: "Asked. The suggestion will be in your chat.",
    },
  },
  pages: [
    {
      id: "orders",
      title: "Orders",
      icon: "cart",
      children: ["stats", "orders_card"],
    },
    {
      id: "new_order",
      title: "New order",
      icon: "plus",
      children: ["order_form"],
    },
    {
      id: "stock",
      title: "Stock",
      icon: "package",
      children: ["stock_head", "products_table", "product_form"],
    },
  ],
  components: {
    stats: {
      type: "grid",
      columns: 3,
      children: ["stat_open", "stat_sales", "stat_low"],
    },
    stat_open: {
      type: "stat",
      label: "Open orders",
      value: { expr: "count", source: "open_orders" },
      icon: "cart",
      tone: "accent",
    },
    stat_sales: {
      type: "stat",
      label: "Sales",
      value: { expr: "sum", source: "all_orders", field: "total" },
      format: "money",
      icon: "money",
      tone: "green",
    },
    stat_low: {
      type: "stat",
      label: "Low on stock",
      value: { expr: "count", source: "low_stock" },
      icon: "package",
      tone: "amber",
    },
    orders_card: {
      type: "card",
      title: "Orders",
      children: ["status_filter", "orders_table"],
    },
    status_filter: {
      type: "segmented",
      state: "status",
      options: [
        { label: "All", value: "" },
        { label: "New", value: "New" },
        { label: "Paid", value: "Paid" },
        { label: "Shipped", value: "Shipped" },
        { label: "Done", value: "Done" },
      ],
    },
    orders_table: {
      type: "table",
      source: "orders",
      title: "Orders",
      columns: [
        { field: "customer" },
        { field: "items" },
        { field: "total", format: "money" },
        { field: "status", tones: orderTones },
        { field: "day", label: "Ordered", format: "date" },
      ],
      totals: true,
      empty_text: "No orders here yet.",
    },
    order_form: {
      type: "form",
      collection: "orders",
      title: "New order",
      submit_label: "Save order",
      defaults: { status: "New", day: { expr: "today" } },
      after_submit: { kind: "navigate", page: "orders" },
    },
    stock_head: {
      type: "stack",
      direction: "horizontal",
      align: "between",
      children: ["stock_heading", "reorder_button"],
    },
    stock_heading: {
      type: "heading",
      text: "Stock",
      subtitle: "Lowest first. Five or fewer counts as low.",
    },
    reorder_button: {
      type: "button",
      label: "Suggest a reorder",
      action: "reorder",
      icon: "sparkles",
      variant: "secondary",
    },
    products_table: {
      type: "table",
      source: "products",
      title: "Products",
      columns: [
        { field: "name" },
        { field: "sku" },
        { field: "price", format: "money" },
        { field: "stock", format: "integer" },
        {
          field: "level",
          label: "Level",
          tones: { OK: "green", Low: "amber", Out: "red" },
        },
      ],
      empty_text: "No products yet.",
    },
    product_form: {
      type: "form",
      collection: "products",
      title: "Add a product",
      submit_label: "Add product",
    },
  },
};

// ---- Leads (a simple CRM) ---------------------------------------------------------------

const stageTones = {
  New: "blue",
  Contacted: "violet",
  Proposal: "amber",
  Won: "green",
  Lost: "neutral",
} as const;

const crm: SpecApp = {
  kind: "spec",
  name: "Leads",
  description: "People who might buy, where each one stands and who to call.",
  icon: "target",
  accent: "violet",
  collections: {
    leads: {
      label: "Leads",
      fields: [
        { key: "name", label: "Name", type: "text", required: true },
        { key: "company", label: "Company", type: "text" },
        { key: "phone", label: "Phone", type: "phone" },
        { key: "email", label: "Email", type: "text" },
        {
          key: "stage",
          label: "Stage",
          type: "choice",
          options: ["New", "Contacted", "Proposal", "Won", "Lost"],
          required: true,
        },
        { key: "value", label: "Deal value", type: "money", currency: "USD" },
        { key: "follow_up", label: "Follow up on", type: "date" },
        { key: "notes", label: "Notes", type: "text" },
      ],
    },
  },
  state: { stage: "" },
  sources: {
    leads: {
      kind: "records",
      collection: "leads",
      where: [
        { field: "stage", op: "eq", value: { expr: "state", key: "stage" } },
      ],
      sort: { field: "_created", dir: "desc" },
    },
    open_leads: {
      kind: "records",
      collection: "leads",
      where: [
        { field: "stage", op: "neq", value: "Won" },
        { field: "stage", op: "neq", value: "Lost" },
      ],
    },
    won: {
      kind: "records",
      collection: "leads",
      where: [{ field: "stage", op: "eq", value: "Won" }],
    },
    follow_ups: {
      kind: "records",
      collection: "leads",
      where: [
        { field: "follow_up", op: "lte", value: { expr: "today" } },
        { field: "stage", op: "neq", value: "Won" },
        { field: "stage", op: "neq", value: "Lost" },
      ],
      sort: { field: "follow_up", dir: "asc" },
    },
  },
  actions: {
    draft_follow_ups: {
      kind: "ask_agent",
      prompt:
        "Draft a short, friendly follow-up message for each lead below, using their name, company and notes. One message per lead.",
      records: { source: "follow_ups" },
      done_message: "Asked. The drafts will be in your chat.",
    },
  },
  pages: [
    {
      id: "pipeline",
      title: "Pipeline",
      icon: "target",
      children: ["stats", "leads_card"],
    },
    {
      id: "follow_ups",
      title: "Follow-ups",
      icon: "calendar",
      children: ["follow_head", "follow_list"],
    },
    {
      id: "add",
      title: "Add a lead",
      icon: "plus",
      children: ["lead_form"],
    },
  ],
  components: {
    stats: {
      type: "grid",
      columns: 3,
      children: ["stat_open", "stat_pipeline", "stat_won"],
    },
    stat_open: {
      type: "stat",
      label: "Open leads",
      value: { expr: "count", source: "open_leads" },
      icon: "users",
      tone: "accent",
    },
    stat_pipeline: {
      type: "stat",
      label: "In the pipeline",
      value: { expr: "sum", source: "open_leads", field: "value" },
      format: "money",
      icon: "money",
      tone: "amber",
    },
    stat_won: {
      type: "stat",
      label: "Won",
      value: { expr: "sum", source: "won", field: "value" },
      format: "money",
      icon: "award",
      tone: "green",
    },
    leads_card: {
      type: "card",
      title: "Leads",
      children: ["stage_filter", "leads_table"],
    },
    stage_filter: {
      type: "segmented",
      state: "stage",
      options: [
        { label: "All", value: "" },
        { label: "New", value: "New" },
        { label: "Contacted", value: "Contacted" },
        { label: "Proposal", value: "Proposal" },
        { label: "Won", value: "Won" },
        { label: "Lost", value: "Lost" },
      ],
    },
    leads_table: {
      type: "table",
      source: "leads",
      title: "Leads",
      columns: [
        { field: "name" },
        { field: "company" },
        { field: "stage", tones: stageTones },
        { field: "value", format: "money" },
        { field: "follow_up", label: "Follow up", format: "relative_date" },
      ],
      empty_text: "No leads here yet.",
    },
    follow_head: {
      type: "stack",
      direction: "horizontal",
      align: "between",
      children: ["follow_heading", "follow_button"],
    },
    follow_heading: {
      type: "heading",
      text: "Who to follow up with",
      subtitle: "Open leads whose follow-up day has come.",
    },
    follow_button: {
      type: "button",
      label: "Draft follow-ups",
      action: "draft_follow_ups",
      icon: "sparkles",
      variant: "secondary",
    },
    follow_list: {
      type: "list",
      source: "follow_ups",
      title: "name",
      subtitle: "company",
      meta: "follow_up",
      meta_format: "relative_date",
      badge: { field: "stage", tones: stageTones },
      icon: "user",
      empty_text: "Nobody to follow up with today.",
    },
    lead_form: {
      type: "form",
      collection: "leads",
      title: "New lead",
      submit_label: "Add lead",
      defaults: { stage: "New", follow_up: { expr: "today", days: 2 } },
      after_submit: { kind: "navigate", page: "pipeline" },
    },
  },
};

// ---- Bookings and appointments ---------------------------------------------------------

const bookingTones = {
  Booked: "blue",
  Confirmed: "green",
  Done: "neutral",
  "No-show": "red",
  Cancelled: "neutral",
} as const;

const bookings: SpecApp = {
  kind: "spec",
  name: "Bookings",
  description: "Appointments by day: who's coming, for what and when.",
  icon: "calendar",
  accent: "blue",
  collections: {
    bookings: {
      label: "Bookings",
      fields: [
        { key: "client", label: "Client", type: "text", required: true },
        { key: "phone", label: "Phone", type: "phone" },
        { key: "service", label: "Service", type: "text", required: true },
        { key: "day", label: "Day", type: "date", required: true },
        { key: "time", label: "Time", type: "text" },
        {
          key: "status",
          label: "Status",
          type: "choice",
          options: ["Booked", "Confirmed", "Done", "No-show", "Cancelled"],
          required: true,
        },
        { key: "notes", label: "Notes", type: "text" },
      ],
    },
  },
  sources: {
    upcoming: {
      kind: "records",
      collection: "bookings",
      where: [
        { field: "day", op: "gte", value: { expr: "today" } },
        { field: "status", op: "in", value: ["Booked", "Confirmed"] },
      ],
      sort: { field: "day", dir: "asc" },
    },
    today: {
      kind: "records",
      collection: "bookings",
      where: [{ field: "day", op: "eq", value: { expr: "today" } }],
      sort: { field: "time", dir: "asc" },
    },
    all: {
      kind: "records",
      collection: "bookings",
      sort: { field: "day", dir: "desc" },
    },
    no_shows: {
      kind: "records",
      collection: "bookings",
      where: [{ field: "status", op: "eq", value: "No-show" }],
    },
  },
  actions: {
    confirm_all: {
      kind: "ask_agent",
      prompt:
        "Draft a short confirmation message for each upcoming booking below, with the client's name, the service, the day and the time. One message per booking.",
      records: { source: "upcoming" },
      done_message: "Asked. The messages will be in your chat.",
    },
  },
  pages: [
    {
      id: "upcoming",
      title: "Upcoming",
      icon: "calendar",
      children: ["stats", "upcoming_head", "upcoming_list"],
    },
    {
      id: "all",
      title: "All bookings",
      icon: "checklist",
      children: ["all_table"],
    },
    {
      id: "new",
      title: "New booking",
      icon: "plus",
      children: ["booking_form"],
    },
  ],
  components: {
    stats: {
      type: "grid",
      columns: 3,
      children: ["stat_today", "stat_upcoming", "stat_no_shows"],
    },
    stat_today: {
      type: "stat",
      label: "Today",
      value: { expr: "count", source: "today" },
      icon: "clock",
      tone: "accent",
    },
    stat_upcoming: {
      type: "stat",
      label: "Coming up",
      value: { expr: "count", source: "upcoming" },
      icon: "calendar",
      tone: "green",
    },
    stat_no_shows: {
      type: "stat",
      label: "No-shows",
      value: { expr: "count", source: "no_shows" },
      icon: "user",
      tone: "red",
    },
    upcoming_head: {
      type: "stack",
      direction: "horizontal",
      align: "between",
      children: ["upcoming_heading", "confirm_button"],
    },
    upcoming_heading: {
      type: "heading",
      text: "Coming up",
      subtitle: "Booked and confirmed, soonest first.",
    },
    confirm_button: {
      type: "button",
      label: "Draft confirmations",
      action: "confirm_all",
      icon: "sparkles",
      variant: "secondary",
    },
    upcoming_list: {
      type: "list",
      source: "upcoming",
      title: "client",
      subtitle: "service",
      meta: "day",
      meta_format: "relative_date",
      badge: { field: "status", tones: bookingTones },
      icon: "user",
      empty_text: "Nothing booked yet.",
    },
    all_table: {
      type: "table",
      source: "all",
      title: "Bookings",
      columns: [
        { field: "client" },
        { field: "service" },
        { field: "day", format: "date" },
        { field: "time" },
        { field: "status", tones: bookingTones },
      ],
      empty_text: "No bookings yet.",
    },
    booking_form: {
      type: "form",
      collection: "bookings",
      title: "New booking",
      submit_label: "Book",
      defaults: { status: "Booked", day: { expr: "today" } },
      after_submit: { kind: "navigate", page: "upcoming" },
    },
  },
};

// ---- The list ----------------------------------------------------------------------------

export const APP_TEMPLATES: readonly AppTemplate[] = [
  { id: "gym_members", forWho: "Gyms and studios", app: gym },
  { id: "shop_orders", forWho: "Shops and online stores", app: shop },
  { id: "leads", forWho: "Sales and services", app: crm },
  { id: "bookings", forWho: "Salons, clinics and studios", app: bookings },
];

export const APP_TEMPLATE_IDS = APP_TEMPLATES.map((each) => each.id) as [
  string,
  ...string[],
];

/** A template by id (undefined: there's none). */
export const appTemplate = (id: string): AppTemplate | undefined =>
  APP_TEMPLATES.find((each) => each.id === id);

/** The templates as plain text, for list_app_templates. */
export const templatesText = (): string =>
  [
    "App templates (create_app with template: <id>, then update_app to fit the business):",
    ...APP_TEMPLATES.map((each) => {
      const collections = Object.values(each.app.collections ?? {})
        .map(
          (item) =>
            `${item.label} (${item.fields.map((field) => field.label).join(", ")})`
        )
        .join("; ");
      return `- ${each.id}: ${each.app.name}. ${each.app.description} For ${each.forWho.toLowerCase()}. Pages: ${each.app.pages.map((page) => page.title).join(", ")}. Records: ${collections}.`;
    }),
  ].join("\n");
