// Three multi-page business apps on the kit: nested pages in a sidebar with
// sections, detail pages reached from a row (the record kept in the link),
// breadcrumbs and back, related rows (lookups and rollups), tabs inside a
// page, a split view, a side sheet for quick edits, a board and a weekly
// timetable. Shared by the unit tests and the desktop end-to-end run.

const DAY_MS = 86_400_000;
const daysFrom = (today: string, days: number): string =>
  new Date(new Date(`${today}T00:00:00Z`).getTime() + days * DAY_MS)
    .toISOString()
    .slice(0, 10);

const state = (key: string) => ({ expr: "state", key }) as const;
const row = (field: string) => ({ expr: "row", field }) as const;
const first = (source: string, field: string) =>
  ({ expr: "first", source, field }) as const;
const open = (page: string, key: string) => ({
  kind: "navigate",
  page,
  set: { [key]: row("_id") },
});

// ---- Shop ERP -----------------------------------------------------------------------------

const ORDER_STATUSES = [
  "New",
  "Paid",
  "Packed",
  "Shipped",
  "Delivered",
  "Cancelled",
];
const ORDER_TONES = {
  New: "blue",
  Paid: "teal",
  Packed: "amber",
  Shipped: "violet",
  Delivered: "green",
  Cancelled: "red",
} as const;

