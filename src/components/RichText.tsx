import { useMemo } from "react";

import { richTextParts } from "../lib/richText";

/**
 * A model's prose with its code set apart: names, calls and code in a
 * monospace font, file paths in their own colour, and `**bold**` as bold.
 * Nothing in it is rendered as HTML.
 */
export function RichText({ text }: { text: string }) {
  const parts = useMemo(() => richTextParts(text), [text]);
  return (
    <>
      {parts.map((part, index) => {
        if (part.kind === "text") return part.text;
        if (part.kind === "strong") return <strong key={index}>{part.text}</strong>;
        return <code className={`rich-code ${part.kind}`} key={index}>{part.text}</code>;
      })}
    </>
  );
}
