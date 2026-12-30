import type { SpecApp } from "./appModel";
import type { StartRecords } from "./appStartRecords";

// App templates: ready-made apps for common businesses (a gym's members
// and check-ins, a shop's orders and stock, a simple CRM, bookings,
// expenses, a team's task board). Each is plain data in create_app's own
// shape: a spec app definition and the few sample records it starts with.
// People pick one under Apps (apps.createFromTemplate), which makes it
// through the same create path as create_app, its records marked as
// samples they can clear; tests/app-templates.test.ts checks every one
// against create_app's schema, checkApp and the records' fields. Agents
// list them with list_app_templates and start from one with create_app's
// `template` (the definition only: an agent fills in real records).
// Kept free of server imports: the web app shows the gallery from it.

export interface AppTemplate {
  /** The definition, created as is (an agent then adapts it). */
  app: SpecApp;
  /** Who it's for, in a few words (the gallery and list_app_templates). */
  forWho: string;
  id: string;
  /** Sample records by collection, so the app shows how it works at once. */
  records: StartRecords;
}

/** A template as the create_app call that makes it (app and records). */
export const templateCreateInput = (
  template: AppTemplate
): { app: SpecApp; records: StartRecords } => ({
  app: template.app,
  records: template.records,
});

const day = (days: number) => ({ expr: "today" as const, days });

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

// ---- Expenses -----------------------------------------------------------------------------

const expenses: SpecApp = {
  kind: "spec",
  name: "Expenses",
  description: "What the business spends, by category, and receipts to find.",
  icon: "wallet",
  accent: "green",
  collections: {
    expenses: {
      label: "Expenses",
      fields: [
        { key: "day", label: "Date", type: "date", required: true },
        { key: "item", label: "What for", type: "text", required: true },
        {
          key: "category",
          label: "Category",
          type: "choice",
          options: [
            "Rent",
            "Supplies",
            "Salaries",
            "Marketing",
            "Utilities",
            "Other",
          ],
          required: true,
        },
        {
          key: "amount",
          label: "Amount",
          type: "money",
          currency: "USD",
          required: true,
        },
        {
          key: "paid_with",
          label: "Paid with",
          type: "choice",
          options: ["Card", "Cash", "Bank transfer"],
        },
        { key: "receipt", label: "Receipt kept", type: "yesno" },
      ],
    },
  },
  state: { category: "" },
  sources: {
    recent: {
      kind: "records",
      collection: "expenses",
      where: [{ field: "day", op: "gte", value: { expr: "today", days: -30 } }],
    },
    expenses: {
      kind: "records",
      collection: "expenses",
      where: [
        {
          field: "category",
          op: "eq",
          value: { expr: "state", key: "category" },
        },
      ],
      sort: { field: "day", dir: "desc" },
    },
    by_category: {
      kind: "records",
      collection: "expenses",
      where: [{ field: "day", op: "gte", value: { expr: "today", days: -30 } }],
      group: {
        by: "category",
        values: { spent: { agg: "sum", field: "amount" } },
      },
    },
    no_receipt: {
      kind: "records",
      collection: "expenses",
      where: [{ field: "receipt", op: "neq", value: true }],
    },
  },
  pages: [
    {
      id: "overview",
      title: "Overview",
      icon: "pie-chart",
      children: ["stats", "category_chart", "expenses_card"],
    },
    {
      id: "add",
      title: "Add an expense",
      icon: "plus",
      children: ["expense_form"],
    },
  ],
  components: {
    stats: {
      type: "grid",
      columns: 3,
      children: ["stat_spent", "stat_count", "stat_receipts"],
    },
    stat_spent: {
      type: "stat",
      label: "Spent, last 30 days",
      value: { expr: "sum", source: "recent", field: "amount" },
      format: "money",
      icon: "money",
      tone: "accent",
    },
    stat_count: {
      type: "stat",
      label: "Expenses, last 30 days",
      value: { expr: "count", source: "recent" },
      icon: "invoice",
      tone: "blue",
    },
    stat_receipts: {
      type: "stat",
      label: "Missing a receipt",
      value: { expr: "count", source: "no_receipt" },
      icon: "note",
      tone: "amber",
    },
    category_chart: {
      type: "chart",
      source: "by_category",
      chart: "bar",
      x: "category",
      y: ["spent"],
      title: "By category, last 30 days",
      format: "money",
      height: "sm",
    },
    expenses_card: {
      type: "card",
      title: "All expenses",
      children: ["category_filter", "expenses_table"],
    },
    category_filter: {
      type: "select",
      state: "category",
      label: "Category",
      options: [
        { label: "All categories", value: "" },
        { label: "Rent", value: "Rent" },
        { label: "Supplies", value: "Supplies" },
        { label: "Salaries", value: "Salaries" },
        { label: "Marketing", value: "Marketing" },
        { label: "Utilities", value: "Utilities" },
        { label: "Other", value: "Other" },
      ],
    },
    expenses_table: {
      type: "table",
      source: "expenses",
      title: "Expenses",
      columns: [
        { field: "day", format: "date" },
        { field: "item" },
        { field: "category" },
        { field: "amount", format: "money" },
        { field: "paid_with" },
        { field: "receipt", format: "yesno" },
      ],
      totals: true,
      empty_text: "No expenses here yet.",
    },
    expense_form: {
      type: "form",
      collection: "expenses",
      title: "New expense",
      submit_label: "Add expense",
      defaults: { day: { expr: "today" }, paid_with: "Card" },
      after_submit: { kind: "navigate", page: "overview" },
    },
  },
};

