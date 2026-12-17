import { createBrowserRouter, Navigate, type RouteObject } from "react-router";

import { ChangePasswordPage } from "@/features/auth/ChangePasswordPage";
import { LoginPage } from "@/features/auth/LoginPage";
import { DictionaryPage } from "@/features/dictionary/DictionaryPage";
import { JobDetailPage } from "@/features/jobs/detail/JobDetailPage";
import { JobsListPage } from "@/features/jobs/list/JobsListPage";
import { UploadPage } from "@/features/jobs/upload/UploadPage";
import { SettingsPage } from "@/features/settings/SettingsPage";
import { UsersPage } from "@/features/users/UsersPage";

import {
  RedirectIfAuthenticated,
  RequireAdmin,
  RequireAuth,
  RequirePasswordChange,
} from "./guards";
import { RootFrame } from "./shell/RootFrame";

/** LAYOUT §3 的路由表。 */
export const routes: RouteObject[] = [
  {
    path: "/login",
    element: (
      <RedirectIfAuthenticated>
        <LoginPage />
      </RedirectIfAuthenticated>
    ),
  },
  {
    // 已登入才看得到，但不套 shell（LAYOUT §3）
    path: "/change-password",
    element: (
      <RequireAuth>
        <ChangePasswordPage />
      </RequireAuth>
    ),
  },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <RequirePasswordChange />,
        children: [
          {
            element: <RootFrame />,
            children: [
              { index: true, element: <JobsListPage /> },
              { path: "jobs/new", element: <UploadPage /> },
              { path: "jobs/:id", element: <JobDetailPage /> },
              { path: "dictionary", element: <DictionaryPage /> },
              { path: "settings", element: <SettingsPage /> },
              {
                path: "admin/users",
                element: (
                  <RequireAdmin>
                    <UsersPage />
                  </RequireAdmin>
                ),
              },
            ],
          },
        ],
      },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
];

export const router = createBrowserRouter(routes);