export const shopErpApp = {
  kind: "spec",
  name: "Atlas Home ERP",
  description:
    "Orders, catalog, suppliers and customers for Atlas Home, with every order's lines and every customer's history.",
  icon: "store",
  accent: "blue",
  nav: "sidebar",
  collections: {
    customers: {
      label: "Customers",
      fields: [
        { key: "code", label: "Code", type: "text", required: true },
        { key: "name", label: "Name", type: "text", required: true },
        { key: "email", label: "Email", type: "email" },
        { key: "city", label: "City", type: "text" },
        {
          key: "segment",
          label: "Segment",
          type: "choice",
          options: ["Retail", "Wholesale", "Online"],
        },
      ],
    },
    suppliers: {
      label: "Suppliers",
      fields: [
        { key: "code", label: "Code", type: "text", required: true },
        { key: "name", label: "Name", type: "text", required: true },
        { key: "country", label: "Country", type: "text" },
        { key: "email", label: "Email", type: "email" },
        { key: "lead_days", label: "Lead time (days)", type: "number" },
      ],
    },
    products: {
      label: "Products",
      fields: [
        { key: "sku", label: "SKU", type: "text", required: true },
        { key: "name", label: "Name", type: "text", required: true },
        {
          key: "category",
          label: "Category",
          type: "choice",
          options: ["Lighting", "Textiles", "Kitchen", "Furniture", "Decor"],
        },
        { key: "supplier", label: "Supplier", type: "text" },
        { key: "price", label: "Price", type: "money", currency: "USD" },
        { key: "stock", label: "Stock", type: "number" },
        { key: "reorder_at", label: "Reorder at", type: "number" },
      ],
    },
    orders: {
      label: "Orders",
      fields: [
        { key: "number", label: "Order", type: "text", required: true },
        { key: "customer", label: "Customer", type: "text", required: true },
        { key: "date", label: "Date", type: "date", required: true },
        {
          key: "status",
          label: "Status",
          type: "choice",
          options: ORDER_STATUSES,
          required: true,
        },
        {
          key: "channel",
          label: "Channel",
          type: "choice",
          options: ["Web", "Store", "Phone"],
        },
        { key: "total", label: "Total", type: "money", currency: "USD" },
      ],
    },
    lines: {
      label: "Order lines",
      fields: [
        { key: "order", label: "Order", type: "text", required: true },
        { key: "product", label: "Product", type: "text", required: true },
        { key: "qty", label: "Qty", type: "number" },
        { key: "price", label: "Unit price", type: "money", currency: "USD" },
        { key: "amount", label: "Amount", type: "money", currency: "USD" },
      ],
    },
  },
  state: {
    order_id: "",
    customer_id: "",
    supplier_id: "",
    new_status: "Shipped",
  },
  sources: {
    order_totals: {
      kind: "records",
      collection: "orders",
      where: [{ field: "status", op: "neq", value: "Cancelled" }],
      group: {
        by: "customer",
        values: {
          revenue: { agg: "sum", field: "total" },
          orders: { agg: "count" },
        },
      },
    },
    customers: {
      kind: "records",
      collection: "customers",
      join: [
        {
          source: "order_totals",
          on: "code",
          key: "customer",
          fields: { lifetime: "revenue", order_count: "orders" },
        },
      ],
      sort: { field: "lifetime", dir: "desc" },
    },
    suppliers: { kind: "records", collection: "suppliers" },
    products: {
      kind: "records",
      collection: "products",
      join: [
        {
          source: "suppliers",
          on: "supplier",
          key: "code",
          fields: { supplier_name: "name" },
        },
      ],
      derive: {
        stock_state: {
          cases: [
            {
              when: [{ field: "stock", op: "lte", value: row("reorder_at") }],
              value: "Reorder",
            },
          ],
          else: "OK",
        },
      },
    },
    orders: {
      kind: "records",
      collection: "orders",
      join: [
        {
          source: "customers",
          on: "customer",
          key: "code",
          fields: { customer_name: "name", city: "city" },
        },
      ],
      sort: { field: "date", dir: "desc" },
    },
    open_orders: {
      kind: "records",
      collection: "orders",
      where: [{ field: "status", op: "in", value: ["New", "Paid", "Packed"] }],
      join: [
        {
          source: "customers",
          on: "customer",
          key: "code",
          fields: { customer_name: "name" },
        },
      ],
      sort: { field: "date", dir: "asc" },
    },
    order: {
      kind: "records",
      collection: "orders",
      where: [{ field: "_id", op: "eq", value: state("order_id") }],
      join: [
        {
          source: "customers",
          on: "customer",
          key: "code",
          fields: { customer_name: "name", city: "city", email: "email" },
        },
      ],
    },
    order_lines: {
      kind: "records",
      collection: "lines",
      where: [{ field: "order", op: "eq", value: first("order", "number") }],
      join: [
        {
          source: "products",
          on: "product",
          key: "sku",
          fields: { product_name: "name", category: "category" },
        },
      ],
    },
    customer: {
      kind: "records",
      collection: "customers",
      where: [{ field: "_id", op: "eq", value: state("customer_id") }],
      join: [
        {
          source: "order_totals",
          on: "code",
          key: "customer",
          fields: { lifetime: "revenue", order_count: "orders" },
        },
      ],
    },
    customer_orders: {
      kind: "records",
      collection: "orders",
      where: [
        { field: "customer", op: "eq", value: first("customer", "code") },
      ],
      sort: { field: "date", dir: "desc" },
    },
    supplier: {
      kind: "records",
      collection: "suppliers",
      where: [{ field: "_id", op: "eq", value: state("supplier_id") }],
    },
    supplier_products: {
      kind: "records",
      collection: "products",
      where: [
        { field: "supplier", op: "eq", value: first("supplier", "code") },
      ],
    },
    sales_by_month: {
      kind: "records",
      collection: "orders",
      where: [{ field: "status", op: "neq", value: "Cancelled" }],
      group: {
        by: "date",
        bucket: "month",
        values: {
          revenue: { agg: "sum", field: "total" },
          orders: { agg: "count" },
        },
      },
    },
    by_status: {
      kind: "records",
      collection: "orders",
      group: { by: "status", values: { orders: { agg: "count" } } },
    },
    categories: {
      kind: "records",
      collection: "products",
      group: {
        by: "category",
        values: {
          products: { agg: "count" },
          units: { agg: "sum", field: "stock" },
          avg_price: { agg: "avg", field: "price" },
        },
      },
    },
    low_stock: {
      kind: "records",
      collection: "products",
      where: [{ field: "stock", op: "lte", value: row("reorder_at") }],
    },
    settings: {
      kind: "static",
      rows: [
        { setting: "Store", value: "Atlas Home, Casablanca" },
        { setting: "Currency", value: "USD" },
        { setting: "VAT", value: "20%" },
        { setting: "Free shipping over", value: "$150" },
      ],
    },
  },
  actions: {
    set_status: {
      kind: "update_record",
      collection: "orders",
      record: state("order_id"),
      values: { status: state("new_status") },
    },
  },
  pages: [
    {
      id: "dashboard",
      title: "Dashboard",
      icon: "dashboard",
      children: ["kpis", "dash_grid"],
    },
    {
      id: "orders",
      title: "Orders",
      icon: "cart",
      group: "Sales",
      children: ["orders_table"],
    },
    {
      id: "order",
      title: "Order",
      parent: "orders",
      hidden: true,
      param: "order_id",
      heading: first("order", "number"),
      children: ["order_head", "order_tabs"],
    },
    {
      id: "fulfilment",
      title: "To fulfil",
      parent: "orders",
      group: "Sales",
      children: ["fulfil_table"],
    },
    {
      id: "products",
      title: "Products",
      icon: "package",
      group: "Catalog",
      children: ["products_table"],
    },
    {
      id: "categories",
      title: "Categories",
      parent: "products",
      group: "Catalog",
      children: ["categories_grid"],
    },
    {
      id: "suppliers",
      title: "Suppliers",
      parent: "products",
      group: "Catalog",
      children: ["suppliers_table"],
    },
    {
      id: "supplier",
      title: "Supplier",
      parent: "suppliers",
      hidden: true,
      param: "supplier_id",
      heading: first("supplier", "name"),
      children: ["supplier_info", "supplier_products_table"],
    },
    {
      id: "customers",
      title: "Customers",
      icon: "users",
      group: "CRM",
      children: ["customers_table"],
    },
    {
      id: "customer",
      title: "Customer",
      parent: "customers",
      hidden: true,
      param: "customer_id",
      heading: first("customer", "name"),
      children: ["customer_kpis", "customer_orders_table"],
    },
    {
      id: "settings",
      title: "Settings",
      icon: "settings",
      children: ["settings_table"],
    },
  ],
  components: {
    kpis: {
      type: "grid",
      columns: 4,
      children: ["kpi_revenue", "kpi_orders", "kpi_open", "kpi_low"],
    },
    kpi_revenue: {
      type: "stat",
      label: "Revenue",
      value: { expr: "sum", source: "sales_by_month", field: "revenue" },
      format: "money",
      currency: "USD",
      icon: "money",
    },
    kpi_orders: {
      type: "stat",
      label: "Orders",
      value: { expr: "count", source: "orders" },
      icon: "cart",
    },
    kpi_open: {
      type: "stat",
      label: "To fulfil",
      value: { expr: "count", source: "open_orders" },
      icon: "truck",
      tone: "amber",
    },
    kpi_low: {
      type: "stat",
      label: "Low stock",
      value: { expr: "count", source: "low_stock" },
      icon: "package",
      tone: "red",
    },
    dash_grid: {
      type: "grid",
      columns: 3,
      spans: { sales_chart: 2, recent_orders: 3 },
      children: ["sales_chart", "status_chart", "recent_orders"],
    },
    sales_chart: {
      type: "chart",
      source: "sales_by_month",
      chart: "bar",
      x: "date",
      y: ["revenue"],
      title: "Revenue by month",
      format: "money",
      currency: "USD",
    },
    status_chart: {
      type: "chart",
      source: "by_status",
      chart: "donut",
      x: "status",
      y: ["orders"],
      title: "Orders by status",
    },
    recent_orders: {
      type: "table",
      source: "orders",
      title: "Recent orders",
      page_size: 6,
      on_row_click: open("order", "order_id"),
      columns: [
        { field: "number", label: "Order" },
        { field: "customer_name", label: "Customer", display: "avatar" },
        { field: "status", tones: ORDER_TONES },
        { field: "date" },
        { field: "total" },
      ],
    },
    orders_table: {
      type: "table",
      source: "orders",
      search: "Search orders or customers…",
      filters: ["status", "channel"],
      page_size: 12,
      column_picker: true,
      totals: true,
      on_row_click: open("order", "order_id"),
      row_actions: [
        { label: "Open", action: open("order", "order_id") },
        {
          label: "Mark shipped",
          action: {
            kind: "update_record",
            collection: "orders",
            values: { status: "Shipped" },
          },
        },
      ],
      columns: [
        { field: "number", label: "Order" },
        { field: "customer_name", label: "Customer", display: "avatar" },
        { field: "city", hidden: true },
        { field: "date" },
        { field: "channel" },
        { field: "status", tones: ORDER_TONES },
        { field: "total" },
      ],
    },
    fulfil_table: {
      type: "table",
      source: "open_orders",
      group_by: "status",
      on_row_click: open("order", "order_id"),
      selectable: true,
      bulk_actions: [
        {
          label: "Mark shipped",
          action: {
            kind: "update_record",
            collection: "orders",
            values: { status: "Shipped" },
          },
        },
      ],
      columns: [
        { field: "number", label: "Order" },
        { field: "customer_name", label: "Customer" },
        { field: "date" },
        { field: "total" },
      ],
    },
    order_head: {
      type: "grid",
      columns: 4,
      children: ["order_status", "order_total", "order_customer", "order_date"],
    },
    order_status: {
      type: "stat",
      label: "Status",
      value: first("order", "status"),
    },
    order_total: {
      type: "stat",
      label: "Total",
      value: first("order", "total"),
      format: "money",
      currency: "USD",
    },
    order_customer: {
      type: "stat",
      label: "Customer",
      value: first("order", "customer_name"),
      hint: first("order", "city"),
    },
    order_date: {
      type: "stat",
      label: "Placed",
      value: first("order", "date"),
      format: "date",
    },
    order_tabs: {
      type: "tabs",
      tabs: [
        { label: "Line items", children: ["lines_table"] },
        { label: "Fulfilment", children: ["status_form"] },
      ],
    },
    lines_table: {
      type: "table",
      source: "order_lines",
      totals: true,
      columns: [
        { field: "product_name", label: "Product" },
        { field: "product", label: "SKU" },
        { field: "category" },
        { field: "qty" },
        { field: "price" },
        { field: "amount" },
      ],
    },
    status_form: {
      type: "card",
      title: "Change status",
      description:
        "Moves this order along; the customer's history updates too.",
      children: ["status_pick", "status_save"],
    },
    status_pick: {
      type: "segmented",
      state: "new_status",
      options: ORDER_STATUSES.map((each) => ({ label: each, value: each })),
    },
    status_save: {
      type: "button",
      label: "Save status",
      action: "set_status",
      icon: "check",
    },
    products_table: {
      type: "table",
      source: "products",
      search: "Search products…",
      filters: ["category", "stock_state"],
      page_size: 12,
      columns: [
        { field: "name" },
        { field: "sku", label: "SKU" },
        { field: "category" },
        { field: "supplier_name", label: "Supplier" },
        { field: "price" },
        { field: "stock", display: "progress", max: 120 },
        {
          field: "stock_state",
          label: "Stock",
          tones: { OK: "green", Reorder: "red" },
        },
      ],
    },
    categories_grid: {
      type: "grid",
      columns: 2,
      children: ["categories_table", "categories_chart"],
    },
    categories_table: {
      type: "table",
      source: "categories",
      columns: [
        { field: "category" },
        { field: "products" },
        { field: "units", label: "Units in stock" },
        { field: "avg_price", label: "Average price", format: "money" },
      ],
    },
    categories_chart: {
      type: "chart",
      source: "categories",
      chart: "donut",
      x: "category",
      y: ["units"],
      title: "Units by category",
    },
    suppliers_table: {
      type: "table",
      source: "suppliers",
      on_row_click: open("supplier", "supplier_id"),
      columns: [
        { field: "name", display: "avatar" },
        { field: "code" },
        { field: "country" },
        { field: "email" },
        { field: "lead_days" },
      ],
    },
    supplier_info: {
      type: "card",
      children: ["supplier_kv"],
    },
    supplier_kv: {
      type: "key_value",
      items: [
        { label: "Code", value: first("supplier", "code") },
        { label: "Country", value: first("supplier", "country") },
        { label: "Email", value: first("supplier", "email") },
        { label: "Lead time (days)", value: first("supplier", "lead_days") },
        {
          label: "Products",
          value: { expr: "count", source: "supplier_products" },
        },
      ],
    },
    supplier_products_table: {
      type: "table",
      source: "supplier_products",
      title: "Their products",
      columns: [
        { field: "name" },
        { field: "sku", label: "SKU" },
        { field: "category" },
        { field: "price" },
        { field: "stock" },
      ],
    },
    customers_table: {
      type: "table",
      source: "customers",
      search: "Search customers…",
      filters: ["segment"],
      on_row_click: open("customer", "customer_id"),
      columns: [
        { field: "name", display: "avatar" },
        { field: "city" },
        { field: "segment" },
        { field: "order_count", label: "Orders" },
        { field: "lifetime", label: "Lifetime value", format: "money" },
      ],
    },
    customer_kpis: {
      type: "grid",
      columns: 4,
      children: ["cust_ltv", "cust_orders", "cust_city", "cust_segment"],
    },
    cust_ltv: {
      type: "stat",
      label: "Lifetime value",
      value: first("customer", "lifetime"),
      format: "money",
      currency: "USD",
      tone: "green",
    },
    cust_orders: {
      type: "stat",
      label: "Orders",
      value: first("customer", "order_count"),
    },
    cust_city: {
      type: "stat",
      label: "City",
      value: first("customer", "city"),
    },
    cust_segment: {
      type: "stat",
      label: "Segment",
      value: first("customer", "segment"),
    },
    customer_orders_table: {
      type: "table",
      source: "customer_orders",
      title: "Order history",
      totals: true,
      on_row_click: open("order", "order_id"),
      columns: [
        { field: "number", label: "Order" },
        { field: "date" },
        { field: "channel" },
        { field: "status", tones: ORDER_TONES },
        { field: "total" },
      ],
    },
    settings_table: {
      type: "table",
      source: "settings",
      title: "Store settings",
      columns: [{ field: "setting" }, { field: "value" }],
    },
  },
};