// ---- Team tasks (a board) -------------------------------------------------------------------

const tasks: SpecApp = {
  kind: "spec",
  name: "Team tasks",
  description: "Who's doing what, on a board you drag from to-do to done.",
  icon: "tasks",
  accent: "blue",
  collections: {
    tasks: {
      label: "Tasks",
      fields: [
        { key: "title", label: "Task", type: "text", required: true },
        { key: "owner", label: "Owner", type: "text" },
        {
          key: "status",
          label: "Status",
          type: "choice",
          options: ["To do", "Doing", "Waiting", "Done"],
          required: true,
        },
        {
          key: "priority",
          label: "Priority",
          type: "choice",
          options: ["Low", "Normal", "High"],
        },
        { key: "due", label: "Due", type: "date" },
      ],
    },
  },
  sources: {
    tasks: {
      kind: "records",
      collection: "tasks",
      sort: { field: "due", dir: "asc" },
    },
    open: {
      kind: "records",
      collection: "tasks",
      where: [{ field: "status", op: "neq", value: "Done" }],
    },
    overdue: {
      kind: "records",
      collection: "tasks",
      where: [
        { field: "due", op: "lt", value: { expr: "today" } },
        { field: "status", op: "neq", value: "Done" },
      ],
    },
    done: {
      kind: "records",
      collection: "tasks",
      where: [{ field: "status", op: "eq", value: "Done" }],
    },
  },
  pages: [
    {
      id: "board",
      title: "Board",
      icon: "tasks",
      children: ["stats", "task_board"],
    },
    {
      id: "add",
      title: "Add a task",
      icon: "plus",
      children: ["task_form"],
    },
  ],
  components: {
    stats: {
      type: "grid",
      columns: 3,
      children: ["stat_open", "stat_overdue", "stat_done"],
    },
    stat_open: {
      type: "stat",
      label: "Open",
      value: { expr: "count", source: "open" },
      icon: "checklist",
      tone: "accent",
    },
    stat_overdue: {
      type: "stat",
      label: "Overdue",
      value: { expr: "count", source: "overdue" },
      icon: "clock",
      tone: "red",
    },
    stat_done: {
      type: "stat",
      label: "Done",
      value: { expr: "count", source: "done" },
      icon: "check",
      tone: "green",
    },
    task_board: {
      type: "board",
      source: "tasks",
      group_by: "status",
      tones: {
        "To do": "neutral",
        Doing: "amber",
        Waiting: "violet",
        Done: "green",
      },
      title: "title",
      subtitle: "owner",
      meta: "due",
      meta_format: "relative_date",
      badge: "priority",
      movable: true,
    },
    task_form: {
      type: "form",
      collection: "tasks",
      title: "New task",
      submit_label: "Add task",
      defaults: { status: "To do", priority: "Normal" },
      after_submit: { kind: "navigate", page: "board" },
    },
  },
};

// ---- Sample records ------------------------------------------------------------------------
// A few made-up rows per template, dated from the day it's picked.

const gymRecords: StartRecords = {
  members: [
    {
      name: "Omar Haddad",
      phone: "+1 555 0142",
      plan: "Monthly",
      renews: day(3),
      paid: true,
    },
    {
      name: "Lena Brooks",
      phone: "+1 555 0178",
      plan: "Yearly",
      renews: day(212),
      paid: true,
    },
    {
      name: "Sam Patel",
      phone: "+1 555 0110",
      plan: "Quarterly",
      renews: day(-2),
      paid: false,
    },
    {
      name: "Mia Chen",
      phone: "+1 555 0199",
      plan: "Monthly",
      renews: day(24),
      paid: true,
    },
  ],
  checkins: [
    { member: "Omar Haddad", day: day(0) },
    { member: "Mia Chen", day: day(0) },
    { member: "Lena Brooks", day: day(-1) },
  ],
};

