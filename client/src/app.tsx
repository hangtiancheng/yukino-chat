import { setUserId } from "@yukino.js/sentry";
import { useEffect } from "react";
import {
  createBrowserRouter,
  Navigate,
  redirect,
  RouterProvider,
  useRouteError,
} from "react-router-dom";

import { AppShell } from "@/components/app-shell";
import { useVisualViewport } from "@/lib/use-visual-viewport";
import { errorMessage } from "@/service/http";
import useAuthStore, { isAuthenticated } from "./store/auth";
import useWsStore from "./store/ws";
import Chat from "./pages/chat";
import ContactList from "./pages/contact-list";
import Dashboard from "./pages/dashboard";
import Login from "./pages/login";
import Manager from "./pages/manager";
import NotFound from "./pages/not-found";
import OwnInfo from "./pages/own-info";
import Register from "./pages/register";
import SessionList from "./pages/session-list";

const requireAuth = () => (isAuthenticated() ? null : redirect("/login"));

const redirectWhenSignedIn = () => (isAuthenticated() ? redirect("/chat/sessions") : null);

function RootErrorBoundary() {
  const error = useRouteError();
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background safe-pt safe-pb">
      <div className="text-center">
        <h1 className="text-2xl font-semibold text-destructive">Something went wrong</h1>
        <p className="mt-2 text-muted-foreground">{errorMessage(error)}</p>
      </div>
    </div>
  );
}

const router = createBrowserRouter([
  {
    path: "/",
    loader: requireAuth,
    errorElement: <RootErrorBoundary />,
    children: [
      { index: true, element: <Navigate to="/chat/sessions" replace /> },
      {
        element: <AppShell />,
        children: [
          { path: "chat/sessions", element: <SessionList /> },
          { path: "chat/contacts/:contactId?", element: <ContactList /> },
          { path: "chat/profile", element: <OwnInfo /> },
          { path: "chat/:id", element: <Chat /> },
          { path: "manager", element: <Manager /> },
        ],
      },
      { path: "dashboard", element: <Dashboard /> },
    ],
  },
  { path: "/login", loader: redirectWhenSignedIn, element: <Login /> },
  { path: "/register", loader: redirectWhenSignedIn, element: <Register /> },
  { path: "*", element: <NotFound /> },
]);

export default function App() {
  useVisualViewport();
  const userId = useAuthStore((state) => state.userInfo.uuid);

  useEffect(() => {
    if (!userId) return;
    const confirmLeave = (event: BeforeUnloadEvent) => {
      // Session expiry can redirect before React cleans up this effect.
      if (!isAuthenticated()) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", confirmLeave);
    return () => window.removeEventListener("beforeunload", confirmLeave);
  }, [userId]);

  useEffect(() => {
    setUserId(userId || "unknown");
    if (!userId) return;
    const ws = useWsStore.getState();
    ws.connect(userId);
    return () => ws.disconnect();
  }, [userId]);

  return <RouterProvider router={router} />;
}
