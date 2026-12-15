import { ui } from "../ui";
import { Link, Outlet, createRootRoute } from "@tanstack/solid-router";

export const Route = createRootRoute({
  component: Outlet,
  notFoundComponent: () => (
    <Link to="/" search={true}>
      {ui.back}
    </Link>
  ),
});
