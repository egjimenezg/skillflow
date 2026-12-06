import React from "react";
import ReactDOM from "react-dom/client";

import App from "./App";
import { SkillInventoryProvider } from "./features/skills/SkillInventoryProvider";
import { WatchesProvider } from "./features/watches/WatchesProvider";
import { WorkflowRunsProvider } from "./features/workflow-runs/WorkflowRunsProvider";
import { WorkflowsProvider } from "./features/workflows/WorkflowsProvider";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <SkillInventoryProvider>
      <WorkflowsProvider>
        <WorkflowRunsProvider>
          <WatchesProvider>
            <App />
          </WatchesProvider>
        </WorkflowRunsProvider>
      </WorkflowsProvider>
    </SkillInventoryProvider>
  </React.StrictMode>,
);
