/** The pages of the public site, shared by its header and footer. */
export const HEADER_LINKS = [
  { label: "Features", to: "/features" },
  { label: "How it works", to: "/how-it-works" },
  { label: "Team", to: "/team" },
  { label: "Changelog", to: "/changelog" },
  { label: "Download", to: "/download" },
] as const;

export const FOOTER_GROUPS = [
  {
    title: "Product",
    links: [
      { label: "Features", to: "/features" },
      { label: "How it works", to: "/how-it-works" },
      { label: "Meet the team", to: "/team" },
      { label: "Download", to: "/download" },
    ],
  },
  {
    title: "Handoff",
    links: [
      { label: "Brand", to: "/brand" },
      { label: "Changelog", to: "/changelog" },
      { label: "Security", to: "/security" },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Privacy", to: "/privacy" },
      { label: "Terms", to: "/terms" },
    ],
  },
] as const;
