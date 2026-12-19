import type { RouteObject } from "react-router";

import { StatusPage } from "../features/status/StatusPage";
import { Layout } from "./Layout";
import { NotFoundPage } from "./NotFoundPage";

export const routes: RouteObject[] = [
  {
    Component: Layout,
    children: [
      { index: true, Component: StatusPage },
      { path: "*", Component: NotFoundPage },
    ],
  },
];
