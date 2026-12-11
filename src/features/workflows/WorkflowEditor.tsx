import "@xyflow/react/dist/style.css";

import {
  Background,
  Controls,
  Panel,
  ReactFlow,
  type Connection,
  type Edge,
  type FinalConnectionState,
  type OnConnectEnd,
  type OnDelete,
  type OnEdgesChange,
  type OnNodeDrag,
  type OnNodesChange,
  type ReactFlowInstance,
} from "@xyflow/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { StepDetails } from "../workflow-runs/StepDetails";
import type { RunStep, StepStatus } from "../workflow-runs/types";
import { useSharedSkillInventory } from "../skills/hooks/useSharedSkillInventory";
import { checkConnection, executionStages, predecessorsOf, successorsOf, type ConnectionCheck } from "./model/graph";
import { toFlowEdges, toFlowNodes, type FlowContext, type SkillFlowNode } from "./flowAdapter";
import { SkillKindToggle } from "./SkillKindToggle";
import { SkillNode } from "./SkillNode";
import { SkillPicker } from "./SkillPicker";
import { StepInputField } from "./StepInputField";
import type { Workflow } from "./types";
import { useMissingSkillNodes } from "./hooks/useMissingSkillNodes";
import type { GraphActions } from "./model/graphActions";

const nodeTypes = { skill: SkillNode };
const NOTICE_DURATION_MS = 3500;
// React Flow 13 reads a bare number as pixels, not as a fraction of the viewport.
const FIT_VIEW_PADDING = 64;

function rejectionMessage(check: ConnectionCheck, workflow: Workflow, from: string, to: string) {
  if (check.allowed) return null;
  switch (check.reason) {
    case "self":
      return "A skill can't run after itself.";
    case "duplicate":
      return "These skills are already connected.";
    case "cycle":
      return `That would create a loop: ${workflow.nodes[from].skillName} already runs after ${workflow.nodes[to].skillName}.`;
    case "missing-node":
      return null;
  }
}

/** React Flow reports where a drag started; a drag that starts on an input handle runs backwards. */
function draggedConnection(state: FinalConnectionState) {
  if (!state.fromNode || !state.toNode || !state.fromHandle) return null;
  return state.fromHandle.type === "source"
    ? { from: state.fromNode.id, to: state.toNode.id }
    : { from: state.toNode.id, to: state.fromNode.id };
}

function NodeInspector({ workflow, nodeId, actions, lastRunStep }: {
  workflow: Workflow;
  nodeId: string;
  actions: GraphActions;
  lastRunStep: RunStep | undefined;
}) {
  const { skills } = useSharedSkillInventory();
  const node = workflow.nodes[nodeId];
  const skill = skills.find((candidate) => candidate.id === node.skillId);
  const nameOf = (id: string) => workflow.nodes[id].skillName;
  const runsAfter = predecessorsOf(workflow, nodeId).map(nameOf);
  const runsBefore = successorsOf(workflow, nodeId).map(nameOf);

  return (
    <div className="inspector">
      <p className="section-kicker">SELECTED SKILL</p>
      <h3>{node.skillName}</h3>
      <p className="inspector-description">{skill?.description || (skill ? "No description" : "This skill is no longer installed.")}</p>
      <p className="inspector-label">Produces</p>
      <SkillKindToggle kind={node.kind} onChange={(kind) => actions.setNodeKind(nodeId, kind)} />
      <p className="inspector-label">Input</p>
      <StepInputField node={node} onChange={(input) => actions.setNodeInput(nodeId, input)} />
      <p className="inspector-label">Runs after</p>
      <p className="inspector-value">{runsAfter.length ? runsAfter.join(", ") : "Nothing — it starts the workflow"}</p>
      <p className="inspector-label">Runs before</p>
      <p className="inspector-value">{runsBefore.length ? runsBefore.join(", ") : "Nothing — it ends the workflow"}</p>
      <button className="danger-button" onClick={() => actions.removeNodes([nodeId])} type="button">Remove from workflow</button>
      {lastRunStep && <StepDetails step={lastRunStep} />}
    </div>
  );
}

function EditingHelp() {
  return (
    <div className="inspector">
      <p className="section-kicker">EDITING</p>
      <ul className="help-list">
        <li>Drag a node to move it.</li>
        <li>Drag from a node's right handle to another node's left handle: the second skill then runs after the first.</li>
        <li>Select a node or an edge and press Delete or Backspace to remove it. Removing a skill reconnects its neighbours.</li>
        <li>Connections that would form a loop are refused.</li>
      </ul>
    </div>
  );
}