const FIRST_NAMES = [
  "Amina Benali",
  "Youssef Haddad",
  "Claire Dubois",
  "Omar Farouk",
  "Lina Mansour",
  "Karim Idrissi",
  "Sara Lopez",
  "Hugo Martin",
  "Nadia Rahman",
  "Tariq Aziz",
  "Emma Rossi",
  "Rania Saleh",
];
const CITIES = ["Casablanca", "Rabat", "Marrakesh", "Tangier", "Fes", "Agadir"];
const SEGMENTS = ["Retail", "Wholesale", "Online"];

export const shopRecords = (today: string) => {
  const suppliers = [
    ["S-01", "Lumen Works", "Portugal", 14],
    ["S-02", "Atlas Weavers", "Morocco", 7],
    ["S-03", "Nordic Clay", "Denmark", 21],
    ["S-04", "Oakline", "Poland", 28],
  ].map(([code, name, country, lead]) => ({
    code,
    name,
    country,
    email: `orders@${String(name).toLowerCase().replaceAll(" ", "")}.com`,
    lead_days: lead,
  }));
  const products = [
    ["P-100", "Brass pendant lamp", "Lighting", "S-01", 129, 18, 10],
    ["P-101", "Linen table lamp", "Lighting", "S-01", 89, 6, 8],
    ["P-102", "Wall sconce", "Lighting", "S-01", 74, 31, 10],
    ["P-200", "Berber wool rug", "Textiles", "S-02", 340, 9, 4],
    ["P-201", "Cotton throw", "Textiles", "S-02", 58, 64, 20],
    ["P-202", "Linen cushion", "Textiles", "S-02", 32, 110, 30],
    ["P-300", "Stoneware bowl set", "Kitchen", "S-03", 46, 42, 15],
    ["P-301", "Clay teapot", "Kitchen", "S-03", 39, 12, 15],
    ["P-400", "Oak side table", "Furniture", "S-04", 210, 7, 5],
    ["P-401", "Ash bench", "Furniture", "S-04", 280, 3, 4],
    ["P-500", "Ceramic vase", "Decor", "S-03", 54, 27, 10],
    ["P-501", "Woven basket", "Decor", "S-02", 36, 48, 12],
  ].map(([sku, name, category, supplier, price, stock, reorder]) => ({
    sku,
    name,
    category,
    supplier,
    price,
    stock,
    reorder_at: reorder,
  }));
  const customers = FIRST_NAMES.map((name, index) => ({
    code: `C-${String(101 + index)}`,
    name,
    email: `${name.split(" ")[0]?.toLowerCase()}@example.com`,
    city: CITIES[index % CITIES.length],
    segment: SEGMENTS[index % SEGMENTS.length],
  }));
  const orders: Record<string, unknown>[] = [];
  const lines: Record<string, unknown>[] = [];
  const statuses = [
    "Delivered",
    "Delivered",
    "Shipped",
    "Packed",
    "Paid",
    "New",
    "Delivered",
    "Cancelled",
  ];
  const channels = ["Web", "Store", "Phone", "Web"];
  for (let index = 0; index < 36; index += 1) {
    const number = `SO-${String(2401 + index)}`;
    const customer = customers[(index * 5) % customers.length];
    const picks = [products[index % 12], products[(index * 7 + 3) % 12]];
    let total = 0;
    for (const [at, product] of picks.entries()) {
      const qty = ((index + at) % 3) + 1;
      const amount = qty * Number(product?.price ?? 0);
      total += amount;
      lines.push({
        order: number,
        product: product?.sku,
        qty,
        price: product?.price,
        amount,
      });
    }
    orders.push({
      number,
      customer: customer?.code,
      date: daysFrom(today, -Math.floor(index * 4.2)),
      status:
        index < 6
          ? statuses[(index + 3) % 6]
          : statuses[index % statuses.length],
      channel: channels[index % channels.length],
      total,
    });
  }
  return { suppliers, products, customers, orders, lines };
};

