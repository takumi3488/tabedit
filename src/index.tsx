import { render } from "solid-js/web";
import { RouterProvider, createRouter } from "@tanstack/solid-router";
import { routeTree } from "./routeTree.gen";
import { language, ui } from "./ui";
import "./styles.css";

document.documentElement.lang = language;
document
  .querySelector('meta[name="description"]')
  ?.setAttribute("content", ui.description);

// Set up a Router instance
const router = createRouter({
  routeTree,
  basepath: import.meta.env.BASE_URL || "/",
  defaultPreload: "intent",
  defaultStaleTime: 5000,
  scrollRestoration: true,
});

// Register things for typesafety
declare module "@tanstack/solid-router" {
  interface Register {
    router: typeof router;
  }
}

const rootElement = document.getElementById("app")!;

if (!rootElement.innerHTML) {
  render(() => <RouterProvider router={router} />, rootElement);
}
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js`, {
      scope: import.meta.env.BASE_URL,
      updateViaCache: "none",
    })
    .catch((error: unknown) => {
      console.warn("Tabedit offline support could not be enabled.", error);
    });
}
