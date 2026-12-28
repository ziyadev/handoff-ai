import { Link } from "@tanstack/react-router";
import type { ComponentProps, ReactNode } from "react";
import type { PeekTarget } from "#/lib/peek.ts";
import { withPeek } from "#/lib/peek.ts";

// One click on an agent's or a team's name anywhere opens its peek over the
// page you are on (lib/peek.ts): a link to the current route plus
// `?peek=role:<slug>` / `?peek=team:<slug>`. A real link, so it works from
// the keyboard, opens in a new window with a modifier, and back closes it.

type LinkProps = Omit<
  ComponentProps<typeof Link>,
  "children" | "search" | "target" | "to"
>;

export const PeekLink = ({
  children,
  peek,
  ...props
}: LinkProps & { children: ReactNode; peek: PeekTarget }) => (
  <Link
    {...props}
    // The peek host leaves a peek open while another one is clicked.
    data-peek-link=""
    resetScroll={false}
    search={withPeek(peek) as never}
    to="."
  >
    {children}
  </Link>
);