const shopRecords: StartRecords = {
  orders: [
    {
      customer: "Nora Ali",
      items: "2 × Linen tote",
      total: 64,
      status: "New",
      day: day(0),
    },
    {
      customer: "Jack Rivera",
      items: "Ceramic mug set",
      total: 38,
      status: "Paid",
      day: day(-1),
    },
    {
      customer: "Aisha Khan",
      items: "Candle, Notebook",
      total: 41.5,
      status: "Shipped",
      day: day(-3),
    },
    {
      customer: "Tom Becker",
      items: "3 × Notebook",
      total: 27,
      status: "Done",
      day: day(-6),
    },
  ],
  products: [
    { name: "Linen tote", sku: "TOTE-01", price: 32, stock: 14 },
    { name: "Ceramic mug set", sku: "MUG-04", price: 38, stock: 3 },
    { name: "Soy candle", sku: "CAN-02", price: 18.5, stock: 0 },
    { name: "Notebook", sku: "NB-10", price: 9, stock: 40 },
  ],
};

const leadRecords: StartRecords = {
  leads: [
    {
      name: "Priya Shah",
      company: "Brightside Dental",
      email: "priya@example.com",
      stage: "Proposal",
      value: 4800,
      follow_up: day(0),
      notes: "Wants a quote for two clinics.",
    },
    {
      name: "Daniel Okafor",
      company: "Okafor Logistics",
      phone: "+1 555 0123",
      stage: "Contacted",
      value: 2500,
      follow_up: day(-1),
      notes: "Call back after their board meeting.",
    },
    {
      name: "Emma Novak",
      company: "Novak Bakery",
      stage: "New",
      value: 900,
      follow_up: day(2),
    },
    {
      name: "Luis Romero",
      company: "Romero & Sons",
      stage: "Won",
      value: 6200,
      notes: "Signed for a year.",
    },
  ],
};

const bookingRecords: StartRecords = {
  bookings: [
    {
      client: "Hana Mori",
      phone: "+1 555 0151",
      service: "Haircut",
      day: day(0),
      time: "10:30",
      status: "Confirmed",
    },
    {
      client: "Ben Carter",
      service: "Colour",
      day: day(0),
      time: "14:00",
      status: "Booked",
    },
    {
      client: "Zara Ahmed",
      service: "Consultation",
      day: day(1),
      time: "09:00",
      status: "Booked",
      notes: "First visit.",
    },
    {
      client: "Leo Russo",
      service: "Haircut",
      day: day(-2),
      time: "16:30",
      status: "No-show",
    },
  ],
};

const expenseRecords: StartRecords = {
  expenses: [
    {
      day: day(-1),
      item: "Shop rent",
      category: "Rent",
      amount: 1800,
      paid_with: "Bank transfer",
      receipt: true,
    },
    {
      day: day(-3),
      item: "Printer paper and ink",
      category: "Supplies",
      amount: 86.4,
      paid_with: "Card",
      receipt: true,
    },
    {
      day: day(-6),
      item: "Local newspaper ad",
      category: "Marketing",
      amount: 240,
      paid_with: "Card",
      receipt: false,
    },
    {
      day: day(-9),
      item: "Electricity",
      category: "Utilities",
      amount: 312.75,
      paid_with: "Bank transfer",
      receipt: true,
    },
    {
      day: day(-12),
      item: "Cleaning supplies",
      category: "Supplies",
      amount: 42,
      paid_with: "Cash",
      receipt: false,
    },
  ],
};

const taskRecords: StartRecords = {
  tasks: [
    {
      title: "Order new stock",
      owner: "Ali",
      status: "To do",
      priority: "High",
      due: day(1),
    },
    {
      title: "Update opening hours online",
      owner: "Sara",
      status: "Doing",
      priority: "Normal",
      due: day(0),
    },
    {
      title: "Quote from the plumber",
      owner: "Ali",
      status: "Waiting",
      priority: "Normal",
      due: day(-1),
    },
    {
      title: "Plan the spring sale",
      owner: "Maya",
      status: "To do",
      priority: "Low",
      due: day(10),
    },
    {
      title: "Pay the electricity bill",
      owner: "Sara",
      status: "Done",
      priority: "High",
      due: day(-3),
    },
  ],
};

// ---- The list ----------------------------------------------------------------------------

export const APP_TEMPLATES: readonly AppTemplate[] = [
  {
    id: "gym_members",
    forWho: "Gyms and studios",
    app: gym,
    records: gymRecords,
  },
  {
    id: "shop_orders",
    forWho: "Shops and online stores",
    app: shop,
    records: shopRecords,
  },
  { id: "leads", forWho: "Sales and services", app: crm, records: leadRecords },
  {
    id: "bookings",
    forWho: "Salons, clinics and studios",
    app: bookings,
    records: bookingRecords,
  },
  {
    id: "expenses",
    forWho: "Any business",
    app: expenses,
    records: expenseRecords,
  },
  {
    id: "team_tasks",
    forWho: "Teams and offices",
    app: tasks,
    records: taskRecords,
  },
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
