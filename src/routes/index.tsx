import { createFileRoute } from "@tanstack/solid-router";
import Workspace from "../Workspace";

export const Route = createFileRoute("/")({
  component: Workspace,
});
