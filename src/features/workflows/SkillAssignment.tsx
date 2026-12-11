import { executionStages, isSequential } from "./model/graph";
import { SkillKindToggle } from "./SkillKindToggle";
import { SkillPicker } from "./SkillPicker";
import { StepInputField } from "./StepInputField";
import type { Workflow, WorkflowNode } from "./types";
import { useMissingSkillNodes } from "./hooks/useMissingSkillNodes";
import type { GraphActions } from "./model/graphActions";

function StepRow({ node, stepNumber, isFirst, isLast, reorderable, missing, actions }: {
  node: WorkflowNode;
  stepNumber: number;
  isFirst: boolean;
  isLast: boolean;
  reorderable: boolean;
  missing: boolean;
  actions: GraphActions;
}) {
  return (
    <li className="step-row">
      <span className="step-number">{stepNumber}</span>
      <div className="step-info">
        <strong>{node.skillName}</strong>
        {missing && <small className="missing-skill">Not found in your skills</small>}
        <StepInputField compact node={node} onChange={(input) => actions.setNodeInput(node.id, input)} />
      </div>
      <SkillKindToggle kind={node.kind} onChange={(kind) => actions.setNodeKind(node.id, kind)} />
      {reorderable && (
        <div className="step-move">
          <button aria-label={`Run ${node.skillName} earlier`} disabled={isFirst} onClick={() => actions.moveInSequence(node.id, "earlier")} type="button">↑</button>
          <button aria-label={`Run ${node.skillName} later`} disabled={isLast} onClick={() => actions.moveInSequence(node.id, "later")} type="button">↓</button>
        </div>
      )}
      <button aria-label={`Remove ${node.skillName}`} className="step-remove" onClick={() => actions.removeNodes([node.id])} type="button">×</button>
    </li>
  );
}

/** Lists a workflow's skills in run order, beside a picker to add more. */
export function SkillAssignment({ workflow, actions, onOpenGraph }: {
  workflow: Workflow;
  actions: GraphActions;
  onOpenGraph: () => void;
}) {
  const stages = executionStages(workflow);
  const sequential = isSequential(workflow);
  const missingNodes = useMissingSkillNodes(workflow);
  const stepCount = stages.flat().length;

  return (
    <div className="assignment-layout">
      <section className="panel" aria-labelledby="run-order-title">
        <header className="panel-header">
          <div><h3 id="run-order-title">Run order</h3><p>Skills run top to bottom, each after the previous one finishes.</p></div>
          <span className="selection-count">{stepCount} skill{stepCount === 1 ? "" : "s"}</span>
        </header>
        {!sequential && (
          <div className="branch-notice">
            This workflow is not a single chain, so its order is edited in the graph. Skills that share a stage run one after another for now.
            <button className="link-button" onClick={onOpenGraph} type="button">Open graph</button>
          </div>
        )}
        {stepCount ? (
          <ol className="stage-list">
            {stages.map((stage, stageIndex) => (
              <li className="stage" key={stage.join()}>
                {!sequential && <p className="stage-label">Stage {stageIndex + 1}{stage.length > 1 ? " · independent" : ""}</p>}
                <ol className="step-list">
                  {stage.map((nodeId) => (
                    <StepRow
                      actions={actions}
                      isFirst={stageIndex === 0}
                      isLast={stageIndex === stages.length - 1}
                      key={nodeId}
                      missing={missingNodes.has(nodeId)}
                      node={workflow.nodes[nodeId]}
                      reorderable={sequential}
                      stepNumber={stageIndex + 1}
                    />
                  ))}
                </ol>
              </li>
            ))}
          </ol>
        ) : (
          <div className="no-repositories">
            <h3>No skills assigned</h3>
            <p>Add a skill from your inventory to start this workflow.</p>
          </div>
        )}
      </section>

      <section className="panel" aria-labelledby="add-skills-title">
        <header className="panel-header">
          <div><h3 id="add-skills-title">Add skills</h3><p>New skills run after everything already in the workflow.</p></div>
        </header>
        <SkillPicker onPick={actions.addSkill} workflow={workflow} />
      </section>
    </div>
  );
}