// ---- Gym ----------------------------------------------------------------------------------

export const gymClubApp = {
  kind: "spec",
  name: "Pulse Gym",
  description:
    "Members, the weekly class timetable with rosters, coaches and billing for Pulse Gym.",
  icon: "dumbbell",
  accent: "orange",
  nav: "sidebar",
  languages: [
    { code: "en", label: "English" },
    { code: "ar", label: "العربية" },
  ],
  collections: {
    members: {
      label: "Members",
      fields: [
        { key: "code", label: "Member no.", type: "text", required: true },
        { key: "name", label: "Name", type: "text", required: true },
        { key: "phone", label: "Phone", type: "phone" },
        {
          key: "plan",
          label: "Plan",
          type: "choice",
          options: ["Monthly", "Quarterly", "Annual", "Student"],
        },
        { key: "renews", label: "Renews", type: "date" },
        {
          key: "status",
          label: "Status",
          type: "choice",
          options: ["Active", "Frozen", "Lapsed"],
        },
      ],
    },
    checkins: {
      label: "Check-ins",
      fields: [
        { key: "member", label: "Member", type: "text", required: true },
        { key: "date", label: "Date", type: "date", required: true },
        { key: "time", label: "Time", type: "text" },
      ],
    },
    payments: {
      label: "Payments",
      fields: [
        { key: "member", label: "Member", type: "text", required: true },
        { key: "date", label: "Date", type: "date", required: true },
        { key: "amount", label: "Amount", type: "money", currency: "SAR" },
        {
          key: "method",
          label: "Method",
          type: "choice",
          options: ["Card", "Cash", "Transfer"],
        },
      ],
    },
    classes: {
      label: "Classes",
      fields: [
        { key: "code", label: "Class", type: "text", required: true },
        { key: "name", label: "Name", type: "text", required: true },
        { key: "day", label: "Day", type: "text", required: true },
        { key: "time", label: "Time", type: "text" },
        { key: "coach", label: "Coach", type: "text" },
        {
          key: "kind",
          label: "Type",
          type: "choice",
          options: ["Strength", "Cardio", "Mind & body"],
        },
        { key: "capacity", label: "Capacity", type: "number" },
      ],
    },
    bookings: {
      label: "Bookings",
      fields: [
        { key: "class", label: "Class", type: "text", required: true },
        { key: "member", label: "Member", type: "text", required: true },
      ],
    },
    coaches: {
      label: "Coaches",
      fields: [
        { key: "name", label: "Name", type: "text", required: true },
        { key: "speciality", label: "Speciality", type: "text" },
        { key: "phone", label: "Phone", type: "phone" },
        { key: "rating", label: "Rating", type: "number" },
      ],
    },
  },
  state: { member_id: "", class_id: "", pay_for: "" },
  sources: {
    paid: {
      kind: "records",
      collection: "payments",
      group: {
        by: "member",
        values: { paid: { agg: "sum", field: "amount" } },
      },
    },
    visits: {
      kind: "records",
      collection: "checkins",
      group: { by: "member", values: { visits: { agg: "count" } } },
    },
    members: {
      kind: "records",
      collection: "members",
      join: [
        {
          source: "visits",
          on: "code",
          key: "member",
          fields: { visits: "visits" },
        },
        { source: "paid", on: "code", key: "member", fields: { paid: "paid" } },
      ],
      sort: { field: "name" },
    },
    member: {
      kind: "records",
      collection: "members",
      where: [{ field: "_id", op: "eq", value: state("member_id") }],
      join: [
        {
          source: "visits",
          on: "code",
          key: "member",
          fields: { visits: "visits" },
        },
        { source: "paid", on: "code", key: "member", fields: { paid: "paid" } },
      ],
    },
    member_checkins: {
      kind: "records",
      collection: "checkins",
      where: [{ field: "member", op: "eq", value: first("member", "code") }],
      sort: { field: "date", dir: "desc" },
    },
    member_payments: {
      kind: "records",
      collection: "payments",
      where: [{ field: "member", op: "eq", value: first("member", "code") }],
      sort: { field: "date", dir: "desc" },
    },
    booked: {
      kind: "records",
      collection: "bookings",
      group: { by: "class", values: { booked: { agg: "count" } } },
    },
    classes: {
      kind: "records",
      collection: "classes",
      join: [
        {
          source: "booked",
          on: "code",
          key: "class",
          fields: { booked: "booked" },
        },
      ],
      sort: { field: "time" },
    },
    class: {
      kind: "records",
      collection: "classes",
      where: [{ field: "_id", op: "eq", value: state("class_id") }],
      join: [
        {
          source: "booked",
          on: "code",
          key: "class",
          fields: { booked: "booked" },
        },
      ],
    },
    roster: {
      kind: "records",
      collection: "bookings",
      where: [{ field: "class", op: "eq", value: first("class", "code") }],
      join: [
        {
          source: "members",
          on: "member",
          key: "code",
          fields: { name: "name", plan: "plan", phone: "phone" },
        },
      ],
    },
    coaches: { kind: "records", collection: "coaches" },
    payments: {
      kind: "records",
      collection: "payments",
      join: [
        {
          source: "members",
          on: "member",
          key: "code",
          fields: { name: "name" },
        },
      ],
      sort: { field: "date", dir: "desc" },
    },
    revenue_by_month: {
      kind: "records",
      collection: "payments",
      group: {
        by: "date",
        bucket: "month",
        values: { revenue: { agg: "sum", field: "amount" } },
      },
    },
  },
  pages: [
    {
      id: "members",
      title: "Members",
      icon: "users",
      children: ["members_kpis", "members_table"],
    },
    {
      id: "member",
      title: "Member",
      parent: "members",
      hidden: true,
      param: "member_id",
      heading: first("member", "name"),
      children: ["member_kv", "member_tabs", "pay_sheet"],
    },
    {
      id: "classes",
      title: "Classes",
      icon: "calendar",
      children: ["timetable"],
    },
    {
      id: "class",
      title: "Class",
      parent: "classes",
      hidden: true,
      param: "class_id",
      heading: first("class", "name"),
      children: ["class_kv", "roster_table"],
    },
    {
      id: "class_list",
      title: "All classes",
      parent: "classes",
      children: ["classes_table"],
    },
    {
      id: "coaches",
      title: "Coaches",
      icon: "award",
      children: ["coaches_table"],
    },
    {
      id: "billing",
      title: "Billing",
      icon: "wallet",
      children: ["revenue_chart", "payments_table"],
    },
  ],
  components: {
    members_kpis: {
      type: "grid",
      columns: 3,
      children: ["k_members", "k_visits", "k_paid"],
    },
    k_members: {
      type: "stat",
      label: "Members",
      value: { expr: "count", source: "members" },
      icon: "users",
    },
    k_visits: {
      type: "stat",
      label: "Check-ins",
      value: { expr: "count", source: "member_checkins" },
      icon: "check",
    },
    k_paid: {
      type: "stat",
      label: "Collected",
      value: { expr: "sum", source: "payments", field: "amount" },
      format: "money",
      currency: "SAR",
      icon: "wallet",
      tone: "green",
    },
    members_table: {
      type: "table",
      source: "members",
      search: "Search members…",
      filters: ["plan", "status"],
      page_size: 10,
      on_row_click: open("member", "member_id"),
      columns: [
        { field: "name", display: "avatar" },
        { field: "code" },
        { field: "plan" },
        { field: "renews" },
        { field: "visits", label: "Visits" },
        {
          field: "status",
          tones: { Active: "green", Frozen: "blue", Lapsed: "red" },
        },
      ],
    },
    member_kv: {
      type: "grid",
      columns: 4,
      children: ["m_plan", "m_renews", "m_visits", "m_paid"],
    },
    m_plan: { type: "stat", label: "Plan", value: first("member", "plan") },
    m_renews: {
      type: "stat",
      label: "Renews",
      value: first("member", "renews"),
      format: "date",
    },
    m_visits: {
      type: "stat",
      label: "Visits",
      value: first("member", "visits"),
    },
    m_paid: {
      type: "stat",
      label: "Paid",
      value: first("member", "paid"),
      format: "money",
      currency: "SAR",
    },
    member_tabs: {
      type: "tabs",
      tabs: [
        { label: "Check-ins", children: ["checkins_table"] },
        {
          label: "Payments",
          children: ["pay_button", "member_payments_table"],
        },
      ],
    },
    checkins_table: {
      type: "table",
      source: "member_checkins",
      page_size: 8,
      columns: [{ field: "date" }, { field: "time" }],
    },
    pay_button: {
      type: "button",
      label: "Record a payment",
      icon: "plus",
      variant: "secondary",
      action: {
        kind: "set_state",
        key: "pay_for",
        value: first("member", "code"),
      },
    },
    member_payments_table: {
      type: "table",
      source: "member_payments",
      totals: true,
      columns: [{ field: "date" }, { field: "method" }, { field: "amount" }],
    },
    pay_sheet: {
      type: "sheet",
      state: "pay_for",
      title: "Record a payment",
      description: "Added to this member's history and to billing.",
      children: ["pay_form"],
    },
    pay_form: {
      type: "form",
      collection: "payments",
      fields: ["date", "amount", "method"],
      defaults: { member: state("pay_for"), date: { expr: "today" } },
      submit_label: "Save payment",
      after_submit: { kind: "set_state", key: "pay_for", value: "" },
    },
    timetable: {
      type: "calendar",
      source: "classes",
      date: "day",
      time: "time",
      title: "name",
      tone_by: "kind",
      tones: { Strength: "red", Cardio: "amber", "Mind & body": "teal" },
      on_item_click: open("class", "class_id"),
    },
    class_kv: {
      type: "grid",
      columns: 4,
      children: ["c_when", "c_coach", "c_booked", "c_capacity"],
    },
    c_when: {
      type: "stat",
      label: "When",
      value: first("class", "day"),
      hint: first("class", "time"),
    },
    c_coach: { type: "stat", label: "Coach", value: first("class", "coach") },
    c_booked: {
      type: "stat",
      label: "Booked",
      value: first("class", "booked"),
    },
    c_capacity: {
      type: "progress",
      label: "Full",
      value: first("class", "booked"),
      max: first("class", "capacity"),
    },
    roster_table: {
      type: "table",
      source: "roster",
      title: "Roster",
      columns: [
        { field: "name", display: "avatar" },
        { field: "member", label: "Member no." },
        { field: "plan" },
        { field: "phone" },
      ],
    },
    classes_table: {
      type: "table",
      source: "classes",
      group_by: "day",
      on_row_click: open("class", "class_id"),
      columns: [
        { field: "time" },
        { field: "name" },
        { field: "coach", display: "avatar" },
        { field: "kind" },
        { field: "booked", label: "Booked" },
        { field: "capacity" },
      ],
    },
    coaches_table: {
      type: "table",
      source: "coaches",
      columns: [
        { field: "name", display: "avatar" },
        { field: "speciality" },
        { field: "phone" },
        { field: "rating" },
      ],
    },
    revenue_chart: {
      type: "chart",
      source: "revenue_by_month",
      chart: "area",
      x: "date",
      y: ["revenue"],
      title: "Collected by month",
      format: "money",
      currency: "SAR",
    },
    payments_table: {
      type: "table",
      source: "payments",
      search: true,
      filters: ["method"],
      page_size: 10,
      totals: true,
      columns: [
        { field: "date" },
        { field: "name", label: "Member" },
        { field: "method" },
        { field: "amount" },
      ],
    },
  },
  translations: {} as Record<string, Record<string, string>>,
};

