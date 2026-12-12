import React from "react";
import ReactDOM from "react-dom/client";

import App from "./App";
import { SavedWorkProvider } from "./features/saved-work/SavedWorkProvider";
import { SkillInventoryProvider } from "./features/skills/SkillInventoryProvider";
import { WatchesProvider } from "./features/watches/WatchesProvider";
import { WorkflowRunsProvider } from "./features/workflow-runs/WorkflowRunsProvider";
import { WorkflowsProvider } from "./features/workflows/WorkflowsProvider";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <SavedWorkProvider>
      <SkillInventoryProvider>
        <WorkflowsProvider>
          <WorkflowRunsProvider>
            <WatchesProvider>
              <App />
            </WatchesProvider>
          </WorkflowRunsProvider>
        </WorkflowsProvider>
      </SkillInventoryProvider>
    </SavedWorkProvider>
  </React.StrictMode>,
);
