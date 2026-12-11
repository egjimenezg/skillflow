//! Workflow templates: workflows saved under a name, to load into a pull
//! request's workflow or for a review watch to run.
//!
//! A template is a copy of a workflow graph (`Workflow` in
//! `src/features/workflows/types.ts`), never linked to a pull request's
//! workflow: editing one doesn't change the other. Like a pull request's
//! workflow, it stores nodes and edges, and the order steps run in is derived
//! from the edges (`execution_order`, which mirrors `executionStages` in
//! `src/features/workflows/model/graph.ts`).

use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::runs::{self, SkillKind, MAX_STEPS};
use crate::store::{JsonFile, Versioned};
use crate::watches::{self, WatchesFile};

const MAX_NAME_LENGTH: usize = 80;
const MAX_SKILL_ID_LENGTH: usize = 4096;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Position {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowNode {
    pub id: String,
    pub skill_id: String,
    pub skill_name: String,
    pub kind: SkillKind,
    pub position: Position,
    /// What the step gives its skill as arguments. Since version 2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorkflowEdge {
    pub id: String,
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Workflow {
    pub nodes: BTreeMap<String, WorkflowNode>,
    pub edges: Vec<WorkflowEdge>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    pub id: String,
    pub name: String,
    pub updated_at: DateTime<Utc>,
    pub workflow: Workflow,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Templates {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    pub templates: Vec<Template>,
}

/// Version 2 added steps' inputs; a version 1 step has none.
impl Versioned for Templates {
    const CURRENT: u32 = 2;
    fn version(&self) -> u32 {
        self.version
    }
    fn set_version(&mut self, version: u32) {
        self.version = version;
    }
}

pub type TemplatesFile = JsonFile<Templates>;

/// A template as the webview lists it (`WorkflowTemplate` in `src/lib/tauri/types.ts`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateView {
    #[serde(flatten)]
    pub template: Template,
    pub step_count: usize,
    /// The most one run of it can cost, at each step's budget cap.
    pub worst_case_cost_usd: f64,
    /// The repositories of the watches that run it.
    pub used_by: Vec<String>,
}

impl TemplateView {
    pub fn of(template: Template) -> Self {
        let worst_case_cost_usd = template
            .workflow
            .nodes
            .values()
            .map(|node| runs::worst_case_step_cost_usd(node.kind))
            .sum();
        TemplateView { step_count: template.workflow.nodes.len(), worst_case_cost_usd, used_by: Vec::new(), template }
    }

    /// Also lists the watches that run it.
    pub fn used_by(mut self, watches: &[crate::watches::Watch]) -> Self {
        self.used_by = watches
            .iter()
            .filter(|watch| watch.template_id == self.template.id)
            .map(|watch| watch.repository.clone())
            .collect();
        self
    }
}

/// What the webview sends to save: a new template has no id yet; saving with
/// an existing template's id overwrites it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateDraft {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    pub workflow: Workflow,
}

/// Saves a new template, or overwrites the one with the draft's id.
pub fn save(file: &TemplatesFile, draft: TemplateDraft, now: DateTime<Utc>) -> Result<Template, String> {
    let name = draft.name.trim().to_string();
    validate(&name, &draft.workflow)?;
    file.update(|stored| {
        let same_name = stored
            .templates
            .iter()
            .find(|template| template.name.eq_ignore_ascii_case(&name) && Some(&template.id) != draft.id.as_ref());
        if let Some(existing) = same_name {
            return Err(format!("A template named \"{}\" already exists. Overwrite it, or choose another name.", existing.name));
        }
        let template = Template {
            id: draft.id.clone().unwrap_or_else(crate::new_id),
            name: name.clone(),
            updated_at: now,
            workflow: draft.workflow.clone(),
        };
        match stored.templates.iter_mut().find(|existing| existing.id == template.id) {
            Some(existing) => *existing = template.clone(),
            None if draft.id.is_some() => return Err("That template no longer exists. Save it as a new one.".into()),
            None => stored.templates.push(template.clone()),
        }
        Ok(template)
    })
}

pub fn validate(name: &str, workflow: &Workflow) -> Result<(), String> {
    if name.is_empty() {
        return Err("Name the template first.".into());
    }
    if name.chars().count() > MAX_NAME_LENGTH {
        return Err(format!("A template name can be at most {MAX_NAME_LENGTH} characters."));
    }
    if workflow.nodes.is_empty() {
        return Err("Add at least one skill before saving the workflow as a template.".into());
    }
    if workflow.nodes.len() > MAX_STEPS {
        return Err(format!("A workflow can run at most {MAX_STEPS} skills."));
    }
    for (key, node) in &workflow.nodes {
        if key != &node.id || !runs::valid_identifier(&node.id) || node.skill_id.len() > MAX_SKILL_ID_LENGTH {
            return Err("The workflow has a step Skillflow can't read.".into());
        }
        if !runs::valid_skill_name(&node.skill_name) {
            return Err(format!("The skill \"{}\" can't be run by name.", node.skill_name));
        }
        if let Some(input) = &node.input {
            runs::valid_step_input(&node.skill_name, input)?;
        }
        if !node.position.x.is_finite() || !node.position.y.is_finite() {
            return Err("The workflow has a step with no position.".into());
        }
    }
    let mut seen = HashSet::new();
    for edge in &workflow.edges {
        let joins_steps = workflow.nodes.contains_key(&edge.from) && workflow.nodes.contains_key(&edge.to);
        if !joins_steps || edge.from == edge.to || edge.id != format!("{}->{}", edge.from, edge.to) || !seen.insert(&edge.id) {
            return Err("The workflow has a connection Skillflow can't read.".into());
        }
    }
    execution_order(workflow).map(|_| ())
}

/// The steps in the order a run takes them: stage by stage, where a stage is
/// every step whose predecessors have all run, and within a stage top to
/// bottom, then left to right, on the canvas.
pub fn execution_order(workflow: &Workflow) -> Result<Vec<&WorkflowNode>, String> {
    let mut remaining: HashMap<&str, usize> = workflow.nodes.keys().map(|id| (id.as_str(), 0)).collect();
    for edge in &workflow.edges {
        *remaining.get_mut(edge.to.as_str()).ok_or("The workflow has a connection to a missing step.")? += 1;
    }
    let by_canvas_position = |left: &&WorkflowNode, right: &&WorkflowNode| {
        left.position
            .y
            .total_cmp(&right.position.y)
            .then(left.position.x.total_cmp(&right.position.x))
            .then(left.id.cmp(&right.id))
    };

    let mut order = Vec::new();
    let mut ready: Vec<&WorkflowNode> = workflow.nodes.values().filter(|node| remaining[node.id.as_str()] == 0).collect();
    while !ready.is_empty() {
        ready.sort_by(by_canvas_position);
        let stage = std::mem::take(&mut ready);
        for node in &stage {
            for edge in workflow.edges.iter().filter(|edge| edge.from == node.id) {
                let count = remaining.get_mut(edge.to.as_str()).expect("checked above");
                *count -= 1;
                if *count == 0 {
                    ready.push(&workflow.nodes[&edge.to]);
                }
            }
        }
        order.extend(stage);
    }
    if order.len() != workflow.nodes.len() {
        return Err("The workflow's connections form a loop, so its steps have no order.".into());
    }
    Ok(order)
}

#[tauri::command]
pub fn list_workflow_templates(templates: State<'_, TemplatesFile>, watches: State<'_, WatchesFile>) -> Result<Vec<TemplateView>, String> {
    let mut stored = templates.read()?.templates;
    stored.sort_by_key(|template| template.name.to_lowercase());
    let watches = watches.read().map(|stored| stored.watches).unwrap_or_default();
    Ok(stored.into_iter().map(|template| TemplateView::of(template).used_by(&watches)).collect())
}

#[tauri::command]
pub fn save_workflow_template(
    app: AppHandle,
    draft: TemplateDraft,
    templates: State<'_, TemplatesFile>,
) -> Result<TemplateView, String> {
    let template = save(&templates, draft, Utc::now())?;
    // Watches show their template's name and cost.
    watches::notify_changed(&app);
    let watches = app.state::<WatchesFile>().read().map(|stored| stored.watches).unwrap_or_default();
    Ok(TemplateView::of(template).used_by(&watches))
}

/// Refused while a watch runs the template, so no watch is left without one.
#[tauri::command]
pub fn delete_workflow_template(
    app: AppHandle,
    template_id: String,
    templates: State<'_, TemplatesFile>,
    watches: State<'_, WatchesFile>,
) -> Result<(), String> {
    let users: Vec<String> = watches
        .read()?
        .watches
        .into_iter()
        .filter(|watch| watch.template_id == template_id)
        .map(|watch| watch.repository)
        .collect();
    if !users.is_empty() {
        return Err(format!(
            "The review watch{} for {} run{} this template. Choose another template there first.",
            if users.len() == 1 { "" } else { "es" },
            users.join(", "),
            if users.len() == 1 { "s" } else { "" }
        ));
    }
    templates.update(|stored| {
        stored.templates.retain(|template| template.id != template_id);
        Ok(())
    })?;
    watches::notify_changed(&app);
    Ok(())
}

#[cfg(test)]
mod tests;
