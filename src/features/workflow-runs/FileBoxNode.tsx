import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { useEffect, useRef } from "react";

import { RichText } from "../../components/RichText";
import type { FileInGraph } from "./fileGraph";

export type FileBoxData = {
  file: FileInGraph;
  onMeasure: (id: string, height: number) => void;
  onShowStep: (number: number) => void;
};

export type FileBoxFlowNode = Node<FileBoxData, "fileBox">;

/**
 * One file the bug passes through: its name and folder, then each step that
 * happens in it, numbered as in the trace, with its line and what happens
 * there. Clicking a step brings up its code. It reports its height, which
 * places the files below it.
 */
export function FileBoxNode({ data }: NodeProps<FileBoxFlowNode>) {
  const box = useRef<HTMLDivElement>(null);
  const { file, onMeasure, onShowStep } = data;
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    // offsetHeight ignores the viewport's zoom, which is what the layout counts in.
    const report = () => onMeasure(file.path, element.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [file.path, onMeasure]);

  return (
    <div className={["file-box", file.failing ? "failing" : "", file.starts ? "starts" : ""].filter(Boolean).join(" ")} ref={box} title={file.path}>
      <Handle className="trace-handle" id="top-in" position={Position.Top} type="target" />
      <Handle className="trace-handle" id="bottom-out" position={Position.Bottom} type="source" />
      <Handle className="trace-handle" id="left-in" position={Position.Left} type="target" />
      <Handle className="trace-handle" id="left-out" position={Position.Left} type="source" />
      <div className="file-box-heading">
        <strong>{file.name}</strong>
        {file.starts && <span className="file-box-flag">Starts here</span>}
        {file.failing && <span className="file-box-flag failing">Goes wrong here</span>}
      </div>
      {file.folder && <small className="file-box-folder">{file.folder}/</small>}
      <ol className="file-box-steps">
        {file.steps.map(({ step, number, failing }) => (
          <li key={number}>
            <button className={`nodrag${failing ? " failing" : ""}`} onClick={() => onShowStep(number)} title="Show this step's code" type="button">
              <span className="file-box-number">{failing ? "✕" : number}</span>
              <span className="file-box-line">L{step.line}</span>
              <span className="file-box-note"><RichText text={step.note} /></span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