const GYM_MEMBERS = [
  ["Faisal Al-Harbi", "Annual", "Active"],
  ["Noura Al-Qahtani", "Monthly", "Active"],
  ["Khalid Al-Otaibi", "Quarterly", "Active"],
  ["Reem Al-Shehri", "Student", "Active"],
  ["Abdullah Al-Ghamdi", "Monthly", "Frozen"],
  ["Huda Al-Zahrani", "Annual", "Active"],
  ["Majed Al-Dossari", "Monthly", "Lapsed"],
  ["Sara Al-Mutairi", "Quarterly", "Active"],
  ["Turki Al-Anazi", "Monthly", "Active"],
  ["Lama Al-Subaie", "Student", "Active"],
  ["Yazeed Al-Shammari", "Annual", "Active"],
  ["Dana Al-Rashid", "Monthly", "Active"],
];
const PLAN_PRICES: Record<string, number> = {
  Monthly: 350,
  Quarterly: 900,
  Annual: 3200,
  Student: 250,
};
const GYM_CLASSES = [
  ["CL-01", "Morning HIIT", "Mon", "07:00", "Rakan", "Cardio", 16],
  ["CL-02", "Power lifting", "Mon", "18:30", "Majid", "Strength", 10],
  ["CL-03", "Yoga flow", "Tue", "08:00", "Hessa", "Mind & body", 14],
  ["CL-04", "Spin", "Tue", "19:00", "Rakan", "Cardio", 20],
  ["CL-05", "Kettlebells", "Wed", "18:00", "Majid", "Strength", 12],
  ["CL-06", "Pilates", "Thu", "09:00", "Hessa", "Mind & body", 12],
  ["CL-07", "Boxing", "Thu", "20:00", "Fahad", "Cardio", 14],
  ["CL-08", "Mobility", "Sat", "10:00", "Hessa", "Mind & body", 15],
  ["CL-09", "Strongman", "Sat", "17:00", "Majid", "Strength", 8],
  ["CL-10", "Sunday spin", "Sun", "18:00", "Rakan", "Cardio", 20],
];

