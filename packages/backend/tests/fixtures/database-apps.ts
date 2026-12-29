// An analytics app on another app's database (appModel `database`
// sources), shared by the backend and web tests and the desktop e2e
// (apps/desktop/e2e/db-analytics.ts): a shop's revenue by day, top
// products, KPIs and recent orders, read from the shop's own SQL database
// (the seeded one in packages/runtime/test/support/shop-db.ts).

export type ShopDialect = "mysql" | "postgres" | "sqlite";

const DAY_OF: Record<ShopDialect, string> = {
  postgres: "to_char(o.created_at, 'YYYY-MM-DD')",
  mysql: "date_format(o.created_at, '%Y-%m-%d')",
  sqlite: "substr(o.created_at, 1, 10)",
};

/** Orders from the last :days days (a string from the range picker). */
const SINCE: Record<ShopDialect, string> = {
  postgres: "o.created_at >= current_date - cast(:days as integer)",
  mysql: "o.created_at >= current_date - interval :days day",
  sqlite: "o.created_at >= date('now', '-' || :days || ' days')",
};

const DB_KIND: Record<ShopDialect, "mysql" | "postgres" | "sqlite"> = {
  postgres: "postgres",
  mysql: "mysql",
  sqlite: "sqlite",
};

const range = { days: { expr: "state", key: "days" } } as const;

export const shopQueries = (dialect: ShopDialect) => ({
  kpis: `select count(*) as orders, coalesce(sum(o.total), 0) as revenue, coalesce(avg(o.total), 0) as average from orders o where o.status <> 'refunded' and ${SINCE[dialect]}`,
  by_day: `select ${DAY_OF[dialect]} as day, sum(o.total) as revenue, count(*) as orders from orders o where o.status <> 'refunded' and ${SINCE[dialect]} group by 1 order by 1`,
  top_products: `select p.name as product, sum(i.quantity * i.unit_price) as revenue, sum(i.quantity) as units from order_items i join orders o on o.id = i.order_id join products p on p.id = i.product_id where o.status <> 'refunded' and ${SINCE[dialect]} group by p.name order by revenue desc limit 5`,
  recent:
    "select o.id as order_id, c.name as customer, o.status as status, o.total as total, o.created_at as placed from orders o join customers c on c.id = o.customer_id order by o.created_at desc limit 12",
});

export const shopAnalyticsApp = (dialect: ShopDialect) => {
  const sql = shopQueries(dialect);
  return {
    kind: "spec",
    name: "Shop Analytics",
    description:
      "Revenue, top products and orders, read from the shop's database.",
    icon: "chart",
    accent: "blue",
    databases: {
      shop: {
        label: "Shop database",
        kind: DB_KIND[dialect],
        note: "The shop app's own database on this computer.",
      },
    },
    state: { days: "90" },
    sources: {
      kpis: {
        kind: "database",
        database: "shop",
        query: sql.kpis,
        params: range,
        fields: [
          { key: "orders", label: "Orders", type: "number" },
          { key: "revenue", label: "Revenue", type: "money", currency: "USD" },
          {
            key: "average",
            label: "Average order",
            type: "money",
            currency: "USD",
          },
        ],
      },
      by_day: {
        kind: "database",
        database: "shop",
        query: sql.by_day,
        params: range,
        fields: [
          { key: "day", label: "Day", type: "date" },
          { key: "revenue", label: "Revenue", type: "money", currency: "USD" },
          { key: "orders", label: "Orders", type: "number" },
        ],
      },
      top_products: {
        kind: "database",
        database: "shop",
        query: sql.top_products,
        params: range,
        fields: [
          { key: "product", label: "Product" },
          { key: "revenue", label: "Revenue", type: "money", currency: "USD" },
          { key: "units", label: "Units", type: "number" },
        ],
      },
      recent: {
        kind: "database",
        database: "shop",
        query: sql.recent,
        fields: [
          { key: "order_id", label: "Order", type: "number" },
          { key: "customer", label: "Customer" },
          { key: "status", label: "Status" },
          { key: "total", label: "Total", type: "money", currency: "USD" },
          { key: "placed", label: "Placed", type: "date" },
        ],
      },
    },
    pages: [
      {
        id: "overview",
        title: "Overview",
        children: ["top", "stats", "charts", "recent_table"],
      },
    ],
    components: {
      top: {
        type: "stack",
        direction: "horizontal",
        align: "between",
        children: ["heading", "range"],
      },
      heading: {
        type: "heading",
        text: "Shop analytics",
        subtitle: "From the shop's database, read-only.",
      },
      range: {
        type: "segmented",
        state: "days",
        options: [
          { label: "7 days", value: "7" },
          { label: "30 days", value: "30" },
          { label: "90 days", value: "90" },
        ],
      },
      stats: {
        type: "grid",
        columns: 3,
        children: ["stat_revenue", "stat_orders", "stat_average"],
      },
      stat_revenue: {
        type: "stat",
        label: "Revenue",
        value: { expr: "sum", source: "kpis", field: "revenue" },
        format: "money",
        currency: "USD",
        icon: "money",
        tone: "green",
      },
      stat_orders: {
        type: "stat",
        label: "Orders",
        value: { expr: "sum", source: "kpis", field: "orders" },
        icon: "invoice",
      },
      stat_average: {
        type: "stat",
        label: "Average order",
        value: { expr: "sum", source: "kpis", field: "average" },
        format: "money",
        currency: "USD",
        tone: "violet",
      },
      charts: {
        type: "grid",
        columns: 2,
        children: ["revenue_card", "products_card"],
      },
      revenue_card: {
        type: "card",
        title: "Revenue by day",
        children: ["revenue_chart"],
      },
      revenue_chart: {
        type: "chart",
        source: "by_day",
        chart: "area",
        x: "day",
        y: ["revenue"],
        format: "money",
        currency: "USD",
      },
      products_card: {
        type: "card",
        title: "Top products",
        children: ["products_chart"],
      },
      products_chart: {
        type: "chart",
        source: "top_products",
        chart: "bar",
        x: "product",
        y: ["revenue"],
        format: "money",
        currency: "USD",
      },
      recent_table: {
        type: "table",
        source: "recent",
        title: "Recent orders",
        columns: [
          { field: "order_id", format: "integer" },
          { field: "customer" },
          { field: "status" },
          { field: "total", format: "money" },
          { field: "placed", format: "date" },
        ],
      },
    },
  };
};
