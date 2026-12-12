import { FormEvent, useEffect, useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

import { LockIcon, PullIcon, SearchIcon, SkillIcon, WatchIcon, WorkflowIcon } from "./components/icons";
import type { ConnectedAccount } from "./features/accounts/types";
import {
  countByFilter,
  filterByInvolvement,
  filterPullRequests,
  filters,
  involvementFilters,
  reviewRequestSet,
  type Filter,
  type InvolvementFilter,
} from "./features/pull-requests/filters";
import { useCompletedRuns } from "./features/pull-requests/hooks/useCompletedRuns";
import { acceptsWorkflow, pullRequestKey } from "./features/pull-requests/identity";
import { PullRequestRow } from "./features/pull-requests/PullRequestRow";
import { countWithNewCommits, sinceRun } from "./features/pull-requests/sinceRun";
import { PullRequestWorkspace, type WorkspaceTab } from "./features/pull-requests/PullRequestWorkspace";
import { filterRepositories } from "./features/repositories/filters";
import { useSaveChanges } from "./features/saved-work/hooks/useSaveChanges";
import { useSavedWork } from "./features/saved-work/hooks/useSavedWork";
import { SavedWorkProblems } from "./features/saved-work/SavedWorkProblems";
import { SkillInventory } from "./features/skills/SkillInventory";
import { useWatches } from "./features/watches/hooks/useWatches";
import { WatchesPage } from "./features/watches/WatchesPage";
import type { WorkspaceTarget } from "./features/watches/WatchRunRow";
import { emptyWorkflow, nodeCount } from "./features/workflows/model/graph";
import { useWorkflows } from "./features/workflows/hooks/useWorkflows";
import { WorkflowsPage } from "./features/workflows/WorkflowsPage";
import {
  commandErrorMessage,
  connectGitHubAccount,
  connectGitHubCliAccount,
  disconnectGitHubAccount,
  listPullRequests,
  listReviewRequests,
  readPullRequest,
  restoreGitHubAccounts,
} from "./lib/tauri/github";
import { saveSelectedRepositories } from "./lib/tauri/savedWork";
import type { ConnectionMethod, ConnectionResponse, PullRequest, SavedAccount } from "./lib/tauri/types";
import "./App.css";

type View = "pull-requests" | "workflows" | "skills" | "watches";

/** The pull requests waiting on the viewer's review, or why GitHub couldn't say. */
type ReviewRequests = { keys: ReadonlySet<string>; error: string | null };

const noReviewRequests: ReviewRequests = { keys: new Set(), error: null };

/** A saved account that didn't reconnect at launch, and why. */
type StaleAccount = { account: SavedAccount; reason: string };

function connectedAccount(response: ConnectionResponse, selectedRepositories: string[]): ConnectedAccount {
  const availableNames = new Set(response.repositories.map((repository) => repository.full_name));
  return {
    ...response.account,
    repositories: response.repositories,
    selectedRepositories: selectedRepositories.filter((name) => availableNames.has(name)),
    connectedWith: response.connectedWith,
  };
}

function App() {
  const [view, setView] = useState<View>("pull-requests");
  const [accounts, setAccounts] = useState<ConnectedAccount[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<number | null>(null);
  const [tokenInput, setTokenInput] = useState("");
  const [showConnect, setShowConnect] = useState(true);
  const [repositoryQuery, setRepositoryQuery] = useState("");
  const [pullRequests, setPullRequests] = useState<PullRequest[]>([]);
  const [activeFilter, setActiveFilter] = useState<Filter>("all");
  const [involvementFilter, setInvolvementFilter] = useState<InvolvementFilter>("everyone");
  const [reviewRequests, setReviewRequests] = useState<ReviewRequests>(noReviewRequests);
  // Only pull requests with commits pushed since their workflow last finished.
  const [onlyNewCommits, setOnlyNewCommits] = useState(false);
  const { completedRuns, error: completedRunsError, reload: reloadCompletedRuns } = useCompletedRuns();
  // A template "Schedule…" in the Workflows view hands to a new review watch.
  const [scheduleTemplateId, setScheduleTemplateId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [connectingWith, setConnectingWith] = useState<ConnectionMethod | null>(null);
  const [loadingPullRequests, setLoadingPullRequests] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState("");
  const [openedPullRequest, setOpenedPullRequest] = useState<PullRequest | null>(null);
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>("skills");
  // A workspace opened from a watch's run goes back to the watches.
  const [openedFromWatches, setOpenedFromWatches] = useState(false);
  const [staleAccounts, setStaleAccounts] = useState<StaleAccount[]>([]);
  const [reconnecting, setReconnecting] = useState<StaleAccount | null>(null);
  const workflows = useWorkflows();
  const { restored: { selectedRepositories: savedSelections }, save } = useSavedWork();

  // An account that still needs reconnecting isn't here, so its saved selection stays.
  const selections = useMemo(
    () => Object.fromEntries(accounts.map((account) => [account.id, account.selectedRepositories])),
    [accounts],
  );
  useSaveChanges(selections, (accountId, selected) =>
    save(`selected repositories ${accountId}`, () => saveSelectedRepositories(Number(accountId), selected ?? [])));
  const { startedRuns, failures: watchFailures } = useWatches();

  // Accounts saved at earlier launches. Rust reconnects them once per launch,
  // so a second call (React's strict mode) gets the same answer.
  useEffect(() => {
    let cancelled = false;
    restoreGitHubAccounts()
      .then((restored) => {
        if (cancelled) return;
        const connected = restored.flatMap((entry) => entry.status === "connected" ? [connectedAccount(entry, savedSelections[entry.account.id] ?? [])] : []);
        setStaleAccounts(restored.flatMap((entry) => entry.status === "needsReconnecting" ? [{ account: entry.account, reason: entry.reason }] : []));
        if (!connected.length) return;
        setAccounts((current) => [...current, ...connected.filter((account) => !current.some((existing) => existing.id === account.id))]);
        setActiveAccountId((current) => current ?? connected[0].id);
        setShowConnect(false);
      })
      .catch((reason) => {
        if (!cancelled) setError(commandErrorMessage(reason, "The saved accounts couldn't be read."));
      });
    return () => {
      cancelled = true;
    };
  }, [savedSelections]);

  const activeAccount = accounts.find((account) => account.id === activeAccountId) ?? null;
  const visibleRepositories = useMemo(
    () => filterRepositories(activeAccount?.repositories ?? [], repositoryQuery),
    [activeAccount, repositoryQuery],
  );

  const viewerLogin = activeAccount?.login ?? "";
  const involvedPullRequests = useMemo(
    () => filterByInvolvement(pullRequests, involvementFilter, viewerLogin, reviewRequests.keys),
    [involvementFilter, pullRequests, reviewRequests, viewerLogin],
  );

  const counts = useMemo(() => countByFilter(involvedPullRequests), [involvedPullRequests]);

  const visiblePullRequests = useMemo(() => {
    const matching = filterPullRequests(involvedPullRequests, activeFilter, query);
    return onlyNewCommits ? matching.filter((pr) => sinceRun(pr, completedRuns).kind === "newCommits") : matching;
  }, [activeFilter, completedRuns, involvedPullRequests, onlyNewCommits, query]);
  const withNewCommits = useMemo(() => countWithNewCommits(involvedPullRequests, completedRuns), [completedRuns, involvedPullRequests]);

  function updateActiveAccount(update: (account: ConnectedAccount) => ConnectedAccount) {
    setAccounts((current) => current.map((account) => account.id === activeAccountId ? update(account) : account));
  }

  async function connectWithToken(event: FormEvent) {
    event.preventDefault();
    if (!tokenInput.trim()) {
      setError("Enter a fine-grained personal access token.");
      return;
    }
    await connectAccount("token", () => connectGitHubAccount(tokenInput));
  }

  async function connectAccount(method: ConnectionMethod, connect: () => Promise<ConnectionResponse>) {
    setConnectingWith(method);
    setError("");
    try {
      const result = await connect();
      const existing = accounts.find((account) => account.id === result.account.id);
      const reconnected = staleAccounts.some((stale) => stale.account.id === result.account.id);
      const savedSelection = reconnected ? savedSelections[result.account.id] : undefined;
      const connected = connectedAccount(result, existing?.selectedRepositories ?? savedSelection ?? []);
      setStaleAccounts((current) => current.filter((stale) => stale.account.id !== connected.id));
      setReconnecting(null);
      setAccounts((current) => [...current.filter((account) => account.id !== connected.id), connected]);
      setActiveAccountId(connected.id);
      setTokenInput("");
      setShowConnect(false);
      setPullRequests([]);
      setReviewRequests(noReviewRequests);
      setHasLoaded(false);
      setOpenedPullRequest(null);
      setRepositoryQuery("");
    } catch (reason) {
      setError(commandErrorMessage(reason, "Unable to connect this GitHub account."));
    } finally {
      setConnectingWith(null);
    }
  }

  function selectAccount(id: number) {
    setActiveAccountId(id);
    setShowConnect(false);
    setRepositoryQuery("");
    setPullRequests([]);
    setReviewRequests(noReviewRequests);
    setHasLoaded(false);
    setOpenedPullRequest(null);
    setError("");
  }

  async function disconnectAccount() {
    if (!activeAccount) return;
    try {
      await disconnectGitHubAccount(activeAccount.id);
    } catch (reason) {
      setError(commandErrorMessage(reason, "The account couldn't be disconnected."));
      return;
    }
    const remaining = accounts.filter((account) => account.id !== activeAccount.id);
    setAccounts(remaining);
    setActiveAccountId(remaining[0]?.id ?? null);
    setShowConnect(remaining.length === 0);
    setPullRequests([]);
    setReviewRequests(noReviewRequests);
    setHasLoaded(false);
    setOpenedPullRequest(null);
    setError("");
  }

  function toggleRepository(fullName: string) {
    updateActiveAccount((account) => ({
      ...account,
      selectedRepositories: account.selectedRepositories.includes(fullName)
        ? account.selectedRepositories.filter((name) => name !== fullName)
        : [...account.selectedRepositories, fullName],
    }));
    setHasLoaded(false);
  }

  function toggleVisibleRepositories() {
    if (!activeAccount) return;
    const visibleNames = visibleRepositories.map((repository) => repository.full_name);
    const allVisibleSelected = visibleNames.length > 0
      && visibleNames.every((name) => activeAccount.selectedRepositories.includes(name));
    updateActiveAccount((account) => ({
      ...account,
      selectedRepositories: allVisibleSelected
        ? account.selectedRepositories.filter((name) => !visibleNames.includes(name))
        : [...new Set([...account.selectedRepositories, ...visibleNames])],
    }));
    setHasLoaded(false);
  }

  async function loadPullRequests() {
    if (!activeAccount?.selectedRepositories.length) {
      setError("Select at least one repository.");
      return;
    }
    setLoadingPullRequests(true);
    setError("");
    const params = { accountId: activeAccount.id, repositories: activeAccount.selectedRepositories };
    try {
      // The list still shows when GitHub can't say whose review is waited on;
      // only the "Review requested" filter then reports why.
      const [results, requested] = await Promise.all([
        listPullRequests(params),
        listReviewRequests(params).then(
          (keys): ReviewRequests => ({ keys: reviewRequestSet(keys), error: null }),
          (reason): ReviewRequests => ({ keys: new Set(), error: commandErrorMessage(reason, "The pull requests waiting on your review couldn't be found.") }),
        ),
      ]);
      setPullRequests(results);
      setReviewRequests(requested);
      reloadCompletedRuns();
      setHasLoaded(true);
      setOpenedPullRequest(null);
      setActiveFilter("all");
      setOnlyNewCommits(false);
      setQuery("");
    } catch (reason) {
      setPullRequests([]);
      setReviewRequests(noReviewRequests);
      setHasLoaded(false);
      setError(commandErrorMessage(reason, "Unable to load pull requests."));
    } finally {
      setLoadingPullRequests(false);
    }
  }

  function openPullRequest(pullRequest: PullRequest) {
    if (!acceptsWorkflow(pullRequest)) {
      void openUrl(pullRequest.html_url);
      return;
    }
    setWorkspaceTab("skills");
    setOpenedFromWatches(false);
    setOpenedPullRequest(pullRequest);
  }

  /**
   * Opens the workspace of a pull request a watch ran on, with the watch's
   * account. Rejects with the reason, exactly as reported, when it can't.
   */
  async function openWatchedPullRequest({ accountId, repository, number }: WorkspaceTarget, tab: WorkspaceTab) {
    const account = accounts.find((each) => each.id === accountId);
    if (!account) {
      const stale = staleAccounts.find((each) => each.account.id === accountId);
      throw `Reconnect @${stale?.account.login ?? "the watch's account"} to open its pull requests in Skillflow.`;
    }
    const pullRequest = await readPullRequest({ accountId, repository, number });
    if (accountId !== activeAccountId) selectAccount(accountId);
    setWorkspaceTab(tab);
    setOpenedFromWatches(true);
    setOpenedPullRequest(pullRequest);
    setView("pull-requests");
  }

  function showView(next: View) {
    setScheduleTemplateId(null);
    setView(next);
  }

  function scheduleTemplate(templateId: string) {
    setScheduleTemplateId(templateId);
    setView("watches");
  }

  function closeWorkspace() {
    setOpenedPullRequest(null);
    // A run may have finished in the workspace.
    reloadCompletedRuns();
    if (openedFromWatches) setView("watches");
  }

  function emptyResultsMessage() {
    if (onlyNewCommits && !withNewCommits) return "Nothing was pushed to these pull requests since their workflows last finished.";
    if (involvedPullRequests.length) return "Try a different status or search term.";
    if (!pullRequests.length) return "The selected repositories have no open pull requests.";
    if (involvementFilter === "mine") return `@${viewerLogin} has no open pull request in the selected repositories.`;
    if (involvementFilter === "reviewRequested") return reviewRequests.error ?? `No open pull request in the selected repositories waits on @${viewerLogin}'s review.`;
    return "The selected repositories have no open pull requests.";
  }

  const allVisibleSelected = Boolean(visibleRepositories.length)
    && visibleRepositories.every((repository) => activeAccount?.selectedRepositories.includes(repository.full_name));

  // Which panels the current view and connection state put on screen. Sections
  // that read `activeAccount` still test it inline so it narrows to non-null.
  const showingPullRequests = view === "pull-requests";
  const showingWorkflows = view === "workflows";
  const showingSkills = view === "skills";
  const showingWatches = view === "watches";
  const showWorkspace = showingPullRequests && Boolean(openedPullRequest);
  const showingPullRequestList = showingPullRequests && !openedPullRequest;
  const showConnectForm = showingPullRequestList && showConnect;
  const showError = showingPullRequestList && Boolean(error);
  const showRepositoryPicker = showingPullRequestList && !showConnect;
  const showResults = showingPullRequestList && hasLoaded && Boolean(activeAccount);
  const showEmptyState = showingPullRequests && !activeAccount && !showConnect;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark"><PullIcon size={17} /></div><span>Skillflow</span></div>
        <nav aria-label="Main navigation">
          <p className="nav-heading">Workspace</p>
          <button className={`nav-item ${view === "pull-requests" ? "active" : ""}`} onClick={() => showView("pull-requests")} type="button"><PullIcon />Pull requests</button>
          <button className={`nav-item ${view === "workflows" ? "active" : ""}`} onClick={() => showView("workflows")} type="button"><WorkflowIcon />Workflows</button>
          <button className={`nav-item ${view === "skills" ? "active" : ""}`} onClick={() => showView("skills")} type="button"><SkillIcon />Skills</button>
          <button className={`nav-item ${view === "watches" ? "active" : ""}`} onClick={() => showView("watches")} type="button">
            <WatchIcon />Watches
            {watchFailures > 0 && <span className="nav-count" title={`${watchFailures} failed in the watches' latest checks`}>{watchFailures}</span>}
          </button>
          {(accounts.length > 0 || staleAccounts.length > 0) && <p className="nav-heading accounts-heading">Accounts</p>}
          {accounts.map((account) => (
            <button className={`account-nav ${account.id === activeAccountId ? "active" : ""}`} key={account.id} onClick={() => selectAccount(account.id)} type="button">
              <img alt="" src={account.avatar_url} /><span><strong>{account.name || account.login}</strong><small>@{account.login}</small></span>
            </button>
          ))}
          {staleAccounts.map((stale) => (
            <button
              className="account-nav stale"
              key={stale.account.id}
              onClick={() => { showView("pull-requests"); setOpenedPullRequest(null); setReconnecting(stale); setShowConnect(true); setError(""); }}
              title={stale.reason}
              type="button"
            >
              <img alt="" src={stale.account.avatarUrl} /><span><strong>{stale.account.name || stale.account.login}</strong><small>Needs reconnecting</small></span>
            </button>
          ))}
          <button className="add-account-nav" onClick={() => { setReconnecting(null); setShowConnect(true); setError(""); }} type="button"><span>+</span>Add account</button>
        </nav>
        <div className="sidebar-footer"><span className={accounts.length ? "status-dot" : "status-dot idle"} />{accounts.length} account{accounts.length === 1 ? "" : "s"} connected</div>
      </aside>

      <main className="main-content">
        <SavedWorkProblems />
        <header className="page-header">
          {showingWorkflows
            ? <div><p className="eyebrow">LOCAL</p><h1>Workflows</h1><p className="page-description">Build workflows from your skills, to use in pull requests or run on a schedule.</p></div>
            : showingSkills
            ? <div><p className="eyebrow">LOCAL</p><h1>Skills</h1><p className="page-description">Read the skills available to build flows from.</p></div>
            : showingWatches
            ? <div><p className="eyebrow">AUTOMATION</p><h1>Review watches</h1><p className="page-description">Run a workflow template on the pull requests waiting on your review, on a schedule.</p></div>
            : <div><p className="eyebrow">GITHUB</p><h1>Pull requests</h1><p className="page-description">{showWorkspace ? "Assign skills to this pull request and review what they find." : "Choose the repositories that belong in this view."}</p></div>}
          {showingPullRequests && activeAccount && <div className="account-badge"><img alt="" src={activeAccount.avatar_url} /><span><strong>{activeAccount.name || activeAccount.login}</strong><small>@{activeAccount.login}{activeAccount.connectedWith === "githubCli" && " · via GitHub CLI"}</small></span></div>}
        </header>

        {showConnectForm && (
          <section className="connection-card" aria-labelledby="connect-title">
            <div className="connection-copy">
              <div className="github-mark" aria-hidden="true">GH</div>
              <div><h2 id="connect-title">{reconnecting ? `Reconnect @${reconnecting.account.login}` : "Connect a GitHub account"}</h2>
              {reconnecting && <p className="watch-warning">{reconnecting.reason}</p>}<p>Use a fine-grained token with read access to Metadata and Pull requests, and Skillflow&rsquo;s native layer holds it, never this window, until the app closes. Or let the GitHub CLI make the calls with its own login, and Skillflow never holds a token at all. Either way, workflows check pull requests out with the GitHub CLI&rsquo;s login.</p></div>
              {accounts.length > 0 && <button className="close-button" aria-label="Close account connection" onClick={() => setShowConnect(false)} type="button">×</button>}
            </div>
            <form className="token-form" onSubmit={connectWithToken}>
              <label>
                <span>Fine-grained personal access token</span>
                <div className="input-wrap"><LockIcon /><input aria-label="GitHub fine-grained personal access token" autoComplete="off" onChange={(event) => setTokenInput(event.target.value)} placeholder="github_pat_..." type="password" value={tokenInput} /></div>
              </label>
              <button className="load-button" disabled={connectingWith !== null} type="submit">{connectingWith === "token" ? <><span className="spinner" />Discovering repositories…</> : "Connect account"}</button>
            </form>
            <div className="cli-connect">
              <span className="cli-connect-divider">or</span>
              <button className="select-all-button" disabled={connectingWith !== null} onClick={() => connectAccount("githubCli", connectGitHubCliAccount)} type="button">
                {connectingWith === "githubCli" ? <><span className="spinner" />Connecting through the GitHub CLI…</> : "Use GitHub CLI login"}
              </button>
              <small>Uses the account from <code>gh auth login</code>, for organizations that block fine-grained tokens.</small>
            </div>
          </section>
        )}

        {showError && <div className="error-message" role="alert">{error}</div>}

        {showRepositoryPicker && activeAccount && (
          <section className="repository-card" aria-labelledby="repository-title">
            <div className="repository-header">
              <div><p className="section-kicker">CUSTOMIZE VIEW</p><h2 id="repository-title">Choose repositories</h2><p>Open and draft pull requests from everyone are loaded; filter them to those opened by @{activeAccount.login}, or to those waiting on their review.</p></div>
              <button className="disconnect-button" onClick={disconnectAccount} type="button">Disconnect account</button>
            </div>
            <div className="repository-toolbar">
              <div className="repo-search"><SearchIcon /><input aria-label="Search repositories" onChange={(event) => setRepositoryQuery(event.target.value)} placeholder="Search repositories…" value={repositoryQuery} /></div>
              <button className="select-all-button" onClick={toggleVisibleRepositories} type="button">{allVisibleSelected ? "Clear visible" : "Select visible"}</button>
              <span className="selection-count">{activeAccount.selectedRepositories.length} selected</span>
            </div>
            <div className="repository-list">
              {visibleRepositories.length ? visibleRepositories.map((repository) => {
                const selected = activeAccount.selectedRepositories.includes(repository.full_name);
                return (
                  <button aria-pressed={selected} className={`repository-row ${selected ? "selected" : ""}`} key={repository.id} onClick={() => toggleRepository(repository.full_name)} type="button">
                    <span className="checkbox">{selected && "✓"}</span>
                    <img alt="" src={repository.owner.avatar_url} />
                    <span className="repository-info"><strong>{repository.full_name}</strong><small>{repository.description || "No description"}</small></span>
                    {repository.language && <span className="language"><i />{repository.language}</span>}
                    <span className={`visibility ${repository.private ? "private" : ""}`}>{repository.private ? "Private" : "Public"}</span>
                  </button>
                );
              }) : <div className="no-repositories"><h3>No repositories found</h3><p>Try a different search or check this token’s repository access.</p></div>}
            </div>
            <div className="repository-actions">
              <p>Selections are kept separately for each connected account.</p>
              <button className="load-button" disabled={loadingPullRequests || !activeAccount.selectedRepositories.length} onClick={loadPullRequests} type="button">{loadingPullRequests ? <><span className="spinner" />Loading pull requests…</> : <>Load pull requests <span className="button-count">{activeAccount.selectedRepositories.length}</span></>}</button>
            </div>
          </section>
        )}

        {showResults && (
          <section className="results" aria-live="polite">
            <div className="results-toolbar">
              <div className="filter-tabs" role="tablist" aria-label="Filter pull requests">
                {filters.map((filter) => <button aria-selected={activeFilter === filter.value} className={activeFilter === filter.value ? "selected" : ""} key={filter.value} onClick={() => setActiveFilter(filter.value)} role="tab" type="button">{filter.label}<span>{counts[filter.value]}</span></button>)}
              </div>
              <div aria-label="Filter by involvement" className="kind-toggle author-toggle" role="radiogroup">
                {involvementFilters.map((option) => <button aria-checked={involvementFilter === option.value} className={involvementFilter === option.value ? "selected" : ""} key={option.value} onClick={() => setInvolvementFilter(option.value)} role="radio" type="button">{option.label}</button>)}
              </div>
              <button
                aria-pressed={onlyNewCommits}
                className={`new-commits-filter ${onlyNewCommits ? "selected" : ""} ${withNewCommits ? "has-some" : ""}`}
                onClick={() => setOnlyNewCommits(!onlyNewCommits)}
                title={completedRunsError ?? "Pull requests with commits pushed after their workflow last finished"}
                type="button"
              >
                New since your run<span>{withNewCommits}</span>
              </button>
              <div className="search-box"><SearchIcon /><input aria-label="Search pull requests" onChange={(event) => setQuery(event.target.value)} placeholder="Search pull requests…" value={query} /></div>
            </div>
            <div className="pr-list">
              {visiblePullRequests.length ? visiblePullRequests.map((pr) => (
                <PullRequestRow
                  assignedSkills={nodeCount(workflows[pullRequestKey(pr)] ?? emptyWorkflow)}
                  completedRuns={completedRuns}
                  key={pr.id}
                  onOpen={() => openPullRequest(pr)}
                  pullRequest={pr}
                  reviewRequests={reviewRequests.keys}
                  viewerLogin={viewerLogin}
                  watchedRun={startedRuns.get(pullRequestKey(pr))}
                />
              )) : <div className="empty-results"><PullIcon size={26} /><h3>No matching pull requests</h3><p>{emptyResultsMessage()}</p></div>}
            </div>
          </section>
        )}

        {showEmptyState && <section className="empty-state"><div className="empty-illustration"><PullIcon size={34} /></div><h2>Connect your first GitHub account</h2><p>Add a fine-grained token to discover and select the repositories you can access.</p></section>}
        {showWorkspace && openedPullRequest && activeAccount && (
          <PullRequestWorkspace
            accountId={activeAccount.id}
            backLabel={openedFromWatches ? "Back to watches" : "All pull requests"}
            initialTab={workspaceTab}
            key={`${pullRequestKey(openedPullRequest)}:${workspaceTab}`}
            onBack={closeWorkspace}
            pullRequest={openedPullRequest}
          />
        )}
        {showingWorkflows && <WorkflowsPage onSchedule={scheduleTemplate} />}
        {showingSkills && <SkillInventory searchIcon={<SearchIcon />} />}
        {showingWatches && <WatchesPage accounts={accounts} onOpen={openWatchedPullRequest} scheduleTemplateId={scheduleTemplateId} />}
      </main>
    </div>
  );
}

export default App;
