// Apps on live integration data (appModel `integration` sources with an
// `operation`), shared by the backend and web tests and the desktop e2e
// (apps/desktop/e2e/apps-integrations.ts): a Stripe revenue dashboard that
// reads customers and payments straight from Stripe's MCP server, and what
// that server answers (Stripe's list shape: { object: "list", data: [...] }).

export const stripeApp = {
  kind: "spec",
  name: "Stripe Revenue",
  description: "Customers and payments, live from Stripe.",
  icon: "money",
  accent: "violet",
  sources: {
    customers: {
      kind: "integration",
      integration: "stripe",
      operation: "list_customers",
      params: { limit: 20 },
      rows: "data",
      fields: [
        { key: "name", label: "Customer" },
        { key: "email", label: "Email" },
        { key: "created", label: "Since", type: "date" },
      ],
      sort: { field: "created", dir: "desc" },
      refresh_seconds: 60,
    },
    payments: {
      kind: "integration",
      integration: "stripe",
      operation: "list_payment_intents",
      params: { limit: 50 },
      fields: [
        {
          key: "amount",
          label: "Amount",
          type: "money",
          scale: 0.01,
          currency: "USD",
        },
        { key: "status", label: "Status" },
        { key: "customer", path: "customer.name", label: "Customer" },
        { key: "created", label: "Date", type: "date" },
      ],
      where: [{ field: "status", op: "eq", value: "succeeded" }],
      sort: { field: "created", dir: "asc" },
    },
  },
  actions: {
    refresh_customers: { kind: "refresh", source: "customers" },
    refresh_payments: { kind: "refresh", source: "payments" },
    chase_failed: {
      kind: "ask_agent",
      prompt:
        "Look up the failed Stripe payments and draft a friendly retry email for each customer.",
      done_message: "Asked. The drafts will come to the chat.",
    },
  },
  pages: [
    {
      id: "overview",
      title: "Overview",
      children: ["top", "stats", "payments_card", "customers_table"],
    },
  ],
  components: {
    top: {
      type: "stack",
      direction: "horizontal",
      align: "between",
      children: ["heading", "buttons"],
    },
    heading: {
      type: "heading",
      text: "Revenue",
      subtitle: "Read from Stripe each time you open it.",
    },
    buttons: {
      type: "stack",
      direction: "horizontal",
      children: ["refresh_button", "chase_button"],
    },
    refresh_button: {
      type: "button",
      label: "Refresh",
      action: ["refresh_customers", "refresh_payments"],
      variant: "secondary",
    },
    chase_button: {
      type: "button",
      label: "Chase failed payments",
      action: "chase_failed",
      icon: "sparkles",
    },
    stats: {
      type: "grid",
      columns: 3,
      children: ["stat_customers", "stat_revenue", "stat_payments"],
    },
    stat_customers: {
      type: "stat",
      label: "Customers",
      value: { expr: "count", source: "customers" },
      icon: "users",
    },
    stat_revenue: {
      type: "stat",
      label: "Revenue",
      value: { expr: "sum", source: "payments", field: "amount" },
      format: "money",
      icon: "money",
      tone: "green",
    },
    stat_payments: {
      type: "stat",
      label: "Payments",
      value: { expr: "count", source: "payments" },
      icon: "invoice",
      tone: "violet",
    },
    payments_card: {
      type: "card",
      title: "Payments",
      children: ["payments_chart"],
    },
    payments_chart: {
      type: "chart",
      source: "payments",
      chart: "bar",
      x: "customer",
      y: ["amount"],
      format: "money",
    },
    customers_table: {
      type: "table",
      source: "customers",
      title: "Customers",
      columns: [{ field: "name" }, { field: "email" }, { field: "created" }],
      empty_text: "No customers in Stripe yet.",
    },
  },
};

const DAY_S = 86_400;
/** 2026-12-01T00:00:00Z in unix seconds (Stripe's `created`). */
const START_S = 1_796_083_200;

export interface FakeCustomer {
  email: string;
  id: string;
  name: string;
}

export const stripeCustomers: FakeCustomer[] = [
  { id: "cus_1", name: "Maya Haddad", email: "maya@bakery.example" },
  { id: "cus_2", name: "Omar Saleh", email: "omar@studio.example" },
  { id: "cus_3", name: "Lina Karim", email: "lina@clinic.example" },
];

/** list_customers: Stripe's list object. */
export const customersAnswer = (customers: readonly FakeCustomer[]) => ({
  object: "list",
  has_more: false,
  data: customers.map((customer, index) => ({
    object: "customer",
    ...customer,
    created: START_S + index * DAY_S,
  })),
});

/** list_payment_intents: amounts in cents, the customer expanded. */
export const paymentsAnswer = (customers: readonly FakeCustomer[]) => ({
  object: "list",
  has_more: false,
  data: customers.flatMap((customer, index) => [
    {
      id: `pi_${index}_a`,
      amount: 12_000 + index * 4500,
      status: "succeeded",
      created: START_S + index * DAY_S,
      customer: { id: customer.id, name: customer.name },
    },
    {
      id: `pi_${index}_b`,
      amount: 3000,
      status: index === 1 ? "requires_payment_method" : "succeeded",
      created: START_S + (index + 3) * DAY_S,
      customer: { id: customer.id, name: customer.name },
    },
  ]),
});

/** The tools the fake Stripe server lists (with Stripe's annotations). */
export const stripeTools = [
  { name: "list_customers", readOnly: true },
  { name: "list_payment_intents", readOnly: true },
  { name: "retrieve_balance", readOnly: true },
  { name: "create_customer", readOnly: false },
  { name: "create_refund", readOnly: false },
];