export const gymRecords = (today: string) => {
  const members = GYM_MEMBERS.map(([name, plan, status], index) => ({
    code: `M-${String(1001 + index)}`,
    name,
    phone: `+9665${String(50_000_000 + index * 731_337).slice(0, 8)}`,
    plan,
    renews: daysFrom(today, ((index * 9) % 60) - 5),
    status,
  }));
  const checkins: Record<string, unknown>[] = [];
  for (const [index, member] of members.entries()) {
    const visits = member.status === "Active" ? 4 + (index % 5) : 1;
    for (let at = 0; at < visits; at += 1) {
      checkins.push({
        member: member.code,
        date: daysFrom(today, -(at * 3 + (index % 3))),
        time: `${String(6 + ((index + at) % 14)).padStart(2, "0")}:${at % 2 ? "30" : "05"}`,
      });
    }
  }
  const payments: Record<string, unknown>[] = [];
  for (const [index, member] of members.entries()) {
    for (let at = 0; at < 3; at += 1) {
      payments.push({
        member: member.code,
        date: daysFrom(today, -(at * 30 + index)),
        amount: PLAN_PRICES[member.plan ?? "Monthly"],
        method: ["Card", "Cash", "Transfer"][(index + at) % 3],
      });
    }
  }
  const classes = GYM_CLASSES.map(
    ([code, name, day, time, coach, kind, capacity]) => ({
      code,
      name,
      day,
      time,
      coach,
      kind,
      capacity,
    })
  );
  const bookings: Record<string, unknown>[] = [];
  for (const [index, item] of classes.entries()) {
    const count = Math.min(Number(item.capacity), 3 + ((index * 5) % 9));
    for (let at = 0; at < count; at += 1) {
      bookings.push({
        class: item.code,
        member: members[(index + at * 3) % members.length]?.code,
      });
    }
  }
  const coaches = [
    ["Rakan Al-Saud", "HIIT, spin", 4.8],
    ["Majid Al-Faraj", "Strength", 4.9],
    ["Hessa Al-Nasser", "Yoga, pilates", 4.7],
    ["Fahad Al-Khaldi", "Boxing", 4.6],
  ].map(([name, speciality, rating], index) => ({
    name,
    speciality,
    phone: `+96655${String(1_234_560 + index * 11)}`,
    rating,
  }));
  return { members, checkins, payments, classes, bookings, coaches };
};

const GYM_AR: Record<string, string> = {
  "Pulse Gym": "نادي بلس",
  "Members, the weekly class timetable with rosters, coaches and billing for Pulse Gym.":
    "الأعضاء وجدول الحصص الأسبوعي وقوائم الحضور والمدربون والفوترة لنادي بلس.",
  Members: "الأعضاء",
  "Member no.": "رقم العضو",
  Name: "الاسم",
  Phone: "الجوال",
  Plan: "الباقة",
  Monthly: "شهري",
  Quarterly: "ربع سنوي",
  Annual: "سنوي",
  Student: "طالب",
  Renews: "التجديد",
  Status: "الحالة",
  Active: "نشط",
  Frozen: "مجمّد",
  Lapsed: "منتهي",
  "Check-ins": "تسجيلات الحضور",
  Member: "العضو",
  Date: "التاريخ",
  Time: "الوقت",
  Payments: "المدفوعات",
  Amount: "المبلغ",
  Method: "طريقة الدفع",
  Card: "بطاقة",
  Cash: "نقدًا",
  Transfer: "تحويل",
  Classes: "الحصص",
  Class: "الحصة",
  Day: "اليوم",
  Coach: "المدرب",
  Type: "النوع",
  Strength: "قوة",
  Cardio: "كارديو",
  "Mind & body": "عقل وجسم",
  Capacity: "السعة",
  Bookings: "الحجوزات",
  Coaches: "المدربون",
  Speciality: "التخصص",
  Rating: "التقييم",
  "All classes": "كل الحصص",
  Billing: "الفوترة",
  Collected: "المحصّل",
  "Search members…": "ابحث عن عضو…",
  Visits: "الزيارات",
  Paid: "المدفوع",
  "Record a payment": "تسجيل دفعة",
  "Added to this member's history and to billing.":
    "تُضاف إلى سجل العضو وإلى الفوترة.",
  "Save payment": "حفظ الدفعة",
  When: "الموعد",
  Booked: "المحجوز",
  Full: "الامتلاء",
  Roster: "قائمة الحضور",
  "Collected by month": "المحصّل شهريًا",
};
gymClubApp.translations = { ar: GYM_AR };

// ---- Agency CRM ---------------------------------------------------------------------------

const STAGES = ["Lead", "Qualified", "Proposal", "Negotiation", "Won", "Lost"];