/** The interactive graph of one pull request's workflow. */
export function WorkflowEditor({ workflow, actions, stepsByNode }: {
  workflow: Workflow;
  actions: GraphActions;
  /** The latest run's steps, to show each node's status and last result. */
  stepsByNode: Map<string, RunStep>;
}) {
  const missingNodes = useMissingSkillNodes(workflow);
  const statusByNode = useMemo(
    () => new Map<string, StepStatus>([...stepsByNode].map(([nodeId, step]) => [nodeId, step.status])),
    [stepsByNode],
  );
  const context: FlowContext = useMemo(() => ({ statusByNode, missingNodes }), [missingNodes, statusByNode]);
  const [nodes, setNodes] = useState<SkillFlowNode[]>(() => toFlowNodes(workflow, context, []));
  const [edges, setEdges] = useState<Edge[]>(() => toFlowEdges(workflow, context, []));
  const [flow, setFlow] = useState<ReactFlowInstance<SkillFlowNode, Edge> | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    setNodes((previous) => toFlowNodes(workflow, context, previous));
    setEdges((previous) => toFlowEdges(workflow, context, previous));
  }, [context, workflow]);

  useEffect(() => () => clearTimeout(noticeTimer.current), []);

  function showNotice(message: string) {
    setNotice(message);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_DURATION_MS);
  }

  const onNodesChange: OnNodesChange<SkillFlowNode> = (changes) => setNodes((current) => changes.applyTo(current));
  const onEdgesChange: OnEdgesChange<Edge> = (changes) => setEdges((current) => changes.applyTo(current));

  const isValidConnection = (connection: Edge | Connection) =>
    checkConnection(workflow, connection.source, connection.target).allowed;

  const onConnect = (connection: Connection) => actions.connect(connection.source, connection.target);

  const onConnectEnd: OnConnectEnd = (_event, state) => {
    const attempted = draggedConnection(state);
    if (!attempted || state.isValid) return;
    const message = rejectionMessage(checkConnection(workflow, attempted.from, attempted.to), workflow, attempted.from, attempted.to);
    if (message) showNotice(message);
  };

  const onNodeDragStop: OnNodeDrag<SkillFlowNode> = (_event, _node, draggedNodes) => {
    actions.moveNodes(Object.fromEntries(draggedNodes.map((node) => [node.id, node.position])));
  };

  const onDelete: OnDelete<SkillFlowNode, Edge> = ({ nodes: deletedNodes, edges: deletedEdges }) => {
    const deletedNodeIds = new Set(deletedNodes.map((node) => node.id));
    // React Flow also deletes the edges of deleted nodes; leave those to
    // `removeNodes`, which reconnects the remaining neighbours.
    const standaloneEdgeIds = deletedEdges
      .filter((edge) => !deletedNodeIds.has(edge.source) && !deletedNodeIds.has(edge.target))
      .map((edge) => edge.id);
    if (deletedNodeIds.size) actions.removeNodes([...deletedNodeIds]);
    if (standaloneEdgeIds.length) actions.removeEdges(standaloneEdgeIds);
  };

  function tidy() {
    actions.tidyLayout();
    requestAnimationFrame(() => void flow?.fitView({ padding: FIT_VIEW_PADDING, maxZoom: 1.2, duration: 300 }));
  }

  const selectedNodes = nodes.filter((node) => node.selected && workflow.nodes[node.id]);
  const stages = executionStages(workflow);

  return (
    <div className="editor-layout">
      <div className="editor-column">
        <div className="flow-canvas">
          <ReactFlow<SkillFlowNode, Edge>
            deleteKeyCode={["Backspace", "Delete"]}
            edges={edges}
            fitView
            fitViewOptions={{ padding: FIT_VIEW_PADDING, maxZoom: 1.2 }}
            forceColorMode="light"
            isValidConnection={isValidConnection}
            maxZoom={1.75}
            minZoom={0.3}
            nodeTypes={nodeTypes}
            nodes={nodes}
            onConnect={onConnect}
            onConnectEnd={onConnectEnd}
            onDelete={onDelete}
            onEdgesChange={onEdgesChange}
            onInit={setFlow}
            onNodeDragStop={onNodeDragStop}
            onNodesChange={onNodesChange}
          >
            <Background gap={20} size={1.2} />
            <Controls showInteractive={false} />
            <Panel position="top-right">
              <div className="canvas-actions">
                <button className="select-all-button" disabled={!stages.length} onClick={tidy} type="button">Tidy layout</button>
                <button className="load-button small" onClick={() => setPickerOpen((open) => !open)} type="button">{pickerOpen ? "Close" : "+ Add skill"}</button>
              </div>
              {pickerOpen && (
                <div className="canvas-picker">
                  <SkillPicker
                    autoFocus
                    onPick={(skill) => {
                      actions.addSkill(skill);
                      setPickerOpen(false);
                    }}
                    workflow={workflow}
                  />
                </div>
              )}
            </Panel>
            {!stages.length && (
              <Panel position="top-center"><div className="canvas-empty">Add a skill to start this workflow.</div></Panel>
            )}
            {notice && <Panel position="bottom-center"><div className="canvas-notice" role="status">{notice}</div></Panel>}
          </ReactFlow>
        </div>
        <div className="order-strip" aria-label="Execution order">
          <span className="section-kicker">RUN ORDER</span>
          {stages.length ? stages.map((stage, index) => (
            <span className="order-stage" key={stage.join()}>
              {index > 0 && <span className="order-arrow">→</span>}
              <span className="order-number">{index + 1}</span>
              {stage.map((id) => workflow.nodes[id].skillName).join(" + ")}
            </span>
          )) : <span className="order-empty">No skills yet</span>}
        </div>
      </div>
      <aside className="editor-sidebar">
        {selectedNodes.length === 1
          ? <NodeInspector actions={actions} lastRunStep={stepsByNode.get(selectedNodes[0].id)} nodeId={selectedNodes[0].id} workflow={workflow} />
          : <EditingHelp />}
      </aside>
    </div>
  );
}
