import { Link, Outlet, createRootRoute } from "@tanstack/solid-router";

export const Route = createRootRoute({
  component: Outlet,
  notFoundComponent: () => <Link to="/">ノート一覧に戻る</Link>,
});