export const agencyCrmApp = {
  kind: "spec",
  name: "Northwind Agency CRM",
  description:
    "The deal pipeline, companies and contacts for Northwind's studio, with every deal's activity and files.",
  icon: "briefcase",
  accent: "violet",
  nav: "sidebar",
  collections: {
    companies: {
      label: "Companies",
      fields: [
        { key: "name", label: "Name", type: "text", required: true },
        { key: "industry", label: "Industry", type: "text" },
        { key: "city", label: "City", type: "text" },
        { key: "website", label: "Website", type: "text" },
        {
          key: "tier",
          label: "Tier",
          type: "choice",
          options: ["Key account", "Growth", "Small"],
        },
      ],
    },
    contacts: {
      label: "Contacts",
      fields: [
        { key: "name", label: "Name", type: "text", required: true },
        { key: "company", label: "Company", type: "text" },
        { key: "role", label: "Role", type: "text" },
        { key: "email", label: "Email", type: "email" },
        { key: "phone", label: "Phone", type: "phone" },
      ],
    },
    deals: {
      label: "Deals",
      fields: [
        { key: "title", label: "Deal", type: "text", required: true },
        { key: "company", label: "Company", type: "text", required: true },
        {
          key: "stage",
          label: "Stage",
          type: "choice",
          options: STAGES,
          required: true,
        },
        { key: "value", label: "Value", type: "money", currency: "EUR" },
        { key: "owner", label: "Owner", type: "text" },
        { key: "close", label: "Expected close", type: "date" },
      ],
    },
    activities: {
      label: "Activity",
      fields: [
        { key: "deal", label: "Deal", type: "text", required: true },
        { key: "date", label: "Date", type: "date", required: true },
        {
          key: "kind",
          label: "Type",
          type: "choice",
          options: ["Call", "Email", "Meeting", "Note"],
        },
        { key: "summary", label: "Summary", type: "text", required: true },
        { key: "by", label: "By", type: "text" },
      ],
    },
    files: {
      label: "Files",
      fields: [
        { key: "deal", label: "Deal", type: "text", required: true },
        { key: "name", label: "File", type: "text", required: true },
        { key: "kind", label: "Type", type: "text" },
        { key: "added", label: "Added", type: "date" },
      ],
    },
  },
  state: { deal_id: "", company_id: "", contact_id: "", log_for: "" },
  sources: {
    pipeline_value: {
      kind: "records",
      collection: "deals",
      where: [
        {
          field: "stage",
          op: "in",
          value: ["Lead", "Qualified", "Proposal", "Negotiation"],
        },
      ],
      group: {
        by: "company",
        values: {
          open_value: { agg: "sum", field: "value" },
          open_deals: { agg: "count" },
        },
      },
    },
    companies: {
      kind: "records",
      collection: "companies",
      join: [
        {
          source: "pipeline_value",
          on: "name",
          key: "company",
          fields: { open_value: "open_value", open_deals: "open_deals" },
        },
      ],
      sort: { field: "open_value", dir: "desc" },
    },
    deals: {
      kind: "records",
      collection: "deals",
      join: [
        {
          source: "companies",
          on: "company",
          key: "name",
          fields: { tier: "tier" },
        },
      ],
    },
    deal: {
      kind: "records",
      collection: "deals",
      where: [{ field: "_id", op: "eq", value: state("deal_id") }],
      join: [
        {
          source: "companies",
          on: "company",
          key: "name",
          fields: { tier: "tier", city: "city", website: "website" },
        },
      ],
    },
    deal_activity: {
      kind: "records",
      collection: "activities",
      where: [{ field: "deal", op: "eq", value: first("deal", "title") }],
      sort: { field: "date", dir: "desc" },
    },
    deal_contacts: {
      kind: "records",
      collection: "contacts",
      where: [{ field: "company", op: "eq", value: first("deal", "company") }],
    },
    deal_files: {
      kind: "records",
      collection: "files",
      where: [{ field: "deal", op: "eq", value: first("deal", "title") }],
    },
    company: {
      kind: "records",
      collection: "companies",
      where: [{ field: "_id", op: "eq", value: state("company_id") }],
      join: [
        {
          source: "pipeline_value",
          on: "name",
          key: "company",
          fields: { open_value: "open_value", open_deals: "open_deals" },
        },
      ],
    },
    company_deals: {
      kind: "records",
      collection: "deals",
      where: [{ field: "company", op: "eq", value: first("company", "name") }],
    },
    company_contacts: {
      kind: "records",
      collection: "contacts",
      where: [{ field: "company", op: "eq", value: first("company", "name") }],
    },
    contacts: {
      kind: "records",
      collection: "contacts",
      sort: { field: "name" },
    },
    contact: {
      kind: "records",
      collection: "contacts",
      where: [{ field: "_id", op: "eq", value: state("contact_id") }],
    },
    by_stage: {
      kind: "records",
      collection: "deals",
      group: {
        by: "stage",
        values: {
          value: { agg: "sum", field: "value" },
          deals: { agg: "count" },
        },
      },
      sort: { field: "value", dir: "desc" },
    },
    by_owner: {
      kind: "records",
      collection: "deals",
      where: [{ field: "stage", op: "eq", value: "Won" }],
      group: { by: "owner", values: { won: { agg: "sum", field: "value" } } },
    },
    won_by_month: {
      kind: "records",
      collection: "deals",
      where: [{ field: "stage", op: "eq", value: "Won" }],
      group: {
        by: "close",
        bucket: "month",
        values: { won: { agg: "sum", field: "value" } },
      },
    },
  },
  pages: [
    { id: "pipeline", title: "Pipeline", icon: "target", children: ["board"] },
    {
      id: "deal",
      title: "Deal",
      parent: "pipeline",
      hidden: true,
      param: "deal_id",
      heading: first("deal", "title"),
      children: ["deal_stats", "deal_tabs", "log_sheet"],
    },
    {
      id: "companies",
      title: "Companies",
      icon: "building",
      group: "Accounts",
      children: ["companies_table"],
    },
    {
      id: "company",
      title: "Company",
      parent: "companies",
      hidden: true,
      param: "company_id",
      heading: first("company", "name"),
      children: ["company_stats", "company_tabs"],
    },
    {
      id: "contacts",
      title: "Contacts",
      icon: "users",
      group: "Accounts",
      children: ["contacts_split"],
    },
    {
      id: "reports",
      title: "Reports",
      icon: "chart",
      children: ["report_grid"],
    },
  ],
  components: {
    board: {
      type: "board",
      source: "deals",
      group_by: "stage",
      title: "title",
      subtitle: "company",
      meta: "value",
      badge: "owner",
      total: "value",
      movable: true,
      tones: {
        Lead: "neutral",
        Qualified: "blue",
        Proposal: "violet",
        Negotiation: "amber",
        Won: "green",
        Lost: "red",
      },
      on_card_click: open("deal", "deal_id"),
    },
    deal_stats: {
      type: "grid",
      columns: 4,
      children: ["d_value", "d_stage", "d_company", "d_close"],
    },
    d_value: {
      type: "stat",
      label: "Value",
      value: first("deal", "value"),
      format: "money",
      currency: "EUR",
    },
    d_stage: { type: "stat", label: "Stage", value: first("deal", "stage") },
    d_company: {
      type: "stat",
      label: "Company",
      value: first("deal", "company"),
      hint: first("deal", "tier"),
    },
    d_close: {
      type: "stat",
      label: "Expected close",
      value: first("deal", "close"),
      format: "date",
    },
    deal_tabs: {
      type: "tabs",
      tabs: [
        { label: "Activity", children: ["log_button", "activity_list"] },
        { label: "Contacts", children: ["deal_contacts_table"] },
        { label: "Files", children: ["files_table"] },
      ],
    },
    log_button: {
      type: "button",
      label: "Log activity",
      icon: "plus",
      variant: "secondary",
      action: {
        kind: "set_state",
        key: "log_for",
        value: first("deal", "title"),
      },
    },
    activity_list: {
      type: "list",
      source: "deal_activity",
      title: "summary",
      subtitle: "by",
      meta: "date",
      meta_format: "date",
      badge: {
        field: "kind",
        tones: {
          Call: "blue",
          Email: "teal",
          Meeting: "violet",
          Note: "neutral",
        },
      },
      empty_text: "No activity yet",
    },
    log_sheet: {
      type: "sheet",
      state: "log_for",
      title: "Log activity",
      description: "A call, email, meeting or note on this deal.",
      children: ["log_form"],
    },
    log_form: {
      type: "form",
      collection: "activities",
      fields: ["kind", "summary", "date", "by"],
      defaults: { deal: state("log_for"), date: { expr: "today" } },
      submit_label: "Log it",
      after_submit: { kind: "set_state", key: "log_for", value: "" },
    },
    deal_contacts_table: {
      type: "table",
      source: "deal_contacts",
      columns: [
        { field: "name", display: "avatar" },
        { field: "role" },
        { field: "email" },
        { field: "phone" },
      ],
    },
    files_table: {
      type: "table",
      source: "deal_files",
      columns: [{ field: "name" }, { field: "kind" }, { field: "added" }],
    },
    companies_table: {
      type: "table",
      source: "companies",
      search: "Search companies…",
      filters: ["tier"],
      on_row_click: open("company", "company_id"),
      columns: [
        { field: "name", display: "avatar" },
        { field: "industry" },
        { field: "city" },
        {
          field: "tier",
          tones: { "Key account": "violet", Growth: "blue", Small: "neutral" },
        },
        { field: "open_deals", label: "Open deals" },
        { field: "open_value", label: "Open pipeline", format: "money" },
      ],
    },
    company_stats: {
      type: "grid",
      columns: 3,
      children: ["co_value", "co_deals", "co_tier"],
    },
    co_value: {
      type: "stat",
      label: "Open pipeline",
      value: first("company", "open_value"),
      format: "money",
      currency: "EUR",
    },
    co_deals: {
      type: "stat",
      label: "Open deals",
      value: first("company", "open_deals"),
    },
    co_tier: {
      type: "stat",
      label: "Tier",
      value: first("company", "tier"),
      hint: first("company", "city"),
    },
    company_tabs: {
      type: "tabs",
      tabs: [
        { label: "Deals", children: ["company_deals_table"] },
        { label: "People", children: ["company_contacts_table"] },
      ],
    },
    company_deals_table: {
      type: "table",
      source: "company_deals",
      on_row_click: open("deal", "deal_id"),
      columns: [
        { field: "title" },
        { field: "stage" },
        { field: "owner" },
        { field: "close" },
        { field: "value" },
      ],
    },
    company_contacts_table: {
      type: "table",
      source: "company_contacts",
      columns: [
        { field: "name", display: "avatar" },
        { field: "role" },
        { field: "email" },
      ],
    },
    contacts_split: {
      type: "grid",
      columns: 3,
      spans: { contacts_table: 2 },
      children: ["contacts_table", "contact_card"],
    },
    contacts_table: {
      type: "table",
      source: "contacts",
      search: true,
      on_row_click: { kind: "set_state", key: "contact_id", value: row("_id") },
      columns: [
        { field: "name", display: "avatar" },
        { field: "company" },
        { field: "role" },
      ],
    },
    contact_card: {
      type: "card",
      title: "Contact",
      icon: "user",
      children: ["contact_name", "contact_kv"],
    },
    contact_name: {
      type: "heading",
      text: first("contact", "name"),
      subtitle: first("contact", "role"),
      level: 3,
    },
    contact_kv: {
      type: "key_value",
      items: [
        { label: "Company", value: first("contact", "company") },
        { label: "Email", value: first("contact", "email") },
        { label: "Phone", value: first("contact", "phone") },
      ],
    },
    report_grid: {
      type: "grid",
      columns: 2,
      spans: { won_chart: 2 },
      children: ["won_chart", "stage_chart", "owner_table"],
    },
    won_chart: {
      type: "chart",
      source: "won_by_month",
      chart: "bar",
      x: "close",
      y: ["won"],
      title: "Won by month",
      format: "money",
      currency: "EUR",
    },
    stage_chart: {
      type: "chart",
      source: "by_stage",
      chart: "donut",
      x: "stage",
      y: ["value"],
      title: "Pipeline by stage",
      format: "money",
      currency: "EUR",
    },
    owner_table: {
      type: "table",
      source: "by_owner",
      title: "Won by owner",
      columns: [
        { field: "owner", display: "avatar" },
        { field: "won", format: "money" },
      ],
    },
  },
};

