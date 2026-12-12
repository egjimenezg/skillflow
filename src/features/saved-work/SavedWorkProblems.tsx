import { useSavedWork } from "./hooks/useSavedWork";

/** Why work from earlier is missing or new work won't survive a restart; nothing when all is saved. */
export function SavedWorkProblems() {
  const { problems } = useSavedWork();
  if (!problems.length) return null;
  return (
    <div className="error-message" role="alert">
      <strong>Your work isn't being saved, so it will be gone after a restart.</strong>
      {problems.map((problem) => <p key={problem}>{problem}</p>)}
    </div>
  );
}
