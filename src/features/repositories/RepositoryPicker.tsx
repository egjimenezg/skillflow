import { useMemo, useState } from "react";

import { SearchIcon } from "../../components/icons";
import type { Repository } from "../../lib/tauri/types";
import { filterRepositories } from "./filters";

/**
 * Chooses one repository from an account's list, searchable by name or
 * description, so nobody has to type `owner/name` from memory.
 */
export function RepositoryPicker({ repositories, selected, onSelect, unavailableMessage }: {
  repositories: Repository[];
  /** `owner/name`, or "" for none. */
  selected: string;
  onSelect: (fullName: string) => void;
  /** Shown instead of the list when there is nothing to choose from, such as a disconnected account. */
  unavailableMessage: string | null;
}) {
  const [query, setQuery] = useState("");
  const sorted = useMemo(
    () => [...repositories].sort((left, right) => left.full_name.localeCompare(right.full_name)),
    [repositories],
  );
  const visible = useMemo(() => filterRepositories(sorted, query), [sorted, query]);
  const selectedMissing = Boolean(selected) && !repositories.some((repository) => repository.full_name === selected);

  if (unavailableMessage) {
    return (
      <div className="repository-picker">
        {selected && <p className="picked-repository">Watching <strong>{selected}</strong></p>}
        <p className="field-note">{unavailableMessage}</p>
      </div>
    );
  }

  return (
    <div className="repository-picker">
      <div className="repo-search">
        <SearchIcon />
        <input aria-label="Search repositories" onChange={(event) => setQuery(event.target.value)} placeholder="Search repositories…" value={query} />
      </div>
      {selectedMissing && <p className="field-note">{selected} isn&rsquo;t among this account&rsquo;s repositories anymore. Choose another one.</p>}
      <div className="repository-list picker-list" role="listbox" aria-label="Repositories">
        {visible.length ? visible.map((repository) => {
          const isSelected = repository.full_name === selected;
          return (
            <button
              aria-selected={isSelected}
              className={`repository-row picker-row ${isSelected ? "selected" : ""}`}
              key={repository.id}
              onClick={() => onSelect(repository.full_name)}
              role="option"
              type="button"
            >
              <span className="checkbox radio">{isSelected && "✓"}</span>
              <img alt="" src={repository.owner.avatar_url} />
              <span className="repository-info"><strong>{repository.full_name}</strong><small>{repository.description || "No description"}</small></span>
              <span className={`visibility ${repository.private ? "private" : ""}`}>{repository.private ? "Private" : "Public"}</span>
            </button>
          );
        }) : (
          <div className="no-repositories"><p>{repositories.length ? "No repository matches that search." : "This account has no repositories."}</p></div>
        )}
      </div>
    </div>
  );
}