const COMPANIES = [
  ["Helios Energy", "Energy", "Lyon", "Key account"],
  ["Maison Verte", "Retail", "Paris", "Growth"],
  ["Brightpath Schools", "Education", "Bordeaux", "Growth"],
  ["Kestrel Bank", "Finance", "Paris", "Key account"],
  ["Tidewater Hotels", "Hospitality", "Nice", "Small"],
  ["Orbit Mobility", "Transport", "Lille", "Growth"],
];
const OWNERS = ["Inès", "Marc", "Sofia", "Théo"];

export const agencyRecords = (today: string) => {
  const companies = COMPANIES.map(([name, industry, city, tier]) => ({
    name,
    industry,
    city,
    tier,
    website: `https://${String(name).toLowerCase().replaceAll(" ", "")}.example`,
  }));
  const people = [
    "Julie Bernard",
    "Antoine Petit",
    "Camille Leroy",
    "Nicolas Moreau",
    "Léa Fontaine",
    "Mehdi Chaouch",
    "Pauline Garnier",
    "Hugo Lambert",
    "Chloé Girard",
    "Yanis Belkacem",
    "Manon Roux",
    "Lucas Faure",
  ];
  const roles = ["CMO", "Head of digital", "Founder", "Brand manager"];
  const contacts = people.map((name, index) => ({
    name,
    company: companies[index % companies.length]?.name,
    role: roles[index % roles.length],
    email: `${name
      .split(" ")[0]
      ?.toLowerCase()
      .normalize("NFD")
      .replaceAll(/[\u0300-\u036f]/gu, "")}@client.example`,
    phone: `+33 6 ${String(10 + index)} ${String(20 + index)} ${String(30 + index)} ${String(40 + index)}`,
  }));
  const titles = [
    "Website redesign",
    "Brand refresh",
    "App MVP",
    "Q3 campaign",
    "Content retainer",
    "Booking flow",
    "Annual report",
    "Social launch",
    "E-shop rebuild",
    "Pitch deck",
    "SEO audit",
    "Video series",
  ];
  const deals = titles.map((title, index) => ({
    title: `${title} · ${String(companies[index % companies.length]?.name).split(" ")[0]}`,
    company: companies[index % companies.length]?.name,
    stage: STAGES[index % STAGES.length],
    value: 8000 + ((index * 7919) % 52_000),
    owner: OWNERS[index % OWNERS.length],
    close: daysFrom(today, index % 6 === 4 ? -(index * 9) : index * 6 - 10),
  }));
  const kinds = ["Call", "Email", "Meeting", "Note"];
  const summaries = [
    "Kick-off call: goals and timeline agreed",
    "Sent the proposal and a budget range",
    "Workshop with their marketing team",
    "They want a phased rollout",
    "Follow-up on legal review",
  ];
  const activities = deals.flatMap((deal, index) =>
    summaries.slice(0, 2 + (index % 4)).map((summary, at) => ({
      deal: deal.title,
      date: daysFrom(today, -(at * 4 + index)),
      kind: kinds[(index + at) % kinds.length],
      summary,
      by: OWNERS[(index + at) % OWNERS.length],
    }))
  );
  const files = deals.flatMap((deal, index) =>
    ["Proposal.pdf", "Moodboard.fig", "SOW-v2.docx"]
      .slice(0, 1 + (index % 3))
      .map((name, at) => ({
        deal: deal.title,
        name,
        kind: name.split(".")[1]?.toUpperCase(),
        added: daysFrom(today, -(index + at * 5)),
      }))
  );
  return { companies, contacts, deals, activities, files };
};
